import { readFile } from "node:fs/promises";
import { z } from "zod";
import { linkKey } from "./media.js";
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

/** The reviewed answer for each confirmed link, by link key. The first entry for a link wins. */
export async function confirmedLinks(registry = REGISTRY): Promise<Map<string, MediaReference>> {
  const links = new Map<string, MediaReference>();
  for (const item of await reviewedMatches(registry)) {
    const key = linkKey(item.url);
    if (key && !links.has(key)) links.set(key, { id: item.id, type: item.type });
  }
  return links;
}

/** Manually reviewed source matches are separate from blind recognition evaluation. */
export async function confirmedMatch(url: string, registry = REGISTRY): Promise<MediaReference | null> {
  const target = linkKey(url);
  if (!target) return null;
  return (await confirmedLinks(registry)).get(target) ?? null;
}

/** Reviewed translations apply to explicit caption titles, never to visual guesses. */
export async function confirmedTitleMatch(title: string, year: number, registry = REGISTRY): Promise<MediaReference | null> {
  const normalise = (value: string) => value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const matches = (await reviewedMatches(registry)).filter(item => item.year === year &&
    item.captionAliases.some(alias => normalise(alias) === normalise(title)));
  const unique = new Map(matches.map(item => [`${item.type}:${item.id}`, { id: item.id, type: item.type }]));
  return unique.size === 1 ? [...unique.values()][0]! : null;
}
