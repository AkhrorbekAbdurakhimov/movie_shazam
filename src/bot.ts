import { Bot, InlineKeyboard, InputFile, type Context } from "grammy";
import { config } from "./config.js";
import { formatAlternatives, formatCachedAnswer, formatCaptionAttribution, formatMovie, formatOriginalPost, formatSubtitleAttribution, formatWebAttribution } from "./format.js";
import { isLanguage, LANGUAGE_NAMES, LANGUAGE_PROMPT, LANGUAGES, messages, type Language } from "./i18n.js";
import { checkRateLimit } from "./ratelimit.js";
import { IdentificationError, identifyFromFrames, type FrameImage } from "./services/identify.js";
import { confirmAnswer, describeOpinion } from "./services/confirm.js";
import { findMedia, getMedia, posterUrl, type MovieDetails } from "./services/tmdb.js";
import { confirmedMatch } from "./services/confirmed.js";
import { captionMatch } from "./services/caption-match.js";
import { canPublishIdentification } from "./services/publication.js";
import { captionYearConflict, premiereConflict } from "./services/premiere.js";
import { describeFailure } from "./services/failure.js";
import { downloadTelegram, imageDocumentType, linkKey, prepareVideo, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, MediaError, videoLink } from "./services/media.js";
import { extractLocalEvidence, evidencePrompt } from "./services/local-evidence.js";
import { findSubtitleMatch } from "./services/subtitle-match.js";
import { webSearch } from "./services/web-match.js";
import { deliverAnswer, Ledger, openDatabase, type AnswerSource } from "./services/ledger.js";
import { AnswerCache, type CachedAnswer } from "./services/answer-cache.js";
import { UserLanguages } from "./services/user-languages.js";
import { AnswerVotes } from "./services/votes.js";
import { packKeyboard, registerPayments } from "./payments.js";
import { registerFeedback, voteKeyboard } from "./feedback.js";

export const bot = new Bot(config.telegramToken);
const database = openDatabase(config.databasePath);
export const ledger = new Ledger(database, config.freeSearches, config.adminUserIds);
export const answerCache = new AnswerCache(database, config.answerCacheDays);
export const languages = new UserLanguages(database);
export const votes = new AnswerVotes(database);

/** The language picked with /language, or else the user's Telegram app language. */
const languageOf = (ctx: Context): Language => languages.forUser(ctx.from);

function languageKeyboard(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  for (const language of LANGUAGES) keyboard.text(LANGUAGE_NAMES[language], `lang:${language}`);
  return keyboard;
}

/** The help text, with buttons to switch language: a new user's first message offers them. */
const welcome = (language: Language) => ({
  text: messages[language].welcome(ledger.freeSearches),
  options: { parse_mode: "HTML", reply_markup: languageKeyboard() } as const,
});
const help = (ctx: Context) => {
  const { text, options } = welcome(languageOf(ctx));
  return ctx.reply(text, options);
};

// Commands come before the media handler, which would otherwise treat them as search requests.
bot.command("start", help);
bot.command("help", help);
bot.command("language", (ctx) => ctx.reply(LANGUAGE_PROMPT, { reply_markup: languageKeyboard() }));
bot.callbackQuery(/^lang:(\w+)$/, async (ctx) => {
  const language = ctx.match[1];
  if (!isLanguage(language)) return void await ctx.answerCallbackQuery();
  languages.choose(ctx.from.id, language);
  await ctx.answerCallbackQuery(messages[language].languageChosen);
  // The message becomes the help text in the new language. Telegram refuses an edit that changes
  // nothing, as when the user taps the language already shown.
  const { text, options } = welcome(language);
  await ctx.editMessageText(text, options).catch(() => {});
});
registerPayments(bot, ledger, languageOf, votes);
registerFeedback(bot, votes, languageOf);

const HTML = { parse_mode: "HTML", link_preview_options: { is_disabled: true } } as const;
/** The 👍/👎 buttons for a card, or none when its vote record could not be kept. */
type Buttons = { reply_markup?: InlineKeyboard };
const activeUsers = new Set<number>();
/** Downloads a clip and samples its frames. Tests replace it, since they run without yt-dlp or ffmpeg. */
export const clips = { prepare: prepareVideo };

async function processMedia(ctx: Context): Promise<void> {
  const message = ctx.message;
  if (!message || !ctx.from || !ctx.chat) return;
  const userId = ctx.from.id;
  const chatId = ctx.chat.id;
  const language = languageOf(ctx);
  const t = messages[language];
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
    await ctx.reply(t.sendMedia);
    return;
  }
  if (image && (image.file.file_size ?? 0) > MAX_IMAGE_BYTES) {
    await ctx.reply(t.imageTooLarge);
    return;
  }
  if ((upload?.file_size ?? 0) > MAX_VIDEO_BYTES) {
    await ctx.reply(t.videoTooLarge);
    return;
  }
  // Checked before any download: users without searches left are offered the packs instead.
  if (!ledger.canSearch(userId)) {
    await ctx.reply(t.paywall(ledger.freeSearches), { reply_markup: packKeyboard(config.creditPacks, language) });
    return;
  }
  if (activeUsers.has(userId) || activeUsers.size >= 2) {
    await ctx.reply(t.busy);
    return;
  }

  const limit = checkRateLimit(userId);
  if (!limit.allowed) {
    await ctx.reply(t.slowDown(limit.retryAfter));
    return;
  }

  activeUsers.add(userId);
  let status: { message_id: number } | undefined;
  try {
    status = await ctx.reply(image ? t.lookingAtFrame : t.downloadingClip);
    const statusId = status.message_id;
    // Only a delivered answer uses a search; if delivery fails, the search is given back.
    // A delivered answer is then shared with later senders of the same link.
    // Every card carries 👍/👎 buttons; a vote is tied to what the card answered, and from where.
    const answer = async (source: AnswerSource, movie: MovieDetails, send: (footer: string, buttons: Buttons) => Promise<unknown>, shared?: CachedAnswer) => {
      const token = votes.record({ source, reference: { id: movie.id, type: movie.media_type ?? "movie" }, title: movie.title,
        year: Number(movie.release_date?.slice(0, 4)) || undefined, linkKey: (link && linkKey(link)) || undefined });
      const buttons: Buttons = token ? { reply_markup: voteKeyboard(token, language) } : {};
      await deliverAnswer(ledger, userId, source, footer => send(footer, buttons), language);
      if (link && shared) answerCache.put(link, shared);
    };
    const confirmed = link ? await confirmedMatch(link) : null;
    if (confirmed) {
      const movie = await getMedia(confirmed, language);
      await answer("confirmed", movie, (footer, buttons) => ctx.api.editMessageText(chatId, statusId,
        `${t.confirmedForClip}\n\n` + formatMovie(movie, 1, language) + footer, { ...HTML, ...buttons }));
      return;
    }
    // Any other link answered before is answered again from TMDB alone: no download, AI
    // request or Vision unit. Like every answer, it uses a search.
    const cached = link ? answerCache.get(link) : null;
    if (link && cached) {
      const movie = await getMedia(cached.reference, language);
      await answer("cached", movie, (footer, buttons) => ctx.api.editMessageText(chatId, statusId,
        formatCachedAnswer(cached, movie, link, language) + footer, { ...HTML, ...buttons }));
      return;
    }
    let frames: FrameImage[];
    // Vision providers get frames cropped to the film; OCR keeps the full frames.
    let sceneFrames: FrameImage[];
    let platformCaption: string | undefined;
    let audio: Buffer | undefined;
    let trimmed = false;
    if (link) {
      const prepared = await clips.prepare({ url: link }, { includeAudio: true });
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
        const prepared = await clips.prepare({ bytes }, { includeAudio: true });
        frames = prepared.frames;
        sceneFrames = prepared.sceneFrames;
        audio = prepared.audio;
        trimmed = prepared.excerpt.trimmed;
      }
    }
    if (trimmed) await ctx.reply(t.videoTrimmed);
    const captionReference = await captionMatch(platformCaption);
    if (captionReference) {
      const movie = await getMedia(captionReference, language);
      await answer("caption", movie, (footer, buttons) => ctx.api.editMessageText(chatId, statusId,
        formatCaptionAttribution(captionReference, language) + "\n\n" + formatMovie(movie, 1, language) +
        (link ? `\n\n${formatOriginalPost(link, language)}` : "") + footer, { ...HTML, ...buttons }), { source: "caption", reference: captionReference });
      return;
    }
    // Pages showing the same image often name the film. Optional: needs VISION_API_KEY.
    const webMatch = (await webSearch(sceneFrames)).match;
    if (webMatch) {
      const movie = await getMedia(webMatch.reference, language);
      await answer("web", movie, (footer, buttons) => ctx.api.editMessageText(chatId, statusId,
        formatWebAttribution(webMatch, language) + "\n\n" + formatMovie(movie, 1, language) + footer, { ...HTML, ...buttons }), { source: "web", ...webMatch });
      return;
    }
    // Reposted captions often contain unrelated adverts. Only explicit catalog titles
    // use platform text above; visual recognition gets the user's own clues.
    const userClue = message.caption ?? message.text?.replace(/https?:\/\/\S+/gi, "").trim();
    await ctx.api.editMessageText(chatId, statusId, t.readingLocally);
    const evidence = await extractLocalEvidence(frames, audio);
    let subtitleReference;
    try { subtitleReference = await findSubtitleMatch(evidence); }
    catch { console.warn("Local subtitle catalog unavailable; continuing with observed evidence."); }
    if (subtitleReference) {
      const subtitleMatch = subtitleReference;
      const catalog = await findMedia(subtitleMatch.title, subtitleMatch.year);
      if (catalog?.id === subtitleMatch.reference.id && catalog.type === subtitleMatch.reference.type) {
        const movie = await getMedia(catalog, language);
        await answer("subtitle", movie, (footer, buttons) => ctx.api.editMessageText(chatId, statusId,
          formatSubtitleAttribution(subtitleMatch, language) + "\n\n" + formatMovie(movie, 1, language) + footer, { ...HTML, ...buttons }),
          { source: "subtitle", reference: subtitleMatch.reference, matchedQuotes: subtitleMatch.matchedQuotes });
        return;
      }
    }
    const hint = evidencePrompt(evidence, userClue || undefined);
    const result = await identifyFromFrames(sceneFrames, hint);
    // The film's code in the uploader's channel, when the caption gives one, goes in every miss reply.
    const uploaderCode = platformCaption?.match(/\b(?:film|kino)\s+kodi\s*:\s*(\d{1,8})\b/i)?.[1];
    const missText = (first: string) =>
      first + (uploaderCode ? `\n\n${t.uploaderCode(uploaderCode)}` : "") + `\n\n${t.missHint} ${t.noSearchUsed}`;

    if (!canPublishIdentification(result)) {
      ledger.recordUncharged(userId, "miss");
      await ctx.api.editMessageText(chatId, statusId, missText(result.tentative ? t.missUnverifiedLocal : t.missUnidentified));
      return;
    }

    const [best, ...rest] = result.candidates;
    const tmdbId = await findMedia(best!.title, best!.year);

    if (!tmdbId) {
      ledger.recordUncharged(userId, "miss");
      await ctx.api.editMessageText(
        chatId,
        statusId,
        `${result.tentative ? t.tmdbUnverifiedLocal : t.tmdbNotFound} ${t.tmdbHint} ${t.noSearchUsed}`,
      );
      return;
    }

    const movie = await getMedia(tmdbId, language);
    // The models know only films released before their training. When the post presents the clip
    // as new, an answer released long before is a look-alike they know: show nothing, charge nothing.
    const premiere = premiereConflict(platformCaption, movie);
    if (premiere) {
      ledger.recordUncharged(userId, "miss");
      console.info("Withheld an older AI answer for a post presented as new.", { ...premiere, tmdb: `${tmdbId.type}/${tmdbId.id}` });
      await ctx.api.editMessageText(chatId, statusId, `${t.premiereTooNew}\n\n${t.noSearchUsed}`);
      return;
    }
    // A model rates its own answers: on clips it doesn't know, it names a famous film at 0.95 or more,
    // a different one each time. So an answer is shown only once a second answer names the same film:
    // the other model's, or the same model's on a second try (confirm.ts). A caption may also name the
    // film with its year when TMDB doesn't know the title, and an answer from years away is usually a
    // look-alike of a film too new for the models. But captions are often pasted from other posts, so
    // such an answer stands when the other model names the same film. Otherwise: show nothing, charge nothing.
    const wrongYear = captionYearConflict(platformCaption, movie);
    const confirmation = await confirmAnswer(sceneFrames, hint, result, tmdbId, { secondTry: !wrongYear });
    const tmdb = `${tmdbId.type}/${tmdbId.id}`;
    if (!confirmation.by) {
      ledger.recordUncharged(userId, "miss");
      if (wrongYear) {
        console.info("Withheld an AI answer from another year than the post names.", { ...wrongYear, tmdb, secondOpinion: describeOpinion(confirmation.other) });
        await ctx.api.editMessageText(chatId, statusId, `${t.captionYearMismatch(wrongYear.years[0]!)}\n\n${t.noSearchUsed}`);
      } else {
        console.info("Withheld an AI answer that no second answer confirms.", { tmdb, answer: describeOpinion(result),
          secondOpinion: describeOpinion(confirmation.other), secondTry: describeOpinion(confirmation.retry) });
        await ctx.api.editMessageText(chatId, statusId, missText(t.missUnidentified));
      }
      return;
    }
    if (wrongYear) {
      console.info("Kept an AI answer from another year than the post names: the other model names the same film.",
        { ...wrongYear, tmdb, models: [result.model, confirmation.other?.model ?? result.confirmedBy] });
    } else if (confirmation.by === "second try") {
      console.info("Confirmed an AI answer by asking its model again.", { tmdb, answer: describeOpinion(result), secondOpinion: describeOpinion(confirmation.other) });
    }
    const alternatives = rest.filter((c) => c.confidence > 0.2).map((c) => c.title);
    const text = formatMovie(movie, best!.confidence, language, result.tentative) + formatAlternatives(alternatives, language);
    // The user's own clue can steer the models, so only an answer from the clip alone is shared.
    const shared: CachedAnswer | undefined = userClue ? undefined : { source: "vision", reference: tmdbId, alternatives };

    await answer("vision", movie, async (footer, buttons) => {
      await ctx.api.deleteMessage(chatId, statusId).catch(() => {});
      const card = text + footer;
      const poster = posterUrl(movie.poster_path);
      // Telegram caps photo captions at 1024 characters and may fail to fetch a poster;
      // either way, the answer is still sent as text.
      if (poster && card.length <= 1024) {
        try {
          await ctx.replyWithPhoto(new InputFile({ url: poster }), { caption: card, parse_mode: "HTML", ...buttons });
          return;
        } catch { console.warn("Poster could not be sent; replying with text."); }
      }
      await ctx.reply(card, { ...HTML, ...buttons });
    }, shared);
  } catch (error) {
    try { ledger.recordUncharged(userId, "error"); } catch { /* Statistics only. */ }
    // The log names what failed; describeFailure masks the Telegram download token and API keys.
    console.error("media handler failed", error instanceof MediaError || error instanceof IdentificationError ? error.message : describeFailure(error));
    if (!status) return;
    await ctx.api
      .editMessageText(
        chatId,
        status.message_id,
        error instanceof MediaError || error instanceof IdentificationError ? error.text(language) : t.somethingWrong,
      )
      .catch(() => {});
  } finally { activeUsers.delete(userId); }
}

// Return to long polling immediately; admit at most two jobs and one per user.
bot.on(["message:photo", "message:video", "message:animation", "message:video_note", "message:document", "message:text"], (ctx) => {
  void processMedia(ctx).catch((error) => console.error("media request failed", describeFailure(error)));
});

bot.catch((error) => console.error("bot error", error));
