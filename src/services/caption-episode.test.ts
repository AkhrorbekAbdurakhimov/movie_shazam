import test from "node:test";
import assert from "node:assert/strict";
import { captionMatch } from "./caption-match.js";

test("episode captions require an exact series, episode name and episode air year", async (t) => {
  const originalFetch = globalThis.fetch;
  const originalToken = process.env.TMDB_ACCESS_TOKEN;
  process.env.TMDB_ACCESS_TOKEN = "test-token";
  let episodeYear = 2024;
  let episodeName = "Megan's Story";
  let ambiguous = false;
  let seriesName = "Accused";
  let tooManyShows = false;
  let tooManySeasons = false;
  const calls: URL[] = [];
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    calls.push(url);
    assert.equal(url.hostname, "api.themoviedb.org", "caption lookup must not call AI");
    if (url.pathname === "/3/search/movie") return Response.json({ results: [] });
    if (url.pathname === "/3/search/tv") return Response.json({ results: [
      { id: 202097, name: seriesName, first_air_date: "2023-01-22" },
      ...(ambiguous ? [{ id: 42, name: "Accused", first_air_date: "2022-01-01" }] : []),
      ...(tooManyShows ? [42, 43, 44].map(id => ({ id, name: "Accused", first_air_date: "2023-01-01" })) : []),
    ] });
    if (/\/season\/2$/.test(url.pathname)) return Response.json({ episodes: [
      { name: episodeName, season_number: 2, episode_number: 8, air_date: `${episodeYear}-12-03` },
    ] });
    if (/\/season\/1$/.test(url.pathname)) return Response.json({ episodes: [] });
    return Response.json({ seasons: [
      { season_number: 1, air_date: "2023-01-22" },
      { season_number: 2, air_date: "2024-10-08" },
      ...(tooManySeasons ? [3, 4].map(season_number => ({ season_number, air_date: "2024-01-01" })) : []),
    ] });
  };
  try {
    await t.test("uses the episode year even when the series premiered earlier", async () => {
      calls.length = 0;
      const ref = await captionMatch("🎬 Accused: Megan’s Story (2024)\nA repost description.");
      assert.deepEqual(ref, { id: 202097, type: "tv", episode: { name: "Megan's Story", season: 2, number: 8, year: 2024 } });
      assert.ok(calls.some(url => url.searchParams.get("query") === "Accused" && !url.searchParams.has("first_air_date_year")));
      const { formatCaptionAttribution } = await import("../format.js");
      const attribution = formatCaptionAttribution(ref!, "en");
      assert.match(attribution, /caption/);
      assert.match(attribution, /not been independently verified/);
      assert.match(attribution, /Megan's Story.*2024.*S2E8/);
    });
    await t.test("rejects the wrong episode year", async () => {
      episodeYear = 2023;
      assert.equal(await captionMatch("Accused: Megan’s Story (2024)"), null);
      episodeYear = 2024;
    });
    await t.test("rejects a similar episode title", async () => {
      episodeName = "Another Story";
      assert.equal(await captionMatch("Accused: Megan’s Story (2024)"), null);
      episodeName = "Megan's Story";
    });
    await t.test("does not weaken the normal series premiere-year check", async () => {
      assert.equal(await captionMatch("Accused (2024)"), null);
    });
    await t.test("rejects ambiguous series with the same episode and year", async () => {
      ambiguous = true;
      assert.equal(await captionMatch("Accused: Megan’s Story (2024)"), null);
      ambiguous = false;
    });
    await t.test("does not use an unrelated series search result", async () => {
      seriesName = "Not Accused";
      assert.equal(await captionMatch("Accused: Megan’s Story (2024)"), null);
      seriesName = "Accused";
    });
    await t.test("does not scan more than three exact-name series", async () => {
      calls.length = 0; tooManyShows = true;
      assert.equal(await captionMatch("Accused: Megan’s Story (2024)"), null);
      assert.equal(calls.some(url => /\/tv\/\d/.test(url.pathname)), false);
      tooManyShows = false;
    });
    await t.test("does not scan more than three relevant seasons", async () => {
      calls.length = 0; tooManySeasons = true;
      assert.equal(await captionMatch("Accused: Megan’s Story (2024)"), null);
      assert.equal(calls.some(url => url.pathname.includes("/season/")), false);
      tooManySeasons = false;
    });
    await t.test("escapes episode names in Telegram attribution", async () => {
      const { formatCaptionAttribution } = await import("../format.js");
      const text = formatCaptionAttribution({ id: 1, type: "tv", episode: { name: "A <Story> & More", season: 1, number: 2, year: 2024 } }, "en");
      assert.match(text, /A &lt;Story&gt; &amp; More/);
      assert.doesNotMatch(text, /<Story>/);
    });
  } finally {
    globalThis.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.TMDB_ACCESS_TOKEN;
    else process.env.TMDB_ACCESS_TOKEN = originalToken;
  }
});
