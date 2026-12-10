import assert from "node:assert/strict";
import test from "node:test";
import { downloadTelegram, extractCaption, framesFromVideo, imageDocumentType, keyUrl, linkKey, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, MediaError, videoLink } from "./media.js";

test("a link key turns back into a link with the same key, for data/confirmed-matches.json", () => {
  for (const link of ["https://www.instagram.com/reel/DgMatrix001/?igsh=tracking", "https://instagram.com/kino_uz/p/DgMatrix001/",
    "https://youtube.com/shorts/abc-123?si=tracking", "https://youtu.be/abc-123", "https://www.youtube.com/watch?v=abc-123&t=3"]) {
    const key = linkKey(link)!;
    assert.equal(linkKey(keyUrl(key)), key, link);
  }
  assert.equal(keyUrl("instagram:DgMatrix001"), "https://www.instagram.com/p/DgMatrix001/");
  assert.equal(keyUrl("https://youtu.be/abc-123"), "https://youtu.be/abc-123");
});

test("screenshots sent as files are accepted in formats both providers read", () => {
  assert.equal(imageDocumentType("image/png"), "image/png");
  assert.equal(imageDocumentType("image/JPEG"), "image/jpeg");
  assert.equal(imageDocumentType("image/webp"), "image/webp");
  for (const other of ["image/heic", "image/svg+xml", "video/mp4", "application/pdf", undefined]) {
    assert.equal(imageDocumentType(other), undefined, String(other));
  }
});

test("image downloads use the smaller image limit", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(new Uint8Array(MAX_IMAGE_BYTES + 1));
  try { await assert.rejects(downloadTelegram("https://example.com", MAX_IMAGE_BYTES), /smaller than 10 MB/); }
  finally { globalThis.fetch = original; }
});

test("platform captions are bounded and non-text metadata is ignored", () => {
  assert.equal(extractCaption({ title: "Video", description: "Cupertino (2026)" }), "Video\nCupertino (2026)");
  assert.equal(extractCaption({ description: "x".repeat(10_000) })?.length, 3000);
  assert.equal(extractCaption({ title: {}, description: 42 }), undefined);
});

test("accepts supported video URLs and removes tracking / playlist parameters", () => {
  assert.equal(videoLink("Find this https://www.instagram.com/reel/ABC_123/?igsh=tracking"), "https://instagram.com/reel/ABC_123/");
  assert.equal(videoLink("https://youtube.com/watch?v=abc-123&list=playlist"), "https://youtube.com/watch?v=abc-123");
  assert.equal(videoLink("https://youtu.be/abc-123?t=3"), "https://youtu.be/abc-123");
  assert.equal(videoLink("https://www.youtube.com/shorts/abc-123"), "https://youtube.com/shorts/abc-123");
});

test("normalises Instagram links containing an account name before the reel", () => {
  assert.equal(videoLink("https://www.instagram.com/kino_liwe/reel/DfFIg8HO2M7/"), "https://instagram.com/reel/DfFIg8HO2M7/");
  assert.equal(videoLink("Watch https://instagram.com/kino.liwe_1/reel/DfFIg8HO2M7/?igsh=tracking"), "https://instagram.com/reel/DfFIg8HO2M7/");
  assert.equal(videoLink("https://instagram.com/kino_liwe/p/DfFIg8HO2M7/"), "https://instagram.com/p/DfFIg8HO2M7/");
  assert.equal(videoLink("https://instagram.com/kino_liwe/extra/reel/DfFIg8HO2M7/"), null);
});

test("one key per video: Instagram posts by id, other links by their cleaned URL", () => {
  for (const link of ["https://www.instagram.com/reel/DfFIg8HO2M7/?igsh=tracking", "https://instagram.com/p/DfFIg8HO2M7", "https://instagram.com/kino_liwe/reels/DfFIg8HO2M7/"]) {
    assert.equal(linkKey(link), "instagram:DfFIg8HO2M7", link);
  }
  assert.equal(linkKey("https://www.youtube.com/watch?v=abc-123&list=playlist"), "https://youtube.com/watch?v=abc-123");
  assert.equal(linkKey("https://example.com/reel/DfFIg8HO2M7/"), null);
});

test("rejects arbitrary hosts, credentials, ports, insecure links, and non-video pages", () => {
  for (const url of ["https://localhost/reel/abc", "https://instagram.com.evil.com/reel/abc",
    "https://user:pass@instagram.com/reel/abc", "https://instagram.com:8080/reel/abc",
    "http://instagram.com/reel/abc", "https://youtube.com/playlist?list=abc", "https://instagram.com/someuser/"]) {
    assert.equal(videoLink(url), null, url);
  }
});

test("rejects invalid video sources before invoking external tools", async () => {
  await assert.rejects(framesFromVideo({ url: "https://example.com/video" }), MediaError);
  await assert.rejects(framesFromVideo({ bytes: Buffer.alloc(MAX_VIDEO_BYTES + 1) }), /smaller than 20 MB/);
});

test("Telegram download enforces byte limit even without Content-Length", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(MAX_VIDEO_BYTES + 1)); controller.close(); },
  }));
  try { await assert.rejects(downloadTelegram("https://example.com"), /smaller than 20 MB/); }
  finally { globalThis.fetch = original; }
});

test("Telegram download preserves file bytes", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(new Uint8Array([1, 2, 3]));
  try { assert.deepEqual(await downloadTelegram("https://example.com"), Buffer.from([1, 2, 3])); }
  finally { globalThis.fetch = original; }
});
