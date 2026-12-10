import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { messages, LANGUAGES } from "../i18n.js";
import { isYouTubeLink, youtubeCookieArgs, youtubeCookiesExpired, youtubeCookieStatus, youtubeSignInRequired } from "./youtube-cookies.js";

const COOKIES = [
  "# Netscape HTTP Cookie File",
  ".youtube.com\tTRUE\t/\tTRUE\t1800000000\tVISITOR_INFO1_LIVE\tabc",
  "#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t1800000000\t__Secure-1PSID\tdef",
  ".google.com\tTRUE\t/\tTRUE\t1800000000\tNID\tghi",
  "",
].join("\n");

test("only YouTube links count as YouTube", () => {
  for (const url of ["https://youtube.com/watch?v=jNQXAC9IVRw", "https://m.youtube.com/shorts/abc123", "https://youtu.be/jNQXAC9IVRw", "https://www.youtube.com/shorts/x"]) {
    assert.equal(isYouTubeLink(url), true, url);
  }
  for (const url of ["https://instagram.com/reel/DgIYPqxB020/", "https://notyoutube.com/watch?v=x", "not a url"]) {
    assert.equal(isYouTubeLink(url), false, url);
  }
});

test("YouTube downloads get their own copy of the cookies; other links get none", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "movie-shazam-cookies-"));
  try {
    const file = path.join(dir, "youtube-cookies.txt");
    await writeFile(file, COOKIES);
    const job = await mkdtemp(path.join(dir, "job-"));

    const args = await youtubeCookieArgs("https://youtube.com/shorts/abc123", job, file);
    assert.deepEqual(args, ["--cookies", path.join(job, "youtube-cookies.txt")]);
    assert.notEqual(args[1], file, "yt-dlp writes to a copy, never to the configured file");
    assert.equal(await readFile(args[1]!, "utf8"), COOKIES);

    assert.deepEqual(await youtubeCookieArgs("https://instagram.com/reel/DgIYPqxB020/", job, file), [], "Instagram never gets YouTube cookies");
    assert.deepEqual(await youtubeCookieArgs("https://youtu.be/x", job, ""), [], "no file configured");

    const warn = t.mock.method(console, "warn", () => {});
    assert.deepEqual(await youtubeCookieArgs("https://youtu.be/x", job, path.join(dir, "missing.txt")), [], "a missing file is skipped");
    assert.equal(warn.mock.callCount(), 1);
    assert.doesNotMatch(JSON.stringify(warn.mock.calls[0]!.arguments), /abc|def|ghi/, "cookie values are never logged");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("YouTube's sign-in demand and expired cookies are recognised in yt-dlp's output", () => {
  const curly = "ERROR: [youtube] jNQXAC9IVRw: Sign in to confirm you’re not a bot. This helps protect our community.";
  assert.equal(youtubeSignInRequired(curly), true);
  assert.equal(youtubeSignInRequired(curly.replace("’", "'")), true);
  assert.equal(youtubeSignInRequired("ERROR: [Instagram] abc: Requested content is not available"), false);
  assert.equal(youtubeSignInRequired(""), false);

  const expired = "WARNING: [youtube] The provided YouTube account cookies are no longer valid. They have likely been rotated in the browser as a security measure.";
  assert.equal(youtubeCookiesExpired(`${expired}\n${curly}`), true);
  assert.equal(youtubeCookiesExpired(curly), false);
});

test("the startup line counts YouTube cookies without showing them", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "movie-shazam-cookies-"));
  try {
    const file = path.join(dir, "youtube-cookies.txt");
    await writeFile(file, COOKIES.replace(/\n/g, "\r\n"));
    const status = await youtubeCookieStatus(file);
    assert.match(status, /^2 youtube\.com cookies in /);
    assert.doesNotMatch(status, /abc|def|ghi/);
    assert.match(await youtubeCookieStatus(path.join(dir, "missing.txt")), /^unreadable at .*\(ENOENT\)$/);
    assert.match(await youtubeCookieStatus(""), /^not set/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("users are told in their language that YouTube refused, and what to send instead", () => {
  for (const language of LANGUAGES) {
    const text = messages[language].youtubeBlocked;
    assert.match(text, /YouTube/, language);
    assert.match(text, /20 [MМ][BБ]/, `${language} mentions the upload limit`);
  }
});
