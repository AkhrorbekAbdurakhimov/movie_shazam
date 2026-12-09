import test from "node:test";
import assert from "node:assert/strict";
import { findMedia, findMovie, getMedia } from "./tmdb.js";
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
    const show = await getMedia(ref!);
    const text = formatMovie(show, 0.9);
    assert.match(text, /Cupertino/);
    assert.match(text, /TV series/);
    assert.match(text, /themoviedb.org\/tv\/303630/);
    const fallbackText = formatMovie(show, 1, true);
    assert.match(fallbackText, /Unverified local suggestion/);
    assert.match(fallbackText, /Gemini is unavailable/);
    assert.equal(await findMedia("Cupertino", 2025), null);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.TMDB_ACCESS_TOKEN;
    else process.env.TMDB_ACCESS_TOKEN = originalToken;
  }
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
