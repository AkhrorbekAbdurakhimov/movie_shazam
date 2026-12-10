import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { localized, LocalizedError } from "../i18n.js";
import type { FrameImage } from "./identify.js";
import { ffmpegLocationArgs, resolveMediaTool, type MediaTool } from "./media-tools.js";
import { cropFilter, detectSceneBox, parsePgm, type SceneBox } from "./scene-crop.js";
import { youtubeCookieArgs, youtubeCookiesExpired, youtubeSignInRequired } from "./youtube-cookies.js";

const exec = promisify(execFile);
export const MAX_VIDEO_SECONDS = 120;
export const MAX_VIDEO_BYTES = 20 * 1024 * 1024;
/** A problem with the user's media, told to them in their language. */
export class MediaError extends LocalizedError {}
export interface VideoExcerpt { sourceDurationSeconds?: number; startSeconds: number; endSeconds: number; trimmed: boolean }

/**
 * Prefer a 720p-class stream ("res" is the smaller side, so portrait and landscape both
 * qualify) in widely decodable H.264/AAC. Never fall back to the worst stream: sites that
 * offer only separate video/audio streams previously resolved to 144p.
 */
export const DOWNLOAD_FORMAT_ARGS = ["-S", "res:720,+vcodec:avc,+acodec:m4a", "-f", "bv*+ba/b"] as const;
/**
 * Only five stills are sampled, so trade frame rate for resolution: at 10 fps the old
 * size budget keeps a 720x1280 reel at full size instead of shrinking it to 406x720.
 */
export const EXCERPT_VIDEO_FILTER = "fps=10,scale=1280:1280:force_original_aspect_ratio=decrease:force_divisible_by=2";
const FRAME_SCALE = "scale=960:960:force_original_aspect_ratio=decrease";
/** Film crops are cut at source resolution and only ever scaled down. */
const SCENE_SCALE = "scale=w='min(iw,960)':h='min(ih,960)':force_original_aspect_ratio=decrease";

/** Decode the frame at `position` once and write it to each output through its own filter. */
async function extractStill(file: string, position: number, endSeconds: number, outputs: Array<[filter: string, output: string]>): Promise<void> {
  const limit = String(Math.max(0.001, endSeconds - position));
  await run("ffmpeg", ["-nostdin", "-v", "error", "-ss", String(position), "-protocol_whitelist", "file,pipe", "-i", file,
    ...outputs.flatMap(([filter, output]) => ["-t", limit, "-frames:v", "1", "-vf", filter, ...(output.endsWith(".jpg") ? ["-q:v", "3"] : []), output])]);
}

async function jpegFrame(file: string): Promise<FrameImage> {
  return { base64: (await readFile(file)).toString("base64"), mediaType: "image/jpeg" };
}

async function readMetadataValue(file: string, maxBytes: number): Promise<unknown> {
  try { return (await stat(file)).size <= maxBytes ? JSON.parse(await readFile(file, "utf8")) : undefined; }
  catch { return undefined; }
}

/** Accept specific public video URLs, never arbitrary download targets. */
export function videoLink(text: string): string | null {
  for (const match of text.matchAll(/https?:\/\/[^\s<>]+/gi)) {
    try {
      const url = new URL(match[0].replace(/[).,!?]+$/, ""));
      if (url.protocol !== "https:" || url.username || url.password || url.port) continue;
      const host = url.hostname.toLowerCase().replace(/^www\./, "");
      if (host === "instagram.com") {
        const clip = url.pathname.match(/^\/(?:[A-Za-z0-9._]+\/)?(reel|reels|p)\/([\w-]+)\/?$/);
        if (clip) return `https://instagram.com/${clip[1]}/${clip[2]}${url.pathname.endsWith("/") ? "/" : ""}`;
        continue;
      }
      if (((host === "youtube.com" || host === "m.youtube.com") &&
            (/^\/shorts\/[\w-]+\/?$/.test(url.pathname) ||
              (url.pathname === "/watch" && /^[\w-]+$/.test(url.searchParams.get("v") ?? "")))) ||
          (host === "youtu.be" && /^\/[\w-]+\/?$/.test(url.pathname))) {
        // Strip tracking and playlist parameters before invoking the downloader.
        return `https://${host}${url.pathname}${url.pathname === "/watch" ? `?v=${url.searchParams.get("v")}` : ""}`;
      }
    } catch { /* Ignore malformed URLs. */ }
  }
  return null;
}

/**
 * One key per video. Instagram serves the same post under /p/, /reel/ and account paths, so
 * its key is the post id; other links use their canonical URL.
 */
export function linkKey(text: string): string | null {
  const canonical = videoLink(text);
  if (!canonical) return null;
  const parsed = new URL(canonical);
  return parsed.hostname.endsWith("instagram.com") ? `instagram:${parsed.pathname.split("/")[2]}` : canonical;
}

/** A link with this key, in the form data/confirmed-matches.json takes: linkKey(keyUrl(key)) is key. */
export function keyUrl(key: string): string {
  return key.startsWith("instagram:") ? `https://www.instagram.com/p/${key.slice("instagram:".length)}/` : key;
}

async function run(tool: MediaTool, args: string[], timeout = 60_000): Promise<string> {
  const executable = resolveMediaTool(tool);
  try {
    return (await exec(executable, args, { timeout, maxBuffer: 1024 * 1024, windowsHide: true })).stdout;
  } catch (error) {
    const failure = error as NodeJS.ErrnoException & { stderr?: unknown };
    // Log only tool location and code; command arguments and tool output may contain private URLs.
    console.error("media tool failed", { tool, executable, code: failure.code });
    if (failure.code === "ENOENT") {
      throw new MediaError(localized(t => t.mediaUnavailable));
    }
    const stderr = typeof failure.stderr === "string" ? failure.stderr : "";
    if (tool === "yt-dlp" && youtubeSignInRequired(stderr)) {
      console.warn(youtubeCookiesExpired(stderr)
        ? "YouTube refused the server: its cookies have expired. Export new ones (README, \"YouTube links on a server\")."
        : "YouTube refused the server and asks it to sign in. Add or renew YouTube cookies (README, \"YouTube links on a server\").");
      throw new MediaError(localized(t => t.youtubeBlocked));
    }
    throw new MediaError(localized(t => t.clipFailed));
  }
}

/** Bounds image requests: base64 grows a file by a third, and Gemini caps inline request data. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const IMAGE_DOCUMENT_TYPES: Partial<Record<string, FrameImage["mediaType"]>> = { "image/jpeg": "image/jpeg", "image/png": "image/png", "image/webp": "image/webp" };

/** Screenshots sent "as a file" keep full quality; accept the formats both providers read. */
export function imageDocumentType(mimeType: string | undefined): FrameImage["mediaType"] | undefined {
  return mimeType ? IMAGE_DOCUMENT_TYPES[mimeType.toLowerCase()] : undefined;
}

export async function downloadTelegram(url: string, maxBytes = MAX_VIDEO_BYTES): Promise<Buffer> {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok || !response.body) throw new MediaError(localized(t => t.telegramDownloadFailed));
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBytes) throw new MediaError(localized(t => t.fileTooLarge(Math.round(maxBytes / 1024 / 1024))));
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(chunks);
}

export interface PreparedVideo {
  /** Full frames, including overlay text, for OCR. */
  frames: FrameImage[];
  /** Frames cropped to the film for vision models; the full frames when no letterbox was found. */
  sceneFrames: FrameImage[];
  sceneBox?: SceneBox;
  caption?: string;
  audio?: Buffer;
  excerpt: VideoExcerpt;
}

/** Temporary media is removed on success and on every failure path. */
export async function prepareVideo(source: { url: string } | { bytes: Buffer }, options: { includeAudio?: boolean } = {}): Promise<PreparedVideo> {
  const dir = await mkdtemp(path.join(tmpdir(), "movie-shazam-"));
  try {
    let file = path.join(dir, "clip.mp4");
    let caption: string | undefined;
    let sourceDurationSeconds: number | undefined;
    if ("bytes" in source) {
      if (source.bytes.length > MAX_VIDEO_BYTES) throw new MediaError(localized(t => t.fileTooLarge(MAX_VIDEO_BYTES / 1024 / 1024)));
      await writeFile(file, source.bytes);
    } else {
      const safeUrl = videoLink(source.url);
      if (!safeUrl) throw new MediaError(localized(t => t.notVideoLink));
      const cookies = await youtubeCookieArgs(safeUrl, dir);
      await run("yt-dlp", ["--ignore-config", ...cookies, "--no-playlist", "--playlist-items", "1", "--no-progress", "--no-simulate",
        // Full YouTube metadata can exceed several MB; retain just bounded source fields.
        "--print-to-file", "before_dl:%(duration)j", path.join(dir, "source-duration.json"),
        "--print-to-file", "before_dl:%(title)j", path.join(dir, "source-title.json"),
        "--print-to-file", "before_dl:%(description)j", path.join(dir, "source-caption.json"),
        "--socket-timeout", "15", "--retries", "1", "--match-filters", "!is_live",
        // Download only an excerpt. Whole-source filesize/duration may be much larger.
        // Leave a small muxing margin below 120 seconds and bound re-encoded output.
        "--download-sections", "*0-119.9", "--force-keyframes-at-cuts",
        "--downloader-args", `ffmpeg_o:-vf ${EXCERPT_VIDEO_FILTER} -c:v libx264 -preset fast -crf 27 -maxrate 900k -bufsize 1800k -c:a aac -b:a 96k -fs ${MAX_VIDEO_BYTES}`,
        ...ffmpegLocationArgs(resolveMediaTool("ffmpeg")), "--merge-output-format", "mp4",
        ...DOWNLOAD_FORMAT_ARGS, "-o", path.join(dir, "clip.%(ext)s"), "--", safeUrl], 120_000);
      const name = (await readdir(dir)).find((name) => /^clip\.(mp4|webm|mkv|mov)$/.test(name));
      if (!name) throw new MediaError(localized(t => t.noExcerpt));
      file = path.join(dir, name);
      const [originalDuration, title, description] = await Promise.all([
        readMetadataValue(path.join(dir, "source-duration.json"), 100),
        readMetadataValue(path.join(dir, "source-title.json"), 10_000),
        readMetadataValue(path.join(dir, "source-caption.json"), 100_000),
      ]);
      caption = extractCaption({ title, description });
      if (typeof originalDuration === "number" && Number.isFinite(originalDuration) && originalDuration > 0) sourceDurationSeconds = originalDuration;
    }
    if ((await stat(file)).size > MAX_VIDEO_BYTES) throw new MediaError(localized(t => t.fileTooLarge(MAX_VIDEO_BYTES / 1024 / 1024)));
    const probe = JSON.parse(await run("ffprobe", ["-v", "error", "-protocol_whitelist", "file,pipe", "-show_entries", "format=duration:stream=codec_type,avg_frame_rate", "-of", "json", file])) as {
      format?: { duration?: string }; streams?: Array<{ codec_type?: string; avg_frame_rate?: string }>;
    };
    const duration = Number(probe.format?.duration);
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new MediaError(localized(t => t.noDuration));
    }
    if ("bytes" in source) sourceDurationSeconds = duration;
    const analyzedDuration = Math.min(duration, MAX_VIDEO_SECONDS);
    const excerpt: VideoExcerpt = { sourceDurationSeconds, startSeconds: 0, endSeconds: analyzedDuration,
      trimmed: (sourceDurationSeconds ?? duration) > MAX_VIDEO_SECONDS };
    const [rateNumerator, rateDenominator] = (probe.streams?.find(stream => stream.codec_type === "video")?.avg_frame_rate ?? "0/0").split("/").map(Number);
    const interval = rateNumerator && rateDenominator ? rateDenominator / rateNumerator : 0.04;
    const positions = Array.from({ length: 5 }, (_, i) => Math.max(0, Math.min(analyzedDuration * (i + 0.5) / 5, analyzedDuration - interval - 0.001)));
    const frames: FrameImage[] = [];
    for (const [i, position] of positions.entries()) {
      // The gray copy of each frame is used only to find letterbox bars.
      await extractStill(file, position, analyzedDuration, [
        [`${FRAME_SCALE},format=yuvj420p`, path.join(dir, `frame-${i}.jpg`)],
        [`${FRAME_SCALE},format=gray`, path.join(dir, `frame-${i}.pgm`)],
      ]);
      frames.push(await jpegFrame(path.join(dir, `frame-${i}.jpg`)));
    }
    let sceneBox: SceneBox | undefined;
    let sceneFrames = frames;
    try {
      sceneBox = detectSceneBox(await Promise.all(positions.map(async (_, i) => parsePgm(await readFile(path.join(dir, `frame-${i}.pgm`)))))) ?? undefined;
      if (sceneBox) {
        const cropped: FrameImage[] = [];
        for (const [i, position] of positions.entries()) {
          await extractStill(file, position, analyzedDuration, [[`${cropFilter(sceneBox)},${SCENE_SCALE},format=yuvj420p`, path.join(dir, `scene-${i}.jpg`)]]);
          cropped.push(await jpegFrame(path.join(dir, `scene-${i}.jpg`)));
        }
        sceneFrames = cropped;
      }
    } catch {
      // Cropping only sharpens the vision input; never lose a usable clip over it.
      console.warn("Letterbox crop unavailable; vision providers receive full frames.");
      sceneBox = undefined;
    }
    let audio: Buffer | undefined;
    if (options.includeAudio) {
      try {
        if (probe.streams?.some(stream => stream.codec_type === "audio")) {
          const output = path.join(dir, "audio.wav");
          await run("ffmpeg", ["-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe", "-i", file, "-map", "0:a:0", "-vn", "-t", "60", "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", output]);
          if ((await stat(output)).size <= 2_000_000) audio = await readFile(output);
        }
      } catch { console.warn("Optional audio extraction unavailable; continuing with frames."); }
    }
    return { frames, sceneFrames, ...(sceneBox ? { sceneBox } : {}), caption, audio, excerpt };
  } finally { await rm(dir, { recursive: true, force: true }); }
}

/** Platform text is untrusted evidence and is bounded before entering a prompt. */
export function extractCaption(metadata: { title?: unknown; description?: unknown }): string | undefined {
  const parts = [metadata.title, metadata.description].filter((value): value is string => typeof value === "string" && !!value.trim());
  return parts.length ? parts.join("\n").slice(0, 3000) : undefined;
}

export async function framesFromVideo(source: { url: string } | { bytes: Buffer }): Promise<FrameImage[]> {
  return (await prepareVideo(source)).frames;
}
