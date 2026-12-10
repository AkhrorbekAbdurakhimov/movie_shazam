import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Ledger, openDatabase } from "./ledger.js";
import { UserLanguages } from "./user-languages.js";

test("a user who never picked a language gets their Telegram app's, and follows it", () => {
  const languages = new UserLanguages(new DatabaseSync(":memory:"));
  assert.equal(languages.forUser({ id: 1, language_code: "uz" }), "uz");
  assert.equal(languages.forUser({ id: 1, language_code: "ru" }), "ru", "the app's language changed");
  assert.equal(languages.forUser({ id: 1, language_code: "de" }), "en");
  assert.equal(languages.forUser({ id: 1 }), "en");
  assert.equal(languages.forUser(undefined), "en", "updates without a user, such as channel posts");
  assert.equal(languages.chosen(1), undefined);
});

test("a picked language outranks the app's, per user, and survives a restart", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "movie-shazam-languages-"));
  const file = path.join(dir, "bot.sqlite");
  try {
    // One connection for the ledger and the choices, as in the bot.
    const db = openDatabase(file);
    const ledger = new Ledger(db, 5, new Set());
    const languages = new UserLanguages(db);
    languages.choose(1, "ru");
    languages.choose(2, "uz");
    assert.equal(languages.forUser({ id: 1, language_code: "uz" }), "ru");
    assert.equal(languages.forUser({ id: 3, language_code: "uz" }), "uz", "other users keep their app's language");
    ledger.close();

    const reopened = openDatabase(file);
    try {
      const again = new UserLanguages(reopened);
      assert.equal(again.forUser({ id: 1, language_code: "en" }), "ru");
      assert.equal(again.chosen(2), "uz");
      again.choose(1, "en");
      assert.equal(again.forUser({ id: 1, language_code: "ru" }), "en", "a new pick replaces the old one");
    } finally { reopened.close(); }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("an unknown stored language, or an unreadable table, falls back to the app's language", (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const db = new DatabaseSync(":memory:");
  const languages = new UserLanguages(db);
  db.prepare("INSERT INTO user_languages (user_id, language, chosen_at) VALUES (1, 'fr', '2026-12-10T00:00:00.000Z')").run();
  assert.equal(languages.forUser({ id: 1, language_code: "ru" }), "ru");
  assert.equal(warn.mock.callCount(), 0);
  db.exec("DROP TABLE user_languages");
  assert.equal(languages.forUser({ id: 1, language_code: "uz" }), "uz");
  assert.equal(warn.mock.callCount(), 1, "the failure is logged, not thrown");
});
