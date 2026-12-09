import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ffmpegLocationArgs, resolveMediaTool } from "./media-tools.js";

test("explicit executable paths override auto-discovery", () => {
  const original = process.env.YTDLP_PATH;
  process.env.YTDLP_PATH = path.join(tmpdir(), "custom tools", "yt-dlp.exe");
  try { assert.equal(resolveMediaTool("yt-dlp"), process.env.YTDLP_PATH); }
  finally {
    if (original === undefined) delete process.env.YTDLP_PATH;
    else process.env.YTDLP_PATH = original;
  }
});

test("yt-dlp is told where ffmpeg is only by a path; a bare command is left to its PATH search", () => {
  // Given "--ffmpeg-location ffmpeg", yt-dlp looked for a file named ffmpeg and aborted every link.
  for (const platform of ["linux", "darwin", "win32"] as const) assert.deepEqual(ffmpegLocationArgs("ffmpeg", platform), [], platform);
  assert.deepEqual(ffmpegLocationArgs("ffmpeg.exe", "win32"), []);
  for (const [executable, platform] of [
    ["/usr/bin/ffmpeg", "linux"], ["/opt/homebrew/bin/ffmpeg", "darwin"], ["tools/bin/ffmpeg", "linux"],
    ["C:\\Users\\me\\AppData\\Local\\MovieShazam\\bin\\ffmpeg.exe", "win32"], ["tools\\bin\\ffmpeg.exe", "win32"],
  ] as const) {
    assert.deepEqual(ffmpegLocationArgs(executable, platform), ["--ffmpeg-location", executable], executable);
  }
});

test("Windows discovery works without inherited PATH entries", { skip: process.platform !== "win32" }, async () => {
  const originalAppData = process.env.LOCALAPPDATA;
  const originalOverride = process.env.YTDLP_PATH;
  const dir = await mkdtemp(path.join(tmpdir(), "movie-shazam-tools-test-"));
  try {
    process.env.LOCALAPPDATA = dir;
    delete process.env.YTDLP_PATH;
    assert.equal(resolveMediaTool("yt-dlp"), "yt-dlp");
    const bin = path.join(dir, "MovieShazam", "bin");
    await mkdir(bin, { recursive: true });
    const executable = path.join(bin, "yt-dlp.exe");
    await writeFile(executable, "placeholder");
    assert.equal(resolveMediaTool("yt-dlp"), executable);
  } finally {
    if (originalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = originalAppData;
    if (originalOverride === undefined) delete process.env.YTDLP_PATH;
    else process.env.YTDLP_PATH = originalOverride;
    await rm(dir, { recursive: true, force: true });
  }
});
