import { InlineKeyboard, type Bot, type Context } from "grammy";
import { config } from "./config.js";
import { messages, type Language, type Messages } from "./i18n.js";
import type { Ledger } from "./services/ledger.js";
import { checkoutProblem, invoicePayload, purchasedCredits, type CreditPack } from "./services/pricing.js";
import type { AnswerVotes, VoteStats } from "./services/votes.js";

export function packKeyboard(packs: CreditPack[], language: Language): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  for (const pack of packs) keyboard.text(messages[language].packLabel(pack.credits, pack.stars), `buy:${pack.credits}`).row();
  return keyboard;
}

export const isAdmin = (ctx: Context) => Boolean(ctx.from && config.adminUserIds.has(ctx.from.id));

const percent = (part: number, whole: number) => (whole ? Math.round(part / whole * 100) : 0);

/** The /stats lines on 👍/👎 votes: in all, then the share right for each source that has votes. */
function voteLines(stats: VoteStats, t: Messages): string[] {
  if (!stats.up && !stats.down) return [t.statsNoVotes];
  return [t.statsVotes(stats.up, stats.down, percent(stats.up, stats.up + stats.down)),
    ...stats.sources.map(({ source, up, down }) => t.statsSourceVotes(source, up, up + down, percent(up, up + down)))];
}

/**
 * Telegram Stars payments for search packs. Telegram requires Stars for digital goods sold
 * in bots, and a /paysupport command for payment questions. Register these before the
 * media handler so that commands are not treated as search requests. `languageOf` gives the
 * language to answer each update in; `votes` adds the answers' 👍/👎 votes to /stats.
 */
export function registerPayments(bot: Bot, ledger: Ledger, languageOf: (ctx: Context) => Language, votes: AnswerVotes): void {
  const packs = config.creditPacks;
  const text = (ctx: Context) => messages[languageOf(ctx)];

  bot.command("buy", ctx => {
    const language = languageOf(ctx);
    return ctx.reply(messages[language].buy, { reply_markup: packKeyboard(packs, language) });
  });

  bot.callbackQuery(/^buy:(\d+)$/, async ctx => {
    await ctx.answerCallbackQuery();
    const t = text(ctx);
    const pack = packs.find(pack => pack.credits === Number(ctx.match[1]));
    if (!pack) return void await ctx.reply(t.packGone);
    await ctx.replyWithInvoice(t.invoiceTitle(pack.credits), t.invoiceDescription,
      invoicePayload(pack), "XTR", [{ label: t.invoiceLabel(pack.credits), amount: pack.stars }]);
  });

  // Telegram waits at most 10 seconds for this answer before cancelling the payment.
  bot.on("pre_checkout_query", ctx => {
    const problem = checkoutProblem(ctx.preCheckoutQuery, packs, languageOf(ctx));
    return problem ? ctx.answerPreCheckoutQuery(false, problem) : ctx.answerPreCheckoutQuery(true);
  });

  bot.on("message:successful_payment", async ctx => {
    const t = text(ctx);
    const payment = ctx.message.successful_payment;
    const credits = purchasedCredits(payment.invoice_payload);
    const userId = ctx.from?.id;
    if (payment.currency !== "XTR" || !credits || !userId) {
      console.error("Unmatched Stars payment", { charge: payment.telegram_payment_charge_id });
      await ctx.reply(t.paymentUnmatched(payment.telegram_payment_charge_id));
      return;
    }
    const result = ledger.addPurchase(payment.telegram_payment_charge_id, { userId, credits, stars: payment.total_amount });
    console.log("Stars payment", { user: userId, credits, stars: payment.total_amount, charge: payment.telegram_payment_charge_id, added: result.added });
    await ctx.reply(result.added ? t.paymentReceived(credits, result.credits, payment.telegram_payment_charge_id) : t.paymentDuplicate);
  });

  bot.command("balance", async ctx => {
    if (!ctx.from) return;
    const t = text(ctx);
    const { freeLeft, credits, unlimited } = ledger.allowance(ctx.from.id);
    // The user id helps with support requests, and lets the owner find their own id.
    await ctx.reply((unlimited ? t.balanceUnlimited : t.balance(freeLeft, credits)) + `\n\n${t.userId(ctx.from.id)}`);
  });

  bot.command("terms", ctx => ctx.reply(text(ctx).terms(ledger.freeSearches)));

  bot.command("paysupport", ctx => {
    const t = text(ctx);
    return ctx.reply(config.supportContact ? t.paySupport(config.supportContact) : t.paySupportOwner);
  });

  bot.command("refund", async ctx => {
    const t = text(ctx);
    if (!isAdmin(ctx)) return void await ctx.reply(t.ownerOnly);
    const chargeId = ctx.match.trim();
    const payment = chargeId ? ledger.payment(chargeId) : undefined;
    if (!payment) return void await ctx.reply(t.refundUsage);
    if (payment.refunded) return void await ctx.reply(t.refundDuplicate);
    await ctx.api.refundStarPayment(payment.userId, chargeId);
    const removed = ledger.markRefunded(chargeId);
    console.log("Stars refund", { user: payment.userId, stars: payment.stars, charge: chargeId, removed });
    await ctx.reply(t.refunded(payment.stars, payment.userId, removed, payment.credits));
  });

  bot.command("stats", async ctx => {
    const t = text(ctx);
    if (!isAdmin(ctx)) return void await ctx.reply(t.ownerOnly);
    const stats = ledger.stats();
    const searches = stats.answered + stats.missed;
    await ctx.reply([
      t.statsUsers(stats.users),
      t.statsSearches(searches, stats.answered, percent(stats.answered, searches)),
      t.statsErrors(stats.errors),
      t.statsAnswers(stats.free, stats.paid),
      t.statsPayments(stats.payments, stats.stars, stats.refunds),
      ...voteLines(votes.stats(), t),
    ].join("\n"));
  });
}
