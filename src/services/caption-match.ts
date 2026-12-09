import { findMedia, findTVEpisode, type MediaReference, type TVEpisodeReference } from "./tmdb.js";
import { confirmedTitleMatch } from "./confirmed.js";

/** An explicit post title is source evidence, not visual confirmation. */
export async function captionMatch(caption?: string): Promise<MediaReference | TVEpisodeReference | null> {
  if (!caption) return null;
  let lookups = 0;
  for (const line of caption.slice(0, 3000).split(/\r?\n/)) {
    const match = line.trim().match(/^[^\p{L}\p{N}]*(.{2,100}?)\s*[([]((?:19|20)\d{2})[)\]]\s*$/u);
    if (!match) continue;
    const reviewed = await confirmedTitleMatch(match[1]!.trim(), Number(match[2]));
    if (reviewed) return reviewed;
    const found = await findMedia(match[1]!.trim(), Number(match[2]));
    if (found) return found;
    const parts = match[1]!.trim().match(/^([^:]{2,80}):\s*(.{2,80})$/u);
    if (parts) {
      const episode = await findTVEpisode(parts[1]!.trim(), parts[2]!.trim(), Number(match[2]));
      if (episode) return episode;
    }
    if (++lookups >= 3) break;
  }
  return null;
}
