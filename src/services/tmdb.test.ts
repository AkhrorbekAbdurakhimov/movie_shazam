import test from "node:test";
import assert from "node:assert/strict";
import { findMedia, findMovie, getMedia, trailers, type MovieDetails } from "./tmdb.js";
import { formatMovie } from "../format.js";
import { captionMatch } from "./caption-match.js";

test("TV lookup resolves caption titles and formats series links", async () => {
  const originalFetch = globalThis.fetch;
  const originalToken = process.env.TMDB_ACCESS_TOKEN;
  process.env.TMDB_ACCESS_TOKEN = "test-token";
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    if (url.pathname === "/3/search/movie") return Response.json({ results: [{ id: 1, title: "Unrelated Film", release_date: "2026-01-01" }] });
    if (url.pathname === "/3/search/tv") return Response.json({ results: [{ id: 303630, name: "Cupertino", first_air_date: "2026-10-08" }] });
    return Response.json({ id: 303630, name: "Cupertino", original_name: "Cupertino", first_air_date: "2026-10-08", genres: [] });
  };
  try {
    const ref = await findMedia("Cupertino", 2026);
    assert.deepEqual(ref, { id: 303630, type: "tv" });
    assert.deepEqual(await captionMatch("Video by cinemaahq\n🎬 CUPERTINO (2026)\n\nA legal drama."), ref);
    assert.equal(await captionMatch("Maybe Cupertino, not sure"), null);
    assert.equal(await captionMatch("A generic scene (2026)"), null);
    const show = await getMedia(ref!, "en");
    const text = formatMovie(show, 0.9, "en");
    assert.match(text, /Cupertino/);
    assert.match(text, /TV series/);
    assert.match(text, /themoviedb.org\/tv\/303630/);
    const fallbackText = formatMovie(show, 1, "en", true);
    assert.match(fallbackText, /Unverified local suggestion/);
    assert.match(fallbackText, /Gemini is unavailable/);
    assert.equal(await findMedia("Cupertino", 2025), null);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.TMDB_ACCESS_TOKEN;
    else process.env.TMDB_ACCESS_TOKEN = originalToken;
  }
});

test("Russian and Uzbek details come from TMDB's translations, with English for any field nobody translated", async () => {
  const originalFetch = globalThis.fetch;
  const originalToken = process.env.TMDB_ACCESS_TOKEN;
  process.env.TMDB_ACCESS_TOKEN = "test-token";
  const requests: URL[] = [];
  let translations: unknown[] = [];
  const empty = { production_countries: [], credits: { cast: [], crew: [] }, videos: { results: [] }, "watch/providers": { results: {} } };
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    requests.push(url);
    const withTranslations = url.searchParams.get("append_to_response")?.split(",").includes("translations");
    if (url.pathname === "/3/movie/603") return Response.json({ ...empty, id: 603, title: "The Matrix", original_title: "The Matrix",
      original_language: "en", overview: "A hacker learns the truth.", release_date: "1999-03-30", runtime: 136,
      genres: [{ id: 878, name: "Science Fiction" }, { id: 28, name: "Action" }], production_countries: [{ iso_3166_1: "US", name: "United States of America" }],
      ...(withTranslations ? { translations: { translations } } : {}) });
    if (url.pathname === "/3/tv/1396") return Response.json({ id: 1396, name: "Breaking Bad", original_name: "Breaking Bad", original_language: "en",
      overview: "A teacher turns to crime.", first_air_date: "2008-01-20", genres: [{ id: 18, name: "Drama" }],
      translations: { translations: [{ iso_639_1: "ru", iso_3166_1: "RU", data: { name: "Во все тяжкие", overview: "Учитель химии становится преступником." } }] } });
    if (url.pathname === "/3/movie/1000") return Response.json({ ...empty, id: 1000, title: "Brother", original_title: "Брат", original_language: "ru",
      overview: "Danila goes to St Petersburg.", genres: [], translations: { translations: [{ iso_639_1: "ru", iso_3166_1: "RU", data: { title: "", overview: "" } }] } });
    throw new Error(`Unexpected request to ${url.pathname}`);
  };
  const matrix = { id: 603, type: "movie" } as const;
  try {
    const english = await getMedia(matrix, "en");
    assert.deepEqual([requests.at(-1)!.searchParams.get("language"), requests.at(-1)!.searchParams.get("append_to_response")],
      ["en-US", "credits,videos,watch/providers"], "English needs no translations");
    assert.equal(requests.at(-1)!.searchParams.has("include_video_language"), false, "English trailers only, as before");
    assert.deepEqual([english.title, english.overview], ["The Matrix", "A hacker learns the truth."]);
    assert.equal("translations" in english, false);

    translations = [
      { iso_639_1: "uk", iso_3166_1: "UA", data: { title: "Матриця", overview: "Хакер дізнається правду." } },
      { iso_639_1: "ru", iso_3166_1: "RU", data: { title: "Матрица", overview: "" } },
    ];
    const russian = await getMedia(matrix, "ru");
    assert.deepEqual([requests.at(-1)!.searchParams.get("language"), requests.at(-1)!.searchParams.get("append_to_response")],
      ["en-US", "credits,videos,watch/providers,translations"], "one request: English details and the translations");
    assert.equal(requests.at(-1)!.searchParams.get("include_video_language"), "ru,en", "Russian and English trailers");
    assert.deepEqual([russian.title, russian.original_title, russian.overview], ["Матрица", "The Matrix", "A hacker learns the truth."],
      "the empty Russian overview falls back to English");
    const card = formatMovie(russian, 1, "ru");
    assert.match(card, /^🎬 <b>Матрица<\/b> \(1999\)\n<i>The Matrix<\/i>\n/, "the original title keeps its own line");
    assert.match(card, /\n🎭 фантастика, боевик\n/);
    assert.match(card, /\n⏱️ 2 ч 16 мин · Соедин[её]нные Штаты/);
    assert.match(card, /\n📝 A hacker learns the truth\.\n/);
    assert.match(card, /<a href="https:\/\/www\.themoviedb\.org\/movie\/603">TMDB<\/a>$/);

    // TMDB has few Uzbek translations: whatever exists is used, and the rest stays English.
    translations.push({ iso_639_1: "uz", iso_3166_1: "UZ", data: { title: "", overview: "Xaker haqiqatni bilib oladi." } });
    const uzbek = await getMedia(matrix, "uz");
    assert.equal(requests.at(-1)!.searchParams.get("include_video_language"), "uz,en,ru", "Uzbek, English and Russian trailers");
    assert.deepEqual([uzbek.title, uzbek.overview], ["The Matrix", "Xaker haqiqatni bilib oladi."]);
    translations = [];
    const untranslated = await getMedia(matrix, "uz");
    assert.deepEqual([untranslated.title, untranslated.overview], ["The Matrix", "A hacker learns the truth."]);
    const uzbekCard = formatMovie(untranslated, 0.5, "uz");
    assert.match(uzbekCard, /^🤔 <i>Taxminimcha, bu — lekin aniq emas:<\/i>\n\n🎬 <b>The Matrix<\/b> \(1999\)\n\n/, "no original-title line when it is the same");
    assert.match(uzbekCard, /\n🎭 ilmiy fantastika, jangari\n⏱️ 2 soat 16 daqiqa · Amerika Qo.shma Shtatlari\n/);

    const series = await getMedia({ id: 1396, type: "tv" }, "ru");
    assert.deepEqual([series.title, series.original_title, series.overview], ["Во все тяжкие", "Breaking Bad", "Учитель химии становится преступником."],
      "series translations carry a name, not a title");
    assert.match(formatMovie(series, 1, "ru"), /^📺 <b>Во все тяжкие<\/b> \(2008\) · сериал\n<i>Breaking Bad<\/i>\n\n🎭 драма\n/);

    // A Russian film needs no Russian translation: its original title is the Russian one.
    const brother = await getMedia({ id: 1000, type: "movie" }, "ru");
    assert.deepEqual([brother.title, brother.overview], ["Брат", "Danila goes to St Petersburg."]);
    assert.equal((await getMedia({ id: 1000, type: "movie" }, "en")).title, "Brother");
  } finally {
    globalThis.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.TMDB_ACCESS_TOKEN;
    else process.env.TMDB_ACCESS_TOKEN = originalToken;
  }
});

test("trailers come in the reader's language, with English beside them, and Uzbek readers also get the Russian one", () => {
  const video = (key: string, iso_639_1: string | null, type = "Trailer", site = "YouTube") => ({ key, site, type, official: true, iso_639_1 });
  const movie = (results: ReturnType<typeof video>[]): MovieDetails => ({ id: 603, media_type: "movie", title: "The Matrix", original_title: "The Matrix",
    genres: [], production_countries: [], credits: { cast: [], crew: [] }, videos: { results }, "watch/providers": { results: {} } });
  const matrix = movie([video("ru-teaser", "ru", "Teaser"), video("en-1", "en"), video("ru-vimeo", "ru", "Trailer", "Vimeo"), video("ru-1", "ru"), video("ru-2", "ru"), video("en-2", "en")]);
  const links = (details: MovieDetails, language: "uz" | "ru" | "en") => formatMovie(details, 1, language).split("\n").at(-1);

  assert.deepEqual(trailers(matrix, "ru"), [{ key: "ru-1", language: "ru" }, { key: "en-1", language: "en" }], "the first YouTube trailer in each language");
  assert.equal(links(matrix, "ru"), '🔗 <a href="https://youtu.be/ru-1">Трейлер (RU)</a> · <a href="https://youtu.be/en-1">Трейлер (EN)</a> · ' +
    '<a href="https://www.themoviedb.org/movie/603">TMDB</a>');
  assert.equal(links(matrix, "uz"), '🔗 <a href="https://youtu.be/en-1">Treyler (EN)</a> · <a href="https://youtu.be/ru-1">Treyler (RU)</a> · ' +
    '<a href="https://www.themoviedb.org/movie/603">TMDB</a>');
  assert.equal(links(matrix, "en"), '🔗 <a href="https://youtu.be/en-1">Trailer</a> · <a href="https://www.themoviedb.org/movie/603">TMDB</a>', "English as before");

  const englishOnly = movie([video("en-1", "en")]);
  assert.equal(links(englishOnly, "ru"), '🔗 <a href="https://youtu.be/en-1">Трейлер</a> · <a href="https://www.themoviedb.org/movie/603">TMDB</a>',
    "one trailer needs no language tag");
  const uzbekToo = movie([video("ru-1", "ru"), video("uz-1", "uz"), video("en-1", "en")]);
  assert.deepEqual(trailers(uzbekToo, "uz").map(trailer => trailer.key), ["uz-1", "en-1"], "at most two, best first");
  assert.deepEqual(trailers(movie([video("old", null), video("fr-1", "fr")]), "ru"), [{ key: "old", language: "" }],
    "a trailer in none of the reader's languages is still better than none");
  assert.deepEqual(trailers(movie([video("ru-teaser", "ru", "Teaser")]), "ru"), []);
  assert.doesNotMatch(formatMovie(movie([]), 1, "ru"), /Трейлер/);
});

test("TMDB lookup rejects unrelated search hits and wrong-year remakes", async () => {
  const originalFetch = globalThis.fetch;
  const originalToken = process.env.TMDB_ACCESS_TOKEN;
  process.env.TMDB_ACCESS_TOKEN = "test-token";
  try {
    globalThis.fetch = async () => Response.json({ results: [
      { id: 1, title: "Different film", release_date: "2020-01-01" },
      { id: 2, title: "Target Film", release_date: "1990-01-01" },
      { id: 3, title: "Target Film", release_date: "2020-01-01" },
    ] });
    assert.equal(await findMovie("Target Film", 2020), 3);
    assert.equal(await findMovie("Made-up title", 2020), null);
    assert.equal(await findMovie("Target Film", 2005), null);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.TMDB_ACCESS_TOKEN;
    else process.env.TMDB_ACCESS_TOKEN = originalToken;
  }
});

test("reviewed Uzbek caption aliases apply across posts but require the confirmed year", async () => {
  const originalFetch = globalThis.fetch;
  const originalToken = process.env.TMDB_ACCESS_TOKEN;
  process.env.TMDB_ACCESS_TOKEN = "test-token";
  globalThis.fetch = async () => Response.json({ results: [] });
  try {
    assert.deepEqual(await captionMatch("🎬 KINO NOMI:\nQinidan chiqqan pichoqlar 2 (2022)"), { id: 661374, type: "movie" });
    assert.equal(await captionMatch("Qinidan chiqqan pichoqlar 2 (2021)"), null);
    assert.equal(await captionMatch("Qinidan chiqqan pichoqlar 3 (2022)"), null);
    assert.equal(await captionMatch("The Matrix (1999)"), null, "the rejected guess must not become an alias");
  } finally {
    globalThis.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.TMDB_ACCESS_TOKEN;
    else process.env.TMDB_ACCESS_TOKEN = originalToken;
  }
});

test("TMDB movie aliases require exact catalog evidence and the correct release year", async () => {
  const originalFetch = globalThis.fetch;
  const originalToken = process.env.TMDB_ACCESS_TOKEN;
  process.env.TMDB_ACCESS_TOKEN = "test-token";
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    if (url.pathname === "/3/search/movie") return Response.json({ results: [
      { id: 661374, title: "Glass Onion: A Knives Out Mystery", original_title: "Glass Onion: A Knives Out Mystery", release_date: "2022-11-23", popularity: 20 },
    ] });
    assert.equal(url.pathname, "/3/movie/661374/alternative_titles");
    return Response.json({ id: 661374, titles: [{ iso_3166_1: "US", title: "Knives Out 2", type: "working title" }] });
  };
  try {
    assert.equal(await findMovie("Knives Out 2", 2022), 661374);
    assert.equal(await findMovie("Knives Out 2", 2021), null);
    assert.equal(await findMovie("Invented film", 2022), null);
    assert.equal(await findMovie("Knives Out 2", null), null, "an alias without a known year is insufficient");
  } finally {
    globalThis.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.TMDB_ACCESS_TOKEN;
    else process.env.TMDB_ACCESS_TOKEN = originalToken;
  }
});

test("a release year off by one resolves only an exact, unique movie title", async () => {
  const originalFetch = globalThis.fetch;
  const originalToken = process.env.TMDB_ACCESS_TOKEN;
  process.env.TMDB_ACCESS_TOKEN = "test-token";
  let catalog = [
    { id: 27205, title: "Inception", release_date: "2010-07-15", popularity: 50 },
    { id: 900, title: "Inception: The Cobol Job", release_date: "2010-12-07", popularity: 5 },
  ];
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    assert.equal(url.pathname, "/3/search/movie", "an exact title needs no alias lookups");
    const year = url.searchParams.get("year");
    return Response.json({ results: catalog.filter(movie => !year || movie.release_date.startsWith(year)) });
  };
  try {
    assert.equal(await findMovie("Inception", 2011), 27205, "one year late");
    assert.equal(await findMovie("Inception", 2009), 27205, "one year early");
    assert.equal(await findMovie("Inception", 2012), null, "two years away is a different film or a wrong guess");
    catalog = [
      { id: 1, title: "Twin Title", release_date: "2009-05-01", popularity: 1 },
      { id: 2, title: "Twin Title", release_date: "2011-05-01", popularity: 1 },
      { id: 3, title: "Remade", release_date: "2010-01-01", popularity: 1 },
      { id: 4, title: "Remade", release_date: "2011-01-01", popularity: 1 },
    ];
    assert.equal(await findMovie("Twin Title", 2010), null, "two neighbouring films are ambiguous");
    assert.equal(await findMovie("Remade", 2011), 4, "an exact year still wins over a neighbour");
    assert.equal(await findMovie("Remade", 2010), 3);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.TMDB_ACCESS_TOKEN;
    else process.env.TMDB_ACCESS_TOKEN = originalToken;
  }
});

test("TMDB alias lookup rejects ambiguity and bounds extra catalog requests", async () => {
  const originalFetch = globalThis.fetch;
  const originalToken = process.env.TMDB_ACCESS_TOKEN;
  process.env.TMDB_ACCESS_TOKEN = "test-token";
  let candidateCount = 2;
  let detailCalls = 0;
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    if (url.pathname === "/3/search/movie") return Response.json({ results:
      Array.from({ length: candidateCount }, (_, i) => ({ id: i + 1, title: `Different film ${i}`, release_date: "2022-01-01", popularity: 20 })),
    });
    detailCalls++;
    return Response.json({ titles: [{ title: "Shared Alias" }] });
  };
  try {
    assert.equal(await findMovie("Shared Alias", 2022), null, "two catalog matches must not choose the first film");
    assert.equal(detailCalls, 2);
    candidateCount = 4; detailCalls = 0;
    assert.equal(await findMovie("Shared Alias", 2022), null);
    assert.equal(detailCalls, 0, "an oversized candidate set must not fan out into catalog requests");
  } finally {
    globalThis.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.TMDB_ACCESS_TOKEN;
    else process.env.TMDB_ACCESS_TOKEN = originalToken;
  }
});
