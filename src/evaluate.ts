import { readFile } from "node:fs/promises";
import { z } from "zod";
import { identifyFromFrames } from "./services/identify.js";
import { prepareVideo } from "./services/media.js";
import { config } from "./config.js";
import { extractLocalEvidence, evidencePrompt } from "./services/local-evidence.js";
import { webSearch, webSearchEnabled } from "./services/web-match.js";

const casesSchema = z.array(z.object({
  id: z.string(), clipUrl: z.url(), expectedTitle: z.string(),
  expectedYear: z.number().int(), aliases: z.array(z.string()), tmdbId: z.number().int(),
}));

/** Web search is source evidence, like captions: measured on its own, never mixed into visual results. */
async function evaluateWebSearch(item: z.infer<typeof casesSchema>[number]): Promise<void> {
  if (!webSearchEnabled()) {
    console.error("Set VISION_API_KEY to evaluate web image search. Each run uses up to three billed Vision units.");
    process.exitCode = 1;
    return;
  }
  console.log(`Evaluating ${item.id} with web image search. Captions and the confirmed-link registry are not used.`);
  const { sceneFrames, sceneBox, excerpt } = await prepareVideo({ url: item.clipUrl });
  const search = await webSearch(sceneFrames);
  const outcome = search.error ? "unavailable" : !search.match ? "unidentified" : search.match.reference.id === item.tmdbId ? "correct" : "wrong";
  console.log(JSON.stringify({ case: item.id, mode: "web-search", excerpt, sceneBox: sceneBox ?? null,
    expectedTitle: item.expectedTitle, expectedYear: item.expectedYear, outcome, search }, null, 2));
  if (outcome !== "correct") process.exitCode = 1;
}

async function main(): Promise<void> {
  const cases = casesSchema.parse(JSON.parse(await readFile("eval/cases.json", "utf8")));
  const id = process.argv[2];
  if (!id || id === "--list") {
    for (const item of cases) console.log(`${item.id}: ${item.expectedTitle} (${item.expectedYear})`);
    console.log("Run: npm run eval -- <case-id> (downloads clip and calls configured providers; consumes quota)");
    return;
  }
  const item = cases.find(item => item.id === id);
  if (!item) throw new Error(`Unknown evaluation case: ${id}`);
  if (process.argv.includes("--web")) return evaluateWebSearch(item);
  console.log(`Evaluating ${id} with ${config.identificationProvider}. Expected answer is withheld from the models.`);
  const withEvidence = process.argv.includes("--evidence");
  const { frames, sceneFrames, sceneBox, audio, excerpt } = await prepareVideo({ url: item.clipUrl }, { includeAudio: withEvidence });
  const evidence = withEvidence ? await extractLocalEvidence(frames, audio) : undefined;
  // Match the visual path: unrelated post adverts, labels, registry, and reference pages are withheld.
  // As in the bot, OCR reads the full frames and vision sees the film crop.
  const result = await identifyFromFrames(sceneFrames, evidence ? evidencePrompt(evidence) : undefined);
  const best = result.candidates[0];
  const normalise = (title: string) => title.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const accepted = result.identified && best && best.confidence >= 0.75;
  const correct = accepted && [item.expectedTitle, ...item.aliases].some(title => normalise(title) === normalise(best.title)) && best.year === item.expectedYear;
  const outcome = result.tentative ? "unverified" : correct ? "correct" : accepted ? "wrong" : "unidentified";
  const candidateOutcome = correct ? "correct" : accepted ? "wrong" : "unidentified";
  console.log(JSON.stringify({ case: id, mode: withEvidence ? "visual-with-local-evidence" : "visual-only", excerpt, sceneBox: sceneBox ?? null, expectedTitle: item.expectedTitle, expectedYear: item.expectedYear,
    outcome, candidateOutcome, evidence: evidence ? { ocrLineCount: evidence.ocrLines.length, speechSegmentCount: evidence.speechSegments.length, language: evidence.language, warnings: evidence.warnings } : undefined, result }, null, 2));
  // Abstention avoids misinformation, but does not count as successful recognition.
  if (!correct || result.tentative) process.exitCode = 1;
}

main().catch(() => {
  console.error("Evaluation failed before a result was available. Check provider and download availability.");
  process.exitCode = 1;
});
