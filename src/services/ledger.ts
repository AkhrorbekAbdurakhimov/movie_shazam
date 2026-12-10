import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Language } from "../i18n.js";
import { balanceFooter } from "./pricing.js";

/** Where a delivered answer came from; misses and errors are never charged. */
export type AnswerSource = "confirmed" | "cached" | "caption" | "web" | "subtitle" | "vision";
export type ChargeKind = "free" | "credit" | "unlimited";
export interface Allowance { freeLeft: number; credits: number; unlimited: boolean }
export interface Charge extends Allowance { searchId: number; userId: number; kind: ChargeKind }
export interface Purchase { userId: number; credits: number; stars: number }
export interface PaymentRecord extends Purchase { refunded: boolean }
export interface LedgerStats { users: number; answered: number; missed: number; errors: number; free: number; paid: number; payments: number; stars: number; refunds: number }

const now = () => new Date().toISOString();

/**
 * Per-user search allowance: free searches first, then paid credits. A search is charged
 * only for a delivered movie card, and each Stars payment is recorded once by Telegram's
 * charge id, so a repeated update can never add credits twice.
 */
export class Ledger {
  constructor(private readonly db: DatabaseSync, readonly freeSearches: number, private readonly admins: ReadonlySet<number> = new Set()) {
    db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS users (
        user_id INTEGER PRIMARY KEY, free_used INTEGER NOT NULL DEFAULT 0,
        credits INTEGER NOT NULL DEFAULT 0 CHECK (credits >= 0), created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS payments (
        charge_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, credits INTEGER NOT NULL,
        stars INTEGER NOT NULL, paid_at TEXT NOT NULL, refunded_at TEXT);
      CREATE TABLE IF NOT EXISTS searches (
        id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, at TEXT NOT NULL,
        outcome TEXT NOT NULL, charged TEXT NOT NULL);
    `);
  }

  close(): void {
    this.db.close();
  }

  private transaction<T>(work: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private ensureUser(userId: number): void {
    this.db.prepare("INSERT OR IGNORE INTO users (user_id, created_at) VALUES (?, ?)").run(userId, now());
  }

  allowance(userId: number): Allowance {
    const row = this.db.prepare("SELECT free_used, credits FROM users WHERE user_id = ?").get(userId) as { free_used: number; credits: number } | undefined;
    return { freeLeft: Math.max(0, this.freeSearches - (row?.free_used ?? 0)), credits: row?.credits ?? 0, unlimited: this.admins.has(userId) };
  }

  canSearch(userId: number): boolean {
    const { freeLeft, credits, unlimited } = this.allowance(userId);
    return unlimited || freeLeft > 0 || credits > 0;
  }

  /** Use one search for an answer the user is about to receive: free searches first, then credits. */
  charge(userId: number, source: AnswerSource): Charge {
    return this.transaction(() => {
      this.ensureUser(userId);
      const before = this.allowance(userId);
      let kind: ChargeKind;
      if (before.unlimited) kind = "unlimited";
      else if (before.freeLeft > 0) {
        kind = "free";
        this.db.prepare("UPDATE users SET free_used = free_used + 1 WHERE user_id = ?").run(userId);
      } else if (before.credits > 0) {
        kind = "credit";
        this.db.prepare("UPDATE users SET credits = credits - 1 WHERE user_id = ?").run(userId);
      } else throw new Error("No searches left to charge");
      const { lastInsertRowid } = this.db.prepare("INSERT INTO searches (user_id, at, outcome, charged) VALUES (?, ?, ?, ?)").run(userId, now(), source, kind);
      return { ...this.allowance(userId), searchId: Number(lastInsertRowid), userId, kind };
    });
  }

  /** Give a search back when its answer could not be delivered. */
  undo(charge: Charge): void {
    this.transaction(() => {
      if (charge.kind === "free") this.db.prepare("UPDATE users SET free_used = MAX(free_used - 1, 0) WHERE user_id = ?").run(charge.userId);
      if (charge.kind === "credit") this.db.prepare("UPDATE users SET credits = credits + 1 WHERE user_id = ?").run(charge.userId);
      this.db.prepare("UPDATE searches SET charged = 'undone' WHERE id = ?").run(charge.searchId);
    });
  }

  /** A search that ended without an answer costs nothing, but counts in /stats. */
  recordUncharged(userId: number, outcome: "miss" | "error"): void {
    this.db.prepare("INSERT INTO searches (user_id, at, outcome, charged) VALUES (?, ?, ?, 'none')").run(userId, now(), outcome);
  }

  /** Credit a Telegram Stars payment exactly once, keyed by Telegram's charge id. */
  addPurchase(chargeId: string, purchase: Purchase): { added: boolean; credits: number } {
    return this.transaction(() => {
      const { changes } = this.db.prepare("INSERT OR IGNORE INTO payments (charge_id, user_id, credits, stars, paid_at) VALUES (?, ?, ?, ?, ?)")
        .run(chargeId, purchase.userId, purchase.credits, purchase.stars, now());
      this.ensureUser(purchase.userId);
      const added = Number(changes) > 0;
      if (added) this.db.prepare("UPDATE users SET credits = credits + ? WHERE user_id = ?").run(purchase.credits, purchase.userId);
      return { added, credits: this.allowance(purchase.userId).credits };
    });
  }

  payment(chargeId: string): PaymentRecord | undefined {
    const row = this.db.prepare("SELECT user_id, credits, stars, refunded_at FROM payments WHERE charge_id = ?").get(chargeId) as
      { user_id: number; credits: number; stars: number; refunded_at: string | null } | undefined;
    return row && { userId: row.user_id, credits: row.credits, stars: row.stars, refunded: row.refunded_at !== null };
  }

  /** Record a refund Telegram has made and remove its unused credits. Returns the credits removed. */
  markRefunded(chargeId: string): number {
    return this.transaction(() => {
      const payment = this.payment(chargeId);
      if (!payment || payment.refunded) return 0;
      this.db.prepare("UPDATE payments SET refunded_at = ? WHERE charge_id = ?").run(now(), chargeId);
      const removed = Math.min(payment.credits, this.allowance(payment.userId).credits);
      this.db.prepare("UPDATE users SET credits = credits - ? WHERE user_id = ?").run(removed, payment.userId);
      return removed;
    });
  }

  stats(): LedgerStats {
    const count = (sql: string) => Number((this.db.prepare(sql).get() as { n: number | null }).n ?? 0);
    return {
      users: count("SELECT COUNT(*) AS n FROM users"),
      answered: count("SELECT COUNT(*) AS n FROM searches WHERE charged IN ('free', 'credit', 'unlimited')"),
      missed: count("SELECT COUNT(*) AS n FROM searches WHERE outcome = 'miss'"),
      errors: count("SELECT COUNT(*) AS n FROM searches WHERE outcome = 'error'"),
      free: count("SELECT COUNT(*) AS n FROM searches WHERE charged = 'free'"),
      paid: count("SELECT COUNT(*) AS n FROM searches WHERE charged = 'credit'"),
      payments: count("SELECT COUNT(*) AS n FROM payments WHERE refunded_at IS NULL"),
      stars: count("SELECT SUM(stars) AS n FROM payments WHERE refunded_at IS NULL"),
      refunds: count("SELECT COUNT(*) AS n FROM payments WHERE refunded_at IS NOT NULL"),
    };
  }
}

/** Open the SQLite file shared by the ledger, the answer cache and language choices, creating its folder if needed. */
export function openDatabase(file: string): DatabaseSync {
  if (file !== ":memory:") mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  return new DatabaseSync(file);
}

export function openLedger(file: string, freeSearches: number, admins: ReadonlySet<number>): Ledger {
  return new Ledger(openDatabase(file), freeSearches, admins);
}

/** Charge for an answer, deliver it with the new balance, and give the search back if delivery fails. */
export async function deliverAnswer(ledger: Ledger, userId: number, source: AnswerSource, send: (footer: string) => Promise<unknown>, language: Language): Promise<void> {
  const charge = ledger.charge(userId, source);
  try { await send(balanceFooter(charge, language)); }
  catch (error) {
    ledger.undo(charge);
    throw error;
  }
}
