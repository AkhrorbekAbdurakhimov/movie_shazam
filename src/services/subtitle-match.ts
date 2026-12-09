import type { LocalEvidence } from "./local-evidence.js";
import type { MediaReference } from "./tmdb.js";
import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
export interface SubtitleMatch { reference: MediaReference; title: string; year: number; matchedQuotes: string[] }
const schema = z.array(z.object({ id: z.number().int().positive(), type: z.enum(["movie", "tv"]), title: z.string().min(2).max(150), year: z.number().int().min(1880).max(2100), file: z.string().min(1).max(250) })).max(50);
const normalise = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
// A conservative English/Uzbek common-word filter, not a calibrated language model.
const commonWords = new Set(("a about after again all also always am an and any anything are around as at away back be because been before being better both but by can cannot come coming could day did do does doing done don down each else enough even ever every everything feel find first for from get getting give go going good got had has have having he her here him his how i if in into is it its just keep kind know knowing knows last let like little look made make many may maybe me mean means more most much my need never next nice no nobody not nothing now of off oh ok okay on once one only or other our out over own people please put really remember right said same say saying see seen she should so some somebody someone something still such sure take talking tell than thank thanks that the their them then there these they thing things think this those through time to today together too try two understand up us use very want was way we well were what when where which while who why will with without would yes yesterday yet you your youre "+
  "siz biz men sen uning sizning bizning mening sening bizlar sizlar nima nimani nega qanday qachon qayerda hozir bugun ertaga kecha yana juda emas uchun bilan lekin ammo chunki shunday hamma hech qanday hechkim qilyapman qilyapsan gapiryapsiz bilmayman bilaman tushunaman tushunmayapman kerak mumkin yaxshi rahmat iltimos bo ldi boladi bor yoq yo qol yana").split(/\s+/));

export async function findSubtitleMatch(evidence: LocalEvidence, manifest = process.env.SUBTITLE_INDEX_PATH ?? "data/subtitles/index.json"): Promise<SubtitleMatch | null> {
  let bytes: number;
  try { bytes = (await stat(manifest)).size; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
  if (bytes > 64_000) throw new Error("Subtitle manifest exceeds size limit");
  const entries = schema.parse(JSON.parse(await readFile(manifest, "utf8")));
  const root = await realpath(path.dirname(path.resolve(manifest)));
  const observations = [...evidence.ocrLines, ...evidence.speechSegments.map(segment => segment.text)];
  const quotes = new Map<string, string>();
  for (const observation of observations.slice(0, 100)) {
    const value = normalise(observation.slice(0, 500));
    if (value.length >= 30 && value.split(" ").length >= 6) quotes.set(value, observation.slice(0, 500));
  }
  const matches = new Map<string, SubtitleMatch>();
  let totalBytes = 0;
  for (const entry of entries) {
    if (path.isAbsolute(entry.file) || entry.file.split(/[\\/]/).includes("..")) throw new Error("Subtitle file must stay inside catalog directory");
    const file = await realpath(path.resolve(root, entry.file));
    const relative = path.relative(root, file);
    if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error("Subtitle file must stay inside catalog directory");
    const size = (await stat(file)).size;
    totalBytes += size;
    if (size > 2_000_000 || totalBytes > 20_000_000) throw new Error("Subtitle catalog exceeds size limit");
    const raw = await readFile(file, "utf8");
    const text = " " + normalise(raw.replace(/<[^>]*>|\{[^}]*\}/g, " ").split(/\r?\n/)
      .filter(line => !/^\s*\d+\s*$/.test(line) && !line.includes("-->"))
      .join(" ")) + " ";
    const found: Array<{ quote: string; original: string; start: number; end: number }> = [];
    for (const [quote, original] of [...quotes].sort((a, b) => b[0].length - a[0].length)) {
      const start = text.indexOf(` ${quote} `);
      if (start < 0) continue;
      const end = start + quote.length + 1;
      if (found.some(existing => start < existing.end && end > existing.start)) continue;
      found.push({ quote, original, start, end });
    }
    if (!found.some(({ quote }) => quote.split(" ").length >= 10) && found.length < 2) continue;
    const contentWords = new Set(found.flatMap(({ quote }) => quote.split(" ")).filter(word => word.length >= 5 && !commonWords.has(word)));
    if (contentWords.size < 3) continue;
    matches.set(`${entry.type}:${entry.id}`, { reference: { id: entry.id, type: entry.type }, title: entry.title, year: entry.year, matchedQuotes: found.slice(0, 3).map(({ original }) => original) });
  }
  return matches.size === 1 ? [...matches.values()][0]! : null;
}
