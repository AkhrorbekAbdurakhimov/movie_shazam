import "dotenv/config";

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
  get geminiApiKey(): string { return process.env.GEMINI_API_KEY?.trim() ?? ""; },
  get geminiModel(): string { return process.env.GEMINI_MODEL ?? "gemini-3.6-flash"; },
  /** Asked when the main model is out of quota or overloaded. Set it empty to disable. */
  get geminiFallbackModel(): string { return (process.env.GEMINI_FALLBACK_MODEL ?? "gemini-3.5-flash").trim(); },
  get ollamaUrl(): string { return process.env.OLLAMA_URL ?? "http://127.0.0.1:11434"; },
  get ollamaModel(): string { return process.env.OLLAMA_MODEL ?? "gemma3:4b"; },
  watchRegion: process.env.WATCH_REGION ?? "US",
};
