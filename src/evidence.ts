/** Offline extraction diagnostic: captions, registry and expected titles are withheld. */
import "dotenv/config";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { prepareVideo, videoLink } from "./services/media.js";
import { extractLocalEvidence } from "./services/local-evidence.js";
import { findSubtitleMatch } from "./services/subtitle-match.js";

async function run(id: string, url: string): Promise<void> {
  const started = Date.now();
  const { frames, audio, excerpt, sceneBox } = await prepareVideo({ url }, { includeAudio: true });
  const evidence = await extractLocalEvidence(frames, audio);
  let subtitleMatch;
  let catalogWarning: string | undefined;
  try { subtitleMatch = await findSubtitleMatch(evidence); }
  catch { catalogWarning = "Local subtitle catalog could not be read."; }
  const result = { case: id, seconds: (Date.now() - started) / 1000, audioBytes: audio?.length ?? 0,
    frameCount: frames.length, excerpt, sceneBox: sceneBox ?? null, evidence, subtitleMatch: subtitleMatch ?? null, catalogWarning,
    note: "Extraction only. No vision/cloud calls, captions, registry, or expected titles used. No match is not a correct recognition." };
  await mkdir("tmp/evidence-runs", { recursive: true });
  const file = path.join("tmp/evidence-runs", `${id.replace(/[^a-z0-9_-]/gi, "-")}.json`);
  await writeFile(file, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  console.log(`Saved ${file}`);
}

async function main(): Promise<void> {
  const [arg, value] = process.argv.slice(2);
  if (arg === "--all" || arg === "--case") {
    const cases: Array<{ id: string; clipUrl: string }> = JSON.parse(await readFile("eval/cases.json", "utf8"));
    const selected = arg === "--all" ? cases : cases.filter(item => item.id === value);
    if (!selected.length) throw new Error("Unknown case");
    for (const item of selected) await run(item.id, item.clipUrl);
    return;
  }
  const url = arg ? videoLink(arg) : null;
  if (!url) throw new Error("Usage: npm run evidence -- <public-video-url> | --case CASE_ID | --all");
  await run(new URL(url).pathname.split("/").filter(Boolean).at(-1) ?? "clip", url);
}
main().catch(error => { console.error(error instanceof Error ? error.message : "Evidence extraction failed"); process.exitCode = 1; });
