import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { formatWrongAnswers, voteKeyboard } from "../feedback.js";
import { LANGUAGES, messages } from "../i18n.js";
import { openDatabase } from "./ledger.js";
import { AnswerVotes, type Card, type Vote, type WrongAnswer } from "./votes.js";

const MATRIX: Card = { source: "vision", reference: { id: 603, type: "movie" }, title: "The Matrix", year: 1999, linkKey: "instagram:DgMatrix001" };
const BEEKEEPER: Card = { source: "vision", reference: { id: 866398, type: "movie" }, title: "The Beekeeper", year: 2024, linkKey: "https://youtube.com/shorts/Bee-123" };
const fresh = () => new AnswerVotes(openDatabase(":memory:"));
const day = (n: number) => new Date(Date.UTC(2026, 11, n, 12));

test("each card gets its own short token, and a user's later tap replaces their vote", () => {
  const votes = fresh();
  const card = votes.record(MATRIX)!;
  assert.match(card, /^[\w-]{12}$/);
  assert.notEqual(votes.record(MATRIX), card, "every card has its own token");
  assert.ok(Buffer.byteLength(`vote:${card}:down`) <= 64, "the button data fits Telegram's 64 bytes");

  assert.equal(votes.vote(card, 1001, "down"), true);
  assert.equal(votes.vote(card, 1001, "up"), true);
  assert.deepEqual(votes.stats(), { up: 1, down: 0, sources: [{ source: "vision", up: 1, down: 0 }] }, "one vote per user per card");
  assert.equal(votes.vote(card, 1002, "down"), true);
  assert.deepEqual(votes.stats(), { up: 1, down: 1, sources: [{ source: "vision", up: 1, down: 1 }] }, "another user has a vote of their own");
  assert.equal(votes.vote("AAAAAAAAAAAA", 1001, "down"), false, "no card has this token");
  assert.equal(votes.stats().down, 1);
});

test("the share right is counted per source, in the order the pipeline tries them", () => {
  const votes = fresh();
  const cast = (card: Card, ...ballots: Vote[]) => {
    const token = votes.record(card)!;
    ballots.forEach((ballot, voter) => votes.vote(token, 2000 + voter, ballot));
  };
  cast(MATRIX, "up", "down", "down");
  cast({ ...MATRIX, source: "caption" }, "up");
  cast({ ...MATRIX, source: "cached" }, "up", "up");
  votes.record({ ...MATRIX, source: "web" }); // a card nobody voted on
  assert.deepEqual(votes.stats(), { up: 4, down: 2, sources: [
    { source: "cached", up: 2, down: 0 }, { source: "caption", up: 1, down: 0 }, { source: "vision", up: 1, down: 2 }] });
  assert.deepEqual(fresh().stats(), { up: 0, down: 0, sources: [] });
});

test("answers to links voted wrong are listed once per link and film, newest vote first", () => {
  const votes = fresh();
  const matrix = votes.record(MATRIX)!;
  // The answer cache gave the same answer to a Russian user later.
  const matrixAgain = votes.record({ ...MATRIX, source: "cached", title: "Матрица" })!;
  const upload = votes.record({ ...MATRIX, linkKey: undefined })!;
  const beekeeper = votes.record(BEEKEEPER)!;
  const changed = votes.record({ ...MATRIX, linkKey: "instagram:DgChanged01" })!;
  votes.vote(matrix, 1, "down", day(1));
  votes.vote(beekeeper, 4, "down", day(2));
  votes.vote(matrixAgain, 2, "down", day(3));
  votes.vote(upload, 3, "down", day(4));
  votes.vote(changed, 5, "down", day(5));
  votes.vote(changed, 5, "up", day(6));
  votes.vote(matrix, 6, "up", day(7));
  assert.deepEqual(votes.wrongAnswers(), [
    { linkKey: "instagram:DgMatrix001", reference: { id: 603, type: "movie" }, title: "The Matrix", year: 1999,
      sources: ["cached", "vision"], voters: 2, lastVotedAt: day(3).toISOString() },
    { linkKey: "https://youtube.com/shorts/Bee-123", reference: { id: 866398, type: "movie" }, title: "The Beekeeper", year: 2024,
      sources: ["vision"], voters: 1, lastVotedAt: day(2).toISOString() },
  ], "uploads have no link, and a 👎 changed to 👍 no longer counts");
});

test("a card row keeps the answer, but not who received it or when", () => {
  const db = openDatabase(":memory:");
  const votes = new AnswerVotes(db);
  const columns = (table: string) => (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(column => column.name);
  assert.deepEqual(columns("answer_cards"), ["token", "source", "tmdb_type", "tmdb_id", "title", "year", "link_key"]);
  assert.deepEqual(columns("answer_votes"), ["card", "user_id", "vote", "voted_at"]);
  // Rows are kept in token order, so they don't keep the order cards were sent in either.
  assert.throws(() => db.prepare("SELECT rowid FROM answer_cards").all(), /no such column/);
  const token = votes.record({ ...MATRIX, year: undefined, linkKey: undefined })!;
  assert.deepEqual({ ...db.prepare("SELECT * FROM answer_cards WHERE token = ?").get(token) },
    { token, source: "vision", tmdb_type: "movie", tmdb_id: 603, title: "The Matrix", year: null, link_key: null });
});

test("a card that can't be kept is sent without buttons, and the answer still goes out", (t) => {
  const db = openDatabase(":memory:");
  const votes = new AnswerVotes(db);
  db.exec("DROP TABLE answer_cards");
  const warn = t.mock.method(console, "warn", () => {});
  assert.equal(votes.record(MATRIX), null);
  assert.equal(warn.mock.callCount(), 1);
});

test("buttons keep working after a restart", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "movie-shazam-votes-"));
  const file = path.join(dir, "bot.sqlite");
  try {
    const before = openDatabase(file);
    const token = new AnswerVotes(before).record(MATRIX)!;
    before.close();
    const after = openDatabase(file);
    try {
      const votes = new AnswerVotes(after);
      assert.equal(votes.vote(token, 1001, "down"), true);
      assert.equal(votes.wrongAnswers()[0]?.linkKey, "instagram:DgMatrix001");
    } finally { after.close(); }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

const buttons = (keyboard: ReturnType<typeof voteKeyboard>) =>
  keyboard.inline_keyboard.map(row => row.map(button => [button.text, "callback_data" in button ? button.callback_data : undefined]));

test("the buttons are labelled in the reader's language, and the chosen one is marked", () => {
  assert.deepEqual(buttons(voteKeyboard("tok", "en")), [[["👍 Right", "vote:tok:up"], ["👎 Wrong", "vote:tok:down"]]]);
  assert.deepEqual(buttons(voteKeyboard("tok", "ru", "down")), [[["👍 Верно", "vote:tok:up"], ["✓ 👎 Неверно", "vote:tok:down"]]]);
  assert.deepEqual(buttons(voteKeyboard("tok", "uz", "up")), [[["✓ 👍 To‘g‘ri", "vote:tok:up"], ["👎 Noto‘g‘ri", "vote:tok:down"]]]);
});

test("/terms tell users in every language what a vote keeps", () => {
  for (const language of LANGUAGES) assert.match(messages[language].terms(5), /👍[^\n]+👎[^\n]+ID|👍[^\n]+👎[^\n]+user id/, language);
  assert.match(messages.en.terms(5), /\n• You can rate each answer with 👍 or 👎\. A vote is stored with your user id, the answer and, if you sent a link, that link without tracking parameters\./);
});

test("/wrong shows each link as data/confirmed-matches.json takes it, with what the bot answered", () => {
  const t = messages.en;
  assert.equal(formatWrongAnswers([], t), t.wrongNone);
  const matrix: WrongAnswer = { linkKey: "instagram:DgMatrix001", reference: { id: 603, type: "movie" }, title: "The Matrix", year: 1999,
    sources: ["cached", "vision"], voters: 2, lastVotedAt: "2026-12-03T12:00:00.000Z" };
  const beekeeper: WrongAnswer = { linkKey: "https://youtube.com/shorts/Bee-123", reference: { id: 866398, type: "movie" }, title: "The Beekeeper",
    sources: ["vision"], voters: 1, lastVotedAt: "2026-12-02T09:00:00.000Z" };
  assert.equal(formatWrongAnswers([matrix, beekeeper], t), `${t.wrongTitle}\n\n` +
    "https://www.instagram.com/p/DgMatrix001/\nThe Matrix (1999) · movie/603 · cached, vision · 👎 2 · 2026-12-03\n\n" +
    "https://youtube.com/shorts/Bee-123\nThe Beekeeper · movie/866398 · vision · 👎 1 · 2026-12-02");

  const many = Array.from({ length: 25 }, (_, i) => ({ ...matrix, linkKey: `instagram:DgMatrix${i}` }));
  const text = formatWrongAnswers(many, t);
  assert.equal(text.match(/^https:/gm)?.length, 20, "at most 20 links");
  assert.ok(text.endsWith(`\n\n${t.wrongMore(5)}`));
  // Long titles and links still fit one Telegram message.
  const long = Array.from({ length: 20 }, (_, i) => ({ ...matrix, title: "Long ".repeat(100), linkKey: `https://youtube.com/watch?v=${"x".repeat(150)}${i}` }));
  const longText = formatWrongAnswers(long, messages.ru);
  assert.ok(longText.length <= 4096, `${longText.length} characters`);
  assert.match(longText, /\n\n…и ещё \d+\.$/);
});
