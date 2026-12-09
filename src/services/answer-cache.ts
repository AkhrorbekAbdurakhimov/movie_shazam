import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { linkKey } from "./media.js";

const DAY_MS = 24 * 60 * 60 * 1000;

const reference = z.object({
  id: z.number().int().positive(), type: z.enum(["movie", "tv"]),
  episode: z.object({ name: z.string(), season: z.number().int(), number: z.number().int(), year: z.number().int() }).optional(),
});

/**
 * What a later reply needs: the TMDB reference, with any episode, and the evidence the original
 * reply quoted. Owner-confirmed links are not stored: the registry is read on every request.
 */
const answerSchema = z.discriminatedUnion("source", [
  z.object({ source: z.literal("caption"), reference }),
  z.object({ source: z.literal("web"), reference, line: z.string(), hosts: z.array(z.string()) }),
  z.object({ source: z.literal("subtitle"), reference, matchedQuotes: z.array(z.string()) }),
  z.object({ source: z.literal("vision"), reference, alternatives: z.array(z.string()) }),
]);
export type CachedAnswer = z.infer<typeof answerSchema>;

function failure(error: unknown): string {
  return error instanceof z.ZodError ? "invalid answer" : error instanceof Error ? error.message.slice(0, 150) : "unknown error";
}

/**
 * Answers delivered for video links, shared by everyone who sends the same link: a viral reel
 * is answered again with one TMDB request, and no download, AI request or Cloud Vision unit.
 * Only delivered answers are stored, never misses or errors. Each expires `days` days after
 * it was delivered, so a wrong answer is not repeated forever; 0 days turns the cache off.
 * The cache only saves work: a failure to read or write it never fails a request.
 */
export class AnswerCache {
  constructor(private readonly db: DatabaseSync, readonly days: number) {
    db.exec(`CREATE TABLE IF NOT EXISTS answer_cache (
      link_key TEXT PRIMARY KEY, answer TEXT NOT NULL, answered_at TEXT NOT NULL)`);
  }

  /** The answer delivered for this link in the last `days` days, or null. */
  get(url: string, now = new Date()): CachedAnswer | null {
    const key = linkKey(url);
    if (!key || !this.days) return null;
    try {
      const row = this.db.prepare("SELECT answer FROM answer_cache WHERE link_key = ? AND answered_at >= ?")
        .get(key, this.cutoff(now)) as { answer: string } | undefined;
      return row ? answerSchema.parse(JSON.parse(row.answer)) : null;
    } catch (error) {
      console.warn("Answer cache unreadable; answering this link from scratch.", { reason: failure(error) });
      return null;
    }
  }

  /** Remember an answer the user received, replacing any older answer for the link. */
  put(url: string, answer: CachedAnswer, now = new Date()): void {
    const key = linkKey(url);
    if (!key || !this.days) return;
    try {
      const stored = JSON.stringify(answerSchema.parse(answer));
      this.db.prepare("DELETE FROM answer_cache WHERE answered_at < ?").run(this.cutoff(now));
      this.db.prepare("INSERT OR REPLACE INTO answer_cache (link_key, answer, answered_at) VALUES (?, ?, ?)").run(key, stored, now.toISOString());
    } catch (error) {
      console.warn("Answer cache unavailable; the answer was delivered but not cached.", { reason: failure(error) });
    }
  }

  /** Answers delivered before this moment have expired. */
  private cutoff(now: Date): string {
    return new Date(Math.max(0, now.getTime() - this.days * DAY_MS)).toISOString();
  }
}
