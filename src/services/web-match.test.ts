import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { cleanPageTitle, titleWithYear, webSearch } from "./web-match.js";

const frame = (base64: string) => ({ base64, mediaType: "image/jpeg" as const });
const page = (url: string, pageTitle: string) => ({ url, pageTitle });
const FILMS = [
  { id: 661374, title: "Glass Onion: A Knives Out Mystery", release_date: "2022-11-23", popularity: 50 },
  { id: 546554, title: "Knives Out", release_date: "2019-11-27", popularity: 40 },
];

test("web image search", async (t) => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };
  let detection: unknown = {};
  let visionStatus = 200;
  const requests: Array<{ url: string; headers: Headers; body: any }> = [];
  const usageDir = await mkdtemp(path.join(tmpdir(), "movie-shazam-web-"));
  process.env.TMDB_ACCESS_TOKEN = "test-token";
  // Never touch the real usage count in data/.
  process.env.VISION_USAGE_PATH = path.join(usageDir, "usage.json");
  process.env.VISION_MONTHLY_UNITS = "1000";
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.hostname === "vision.googleapis.com") {
      requests.push({ url: String(input), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) });
      return Response.json({ responses: [{ webDetection: detection }] }, { status: visionStatus });
    }
    assert.equal(url.hostname, "api.themoviedb.org");
    const query = (url.searchParams.get("query") ?? "").toLowerCase();
    const year = url.searchParams.get("year");
    if (url.pathname !== "/3/search/movie") return Response.json({ results: [] });
    return Response.json({ results: FILMS.filter(film => film.title.toLowerCase() === query && (!year || film.release_date.startsWith(year))) });
  };
  try {
    await t.test("without VISION_API_KEY nothing is sent", async () => {
      delete process.env.VISION_API_KEY;
      assert.deepEqual(await webSearch([frame("a")]), { match: null, candidates: [], entities: [] });
      assert.equal(requests.length, 0);
    });

    process.env.VISION_API_KEY = "vision-test-key";
    await t.test("two sites naming the title resolve through the strict TMDB check", async () => {
      detection = { pagesWithMatchingImages: [
        page("https://www.imdb.com/title/tt11564570/mediaviewer", "Glass Onion: A <b>Knives Out</b> Mystery (2022) - IMDb"),
        page("https://www.themoviedb.org/movie/661374/images", "Glass Onion: A Knives Out Mystery (2022) &mdash; The Movie Database"),
      ] };
      const { match } = await webSearch([frame("a")]);
      assert.deepEqual(match, { reference: { id: 661374, type: "movie" }, line: "Glass Onion: A Knives Out Mystery (2022)", hosts: ["imdb.com", "themoviedb.org"] });
    });

    await t.test("one page alone is not enough, unless Google names the same title", async () => {
      detection = { pagesWithMatchingImages: [page("https://example.uz/kino/1", "Glass Onion: A Knives Out Mystery (2022) uzbek tilida")] };
      assert.equal((await webSearch([frame("a")])).match, null, "a single repost can mislabel a clip");
      detection = { ...detection as object, webEntities: [{ description: "Film", score: 0.9 }, { description: "Movie", score: 0.8 }] };
      assert.equal((await webSearch([frame("a")])).match, null, "generic entities do not corroborate a title");
      detection = { ...detection as object, webEntities: [{ description: "Glass Onion", score: 0.9 }] };
      assert.equal((await webSearch([frame("a")])).match?.reference.id, 661374, "Google's own description corroborates it");
      detection = { ...detection as object, webEntities: [{ description: "Glass Onion", score: 0.1 }] };
      assert.equal((await webSearch([frame("a")])).match, null, "a weak entity score does not count");
    });

    await t.test("supported titles that name different films are a conflict", async () => {
      detection = { pagesWithMatchingImages: [
        page("https://a.com/1", "Glass Onion: A Knives Out Mystery (2022)"), page("https://b.com/1", "Glass Onion: A Knives Out Mystery (2022)"),
        page("https://c.com/1", "Knives Out (2019) review"), page("https://d.com/1", "Knives Out (2019) trivia"),
      ] };
      const result = await webSearch([frame("a")]);
      assert.equal(result.match, null);
      assert.equal(result.candidates.length, 2, "candidates stay available for diagnostics");
    });

    await t.test("a wrong year does not resolve", async () => {
      detection = { pagesWithMatchingImages: [page("https://a.com/1", "Glass Onion: A Knives Out Mystery (2019)"), page("https://b.com/1", "Glass Onion: A Knives Out Mystery (2019)")] };
      assert.equal((await webSearch([frame("a")])).match, null);
    });

    await t.test("Vision failures never stop the pipeline", async () => {
      visionStatus = 403;
      assert.deepEqual(await webSearch([frame("a")]), { match: null, candidates: [], entities: [], error: "Vision HTTP 403" });
      visionStatus = 200; detection = { pagesWithMatchingImages: "not a list" };
      assert.equal((await webSearch([frame("a")])).error, "Invalid Vision response");
      detection = {};
    });

    await t.test("searches up to three middle frames, with the key in a header", async () => {
      requests.length = 0;
      await webSearch(["0", "1", "2", "3", "4"].map(frame));
      const [request] = requests;
      assert.deepEqual(request!.body.requests.map((item: any) => item.image.content), ["1", "2", "3"], "each image is a billed unit");
      assert.deepEqual(request!.body.requests[0].features, [{ type: "WEB_DETECTION", maxResults: 20 }]);
      assert.equal(request!.headers.get("x-goog-api-key"), "vision-test-key");
      assert.ok(!request!.url.includes("vision-test-key"), "the key never appears in a URL");
    });

    await t.test("the monthly unit limit trims, then pauses, searches", async () => {
      await rm(process.env.VISION_USAGE_PATH!, { force: true });
      process.env.VISION_MONTHLY_UNITS = "4"; requests.length = 0; detection = {};
      const clip = ["0", "1", "2", "3", "4"].map(frame);
      await webSearch(clip);
      await webSearch(clip);
      const paused = await webSearch(clip);
      assert.deepEqual(requests.map(request => request.body.requests.length), [3, 1], "the last unit is used, then nothing is sent");
      assert.equal(paused.error, "Monthly Vision unit limit reached");
      process.env.VISION_MONTHLY_UNITS = "1000";
    });
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of Object.keys(process.env)) if (!(key in originalEnv)) delete process.env[key];
    Object.assign(process.env, originalEnv);
    await rm(usageDir, { recursive: true, force: true });
  }
});

test("page titles are reduced to a title and year", () => {
  assert.equal(cleanPageTitle("<b>Cold</b> Mountain (2003) &amp; more&nbsp; - IMDb‎"), "Cold Mountain (2003) & more - IMDb");
  assert.equal(cleanPageTitle("Ocean&#39;s Eleven &#8211; Heist &rsquo;Night&rsquo; &#x2014; &bogus; &#99999999;"), "Ocean's Eleven – Heist ’Night’ — &bogus; &#99999999;");
  assert.equal(titleWithYear("Cold Mountain (2003) & more - IMDb"), "Cold Mountain (2003)");
  assert.equal(titleWithYear("Accused: Megan's Story [2024] | Fox"), "Accused: Megan's Story [2024]");
  assert.equal(titleWithYear("Cold Mountain - Wikipedia"), null, "no year, no candidate");
  assert.equal(titleWithYear("Top 10 films of 2003"), null, "a bare year is not a title year");
});
