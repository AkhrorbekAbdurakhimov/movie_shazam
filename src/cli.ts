/**
 * Identify a film from a local image, without Telegram in the way.
 *
 *   npm run identify -- ./screenshot.jpg
 *
 * Needs Ollama and/or GEMINI_API_KEY plus TMDB_ACCESS_TOKEN; no bot token required. This is
 * the fastest loop for tuning the prompt in src/services/identify.ts.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";
import { formatMovie } from "./format.js";
import { identifyFromFrames, type FrameImage } from "./services/identify.js";
import { findMovie, getMovie } from "./services/tmdb.js";
import { canPublishIdentification } from "./services/publication.js";
import { extractLocalEvidence, evidencePrompt } from "./services/local-evidence.js";

const MEDIA_TYPES: Record<string, FrameImage["mediaType"]> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

/** Terminal output — drop the Telegram HTML rather than printing tags. */
function stripHtml(text: string): string {
  return text
    .replace(/<a href="([^"]*)"[^>]*>(.*?)<\/a>/g, "$2 ($1)")
    .replace(/<[^>]+>/g, "")
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">");
}

async function main(): Promise<void> {
  const files = process.argv.slice(2);
  if (files.length === 0) {
    console.error("Usage: npm run identify -- <image> [more images from the same clip…]");
    process.exit(1);
  }

  const frames: FrameImage[] = [];
  for (const file of files) {
    const extension = path.extname(file).toLowerCase();
    const mediaType = MEDIA_TYPES[extension];
    if (!mediaType) {
      console.error(`Unsupported image type "${extension}" — use jpg, png or webp.`);
      process.exit(1);
    }
    frames.push({ base64: (await readFile(file)).toString("base64"), mediaType });
  }

  // Checked after the arguments so a typo in the filename reports the typo.
  config.tmdbAccessToken;

  console.log(`Using ${config.identificationProvider} identification for ${frames.length} frame(s)…\n`);
  const started = Date.now();
  const evidence = await extractLocalEvidence(frames);
  const result = await identifyFromFrames(frames, evidencePrompt(evidence));
  if (result.tentative) console.log("Unverified local diagnostics follow; no movie card will be published.\n");
  const elapsed = ((Date.now() - started) / 1000).toFixed(1);

  if (!result.identified || result.candidates.length === 0) {
    console.log(`Not identified (${elapsed}s): ${result.reason_if_unidentified}`);
    return;
  }

  console.log(`Candidates (${elapsed}s):`);
  for (const candidate of result.candidates) {
    const year = candidate.year ? ` (${candidate.year})` : "";
    const confidence = (candidate.confidence * 100).toFixed(0);
    console.log(`  ${confidence.padStart(3)}%  ${candidate.title}${year}`);
    console.log(`        ${candidate.evidence}`);
  }

  const best = result.candidates[0]!;
  if (!canPublishIdentification(result)) {
    console.log("\nNo independently supported identification. Local confidence is not verification.");
    return;
  }
  const tmdbId = await findMovie(best.title, best.year);
  if (!tmdbId) {
    console.log(`\nNot found on TMDB: "${best.title}"`);
    return;
  }

  console.log("\n" + "─".repeat(60) + "\n");
  console.log(stripHtml(formatMovie(await getMovie(tmdbId, "en"), best.confidence, "en")));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
