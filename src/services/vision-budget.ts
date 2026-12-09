import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";

/**
 * Cloud Vision bills per image unit after a monthly free allowance, and its quotas are per
 * minute only. This counter caps the units the project uses in a billing month. The bot,
 * `npm run check` and evaluations share one file, and units are recorded before a request
 * is sent, so a failed or interrupted request can only make the count err on the safe side.
 */
export interface VisionUsage { month: string; units: number; limit: number }

let queue: Promise<unknown> = Promise.resolve();

/** Google Cloud billing months follow Pacific Time, not the server's time zone. */
export function billingMonth(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit" }).formatToParts(now);
  const value = (type: string) => parts.find(part => part.type === type)!.value;
  return `${value("year")}-${value("month")}`;
}

function usageFile(): string {
  return process.env.VISION_USAGE_PATH ?? "data/vision-usage.json";
}

async function readUnits(month: string): Promise<number> {
  let usage: unknown;
  try { usage = JSON.parse(await readFile(usageFile(), "utf8")); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
    usage = undefined;
  }
  const record = usage as { month?: unknown; units?: unknown } | undefined;
  // An unreadable count must not reset to zero: that could exceed the free allowance.
  if (typeof record?.month !== "string" || !Number.isInteger(record.units) || (record.units as number) < 0) {
    throw new Error(`Vision usage file ${usageFile()} is unreadable; fix or delete it to resume web search.`);
  }
  return record.month === month ? record.units as number : 0;
}

/** Grant up to `wanted` units in the current billing month and record them before use. */
export function reserveVisionUnits(wanted: number, now = new Date()): Promise<number> {
  const task = queue.then(async () => {
    const month = billingMonth(now);
    const used = await readUnits(month);
    const granted = Math.max(0, Math.min(wanted, config.visionMonthlyUnits - used));
    if (granted > 0) {
      // Write a temporary file and rename it, so a crash cannot leave a half-written count.
      const file = usageFile();
      const temporary = `${file}.${process.pid}.tmp`;
      await mkdir(path.dirname(path.resolve(file)), { recursive: true });
      await writeFile(temporary, JSON.stringify({ month, units: used + granted }) + "\n");
      await rename(temporary, file);
    }
    return granted;
  });
  queue = task.catch(() => {});
  return task;
}

export async function visionUsage(now = new Date()): Promise<VisionUsage> {
  const month = billingMonth(now);
  return { month, units: await readUnits(month), limit: config.visionMonthlyUnits };
}
