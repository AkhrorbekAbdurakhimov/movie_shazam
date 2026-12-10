import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { messages } from "../i18n.js";
import { confirmedMatch } from "./confirmed.js";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Release dates relative to today, so the test means the same in later years. */
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString().slice(0, 10);
const FILMS: Record<number, { title: string; release_date: string }> = {
  866398: { title: "The Beekeeper", release_date: daysAgo(3 * 365) },
  1562642: { title: "Ghost Soldier", release_date: daysAgo(36) },
};
const details = (id: number) => ({ id, ...FILMS[id]!, original_title: FILMS[id]!.title, original_language: "en", poster_path: null,
  genres: [], production_countries: [], credits: { cast: [], crew: [] }, videos: { results: [] }, "watch/providers": { results: {} } });
/**
 * The caption of Yangi TV's reel from the first live test: Ghost Soldier, which Gemini took for The Beekeeper.
 * That reel is now an owner-confirmed match, answered before any AI step, so the tests send its caption from other links.
 */
const YANGI_TV = 'Video by yangitv_uz\nArvoh askar - PREMYERA! Filmni "Yangi TV" ilovasida tomosha qiling!';
const frame = { base64: "aGVsbG8=", mediaType: "image/jpeg" as const };
const t = messages.uz;

/** Drives the real bot handlers with simulated updates; Telegram, Gemini, TMDB and yt-dlp never leave the process. */
test("a post presented as new gets no older AI answer", async (context) => {
  const dir = await mkdtemp(path.join(tmpdir(), "movie-shazam-premiere-"));
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  Object.assign(process.env, {
    TELEGRAM_BOT_TOKEN: "123:TEST", TMDB_ACCESS_TOKEN: "tmdb-test", FREE_SEARCHES: "5", ADMIN_USER_IDS: "", ANSWER_CACHE_DAYS: "30",
    DATABASE_PATH: path.join(dir, "bot.sqlite"),
    // As on the server: Gemini alone at 0.90, with no local evidence or web image search.
    IDENTIFICATION_PROVIDER: "gemini", GEMINI_API_KEY: "test-key", GEMINI_FALLBACK_MODEL: "", GEMINI_ONLY_MIN_CONFIDENCE: "0.90",
    LOCAL_EVIDENCE_ENABLED: "false", VISION_API_KEY: "", SUBTITLE_INDEX_PATH: path.join(dir, "no-subtitles.json"),
  });
  /** The film Gemini names, at 0.95. */
  let named = 866398;
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    if (url.hostname === "generativelanguage.googleapis.com") {
      const film = FILMS[named]!;
      const answer = { identified: true, reason_if_unidentified: "",
        candidates: [{ title: film.title, year: Number(film.release_date.slice(0, 4)), confidence: 0.95, evidence: "The lead actor" }] };
      return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(answer) }] } }] });
    }
    if (url.hostname === "api.themoviedb.org" && url.pathname === "/3/search/movie") {
      const results = Object.entries(FILMS).filter(([, film]) => film.title === url.searchParams.get("query"))
        .map(([id, film]) => ({ id: Number(id), title: film.title, original_title: film.title, release_date: film.release_date, popularity: 50 }));
      return Response.json({ total_pages: 1, results });
    }
    const id = Number(url.pathname.match(/^\/3\/movie\/(\d+)$/)?.[1]);
    if (url.hostname === "api.themoviedb.org" && FILMS[id]) return Response.json(details(id));
    throw new Error(`Unexpected request to ${url.hostname}`);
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
    await context.test("a premiere post like Yangi TV's gets no Beekeeper card, and uses no search", async (context) => {
      const log = context.mock.method(console, "info", () => {});
      caption = YANGI_TV;
      named = 866398;
      const before = ledger.stats();
      const link = "https://www.instagram.com/reel/DgPremyer4a/";
      assert.equal(await confirmedMatch(link), null, "a confirmed match would be answered before the premiere check");
      const text = await send(4001, link);
      assert.equal(text, `${t.premiereTooNew}\n\n${t.noSearchUsed}`);
      await settle();
      assert.equal(ledger.allowance(4001).freeLeft, 5);
      const after = ledger.stats();
      assert.deepEqual({ missed: after.missed - before.missed, answered: after.answered - before.answered }, { missed: 1, answered: 0 },
        "logged as a miss, not an answer");
      assert.ok(!calls.some(call => call.payload.chat_id === 4001 && /Beekeeper/.test(call.payload.text ?? call.payload.caption ?? "")));
      assert.equal(answerCache.get(link), null, "nothing is kept for the next sender of the link");
      assert.deepEqual(log.mock.calls.map(call => call.arguments), [["Withheld an older AI answer for a post presented as new.",
        { marker: "premyera", released: FILMS[866398]!.release_date, tmdb: "movie/866398" }]]);
    });

    await context.test("the new film itself is answered from the same kind of post, and uses one search", async () => {
      caption = YANGI_TV;
      named = 1562642;
      const link = "https://www.instagram.com/reel/DgGhostS0ld/";
      const text = await send(4002, link);
      assert.match(text, /^🎬 <b>Ghost Soldier<\/b> \(\d{4}\)\n/);
      assert.match(text, /\n\n🎁 Qolgan bepul qidiruvlar: 4$/);
      await settle();
      assert.equal(ledger.allowance(4002).freeLeft, 4);
      assert.deepEqual(answerCache.get(link), { source: "vision", reference: { id: 1562642, type: "movie" }, alternatives: [] });
    });

    await context.test("without a premiere in the caption, an older film is answered as before", async () => {
      caption = "Video by kino_uz\nKechga ko‘rish uchun ajoyib film";
      named = 866398;
      const text = await send(4003, "https://www.instagram.com/reel/DgBeekeep3r/");
      assert.match(text, /^🎬 <b>The Beekeeper<\/b> \(\d{4}\)\n/);
      await settle();
      assert.equal(ledger.allowance(4003).freeLeft, 4);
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
