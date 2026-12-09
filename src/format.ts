import { config } from "./config.js";
import type { CachedAnswer } from "./services/answer-cache.js";
import type { MovieDetails, MediaReference, TVEpisodeReference } from "./services/tmdb.js";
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
function episodeLines(reference: MediaReference | TVEpisodeReference): string {
  if (!("episode" in reference)) return "";
  const episode = reference.episode;
  return `\n\nEpisode: <b>${escapeHtml(episode.name)}</b> (${episode.year}) · S${episode.season}E${episode.number}\nSeries details below:`;
}

export function formatCaptionAttribution(reference: MediaReference | TVEpisodeReference): string {
  return "📎 The original post caption names this title. The scene has not been independently verified." + episodeLines(reference);
}

/** Sites are named but not linked: matching pages include unlicensed reposts. */
export function formatWebAttribution(match: WebMatch): string {
  return "🌐 Web pages showing this image name this title. The scene has not been independently verified." +
    `\n\nFound on ${escapeHtml(match.hosts.slice(0, 3).join(", "))}: “${escapeHtml(match.line)}”` + episodeLines(match.reference);
}

export function formatSubtitleAttribution(match: Pick<SubtitleMatch, "matchedQuotes">): string {
  return "📖 Dialogue text matches locally indexed subtitles. The scene has not been independently verified.\n\nMatched line: “" + escapeHtml((match.matchedQuotes[0] ?? "").slice(0, 180)) + "”";
}

/** A link answered before: the original reply's source wording, under a label saying so. */
export function formatCachedAnswer(answer: CachedAnswer, movie: MovieDetails, link: string): string {
  const label = "♻️ Found earlier for this link.\n";
  const card = formatMovie(movie, 1);
  switch (answer.source) {
    case "caption": return `${label}${formatCaptionAttribution(answer.reference)}\n\n${card}\n\n<a href="${link}">Original post</a>`;
    case "web": return `${label}${formatWebAttribution(answer)}\n\n${card}`;
    case "subtitle": return `${label}${formatSubtitleAttribution(answer)}\n\n${card}`;
    case "vision": return `${label}🎞️ AI models recognized this title from the clip's frames.\n\n${card}${formatAlternatives(answer.alternatives)}`;
  }
}

function runtime(minutes?: number): string | null {
  if (!minutes) return null;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours ? `${hours}h ${rest}m` : `${rest}m`;
}

export function formatMovie(movie: MovieDetails, confidence: number, tentative = false): string {
  const year = movie.release_date?.slice(0, 4);
  const director = movie.credits.crew.find((person) => person.job === "Director")?.name;
  const cast = movie.credits.cast
    .slice(0, 4)
    .map((person) => person.name)
    .join(", ");
  const genres = movie.genres.map((genre) => genre.name).join(", ");
  const trailer = movie.videos.results.find(
    (video) => video.site === "YouTube" && video.type === "Trailer",
  );
  const providers = movie["watch/providers"].results[config.watchRegion];
  const streaming = providers?.flatrate?.map((p) => p.provider_name).join(", ");

  const lines: string[] = [];

  // Below ~0.75 the answer is a suggestion, not a result. Say so up front.
  if (tentative) {
    lines.push("⚠️ <b>Unverified local suggestion</b>\nGemini is unavailable; Ollama suggested this title. It may be incorrect.\n");
  } else if (confidence < 0.75) lines.push("🤔 <i>My best guess — not certain:</i>\n");

  lines.push(
    `${movie.media_type === "tv" ? "📺" : "🎬"} <b>${escapeHtml(movie.title)}</b>${year ? ` (${year})` : ""}${movie.media_type === "tv" ? " · TV series" : ""}`,
  );
  if (movie.original_title !== movie.title) {
    lines.push(`<i>${escapeHtml(movie.original_title)}</i>`);
  }
  lines.push("");

  if (movie.vote_average && movie.vote_count) {
    lines.push(
      `⭐ ${movie.vote_average.toFixed(1)}/10 <i>(${movie.vote_count.toLocaleString()} votes)</i>`,
    );
  }
  if (genres) lines.push(`🎭 ${escapeHtml(genres)}`);
  if (director) lines.push(`🎥 ${escapeHtml(director)}`);
  if (cast) lines.push(`👥 ${escapeHtml(cast)}`);

  const length = runtime(movie.runtime);
  const country = movie.production_countries[0]?.name;
  const meta = [length, country].filter(Boolean).join(" · ");
  if (meta) lines.push(`⏱️ ${escapeHtml(meta)}`);

  if (movie.overview) {
    lines.push("", `📝 ${escapeHtml(movie.overview)}`);
  }

  if (streaming) lines.push("", `📺 ${escapeHtml(streaming)}`);

  const links: string[] = [];
  if (trailer) links.push(`<a href="https://youtu.be/${trailer.key}">Trailer</a>`);
  if (movie.imdb_id) {
    links.push(`<a href="https://www.imdb.com/title/${movie.imdb_id}/">IMDb</a>`);
  }
  links.push(`<a href="https://www.themoviedb.org/${movie.media_type ?? "movie"}/${movie.id}">TMDB</a>`);
  lines.push("", `🔗 ${links.join(" · ")}`);

  return lines.join("\n");
}

export function formatAlternatives(titles: string[]): string {
  if (titles.length === 0) return "";
  return `\n\n<i>Could also be:</i> ${titles.map(escapeHtml).join(", ")}`;
}
