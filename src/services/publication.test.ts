import test from "node:test";
import assert from "node:assert/strict";

test("publication requires a supported result, not confidence alone", async () => {
  const { canPublishIdentification } = await import("./publication.js");
  const candidate = { title: "The Matrix", year: 1999, confidence: 1, evidence: "A model guess" };
  assert.equal(canPublishIdentification({ identified: true, candidates: [candidate], reason_if_unidentified: "", tentative: true }), false);
  assert.equal(canPublishIdentification({ identified: true, candidates: [candidate], reason_if_unidentified: "" }), true);
  assert.equal(canPublishIdentification({ identified: true, candidates: [{ ...candidate, confidence: 0.5 }], reason_if_unidentified: "" }), false);
  assert.equal(canPublishIdentification({ identified: false, candidates: [], reason_if_unidentified: "Unclear" }), false);
});
