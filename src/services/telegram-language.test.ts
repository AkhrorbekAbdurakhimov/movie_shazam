import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { LANGUAGE_PROMPT, messages } from "../i18n.js";

const GLASS_ONION = { id: 661374, title: "Glass Onion: A Knives Out Mystery", original_title: "Glass Onion: A Knives Out Mystery", original_language: "en",
  release_date: "2022-11-23", overview: "Benoit Blanc travels to Greece.", genres: [{ id: 9648, name: "Mystery" }, { id: 35, name: "Comedy" }],
  production_countries: [], credits: { cast: [], crew: [] }, "watch/providers": { results: {} },
  videos: { results: [{ key: "glass-en", site: "YouTube", type: "Trailer", official: true, iso_639_1: "en" },
    { key: "glass-ru", site: "YouTube", type: "Trailer", official: true, iso_639_1: "ru" }] } };
/** TMDB has a Russian translation of this film, but no Uzbek one. */
const TRANSLATIONS = [{ iso_639_1: "ru", iso_3166_1: "RU", data: { title: "Достать ножи: Стеклянная луковица", overview: "Бенуа Блан отправляется в Грецию." } }];
const LANGUAGE_BUTTONS = [["🇺🇿 O‘zbekcha", "lang:uz"], ["🇷🇺 Русский", "lang:ru"], ["🇬🇧 English", "lang:en"]];

/** Drives the real bot handlers with simulated updates; Telegram, TMDB and yt-dlp never leave the process. */
test("the bot replies in each user's language", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "movie-shazam-language-"));
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  Object.assign(process.env, {
    TELEGRAM_BOT_TOKEN: "123:TEST", TMDB_ACCESS_TOKEN: "tmdb-test", FREE_SEARCHES: "5", CREDIT_PACKS: "10:30,50:120", ADMIN_USER_IDS: "",
    ANSWER_CACHE_DAYS: "30", DATABASE_PATH: path.join(dir, "bot.sqlite"),
    // A download attempt fails at once, as when yt-dlp is not installed.
    YTDLP_PATH: path.join(dir, "yt-dlp-not-installed"),
  });
  const tmdbRequests: URL[] = [];
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    if (url.hostname !== "api.themoviedb.org" || url.pathname !== "/3/movie/661374") throw new Error(`Unexpected request to ${url.hostname}`);
    tmdbRequests.push(url);
    const withTranslations = url.searchParams.get("append_to_response")?.split(",").includes("translations");
    return Response.json({ ...GLASS_ONION, ...(withTranslations ? { translations: { translations: TRANSLATIONS } } : {}) });
  };
  const { bot, ledger, answerCache, languages } = await import("../bot.js");
  const calls: Array<{ method: string; payload: any }> = [];
  bot.botInfo = { id: 1, is_bot: true, first_name: "Test", username: "test_bot" } as typeof bot.botInfo;
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload });
    const result = method.startsWith("send") ? { message_id: calls.length, date: 0, chat: { id: (payload as any).chat_id, type: "private" } } : true;
    return { ok: true, result } as any;
  });
  let updateId = 0;
  const user = (id: number, language_code?: string) => ({ id, is_bot: false, first_name: "User", ...(language_code ? { language_code } : {}) });
  type User = ReturnType<typeof user>;
  const send = (from: User, text: string) => bot.handleUpdate({ update_id: ++updateId, message: {
    message_id: updateId, date: 0, chat: { id: from.id, type: "private", first_name: "User" }, from, text,
    ...(text.startsWith("/") ? { entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0]!.length }] } : {}) } } as any);
  const tap = (from: User, data: string) => bot.handleUpdate({ update_id: ++updateId, callback_query: { id: `cb${updateId}`, from, chat_instance: "c", data,
    message: { message_id: 1, date: 0, chat: { id: from.id, type: "private" } } } } as any);
  const last = (method: string) => calls.filter(call => call.method === method).at(-1)?.payload;
  const buttons = (markup: any) => markup.inline_keyboard.flat().map((button: any) => [button.text, button.callback_data]);
  /** Send a link and wait for the status message to become the reply. */
  const answer = async (from: User, link: string): Promise<string> => {
    await send(from, link);
    for (let i = 0; i < 300; i++) {
      const edit = calls.find(call => call.method === "editMessageText" && call.payload.chat_id === from.id);
      if (edit) return edit.payload.text;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    return assert.fail(`no reply to ${link}`);
  };

  try {
    await t.test("/start follows the Telegram app's language and offers buttons for the others", async () => {
      for (const [code, language] of [["uz", "uz"], ["ru", "ru"], ["en", "en"], ["de", "en"], [undefined, "en"]] as const) {
        await send(user(3001, code), "/start");
        const reply = last("sendMessage");
        assert.equal(reply.text, messages[language].welcome(5), String(code));
        assert.equal(reply.parse_mode, "HTML");
        assert.deepEqual(buttons(reply.reply_markup), LANGUAGE_BUTTONS);
      }
      assert.equal(languages.chosen(3001), undefined, "nothing is stored until the user picks a language");
    });

    await t.test("a language picked with /language is kept, whatever the app's language", async () => {
      const uzbekApp = user(3002, "uz");
      await send(uzbekApp, "/language");
      assert.equal(last("sendMessage").text, LANGUAGE_PROMPT);
      assert.deepEqual(buttons(last("sendMessage").reply_markup), LANGUAGE_BUTTONS);
      await tap(uzbekApp, "lang:ru");
      assert.equal(last("answerCallbackQuery").text, messages.ru.languageChosen);
      assert.equal(last("editMessageText").text, messages.ru.welcome(5), "the picker turns into the help text in Russian");
      assert.equal(languages.chosen(3002), "ru");
      await send(uzbekApp, "/balance");
      assert.equal(last("sendMessage").text, `${messages.ru.balance(5, 0)}\n\n${messages.ru.userId(3002)}`);
      await send(uzbekApp, "/buy");
      assert.equal(last("sendMessage").text, messages.ru.buy);
      assert.deepEqual(buttons(last("sendMessage").reply_markup), [["10 поисков · 30 ⭐", "buy:10"], ["50 поисков · 120 ⭐", "buy:50"]]);
      await tap(uzbekApp, "lang:fr");
      assert.equal(languages.chosen(3002), "ru", "an unknown language changes nothing");
      await tap(uzbekApp, "lang:uz");
      await send(uzbekApp, "/terms");
      assert.equal(last("sendMessage").text, messages.uz.terms(5));
    });

    await t.test("a movie card comes in the user's language, with English where TMDB has no translation", async () => {
      answerCache.put("https://instagram.com/reel/DfFIg8HO2M7/", { source: "web", reference: { id: 661374, type: "movie" },
        line: "Glass Onion: A Knives Out Mystery (2022)", hosts: ["imdb.com", "themoviedb.org"] });

      const russian = await answer(user(3003, "ru"), "https://www.instagram.com/reel/DfFIg8HO2M7/");
      assert.ok(russian.startsWith(`${messages.ru.foundEarlier}\n${messages.ru.webNamesTitle} ${messages.ru.notVerified}\n\n`), russian);
      assert.match(russian, /Найдено на imdb\.com, themoviedb\.org: «Glass Onion: A Knives Out Mystery \(2022\)»/);
      assert.match(russian, /\n\n🎬 <b>Достать ножи: Стеклянная луковица<\/b> \(2022\)\n<i>Glass Onion: A Knives Out Mystery<\/i>\n\n🎭 детектив, комедия\n/);
      assert.match(russian, /\n📝 Бенуа Блан отправляется в Грецию\.\n/);
      assert.match(russian, /\n\n🎁 Бесплатных поисков осталось: 4$/);
      assert.match(russian, /\n🔗 <a href="https:\/\/youtu\.be\/glass-ru">Трейлер \(RU\)<\/a> · <a href="https:\/\/youtu\.be\/glass-en">Трейлер \(EN\)<\/a> · /);
      assert.deepEqual(["language", "append_to_response", "include_video_language"].map(name => tmdbRequests.at(-1)!.searchParams.get(name)),
        ["en-US", "credits,videos,watch/providers,translations", "ru,en"]);

      const uzbek = await answer(user(3004, "uz"), "https://instagram.com/p/DfFIg8HO2M7/");
      assert.ok(uzbek.startsWith(`${messages.uz.foundEarlier}\n${messages.uz.webNamesTitle} ${messages.uz.notVerified}\n\n`), uzbek);
      assert.match(uzbek, /\n\n🎬 <b>Glass Onion: A Knives Out Mystery<\/b> \(2022\)\n\n🎭 detektiv, komediya\n/, "no Uzbek translation: the English title");
      assert.match(uzbek, /\n📝 Benoit Blanc travels to Greece\.\n/);
      assert.match(uzbek, /\n🔗 <a href="https:\/\/youtu\.be\/glass-en">Treyler \(EN\)<\/a> · <a href="https:\/\/youtu\.be\/glass-ru">Treyler \(RU\)<\/a> · /,
        "Uzbek readers also get the Russian trailer");
      assert.match(uzbek, /\n\n🎁 Qolgan bepul qidiruvlar: 4$/);
    });

    await t.test("errors reach users in their language, and use no search", async (t) => {
      t.mock.method(console, "error", () => {}); // "media tool failed" and "media handler failed"
      const text = await answer(user(3005, "uz"), "https://instagram.com/reel/ZZtest00000/");
      assert.equal(text, messages.uz.mediaUnavailable);
      assert.equal(ledger.allowance(3005).freeLeft, 5);
    });
  } finally {
    ledger.close();
    globalThis.fetch = originalFetch;
    for (const key of Object.keys(process.env)) if (!(key in originalEnv)) delete process.env[key];
    Object.assign(process.env, originalEnv);
    await rm(dir, { recursive: true, force: true });
  }
});
