import { InlineKeyboard, type Bot, type Context } from "grammy";
import { config } from "./config.js";
import type { Ledger } from "./services/ledger.js";
import { BUY_TEXT, checkoutProblem, invoicePayload, packLabel, purchasedCredits, termsText, type CreditPack } from "./services/pricing.js";

export function packKeyboard(packs: CreditPack[]): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  for (const pack of packs) keyboard.text(packLabel(pack), `buy:${pack.credits}`).row();
  return keyboard;
}

const isAdmin = (ctx: Context) => Boolean(ctx.from && config.adminUserIds.has(ctx.from.id));

/**
 * Telegram Stars payments for search packs. Telegram requires Stars for digital goods sold
 * in bots, and a /paysupport command for payment questions. Register these before the
 * media handler so that commands are not treated as search requests.
 */
export function registerPayments(bot: Bot, ledger: Ledger): void {
  const packs = config.creditPacks;

  bot.command("buy", ctx => ctx.reply(BUY_TEXT, { reply_markup: packKeyboard(packs) }));

  bot.callbackQuery(/^buy:(\d+)$/, async ctx => {
    await ctx.answerCallbackQuery();
    const pack = packs.find(pack => pack.credits === Number(ctx.match[1]));
    if (!pack) return void await ctx.reply("This pack is no longer on sale. Tap /buy to see the current packs.");
    await ctx.replyWithInvoice(`${pack.credits} movie searches`, "A search is used only when the bot finds the movie. Paid searches never expire.",
      invoicePayload(pack), "XTR", [{ label: `${pack.credits} searches`, amount: pack.stars }]);
  });

  // Telegram waits at most 10 seconds for this answer before cancelling the payment.
  bot.on("pre_checkout_query", ctx => {
    const problem = checkoutProblem(ctx.preCheckoutQuery, packs);
    return problem ? ctx.answerPreCheckoutQuery(false, problem) : ctx.answerPreCheckoutQuery(true);
  });

  bot.on("message:successful_payment", async ctx => {
    const payment = ctx.message.successful_payment;
    const credits = purchasedCredits(payment.invoice_payload);
    const userId = ctx.from?.id;
    if (payment.currency !== "XTR" || !credits || !userId) {
      console.error("Unmatched Stars payment", { charge: payment.telegram_payment_charge_id });
      await ctx.reply(`I received your payment but couldn't match it to a pack. Please use /paysupport and quote this receipt: ${payment.telegram_payment_charge_id}`);
      return;
    }
    const result = ledger.addPurchase(payment.telegram_payment_charge_id, { userId, credits, stars: payment.total_amount });
    console.log("Stars payment", { user: userId, credits, stars: payment.total_amount, charge: payment.telegram_payment_charge_id, added: result.added });
    await ctx.reply(result.added
      ? `✅ Payment received: +${credits} searches. You now have ${result.credits} paid searches.\n\nReceipt: ${payment.telegram_payment_charge_id}`
      : "This payment was already added to your balance.");
  });

  bot.command("balance", async ctx => {
    if (!ctx.from) return;
    const { freeLeft, credits, unlimited } = ledger.allowance(ctx.from.id);
    // The user id helps with support requests, and lets the owner find their own id.
    await ctx.reply((unlimited ? "You have unlimited searches as the bot owner."
      : `🎁 Free searches left: ${freeLeft}\n💳 Paid searches: ${credits}\n\nA search is used only when I find the movie. Tap /buy for more.`) +
      `\n\nYour user id: ${ctx.from.id}`);
  });

  bot.command("terms", ctx => ctx.reply(termsText(ledger.freeSearches)));

  bot.command("paysupport", ctx => ctx.reply(config.supportContact
    ? `Payment problem? Contact ${config.supportContact} with your receipt (shown after payment) and the amount. Refunds are returned as Stars.`
    : "Payment problem? Contact the bot owner with your receipt (shown after payment) and the amount. Refunds are returned as Stars."));

  bot.command("refund", async ctx => {
    if (!isAdmin(ctx)) return void await ctx.reply("This command is for the bot owner.");
    const chargeId = ctx.match.trim();
    const payment = chargeId ? ledger.payment(chargeId) : undefined;
    if (!payment) return void await ctx.reply("Usage: /refund RECEIPT. No payment with that receipt was found.");
    if (payment.refunded) return void await ctx.reply("That payment was already refunded.");
    await ctx.api.refundStarPayment(payment.userId, chargeId);
    const removed = ledger.markRefunded(chargeId);
    console.log("Stars refund", { user: payment.userId, stars: payment.stars, charge: chargeId, removed });
    await ctx.reply(`Refunded ${payment.stars} ⭐ to user ${payment.userId}. Removed ${removed} of ${payment.credits} unused searches.`);
  });

  bot.command("stats", async ctx => {
    if (!isAdmin(ctx)) return void await ctx.reply("This command is for the bot owner.");
    const stats = ledger.stats();
    const searches = stats.answered + stats.missed;
    await ctx.reply([
      `👥 Users: ${stats.users}`,
      `🔎 Searches: ${searches}, found ${stats.answered} (${searches ? Math.round(stats.answered / searches * 100) : 0}%)`,
      `⚠️ Errors: ${stats.errors}`,
      `🎁 Free answers: ${stats.free} · 💳 Paid answers: ${stats.paid}`,
      `⭐ Payments: ${stats.payments} (${stats.stars} Stars) · Refunds: ${stats.refunds}`,
    ].join("\n"));
  });
}
