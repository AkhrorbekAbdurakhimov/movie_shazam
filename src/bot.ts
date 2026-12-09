import { Bot, InputFile, type Context } from "grammy";
import { config } from "./config.js";
import { formatAlternatives, formatCachedAnswer, formatCaptionAttribution, formatMovie, formatSubtitleAttribution, formatWebAttribution } from "./format.js";
import { checkRateLimit } from "./ratelimit.js";
import { IdentificationError, identifyFromFrames, type FrameImage } from "./services/identify.js";
import { findMedia, getMedia, posterUrl } from "./services/tmdb.js";
import { confirmedMatch } from "./services/confirmed.js";
import { captionMatch } from "./services/caption-match.js";
import { canPublishIdentification } from "./services/publication.js";
import { downloadTelegram, imageDocumentType, prepareVideo, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, MediaError, videoLink } from "./services/media.js";
import { extractLocalEvidence, evidencePrompt } from "./services/local-evidence.js";
import { findSubtitleMatch } from "./services/subtitle-match.js";
import { webSearch } from "./services/web-match.js";
import { deliverAnswer, Ledger, openDatabase, type AnswerSource } from "./services/ledger.js";
import { AnswerCache, type CachedAnswer } from "./services/answer-cache.js";
import { paywallText } from "./services/pricing.js";
import { packKeyboard, registerPayments } from "./payments.js";

export const bot = new Bot(config.telegramToken);
const database = openDatabase(config.databasePath);
export const ledger = new Ledger(database, config.freeSearches, config.adminUserIds);
export const answerCache = new AnswerCache(database, config.answerCacheDays);

const WELCOME = `🎬 <b>Movie Shazam</b>

Send me a screenshot, a short video, or a public Instagram Reel / YouTube link and I'll try to identify the movie or TV series.

Works best when the frame shows a face, a distinctive set, or on-screen text. If I'm not sure, I'll say so rather than guess.

🎁 You get ${ledger.freeSearches} free searches, and a search is used only when I find the movie. /balance shows what's left, /buy adds more with Telegram Stars, and /terms explains the rules.

<i>Longer videos: I analyze the first two minutes automatically. Uploaded files: up to 20 MB. Private or restricted links may need to be uploaded instead.</i>`;

bot.command("start", (ctx) => ctx.reply(WELCOME, { parse_mode: "HTML" }));
bot.command("help", (ctx) => ctx.reply(WELCOME, { parse_mode: "HTML" }));
// Before the media handler, which would otherwise treat these commands as search requests.
registerPayments(bot, ledger);

const HTML = { parse_mode: "HTML", link_preview_options: { is_disabled: true } } as const;
const activeUsers = new Set<number>();

async function processMedia(ctx: Context): Promise<void> {
  const message = ctx.message;
  if (!message || !ctx.from || !ctx.chat) return;
  const userId = ctx.from.id;
  const chatId = ctx.chat.id;
  const video = message.video ?? message.animation ?? message.video_note;
  const document = message.document;
  const isVideoDocument = document?.mime_type?.startsWith("video/");
  const photo = message.photo?.at(-1);
  const imageType = imageDocumentType(document?.mime_type);
  // A still image: a Telegram photo (always JPEG), or a screenshot sent as a file.
  const image = photo ? { file: photo, mediaType: "image/jpeg" as const }
    : document && imageType ? { file: document, mediaType: imageType } : undefined;
  const link = message.text ? videoLink(message.text) : null;
  const upload = video ?? (isVideoDocument ? document : undefined) ?? image?.file;
  if (!upload && !link) {
    await ctx.reply("📸 Send a screenshot, a video, or a public Instagram Reel / YouTube link. Longer videos use their first two minutes.");
    return;
  }
  if (image && (image.file.file_size ?? 0) > MAX_IMAGE_BYTES) {
    await ctx.reply("Please send an image smaller than 10 MB, or send it as a photo.");
    return;
  }
  if ((upload?.file_size ?? 0) > MAX_VIDEO_BYTES) {
    await ctx.reply("Please upload a file smaller than 20 MB, or send a public Instagram / YouTube link. Longer videos are analyzed using their first two minutes.");
    return;
  }
  // Checked before any download: users without searches left are offered the packs instead.
  if (!ledger.canSearch(userId)) {
    await ctx.reply(paywallText(ledger.freeSearches), { reply_markup: packKeyboard(config.creditPacks) });
    return;
  }
  if (activeUsers.has(userId) || activeUsers.size >= 2) {
    await ctx.reply("⏳ I'm processing other requests. Please try again in a moment.");
    return;
  }

  const limit = checkRateLimit(userId);
  if (!limit.allowed) {
    await ctx.reply(`⏳ Slow down a moment — try again in ${limit.retryAfter}s.`);
    return;
  }

  activeUsers.add(userId);
  let status: { message_id: number } | undefined;
  try {
    status = await ctx.reply(image ? "🔍 Looking at that frame…" : "🎞️ Downloading the clip and checking several frames…");
    const statusId = status.message_id;
    // Only a delivered answer uses a search; if delivery fails, the search is given back.
    // A delivered answer is then shared with later senders of the same link.
    const answer = async (source: AnswerSource, send: (footer: string) => Promise<unknown>, shared?: CachedAnswer) => {
      await deliverAnswer(ledger, userId, source, send);
      if (link && shared) answerCache.put(link, shared);
    };
    const confirmed = link ? await confirmedMatch(link) : null;
    if (confirmed) {
      const movie = await getMedia(confirmed);
      await answer("confirmed", footer => ctx.api.editMessageText(chatId, statusId,
        "✅ Previously confirmed for this clip.\n\n" + formatMovie(movie, 1) + footer, HTML));
      return;
    }
    // Any other link answered before is answered again from TMDB alone: no download, AI
    // request or Vision unit. Like every answer, it uses a search.
    const cached = link ? answerCache.get(link) : null;
    if (link && cached) {
      const movie = await getMedia(cached.reference);
      await answer("cached", footer => ctx.api.editMessageText(chatId, statusId, formatCachedAnswer(cached, movie, link) + footer, HTML));
      return;
    }
    let frames: FrameImage[];
    // Vision providers get frames cropped to the film; OCR keeps the full frames.
    let sceneFrames: FrameImage[];
    let platformCaption: string | undefined;
    let audio: Buffer | undefined;
    let trimmed = false;
    if (link) {
      const prepared = await prepareVideo({ url: link }, { includeAudio: true });
      frames = prepared.frames;
      sceneFrames = prepared.sceneFrames;
      platformCaption = prepared.caption;
      audio = prepared.audio;
      trimmed = prepared.excerpt.trimmed;
    } else {
      const file = await ctx.api.getFile(upload!.file_id);
      if (!file.file_path) throw new Error("Telegram returned no file_path");
      const bytes = await downloadTelegram(`https://api.telegram.org/file/bot${config.telegramToken}/${file.file_path}`, image ? MAX_IMAGE_BYTES : MAX_VIDEO_BYTES);
      if (image) frames = sceneFrames = [{ base64: bytes.toString("base64"), mediaType: image.mediaType }];
      else {
        const prepared = await prepareVideo({ bytes }, { includeAudio: true });
        frames = prepared.frames;
        sceneFrames = prepared.sceneFrames;
        audio = prepared.audio;
        trimmed = prepared.excerpt.trimmed;
      }
    }
    if (trimmed) await ctx.reply("✂️ This video is longer than two minutes. I’m analyzing the first two minutes automatically.");
    const captionReference = await captionMatch(platformCaption);
    if (captionReference) {
      const movie = await getMedia(captionReference);
      await answer("caption", footer => ctx.api.editMessageText(chatId, statusId,
        formatCaptionAttribution(captionReference) + "\n\n" + formatMovie(movie, 1) +
        (link ? `\n\n<a href="${link}">Original post</a>` : "") + footer, HTML), { source: "caption", reference: captionReference });
      return;
    }
    // Pages showing the same image often name the film. Optional: needs VISION_API_KEY.
    const webMatch = (await webSearch(sceneFrames)).match;
    if (webMatch) {
      const movie = await getMedia(webMatch.reference);
      await answer("web", footer => ctx.api.editMessageText(chatId, statusId,
        formatWebAttribution(webMatch) + "\n\n" + formatMovie(movie, 1) + footer, HTML), { source: "web", ...webMatch });
      return;
    }
    // Reposted captions often contain unrelated adverts. Only explicit catalog titles
    // use platform text above; visual recognition gets the user's own clues.
    const userClue = message.caption ?? message.text?.replace(/https?:\/\/\S+/gi, "").trim();
    await ctx.api.editMessageText(chatId, statusId, "🔎 Reading on-screen text and checking dialogue locally…");
    const evidence = await extractLocalEvidence(frames, audio);
    let subtitleReference;
    try { subtitleReference = await findSubtitleMatch(evidence); }
    catch { console.warn("Local subtitle catalog unavailable; continuing with observed evidence."); }
    if (subtitleReference) {
      const subtitleMatch = subtitleReference;
      const catalog = await findMedia(subtitleMatch.title, subtitleMatch.year);
      if (catalog?.id === subtitleMatch.reference.id && catalog.type === subtitleMatch.reference.type) {
        const movie = await getMedia(catalog);
        await answer("subtitle", footer => ctx.api.editMessageText(chatId, statusId,
          formatSubtitleAttribution(subtitleMatch) + "\n\n" + formatMovie(movie, 1) + footer, HTML),
          { source: "subtitle", reference: subtitleMatch.reference, matchedQuotes: subtitleMatch.matchedQuotes });
        return;
      }
    }
    const result = await identifyFromFrames(sceneFrames, evidencePrompt(evidence, userClue || undefined));

    if (!canPublishIdentification(result)) {
      ledger.recordUncharged(userId, "miss");
      const uploaderCode = platformCaption?.match(/\b(?:film|kino)\s+kodi\s*:\s*(\d{1,8})\b/i)?.[1];
      await ctx.api.editMessageText(
        chatId,
        statusId,
        (result.tentative ? "I checked locally, but couldn't verify a movie title from the available evidence." : "🤷 I couldn't identify this clip reliably.") +
          (uploaderCode ? `\n\nThe post gives uploader code ${uploaderCode}, which belongs to that account's own catalog.` : "") +
          "\n\nA movie title clue, another scene, or a line of dialogue may help. No search was used.",
      );
      return;
    }

    const [best, ...rest] = result.candidates;
    const tmdbId = await findMedia(best!.title, best!.year);

    if (!tmdbId) {
      ledger.recordUncharged(userId, "miss");
      await ctx.api.editMessageText(
        chatId,
        statusId,
        (result.tentative ? "Gemini is unavailable. Ollama tried locally, but its suggestion couldn't be verified in TMDB. " : "🤷 I couldn't verify the suggested movie in TMDB. ") +
          "Please send another scene or a line of dialogue. No search was used.",
      );
      return;
    }

    const movie = await getMedia(tmdbId);
    const alternatives = rest.filter((c) => c.confidence > 0.2).map((c) => c.title);
    const text = formatMovie(movie, best!.confidence, result.tentative) + formatAlternatives(alternatives);
    // The user's own clue can steer the models, so only an answer from the clip alone is shared.
    const shared: CachedAnswer | undefined = userClue ? undefined : { source: "vision", reference: tmdbId, alternatives };

    await answer("vision", async footer => {
      await ctx.api.deleteMessage(chatId, statusId).catch(() => {});
      const card = text + footer;
      const poster = posterUrl(movie.poster_path);
      // Telegram caps photo captions at 1024 characters and may fail to fetch a poster;
      // either way, the answer is still sent as text.
      if (poster && card.length <= 1024) {
        try {
          await ctx.replyWithPhoto(new InputFile({ url: poster }), { caption: card, parse_mode: "HTML" });
          return;
        } catch { console.warn("Poster could not be sent; replying with text."); }
      }
      await ctx.reply(card, HTML);
    }, shared);
  } catch (error) {
    try { ledger.recordUncharged(userId, "error"); } catch { /* Statistics only. */ }
    // Avoid logging HTTP errors that may contain the Telegram download token.
    console.error("media handler failed", error instanceof MediaError || error instanceof IdentificationError ? error.message : "upstream request failed");
    if (!status) return;
    await ctx.api
      .editMessageText(
        chatId,
        status.message_id,
        error instanceof MediaError || error instanceof IdentificationError ? error.message : "😞 Something went wrong on my end. Try again in a moment.",
      )
      .catch(() => {});
  } finally { activeUsers.delete(userId); }
}

// Return to long polling immediately; admit at most two jobs and one per user.
bot.on(["message:photo", "message:video", "message:animation", "message:video_note", "message:document", "message:text"], (ctx) => {
  void processMedia(ctx).catch(() => console.error("media request failed"));
});

bot.catch((error) => console.error("bot error", error));
