import { bot } from "./bot.js";
import { resolveMediaTool } from "./services/media-tools.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { localEvidenceStatus } from "./services/local-evidence.js";

async function main(): Promise<void> {
  const me = await bot.api.getMe();
  console.log(`Movie Shazam running as @${me.username}`);
  for (const tool of ["yt-dlp", "ffmpeg", "ffprobe"] as const) {
    const executable = resolveMediaTool(tool);
    try {
      const { stdout } = await promisify(execFile)(executable, [tool === "yt-dlp" ? "--version" : "-version"], {
        windowsHide: true, timeout: 10_000,
      });
      console.log(`${tool}: ready (${stdout.split("\n")[0]!.trim()})`);
    } catch (error) {
      console.error("Video tool unavailable", { tool, executable, code: (error as NodeJS.ErrnoException).code });
    }
  }
  const evidence = await localEvidenceStatus();
  console.log(`Local evidence: ${evidence.enabled ? "enabled" : "disabled"}; speech assets ${evidence.speechAssets ? "installed" : "missing"}; OCR assets ${evidence.ocrAssets ? "installed" : "missing"}`);

  process.once("SIGINT", () => void bot.stop());
  process.once("SIGTERM", () => void bot.stop());

  await bot.start();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
