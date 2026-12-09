import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const TITLES: Record<number, string> = { 661374: "Glass Onion: A Knives Out Mystery", 603: "The Matrix" };
const details = (id: number) => ({ id, title: TITLES[id], original_title: TITLES[id], release_date: "2022-11-23", genres: [], production_countries: [],
  credits: { cast: [], crew: [] }, videos: { results: [] }, "watch/providers": { results: {} } });

/** Drives the real bot handlers with simulated updates; Telegram, TMDB and yt-dlp never leave the process. */
test("answers cached per link", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "movie-shazam-cache-"));
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  const originalError = console.error;
  Object.assign(process.env, {
    TELEGRAM_BOT_TOKEN: "123:TEST", TMDB_ACCESS_TOKEN: "tmdb-test", FREE_SEARCHES: "5", ADMIN_USER_IDS: "", ANSWER_CACHE_DAYS: "30",
    DATABASE_PATH: path.join(dir, "bot.sqlite"),
    // A download attempt fails at once, and is logged as "media tool failed".
    YTDLP_PATH: path.join(dir, "yt-dlp-not-installed"),
  });
  const fetched: string[] = [];
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    fetched.push(url.hostname + url.pathname);
    const id = Number(url.pathname.match(/^\/3\/movie\/(\d+)$/)?.[1]);
    if (url.hostname === "api.themoviedb.org" && TITLES[id]) return Response.json(details(id));
    throw new Error(`Unexpected request to ${url.hostname}`);
  };
  const downloads: Array<{ tool: string }> = [];
  console.error = (message: unknown, detail: unknown) => { if (message === "media tool failed") downloads.push(detail as { tool: string }); };
  const { bot, ledger, answerCache } = await import("../bot.js");
  const calls: Array<{ method: string; payload: any }> = [];
  bot.botInfo = { id: 1, is_bot: true, first_name: "Test", username: "test_bot" } as typeof bot.botInfo;
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload });
    const result = method.startsWith("send") ? { message_id: calls.length, date: 0, chat: { id: (payload as any).chat_id, type: "private" } } : true;
    return { ok: true, result } as any;
  });
  let updateId = 0;
  /** Send a link from a new user and wait for the status message to become the reply. */
  const reply = async (userId: number, text: string): Promise<string> => {
    const from = { id: userId, is_bot: false, first_name: "User" };
    await bot.handleUpdate({ update_id: ++updateId, message: { message_id: updateId, date: 0, chat: { ...from, type: "private" }, from, text } } as any);
    for (let i = 0; i < 300; i++) {
      const edit = calls.find(call => call.method === "editMessageText" && call.payload.chat_id === userId);
      if (edit) return edit.payload.text;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    return assert.fail(`no reply to ${text}`);
  };

  try {
    await t.test("a link answered before is answered again without a download, and uses one search", async () => {
      answerCache.put("https://www.instagram.com/reel/DfFIg8HO2M7/", { source: "web", reference: { id: 661374, type: "movie" },
        line: "Glass Onion: A Knives Out Mystery (2022)", hosts: ["imdb.com", "themoviedb.org"] });
      const text = await reply(2001, "https://instagram.com/kino_uz/reel/DfFIg8HO2M7/?igsh=tracking");
      assert.match(text, /^♻️ Found earlier for this link\.\n🌐 Web pages showing this image name this title\. The scene has not been independently verified\./);
      assert.match(text, /🎬 <b>Glass Onion: A Knives Out Mystery<\/b>/);
      assert.match(text, /🎁 Free searches left: 4$/);
      assert.deepEqual(downloads, [], "yt-dlp was never started");
      assert.deepEqual(fetched, ["api.themoviedb.org/3/movie/661374"], "only TMDB details: no AI or Cloud Vision request");
      assert.equal(ledger.allowance(2001).freeLeft, 4);
    });

    await t.test("a link answered by nobody yet is downloaded; when that fails nothing is cached or charged", async () => {
      const link = "https://instagram.com/reel/DeS3JmnoY_D/";
      const text = await reply(2002, link);
      assert.match(text, /Video processing is temporarily unavailable/);
      assert.deepEqual(downloads.map(download => download.tool), ["yt-dlp"]);
      assert.equal(answerCache.get(link), null);
      assert.equal(ledger.allowance(2002).freeLeft, 5);
    });

    await t.test("an owner-confirmed link takes priority over a cached answer", async () => {
      // A blind local run named The Matrix for this clip; the owner confirmed Glass Onion.
      answerCache.put("https://www.instagram.com/p/Debp8JSuCNq/", { source: "vision", reference: { id: 603, type: "movie" }, alternatives: [] });
      fetched.length = 0;
      const text = await reply(2003, "https://instagram.com/cinema/reel/Debp8JSuCNq/");
      assert.match(text, /^✅ Previously confirmed for this clip\.\n\n🎬 <b>Glass Onion: A Knives Out Mystery<\/b>/);
      assert.deepEqual(fetched, ["api.themoviedb.org/3/movie/661374"]);
    });
  } finally {
    ledger.close();
    globalThis.fetch = originalFetch;
    console.error = originalError;
    for (const key of Object.keys(process.env)) if (!(key in originalEnv)) delete process.env[key];
    Object.assign(process.env, originalEnv);
    await rm(dir, { recursive: true, force: true });
  }
});
