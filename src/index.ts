import { answerCache, bot, ledger } from "./bot.js";
import { config } from "./config.js";
import { commandMenu, LANGUAGES } from "./i18n.js";
import { resolveMediaTool } from "./services/media-tools.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { sameFallbackWarning } from "./services/identify.js";
import { localEvidenceStatus } from "./services/local-evidence.js";
import { webSearchEnabled } from "./services/web-match.js";
import { visionUsage } from "./services/vision-budget.js";
import { youtubeCookieStatus } from "./services/youtube-cookies.js";

async function main(): Promise<void> {
  const me = await bot.api.getMe();
  console.log(`Movie Shazam running as @${me.username}`);
  // English is the default menu; Telegram shows the Uzbek or Russian one to users whose app uses that language.
  for (const language of LANGUAGES) {
    await bot.api.setMyCommands(commandMenu(language), language === "en" ? {} : { language_code: language })
      .catch(() => console.warn(`Could not update the bot's command menu (${language}).`));
  }
  console.log(`Searches: ${ledger.freeSearches} free per user; packs ${config.creditPacks.map(pack => `${pack.credits} for ${pack.stars} Stars`).join(", ")}`);
  console.log(answerCache.days ? `Answer cache: answers are reused for ${answerCache.days} days when the same link is sent again`
    : "Answer cache: disabled (ANSWER_CACHE_DAYS=0)");
  if (!config.supportContact) console.warn("SUPPORT_CONTACT is not set: /paysupport cannot tell buyers whom to contact.");
  if (!config.adminUserIds.size) console.warn("ADMIN_USER_IDS is not set: nobody can use /refund, /stats or /wrong.");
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
  console.log(`YouTube cookies: ${await youtubeCookieStatus()}`);
  // Also validates the settings at startup rather than on the first search.
  const provider = config.identificationProvider;
  console.log(`Identification: ${provider}` + (provider === "gemini" ? `; answers need ${config.geminiOnlyMinConfidence} confidence or more` : ""));
  const fallbackWarning = provider === "ollama" ? undefined : sameFallbackWarning();
  if (fallbackWarning) console.warn(fallbackWarning);
  const evidence = await localEvidenceStatus();
  console.log(`Local evidence: ${evidence.enabled ? "enabled" : "disabled"}; speech assets ${evidence.speechAssets ? "installed" : "missing"}; OCR assets ${evidence.ocrAssets ? "installed" : "missing"}`);
  if (!webSearchEnabled()) console.log("Web image search: disabled (no VISION_API_KEY)");
  else {
    const usage = await visionUsage().catch((error: Error) => error);
    console.log(usage instanceof Error ? `Web image search: paused; ${usage.message}`
      : `Web image search: enabled; ${usage.units} of ${usage.limit} Vision units used in ${usage.month}`);
  }

  process.once("SIGINT", () => void bot.stop());
  process.once("SIGTERM", () => void bot.stop());

  await bot.start();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
