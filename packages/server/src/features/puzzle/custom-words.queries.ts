import type { Kysely } from 'kysely';
import type { Database } from '../../db/schema.js';

/**
 * Return all blocked words from the database.
 */
export async function getBlockedWords(db: Kysely<Database>): Promise<string[]> {
  const rows = await db.selectFrom('blocked_words').select('word').orderBy('word', 'asc').execute();
  return rows.map((r) => r.word);
}

/**
 * Return all admin-accepted custom words from `word_decisions`.
 * Executes in a single round-trip and gracefully returns `[]` if the table has not been migrated yet.
 */
export async function getAcceptedCustomWords(db: Kysely<Database>): Promise<string[]> {
  try {
    const rows = await db
      .selectFrom('word_decisions')
      .select('word')
      .where('decision', '=', 'accepted')
      .orderBy('word', 'asc')
      .execute();

    return rows.map((r) => r.word);
  } catch (err: unknown) {
    if (err instanceof Error && /no such table:.*word_decisions/i.test(err.message)) {
      return [];
    }
    throw err;
  }
}

/**
 * Load blocked words and accepted custom words in a single parallel wave.
 */
export async function getWordlistsConfig(
  db: Kysely<Database>,
): Promise<{ blockedWords: string[]; extraWords: string[] }> {
  const [blockedWords, extraWords] = await Promise.all([
    getBlockedWords(db),
    getAcceptedCustomWords(db),
  ]);
  return { blockedWords, extraWords };
}
