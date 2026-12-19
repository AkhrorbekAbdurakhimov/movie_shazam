import { config } from "../config.js";
import { askAgain, secondOpinion, type FrameImage, type Identification } from "./identify.js";
import { findMedia, type MediaReference } from "./tmdb.js";

/**
 * How an AI answer was confirmed, with the second answers asked for it. A model rates its own answers:
 * on two reels it didn't know (2026-12-19), Gemini 3 Flash named a famous film at 0.95 or more, a
 * different one on each of four tries, while Flash-Lite said it was not sure. So an AI answer is shown
 * only once a second answer names the same TMDB title.
 */
export type Confirmation = {
  /** What named the same film, or null: nothing did, and the answer is not shown. */
  by: "other model" | "second try" | "local model" | null;
  /** The other model's answer, when it gave one. */
  other?: Identification;
  /** The same model's second answer, when it was asked again. */
  retry?: Identification;
};

/**
 * Confirm an AI answer whose top candidate TMDB matched to `reference`:
 * - the other model, asked at the same time, names the same film; or
 * - it is not sure or gave no answer, and the same model names the same film again on a second try.
 * The other model naming another film just as surely contradicts the answer: it is not asked again.
 * With `secondTry: false` only the other model can confirm, as when the post's caption contradicts the
 * answer: a model can repeat a look-alike, but a look-alike differs from model to model.
 */
export async function confirmAnswer(frames: FrameImage[], hint: string | undefined, answer: Identification,
  reference: MediaReference, { secondTry = true }: { secondTry?: boolean } = {}): Promise<Confirmation> {
  if (answer.confirmedBy) return { by: "local model" };
  const other = await (answer.otherOpinion ?? secondOpinion(frames, hint, answer.model));
  const verdict = await compare(other, reference);
  if (verdict === "same") return { by: "other model", other };
  if (verdict === "different" || !secondTry) return { by: null, other };
  const retry = await askAgain(frames, hint, answer.model);
  return { by: (await compare(retry, reference)) === "same" ? "second try" : null, other, retry };
}

/**
 * Whether a second answer names the same TMDB title, another one, or is not sure enough to say:
 * it counts when it is as sure as an answer shown on its own.
 */
async function compare(opinion: Identification | undefined, reference: MediaReference): Promise<"same" | "different" | "unsure"> {
  const top = opinion?.identified ? opinion.candidates[0] : undefined;
  if (!top || top.confidence < Math.max(0.9, config.geminiOnlyMinConfidence)) return "unsure";
  try {
    const found = await findMedia(top.title, top.year);
    return found?.id === reference.id && found.type === reference.type ? "same" : "different";
  } catch { return "unsure"; } // TMDB unreachable: there is nothing to compare.
}

/** A second answer, for the log. */
export function describeOpinion(opinion: Identification | undefined): string {
  if (!opinion) return "none";
  const top = opinion.identified ? opinion.candidates[0] : undefined;
  return top ? `${opinion.model}: ${top.title} (${top.year}), ${top.confidence}` : `${opinion.model}: not sure`;
}
