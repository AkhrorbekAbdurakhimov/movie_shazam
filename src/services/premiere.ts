import { captionTitles } from "./caption-match.js";
import type { MovieDetails } from "./tmdb.js";

/**
 * Vision models know only the films released before they were trained. Shown a clip from a
 * brand-new one, they can name an older film that looks like it, with high confidence: Yangi TV's
 * reel "Arvoh askar - PREMYERA!" is Ghost Soldier (2026), and Gemini answered The Beekeeper (2024)
 * above the 0.90 bar. So when the post presents its clip as a premiere or a new film, an AI answer
 * released long before then cannot be right.
 *
 * Kino captions are noisy, so only clear markers count:
 * - premiere: Uzbek premyera (premyerasi, prem’yera…), Russian and Uzbek Cyrillic премьера
 *   (премьеры, премьерный, премьераси…), English premiere, also with kino-/кино- in front;
 * - new film: English "new film" / "new movie" and Russian "новый фильм", in the singular.
 * Not counted:
 * - premier and премьер on their own: Premier League, the prime minister, the PREMIER streaming
 *   service; Premiere Pro, the video editor; "premiered", which looks back;
 * - tele- compounds such as телепремьера: a film's first showing on TV comes long after its release;
 * - Uzbek "yangi film" / "yangi kino": channels use it for any newly uploaded dub, whatever the
 *   film's age, and "Yangi TV" is a channel name;
 * - plurals, as in "new movies every day";
 * - hashtags, @accounts and links, which accounts add to every post.
 */

/** An answer released more than this many months ago cannot be the new film a post announces. */
export const PREMIERE_MAX_AGE_MONTHS = 12;

/** The marker must be a whole word: account names such as premyera_uz or kino.premyera are not. */
const BEFORE = String.raw`(?<![\p{L}\p{N}_]|[\p{L}\p{N}]\.)`;
const AFTER = String.raw`(?![\p{L}\p{N}_]|\.[\p{L}\p{N}])`;
/** The apostrophes Uzbek writers use, here for the Russian soft sign: prem’yera, prem'yera. */
const APOSTROPHE = "['’ʼʻ‘`]";
const MARKERS = [
  // Uzbek and transliterated Russian, with any suffix: premyera, premyerasi, prem’yera, premiera, premera.
  String.raw`(?:kino)?prem(?:${APOSTROPHE}?y|i)?era\p{L}*`,
  // Russian and Uzbek Cyrillic премьера in its forms, and премьерный; not премьер itself.
  String.raw`(?:кино)?премь?ер(?:а\p{L}*|ы|е|у|ой|ою|н\p{L}+)`,
  // English, and French première; not Premiere Pro.
  String.raw`premi[eè]r(?:e|es|ing)(?![\s-]*pro(?![\p{L}\p{N}_]))`,
  String.raw`new[\s-]+(?:film|movie)`,
  String.raw`нов(?:ый|ого|ому|ым|ом)\s+фильм(?:а|у|ом|е)?`,
];
const MARKER = new RegExp(`${BEFORE}(?:${MARKERS.join("|")})${AFTER}`, "u");
/** Links, hashtags and @accounts say nothing about this one post. */
const IGNORED = /(?:https?:\/\/|www\.)\S+|[#@][\p{L}\p{N}_.]+/gu;

/** The word that presents the post's clip as a premiere or a new film, or null. */
export function premiereMarker(caption: string | undefined): string | null {
  if (!caption) return null;
  // NFKC turns styled letters such as 𝗣𝗥𝗘𝗠𝗬𝗘𝗥𝗔 into plain ones.
  const text = caption.normalize("NFKC").toLowerCase().replace(IGNORED, " ");
  return text.match(MARKER)?.[0] ?? null;
}

type ReleaseDates = Partial<Pick<MovieDetails, "release_date" | "last_air_date" | "next_episode_to_air">>;

/** The dates the title came out, oldest first: a film's release; a series' first, latest and next episodes. */
function releaseDates(media: ReleaseDates): string[] {
  return [media.release_date, media.last_air_date, media.next_episode_to_air?.air_date]
    .filter((date): date is string => typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date))
    .sort();
}

/** The newest date the title came out. A series that is still airing counts from its latest episode. */
export function latestRelease(media: ReleaseDates): string | undefined {
  return releaseDates(media).at(-1);
}

export interface PremiereConflict { marker: string; released: string }

/**
 * Set when the caption presents the clip as a premiere or a new film but the answer came out more
 * than PREMIERE_MAX_AGE_MONTHS before `now`. A title with no known date is not held against it.
 */
export function premiereConflict(caption: string | undefined, media: ReleaseDates, now = new Date()): PremiereConflict | null {
  const marker = premiereMarker(caption);
  const released = latestRelease(media);
  if (!marker || !released) return null;
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - PREMIERE_MAX_AGE_MONTHS);
  return released < cutoff.toISOString().slice(0, 10) ? { marker, released } : null;
}

/**
 * Kino captions often name the film with its year, as in "🎞️ 30 Days (2026)". When TMDB has no such
 * title, the caption step finds nothing and the clip goes to the AI models, but the year still rules
 * films out. An Instagram reel captioned that way showed Colony (2026), and Gemini answered The Legend
 * of the Blue Sea, a series that aired in 2016 and 2017, above the 0.90 bar.
 *
 * So an AI answer must have come out within CAPTION_YEAR_SLACK years of a year the caption gives on a
 * title line, the lines the caption step reads (`captionTitles`). One year either way allows for a
 * festival or late-December premiere. Years anywhere else, as in hashtags, links, @accounts or running
 * text, don't count. A caption with a wrong year, such as the year a dub came out, costs a right
 * answer too, but at no charge, like a mislabelled premiere.
 */
export const CAPTION_YEAR_SLACK = 1;

export interface CaptionYearConflict { years: number[]; released: string; latest: string }

/**
 * Set when the caption names the film with a year and the answer came out more than CAPTION_YEAR_SLACK
 * years away from every year it gives. A series counts each year from its first episode to its newest,
 * so a caption naming a later season's year still fits. A title with no known date is not held against it.
 */
export function captionYearConflict(caption: string | undefined, media: ReleaseDates): CaptionYearConflict | null {
  const years = [...new Set(captionTitles(caption).map(title => title.year))];
  const dates = releaseDates(media);
  if (!years.length || !dates.length) return null;
  const released = dates[0]!;
  const latest = dates.at(-1)!;
  const from = Number(released.slice(0, 4)) - CAPTION_YEAR_SLACK;
  const to = Number(latest.slice(0, 4)) + CAPTION_YEAR_SLACK;
  return years.some(year => year >= from && year <= to) ? null : { years, released, latest };
}
