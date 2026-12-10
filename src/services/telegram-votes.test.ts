import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { messages, type Language } from "../i18n.js";

const FILMS: Record<number, { title: string; release_date: string }> = {
  603: { title: "The Matrix", release_date: "1999-03-30" },
  661374: { title: "Glass Onion: A Knives Out Mystery", release_date: "2022-11-23" },
  866398: { title: "The Beekeeper", release_date: "2024-01-10" },
};
/** The Beekeeper has a poster, so its AI answer is sent as a photo; the other cards are text. */
const details = (id: number) => ({ id, ...FILMS[id]!, original_title: FILMS[id]!.title, original_language: "en", poster_path: id === 866398 ? "/beekeeper.jpg" : null,
  genres: [], production_countries: [], credits: { cast: [], crew: [] }, videos: { results: [] }, "watch/providers": { results: {} } });
const frame = { base64: "aGVsbG8=", mediaType: "image/jpeg" as const };
const OWNER = 7;

/** Drives the real bot handlers with simulated updates; Telegram, Gemini, TMDB and yt-dlp never leave the process. */
test("👍/👎 votes on movie cards", async (context) => {
  const dir = await mkdtemp(path.join(tmpdir(), "movie-shazam-votes-bot-"));
  const database = path.join(dir, "bot.sqlite");
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  Object.assign(process.env, {
    TELEGRAM_BOT_TOKEN: "123:TEST", TMDB_ACCESS_TOKEN: "tmdb-test", FREE_SEARCHES: "5", ADMIN_USER_IDS: String(OWNER), ANSWER_CACHE_DAYS: "30",
    DATABASE_PATH: database,
    // As on the server: Gemini alone at 0.90, with no local evidence or web image search.
    IDENTIFICATION_PROVIDER: "gemini", GEMINI_API_KEY: "test-key", GEMINI_FALLBACK_MODEL: "", GEMINI_ONLY_MIN_CONFIDENCE: "0.90",
    LOCAL_EVIDENCE_ENABLED: "false", VISION_API_KEY: "", SUBTITLE_INDEX_PATH: path.join(dir, "no-subtitles.json"),
  });
  /** The film Gemini names, at 0.95. */
  let named = 603;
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
    if (url.hostname === "api.telegram.org" && url.pathname.startsWith("/file/bot")) return new Response(Buffer.from("a screenshot"));
    throw new Error(`Unexpected request to ${url.hostname}`);
  };
  const { bot, ledger, answerCache, clips, votes } = await import("../bot.js");
  const originalPrepare = clips.prepare;
  /** The platform caption yt-dlp would have read. */
  let caption: string | undefined;
  clips.prepare = async () => ({ frames: [frame], sceneFrames: [frame], caption, excerpt: { startSeconds: 0, endSeconds: 30, trimmed: false } });
  const calls: Array<{ method: string; payload: any }> = [];
  bot.botInfo = { id: 1, is_bot: true, first_name: "Test", username: "test_bot" } as typeof bot.botInfo;
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload });
    const result = method === "getFile" ? { file_id: "photo", file_unique_id: "photo", file_path: "photos/file_1.jpg" }
      : method.startsWith("send") ? { message_id: calls.length, date: 0, chat: { id: (payload as any).chat_id, type: "private" } } : true;
    return { ok: true, result } as any;
  });

  let updateId = 0;
  const user = (id: number, language_code: Language) => ({ id, is_bot: false, first_name: "User", language_code });
  type User = ReturnType<typeof user>;
  const chat = (from: User) => ({ id: from.id, type: "private", first_name: "User" });
  const command = (from: User, text: string) => bot.handleUpdate({ update_id: ++updateId, message: { message_id: updateId, date: 0, chat: chat(from), from, text,
    entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0]!.length }] } } as any);
  const tap = (from: User, data: string) => bot.handleUpdate({ update_id: ++updateId, callback_query: { id: `cb${updateId}`, from, chat_instance: "c", data,
    message: { message_id: 99, date: 0, chat: chat(from) } } } as any);
  const last = (method: string) => calls.filter(call => call.method === method).at(-1)?.payload;
  const buttons = (payload: any): string[][] => payload?.reply_markup?.inline_keyboard?.flat().map((button: any) => [button.text, button.callback_data]) ?? [];
  /** Lets the handler finish what it does after replying. */
  const settle = (ms = 50) => new Promise(resolve => setTimeout(resolve, ms));
  /** Send a message and wait for the movie card it gets: the call that carries vote buttons. */
  const card = async (from: User, message: object) => {
    await bot.handleUpdate({ update_id: ++updateId, message: { message_id: updateId, date: 0, chat: chat(from), from, ...message } } as any);
    for (let i = 0; i < 300; i++) {
      const reply = calls.find(call => call.payload?.chat_id === from.id && buttons(call.payload).some(([, data]) => data?.startsWith("vote:")));
      if (reply) {
        await settle();
        const pair = buttons(reply.payload);
        return { from, method: reply.method, text: (reply.payload.text ?? reply.payload.caption) as string, buttons: pair,
          labels: pair.map(([label]) => label), token: pair[0]![1]!.split(":")[1]! };
      }
      await settle(10);
    }
    return assert.fail(`no movie card for user ${from.id}`);
  };
  /** A card's row, as a second connection to the database file reads it. */
  const stored = (sql: string, ...params: Array<string | number>) => {
    const db = new DatabaseSync(database);
    try { return db.prepare(sql).all(...params).map(row => ({ ...row })); } finally { db.close(); }
  };
  const owner = user(OWNER, "en");
  const cards = {} as Record<"confirmed" | "cached" | "caption" | "vision" | "screenshot", Awaited<ReturnType<typeof card>>>;

  try {
    await context.test("every movie card gets 👍/👎 buttons in the reader's language, whatever its source", async (t) => {
      t.mock.method(console, "warn", () => {}); // "Local subtitle catalog unavailable"
      cards.confirmed = await card(user(5001, "en"), { text: "https://www.instagram.com/p/Debp8JSuCNq/" });
      assert.match(cards.confirmed.text, /^✅ Previously confirmed for this clip\.\n\n🎬 <b>Glass Onion/);
      assert.match(cards.confirmed.token, /^[\w-]{12}$/);
      assert.deepEqual(cards.confirmed.buttons, [["👍 Right", `vote:${cards.confirmed.token}:up`], ["👎 Wrong", `vote:${cards.confirmed.token}:down`]]);

      answerCache.put("https://instagram.com/reel/DgCached001/", { source: "web", reference: { id: 603, type: "movie" },
        line: "The Matrix (1999)", hosts: ["imdb.com", "themoviedb.org"] });
      cards.cached = await card(user(5002, "ru"), { text: "https://www.instagram.com/reel/DgCached001/?igsh=tracking" });
      assert.match(cards.cached.text, /^♻️ Ранее найдено по этой ссылке\./);
      assert.deepEqual(cards.cached.labels, ["👍 Верно", "👎 Неверно"]);

      caption = "The Matrix (1999)";
      cards.caption = await card(user(5005, "en"), { text: "https://www.instagram.com/reel/DgCaption01/" });
      assert.match(cards.caption.text, /^📎 The original post caption names this title\./);

      caption = undefined;
      named = 866398;
      cards.vision = await card(user(5003, "uz"), { text: "https://www.instagram.com/reel/DgVision001/" });
      assert.equal(cards.vision.method, "sendPhoto", "a card with a poster");
      assert.match(cards.vision.text, /^🎬 <b>The Beekeeper<\/b> \(2024\)/);
      assert.deepEqual(cards.vision.labels, ["👍 To‘g‘ri", "👎 Noto‘g‘ri"]);

      named = 603;
      cards.screenshot = await card(user(5004, "en"), { photo: [{ file_id: "photo", file_unique_id: "photo", width: 100, height: 100, file_size: 1000 }] });
      assert.equal(cards.screenshot.method, "sendMessage", "a card without a poster");
      assert.match(cards.screenshot.text, /^🎬 <b>The Matrix<\/b> \(1999\)/);

      const row = (token: string) => stored("SELECT source, tmdb_type, tmdb_id, title, year, link_key FROM answer_cards WHERE token = ?", token)[0];
      const movie = (id: number) => ({ tmdb_type: "movie", tmdb_id: id, title: FILMS[id]!.title, year: Number(FILMS[id]!.release_date.slice(0, 4)) });
      assert.deepEqual(row(cards.confirmed.token), { source: "confirmed", ...movie(661374), link_key: "instagram:Debp8JSuCNq" });
      assert.deepEqual(row(cards.cached.token), { source: "cached", ...movie(603), link_key: "instagram:DgCached001" });
      assert.deepEqual(row(cards.caption.token), { source: "caption", ...movie(603), link_key: "instagram:DgCaption01" });
      assert.deepEqual(row(cards.vision.token), { source: "vision", ...movie(866398), link_key: "instagram:DgVision001" });
      assert.deepEqual(row(cards.screenshot.token), { source: "vision", ...movie(603), link_key: null }, "a screenshot has no link");
      assert.equal(stored("SELECT COUNT(*) AS n FROM answer_cards")[0]!.n, 5);
      assert.equal(ledger.allowance(5003).freeLeft, 4, "an answer still uses one search");

      await command(owner, "/stats");
      assert.match(last("sendMessage").text, /\n🗳 Votes: none yet$/);
    });

    await context.test("a tap records the vote, thanks the voter in their language and marks the choice", async () => {
      const { from, token } = cards.cached;
      await tap(from, `vote:${token}:down`);
      assert.equal(last("answerCallbackQuery").text, messages.ru.voteThanksWrong);
      assert.deepEqual(buttons(last("editMessageReplyMarkup")), [["👍 Верно", `vote:${token}:up`], ["✓ 👎 Неверно", `vote:${token}:down`]]);
      const [vote] = stored("SELECT * FROM answer_votes WHERE card = ?", token);
      assert.deepEqual({ ...vote, voted_at: undefined }, { card: token, user_id: 5002, vote: "down", voted_at: undefined });
      assert.ok(Math.abs(Date.now() - Date.parse(String(vote!.voted_at))) < 60_000, "the time of the vote");

      await tap(from, `vote:${token}:up`);
      assert.equal(last("answerCallbackQuery").text, messages.ru.voteThanksRight);
      assert.deepEqual(buttons(last("editMessageReplyMarkup")), [["✓ 👍 Верно", `vote:${token}:up`], ["👎 Неверно", `vote:${token}:down`]]);
      assert.deepEqual(stored("SELECT user_id, vote FROM answer_votes WHERE card = ?", token), [{ user_id: 5002, vote: "up" }], "a later tap changes the vote");

      calls.length = 0;
      await tap(from, "vote:AAAAAAAAAAAA:down");
      assert.deepEqual(calls.map(call => [call.method, call.payload.text]), [["answerCallbackQuery", undefined]], "an unknown card changes nothing");
      assert.equal(stored("SELECT COUNT(*) AS n FROM answer_votes")[0]!.n, 1);
    });

    await context.test("the owner's /stats counts the votes and the share right per source", async () => {
      await tap(cards.confirmed.from, `vote:${cards.confirmed.token}:up`);
      await tap(cards.caption.from, `vote:${cards.caption.token}:up`);
      await tap(cards.screenshot.from, `vote:${cards.screenshot.token}:down`);
      await tap(cards.vision.from, `vote:${cards.vision.token}:down`);
      await settle(5);
      await tap(cards.cached.from, `vote:${cards.cached.token}:down`);
      await command(owner, "/stats");
      assert.match(last("sendMessage").text, /\n⭐ Payments: 0 \(0 Stars\) · Refunds: 0\n🗳 Votes: 👍 2 · 👎 3 · 40% right\n• confirmed: 1 of 1 right \(100%\)\n/);
      assert.match(last("sendMessage").text, /\n• cached: 0 of 1 right \(0%\)\n• caption: 1 of 1 right \(100%\)\n• vision: 0 of 2 right \(0%\)$/);
    });

    await context.test("/wrong lists the owner's answers to links voted wrong, leaving out links corrected since", async () => {
      await command(cards.confirmed.from, "/wrong");
      assert.equal(last("sendMessage").text, messages.en.ownerOnly);
      // A 👎 cast before the owner confirmed Glass Onion for this link, in data/confirmed-matches.json.
      votes.vote(votes.record({ source: "vision", reference: { id: 603, type: "movie" }, title: "The Matrix", year: 1999, linkKey: "instagram:Debp8JSuCNq" })!, 5006, "down");
      await settle(5);
      // A 👎 on the owner's confirmation itself is listed.
      await tap(cards.confirmed.from, `vote:${cards.confirmed.token}:down`);
      await command(owner, "/wrong");
      const reply = last("sendMessage");
      assert.equal(reply.text.replace(/ · \d{4}-\d{2}-\d{2}$/gm, " · DATE"), [messages.en.wrongTitle,
        "https://www.instagram.com/p/Debp8JSuCNq/\nGlass Onion: A Knives Out Mystery (2022) · movie/661374 · confirmed · 👎 1 · DATE",
        "https://www.instagram.com/p/DgCached001/\nThe Matrix (1999) · movie/603 · cached · 👎 1 · DATE",
        "https://www.instagram.com/p/DgVision001/\nThe Beekeeper (2024) · movie/866398 · vision · 👎 1 · DATE"].join("\n\n"));
      assert.deepEqual(reply.link_preview_options, { is_disabled: true });
    });

    await context.test("a card whose vote record can't be kept is still delivered, without buttons", async (t) => {
      const warn = t.mock.method(console, "warn", () => {});
      const db = new DatabaseSync(database);
      try { db.exec("DROP TABLE answer_cards"); } finally { db.close(); }
      await bot.handleUpdate({ update_id: ++updateId, message: { message_id: updateId, date: 0, chat: chat(user(5007, "en")), from: user(5007, "en"),
        text: "https://www.instagram.com/reel/DgCached001/" } } as any);
      let reply: any;
      for (let i = 0; i < 300 && !reply; i++, await settle(10)) reply = calls.find(call => call.method === "editMessageText" && call.payload.chat_id === 5007)?.payload;
      assert.match(reply?.text ?? "", /^♻️ Found earlier for this link\./);
      assert.equal(reply.reply_markup, undefined);
      await settle();
      assert.equal(ledger.allowance(5007).freeLeft, 4);
      assert.ok(warn.mock.calls.some(call => call.arguments[0] === "Answer votes unavailable; the card is sent without vote buttons."));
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
