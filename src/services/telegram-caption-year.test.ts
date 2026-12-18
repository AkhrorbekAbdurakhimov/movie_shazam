import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { messages } from "../i18n.js";
import { confirmedMatch } from "./confirmed.js";

/** What TMDB holds in this test: Colony (2026), and a series that aired in 2016 and 2017. */
const FILMS: Record<number, { title: string; release_date: string }> = {
  1375646: { title: "Colony", release_date: "2026-05-21" },
  10731: { title: "The Client", release_date: "1994-07-20" },
};
const SERIES: Record<number, { name: string; first_air_date: string; last_air_date: string }> = {
  67018: { name: "The Legend of the Blue Sea", first_air_date: "2016-11-16", last_air_date: "2017-01-25" },
};
const EXTRAS = { original_language: "ko", poster_path: null, genres: [], production_countries: [],
  credits: { cast: [], crew: [] }, videos: { results: [] }, "watch/providers": { results: {} } };
/**
 * Like the caption of the reel a user voted 👎: it showed Colony, and Gemini answered The Legend of the Blue Sea.
 * That reel may get an owner-confirmed answer, answered before any AI step, so the tests send the caption from other links.
 */
const THIRTY_DAYS = "🎞️ 30 Days (2026)\n\nСюжет: супруги на грани развода теряют память после аварии.\n\n#30days #kdrama";
/** Like the caption of a reel that showed The Client (1994): a pasted title line over another show's description. */
const STELS = "Video by kino_maniiya\n🎬 Stels (2025)\nA school romance blossoms after a sudden rain storm. #wheniflytowardsyou";
/** The fallback model, which also gives the second opinion. */
const FALLBACK = "fallback-model";
const frame = { base64: "aGVsbG8=", mediaType: "image/jpeg" as const };
const t = messages.uz;

/** Drives the real bot handlers with simulated updates; Telegram, Gemini, TMDB and yt-dlp never leave the process. */
test("a post that names its film's year gets no AI answer from years away", async (context) => {
  const dir = await mkdtemp(path.join(tmpdir(), "movie-shazam-caption-year-"));
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  Object.assign(process.env, {
    TELEGRAM_BOT_TOKEN: "123:TEST", TMDB_ACCESS_TOKEN: "tmdb-test", FREE_SEARCHES: "5", ADMIN_USER_IDS: "", ANSWER_CACHE_DAYS: "30",
    DATABASE_PATH: path.join(dir, "bot.sqlite"),
    // As on the server: Gemini alone at 0.90, with no local evidence or web image search.
    IDENTIFICATION_PROVIDER: "gemini", GEMINI_API_KEY: "test-key", GEMINI_FALLBACK_MODEL: "", GEMINI_ONLY_MIN_CONFIDENCE: "0.90",
    LOCAL_EVIDENCE_ENABLED: "false", VISION_API_KEY: "", SUBTITLE_INDEX_PATH: path.join(dir, "no-subtitles.json"),
  });
  /** The title and year the main Gemini model names, at 0.95. */
  let named = { title: "The Legend of the Blue Sea", year: 2016 };
  /** What the fallback model names when it is set, at 0.95; undefined: it is not sure. */
  let namedByFallback: { title: string; year: number } | undefined;
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    if (url.hostname === "generativelanguage.googleapis.com") {
      const film = url.pathname.includes(FALLBACK) ? namedByFallback : named;
      const answer = film ? { identified: true, reason_if_unidentified: "", candidates: [{ ...film, confidence: 0.95, evidence: "The setting" }] }
        : { identified: false, reason_if_unidentified: "Not sure", candidates: [] };
      return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(answer) }] } }] });
    }
    if (url.hostname !== "api.themoviedb.org") throw new Error(`Unexpected request to ${url.hostname}`);
    const query = url.searchParams.get("query");
    if (url.pathname === "/3/search/movie") {
      const results = Object.entries(FILMS).filter(([, film]) => film.title === query)
        .map(([id, film]) => ({ id: Number(id), title: film.title, original_title: film.title, release_date: film.release_date, popularity: 50 }));
      return Response.json({ total_pages: 1, results });
    }
    if (url.pathname === "/3/search/tv") {
      const results = Object.entries(SERIES).filter(([, show]) => show.name === query)
        .map(([id, show]) => ({ id: Number(id), name: show.name, original_name: show.name, first_air_date: show.first_air_date }));
      return Response.json({ total_pages: 1, results });
    }
    const [, kind, id] = url.pathname.match(/^\/3\/(movie|tv)\/(\d+)$/) ?? [];
    const film = kind === "movie" ? FILMS[Number(id)] : undefined;
    if (film) return Response.json({ id: Number(id), ...film, original_title: film.title, ...EXTRAS });
    const show = kind === "tv" ? SERIES[Number(id)] : undefined;
    if (show) return Response.json({ id: Number(id), ...show, original_name: show.name, next_episode_to_air: null, ...EXTRAS });
    throw new Error(`Unexpected request to ${url.pathname}`);
  };
  const { bot, ledger, answerCache, clips } = await import("../bot.js");
  const originalPrepare = clips.prepare;
  /** The platform caption yt-dlp would have read. */
  let caption: string | undefined;
  clips.prepare = async () => ({ frames: [frame], sceneFrames: [frame], caption, excerpt: { startSeconds: 0, endSeconds: 30, trimmed: false } });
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

  try {
    await context.test("a post naming 2026 gets no card for a series that ended in 2017, and uses no search", async (context) => {
      const log = context.mock.method(console, "info", () => {});
      caption = THIRTY_DAYS;
      named = { title: "The Legend of the Blue Sea", year: 2016 };
      const before = ledger.stats();
      const link = "https://www.instagram.com/reel/DgYear2026a/";
      assert.equal(await confirmedMatch(link), null, "a confirmed match would be answered before the year check");
      const text = await send(5001, link);
      assert.equal(text, `${t.captionYearMismatch(2026)}\n\n${t.noSearchUsed}`);
      await settle();
      assert.equal(ledger.allowance(5001).freeLeft, 5);
      const after = ledger.stats();
      assert.deepEqual({ missed: after.missed - before.missed, answered: after.answered - before.answered }, { missed: 1, answered: 0 },
        "logged as a miss, not an answer");
      assert.ok(!calls.some(call => call.payload.chat_id === 5001 && /Blue Sea/.test(call.payload.text ?? call.payload.caption ?? "")));
      assert.equal(answerCache.get(link), null, "nothing is kept for the next sender of the link");
      assert.deepEqual(log.mock.calls.map(call => call.arguments), [["Withheld an AI answer from another year than the post names.",
        { years: [2026], released: "2016-11-16", latest: "2017-01-25", tmdb: "tv/67018", secondOpinion: "none" }]]);
    });

    await context.test("a film from the year the post names is answered, and uses one search", async () => {
      // An Uzbek title TMDB doesn't know, so the caption step finds nothing and the AI answers.
      caption = "🎞️ Koloniya (2026)";
      named = { title: "Colony", year: 2026 };
      const link = "https://www.instagram.com/reel/DgYear2026b/";
      const text = await send(5002, link);
      assert.match(text, /^🎬 <b>Colony<\/b> \(2026\)\n/);
      await settle();
      assert.equal(ledger.allowance(5002).freeLeft, 4);
      assert.deepEqual(answerCache.get(link), { source: "vision", reference: { id: 1375646, type: "movie" }, alternatives: [] });
    });

    await context.test("without a year in the caption, the same series is answered as before", async () => {
      caption = "Video by kino_uz\nKechga ko‘rish uchun ajoyib film";
      named = { title: "The Legend of the Blue Sea", year: 2016 };
      const text = await send(5003, "https://www.instagram.com/reel/DgNoYear00c/");
      assert.match(text, /^📺 <b>The Legend of the Blue Sea<\/b> \(2016\) · /);
      await settle();
      assert.equal(ledger.allowance(5003).freeLeft, 4);
    });

    await context.test("a pasted year gives way when the other model names the same film, as with The Client", async (context) => {
      const log = context.mock.method(console, "info", () => {});
      process.env.GEMINI_FALLBACK_MODEL = FALLBACK;
      caption = STELS;
      named = namedByFallback = { title: "The Client", year: 1994 };
      try {
        const text = await send(5004, "https://www.instagram.com/p/DgClient94a/");
        assert.match(text, /^🎬 <b>The Client<\/b> \(1994\)\n/);
        await settle();
        assert.equal(ledger.allowance(5004).freeLeft, 4, "an answer shown uses a search");
        const kept = log.mock.calls.find(call => /^Kept an AI answer/.test(String(call.arguments[0])));
        assert.deepEqual((kept?.arguments[1] as { models?: unknown })?.models, ["gemini-3.6-flash", FALLBACK]);
      } finally { process.env.GEMINI_FALLBACK_MODEL = ""; namedByFallback = undefined; }
    });

    await context.test("a second model naming another film keeps the answer held back, as with Colony", async (context) => {
      const log = context.mock.method(console, "info", () => {});
      process.env.GEMINI_FALLBACK_MODEL = FALLBACK;
      caption = THIRTY_DAYS;
      named = { title: "The Legend of the Blue Sea", year: 2016 };
      namedByFallback = { title: "Colony", year: 2026 };
      try {
        const text = await send(5005, "https://www.instagram.com/reel/DgYear2026c/");
        assert.equal(text, `${t.captionYearMismatch(2026)}\n\n${t.noSearchUsed}`);
        await settle();
        assert.equal(ledger.allowance(5005).freeLeft, 5);
        const withheld = log.mock.calls.find(call => /^Withheld an AI answer from another year/.test(String(call.arguments[0])));
        assert.equal((withheld?.arguments[1] as { secondOpinion?: unknown })?.secondOpinion, `${FALLBACK}: Colony (2026), 0.95`);
      } finally { process.env.GEMINI_FALLBACK_MODEL = ""; namedByFallback = undefined; }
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
