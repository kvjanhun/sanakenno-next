import type { Kysely } from 'kysely';
import type { Database } from '../../db/schema.js';

function normalizeKey(letters: string): string {
  const chars = Array.from(letters.toLowerCase().replace(/[^a-zåäö]/g, ''));
  return Array.from(new Set(chars)).sort().join('');
}

/**
 * Recompute `combinations.in_rotation` for a single normalized 7-letter key based on
 * whether any currently active puzzle uses that letter set.
 */
export async function syncCombinationRotationFlag(
  db: Kysely<Database>,
  lettersKey: string,
): Promise<void> {
  const targetKey = normalizeKey(lettersKey);
  if (!targetKey) return;

  const activeRows = await db
    .selectFrom('puzzles')
    .select('letters')
    .where('is_active', '=', 1)
    .execute();

  const isInRotation = activeRows.some((row) => normalizeKey(row.letters) === targetKey) ? 1 : 0;

  await db
    .updateTable('combinations')
    .set({ in_rotation: isInRotation })
    .where('letters', '=', targetKey)
    .execute();
}
