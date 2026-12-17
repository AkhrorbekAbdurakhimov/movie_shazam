import "dotenv/config";
import { parsePacks, type CreditPack } from "./services/pricing.js";

/** A whole number from the environment, or the default when unset or empty. */
function wholeNumber(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  const value = raw ? Number(raw) : fallback;
  if (!Number.isInteger(value) || value < 0) throw new Error(`${name} must be a whole number, 0 or more`);
  return value;
}

/** A number from 0 to 1 from the environment, or the default when unset or empty. */
function fraction(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  const value = raw ? Number(raw) : fallback;
  if (!Number.isFinite(value) || value < 0 || value > 1) throw new Error(`${name} must be a number from 0 to 1`);
  return value;
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `Missing required env var ${name}. Copy .env.example to .env and fill it in.`,
    );
  }
  return value;
}

/**
 * Credentials are read lazily so each entry point only needs what it actually
 * uses — the `identify` CLI runs without a Telegram token, for instance.
 */
export const config = {
  get telegramToken(): string {
    return required("TELEGRAM_BOT_TOKEN");
  },
  get tmdbAccessToken(): string {
    return required("TMDB_ACCESS_TOKEN");
  },
  get identificationProvider(): "hybrid" | "ollama" | "gemini" {
    const value = process.env.IDENTIFICATION_PROVIDER ?? "hybrid";
    if (value !== "hybrid" && value !== "ollama" && value !== "gemini") {
      throw new Error("IDENTIFICATION_PROVIDER must be hybrid, ollama, or gemini");
    }
    return value;
  },
  /**
   * In gemini mode no local model can support a weaker answer, so candidates below this
   * self-reported confidence are withheld. The default, 0.75, is the floor in every mode.
   */
  get geminiOnlyMinConfidence(): number { return fraction("GEMINI_ONLY_MIN_CONFIDENCE", 0.75); },
  get geminiApiKey(): string { return process.env.GEMINI_API_KEY?.trim() ?? ""; },
  get geminiModel(): string { return process.env.GEMINI_MODEL ?? "gemini-3.6-flash"; },
  /**
   * Asked together with the main model; its answer is used when the main model is out of
   * quota, overloaded, cut off or slow, so it must name a different model; each has its own
   * quota. Set it empty to disable.
   */
  get geminiFallbackModel(): string { return (process.env.GEMINI_FALLBACK_MODEL ?? "gemini-3.5-flash-lite").trim(); },
  /** Google Cloud Vision key for web image search. Kept apart from Gemini: it needs billing. */
  get visionApiKey(): string { return process.env.VISION_API_KEY?.trim() ?? ""; },
  /** Vision units allowed per billing month. The default is Google's free allowance; 0 pauses web search. */
  get visionMonthlyUnits(): number { return wholeNumber("VISION_MONTHLY_UNITS", 1000); },
  /** Searches each user gets free; a search is used only when the bot finds the movie. */
  get freeSearches(): number { return wholeNumber("FREE_SEARCHES", 5); },
  /** Packs sold for Telegram Stars, as credits:stars pairs. */
  get creditPacks(): CreditPack[] { return parsePacks(process.env.CREDIT_PACKS?.trim() || "10:30,50:120"); },
  /** Telegram user ids with unlimited searches and the /refund, /stats and /wrong commands. */
  get adminUserIds(): Set<number> {
    const ids = (process.env.ADMIN_USER_IDS ?? "").split(",").map(id => id.trim()).filter(Boolean).map(Number);
    if (ids.some(id => !Number.isSafeInteger(id) || id <= 0)) throw new Error("ADMIN_USER_IDS must be comma-separated Telegram user ids");
    return new Set(ids);
  },
  /** Who buyers contact about payments, for example @your_username. */
  get supportContact(): string { return process.env.SUPPORT_CONTACT?.trim() ?? ""; },
  get databasePath(): string { return process.env.DATABASE_PATH?.trim() || "data/bot.sqlite"; },
  /** cookies.txt from a spare YouTube account: YouTube asks servers in data centres to sign in. */
  get youtubeCookiesFile(): string { return process.env.YOUTUBE_COOKIES_FILE?.trim() ?? ""; },
  /** Days an answer is reused for the same video link; 0 turns the answer cache off. */
  get answerCacheDays(): number { return wholeNumber("ANSWER_CACHE_DAYS", 30); },
  get ollamaUrl(): string { return process.env.OLLAMA_URL ?? "http://127.0.0.1:11434"; },
  get ollamaModel(): string { return process.env.OLLAMA_MODEL ?? "gemma3:4b"; },
  watchRegion: process.env.WATCH_REGION ?? "US",
};
