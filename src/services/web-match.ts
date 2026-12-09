import { z } from "zod";
import { config } from "../config.js";
import { captionMatch } from "./caption-match.js";
import type { FrameImage } from "./identify.js";
import type { MediaReference, TVEpisodeReference } from "./tmdb.js";
import { billingMonth, reserveVisionUnits } from "./vision-budget.js";

/**
 * Reverse image search through Google Cloud Vision web detection. Pages that show the same
 * image often name the film with its year (IMDb, TMDB, Letterboxd, reposts), and the live web
 * index also covers films that vision models have never seen. A page title is source evidence,
 * not visual confirmation: it must resolve through the same strict TMDB rules as captions, and
 * be named by two sites, or by Google's own description of the image.
 */
const detectionSchema = z.object({
  webEntities: z.array(z.object({ description: z.string().optional(), score: z.number().optional() })).optional(),
  bestGuessLabels: z.array(z.object({ label: z.string().optional() })).optional(),
  pagesWithMatchingImages: z.array(z.object({ url: z.string().optional(), pageTitle: z.string().optional() })).optional(),
});
const responseSchema = z.object({
  responses: z.array(z.object({ webDetection: detectionSchema.optional() })).optional(),
});

export interface WebCandidate { line: string; hosts: string[]; named: boolean }
export interface WebMatch { reference: MediaReference | TVEpisodeReference; line: string; hosts: string[] }
export interface WebSearchResult { match: WebMatch | null; candidates: WebCandidate[]; entities: string[]; error?: string }

/** Each image is one billed Vision unit; middle frames avoid intro and outro cards. */
const MAX_FRAMES = 3;
/** Bounds TMDB lookups per search, like caption matching. */
const MAX_LOOKUPS = 3;
/** Google entity scores below this are too loose to corroborate a title. */
const MIN_ENTITY_SCORE = 0.3;
/** Warn once per billing month, not on every request, when the unit limit is reached. */
let limitWarnedMonth = "";

const normalise = (value: string) => value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const NAMED_ENTITIES: Record<string, string> = {
  amp: "&", quot: "\"", apos: "'", lt: "<", gt: ">", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”",
};

function decodeEntity(entity: string, name: string): string {
  if (!name.startsWith("#")) return NAMED_ENTITIES[name.toLowerCase()] ?? entity;
  const code = name[1]?.toLowerCase() === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
  return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
}

export function webSearchEnabled(): boolean {
  return Boolean(config.visionApiKey);
}

/** Page titles arrive with search highlighting and HTML entities; keep plain text. */
export function cleanPageTitle(title: string): string {
  return title.replace(/<[^>]*>/g, "").replace(/&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z]{2,8});/gi, decodeEntity)
    .replace(/[‎‏]/g, "").replace(/\s+/g, " ").trim();
}

/** "Glass Onion: A Knives Out Mystery (2022) - IMDb" becomes "Glass Onion: A Knives Out Mystery (2022)". */
export function titleWithYear(title: string): string | null {
  return title.match(/^(.{2,100}?[([](?:19|20)\d{2}[)\]])/u)?.[1]?.trim() ?? null;
}

function hostOf(url: string | undefined): string | null {
  try { return url ? new URL(url).hostname.toLowerCase().replace(/^(www|m)\./, "") : null; }
  catch { return null; }
}

function middleFrames(frames: FrameImage[]): FrameImage[] {
  const start = Math.max(0, Math.floor((frames.length - MAX_FRAMES) / 2));
  return frames.slice(start, start + MAX_FRAMES);
}

/** Group page titles that carry a year, ranked by how many sites name them. */
export function webCandidates(detections: Array<z.infer<typeof detectionSchema>>): { candidates: WebCandidate[]; entities: string[] } {
  const entities = [...new Set(detections.flatMap(detection => [
    ...(detection.webEntities ?? []).filter(entity => (entity.score ?? 0) >= MIN_ENTITY_SCORE).map(entity => entity.description ?? ""),
    ...(detection.bestGuessLabels ?? []).map(label => label.label ?? ""),
  ]).map(name => name.trim()).filter(name => name.length >= 2))];
  const names = entities.map(normalise).filter(name => name.length >= 3);
  const isNamed = (line: string) => {
    const title = normalise(line.replace(/\s*[([](?:19|20)\d{2}[)\]]$/, ""));
    // A shorter form counts only when it is long enough not to be a generic word ("Film").
    return names.some(name => name === title || (Math.min(name.length, title.length) >= 8 && (title.startsWith(name) || name.startsWith(title))));
  };
  const groups = new Map<string, { line: string; hosts: Set<string> }>();
  for (const page of detections.flatMap(detection => detection.pagesWithMatchingImages ?? []).slice(0, 100)) {
    const host = hostOf(page.url);
    const line = titleWithYear(cleanPageTitle(page.pageTitle ?? ""));
    if (!host || !line) continue;
    const group = groups.get(normalise(line)) ?? { line, hosts: new Set<string>() };
    group.hosts.add(host);
    groups.set(normalise(line), group);
  }
  const candidates = [...groups.values()].map(({ line, hosts }) => ({ line, hosts: [...hosts], named: isNamed(line) }))
    .sort((a, b) => b.hosts.length - a.hosts.length || Number(b.named) - Number(a.named));
  return { candidates, entities };
}

/**
 * Search the web for the frames and return a title only when the evidence agrees. Never
 * throws: a search failure must not stop the rest of the recognition pipeline.
 */
export async function webSearch(frames: FrameImage[]): Promise<WebSearchResult> {
  const key = config.visionApiKey;
  if (!key || !frames.length) return { match: null, candidates: [], entities: [] };
  try {
    const selected = middleFrames(frames);
    // Each image is a billed unit: search only with the units left in this month's limit.
    const granted = await reserveVisionUnits(selected.length);
    if (granted === 0) {
      if (limitWarnedMonth !== billingMonth()) {
        limitWarnedMonth = billingMonth();
        console.warn("Monthly Vision unit limit reached; web search is paused until next month.", { limit: config.visionMonthlyUnits });
      }
      return { match: null, candidates: [], entities: [], error: "Monthly Vision unit limit reached" };
    }
    const response = await fetch("https://vision.googleapis.com/v1/images:annotate", {
      method: "POST", signal: AbortSignal.timeout(20_000),
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ requests: selected.slice(0, granted).map(frame => ({ image: { content: frame.base64 }, features: [{ type: "WEB_DETECTION", maxResults: 20 }] })) }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Vision HTTP ${response.status}`);
    }
    const body = responseSchema.parse(await response.json());
    const { candidates, entities } = webCandidates((body.responses ?? []).flatMap(item => item.webDetection ? [item.webDetection] : []));
    // A title named by one page alone is too easy to get wrong: reposts mislabel clips.
    const supported = candidates.filter(candidate => candidate.hosts.length >= 2 || candidate.named).slice(0, MAX_LOOKUPS);
    const resolved: WebMatch[] = [];
    for (const candidate of supported) {
      const reference = await captionMatch(candidate.line);
      if (reference) resolved.push({ reference, line: candidate.line, hosts: candidate.hosts });
    }
    // Supported titles that resolve to different films are a conflict, not an answer.
    const films = new Set(resolved.map(({ reference }) => `${reference.type}:${reference.id}`));
    return { match: films.size === 1 ? resolved[0]! : null, candidates, entities };
  } catch (error) {
    const reason = error instanceof z.ZodError ? "Invalid Vision response" : error instanceof Error ? error.message.slice(0, 150) : "Unknown error";
    console.warn("Web image search unavailable; continuing without it.", { reason });
    return { match: null, candidates: [], entities: [], error: reason };
  }
}
