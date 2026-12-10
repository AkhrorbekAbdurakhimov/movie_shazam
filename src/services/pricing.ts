import { messages, type Language } from "../i18n.js";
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

/** Why a checkout must be declined, in the buyer's language, or undefined when it matches a pack still on sale. */
export function checkoutProblem(query: { currency: string; total_amount: number; invoice_payload: string }, packs: CreditPack[], language: Language): string | undefined {
  const match = query.invoice_payload.match(/^credits:(\d+):(\d+)$/);
  const pack = match && packs.find(pack => pack.credits === Number(match[1]) && pack.stars === Number(match[2]));
  return query.currency === "XTR" && pack && pack.stars === query.total_amount ? undefined : messages[language].offerChanged;
}

/** The balance line added under an answer, after the search was charged. */
export function balanceFooter(charge: Pick<Charge, "kind" | "freeLeft" | "credits">, language: Language): string {
  const t = messages[language];
  if (charge.kind === "unlimited") return "";
  if (charge.kind === "credit") return `\n\n${t.footerCredits(charge.credits)}`;
  if (charge.freeLeft > 0) return `\n\n${t.footerFree(charge.freeLeft)}`;
  return `\n\n${charge.credits > 0 ? t.footerFreeUsedUp(charge.credits) : t.footerLastFree}`;
}
