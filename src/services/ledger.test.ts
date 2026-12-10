import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { deliverAnswer, openLedger } from "./ledger.js";

const USER = 1001;
const OWNER = 7;
const ledger = () => openLedger(":memory:", 2, new Set([OWNER]));

test("free searches come first, then paid credits, then the paywall", () => {
  const book = ledger();
  assert.deepEqual(book.allowance(USER), { freeLeft: 2, credits: 0, unlimited: false });
  assert.equal(book.charge(USER, "vision").kind, "free");
  assert.equal(book.charge(USER, "caption").freeLeft, 0);
  assert.equal(book.canSearch(USER), false, "out of free searches with no credits");
  assert.throws(() => book.charge(USER, "vision"), /No searches left/);
  book.addPurchase("charge-1", { userId: USER, credits: 3, stars: 9 });
  assert.equal(book.canSearch(USER), true);
  const paid = book.charge(USER, "web");
  assert.deepEqual({ kind: paid.kind, credits: paid.credits }, { kind: "credit", credits: 2 });
});

test("a failed delivery gives the search back", async () => {
  const book = ledger();
  await assert.rejects(deliverAnswer(book, USER, "vision", async () => { throw new Error("Telegram unavailable"); }, "en"), /Telegram unavailable/);
  assert.equal(book.allowance(USER).freeLeft, 2, "the free search was returned");
  let footer = "";
  await deliverAnswer(book, USER, "vision", async text => { footer = text; }, "en");
  assert.equal(footer, "\n\n🎁 Free searches left: 1");
  assert.equal(book.stats().answered, 1, "the undone search is not counted as answered");
});

test("misses and errors are never charged but count in statistics", () => {
  const book = ledger();
  book.recordUncharged(USER, "miss");
  book.recordUncharged(USER, "error");
  book.charge(USER, "vision");
  assert.equal(book.allowance(USER).freeLeft, 1);
  const stats = book.stats();
  assert.deepEqual({ answered: stats.answered, missed: stats.missed, errors: stats.errors, free: stats.free }, { answered: 1, missed: 1, errors: 1, free: 1 });
});

test("a payment is credited exactly once, even if Telegram repeats the update", () => {
  const book = ledger();
  assert.deepEqual(book.addPurchase("charge-1", { userId: USER, credits: 10, stars: 30 }), { added: true, credits: 10 });
  assert.deepEqual(book.addPurchase("charge-1", { userId: USER, credits: 10, stars: 30 }), { added: false, credits: 10 });
  assert.deepEqual(book.addPurchase("charge-2", { userId: USER, credits: 10, stars: 30 }), { added: true, credits: 20 });
  const stats = book.stats();
  assert.deepEqual({ payments: stats.payments, stars: stats.stars }, { payments: 2, stars: 60 });
});

test("a refund removes only unused credits and happens once", () => {
  const book = ledger();
  book.addPurchase("charge-1", { userId: USER, credits: 3, stars: 9 });
  book.charge(USER, "vision"); book.charge(USER, "vision"); // free searches
  book.charge(USER, "vision"); book.charge(USER, "vision"); // two paid searches used, one left
  assert.equal(book.markRefunded("charge-1"), 1, "only the unused credit is removed");
  assert.equal(book.allowance(USER).credits, 0);
  assert.equal(book.payment("charge-1")?.refunded, true);
  assert.equal(book.markRefunded("charge-1"), 0, "a second refund changes nothing");
  assert.equal(book.markRefunded("unknown"), 0);
  assert.deepEqual({ payments: book.stats().payments, refunds: book.stats().refunds }, { payments: 0, refunds: 1 });
});

test("the owner has unlimited searches and is never charged", async () => {
  const book = ledger();
  let footer = "unset";
  for (let i = 0; i < 5; i++) await deliverAnswer(book, OWNER, "vision", async text => { footer = text; }, "en");
  assert.equal(footer, "", "no balance line for the owner");
  assert.deepEqual(book.allowance(OWNER), { freeLeft: 2, credits: 0, unlimited: true });
});

test("balances survive a restart", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "movie-shazam-ledger-"));
  const file = path.join(dir, "nested", "bot.sqlite");
  try {
    const first = openLedger(file, 5, new Set());
    first.addPurchase("charge-1", { userId: USER, credits: 10, stars: 30 });
    first.close();
    const reopened = openLedger(file, 5, new Set());
    try {
      assert.equal(reopened.allowance(USER).credits, 10);
      assert.equal(reopened.addPurchase("charge-1", { userId: USER, credits: 10, stars: 30 }).added, false);
    } finally { reopened.close(); }
  } finally { await rm(dir, { recursive: true, force: true }); }
});
