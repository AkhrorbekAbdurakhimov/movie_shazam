import type { Identification } from "./identify.js";

export function canPublishIdentification(result: Identification): boolean {
  return !result.tentative && result.identified && result.candidates.length > 0 && result.candidates[0]!.confidence >= 0.75;
}
