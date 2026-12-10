import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

/** Drives the real bot handlers with simulated updates; every Telegram API call is intercepted. */
test("Telegram Stars purchase flow", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "movie-shazam-payments-"));
  const originalEnv = { ...process.env };
  Object.assign(process.env, {
    TELEGRAM_BOT_TOKEN: "123:TEST", FREE_SEARCHES: "0", CREDIT_PACKS: "10:30,50:120",
    ADMIN_USER_IDS: "7", SUPPORT_CONTACT: "@help_desk", DATABASE_PATH: path.join(dir, "bot.sqlite"),
  });
  const { bot, ledger } = await import("../bot.js");
  const calls: Array<{ method: string; payload: any }> = [];
  bot.botInfo = { id: 1, is_bot: true, first_name: "Test", username: "test_bot" } as typeof bot.botInfo;
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload });
    const result = method.startsWith("send") ? { message_id: calls.length, date: 0, chat: { id: 1001, type: "private" } } : true;
    return { ok: true, result } as any;
  });
  const user = (id: number) => ({ id, is_bot: false, first_name: "User" });
  const chat = { id: 1001, type: "private" as const, first_name: "User" };
  let updateId = 0;
  const command = (text: string, from = 1001) => bot.handleUpdate({ update_id: ++updateId, message: {
    message_id: updateId, date: 0, chat, from: user(from), text, entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0]!.length }],
  } } as any);
  const last = (method: string) => calls.filter(call => call.method === method).at(-1)?.payload;
  const waitFor = async (method: string) => {
    for (let i = 0; i < 100 && !last(method); i++) await new Promise(resolve => setTimeout(resolve, 10));
    return last(method);
  };
  const payment = { currency: "XTR", total_amount: 30, invoice_payload: "credits:10:30", telegram_payment_charge_id: "tg-charge-1", provider_payment_charge_id: "" };
  const pay = () => bot.handleUpdate({ update_id: ++updateId, message: { message_id: updateId, date: 0, chat, from: user(1001), successful_payment: payment } } as any);

  try {
    await t.test("a user without searches gets the packs instead of a download", async () => {
      calls.length = 0;
      await bot.handleUpdate({ update_id: ++updateId, message: { message_id: updateId, date: 0, chat, from: user(1001),
        photo: [{ file_id: "photo", file_unique_id: "photo", width: 100, height: 100, file_size: 1000 }] } } as any);
      const reply = await waitFor("sendMessage");
      assert.match(reply.text, /used your 0 free searches/);
      assert.deepEqual(reply.reply_markup.inline_keyboard.flat().map((button: any) => [button.text, button.callback_data]),
        [["10 searches · 30 ⭐", "buy:10"], ["50 searches · 120 ⭐", "buy:50"]]);
      assert.ok(!calls.some(call => call.method === "getFile"), "nothing is downloaded");
    });

    await t.test("a pack button sends a Stars invoice", async () => {
      calls.length = 0;
      await bot.handleUpdate({ update_id: ++updateId, callback_query: { id: "cb", from: user(1001), chat_instance: "c", data: "buy:10",
        message: { message_id: 1, date: 0, chat } } } as any);
      const invoice = last("sendInvoice");
      assert.deepEqual([invoice.currency, invoice.payload, invoice.prices], ["XTR", "credits:10:30", [{ label: "10 searches", amount: 30 }]]);
      assert.ok(last("answerCallbackQuery"));
    });

    await t.test("checkout is confirmed only for a pack still on sale", async () => {
      const checkout = (total_amount: number) => bot.handleUpdate({ update_id: ++updateId, pre_checkout_query: {
        id: `pc${updateId}`, from: user(1001), currency: "XTR", total_amount, invoice_payload: "credits:10:30" } } as any);
      await checkout(30);
      assert.equal(last("answerPreCheckoutQuery").ok, true);
      await checkout(5);
      assert.deepEqual([last("answerPreCheckoutQuery").ok, last("answerPreCheckoutQuery").error_message], [false, "This offer has changed. Please tap /buy again."]);
    });

    await t.test("a payment adds credits once and sends a receipt", async () => {
      await pay();
      assert.match(last("sendMessage").text, /\+10 searches.*\n\nReceipt: tg-charge-1/s);
      await pay();
      assert.match(last("sendMessage").text, /already added/);
      assert.equal(ledger.allowance(1001).credits, 10);
      await command("/balance");
      assert.match(last("sendMessage").text, /Paid searches: 10[\s\S]*Your user id: 1001/);
    });

    await t.test("only the owner can refund, and the refund goes through Telegram", async () => {
      await command("/refund tg-charge-1");
      assert.match(last("sendMessage").text, /for the bot owner/);
      assert.equal(last("refundStarPayment"), undefined);
      await command("/refund tg-charge-1", 7);
      assert.deepEqual(last("refundStarPayment"), { user_id: 1001, telegram_payment_charge_id: "tg-charge-1" });
      assert.match(last("sendMessage").text, /Refunded 30 ⭐ to user 1001\. Removed 10 unused searches of the 10 bought\./);
      assert.equal(ledger.allowance(1001).credits, 0);
      await command("/stats", 7);
      assert.match(last("sendMessage").text, /Payments: 0 \(0 Stars\) · Refunds: 1/);
    });

    await t.test("support and terms are available to everyone", async () => {
      await command("/paysupport");
      assert.match(last("sendMessage").text, /@help_desk/);
      await command("/terms");
      assert.match(last("sendMessage").text, /Everyone gets 0 free searches/);
    });
  } finally {
    ledger.close();
    for (const key of Object.keys(process.env)) if (!(key in originalEnv)) delete process.env[key];
    Object.assign(process.env, originalEnv);
    await rm(dir, { recursive: true, force: true });
  }
});
