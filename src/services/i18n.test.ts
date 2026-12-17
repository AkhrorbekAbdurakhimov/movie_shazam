import test from "node:test";
import assert from "node:assert/strict";
import { commandMenu, countryName, GENRE_NAMES, genreName, isLanguage, LANGUAGES, languageFromTelegram, localized, messages, type Language, type Messages } from "../i18n.js";
import { formatCaptionAttribution, formatSubtitleAttribution, formatWebAttribution } from "../format.js";
import { MediaError } from "./media.js";

test("the Telegram app's language picks Uzbek or Russian, and anything else is English", () => {
  const cases: Array<[string | undefined, Language]> = [
    ["uz", "uz"], ["UZ", "uz"], ["uz-Latn", "uz"], ["uz_UZ", "uz"], ["ru", "ru"], ["ru-RU", "ru"],
    ["en", "en"], ["en-GB", "en"], ["de", "en"], ["uk", "en"], ["kk", "en"], ["", "en"], [undefined, "en"],
  ];
  for (const [code, language] of cases) assert.equal(languageFromTelegram(code), language, String(code));
  assert.deepEqual(["uz", "ru", "en", "fr", "", undefined].map(isLanguage), [true, true, true, false, false, false]);
});

const keys = (language: Language) => Object.keys(messages[language]).sort() as Array<keyof Messages>;

test("every language has every message, and none that English lacks", () => {
  for (const language of LANGUAGES) {
    const missing = keys("en").filter(key => !(key in messages[language]));
    const extra = keys(language).filter(key => !(key in messages.en));
    assert.deepEqual({ missing, extra }, { missing: [], extra: [] }, `${language} messages`);
  }
});

/** Distinct sample values, below 1000 so that no locale groups their digits. */
const sample = (count: number) => Array.from({ length: count }, (_, i) => 101 + i);
const render = (value: Messages[keyof Messages], args: number[]) =>
  typeof value === "function" ? (value as (...args: number[]) => string)(...args) : value;
const tags = (text: string) => (text.match(/<\/?[a-z]+/g) ?? []).sort();
const commands = (text: string) => (text.match(/(?<![<\w])\/[a-z]+/g) ?? []).sort();

test("each translation shows the values, HTML tags and commands of the English message", () => {
  for (const key of keys("en")) {
    const english = messages.en[key];
    const args = sample(typeof english === "function" ? english.length : 0);
    const reference = render(english, args);
    for (const language of LANGUAGES) {
      const value = messages[language][key];
      const where = `${language}.${key}`;
      assert.equal(typeof value, typeof english, where);
      if (typeof value === "function") assert.equal(value.length, args.length, `${where} takes the same arguments`);
      const text = render(value, args);
      assert.ok(text.trim(), `${where} is empty`);
      for (const arg of args) {
        if (reference.includes(String(arg))) assert.ok(text.includes(String(arg)), `${where} leaves out its argument ${arg - 100}: ${text}`);
      }
      assert.deepEqual(tags(text), tags(reference), `${where} has other HTML tags than English`);
      assert.deepEqual(commands(text), commands(reference), `${where} mentions other commands than English`);
      if (language === "en") continue;
      assert.notEqual(text, reference, `${where} is still English`);
      if (language === "ru") assert.match(text, /\p{Script=Cyrillic}/u, `${where} is not in Russian`);
      if (language === "uz") {
        assert.doesNotMatch(text, /\p{Script=Cyrillic}/u, `${where} must be in Latin script`);
        assert.doesNotMatch(text, /[oOgG]['ʻ`]/u, `${where}: write o‘ and g‘ with U+2018`);
      }
    }
  }
});

test("Russian counts take the right noun form, and English says 1 search", () => {
  assert.deepEqual([1, 3, 10, 21, 22, 25].map(n => messages.ru.packLabel(n, 9)),
    ["1 поиск · 9 ⭐", "3 поиска · 9 ⭐", "10 поисков · 9 ⭐", "21 поиск · 9 ⭐", "22 поиска · 9 ⭐", "25 поисков · 9 ⭐"]);
  // The welcome states the allowance, not a balance: a returning user may have used it already.
  assert.match(messages.ru.welcome(5), /Вы получаете 5 бесплатных поисков, и поиск списывается, только когда я нахожу фильм\./);
  assert.match(messages.ru.welcome(1), /Вы получаете 1 бесплатный поиск,/);
  assert.match(messages.ru.welcome(2), /Вы получаете 2 бесплатных поиска,/);
  assert.match(messages.uz.welcome(5), /Sizga 5 ta bepul qidiruv beriladi,/);
  // TMDB's API terms require this credit word for word, so every language keeps the English sentence.
  for (const language of LANGUAGES) {
    const terms = messages[language].terms(5);
    assert.ok(terms.includes("This bot uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB."), language);
    assert.ok(terms.includes("https://www.themoviedb.org"), `${language} links to TMDB`);
  }
  assert.match(messages.ru.votes(12_345), /^12\s345 голосов$/);
  assert.equal(messages.uz.votes(1), "1 ta ovoz", "Uzbek nouns stay singular after a number");
  assert.deepEqual([messages.en.packLabel(1, 3), messages.en.packLabel(10, 30)], ["1 search · 3 ⭐", "10 searches · 30 ⭐"]);
  assert.match(messages.en.welcome(5), /You get 5 free searches, and a search is used only when I find the movie\./);
});

test("every source attribution says the scene was not verified, in every language", () => {
  const reference = { id: 1, type: "movie" } as const;
  for (const language of LANGUAGES) {
    const attributions = [
      formatCaptionAttribution(reference, language),
      formatWebAttribution({ reference, line: "Title (2020)", hosts: ["imdb.com"] }, language),
      formatSubtitleAttribution({ matchedQuotes: ["A line of dialogue"] }, language),
    ];
    for (const text of attributions) assert.ok(text.includes(messages[language].notVerified), `${language}: ${text}`);
  }
  assert.equal(formatCaptionAttribution(reference, "en"), "📎 The original post caption names this title. The scene has not been independently verified.");
});

test("errors meant for users keep English for the logs and render in each language", () => {
  const error = new MediaError(localized(t => t.fileTooLarge(20)));
  assert.equal(error.message, "Please send a file smaller than 20 MB.");
  assert.equal(error.text("ru"), "Пришлите файл меньше 20 МБ.");
  assert.equal(error.text("uz"), "Iltimos, 20 MB gacha bo‘lgan fayl yuboring.");
});

test("the command menu lists the same commands in every language, within Telegram's limits", () => {
  const names = (language: Language) => commandMenu(language).map(item => item.command);
  assert.deepEqual(names("en"), ["start", "balance", "buy", "terms", "paysupport", "language"]);
  for (const language of LANGUAGES) {
    assert.deepEqual(names(language), names("en"), language);
    for (const { description } of commandMenu(language)) assert.ok(description.length >= 1 && description.length <= 256, description);
  }
  assert.equal(commandMenu("uz").at(-1)!.description, "Tilni o‘zgartirish");
});

test("the terms say first that the bot is for adults, as Gemini's API terms require", () => {
  // Google bars apps built on the Gemini API that are aimed at, or likely to be used by, people under 18.
  for (const language of LANGUAGES) {
    const firstPoint = messages[language].terms(5).split("\n").find(line => line.startsWith("• "));
    assert.match(firstPoint ?? "", /\b18\b/, `${language}: ${firstPoint}`);
  }
});

test("genre and country names follow the language; English keeps TMDB's", () => {
  assert.deepEqual(Object.keys(GENRE_NAMES.uz).sort(), Object.keys(GENRE_NAMES.ru).sort(), "both tables cover the same TMDB genres");
  assert.equal(genreName({ id: 878, name: "Science Fiction" }, "en"), "Science Fiction");
  assert.equal(genreName({ id: 878, name: "Science Fiction" }, "ru"), "фантастика");
  assert.equal(genreName({ id: 878, name: "Science Fiction" }, "uz"), "ilmiy fantastika");
  assert.equal(genreName({ id: 1, name: "New Genre" }, "uz"), "New Genre", "an unknown genre keeps TMDB's English name");

  const usa = { iso_3166_1: "US", name: "United States of America" };
  assert.equal(countryName(usa, "en"), "United States of America");
  assert.match(countryName(usa, "ru"), /^Соедин[её]нные Штаты/);
  assert.match(countryName(usa, "uz"), /^Amerika Qo.shma Shtatlari$/);
  assert.equal(countryName({ iso_3166_1: "not a region", name: "Somewhere" }, "ru"), "Somewhere");
});
