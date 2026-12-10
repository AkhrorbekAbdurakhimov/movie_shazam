import { copyFile, readFile } from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";

/**
 * YouTube asks servers in data centres to sign in ("Sign in to confirm you're not a bot"), so
 * on a VPS its links need cookies exported from a spare account. Instagram links never get them.
 */
export function isYouTubeLink(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
    return host === "youtube.com" || host === "m.youtube.com" || host === "youtu.be";
  } catch { return false; }
}

/**
 * yt-dlp arguments that pass the configured cookies for a YouTube link, or none. yt-dlp writes
 * its cookie jar back when it exits, so each download gets its own copy in the job's folder: the
 * configured file is never written, and two downloads at once never share one file. Replacing
 * the configured file therefore takes effect from the next download, without a restart.
 */
export async function youtubeCookieArgs(url: string, jobDir: string, file = config.youtubeCookiesFile): Promise<string[]> {
  if (!file || !isYouTubeLink(url)) return [];
  const copy = path.join(jobDir, "youtube-cookies.txt");
  try { await copyFile(file, copy); }
  catch (error) {
    console.warn("YouTube cookies unreadable; downloading without them.", { file, code: (error as NodeJS.ErrnoException).code });
    return [];
  }
  return ["--cookies", copy];
}

/** YouTube's answer to a server it takes for a bot: without cookies, or with cookies it no longer accepts. */
export function youtubeSignInRequired(stderr: string): boolean {
  return /sign in to confirm you(?:['’ʼ]| a)re not a bot/i.test(stderr);
}

/** yt-dlp's warning when the cookies it was given have been rotated or signed out. */
export function youtubeCookiesExpired(stderr: string): boolean {
  return /cookies are no longer valid/i.test(stderr);
}

/** For the startup log: how many youtube.com cookies the configured file holds. Values are never read out. */
export async function youtubeCookieStatus(file = config.youtubeCookiesFile): Promise<string> {
  if (!file) return "not set; YouTube may refuse links on a server";
  try {
    const count = (await readFile(file, "utf8")).split(/\r?\n/)
      .filter(line => /^(?:#HttpOnly_)?\.?(?:www\.)?youtube\.com\t/i.test(line)).length;
    return count ? `${count} youtube.com cookies in ${file}` : `${file} has no youtube.com cookies`;
  } catch (error) {
    return `unreadable at ${file} (${(error as NodeJS.ErrnoException).code ?? "error"})`;
  }
}
