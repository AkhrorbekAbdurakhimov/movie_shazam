import test from "node:test";
import assert from "node:assert/strict";
import { askAgain, IdentificationError, identifyFromFrames, sameFallbackWarning, secondOpinion } from "./identify.js";
import { canPublishIdentification } from "./publication.js";

const frame = { base64: "aGVsbG8=", mediaType: "image/jpeg" as const };
const result = (confidence: number) => ({ identified: true, candidates: [{ title: "Example", year: 2000, confidence, evidence: "A distinctive scene" }], reason_if_unidentified: "" });

test("provider routing, schema validation, and failure fallback", async (t) => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };
  const calls: Array<{ url: string; body: any }> = [];
  let localResult: unknown = result(0.95);
  let geminiStatus = 200;
  let localFails = false;
  let finishReason = "STOP";
  let remoteResult: unknown = result(0.85);
  let transientFailures = 0;
  let ollamaGate: Promise<void> | undefined;
  let onGeminiRequest: (() => void) | undefined;
  let ollamaHangs = false;
  let ollamaSignal: AbortSignal | undefined;
  const FALLBACK = "fallback-model";
  let fallbackStatus = 200;
  let fallbackResult: unknown = result(0.95);
  let mainHangs = false;
  let fallbackHangs = false;
  let mainDrops = false;
  let fallbackDrops = false;
  /** How long the main model takes to answer. */
  let mainDelayMs = 0;
  /** A connection that breaks off before any HTTP answer, as fetch reports it. */
  const dropped = () => new TypeError("fetch failed", { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) });
  /**
   * A request that never gets an answer: only its signal ends it, as with fetch. A real
   * request's open socket keeps Node running until then; a timer stands in for it.
   */
  const hang = (signal: AbortSignal) => new Promise<never>((_, reject) => {
    const socket = setInterval(() => {}, 1_000);
    const end = () => { clearInterval(socket); reject(signal.reason); };
    if (signal.aborted) end(); else signal.addEventListener("abort", end, { once: true });
  });
  process.env.IDENTIFICATION_PROVIDER = "hybrid";
  process.env.GEMINI_API_KEY = "test-key";
  process.env.OLLAMA_URL = "http://127.0.0.1:11434";
  process.env.GEMINI_FALLBACK_MODEL = ""; // Off unless a test turns it on.
  globalThis.fetch = async (input, init) => {
    if (init?.signal?.aborted) throw init.signal.reason; // Like fetch: a request out of time is never sent.
    const url = String(input);
    const body = JSON.parse(String(init?.body));
    calls.push({ url, body });
    if (url.includes("/api/chat")) {
      ollamaSignal = init?.signal ?? undefined;
      if (ollamaHangs) await hang(init!.signal!);
      if (ollamaGate) await ollamaGate;
      if (localFails) throw new Error("offline");
      return Response.json({ message: { content: JSON.stringify(localResult) }, done_reason: "stop" });
    }
    onGeminiRequest?.();
    if (url.includes(`/models/${FALLBACK}:`)) {
      if (fallbackDrops) throw dropped();
      if (fallbackHangs) await hang(init!.signal!);
      return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(fallbackResult) }] } }] }, { status: fallbackStatus });
    }
    if (transientFailures-- > 0) return Response.json({}, { status: 503 });
    if (mainDrops) throw dropped();
    if (mainHangs) await hang(init!.signal!);
    if (mainDelayMs) await new Promise(resolve => setTimeout(resolve, mainDelayMs));
    return Response.json({ candidates: [{ finishReason, content: { parts: [{ text: JSON.stringify(remoteResult) }] } }] }, { status: geminiStatus });
  };
  try {
    await t.test("confident local result still receives an independent check", async () => {
      calls.length = 0;
      assert.equal((await identifyFromFrames([frame, frame], "clue")).candidates[0]?.confidence, 0.85);
      assert.equal(calls.length, 2);
      assert.equal(calls[0]!.body.messages[1].images.length, 2);
      assert.match(calls[0]!.body.messages[1].content, /clue/);
    });
    await t.test("uncertain local result invokes Gemini with images and schema", async () => {
      calls.length = 0; localResult = result(0.5);
      assert.equal((await identifyFromFrames([frame])).candidates[0]?.confidence, 0.85);
      assert.equal(calls.length, 2);
      assert.equal(calls[1]!.body.contents[0].parts[0].inlineData.mimeType, "image/jpeg");
      assert.ok(calls[1]!.body.generationConfig.responseJsonSchema);
    });
    await t.test("quota exhaustion keeps local diagnostics but publishes no guess and never retries quota", async () => {
      calls.length = 0;
      geminiStatus = 429;
      const fallback = await identifyFromFrames([frame]);
      assert.equal(fallback.tentative, true);
      assert.equal(canPublishIdentification(fallback), false);
      assert.equal(calls.filter(call => call.url.includes("generativelanguage")).length, 1);
    });
    await t.test("exhausted Gemini 503 uses the existing local result as an unverified suggestion", async () => {
      calls.length = 0;
      geminiStatus = 503;
      const fallback = await identifyFromFrames([frame]);
      assert.equal(fallback.candidates[0]?.title, "Example");
      assert.equal((fallback as typeof fallback & { tentative?: boolean }).tentative, true);
      assert.equal(canPublishIdentification(fallback), false, "outage guesses must not produce a movie card");
      assert.equal(calls.filter(call => call.url.includes("/api/chat")).length, 1);
      geminiStatus = 200;
    });
    await t.test("local abstention stays empty during a Gemini outage", async () => {
      geminiStatus = 503;
      localResult = { identified: false, candidates: [], reason_if_unidentified: "Unknown scene" };
      const fallback = await identifyFromFrames([frame]);
      assert.equal(fallback.identified, false);
      assert.deepEqual(fallback.candidates, []);
      geminiStatus = 200;
      localResult = result(0.5);
    });
    await t.test("both providers unavailable still reports a service error", async () => {
      geminiStatus = 503; localFails = true;
      await assert.rejects(identifyFromFrames([frame]), /temporarily unavailable/);
      geminiStatus = 200; localFails = false;
    });
    await t.test("one temporary server failure is retried successfully", async () => {
      calls.length = 0;
      transientFailures = 1;
      assert.equal((await identifyFromFrames([frame])).candidates[0]?.confidence, 0.85);
      assert.equal(calls.filter(call => call.url.includes("generativelanguage")).length, 2);
    });
    await t.test("a strong Gemini match is not vetoed by a conflicting local guess", async () => {
      localResult = result(0.95); geminiStatus = 200;
      remoteResult = { ...result(0.95), candidates: [{ ...result(0.95).candidates[0], title: "Different film" }] };
      assert.equal((await identifyFromFrames([frame])).candidates[0]?.title, "Different film");
      remoteResult = result(0.85);
    });
    await t.test("a weaker conflicting Gemini candidate is withheld", async () => {
      remoteResult = { ...result(0.85), candidates: [{ ...result(0.85).candidates[0], title: "Different film" }] };
      assert.equal((await identifyFromFrames([frame])).identified, false);
      remoteResult = result(0.85);
    });
    await t.test("local outage can use Gemini", async () => {
      geminiStatus = 200; localFails = true;
      remoteResult = result(0.95);
      assert.equal((await identifyFromFrames([frame])).candidates[0]?.confidence, 0.95);
      remoteResult = result(0.85);
      localFails = false;
    });
    await t.test("Gemini abstention overrides a confident local hallucination", async () => {
      localResult = result(0.95);
      remoteResult = { identified: false, candidates: [], reason_if_unidentified: "Not enough evidence" };
      assert.equal((await identifyFromFrames([frame])).identified, false);
      remoteResult = result(0.85);
    });
    await t.test("invalid confidence triggers fallback rather than trusting malformed data", async () => {
      localResult = result(2);
      remoteResult = result(0.95);
      assert.equal((await identifyFromFrames([frame])).candidates[0]?.confidence, 0.95);
      remoteResult = result(0.85);
    });
    await t.test("local-only mode never calls Gemini", async () => {
      calls.length = 0; process.env.IDENTIFICATION_PROVIDER = "ollama"; localResult = result(0.2);
      assert.equal((await identifyFromFrames([frame])).candidates[0]?.confidence, 0.2);
      assert.equal(calls.length, 1);
    });
    await t.test("even a highly confident local-only answer is diagnostic, not publishable", async () => {
      process.env.IDENTIFICATION_PROVIDER = "ollama"; localResult = result(1);
      const answer = await identifyFromFrames([frame]);
      assert.equal(answer.candidates[0]?.title, "Example");
      assert.equal(canPublishIdentification(answer), false);
    });
    await t.test("Gemini-only mode reports quota errors and incomplete responses", async () => {
      process.env.IDENTIFICATION_PROVIDER = "gemini"; geminiStatus = 429;
      await assert.rejects(identifyFromFrames([frame]), /quota reached/);
      geminiStatus = 200; finishReason = "MAX_TOKENS";
      await assert.rejects(identifyFromFrames([frame]), /incomplete/);
      finishReason = "STOP";
    });
    await t.test("hybrid without verifier withholds the local guess", async () => {
      process.env.IDENTIFICATION_PROVIDER = "hybrid"; delete process.env.GEMINI_API_KEY;
      assert.equal((await identifyFromFrames([frame])).identified, false);
      localFails = true;
      await assert.rejects(identifyFromFrames([frame]), /Start Ollama/);
    });
    await t.test("empty input is rejected", async () => {
      await assert.rejects(identifyFromFrames([]), /no frames/);
    });
    await t.test("contradictory provider output is an abstention, not a service error", async () => {
      process.env.IDENTIFICATION_PROVIDER = "gemini"; process.env.GEMINI_API_KEY = "test-key"; geminiStatus = 200;
      remoteResult = { identified: false, candidates: result(0.95).candidates, reason_if_unidentified: "Not sure" };
      const guessed = await identifyFromFrames([frame]);
      assert.equal(guessed.identified, false);
      assert.deepEqual(guessed.candidates, [], "guesses without a claim of identification are discarded");
      remoteResult = { identified: true, candidates: [], reason_if_unidentified: "" };
      const empty = await identifyFromFrames([frame]);
      assert.equal(empty.identified, false);
      assert.equal(canPublishIdentification(empty), false);
      remoteResult = result(0.85);
    });
    await t.test("Ollama and Gemini run at the same time", { timeout: 5_000 }, async () => {
      process.env.IDENTIFICATION_PROVIDER = "hybrid"; localFails = false; localResult = result(0.85); remoteResult = result(0.85);
      // A sequential implementation deadlocks here: Ollama answers only once Gemini has been asked.
      let release!: () => void;
      ollamaGate = new Promise(resolve => { release = resolve; });
      onGeminiRequest = () => release();
      try {
        const answer = await identifyFromFrames([frame]);
        assert.equal(answer.identified, true, "the local answer still supports a weaker Gemini candidate");
      } finally { ollamaGate = undefined; onGeminiRequest = undefined; }
    });
    await t.test("a decisive Gemini answer cancels the unneeded local request", { timeout: 5_000 }, async () => {
      remoteResult = result(0.95); ollamaHangs = true;
      try {
        assert.equal((await identifyFromFrames([frame])).candidates[0]?.confidence, 0.95);
        assert.equal(ollamaSignal?.aborted, true, "the local GPU is freed for the next request");
      } finally { ollamaHangs = false; remoteResult = result(0.85); }
    });
    const geminiModels = () => calls.filter(call => call.url.includes("generativelanguage")).map(call => call.url.includes(FALLBACK) ? "fallback" : "main");
    await t.test("a spent quota is answered by the fallback model, without retrying the spent one", async () => {
      process.env.IDENTIFICATION_PROVIDER = "hybrid"; process.env.GEMINI_FALLBACK_MODEL = FALLBACK;
      localFails = false; geminiStatus = 429; calls.length = 0;
      const answer = await identifyFromFrames([frame]);
      assert.equal(answer.model, FALLBACK, "evaluations can tell which model answered");
      assert.equal(canPublishIdentification(answer), true);
      assert.deepEqual(geminiModels(), ["main", "fallback"]);
    });
    await t.test("an overloaded main model gets its one retry, then the fallback's answer is used", async () => {
      geminiStatus = 503; calls.length = 0;
      assert.equal((await identifyFromFrames([frame])).model, FALLBACK);
      assert.deepEqual(geminiModels(), ["main", "fallback", "main"], "both are asked at once; the retry comes a second later");
    });
    await t.test("a fallback answer meets the same publication rules", async () => {
      geminiStatus = 429; localResult = result(0.85);
      fallbackResult = { ...result(0.85), candidates: [{ ...result(0.85).candidates[0], title: "Different film" }] };
      assert.equal((await identifyFromFrames([frame])).identified, false, "a weaker answer still needs local agreement");
      fallbackResult = result(0.95);
    });
    await t.test("when both models are unavailable, outage handling is unchanged", async () => {
      geminiStatus = 429; fallbackStatus = 429; localResult = result(0.95);
      const answer = await identifyFromFrames([frame]);
      assert.equal(answer.tentative, true);
      assert.equal(canPublishIdentification(answer), false);
      process.env.IDENTIFICATION_PROVIDER = "gemini";
      await assert.rejects(identifyFromFrames([frame]), /quota reached/);
      fallbackStatus = 200;
    });
    await t.test("a bad request is not covered by the fallback, and a disabled fallback is never asked", async () => {
      process.env.IDENTIFICATION_PROVIDER = "gemini"; geminiStatus = 400; calls.length = 0;
      await assert.rejects(identifyFromFrames([frame]), /Gemini HTTP 400/, "a bad request is a fault to fix, not an outage");
      assert.deepEqual(geminiModels(), ["main", "fallback"], "both were asked at once; the fallback's answer is not used");
      geminiStatus = 429; process.env.GEMINI_FALLBACK_MODEL = ""; calls.length = 0;
      await assert.rejects(identifyFromFrames([frame]), /quota reached/);
      assert.deepEqual(geminiModels(), ["main"]);
      geminiStatus = 200;
    });
    await t.test("a model the API no longer serves (HTTP 404) hands the search to the other model", async (sub) => {
      const warnings = sub.mock.method(console, "warn", () => {});
      process.env.IDENTIFICATION_PROVIDER = "gemini"; process.env.GEMINI_FALLBACK_MODEL = FALLBACK;
      geminiStatus = 404; calls.length = 0;
      try {
        assert.equal((await identifyFromFrames([frame])).model, FALLBACK, "a retired main model must not fail every search");
        assert.deepEqual(geminiModels(), ["main", "fallback"], "a missing model is not retried");
        assert.ok(warnings.mock.calls.some(call => call.arguments[0] === "Gemini model unavailable; using the fallback model." &&
          /HTTP 404: no such model/.test(JSON.stringify(call.arguments))), "the log names the missing model and the cause");
        fallbackStatus = 404;
        await assert.rejects(identifyFromFrames([frame]), (error: unknown) =>
          error instanceof IdentificationError && /temporarily unavailable/.test(error.message), "with both gone, users get the outage message");
      } finally { geminiStatus = 200; fallbackStatus = 200; process.env.GEMINI_FALLBACK_MODEL = ""; }
    });
    await t.test("gemini-only mode can hold answers to a higher bar than the 0.75 floor", async () => {
      process.env.IDENTIFICATION_PROVIDER = "gemini"; process.env.GEMINI_FALLBACK_MODEL = "";
      geminiStatus = 200; remoteResult = result(0.85);
      assert.equal((await identifyFromFrames([frame])).identified, true, "by default 0.75 is enough");
      process.env.GEMINI_ONLY_MIN_CONFIDENCE = "0.90";
      try {
        const withheld = await identifyFromFrames([frame]);
        assert.equal(withheld.identified, false);
        assert.equal(canPublishIdentification(withheld), false);
        remoteResult = result(0.9);
        assert.equal((await identifyFromFrames([frame])).identified, true, "an answer at the bar is kept");
        process.env.GEMINI_FALLBACK_MODEL = FALLBACK; geminiStatus = 429; fallbackResult = result(0.85);
        assert.equal((await identifyFromFrames([frame])).identified, false, "a fallback answer meets the same bar");
        process.env.IDENTIFICATION_PROVIDER = "hybrid"; geminiStatus = 200; localFails = false;
        localResult = result(0.85); remoteResult = result(0.85);
        assert.equal((await identifyFromFrames([frame])).identified, true, "hybrid mode keeps its own rule: local agreement");
        process.env.IDENTIFICATION_PROVIDER = "gemini"; process.env.GEMINI_ONLY_MIN_CONFIDENCE = "1.5"; calls.length = 0;
        await assert.rejects(identifyFromFrames([frame]), /GEMINI_ONLY_MIN_CONFIDENCE/);
        assert.equal(calls.length, 0, "a bad setting fails before any Gemini request");
      } finally {
        delete process.env.GEMINI_ONLY_MIN_CONFIDENCE;
        remoteResult = result(0.85); fallbackResult = result(0.95);
      }
    });
    const LIMIT = 100; // Each model's time limit in these tests; the bot's is 45 s.
    await t.test("a main model that never answers is replaced by the fallback", async () => {
      process.env.IDENTIFICATION_PROVIDER = "hybrid"; process.env.GEMINI_FALLBACK_MODEL = FALLBACK;
      geminiStatus = 200; fallbackStatus = 200; localFails = false; localResult = result(0.85);
      mainHangs = true; calls.length = 0;
      try {
        const answer = await identifyFromFrames([frame], undefined, LIMIT);
        assert.equal(answer.model, FALLBACK);
        assert.equal(canPublishIdentification(answer), true);
        assert.deepEqual(geminiModels(), ["main", "fallback"], "a request that ran out of time is not retried");
      } finally { mainHangs = false; }
    });
    await t.test("after a timeout, the fallback's answer meets the same bar", async () => {
      process.env.IDENTIFICATION_PROVIDER = "gemini"; process.env.GEMINI_ONLY_MIN_CONFIDENCE = "0.90";
      mainHangs = true; fallbackResult = result(0.85);
      try {
        assert.equal((await identifyFromFrames([frame], undefined, LIMIT)).identified, false, "gemini mode: 0.85 is below 0.90");
        process.env.IDENTIFICATION_PROVIDER = "hybrid";
        localResult = { ...result(0.85), candidates: [{ ...result(0.85).candidates[0], title: "Different film" }] };
        assert.equal((await identifyFromFrames([frame], undefined, LIMIT)).identified, false, "hybrid mode: 0.85 needs local agreement");
        localResult = result(0.85);
        assert.equal((await identifyFromFrames([frame], undefined, LIMIT)).identified, true, "and local agreement is enough");
      } finally {
        mainHangs = false; delete process.env.GEMINI_ONLY_MIN_CONFIDENCE;
        fallbackResult = result(0.95); localResult = result(0.85);
      }
    });
    await t.test("a timeout with no answer from the fallback is handled as an outage", async () => {
      process.env.IDENTIFICATION_PROVIDER = "hybrid"; localResult = result(0.95);
      mainHangs = true; fallbackStatus = 429;
      try {
        const kept = await identifyFromFrames([frame], undefined, LIMIT);
        assert.equal(kept.tentative, true, "hybrid mode keeps its local result for diagnostics");
        assert.equal(canPublishIdentification(kept), false);
        fallbackStatus = 200; fallbackHangs = true; calls.length = 0;
        assert.equal((await identifyFromFrames([frame], undefined, LIMIT)).tentative, true, "also when both models hang");
        assert.deepEqual(geminiModels(), ["main", "fallback"]);
        process.env.IDENTIFICATION_PROVIDER = "gemini";
        await assert.rejects(identifyFromFrames([frame], undefined, LIMIT), (error: unknown) =>
          error instanceof IdentificationError && /temporarily unavailable/.test(error.message), "gemini mode tells users to try again");
        mainHangs = false; geminiStatus = 429;
        await assert.rejects(identifyFromFrames([frame], undefined, LIMIT), /quota reached/, "gemini mode still reports a spent quota");
      } finally {
        mainHangs = false; fallbackHangs = false; fallbackStatus = 200; geminiStatus = 200; localResult = result(0.85);
      }
    });
    await t.test("a broken connection is an outage too: the fallback answers, or users are asked to try again", async (sub) => {
      const warnings = sub.mock.method(console, "warn", () => {});
      process.env.IDENTIFICATION_PROVIDER = "gemini"; process.env.GEMINI_FALLBACK_MODEL = FALLBACK;
      geminiStatus = 200; fallbackStatus = 200; fallbackResult = result(0.95);
      mainDrops = true; calls.length = 0;
      try {
        assert.equal((await identifyFromFrames([frame], undefined, LIMIT)).model, FALLBACK);
        assert.deepEqual(geminiModels(), ["main", "fallback"], "a broken connection is not retried on the same model");
        fallbackDrops = true;
        await assert.rejects(identifyFromFrames([frame], undefined, LIMIT), (error: unknown) =>
          error instanceof IdentificationError && /temporarily unavailable/.test(error.message));
        assert.ok(warnings.mock.calls.some(call => /fetch failed: other side closed \(UND_ERR_SOCKET\)/.test(JSON.stringify(call.arguments))),
          "the log names the broken connection");
      } finally { mainDrops = false; fallbackDrops = false; }
    });
    const otherFilm = { ...result(0.95), candidates: [{ ...result(0.95).candidates[0], title: "Other film" }] };
    await t.test("both models are asked at once, and the main model's answer wins when it comes in time", async () => {
      process.env.IDENTIFICATION_PROVIDER = "gemini"; process.env.GEMINI_FALLBACK_MODEL = FALLBACK;
      geminiStatus = 200; fallbackStatus = 200; remoteResult = result(0.95); fallbackResult = otherFilm;
      mainDelayMs = 50; calls.length = 0; // The fallback answers first.
      try {
        const answer = await identifyFromFrames([frame], undefined, 600);
        assert.notEqual(answer.model, FALLBACK);
        assert.equal(answer.candidates[0]?.title, "Example");
        assert.deepEqual(geminiModels(), ["main", "fallback"]);
      } finally { mainDelayMs = 0; remoteResult = result(0.85); fallbackResult = result(0.95); }
    });
    await t.test("a main model still silent at two thirds of its limit gives way to the fallback before its own limit", async (sub) => {
      sub.mock.method(console, "warn", () => {});
      process.env.IDENTIFICATION_PROVIDER = "gemini"; process.env.GEMINI_FALLBACK_MODEL = FALLBACK;
      geminiStatus = 200; fallbackStatus = 200; fallbackResult = result(0.95);
      mainHangs = true;
      const started = performance.now();
      try {
        assert.equal((await identifyFromFrames([frame], undefined, 1_000)).model, FALLBACK);
        const waited = performance.now() - started;
        assert.ok(waited >= 600 && waited < 950, `waited ${Math.round(waited)} ms: about 667, not the full 1,000`);
      } finally { mainHangs = false; }
    });
    await t.test("an abstention from the main model is final, even when the fallback names a film", async () => {
      process.env.IDENTIFICATION_PROVIDER = "gemini"; process.env.GEMINI_FALLBACK_MODEL = FALLBACK;
      geminiStatus = 200; fallbackStatus = 200; fallbackResult = result(0.95);
      remoteResult = { identified: false, candidates: [], reason_if_unidentified: "No recognisable scene" };
      try {
        const answer = await identifyFromFrames([frame], undefined, 600);
        assert.equal(answer.identified, false);
        assert.notEqual(answer.model, FALLBACK);
      } finally { remoteResult = result(0.85); }
    });
    await t.test("a second opinion asks the model that did not answer, and never fails the search", async (sub) => {
      const warnings = sub.mock.method(console, "warn", () => {});
      process.env.IDENTIFICATION_PROVIDER = "gemini"; process.env.GEMINI_FALLBACK_MODEL = FALLBACK;
      geminiStatus = 200; fallbackStatus = 200; remoteResult = result(0.95); fallbackResult = otherFilm;
      try {
        calls.length = 0;
        assert.equal((await secondOpinion([frame], undefined, undefined, 600))?.candidates[0]?.title, "Other film", "the main model answered: ask the fallback");
        assert.deepEqual(geminiModels(), ["fallback"]);
        calls.length = 0;
        assert.equal((await secondOpinion([frame], undefined, FALLBACK, 600))?.candidates[0]?.title, "Example", "the fallback answered: ask the main model");
        assert.deepEqual(geminiModels(), ["main"]);
        fallbackStatus = 503;
        assert.equal(await secondOpinion([frame], undefined, undefined, 600), undefined, "an outage gives no opinion, and no error");
        assert.ok(warnings.mock.calls.some(call => call.arguments[0] === "No second opinion from Gemini."));
        process.env.GEMINI_FALLBACK_MODEL = ""; calls.length = 0;
        assert.equal(await secondOpinion([frame], undefined, undefined, 600), undefined, "no other model is set");
        assert.equal(calls.length, 0);
      } finally {
        fallbackStatus = 200; remoteResult = result(0.85); fallbackResult = result(0.95); process.env.GEMINI_FALLBACK_MODEL = FALLBACK;
      }
    });
    await t.test("the answer used brings the other model's along, to confirm it", async (sub) => {
      sub.mock.method(console, "warn", () => {});
      process.env.IDENTIFICATION_PROVIDER = "gemini"; process.env.GEMINI_FALLBACK_MODEL = FALLBACK;
      geminiStatus = 200; fallbackStatus = 200; remoteResult = result(0.95); fallbackResult = otherFilm;
      try {
        const answer = await identifyFromFrames([frame], undefined, 600);
        assert.equal(answer.candidates[0]?.title, "Example");
        const other = await answer.otherOpinion;
        assert.equal(other?.model, FALLBACK);
        assert.equal(other?.candidates[0]?.title, "Other film", "the fallback's answer is kept, not cancelled");
        geminiStatus = 429; // The main model is out of quota: the fallback answers, and the main model has nothing to add.
        const fromFallback = await identifyFromFrames([frame], undefined, 600);
        assert.equal(fromFallback.model, FALLBACK);
        assert.equal(await fromFallback.otherOpinion, undefined);
        geminiStatus = 200; process.env.GEMINI_FALLBACK_MODEL = "";
        assert.equal((await identifyFromFrames([frame], undefined, 600)).otherOpinion, undefined, "no other model is set");
      } finally { geminiStatus = 200; remoteResult = result(0.85); fallbackResult = result(0.95); process.env.GEMINI_FALLBACK_MODEL = FALLBACK; }
    });
    await t.test("asking again asks the same model, and never fails the search", async (sub) => {
      const warnings = sub.mock.method(console, "warn", () => {});
      process.env.IDENTIFICATION_PROVIDER = "gemini"; process.env.GEMINI_FALLBACK_MODEL = FALLBACK;
      fallbackStatus = 200; fallbackResult = otherFilm; calls.length = 0;
      try {
        assert.equal((await askAgain([frame], undefined, FALLBACK, 600))?.candidates[0]?.title, "Other film");
        assert.deepEqual(geminiModels(), ["fallback"]);
        fallbackStatus = 503; calls.length = 0;
        assert.equal(await askAgain([frame], undefined, FALLBACK, 600), undefined, "an outage gives no answer, and no error");
        assert.ok(warnings.mock.calls.some(call => call.arguments[0] === "No second opinion from Gemini."));
        calls.length = 0;
        assert.equal(await askAgain([frame], undefined, undefined, 600), undefined, "no model to ask");
        assert.equal(calls.length, 0);
      } finally { fallbackStatus = 200; fallbackResult = result(0.95); }
    });
    await t.test("in hybrid mode, the local model's agreement confirms a weaker Gemini answer", async () => {
      process.env.IDENTIFICATION_PROVIDER = "hybrid"; process.env.GEMINI_FALLBACK_MODEL = "";
      geminiStatus = 200; localFails = false; localResult = result(0.85); remoteResult = result(0.85);
      try {
        const answer = await identifyFromFrames([frame]);
        assert.equal(answer.identified, true);
        assert.ok(answer.confirmedBy, "the local model is named as the second answer");
        remoteResult = result(0.95);
        assert.equal((await identifyFromFrames([frame])).confirmedBy, undefined, "a sure Gemini answer is confirmed by Gemini instead");
      } finally { remoteResult = result(0.85); process.env.GEMINI_FALLBACK_MODEL = FALLBACK; }
    });
    await t.test("the pause and retry after a server error stay within the model's limit", async () => {
      process.env.IDENTIFICATION_PROVIDER = "gemini"; process.env.GEMINI_FALLBACK_MODEL = FALLBACK;
      geminiStatus = 200; transientFailures = 1; calls.length = 0;
      const started = performance.now();
      try {
        // HTTP 503 at once. The 1 s pause would end after the 300 ms limit, so the retry is never sent.
        assert.equal((await identifyFromFrames([frame], undefined, 300)).model, FALLBACK);
        assert.ok(performance.now() - started < 900, "the pause stops at the limit");
        assert.deepEqual(geminiModels(), ["main", "fallback"]);
      } finally { transientFailures = 0; }
    });
    await t.test("Gemini requests carry no temperature, topP or topK; Ollama keeps temperature 0", async () => {
      process.env.IDENTIFICATION_PROVIDER = "hybrid"; process.env.GEMINI_FALLBACK_MODEL = FALLBACK;
      geminiStatus = 429; localFails = false; calls.length = 0; // The main model and the fallback are both asked.
      try {
        await identifyFromFrames([frame]);
        const gemini = calls.filter(call => call.url.includes("generativelanguage"));
        assert.equal(gemini.length, 2);
        for (const { body } of gemini) {
          for (const setting of ["temperature", "topP", "topK"]) assert.equal(setting in body.generationConfig, false, setting);
        }
        assert.equal(calls.find(call => call.url.includes("/api/chat"))?.body.options.temperature, 0);
      } finally { geminiStatus = 200; }
    });
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of Object.keys(process.env)) if (!(key in originalEnv)) delete process.env[key];
    Object.assign(process.env, originalEnv);
  }
});

test("startup warns when the fallback names the main model", () => {
  const saved = { GEMINI_MODEL: process.env.GEMINI_MODEL, GEMINI_FALLBACK_MODEL: process.env.GEMINI_FALLBACK_MODEL };
  try {
    delete process.env.GEMINI_MODEL; delete process.env.GEMINI_FALLBACK_MODEL;
    assert.equal(sameFallbackWarning(), undefined, "the defaults name two different models");
    process.env.GEMINI_MODEL = "model-a"; process.env.GEMINI_FALLBACK_MODEL = " model-a ";
    assert.match(sameFallbackWarning() ?? "", /GEMINI_FALLBACK_MODEL is the same as GEMINI_MODEL \(model-a\)/);
    process.env.GEMINI_FALLBACK_MODEL = "model-b";
    assert.equal(sameFallbackWarning(), undefined);
    process.env.GEMINI_FALLBACK_MODEL = "";
    assert.equal(sameFallbackWarning(), undefined, "an empty fallback turns the backup off on purpose");
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
