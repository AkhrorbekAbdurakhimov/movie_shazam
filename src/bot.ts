import { Bot, InputFile, type Context } from "grammy";
import { config } from "./config.js";
import { formatAlternatives, formatCaptionAttribution, formatMovie } from "./format.js";
import { checkRateLimit } from "./ratelimit.js";
import { IdentificationError, identifyFromFrames, type FrameImage } from "./services/identify.js";
import { findMedia, getMedia, posterUrl } from "./services/tmdb.js";
import { confirmedMatch } from "./services/confirmed.js";
import { captionMatch } from "./services/caption-match.js";
import { canPublishIdentification } from "./services/publication.js";
import { downloadTelegram, imageDocumentType, prepareVideo, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, MediaError, videoLink } from "./services/media.js";
import { extractLocalEvidence, evidencePrompt } from "./services/local-evidence.js";
import { findSubtitleMatch } from "./services/subtitle-match.js";
import { formatSubtitleAttribution } from "./format.js";

export const bot = new Bot(config.telegramToken);

const WELCOME = `🎬 <b>Movie Shazam</b>

Send me a screenshot, a short video, or a public Instagram Reel / YouTube link and I'll try to identify the movie or TV series.

Works best when the frame shows a face, a distinctive set, or on-screen text. If I'm not sure, I'll say so rather than guess.

<i>Longer videos: I analyze the first two minutes automatically. Uploaded files: up to 20 MB. Private or restricted links may need to be uploaded instead.</i>`;

bot.command("start", (ctx) => ctx.reply(WELCOME, { parse_mode: "HTML" }));
bot.command("help", (ctx) => ctx.reply(WELCOME, { parse_mode: "HTML" }));

const activeUsers = new Set<number>();

async function processMedia(ctx: Context): Promise<void> {
  const message = ctx.message;
  if (!message || !ctx.from || !ctx.chat) return;
  const userId = ctx.from.id;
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
    const confirmed = link ? await confirmedMatch(link) : null;
    if (confirmed) {
      const movie = await getMedia(confirmed);
      await ctx.api.editMessageText(ctx.chat.id, status.message_id,
        "✅ Previously confirmed for this clip.\n\n" + formatMovie(movie, 1), { parse_mode: "HTML", link_preview_options: { is_disabled: true } });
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
      await ctx.api.editMessageText(ctx.chat.id, status.message_id,
        formatCaptionAttribution(captionReference) + "\n\n" + formatMovie(movie, 1) +
        (link ? `\n\n<a href="${link}">Original post</a>` : ""),
        { parse_mode: "HTML", link_preview_options: { is_disabled: true } });
      return;
    }
    // Reposted captions often contain unrelated adverts. Only explicit catalog titles
    // use platform text above; visual recognition gets the user's own clues.
    const userClue = message.caption ?? message.text?.replace(/https?:\/\/\S+/gi, "").trim();
    await ctx.api.editMessageText(ctx.chat.id, status.message_id, "🔎 Reading on-screen text and checking dialogue locally…");
    const evidence = await extractLocalEvidence(frames, audio);
    let subtitleReference;
    try { subtitleReference = await findSubtitleMatch(evidence); }
    catch { console.warn("Local subtitle catalog unavailable; continuing with observed evidence."); }
    if (subtitleReference) {
      const catalog = await findMedia(subtitleReference.title, subtitleReference.year);
      if (catalog?.id === subtitleReference.reference.id && catalog.type === subtitleReference.reference.type) {
        const movie = await getMedia(catalog);
        await ctx.api.editMessageText(ctx.chat.id, status.message_id,
          formatSubtitleAttribution(subtitleReference) + "\n\n" + formatMovie(movie, 1),
          { parse_mode: "HTML", link_preview_options: { is_disabled: true } });
        return;
      }
    }
    const result = await identifyFromFrames(sceneFrames, evidencePrompt(evidence, userClue || undefined));

    if (!canPublishIdentification(result)) {
      const uploaderCode = platformCaption?.match(/\b(?:film|kino)\s+kodi\s*:\s*(\d{1,8})\b/i)?.[1];
      await ctx.api.editMessageText(
        ctx.chat.id,
        status.message_id,
        (result.tentative ? "I checked locally, but couldn't verify a movie title from the available evidence." : "🤷 I couldn't identify this clip reliably.") +
          (uploaderCode ? `\n\nThe post gives uploader code ${uploaderCode}, which belongs to that account's own catalog.` : "") +
          "\n\nA movie title clue, another scene, or a line of dialogue may help.",
      );
      return;
    }

    const [best, ...rest] = result.candidates;
    const tmdbId = await findMedia(best!.title, best!.year);

    if (!tmdbId) {
      await ctx.api.editMessageText(
        ctx.chat.id,
        status.message_id,
        (result.tentative ? "Gemini is unavailable. Ollama tried locally, but its suggestion couldn't be verified in TMDB. " : "🤷 I couldn't verify the suggested movie in TMDB. ") + "Please send another scene or a line of dialogue.",
      );
      return;
    }

    const movie = await getMedia(tmdbId);
    const text =
      formatMovie(movie, best!.confidence, result.tentative) +
      formatAlternatives(rest.filter((c) => c.confidence > 0.2).map((c) => c.title));

    await ctx.api.deleteMessage(ctx.chat.id, status.message_id).catch(() => {});

    const poster = posterUrl(movie.poster_path);
    // Telegram caps photo captions at 1024 characters; fall back to plain text.
    if (poster && text.length <= 1024) {
      await ctx.replyWithPhoto(new InputFile({ url: poster }), {
        caption: text,
        parse_mode: "HTML",
      });
    } else {
      await ctx.reply(text, { parse_mode: "HTML", link_preview_options: { is_disabled: true } });
    }
  } catch (error) {
    // Avoid logging HTTP errors that may contain the Telegram download token.
    console.error("media handler failed", error instanceof MediaError || error instanceof IdentificationError ? error.message : "upstream request failed");
    if (!status) return;
    await ctx.api
      .editMessageText(
        ctx.chat.id,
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
