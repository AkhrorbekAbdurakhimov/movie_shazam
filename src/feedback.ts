import { InlineKeyboard, type Bot, type Context } from "grammy";
import { messages, type Language, type Messages } from "./i18n.js";
import { isAdmin } from "./payments.js";
import { confirmedLinks } from "./services/confirmed.js";
import { keyUrl } from "./services/media.js";
import type { MediaReference } from "./services/tmdb.js";
import type { AnswerVotes, Vote, WrongAnswer } from "./services/votes.js";

/** "vote:<card token>:up" or ":down", well inside the 64 bytes Telegram allows. */
const VOTE_DATA = /^vote:([\w-]{1,32}):(up|down)$/;

/** The 👍/👎 pair under a movie card. After a vote, the chosen button is marked, and the other still changes the vote. */
export function voteKeyboard(token: string, language: Language, chosen?: Vote): InlineKeyboard {
  const t = messages[language];
  const label = (vote: Vote, text: string) => (vote === chosen ? `✓ ${text}` : text);
  return new InlineKeyboard().text(label("up", t.voteRight), `vote:${token}:up`).text(label("down", t.voteWrong), `vote:${token}:down`);
}

/** At most this many links in /wrong, and well under Telegram's 4,096 characters a message. */
const WRONG_ENTRIES = 20;
const WRONG_TEXT_LIMIT = 3500;

/**
 * The /wrong list, newest vote first. Each link is shown in the form data/confirmed-matches.json takes,
 * with what the bot answered: title, TMDB reference, sources, how many users voted 👎, and when last.
 */
export function formatWrongAnswers(answers: WrongAnswer[], t: Messages): string {
  if (!answers.length) return t.wrongNone;
  let text = t.wrongTitle;
  for (const [index, answer] of answers.entries()) {
    const title = answer.title.length > 80 ? `${answer.title.slice(0, 79)}…` : answer.title;
    const entry = `\n\n${keyUrl(answer.linkKey)}\n${title}${answer.year ? ` (${answer.year})` : ""} · ${answer.reference.type}/${answer.reference.id}` +
      ` · ${answer.sources.join(", ")} · 👎 ${answer.voters} · ${answer.lastVotedAt.slice(0, 10)}`;
    if (index === WRONG_ENTRIES || text.length + entry.length > WRONG_TEXT_LIMIT) return `${text}\n\n${t.wrongMore(answers.length - index)}`;
    text += entry;
  }
  return text;
}

/** The owner has since confirmed another film for this link, so the next sender gets that one. */
function corrected(answer: WrongAnswer, confirmed: Map<string, MediaReference>): boolean {
  const fix = confirmed.get(answer.linkKey);
  return fix !== undefined && (fix.id !== answer.reference.id || fix.type !== answer.reference.type);
}

/**
 * Votes on movie cards and the owner's /wrong list. Register before the media handler, which would
 * otherwise treat /wrong as a search request.
 */
export function registerFeedback(bot: Bot, votes: AnswerVotes, languageOf: (ctx: Context) => Language): void {
  bot.callbackQuery(VOTE_DATA, async ctx => {
    const language = languageOf(ctx);
    const t = messages[language];
    const [, token, vote] = ctx.match;
    if (!token || (vote !== "up" && vote !== "down")) return void await ctx.answerCallbackQuery();
    let recorded: boolean;
    try { recorded = votes.vote(token, ctx.from.id, vote); }
    catch (error) {
      console.error("Vote could not be recorded", { reason: error instanceof Error ? error.message.slice(0, 150) : "unknown error" });
      return void await ctx.answerCallbackQuery(t.somethingWrong);
    }
    // A card the database does not have, as after restoring an older backup.
    if (!recorded) return void await ctx.answerCallbackQuery();
    await ctx.answerCallbackQuery(vote === "up" ? t.voteThanksRight : t.voteThanksWrong);
    // Telegram refuses an edit that changes nothing, as when the same button is tapped twice.
    await ctx.editMessageReplyMarkup({ reply_markup: voteKeyboard(token, language, vote) }).catch(() => {});
  });

  bot.command("wrong", async ctx => {
    const t = messages[languageOf(ctx)];
    if (!isAdmin(ctx)) return void await ctx.reply(t.ownerOnly);
    const confirmed = await confirmedLinks();
    const open = votes.wrongAnswers().filter(answer => !corrected(answer, confirmed));
    await ctx.reply(formatWrongAnswers(open, t), { link_preview_options: { is_disabled: true } });
  });
}
