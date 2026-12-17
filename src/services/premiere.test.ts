import test from "node:test";
import assert from "node:assert/strict";
import { captionYearConflict, latestRelease, premiereConflict, premiereMarker } from "./premiere.js";

/** The caption of Yangi TV's reel from the first live test: Ghost Soldier (2026), answered as The Beekeeper (2024). */
const YANGI_TV = 'Video by yangitv_uz\nArvoh askar - PREMYERA! Filmni "Yangi TV" ilovasida tomosha qiling!';

test("captions that present the clip as a premiere or a new film", () => {
  const cases: Array<[caption: string, marker: string]> = [
    [YANGI_TV, "premyera"],
    ["Kinoning premyerasi bugun soat 20:00 da", "premyerasi"],
    ["Jahon premyerasi! Faqat kinoteatrlarda", "premyerasi"],
    ["Prem’yera: Arvoh askar", "prem’yera"],
    ["Prem'yera", "prem'yera"],
    ["Kinopremyera: Arvoh askar", "kinopremyera"],
    ["Yangi mavsum premyeralari", "premyeralari"],
    ["Premera 2026!", "premera"],
    ["ПРЕМЬЕРА! Смотрите в кино", "премьера"],
    ["Кинопремьера недели", "кинопремьера"],
    ["Премьерный показ в Ташкенте", "премьерный"],
    ["Скоро на премьере", "премьере"],
    ["Фильмнинг премьераси бўлиб ўтди", "премьераси"],
    ["World premiere tonight", "premiere"],
    ["Premiering Friday on Netflix", "premiering"],
    ["Avant-première à Paris", "première"],
    ["The new film from Guy Ritchie", "new film"],
    ["Brand-new movie alert 🚨", "new movie"],
    ["Новый фильм с Томом Харди", "новый фильм"],
    ["Кадры из нового фильма", "нового фильма"],
    ["𝗣𝗥𝗘𝗠𝗬𝗘𝗥𝗔 🔥 kanalimizda", "premyera"],
    ["Bugun...PREMYERA", "premyera"],
  ];
  for (const [caption, marker] of cases) assert.equal(premiereMarker(caption), marker, caption);
});

test("noise in kino captions is not a premiere", () => {
  const captions = [
    undefined,
    "",
    "Kechga ko‘rish uchun ajoyib film\nKino kodi: 1607",
    // Account names, hashtags, mentions and links appear on every post of an account.
    "Video by premyera_uz\nZo‘r film",
    "Video by kino.premyera",
    "Manba: premyera.uz",
    "#premyera #kino #yangikino #tarjimakino",
    "@premyera_kino sahifasiga obuna bo‘ling",
    "https://premyera.uz/film/123 www.premyera.uz",
    // "Yangi" (new) is a channel name and a stock phrase for any newly uploaded dub.
    "Yangi TV ilovasida tomosha qiling",
    "Yangi film | O‘zbek tilida tarjima",
    "Eng yangi kinolar faqat bizda",
    // Premier League, the prime minister, the PREMIER streaming service, the video editor.
    "Angliya Premyer ligasi: eng yaxshi gollar",
    "Премьер-лига, 15-й тур",
    "Премьер-министр посетил съёмки",
    "Смотрите на PREMIER",
    "Premier League highlights",
    "Edited in Adobe Premiere Pro",
    // A TV premiere is a film's first showing on TV, long after its release.
    "Телепремьера на нашем канале",
    "Telepremyera: bugun kechqurun",
    // Looking back, or about many films.
    "This film premiered at Cannes in 2010",
    "New movies every day, follow!",
    "Новые фильмы каждый день",
    "Our new filmmaker series",
  ];
  for (const caption of captions) assert.equal(premiereMarker(caption), null, String(caption));
});

const NOW = new Date("2026-12-10T12:00:00Z");

test("a premiere caption withholds an answer released more than 12 months before today", () => {
  // The production case: The Beekeeper came out on 2024-01-10.
  assert.deepEqual(premiereConflict(YANGI_TV, { release_date: "2024-01-10" }, NOW), { marker: "premyera", released: "2024-01-10" });
  assert.deepEqual(premiereConflict(YANGI_TV, { release_date: "2025-12-09" }, NOW), { marker: "premyera", released: "2025-12-09" });
  assert.equal(premiereConflict(YANGI_TV, { release_date: "2025-12-10" }, NOW), null, "12 months to the day is still new");
  assert.equal(premiereConflict(YANGI_TV, { release_date: "2026-11-04" }, NOW), null, "Ghost Soldier itself");
  assert.equal(premiereConflict(YANGI_TV, { release_date: "2027-03-01" }, NOW), null, "not out yet");
  assert.equal(premiereConflict(YANGI_TV, { release_date: "" }, NOW), null, "no date: nothing to hold against the answer");
  assert.equal(premiereConflict(YANGI_TV, {}, NOW), null);
  assert.equal(premiereConflict("Kechga ko‘rish uchun ajoyib film", { release_date: "2024-01-10" }, NOW), null, "no premiere in the caption");
  assert.equal(premiereConflict(undefined, { release_date: "2024-01-10" }, NOW), null, "uploads have no platform caption");
});

test("a series counts from its newest episode, so a new season's premiere is current", () => {
  assert.equal(latestRelease({ release_date: "2019-07-25", last_air_date: "2026-11-20", next_episode_to_air: null }), "2026-11-20");
  assert.equal(premiereConflict("5-mavsum premyerasi", { release_date: "2019-07-25", last_air_date: "2026-11-20" }, NOW), null);
  assert.equal(premiereConflict("Yangi mavsum premyerasi",
    { release_date: "2019-07-25", last_air_date: "2024-07-18", next_episode_to_air: { air_date: "2027-01-15" } }, NOW), null, "a season on its way");
  assert.deepEqual(premiereConflict("Serial premyerasi", { release_date: "2011-01-05", last_air_date: "2014-06-11", next_episode_to_air: null }, NOW),
    { marker: "premyerasi", released: "2014-06-11" }, "a series that ended years ago");
});

/** Like the caption of the reel a user voted 👎: it showed Colony (2026), and Gemini answered The Legend of the Blue Sea. */
const THIRTY_DAYS = "🎞️ 30 Days (2026)\n\nСюжет: супруги на грани развода теряют память после аварии.\n\n#30days #kdrama";
/** The Legend of the Blue Sea as getMedia gives a series: release_date is its first episode. */
const BLUE_SEA = { release_date: "2016-11-16", last_air_date: "2017-01-25", next_episode_to_air: null };

test("an AI answer from years away from the caption's year is withheld", () => {
  assert.deepEqual(captionYearConflict(THIRTY_DAYS, BLUE_SEA), { years: [2026], released: "2016-11-16", latest: "2017-01-25" });
  assert.deepEqual(captionYearConflict("Koloniya (2026)", { release_date: "2024-01-10" }),
    { years: [2026], released: "2024-01-10", latest: "2024-01-10" }, "two years before");
  assert.deepEqual(captionYearConflict("Dune [1984]", { release_date: "2021-09-15" }),
    { years: [1984], released: "2021-09-15", latest: "2021-09-15" }, "a remake from years after");
});

test("an AI answer within a year of the caption's year is shown", () => {
  assert.equal(captionYearConflict("🎞️ Koloniya (2026)", { release_date: "2026-05-21" }), null, "Colony itself");
  assert.equal(captionYearConflict("Koloniya (2026)", { release_date: "2025-12-30" }), null, "a year before: a festival or late-December premiere");
  assert.equal(captionYearConflict("Koloniya (2026)", { release_date: "2027-01-08" }), null, "a year after");
});

test("a series fits every year from its first episode to its newest", () => {
  const running = { release_date: "2016-07-15", last_air_date: "2025-12-31", next_episode_to_air: null };
  assert.equal(captionYearConflict("Stranger Things 4 (2022)", running), null, "a later season's year");
  assert.equal(captionYearConflict("Stranger Things (2015)", running), null, "a year before the first episode");
  assert.equal(captionYearConflict("Yangi mavsum (2027)",
    { release_date: "2019-07-25", last_air_date: "2026-11-20", next_episode_to_air: { air_date: "2027-01-15" } }), null, "a season on its way");
  assert.deepEqual(captionYearConflict("Serial (2026)", { release_date: "2011-01-05", last_air_date: "2014-06-11", next_episode_to_air: null }),
    { years: [2026], released: "2011-01-05", latest: "2014-06-11" }, "a series that ended years before");
});

test("an answer fits if it fits any year the caption gives a title", () => {
  const caption = "Bad Boys (1995)\nBad Boys for Life (2020)";
  assert.equal(captionYearConflict(caption, { release_date: "2020-01-15" }), null);
  assert.deepEqual(captionYearConflict(caption, { release_date: "2003-07-18" }),
    { years: [1995, 2020], released: "2003-07-18", latest: "2003-07-18" }, "Bad Boys II fits neither");
});

test("years outside a title line, or an answer with no date, hold nothing against the answer", () => {
  const captions = [
    undefined,
    "",
    "Kechga ko‘rish uchun ajoyib film",
    "#kino2026 #film2026",
    "@kino_2026 sahifasiga obuna bo‘ling",
    "https://example.com/2026/film",
    "2026-yilning eng kutilgan filmi",
    "Yilning eng yaxshi filmi 2026",
  ];
  for (const caption of captions) assert.equal(captionYearConflict(caption, BLUE_SEA), null, String(caption));
  assert.equal(captionYearConflict(THIRTY_DAYS, { release_date: "" }), null, "no date: nothing to hold against the answer");
  assert.equal(captionYearConflict(THIRTY_DAYS, {}), null);
});
