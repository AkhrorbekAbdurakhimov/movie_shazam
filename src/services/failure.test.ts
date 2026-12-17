import test from "node:test";
import assert from "node:assert/strict";
import { describeFailure, maskSecrets } from "./failure.js";

// Built at run time, so no token- or key-shaped text sits in the repository.
const TOKEN = `${"1".repeat(9)}:${"t".repeat(35)}`;
const KEY = `AIza${"k".repeat(35)}`;

test("the log names what failed, with the bot token and API keys masked", () => {
  const download = new Error(`request to https://api.telegram.org/file/bot${TOKEN}/videos/file_7.mp4 failed`);
  assert.equal(describeFailure(download), "Error: request to https://api.telegram.org/file/bot<telegram token>/videos/file_7.mp4 failed");
  assert.equal(maskSecrets(`https://example.com/v1?key=${KEY}&alt=json`), "https://example.com/v1?key=<masked>&alt=json");
  assert.equal(maskSecrets(`sent ${KEY} as a header`), "sent <Google API key> as a header");
  assert.equal(maskSecrets("Bearer eyJhbGciOi.eyJzdWIiOi.c2lnbmF0dXJl"), "Bearer <token>");
});

test("a failure's cause is named too; anything that is not an Error is an unknown error", () => {
  const dropped = new TypeError("fetch failed", { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) });
  assert.equal(describeFailure(dropped), "TypeError: fetch failed; cause: Error: other side closed");
  assert.equal(describeFailure("a string"), "unknown error");
  assert.equal(describeFailure(new Error("x".repeat(400))).length, 300, "long messages are cut");
});
