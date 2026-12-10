import test from "node:test";
import assert from "node:assert/strict";
import { balanceFooter, checkoutProblem, invoicePayload, parsePacks, purchasedCredits } from "./pricing.js";

test("credit packs parse from credits:stars pairs and reject anything ambiguous", () => {
  assert.deepEqual(parsePacks("10:30, 50:120"), [{ credits: 10, stars: 30 }, { credits: 50, stars: 120 }]);
  for (const bad of ["", "10", "10:0", "0:30", "ten:30", "10:30,10:25", "10:99999"]) {
    assert.throws(() => parsePacks(bad), /CREDIT_PACKS/, bad);
  }
});

test("checkout accepts only an invoice that still matches a pack on sale", () => {
  const packs = parsePacks("10:30,50:120");
  const ok = { currency: "XTR", total_amount: 30, invoice_payload: invoicePayload({ credits: 10, stars: 30 }) };
  assert.equal(checkoutProblem(ok, packs, "en"), undefined);
  assert.match(checkoutProblem({ ...ok, currency: "USD" }, packs, "en")!, /offer has changed/);
  assert.match(checkoutProblem({ ...ok, total_amount: 1 }, packs, "en")!, /offer has changed/);
  assert.match(checkoutProblem(ok, parsePacks("10:40"), "en") ?? "", /offer has changed/, "a price change declines old invoices");
  assert.match(checkoutProblem({ ...ok, invoice_payload: "credits:999:30" }, packs, "en")!, /offer has changed/);
  assert.equal(checkoutProblem({ ...ok, total_amount: 1 }, packs, "ru"), "Предложение изменилось. Пожалуйста, нажмите /buy ещё раз.", "Telegram shows the buyer's language");
});

test("a completed payment's credits come from its own payload", () => {
  assert.equal(purchasedCredits("credits:10:30"), 10);
  assert.equal(purchasedCredits("credits:0:30"), undefined);
  assert.equal(purchasedCredits("something else"), undefined);
});

test("the balance line tells users what they have left", () => {
  assert.equal(balanceFooter({ kind: "free", freeLeft: 3, credits: 0 }, "en"), "\n\n🎁 Free searches left: 3");
  assert.match(balanceFooter({ kind: "free", freeLeft: 0, credits: 0 }, "en"), /last free search.*\/buy/);
  assert.match(balanceFooter({ kind: "free", freeLeft: 0, credits: 4 }, "en"), /4 paid searches left/);
  assert.match(balanceFooter({ kind: "free", freeLeft: 0, credits: 1 }, "en"), /1 paid search left/);
  assert.equal(balanceFooter({ kind: "credit", freeLeft: 0, credits: 9 }, "en"), "\n\n💳 Searches left: 9");
  assert.equal(balanceFooter({ kind: "unlimited", freeLeft: 5, credits: 0 }, "en"), "");
});

test("the balance line is in the user's language", () => {
  assert.equal(balanceFooter({ kind: "free", freeLeft: 3, credits: 0 }, "uz"), "\n\n🎁 Qolgan bepul qidiruvlar: 3");
  assert.equal(balanceFooter({ kind: "free", freeLeft: 3, credits: 0 }, "ru"), "\n\n🎁 Бесплатных поисков осталось: 3");
  assert.equal(balanceFooter({ kind: "credit", freeLeft: 0, credits: 9 }, "ru"), "\n\n💳 Поисков осталось: 9");
  assert.match(balanceFooter({ kind: "free", freeLeft: 0, credits: 0 }, "uz"), /oxirgi bepul qidiruvingiz.*\/buy/);
  assert.equal(balanceFooter({ kind: "unlimited", freeLeft: 5, credits: 0 }, "ru"), "");
});
