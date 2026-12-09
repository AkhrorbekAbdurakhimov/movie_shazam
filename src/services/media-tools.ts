import "dotenv/config";
import { existsSync } from "node:fs";
import path from "node:path";

export type MediaTool = "yt-dlp" | "ffmpeg" | "ffprobe";
const variables: Record<MediaTool, string> = {
  "yt-dlp": "YTDLP_PATH", ffmpeg: "FFMPEG_PATH", ffprobe: "FFPROBE_PATH",
};

/** Existing terminals may not inherit tools added to the Windows user PATH. */
export function resolveMediaTool(tool: MediaTool): string {
  const override = process.env[variables[tool]]?.trim();
  if (override) return override;
  if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    const installed = path.join(process.env.LOCALAPPDATA, "MovieShazam", "bin", `${tool}.exe`);
    if (existsSync(installed)) return installed;
  }
  return tool;
}

/**
 * yt-dlp reads --ffmpeg-location as a file or folder, never as a command to find on PATH. Given
 * the bare "ffmpeg" that resolveMediaTool returns without FFMPEG_PATH outside Windows, it found
 * no such file and aborted every link download. Without the option, it searches PATH itself.
 */
export function ffmpegLocationArgs(executable: string, platform: NodeJS.Platform = process.platform): string[] {
  // As when the system starts a program: a value with a directory part is a path.
  const paths = platform === "win32" ? path.win32 : path.posix;
  return paths.basename(executable) === executable ? [] : ["--ffmpeg-location", executable];
}
