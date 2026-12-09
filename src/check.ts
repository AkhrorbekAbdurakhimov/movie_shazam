/**
 * Preflight: verify each credential independently before trying a real
 * identification, so a failure points at one thing.
 *
 *   npm run check
 */

import { config } from "./config.js";
import { reserveVisionUnits, visionUsage } from "./services/vision-budget.js";

type Result = { name: string; ok: boolean; detail: string };

async function checkOllama(): Promise<Result> {
  const name = "Ollama";
  try {
    const response = await fetch(new URL("/api/show", config.ollamaUrl), {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: config.ollamaModel }), signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return { name, ok: false, detail: `model unavailable; run: ollama pull ${config.ollamaModel}` };
    const body = await response.json() as { capabilities?: string[] };
    if (!body.capabilities?.includes("vision")) return { name, ok: false, detail: "configured model does not support images" };
    return { name, ok: true, detail: `${config.ollamaModel} ready for images` };
  } catch { return { name, ok: false, detail: "could not reach local Ollama; start Ollama first" }; }
}

async function checkGemini(model = config.geminiModel, name = "Gemini"): Promise<Result> {
  if (!config.geminiApiKey) return { name, ok: false, detail: "GEMINI_API_KEY not set (optional in hybrid / ollama mode)" };
  try {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST", headers: { "x-goog-api-key": config.geminiApiKey, "Content-Type": "application/json" }, signal: AbortSignal.timeout(30_000),
      body: JSON.stringify({ contents: [{ parts: [{ text: "Reply OK" }] }], generationConfig: { maxOutputTokens: 16 } }),
    });
    return { name, ok: response.ok, detail: response.ok ? `${model} generation request accepted` : `HTTP ${response.status}; check key, model availability, and quota` };
  } catch { return { name, ok: false, detail: "could not reach Gemini API" }; }
}

/** A 1×1 image: one billed Vision unit confirms the API is enabled and billing is set up. */
const TINY_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";

async function checkVision(): Promise<Result> {
  const name = "Vision";
  try {
    // The check's unit counts toward the same monthly limit as the bot's searches.
    if (await reserveVisionUnits(1) === 0) {
      const usage = await visionUsage();
      return { name, ok: false, detail: `monthly limit reached (${usage.units}/${usage.limit} units in ${usage.month}); web search resumes next month` };
    }
    const response = await fetch("https://vision.googleapis.com/v1/images:annotate", {
      method: "POST", headers: { "x-goog-api-key": config.visionApiKey, "Content-Type": "application/json" }, signal: AbortSignal.timeout(30_000),
      body: JSON.stringify({ requests: [{ image: { content: TINY_PNG }, features: [{ type: "WEB_DETECTION", maxResults: 1 }] }] }),
    });
    const usage = await visionUsage();
    return { name, ok: response.ok, detail: response.ok
      ? `web image search request accepted; ${usage.units}/${usage.limit} units used in ${usage.month}`
      : `HTTP ${response.status}; enable the Cloud Vision API and billing for this key's project` };
  } catch (error) {
    return { name, ok: false, detail: error instanceof Error && error.message.startsWith("Vision usage file") ? error.message : "could not reach Cloud Vision" };
  }
}

/** The fallback is optional: report it, but readiness depends on the main model. */
function checkGeminiModels(): Array<Promise<Result>> {
  const fallback = config.geminiFallbackModel;
  return [checkGemini(), ...(fallback && fallback !== config.geminiModel ? [checkGemini(fallback, "Fallback")] : [])];
}
async function checkTmdb(): Promise<Result> {
  const name = "TMDB";
  try {
    config.tmdbAccessToken;
  } catch {
    return { name, ok: false, detail: "TMDB_ACCESS_TOKEN is not set in .env" };
  }

  try {
    const response = await fetch("https://api.themoviedb.org/3/authentication", {
      headers: { Authorization: `Bearer ${config.tmdbAccessToken}` }, signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 401) {
      return {
        name,
        ok: false,
        detail: "token rejected — make sure it is the v4 Read Access Token, not the v3 API key",
      };
    }
    if (!response.ok) {
      return { name, ok: false, detail: `unexpected status ${response.status}` };
    }
    return { name, ok: true, detail: "token valid" };
  } catch (error) {
    return { name, ok: false, detail: "connection failed; check network access" };
  }
}

async function checkTelegram(): Promise<Result> {
  const name = "Telegram";
  let token: string;
  try {
    token = config.telegramToken;
  } catch {
    return { name, ok: false, detail: "TELEGRAM_BOT_TOKEN is not set (only needed for the bot)" };
  }

  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/getMe`, { signal: AbortSignal.timeout(10_000) });
    const body = (await response.json()) as { ok: boolean; result?: { username: string } };
    if (!body.ok) return { name, ok: false, detail: "token rejected — check with @BotFather" };
    return { name, ok: true, detail: `connected as @${body.result?.username}` };
  } catch (error) {
    return { name, ok: false, detail: "connection failed; check network access" };
  }
}

async function main(): Promise<void> {
  const mode = config.identificationProvider;
  const results = await Promise.all([...(mode !== "gemini" ? [checkOllama()] : []), ...(mode !== "ollama" ? checkGeminiModels() : []), ...(config.visionApiKey ? [checkVision()] : []), checkTmdb(), checkTelegram()]);

  console.log();
  for (const result of results) {
    console.log(`  ${result.ok ? "✓" : "✗"}  ${result.name.padEnd(10)} ${result.detail}`);
  }
  console.log();

  const identificationOk = mode === "ollama"
    ? results.some(r => r.name === "Ollama" && r.ok)
    : results.some(r => r.name === "Gemini" && r.ok);
  const metadataOk = results.find(r => r.name === "TMDB")?.ok;
  if (identificationOk && metadataOk) {
    console.log("Identification + TMDB ready. Try:  npm run identify -- ./screenshot.jpg\n");
  } else {
    console.log("Fill in the missing values in .env, then run npm run check again.\n");
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
