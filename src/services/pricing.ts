import type { Charge } from "./ledger.js";

/** A pack of searches sold for Telegram Stars (currency "XTR"). */
export interface CreditPack { credits: number; stars: number }

/** Parse "10:30,50:120" (credits:stars pairs) into packs, rejecting anything ambiguous. */
export function parsePacks(value: string): CreditPack[] {
  const packs = value.split(",").map(part => part.trim()).filter(Boolean).map(part => {
    const match = part.match(/^(\d{1,4}):(\d{1,5})$/);
    const credits = Number(match?.[1]);
    const stars = Number(match?.[2]);
    if (!match || credits < 1 || stars < 1 || stars > 10_000) {
      throw new Error(`CREDIT_PACKS entry "${part}" must be credits:stars, for example 10:30`);
    }
    return { credits, stars };
  });
  if (!packs.length) throw new Error("CREDIT_PACKS must list at least one pack, for example 10:30");
  if (new Set(packs.map(pack => pack.credits)).size !== packs.length) throw new Error("CREDIT_PACKS must not repeat a credit count");
  return packs;
}

export function invoicePayload(pack: CreditPack): string {
  return `credits:${pack.credits}:${pack.stars}`;
}

/** Credits bought by a completed payment. The pack was checked at pre-checkout. */
export function purchasedCredits(payload: string): number | undefined {
  const credits = Number(payload.match(/^credits:(\d{1,4}):\d{1,5}$/)?.[1]);
  return credits > 0 ? credits : undefined;
}

/** Why a checkout must be declined, or undefined when it matches a pack still on sale. */
export function checkoutProblem(query: { currency: string; total_amount: number; invoice_payload: string }, packs: CreditPack[]): string | undefined {
  const match = query.invoice_payload.match(/^credits:(\d+):(\d+)$/);
  const pack = match && packs.find(pack => pack.credits === Number(match[1]) && pack.stars === Number(match[2]));
  return query.currency === "XTR" && pack && pack.stars === query.total_amount ? undefined : "This offer has changed. Please tap /buy again.";
}

export function packLabel(pack: CreditPack): string {
  return `${pack.credits} searches · ${pack.stars} ⭐`;
}

export const BUY_TEXT = "Choose a pack. A search is used only when I find the movie, and paid searches never expire.";

export function paywallText(freeSearches: number): string {
  return `🎟 You've used your ${freeSearches} free searches.\n\nBuy more with Telegram Stars. A search is used only when I find the movie, and paid searches never expire.`;
}

/** The balance line added under an answer, after the search was charged. */
export function balanceFooter(charge: Pick<Charge, "kind" | "freeLeft" | "credits">): string {
  if (charge.kind === "unlimited") return "";
  if (charge.kind === "credit") return `\n\n💳 Searches left: ${charge.credits}`;
  if (charge.freeLeft > 0) return `\n\n🎁 Free searches left: ${charge.freeLeft}`;
  return charge.credits > 0
    ? `\n\n🎁 Free searches used up · 💳 ${charge.credits} paid searches left`
    : "\n\n🎁 That was your last free search. Tap /buy for more.";
}

export function termsText(freeSearches: number): string {
  return [
    "📄 Terms",
    "",
    `• Everyone gets ${freeSearches} free searches. After that, searches are sold in packs for Telegram Stars.`,
    "• A search is used only when the bot shows a movie or series card. If it can't identify a clip, nothing is used.",
    "• Answers come from public sources and AI models and can be wrong. Check the details before relying on them.",
    "• Paid searches never expire. For refunds or payment problems, use /paysupport.",
  ].join("\n");
}
