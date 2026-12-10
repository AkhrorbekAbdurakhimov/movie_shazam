import type { DatabaseSync } from "node:sqlite";
import { isLanguage, languageFromTelegram, type Language } from "../i18n.js";

/**
 * The language each user picked with /language, kept in the ledger's SQLite file. A user who
 * never picked one is answered in their Telegram app's language, and follows it if it changes.
 */
export class UserLanguages {
  constructor(private readonly db: DatabaseSync) {
    db.exec(`CREATE TABLE IF NOT EXISTS user_languages (
      user_id INTEGER PRIMARY KEY, language TEXT NOT NULL, chosen_at TEXT NOT NULL)`);
  }

  /** The language the user picked, or undefined if they never picked a supported one. */
  chosen(userId: number): Language | undefined {
    const row = this.db.prepare("SELECT language FROM user_languages WHERE user_id = ?").get(userId) as { language: string } | undefined;
    const language = row?.language;
    return isLanguage(language) ? language : undefined;
  }

  choose(userId: number, language: Language, now = new Date()): void {
    this.db.prepare("INSERT OR REPLACE INTO user_languages (user_id, language, chosen_at) VALUES (?, ?, ?)").run(userId, language, now.toISOString());
  }

  /**
   * The language to answer this Telegram user in. A failure to read the choice falls back to
   * the app's language: it never fails a request.
   */
  forUser(user: { id: number; language_code?: string } | undefined): Language {
    if (!user) return "en";
    try { return this.chosen(user.id) ?? languageFromTelegram(user.language_code); }
    catch (error) {
      console.warn("Language choice unreadable; using the Telegram app's language.", { reason: error instanceof Error ? error.message.slice(0, 150) : "unknown error" });
      return languageFromTelegram(user.language_code);
    }
  }
}
