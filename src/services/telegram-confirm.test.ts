import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { messages } from "../i18n.js";

/** What TMDB holds in this test. */
const FILMS: Record<number, { title: string; release_date: string }> = {
  1265: { title: "Bridge to Terabithia", release_date: "2007-02-16" },
  14574: { title: "The Boy in the Striped Pyjamas", release_date: "2008-09-12" },
  271110: { title: "Captain America: Civil War", release_date: "2016-04-27" },
  384018: { title: "Fast & Furious Presents: Hobbs & Shaw", release_date: "2019-08-01" },
};
const EXTRAS = { original_language: "en", poster_path: null, genres: [], production_countries: [],
  credits: { cast: [], crew: [] }, videos: { results: [] }, "watch/providers": { results: {} } };
const film = (id: number) => ({ title: FILMS[id]!.title, year: Number(FILMS[id]!.release_date.slice(0, 4)) });
const BRIDGE = film(1265), PYJAMAS = film(14574), CAPTAIN_AMERICA = film(271110), HOBBS_AND_SHAW = film(384018);
/** The fallback model, which is asked at the same time as the main one. */
const FALLBACK = "fallback-model";
const MAIN = "gemini-3.6-flash";
const frame = { base64: "aGVsbG8=", mediaType: "image/jpeg" as const };
const t = messages.uz;
const MISS = `${t.missUnidentified}\n\n${t.missHint} ${t.noSearchUsed}`;

/** Drives the real bot handlers with simulated updates; Telegram, Gemini, TMDB and yt-dlp never leave the process. */
test("an AI answer is shown only when a second answer names the same film", async (context) => {
  const dir = await mkdtemp(path.join(tmpdir(), "movie-shazam-confirm-"));
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  Object.assign(process.env, {
    TELEGRAM_BOT_TOKEN: "123:TEST", TMDB_ACCESS_TOKEN: "tmdb-test", FREE_SEARCHES: "5", ADMIN_USER_IDS: "", ANSWER_CACHE_DAYS: "30",
    DATABASE_PATH: path.join(dir, "bot.sqlite"),
    // As on the server: Gemini alone at 0.90 with a fallback model, and no local evidence or web image search.
    IDENTIFICATION_PROVIDER: "gemini", GEMINI_API_KEY: "test-key", GEMINI_FALLBACK_MODEL: FALLBACK, GEMINI_ONLY_MIN_CONFIDENCE: "0.90",
    LOCAL_EVIDENCE_ENABLED: "false", VISION_API_KEY: "", SUBTITLE_INDEX_PATH: path.join(dir, "no-subtitles.json"),
  });
  delete process.env.GEMINI_MODEL;
  /** The films each model names next, at 0.95, one per request; with none left, it is not sure. */
  const names: Record<"main" | "fallback", Array<{ title: string; year: number }>> = { main: [], fallback: [] };
  /** The Gemini models asked, in order. */
  const asked: string[] = [];
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    if (url.hostname === "generativelanguage.googleapis.com") {
      const who = url.pathname.includes(FALLBACK) ? "fallback" : "main";
      asked.push(who);
      const named = names[who].shift();
      const answer = named ? { identified: true, reason_if_unidentified: "", candidates: [{ ...named, confidence: 0.95, evidence: "The setting" }] }
        : { identified: false, reason_if_unidentified: "Not sure", candidates: [] };
      return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(answer) }] } }] });
    }
    if (url.hostname !== "api.themoviedb.org") throw new Error(`Unexpected request to ${url.hostname}`);
    if (url.pathname === "/3/search/movie") {
      const results = Object.entries(FILMS).filter(([, entry]) => entry.title === url.searchParams.get("query"))
        .map(([id, entry]) => ({ id: Number(id), title: entry.title, original_title: entry.title, release_date: entry.release_date, popularity: 50 }));
      return Response.json({ total_pages: 1, results });
    }
    if (url.pathname === "/3/search/tv") return Response.json({ total_pages: 1, results: [] });
    const [, id] = url.pathname.match(/^\/3\/movie\/(\d+)$/) ?? [];
    const entry = FILMS[Number(id)];
    if (entry) return Response.json({ id: Number(id), ...entry, original_title: entry.title, ...EXTRAS });
    throw new Error(`Unexpected request to ${url.pathname}`);
  };
  const { bot, ledger, answerCache, clips } = await import("../bot.js");
  const originalPrepare = clips.prepare;
  clips.prepare = async () => ({ frames: [frame], sceneFrames: [frame], caption: undefined, excerpt: { startSeconds: 0, endSeconds: 30, trimmed: false } });
  const calls: Array<{ method: string; payload: any }> = [];
  bot.botInfo = { id: 1, is_bot: true, first_name: "Test", username: "test_bot" } as typeof bot.botInfo;
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload });
    const result = method.startsWith("send") ? { message_id: calls.length, date: 0, chat: { id: (payload as any).chat_id, type: "private" } } : true;
    return { ok: true, result } as any;
  });
  let updateId = 0;
  /** Send a link from a new Uzbek user and wait for the last reply: the status message edited, or a movie card. */
  const send = async (userId: number, link: string): Promise<string> => {
    const from = { id: userId, is_bot: false, first_name: "User", language_code: "uz" };
    await bot.handleUpdate({ update_id: ++updateId, message: { message_id: updateId, date: 0,
      chat: { id: userId, type: "private", first_name: "User" }, from, text: link } } as any);
    for (let i = 0; i < 300; i++) {
      const reply = calls.find(call => call.payload.chat_id === userId &&
        ((call.method === "editMessageText" && call.payload.text !== t.readingLocally) ||
          (call.method === "sendMessage" && call.payload.text !== t.downloadingClip)));
      if (reply) return reply.payload.text;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    return assert.fail(`no reply to ${link}`);
  };
  /** Lets the handler finish what it does after replying. */
  const settle = () => new Promise(resolve => setTimeout(resolve, 50));
  const ask = (main: Array<{ title: string; year: number }>, fallback: Array<{ title: string; year: number }>) => {
    names.main = [...main]; names.fallback = [...fallback]; asked.length = 0;
  };

  try {
    await context.test("an answer both models give is shown at once, and uses one search", async () => {
      ask([BRIDGE], [BRIDGE]);
      const link = "https://www.instagram.com/reel/DgBothAgree1/";
      const text = await send(6001, link);
      assert.match(text, /^🎬 <b>Bridge to Terabithia<\/b> \(2007\)\n/);
      await settle();
      assert.deepEqual([...asked].sort(), ["fallback", "main"], "no second try is needed");
      assert.equal(ledger.allowance(6001).freeLeft, 4);
      assert.deepEqual(answerCache.get(link), { source: "vision", reference: { id: 1265, type: "movie" }, alternatives: [] });
    });

    await context.test("when the other model isn't sure, a film the main model names again is shown", async (context) => {
      const log = context.mock.method(console, "info", () => {});
      ask([PYJAMAS, PYJAMAS], []);
      const text = await send(6002, "https://www.instagram.com/reel/DgNamedTwice/");
      assert.match(text, /^🎬 <b>The Boy in the Striped Pyjamas<\/b> \(2008\)\n/);
      await settle();
      assert.deepEqual([...asked].sort(), ["fallback", "main", "main"]);
      assert.equal(ledger.allowance(6002).freeLeft, 4);
      assert.deepEqual(log.mock.calls.map(call => call.arguments), [["Confirmed an AI answer by asking its model again.",
        { tmdb: "movie/14574", answer: `${MAIN}: The Boy in the Striped Pyjamas (2008), 0.95`, secondOpinion: `${FALLBACK}: not sure` }]]);
    });

    await context.test("a guess that changes on the second try is held back, uses no search, and is not kept", async (context) => {
      const log = context.mock.method(console, "info", () => {});
      // The drone reel of 2026-12-19: Captain America at 05:17, Hobbs & Shaw on the next try.
      ask([CAPTAIN_AMERICA, HOBBS_AND_SHAW], []);
      const before = ledger.stats();
      const link = "https://www.instagram.com/reel/DgGuessMoves/";
      assert.equal(await send(6003, link), MISS);
      await settle();
      assert.equal(ledger.allowance(6003).freeLeft, 5);
      const after = ledger.stats();
      assert.deepEqual({ missed: after.missed - before.missed, answered: after.answered - before.answered }, { missed: 1, answered: 0 });
      assert.ok(!calls.some(call => call.payload.chat_id === 6003 && /Captain America|Hobbs/.test(call.payload.text ?? call.payload.caption ?? "")));
      assert.equal(answerCache.get(link), null, "nothing is kept for the next sender of the link");
      assert.deepEqual(log.mock.calls.map(call => call.arguments), [["Withheld an AI answer that no second answer confirms.",
        { tmdb: "movie/271110", answer: `${MAIN}: Captain America: Civil War (2016), 0.95`, secondOpinion: `${FALLBACK}: not sure`,
          secondTry: `${MAIN}: Fast & Furious Presents: Hobbs & Shaw (2019), 0.95` }]]);
    });

    await context.test("the other model naming another film holds the answer back, without a second try", async (context) => {
      const log = context.mock.method(console, "info", () => {});
      ask([CAPTAIN_AMERICA, CAPTAIN_AMERICA], [HOBBS_AND_SHAW]);
      assert.equal(await send(6004, "https://www.instagram.com/reel/DgContradict/"), MISS);
      await settle();
      assert.deepEqual([...asked].sort(), ["fallback", "main"], "a model may repeat a look-alike, so it is not asked again");
      assert.equal(ledger.allowance(6004).freeLeft, 5);
      const withheld = log.mock.calls.find(call => /^Withheld an AI answer that no second answer confirms/.test(String(call.arguments[0])));
      assert.equal((withheld?.arguments[1] as { secondTry?: unknown })?.secondTry, "none");
    });
  } finally {
    clips.prepare = originalPrepare;
    ledger.close();
    globalThis.fetch = originalFetch;
    for (const key of Object.keys(process.env)) if (!(key in originalEnv)) delete process.env[key];
    Object.assign(process.env, originalEnv);
    await rm(dir, { recursive: true, force: true });
  }
});
