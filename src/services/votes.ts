import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { AnswerSource } from "./ledger.js";
import type { MediaReference } from "./tmdb.js";

export type Vote = "up" | "down";

/** A movie card as votes refer to it: what it answered, and from where. */
export interface Card {
  source: AnswerSource;
  reference: MediaReference;
  /** The title the card showed, in the reader's language. */
  title: string;
  year?: number;
  /** linkKey() of the link searched; uploads have none. */
  linkKey?: string;
}

export interface VoteStats {
  up: number;
  down: number;
  /** Sources with at least one vote, in the order the pipeline tries them. */
  sources: Array<{ source: AnswerSource; up: number; down: number }>;
}

/** An answer to a link that users marked wrong: one entry per link and film. */
export interface WrongAnswer {
  linkKey: string;
  reference: MediaReference;
  title: string;
  year?: number;
  sources: AnswerSource[];
  /** Users whose current vote on it is 👎. */
  voters: number;
  lastVotedAt: string;
}

/** The order the pipeline tries the sources in. */
const SOURCES: readonly AnswerSource[] = ["confirmed", "cached", "caption", "web", "subtitle", "vision"];
const bySourceOrder = (a: AnswerSource, b: AnswerSource) => SOURCES.indexOf(a) - SOURCES.indexOf(b);

function failure(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 150) : "unknown error";
}

/**
 * 👍/👎 votes on movie cards, kept in the ledger's SQLite file to measure how often answers are right.
 *
 * Telegram buttons carry at most 64 bytes, so each card is kept in `answer_cards` under a random
 * token, which its buttons carry. A card row holds the answer and, for a link, its link key, but
 * not who received it or when, and its random key keeps no order of sending: only a vote ties a
 * user to an answer. A vote is kept in `answer_votes`, one per user per card; a later tap replaces it.
 */
export class AnswerVotes {
  constructor(private readonly db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS answer_cards (
        token TEXT PRIMARY KEY, source TEXT NOT NULL, tmdb_type TEXT NOT NULL, tmdb_id INTEGER NOT NULL,
        title TEXT NOT NULL, year INTEGER, link_key TEXT) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS answer_votes (
        card TEXT NOT NULL, user_id INTEGER NOT NULL, vote TEXT NOT NULL CHECK (vote IN ('up', 'down')),
        voted_at TEXT NOT NULL, PRIMARY KEY (card, user_id));
    `);
  }

  /**
   * Keep a card that is about to be sent and return the token for its buttons. Votes only measure
   * answers: if the card can't be kept, it is sent without buttons rather than not at all.
   */
  record(card: Card): string | null {
    try {
      const token = randomBytes(9).toString("base64url");
      this.db.prepare("INSERT INTO answer_cards (token, source, tmdb_type, tmdb_id, title, year, link_key) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(token, card.source, card.reference.type, card.reference.id, card.title, card.year ?? null, card.linkKey ?? null);
      return token;
    } catch (error) {
      console.warn("Answer votes unavailable; the card is sent without vote buttons.", { reason: failure(error) });
      return null;
    }
  }

  /** Record a user's vote on a card, replacing their earlier one. False when no card has this token. */
  vote(token: string, userId: number, vote: Vote, now = new Date()): boolean {
    const { changes } = this.db.prepare(`
      INSERT INTO answer_votes (card, user_id, vote, voted_at) SELECT token, ?, ?, ? FROM answer_cards WHERE token = ?
      ON CONFLICT (card, user_id) DO UPDATE SET vote = excluded.vote, voted_at = excluded.voted_at`)
      .run(userId, vote, now.toISOString(), token);
    return Number(changes) > 0;
  }

  stats(): VoteStats {
    const rows = this.db.prepare(`
      SELECT c.source AS source, SUM(v.vote = 'up') AS up, SUM(v.vote = 'down') AS down
      FROM answer_votes v JOIN answer_cards c ON c.token = v.card GROUP BY c.source`).all() as Array<{ source: AnswerSource; up: number; down: number }>;
    const sources = rows.map(row => ({ source: row.source, up: Number(row.up), down: Number(row.down) }))
      .sort((a, b) => bySourceOrder(a.source, b.source));
    return { up: sources.reduce((sum, row) => sum + row.up, 0), down: sources.reduce((sum, row) => sum + row.down, 0), sources };
  }

  /** Answers to links with a 👎 vote, newest vote first. A vote changed to 👍 no longer counts. */
  wrongAnswers(): WrongAnswer[] {
    const rows = this.db.prepare(`
      SELECT c.link_key AS linkKey, c.tmdb_type AS type, c.tmdb_id AS id, MIN(c.title) AS title, MAX(c.year) AS year,
        GROUP_CONCAT(DISTINCT c.source) AS sources, COUNT(DISTINCT v.user_id) AS voters, MAX(v.voted_at) AS lastVotedAt
      FROM answer_votes v JOIN answer_cards c ON c.token = v.card
      WHERE v.vote = 'down' AND c.link_key IS NOT NULL
      GROUP BY c.link_key, c.tmdb_type, c.tmdb_id
      ORDER BY lastVotedAt DESC`).all() as Array<{ linkKey: string; type: MediaReference["type"]; id: number; title: string;
        year: number | null; sources: string; voters: number; lastVotedAt: string }>;
    return rows.map(row => ({
      linkKey: row.linkKey, reference: { id: row.id, type: row.type }, title: row.title, ...(row.year ? { year: row.year } : {}),
      sources: (row.sources.split(",") as AnswerSource[]).sort(bySourceOrder), voters: Number(row.voters), lastVotedAt: row.lastVotedAt,
    }));
  }
}
