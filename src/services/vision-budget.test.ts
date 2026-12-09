import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { billingMonth, reserveVisionUnits, visionUsage } from "./vision-budget.js";

test("Vision monthly unit limit", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "movie-shazam-vision-"));
  const originalEnv = { ...process.env };
  const file = path.join(dir, "usage.json");
  process.env.VISION_USAGE_PATH = file;
  process.env.VISION_MONTHLY_UNITS = "10";
  const december = new Date("2026-12-15T12:00:00Z");
  try {
    await t.test("grants units up to the limit and records them", async () => {
      assert.equal(await reserveVisionUnits(3, december), 3);
      assert.equal(await reserveVisionUnits(6, december), 6);
      assert.equal(await reserveVisionUnits(3, december), 1, "only the remaining unit is granted");
      assert.equal(await reserveVisionUnits(3, december), 0);
      assert.deepEqual(JSON.parse(await readFile(file, "utf8")), { month: "2026-12", units: 10 });
      assert.deepEqual(await visionUsage(december), { month: "2026-12", units: 10, limit: 10 });
    });
    await t.test("a new billing month starts from zero", async () => {
      assert.equal(await reserveVisionUnits(3, new Date("2027-01-15T12:00:00Z")), 3);
    });
    await t.test("billing months follow Pacific Time", () => {
      assert.equal(billingMonth(new Date("2026-12-01T05:00:00Z")), "2026-11", "still 30 November in California");
      assert.equal(billingMonth(new Date("2026-12-01T09:00:00Z")), "2026-12");
    });
    await t.test("concurrent requests cannot overspend", async () => {
      await rm(file, { force: true });
      const grants = await Promise.all(Array.from({ length: 8 }, () => reserveVisionUnits(3, december)));
      assert.equal(grants.reduce((sum, units) => sum + units, 0), 10);
    });
    await t.test("an unreadable count pauses searches instead of resetting to zero", async () => {
      await writeFile(file, "{ not json");
      await assert.rejects(reserveVisionUnits(1, december), /unreadable/);
      await writeFile(file, JSON.stringify({ month: "2026-12", units: -5 }));
      await assert.rejects(reserveVisionUnits(1, december), /unreadable/);
    });
    await t.test("0 pauses web search, and invalid limits are rejected", async () => {
      await rm(file, { force: true });
      process.env.VISION_MONTHLY_UNITS = "0";
      assert.equal(await reserveVisionUnits(1, december), 0);
      process.env.VISION_MONTHLY_UNITS = "lots";
      await assert.rejects(reserveVisionUnits(1, december), /whole number/);
      process.env.VISION_MONTHLY_UNITS = "";
      assert.equal((await visionUsage(december)).limit, 1000, "empty means Google's free allowance");
    });
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in originalEnv)) delete process.env[key];
    Object.assign(process.env, originalEnv);
    await rm(dir, { recursive: true, force: true });
  }
});
