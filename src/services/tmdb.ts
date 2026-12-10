import { config } from "../config.js";
import type { Language } from "../i18n.js";

const BASE = "https://api.themoviedb.org/3";

async function tmdb<T>(path: string, params: Record<string, string> = {}): Promise<T> {
  const url = new URL(BASE + path);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);

  const response = await fetch(url, {
    signal: AbortSignal.timeout(10_000),
    headers: {
      Authorization: `Bearer ${config.tmdbAccessToken}`,
      Accept: "application/json",
    },
  });

  if (!response.ok) {
    throw new Error(`TMDB ${path} failed: ${response.status} ${response.statusText}`);
  }
  return (await response.json()) as T;
}

interface SearchResult {
  total_pages?: number;
  results: Array<{ id: number; title: string; original_title?: string; release_date?: string; popularity: number }>;
}

export interface MovieDetails {
  media_type?: "movie" | "tv";
  id: number;
  title: string;
  original_title: string;
  /** ISO 639-1, such as "en" or "ru". */
  original_language?: string;
  release_date?: string;
  /** Series only: the latest episode's air date, and the next episode when one is scheduled. */
  last_air_date?: string;
  next_episode_to_air?: { air_date?: string } | null;
  overview?: string;
  runtime?: number;
  vote_average?: number;
  vote_count?: number;
  imdb_id?: string;
  poster_path?: string | null;
  genres: Array<{ id: number; name: string }>;
  production_countries: Array<{ iso_3166_1: string; name: string }>;
  credits: {
    cast: Array<{ name: string; order: number }>;
    crew: Array<{ name: string; job: string }>;
  };
  videos: { results: Array<{ key: string; site: string; type: string; official: boolean; iso_639_1?: string | null }> };
  "watch/providers": {
    results: Record<string, { link?: string; flatrate?: Array<{ provider_name: string }> }>;
  };
}

/** Find a TMDB id for a title the identification model gave us. Returns null if nothing matches. */
export async function findMovie(title: string, year: number | null): Promise<number | null> {
  const query = { query: title, include_adult: "false" };
  const normalise = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  type Movie = SearchResult["results"][number];
  const sameTitle = (movie: Movie) =>
    normalise(movie.title) === normalise(title) || (!!movie.original_title && normalise(movie.original_title) === normalise(title));
  const releaseYear = (movie: Movie) => Number(movie.release_date?.slice(0, 4));
  if (year === null) return (await tmdb<SearchResult>("/search/movie", query)).results.find(sameTitle)?.id ?? null;

  const search = await tmdb<SearchResult>("/search/movie", { ...query, year: String(year) });
  const exact = search.results.find(movie => sameTitle(movie) && releaseYear(movie) === year);
  if (exact) return exact.id;
  // A year off by one is a common slip (festival vs. theatrical release, late-December
  // premieres). Accept a neighbouring year only for an exact title that is unique there.
  const nearby = (await tmdb<SearchResult>("/search/movie", query)).results
    .filter(movie => sameTitle(movie) && Math.abs(releaseYear(movie) - year) <= 1);
  if (nearby.length === 1) return nearby[0]!.id;
  if (nearby.length > 1) return null;
  // Search is fuzzy. An alternate title must be explicitly listed in the catalog,
  // with a known, matching year; never accept the first search hit on its own.
  if ((search.total_pages ?? 1) > 1) return null;
  const candidates = search.results.filter(movie => releaseYear(movie) === year);
  if (candidates.length > 3) return null;
  const aliases = await Promise.all(candidates.map(async movie => {
    const data = await tmdb<{ titles?: Array<{ title: string }> }>(`/movie/${movie.id}/alternative_titles`);
    return data.titles?.some(alias => normalise(alias.title) === normalise(title)) ? movie.id : null;
  }));
  const ids = [...new Set(aliases.filter(id => id !== null))];
  return ids.length === 1 ? ids[0]! : null;
}

/** A translator's text for one language. Movies have `title`, series `name`; untranslated fields are empty. */
interface Translation { iso_639_1?: string; iso_3166_1?: string; data?: { title?: string; name?: string; overview?: string } }
type WithTranslations<T> = T & { translations?: { translations?: Translation[] } };

const TRANSLATION_REGIONS: Record<Exclude<Language, "en">, string> = { uz: "UZ", ru: "RU" };

/**
 * Trailer languages, best first: the reader's own, then English. Uzbek readers also get the Russian
 * trailer, which TMDB has for far more films than an Uzbek one, in a language most of them know.
 */
const TRAILER_LANGUAGES: Record<Language, readonly string[]> = { en: ["en"], ru: ["ru", "en"], uz: ["uz", "en", "ru"] };

/** English details; for another language, with TMDB's translations and trailers in the reader's languages. */
function detailParams(language: Language): Record<string, string> {
  const params = { append_to_response: "credits,videos,watch/providers", language: "en-US" };
  if (language === "en") return params;
  // Without include_video_language, the appended videos are only those in `language`: English.
  return { ...params, append_to_response: `${params.append_to_response},translations`, include_video_language: TRAILER_LANGUAGES[language].join(",") };
}

/**
 * The YouTube trailers a card links: at most two, in different languages, best first. A trailer in
 * none of the reader's languages, or with no language, is linked only when there is no other.
 */
export function trailers(movie: MovieDetails, language: Language): Array<{ key: string; language: string }> {
  const youtube = movie.videos.results.filter(video => video.site === "YouTube" && video.type === "Trailer");
  const picked: Array<{ key: string; language: string }> = [];
  for (const code of TRAILER_LANGUAGES[language]) {
    const video = youtube.find(video => video.iso_639_1 === code && !picked.some(trailer => trailer.key === video.key));
    if (video) picked.push({ key: video.key, language: code });
    if (picked.length === 2) break;
  }
  const first = youtube[0];
  return picked.length || !first ? picked : [{ key: first.key, language: first.iso_639_1 ?? "" }];
}

/**
 * Takes the title and overview in the reader's language from TMDB's translation records, field by
 * field, and keeps English for any field nobody translated. TMDB does not document what it returns
 * for a missing translation when asked for another language (users report empty fields, English,
 * or the original language), so the details are always requested in English.
 */
function localize(media: WithTranslations<MovieDetails>, language: Language): MovieDetails {
  const { translations, ...details } = media;
  if (language === "en") return details;
  const candidates = translations?.translations?.filter(item => item.iso_639_1 === language) ?? [];
  const translation = candidates.find(item => item.iso_3166_1 === TRANSLATION_REGIONS[language]) ?? candidates[0];
  const text = (value: string | undefined) => value?.trim() || undefined;
  // A film made in the reader's language may have no separate translation: its original title is theirs.
  const title = text(translation?.data?.title) ?? text(translation?.data?.name) ??
    (details.original_language === language ? details.original_title : details.title);
  return { ...details, title, overview: text(translation?.data?.overview) ?? details.overview };
}

export async function getMovie(id: number, language: Language): Promise<MovieDetails> {
  return localize(await tmdb<WithTranslations<MovieDetails>>(`/movie/${id}`, detailParams(language)), language);
}

export function posterUrl(path: string | null | undefined): string | null {
  return path ? `https://image.tmdb.org/t/p/w500${path}` : null;
}

export interface MediaReference { id: number; type: "movie" | "tv" }

export interface TVEpisodeReference extends MediaReference {
  type: "tv";
  episode: { name: string; season: number; number: number; year: number };
}

/** Caption evidence only: match an episode's air year, not the series premiere. */
export async function findTVEpisode(seriesTitle: string, episodeTitle: string, year: number): Promise<TVEpisodeReference | null> {
  const normalise = (value: string) => value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const search = await tmdb<{ total_pages?: number; results: Array<{ id: number; name: string; original_name?: string; first_air_date?: string }> }>("/search/tv", { query: seriesTitle, include_adult: "false" });
  const shows = search.results.filter(show =>
    [show.name, show.original_name].some(name => name && normalise(name) === normalise(seriesTitle)) &&
    Boolean(show.first_air_date) && Number(show.first_air_date!.slice(0, 4)) <= year);
  // Fail closed rather than scanning unbounded catalogs or choosing the first remake.
  if ((search.total_pages ?? 1) > 1 || shows.length > 3) return null;
  const matches: TVEpisodeReference[] = [];
  for (const show of shows) {
    const details = await tmdb<{ seasons: Array<{ season_number: number; air_date?: string }> }>(`/tv/${show.id}`);
    // A normal season may cross New Year. Older/missing season dates remain unresolved.
    const seasons = details.seasons.filter(season => season.season_number > 0 && season.air_date &&
      Number(season.air_date.slice(0, 4)) >= year - 1 && Number(season.air_date.slice(0, 4)) <= year);
    if (seasons.length > 3) return null;
    for (const season of seasons) {
      const data = await tmdb<{ episodes: Array<{ name: string; episode_number: number; air_date?: string }> }>(`/tv/${show.id}/season/${season.season_number}`);
      for (const episode of data.episodes) {
        if (normalise(episode.name) === normalise(episodeTitle) && Number(episode.air_date?.slice(0, 4)) === year) {
          matches.push({ id: show.id, type: "tv", episode: { name: episode.name, season: season.season_number, number: episode.episode_number, year } });
        }
      }
    }
  }
  return matches.length === 1 ? matches[0]! : null;
}

export async function findMedia(title: string, year: number | null): Promise<MediaReference | null> {
  const movieId = await findMovie(title, year);
  if (movieId) return { id: movieId, type: "movie" };
  const params: Record<string, string> = { query: title, include_adult: "false" };
  if (year) params.first_air_date_year = String(year);
  const search = await tmdb<{ results: Array<{ id: number; name: string; original_name?: string; first_air_date?: string }> }>("/search/tv", params);
  const normalise = (value: string) => value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const match = search.results.find(item =>
    [item.name, item.original_name].some(name => name && normalise(name) === normalise(title)) &&
    (year === null || Number(item.first_air_date?.slice(0, 4)) === year));
  return match ? { id: match.id, type: "tv" } : null;
}

/** Movie or series details, with the title and overview in the reader's language where TMDB has them. */
export async function getMedia(ref: MediaReference, language: Language): Promise<MovieDetails> {
  if (ref.type === "movie") return getMovie(ref.id, language);
  const show = await tmdb<WithTranslations<MovieDetails & { name: string; original_name: string; first_air_date?: string; episode_run_time?: number[]; origin_country?: string[] }>>(
    `/tv/${ref.id}`, detailParams(language));
  return localize({ ...show, media_type: "tv", title: show.name, original_title: show.original_name,
    release_date: show.first_air_date, runtime: show.episode_run_time?.[0],
    production_countries: show.production_countries ?? [],
    credits: show.credits ?? { cast: [], crew: [] }, videos: show.videos ?? { results: [] },
    "watch/providers": show["watch/providers"] ?? { results: {} },
  }, language);
}
