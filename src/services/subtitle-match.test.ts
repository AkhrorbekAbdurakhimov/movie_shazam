import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { findSubtitleMatch } from "./subtitle-match.js";

test("local subtitle retrieval requires distinctive evidence and rejects ambiguity or path escapes", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "subtitle-test-"));
  const manifest = path.join(dir, "index.json");
  const quote = "Nobody was supposed to open that mysterious package before the clock struck twelve";
  const evidence = { ocrLines: [quote], speechSegments: [], warnings: [] };
  const entry = { id: 123, type: "movie", title: "Fixture Film", year: 2022, file: "film.srt" };
  try {
    await writeFile(path.join(dir, "film.srt"), "1\n00:00:01,000 --> 00:00:05,000\n<i>Nobody was supposed to open that mysterious package\nbefore the clock struck twelve</i>\n\n2\n00:00:06,000 --> 00:00:07,000\nThank you.\n");
    await writeFile(manifest, JSON.stringify([entry]));
    await t.test("finds a unique long quote across SRT line breaks", async () => {
      const result = await findSubtitleMatch(evidence, manifest);
      assert.deepEqual(result?.reference, { id: 123, type: "movie" });
      assert.equal(result?.title, "Fixture Film");
      assert.equal(result?.year, 2022);
      assert.deepEqual(result?.matchedQuotes, [quote]);
    });
    await t.test("short generic lines and invented titles do not become evidence", async () => {
      assert.equal(await findSubtitleMatch({ ...evidence, ocrLines: ["Thank you", "Fixture Film"] }, manifest), null);
    });
    await t.test("a duplicated OCR line does not supply two independent quotes", async () => {
      const line = "Nobody was supposed to open that mysterious package";
      assert.equal(await findSubtitleMatch({ ...evidence, ocrLines: [line, line] }, manifest), null);
    });
    await t.test("a longer corroborating speech segment is not lost to an overlapping short OCR line", async () => {
      const result = await findSubtitleMatch({ ...evidence, ocrLines: ["Nobody was supposed to open that mysterious package"],
        speechSegments: [{ text: quote, startMs: 0, endMs: 4000 }] }, manifest);
      assert.equal(result?.reference.id, 123);
    });
    await t.test("partially overlapping fragments do not count as separate dialogue evidence", async () => {
      assert.equal(await findSubtitleMatch({ ...evidence, ocrLines: [
        "Nobody was supposed to open that", "supposed to open that mysterious package",
      ] }, manifest), null);
    });
    await t.test("generic long dialogue does not identify a movie in a one-title catalog", async () => {
      const generic = "I do not know what you are talking about right now";
      await writeFile(path.join(dir, "generic.srt"), `1\n00:00:01,000 --> 00:00:05,000\n${generic}\n`);
      await writeFile(manifest, JSON.stringify([{ ...entry, file: "generic.srt" }]));
      try { assert.equal(await findSubtitleMatch({ ...evidence, ocrLines: [generic] }, manifest), null); }
      finally { await writeFile(manifest, JSON.stringify([entry])); }
    });
    await t.test("two disjoint distinctive quotes still retrieve a title", async () => {
      const first = "A mysterious package arrived before sunrise";
      const second = "Nobody expected the grandfather clock to explode";
      await writeFile(path.join(dir, "distinctive.srt"), `1\n00:00:01,000 --> 00:00:05,000\n${first}\n\n2\n00:00:06,000 --> 00:00:09,000\n${second}\n`);
      await writeFile(manifest, JSON.stringify([{ ...entry, file: "distinctive.srt" }]));
      try { assert.equal((await findSubtitleMatch({ ...evidence, ocrLines: [first, second] }, manifest))?.reference.id, 123); }
      finally { await writeFile(manifest, JSON.stringify([entry])); }
    });
    await t.test("the same quote in two movies stays unresolved", async () => {
      await writeFile(manifest, JSON.stringify([entry, { ...entry, id: 456, title: "Another Film" }]));
      assert.equal(await findSubtitleMatch(evidence, manifest), null);
    });
    await t.test("file paths cannot escape the subtitle catalog directory", async () => {
      await writeFile(manifest, JSON.stringify([{ ...entry, file: "../outside.srt" }]));
      await assert.rejects(findSubtitleMatch(evidence, manifest), /catalog directory/);
    });
    await t.test("missing catalogs return no match", async () => {
      assert.equal(await findSubtitleMatch(evidence, path.join(dir, "missing.json")), null);
    });
    await t.test("a symlink or junction cannot escape the subtitle catalog", async () => {
      const outside = await mkdtemp(path.join(tmpdir(), "outside-subtitles-"));
      try {
        await writeFile(path.join(outside, "film.srt"), quote);
        await symlink(outside, path.join(dir, "escape"), "junction");
        await writeFile(manifest, JSON.stringify([{ ...entry, file: "escape/film.srt" }]));
        await assert.rejects(findSubtitleMatch(evidence, manifest), /catalog directory/);
      } finally { await rm(outside, { recursive: true, force: true }); }
    });
  } finally { await rm(dir, { recursive: true, force: true }); }
});
