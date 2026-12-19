import test from "node:test";
import assert from "node:assert/strict";
import { confirmAnswer, describeOpinion } from "./confirm.js";
import type { Identification } from "./identify.js";

const MAIN = "gemini-3.6-flash";
const FALLBACK = "fallback-model";
const frame = { base64: "aGVsbG8=", mediaType: "image/jpeg" as const };
/** What TMDB holds in this test. */
const FILMS: Record<number, { title: string; release_date: string }> = {
  1: { title: "Example", release_date: "2000-05-01" },
  2: { title: "Other film", release_date: "2001-05-01" },
};
const EXAMPLE = { id: 1, type: "movie" as const };
const naming = (title: string, year: number, confidence = 0.95, model = MAIN): Identification =>
  ({ identified: true, candidates: [{ title, year, confidence, evidence: "The setting" }], reason_if_unidentified: "", model });
const unsure = (model: string): Identification => ({ identified: false, candidates: [], reason_if_unidentified: "Not sure", model });
/** The main model's answer naming Example, with the other model's answer alongside, as both were asked at once. */
const answer = (other: Identification | undefined): Identification => ({ ...naming("Example", 2000), otherOpinion: Promise.resolve(other) });

test("an AI answer is confirmed only by a second answer naming the same film", async (t) => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };
  Object.assign(process.env, { GEMINI_API_KEY: "test-key", GEMINI_FALLBACK_MODEL: FALLBACK, GEMINI_ONLY_MIN_CONFIDENCE: "0.90", TMDB_ACCESS_TOKEN: "tmdb-test" });
  delete process.env.GEMINI_MODEL;
  /** Each model's next answers; with none left, it is not sure. */
  const next: Record<string, Identification[]> = {};
  /** The Gemini models asked, in order. */
  const asked: string[] = [];
  let tmdbDown = false;
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    if (url.hostname === "generativelanguage.googleapis.com") {
      const model = decodeURIComponent(url.pathname.match(/models\/([^:]+):/)![1]!);
      asked.push(model === FALLBACK ? "fallback" : "main");
      const reply = next[model]?.shift() ?? unsure(model);
      const body = { identified: reply.identified, candidates: reply.candidates, reason_if_unidentified: reply.reason_if_unidentified };
      return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(body) }] } }] });
    }
    if (url.hostname !== "api.themoviedb.org") throw new Error(`Unexpected request to ${url.hostname}`);
    if (tmdbDown) throw new TypeError("fetch failed");
    if (url.pathname === "/3/search/movie") {
      const results = Object.entries(FILMS).filter(([, film]) => film.title === url.searchParams.get("query"))
        .map(([id, film]) => ({ id: Number(id), title: film.title, original_title: film.title, release_date: film.release_date, popularity: 50 }));
      return Response.json({ total_pages: 1, results });
    }
    if (url.pathname === "/3/search/tv") return Response.json({ total_pages: 1, results: [] });
    throw new Error(`Unexpected request to ${url.pathname}`);
  };
  const reset = () => { asked.length = 0; for (const model of Object.keys(next)) delete next[model]; tmdbDown = false; };

  try {
    await t.test("the other model naming the same film confirms it, with no second try", async () => {
      reset();
      const result = await confirmAnswer([frame], undefined, answer(naming("Example", 2000, 1, FALLBACK)), EXAMPLE);
      assert.equal(result.by, "other model");
      assert.deepEqual(asked, []);
    });

    await t.test("when the other model is not sure, the same model naming the film again confirms it", async () => {
      reset();
      next[MAIN] = [naming("Example", 2000, 0.98)];
      const result = await confirmAnswer([frame], undefined, answer(unsure(FALLBACK)), EXAMPLE);
      assert.equal(result.by, "second try");
      assert.deepEqual(asked, ["main"]);
      assert.equal(describeOpinion(result.retry), `${MAIN}: Example (2000), 0.98`);
    });

    await t.test("a guess that changes on the second try confirms nothing", async () => {
      reset();
      next[MAIN] = [naming("Other film", 2001)];
      const result = await confirmAnswer([frame], undefined, answer(unsure(FALLBACK)), EXAMPLE);
      assert.equal(result.by, null);
      assert.equal(describeOpinion(result.other), `${FALLBACK}: not sure`);
      assert.equal(describeOpinion(result.retry), `${MAIN}: Other film (2001), 0.95`);
    });

    await t.test("the other model naming another film just as surely contradicts it: no second try", async () => {
      reset();
      const result = await confirmAnswer([frame], undefined, answer(naming("Other film", 2001, 0.95, FALLBACK)), EXAMPLE);
      assert.equal(result.by, null);
      assert.deepEqual(asked, [], "a model may repeat a look-alike, so it is not asked again");
    });

    await t.test("a second answer below the bar is not sure, so the same model is asked again", async () => {
      reset();
      next[MAIN] = [naming("Example", 2000)];
      const result = await confirmAnswer([frame], undefined, answer(naming("Example", 2000, 0.8, FALLBACK)), EXAMPLE);
      assert.equal(result.by, "second try");
      assert.deepEqual(asked, ["main"]);
    });

    await t.test("with no second try, as for a caption's year, only the other model can confirm", async () => {
      reset();
      next[MAIN] = [naming("Example", 2000)];
      assert.equal((await confirmAnswer([frame], undefined, answer(unsure(FALLBACK)), EXAMPLE, { secondTry: false })).by, null);
      assert.deepEqual(asked, []);
    });

    await t.test("an answer that came without the other model's asks that model now", async () => {
      reset();
      next[FALLBACK] = [naming("Example", 2000, 0.95, FALLBACK)];
      assert.equal((await confirmAnswer([frame], undefined, naming("Example", 2000), EXAMPLE)).by, "other model");
      assert.deepEqual(asked, ["fallback"]);
    });

    await t.test("with no other model set, the same model must name the film twice", async () => {
      reset();
      process.env.GEMINI_FALLBACK_MODEL = "";
      try {
        next[MAIN] = [naming("Example", 2000)];
        assert.equal((await confirmAnswer([frame], undefined, naming("Example", 2000), EXAMPLE)).by, "second try");
        next[MAIN] = [naming("Other film", 2001)];
        assert.equal((await confirmAnswer([frame], undefined, naming("Example", 2000), EXAMPLE)).by, null);
        assert.deepEqual(asked, ["main", "main"]);
      } finally { process.env.GEMINI_FALLBACK_MODEL = FALLBACK; }
    });

    await t.test("without TMDB to compare titles, nothing is confirmed", async () => {
      reset();
      tmdbDown = true;
      next[MAIN] = [naming("Example", 2000)];
      assert.equal((await confirmAnswer([frame], undefined, answer(naming("Example", 2000, 1, FALLBACK)), EXAMPLE)).by, null);
    });

    await t.test("in hybrid mode, the local model's agreement is the second answer already", async () => {
      reset();
      const result = await confirmAnswer([frame], undefined, { ...naming("Example", 2000, 0.85), confirmedBy: "local-model" }, EXAMPLE);
      assert.equal(result.by, "local model");
      assert.deepEqual(asked, []);
    });

    await t.test("the log describes each second answer, or its absence", () => {
      assert.equal(describeOpinion(undefined), "none");
      assert.equal(describeOpinion(unsure(FALLBACK)), `${FALLBACK}: not sure`);
    });
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of Object.keys(process.env)) if (!(key in originalEnv)) delete process.env[key];
    Object.assign(process.env, originalEnv);
  }
});
