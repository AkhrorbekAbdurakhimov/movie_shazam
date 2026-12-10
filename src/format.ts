import { config } from "./config.js";
import { countryName, genreName, messages, type Language } from "./i18n.js";
import type { CachedAnswer } from "./services/answer-cache.js";
import { trailers, type MovieDetails, type MediaReference, type TVEpisodeReference } from "./services/tmdb.js";
import type { SubtitleMatch } from "./services/subtitle-match.js";
import type { WebMatch } from "./services/web-match.js";

/** Telegram HTML parse mode only permits a handful of tags; escape everything else. */
function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/** For an episode match, name the episode; the card below describes the series. */
function episodeLines(reference: MediaReference | TVEpisodeReference, language: Language): string {
  if (!("episode" in reference)) return "";
  const episode = reference.episode;
  return "\n\n" + messages[language].episode(escapeHtml(episode.name), episode.year, episode.season, episode.number);
}

export function formatCaptionAttribution(reference: MediaReference | TVEpisodeReference, language: Language): string {
  const t = messages[language];
  return `${t.captionNamesTitle} ${t.notVerified}` + episodeLines(reference, language);
}

/** Sites are named but not linked: matching pages include unlicensed reposts. */
export function formatWebAttribution(match: WebMatch, language: Language): string {
  const t = messages[language];
  return `${t.webNamesTitle} ${t.notVerified}\n\n` +
    t.foundOn(escapeHtml(match.hosts.slice(0, 3).join(", ")), escapeHtml(match.line)) + episodeLines(match.reference, language);
}

export function formatSubtitleAttribution(match: Pick<SubtitleMatch, "matchedQuotes">, language: Language): string {
  const t = messages[language];
  return `${t.subtitleMatch} ${t.notVerified}\n\n` + t.matchedLine(escapeHtml((match.matchedQuotes[0] ?? "").slice(0, 180)));
}

/** A link to the post whose caption named the title. */
export function formatOriginalPost(link: string, language: Language): string {
  return `<a href="${link}">${messages[language].originalPost}</a>`;
}

/** A link answered before: the original reply's source wording, under a label saying so. */
export function formatCachedAnswer(answer: CachedAnswer, movie: MovieDetails, link: string, language: Language): string {
  const t = messages[language];
  const label = `${t.foundEarlier}\n`;
  const card = formatMovie(movie, 1, language);
  switch (answer.source) {
    case "caption": return `${label}${formatCaptionAttribution(answer.reference, language)}\n\n${card}\n\n${formatOriginalPost(link, language)}`;
    case "web": return `${label}${formatWebAttribution(answer, language)}\n\n${card}`;
    case "subtitle": return `${label}${formatSubtitleAttribution(answer, language)}\n\n${card}`;
    case "vision": return `${label}${t.recognizedByModels}\n\n${card}${formatAlternatives(answer.alternatives, language)}`;
  }
}

function runtime(minutes: number | undefined, language: Language): string | null {
  if (!minutes) return null;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours ? messages[language].hoursMinutes(hours, rest) : messages[language].minutes(rest);
}

/**
 * The movie card. Title and overview arrive in the reader's language where TMDB has them
 * (see getMedia), and so do trailers (see trailers); genre and country names are translated here;
 * people's names stay as TMDB lists them.
 */
export function formatMovie(movie: MovieDetails, confidence: number, language: Language, tentative = false): string {
  const t = messages[language];
  const year = movie.release_date?.slice(0, 4);
  const director = movie.credits.crew.find((person) => person.job === "Director")?.name;
  const cast = movie.credits.cast
    .slice(0, 4)
    .map((person) => person.name)
    .join(", ");
  const genres = movie.genres.map((genre) => genreName(genre, language)).join(", ");
  const providers = movie["watch/providers"].results[config.watchRegion];
  const streaming = providers?.flatrate?.map((p) => p.provider_name).join(", ");

  const lines: string[] = [];

  // Below ~0.75 the answer is a suggestion, not a result. Say so up front.
  if (tentative) {
    lines.push(`${t.tentativeWarning}\n`);
  } else if (confidence < 0.75) lines.push(`${t.bestGuess}\n`);

  lines.push(
    `${movie.media_type === "tv" ? "📺" : "🎬"} <b>${escapeHtml(movie.title)}</b>${year ? ` (${year})` : ""}${movie.media_type === "tv" ? ` · ${t.tvSeries}` : ""}`,
  );
  if (movie.original_title !== movie.title) {
    lines.push(`<i>${escapeHtml(movie.original_title)}</i>`);
  }
  lines.push("");

  if (movie.vote_average && movie.vote_count) {
    lines.push(
      `⭐ ${movie.vote_average.toFixed(1)}/10 <i>(${t.votes(movie.vote_count)})</i>`,
    );
  }
  if (genres) lines.push(`🎭 ${escapeHtml(genres)}`);
  if (director) lines.push(`🎥 ${escapeHtml(director)}`);
  if (cast) lines.push(`👥 ${escapeHtml(cast)}`);

  const length = runtime(movie.runtime, language);
  const country = movie.production_countries[0];
  const meta = [length, country && countryName(country, language)].filter(Boolean).join(" · ");
  if (meta) lines.push(`⏱️ ${escapeHtml(meta)}`);

  if (movie.overview) {
    lines.push("", `📝 ${escapeHtml(movie.overview)}`);
  }

  if (streaming) lines.push("", `📺 ${escapeHtml(streaming)}`);

  const links: string[] = [];
  const trailerLinks = trailers(movie, language);
  for (const trailer of trailerLinks) {
    // Two trailers say which language each is in: "Трейлер (RU) · Трейлер (EN)".
    const label = trailerLinks.length > 1 ? `${t.trailer} (${trailer.language.toUpperCase()})` : t.trailer;
    links.push(`<a href="https://youtu.be/${trailer.key}">${label}</a>`);
  }
  if (movie.imdb_id) {
    links.push(`<a href="https://www.imdb.com/title/${movie.imdb_id}/">IMDb</a>`);
  }
  links.push(`<a href="https://www.themoviedb.org/${movie.media_type ?? "movie"}/${movie.id}">TMDB</a>`);
  lines.push("", `🔗 ${links.join(" · ")}`);

  return lines.join("\n");
}

export function formatAlternatives(titles: string[], language: Language): string {
  if (titles.length === 0) return "";
  return `\n\n<i>${messages[language].alsoCouldBe}</i> ${titles.map(escapeHtml).join(", ")}`;
}
