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
  assert.equal(checkoutProblem(ok, packs), undefined);
  assert.match(checkoutProblem({ ...ok, currency: "USD" }, packs)!, /offer has changed/);
  assert.match(checkoutProblem({ ...ok, total_amount: 1 }, packs)!, /offer has changed/);
  assert.match(checkoutProblem(ok, parsePacks("10:40")) ?? "", /offer has changed/, "a price change declines old invoices");
  assert.match(checkoutProblem({ ...ok, invoice_payload: "credits:999:30" }, packs)!, /offer has changed/);
});

test("a completed payment's credits come from its own payload", () => {
  assert.equal(purchasedCredits("credits:10:30"), 10);
  assert.equal(purchasedCredits("credits:0:30"), undefined);
  assert.equal(purchasedCredits("something else"), undefined);
});

test("the balance line tells users what they have left", () => {
  assert.equal(balanceFooter({ kind: "free", freeLeft: 3, credits: 0 }), "\n\n🎁 Free searches left: 3");
  assert.match(balanceFooter({ kind: "free", freeLeft: 0, credits: 0 }), /last free search.*\/buy/);
  assert.match(balanceFooter({ kind: "free", freeLeft: 0, credits: 4 }), /4 paid searches left/);
  assert.equal(balanceFooter({ kind: "credit", freeLeft: 0, credits: 9 }), "\n\n💳 Searches left: 9");
  assert.equal(balanceFooter({ kind: "unlimited", freeLeft: 5, credits: 0 }), "");
});
