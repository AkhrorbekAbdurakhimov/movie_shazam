import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { AnswerCache, type CachedAnswer } from "./answer-cache.js";
import { formatCachedAnswer } from "../format.js";
import type { MovieDetails } from "./tmdb.js";

const DAY = 24 * 60 * 60 * 1000;
const T0 = new Date("2026-12-01T12:00:00Z");
const after = (days: number) => new Date(T0.getTime() + days * DAY);
const REEL = "https://www.instagram.com/reel/DfFIg8HO2M7/?igsh=tracking";
const GLASS_ONION = { id: 661374, type: "movie" } as const;
const WEB: CachedAnswer = { source: "web", reference: GLASS_ONION, line: "Glass Onion: A Knives Out Mystery (2022)", hosts: ["imdb.com", "themoviedb.org"] };
const VISION: CachedAnswer = { source: "vision", reference: { id: 546554, type: "movie" }, alternatives: ["Glass Onion: A Knives Out Mystery"] };
const EPISODE: CachedAnswer = { source: "caption", reference: { id: 202097, type: "tv", episode: { name: "Megan's Story", season: 2, number: 8, year: 2024 } } };

function setup(days = 30) {
  const db = new DatabaseSync(":memory:");
  const keys = () => db.prepare("SELECT link_key FROM answer_cache ORDER BY link_key").all().map(row => row.link_key);
  return { db, cache: new AnswerCache(db, days), keys };
}

test("an answer is found again for the same post, whatever form its link takes", () => {
  const { cache } = setup();
  cache.put(REEL, WEB, T0);
  for (const link of ["https://instagram.com/p/DfFIg8HO2M7/", "https://instagram.com/kino_uz/reel/DfFIg8HO2M7", "Qaysi kino? https://www.instagram.com/reels/DfFIg8HO2M7/"]) {
    assert.deepEqual(cache.get(link, after(1)), WEB, link);
  }
});

test("other posts, other sites and unsupported links are misses", () => {
  const { cache, keys } = setup();
  cache.put(REEL, WEB, T0);
  assert.equal(cache.get("https://instagram.com/reel/DeS3JmnoY_D/", T0), null);
  assert.equal(cache.get("https://youtube.com/shorts/DfFIg8HO2M7", T0), null);
  cache.put("https://example.com/reel/DfFIg8HO2M8/", WEB, T0);
  assert.equal(cache.get("https://example.com/reel/DfFIg8HO2M8/", T0), null);
  assert.deepEqual(keys(), ["instagram:DfFIg8HO2M7"], "only supported video links are stored");
  cache.put("https://youtu.be/abc-123?t=3", VISION, T0);
  assert.deepEqual(cache.get("https://youtu.be/abc-123", T0), VISION, "YouTube links match by their cleaned URL");
});

test("an answer expires after the configured number of days", () => {
  const { db, cache } = setup(30);
  cache.put(REEL, WEB, T0);
  assert.deepEqual(cache.get(REEL, after(30)), WEB, "still used on day 30");
  assert.equal(cache.get(REEL, after(30.001)), null, "answered from scratch after that");
  assert.equal(new AnswerCache(db, 7).get(REEL, after(8)), null, "a shorter setting also applies to answers already stored");
});

test("expired answers are removed when another answer is stored, and a newer answer replaces an older one", () => {
  const { cache, keys } = setup(30);
  cache.put(REEL, WEB, T0);
  cache.put("https://instagram.com/reel/DeS3JmnoY_D/", WEB, after(31));
  assert.deepEqual(keys(), ["instagram:DeS3JmnoY_D"]);
  cache.put("https://instagram.com/p/DeS3JmnoY_D/", VISION, after(32));
  assert.deepEqual(cache.get("https://instagram.com/reel/DeS3JmnoY_D/", after(32)), VISION);
});

test("0 days turns the cache off", () => {
  const { cache, keys } = setup(0);
  cache.put(REEL, WEB, T0);
  assert.equal(cache.get(REEL, T0), null);
  assert.deepEqual(keys(), []);
});

test("misses, confirmed links and malformed answers are never stored", (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const { cache, keys } = setup();
  for (const answer of [{ source: "miss" }, { source: "confirmed", reference: GLASS_ONION },
    { source: "vision", reference: { id: 0, type: "movie" }, alternatives: [] }, { source: "web", reference: GLASS_ONION }]) {
    cache.put(REEL, answer as unknown as CachedAnswer, T0);
  }
  assert.deepEqual(keys(), []);
  assert.equal(warn.mock.callCount(), 4);
});

test("an unreadable stored answer is a miss, not a failed request", (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const { db, cache } = setup();
  const store = db.prepare("INSERT OR REPLACE INTO answer_cache (link_key, answer, answered_at) VALUES ('instagram:DfFIg8HO2M7', ?, ?)");
  for (const stored of ["{ not json", JSON.stringify({ source: "web", reference: GLASS_ONION })]) {
    store.run(stored, T0.toISOString());
    assert.equal(cache.get(REEL, T0), null, stored);
  }
  assert.equal(warn.mock.callCount(), 2);
});

test("episodes and quoted evidence come back unchanged", () => {
  const { cache } = setup();
  const subtitle: CachedAnswer = { source: "subtitle", reference: GLASS_ONION, matchedQuotes: ["It's so dumb, it's brilliant, and it's the end of the case."] };
  cache.put("https://instagram.com/reel/AAA/", EPISODE, T0);
  cache.put("https://instagram.com/reel/BBB/", subtitle, T0);
  assert.deepEqual(cache.get("https://instagram.com/reel/AAA/", T0), EPISODE);
  assert.deepEqual(cache.get("https://instagram.com/reel/BBB/", T0), subtitle);
  // Replies show episode lines whenever the reference has an `episode` key.
  assert.equal("episode" in cache.get("https://instagram.com/reel/BBB/", T0)!.reference, false);
});

test("a cached reply says it was found earlier and keeps the original source's disclaimer", () => {
  const movie: MovieDetails = { id: 661374, media_type: "movie", title: "Glass Onion: A Knives Out Mystery", original_title: "Glass Onion: A Knives Out Mystery",
    release_date: "2022-11-23", genres: [], production_countries: [], credits: { cast: [], crew: [] }, videos: { results: [] }, "watch/providers": { results: {} } };
  const link = "https://instagram.com/reel/DfFIg8HO2M7/";
  const card = /\n\n🎬 <b>Glass Onion: A Knives Out Mystery<\/b> \(2022\)\n/;

  const web = formatCachedAnswer(WEB, movie, link, "en");
  assert.match(web, /^♻️ Found earlier for this link\.\n🌐 Web pages showing this image name this title\. The scene has not been independently verified\./);
  assert.match(web, /Found on imdb\.com, themoviedb\.org: “Glass Onion: A Knives Out Mystery \(2022\)”/);
  assert.match(web, card);

  const caption = formatCachedAnswer(EPISODE, movie, link, "en");
  assert.match(caption, /^♻️ Found earlier for this link\.\n📎 The original post caption names this title\. The scene has not been independently verified\./);
  assert.match(caption, /Megan's Story.*2024.*S2E8/);
  assert.match(caption, /\n\n<a href="https:\/\/instagram\.com\/reel\/DfFIg8HO2M7\/">Original post<\/a>$/);

  const subtitle = formatCachedAnswer({ source: "subtitle", reference: GLASS_ONION, matchedQuotes: ["Is <this> the end?"] }, movie, link, "en");
  assert.match(subtitle, /^♻️ Found earlier for this link\.\n📖 Dialogue text matches locally indexed subtitles\. The scene has not been independently verified\./);
  assert.match(subtitle, /Matched line: “Is &lt;this&gt; the end\?”/);

  const vision = formatCachedAnswer(VISION, movie, link, "en");
  assert.match(vision, /^♻️ Found earlier for this link\.\n🎞️ AI models recognized this title from the clip's frames\./);
  assert.match(vision, card);
  assert.match(vision, /<i>Could also be:<\/i> Glass Onion: A Knives Out Mystery$/);
});
