import { findMedia, findTVEpisode, type MediaReference, type TVEpisodeReference } from "./tmdb.js";
import { confirmedTitleMatch } from "./confirmed.js";

/** A caption line that is only a title and its year in brackets, as in "🎞️ 30 Days (2026)" or "Avatar [2009]". */
const TITLE_LINE = /^[^\p{L}\p{N}]*(.{2,100}?)\s*[([]((?:19|20)\d{2})[)\]]\s*$/u;

/** The titles a caption names with their years, one per line, in the caption's order. */
export function captionTitles(caption?: string): Array<{ title: string; year: number }> {
  const titles: Array<{ title: string; year: number }> = [];
  for (const line of (caption ?? "").slice(0, 3000).split(/\r?\n/)) {
    const match = line.trim().match(TITLE_LINE);
    if (match) titles.push({ title: match[1]!.trim(), year: Number(match[2]) });
  }
  return titles;
}

/** An explicit post title is source evidence, not visual confirmation. */
export async function captionMatch(caption?: string): Promise<MediaReference | TVEpisodeReference | null> {
  let lookups = 0;
  for (const { title, year } of captionTitles(caption)) {
    const reviewed = await confirmedTitleMatch(title, year);
    if (reviewed) return reviewed;
    const found = await findMedia(title, year);
    if (found) return found;
    const parts = title.match(/^([^:]{2,80}):\s*(.{2,80})$/u);
    if (parts) {
      const episode = await findTVEpisode(parts[1]!.trim(), parts[2]!.trim(), year);
      if (episode) return episode;
    }
    if (++lookups >= 3) break;
  }
  return null;
}
