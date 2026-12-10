import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { confirmedLinks, confirmedMatch, confirmedTitleMatch } from "./confirmed.js";

test("a broken or missing registry disables saved matches instead of failing every link", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "movie-shazam-registry-"));
  const truncated = path.join(dir, "truncated.json");
  const invalid = path.join(dir, "invalid.json");
  await writeFile(truncated, '[{ "url": "https://www.instagram.com/p/Dey836BI1VC/", "id": 1682974,');
  await writeFile(invalid, JSON.stringify([{ url: "https://www.instagram.com/p/Dey836BI1VC/", id: "not a number", type: "movie" }]));
  try {
    for (const registry of [truncated, invalid, path.join(dir, "missing.json")]) {
      assert.equal(await confirmedMatch("https://instagram.com/p/Dey836BI1VC/", registry), null, registry);
      assert.equal(await confirmedTitleMatch("Qinidan chiqqan pichoqlar 2", 2022, registry), null, registry);
      assert.equal((await confirmedLinks(registry)).size, 0, registry);
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("confirmed links are found by link key, and the first entry for a link wins", async () => {
  const links = await confirmedLinks();
  assert.deepEqual(links.get("instagram:Debp8JSuCNq"), { id: 661374, type: "movie" });
  assert.deepEqual(links.get("instagram:DfuexNjgOSj"), { id: 1562642, type: "movie" });
  const dir = await mkdtemp(path.join(tmpdir(), "movie-shazam-registry-"));
  const registry = path.join(dir, "twice.json");
  await writeFile(registry, JSON.stringify([
    { url: "https://www.instagram.com/reel/DgTwice0001/", id: 1, type: "movie" },
    { url: "https://instagram.com/kino_uz/p/DgTwice0001/?igsh=tracking", id: 2, type: "tv" },
    { url: "https://youtu.be/abc-123", id: 3, type: "movie" },
  ]));
  try {
    assert.deepEqual([...await confirmedLinks(registry)], [
      ["instagram:DgTwice0001", { id: 1, type: "movie" }], ["https://youtu.be/abc-123", { id: 3, type: "movie" }]]);
    assert.deepEqual(await confirmedMatch("https://instagram.com/p/DgTwice0001/", registry), { id: 1, type: "movie" });
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("reviewed matches recognise the same Instagram ID across URL variants", async () => {
  assert.deepEqual(await confirmedMatch("https://instagram.com/reel/Dey836BI1VC/?igsh=tracking"), { id: 1682974, type: "movie" });
  assert.deepEqual(await confirmedMatch("https://instagram.com/aslkino/reel/Dey836BI1VC/"), { id: 1682974, type: "movie" });
  assert.equal(await confirmedMatch("https://instagram.com/p/DeS3JmnoY_D/"), null);
  assert.equal(await confirmedMatch("https://example.com/p/Dey836BI1VC/"), null);
});

test("the owner's Glass Onion correction resolves only the reviewed source", async () => {
  assert.deepEqual(await confirmedMatch("https://www.instagram.com/p/Debp8JSuCNq/"), { id: 661374, type: "movie" });
  assert.deepEqual(await confirmedMatch("https://instagram.com/cinema/reel/Debp8JSuCNq/?igsh=tracking"), { id: 661374, type: "movie" });
  assert.equal(await confirmedMatch("https://instagram.com/p/Debp8JSuCNq-other/"), null);
});
