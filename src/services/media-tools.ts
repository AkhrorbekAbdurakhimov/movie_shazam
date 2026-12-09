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
