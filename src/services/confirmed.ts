import { readFile } from "node:fs/promises";
import { z } from "zod";
import { videoLink } from "./media.js";
import type { MediaReference } from "./tmdb.js";

const schema = z.array(z.object({
  url: z.url(), id: z.number().int().positive(), type: z.enum(["movie", "tv"]),
  year: z.number().int().optional(), captionAliases: z.array(z.string().min(2)).max(20).default([]),
}));

const REGISTRY = "data/confirmed-matches.json";

/** The registry is edited by hand: a typo must disable it, not fail every link request. */
async function reviewedMatches(file: string) {
  try { return schema.parse(JSON.parse(await readFile(file, "utf8"))); }
  catch (error) {
    console.warn("Confirmed-match registry unavailable; continuing without it.", { file,
      reason: error instanceof z.ZodError ? "invalid entries" : error instanceof Error ? error.message.slice(0, 150) : "unknown error" });
    return [];
  }
}
function key(url: string): string | null {
  const canonical = videoLink(url);
  if (!canonical) return null;
  const parsed = new URL(canonical);
  return parsed.hostname.endsWith("instagram.com") ? `instagram:${parsed.pathname.split("/")[2]}` : canonical;
}

/** Manually reviewed source matches are separate from blind recognition evaluation. */
export async function confirmedMatch(url: string, registry = REGISTRY): Promise<MediaReference | null> {
  const target = key(url);
  if (!target) return null;
  const matches = await reviewedMatches(registry);
  const match = matches.find(item => key(item.url) === target);
  return match ? { id: match.id, type: match.type } : null;
}

/** Reviewed translations apply to explicit caption titles, never to visual guesses. */
export async function confirmedTitleMatch(title: string, year: number, registry = REGISTRY): Promise<MediaReference | null> {
  const normalise = (value: string) => value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const matches = (await reviewedMatches(registry)).filter(item => item.year === year &&
    item.captionAliases.some(alias => normalise(alias) === normalise(title)));
  const unique = new Map(matches.map(item => [`${item.type}:${item.id}`, { id: item.id, type: item.type }]));
  return unique.size === 1 ? [...unique.values()][0]! : null;
}
