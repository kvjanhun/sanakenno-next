import {
  getHelsinkiDateString,
  MIN_WORD_LENGTH,
  normalizeLettersKey,
  normalizeWord,
} from '@sanakenno/shared';
import { sql, type Kysely } from 'kysely';
import { runSingleWriteWithRetry } from '../../db/retry.js';
import type { Database } from '../../db/schema.js';
import { getAcceptedCustomWords } from './custom-words.queries.js';
import {
  getScheduledAirDateIfReached,
  isPuzzleFrozen,
  parseSqliteUtcTimestampToHelsinkiDate,
} from './puzzle-rotation.js';
import {
  buildPuzzleDataFromWords,
  computePuzzle,
  getWordlist,
  loadWordlist,
  parseComputedPuzzleData,
} from './wordlist.js';

export interface ActivePuzzleRef {
  slot: number;
  letters: string;
  center: string;
  frozen_at: string | null;
}

async function hasTable(db: Kysely<Database>, table: string): Promise<boolean> {
  const result = await sql<{ name: string }>`
    SELECT name FROM sqlite_master WHERE type = 'table' AND name = ${table}
  `.execute(db);
  return result.rows.length > 0;
}

async function readEpochDateSafe(db: Kysely<Database>): Promise<string> {
  if (!(await hasTable(db, 'config'))) return '2026-02-24';
  const row = await db
    .selectFrom('config')
    .select('value')
    .where('key', '=', 'epoch_date')
    .executeTakeFirst();
  return row?.value ?? '2026-02-24';
}

export function isWordFormableByPuzzle(word: string, letters: string, center: string): boolean {
  const centerChar = center.trim().toLowerCase();
  if (!centerChar || !word.includes(centerChar)) return false;
  const letterSet = new Set(Array.from(normalizeLettersKey(letters)));
  for (const ch of word) {
    if (!letterSet.has(ch)) return false;
  }
  return true;
}

/**
 * Lazily stamp `puzzles.frozen_at` once when an active puzzle's scheduled day has arrived.
 */
export async function stampPuzzleFrozenIfReached(
  db: Kysely<Database>,
  slot: number,
  airDate: string,
): Promise<void> {
  await runSingleWriteWithRetry(() =>
    db
      .updateTable('puzzles')
      .set({ frozen_at: airDate })
      .where('slot', '=', slot)
      .where('frozen_at', 'is', null)
      .execute(),
  );
}

/**
 * Return active puzzles that are strictly future and not yet frozen (`frozen_at IS NULL` and
 * scheduled day not yet reached in `Europe/Helsinki`).
 */
export async function listUnfrozenActivePuzzles(
  db: Kysely<Database>,
  todayHelsinki: string = getHelsinkiDateString(),
): Promise<ActivePuzzleRef[]> {
  const [rows, epochDate] = await Promise.all([
    db
      .selectFrom('puzzles')
      .select(['slot', 'letters', 'center', 'frozen_at', 'created_at'])
      .where('is_active', '=', 1)
      .orderBy('slot', 'asc')
      .execute(),
    readEpochDateSafe(db),
  ]);

  const activeSlots = rows.map((r) => Number(r.slot));
  const unfrozen: ActivePuzzleRef[] = [];

  for (const row of rows) {
    const slot = Number(row.slot);
    const airDate = getScheduledAirDateIfReached(activeSlots, epochDate, slot, todayHelsinki, {
      frozenAt: row.frozen_at,
      createdAt: row.created_at,
    });
    if (!isPuzzleFrozen(row.frozen_at, airDate)) {
      unfrozen.push({
        slot,
        letters: row.letters,
        center: row.center,
        frozen_at: row.frozen_at,
      });
    }
  }

  return unfrozen;
}

/**
 * Recompute only active (and by default unfrozen future) puzzles whose `(letters, center)` can
 * form at least one word in `words`. Writes lock-free in bounded chunks of 5 via single-write retry.
 */
export async function recomputeActivePuzzlesAffectedByWordsAsync(
  db: Kysely<Database>,
  words: readonly string[],
  options: { skipFrozen?: boolean; todayHelsinki?: string } = {},
): Promise<number> {
  if (!(await hasTable(db, 'puzzles')) || words.length === 0) return 0;

  if (getWordlist().size === 0) {
    loadWordlist();
  }
  if (getWordlist().size === 0) return 0;

  const normalizedTargets = Array.from(
    new Set(words.map((w) => normalizeWord(w)).filter((w) => w.length >= MIN_WORD_LENGTH)),
  );
  if (normalizedTargets.length === 0) return 0;

  const skipFrozen = options.skipFrozen ?? true;
  const candidateRows: Array<{ slot: number; letters: string; center: string }> = skipFrozen
    ? await listUnfrozenActivePuzzles(db, options.todayHelsinki)
    : (
        await db
          .selectFrom('puzzles')
          .select(['slot', 'letters', 'center'])
          .where('is_active', '=', 1)
          .orderBy('slot', 'asc')
          .execute()
      ).map((row) => ({ slot: Number(row.slot), letters: row.letters, center: row.center }));

  const affectedMap = new Map<number, { slot: number; letters: string; center: string }>();
  for (const row of candidateRows) {
    if (affectedMap.has(row.slot)) continue;
    const isAffected = normalizedTargets.some((word) =>
      isWordFormableByPuzzle(word, row.letters, row.center),
    );
    if (isAffected) {
      affectedMap.set(row.slot, row);
    }
  }

  const affectedRows = Array.from(affectedMap.values());
  if (affectedRows.length === 0) return 0;

  const [blockedRows, extraWords] = await Promise.all([
    (await hasTable(db, 'blocked_words'))
      ? db.selectFrom('blocked_words').select('word').orderBy('word', 'asc').execute()
      : Promise.resolve([]),
    getAcceptedCustomWords(db),
  ]);
  const blockedWords = blockedRows.map((r) => r.word);

  const CHUNK_SIZE = 5;
  for (let i = 0; i < affectedRows.length; i += CHUNK_SIZE) {
    const chunk = affectedRows.slice(i, i + CHUNK_SIZE);
    await Promise.all(
      chunk.map(async (row) => {
        const computed = computePuzzle(row.letters, row.center, blockedWords, extraWords);
        const computedJson = JSON.stringify(computed);
        await runSingleWriteWithRetry(() => {
          let query = db
            .updateTable('puzzles')
            .set({
              max_score: computed.max_score,
              word_count: computed.hint_data.word_count,
              pangram_count: computed.hint_data.pangram_count,
              computed_data: computedJson,
              updated_at: sql`datetime('now')`,
            })
            .where('slot', '=', row.slot)
            .where('is_active', '=', 1);
          if (skipFrozen) {
            query = query.where('frozen_at', 'is', null);
          }
          return query.execute();
        });
      }),
    );
  }

  return affectedRows.length;
}

/**
 * Lock-free `postUp` helper for migration `0014-freeze-scheduled-puzzles`:
 * 1. Strips post-freeze accepted `word_decisions` (`decidedHelsinkiDate >= airDate`) from
 *    already-scheduled active puzzles without altering Kotus or existing `blocked_words`.
 * 2. Batch-stamps `puzzles.frozen_at = airDate` for all reached (`today` / `past`) active puzzles.
 */
export async function freezeReachedPuzzlesAndRollbackPostFreezeCustomWordsAsync(
  db: Kysely<Database>,
  todayHelsinki: string = getHelsinkiDateString(),
): Promise<{ stamped: number; rolledBack: number }> {
  if (!(await hasTable(db, 'puzzles'))) {
    return { stamped: 0, rolledBack: 0 };
  }

  const [activeRows, epochDate, hasWordDecisions] = await Promise.all([
    db
      .selectFrom('puzzles')
      .select(['slot', 'letters', 'center', 'frozen_at', 'created_at', 'computed_data'])
      .where('is_active', '=', 1)
      .orderBy('slot', 'asc')
      .execute(),
    readEpochDateSafe(db),
    hasTable(db, 'word_decisions'),
  ]);

  if (activeRows.length === 0) {
    return { stamped: 0, rolledBack: 0 };
  }

  const acceptedDecisions = hasWordDecisions
    ? await db
        .selectFrom('word_decisions')
        .select(['word', 'decided_at'])
        .where('decision', '=', 'accepted')
        .execute()
    : [];

  const acceptedWithDate = acceptedDecisions
    .map((d) => ({
      word: normalizeWord(d.word),
      decidedDate: parseSqliteUtcTimestampToHelsinkiDate(d.decided_at),
    }))
    .filter((item): item is { word: string; decidedDate: string } => item.decidedDate !== null);

  const activeSlots = activeRows.map((r) => Number(r.slot));
  const rollbackUpdates: Array<{
    slot: number;
    airDate: string;
    frozenAt: string;
    computed: ReturnType<typeof buildPuzzleDataFromWords>;
  }> = [];
  const stampOnly: Array<{ slot: number; airDate: string }> = [];

  for (const row of activeRows) {
    const slot = Number(row.slot);
    const airDate = getScheduledAirDateIfReached(activeSlots, epochDate, slot, todayHelsinki, {
      frozenAt: row.frozen_at,
      createdAt: row.created_at,
    });
    if (airDate === null) continue;

    const postFreezeWords = new Set<string>();
    for (const item of acceptedWithDate) {
      if (item.decidedDate >= airDate) {
        postFreezeWords.add(item.word);
      }
    }

    const parsed = parseComputedPuzzleData(row.computed_data);
    const hasPostFreezeWord =
      parsed !== null &&
      postFreezeWords.size > 0 &&
      parsed.words.some((w) => postFreezeWords.has(w));

    if (hasPostFreezeWord && parsed) {
      const remainingWords = parsed.words.filter((w) => !postFreezeWords.has(w));
      const rebuilt = buildPuzzleDataFromWords(row.letters, remainingWords);
      rollbackUpdates.push({
        slot,
        airDate,
        frozenAt: row.frozen_at ?? airDate,
        computed: rebuilt,
      });
    } else if (!row.frozen_at) {
      stampOnly.push({ slot, airDate });
    }
  }

  const ROLLBACK_CHUNK_SIZE = 5;
  for (let i = 0; i < rollbackUpdates.length; i += ROLLBACK_CHUNK_SIZE) {
    const chunk = rollbackUpdates.slice(i, i + ROLLBACK_CHUNK_SIZE);
    await Promise.all(
      chunk.map((item) =>
        runSingleWriteWithRetry(() =>
          db
            .updateTable('puzzles')
            .set({
              max_score: item.computed.max_score,
              word_count: item.computed.hint_data.word_count,
              pangram_count: item.computed.hint_data.pangram_count,
              computed_data: JSON.stringify(item.computed),
              frozen_at: item.frozenAt,
              updated_at: sql`datetime('now')`,
            })
            .where('slot', '=', item.slot)
            .where('is_active', '=', 1)
            .execute(),
        ),
      ),
    );
  }

  const STAMP_CHUNK_SIZE = 50;
  for (let i = 0; i < stampOnly.length; i += STAMP_CHUNK_SIZE) {
    const chunk = stampOnly.slice(i, i + STAMP_CHUNK_SIZE);
    const whenClauses = chunk.map((item) => sql`WHEN ${item.slot} THEN ${item.airDate}`);
    const slotList = chunk.map((item) => sql`${item.slot}`);
    await runSingleWriteWithRetry(() =>
      sql`
        UPDATE puzzles
        SET frozen_at = CASE slot ${sql.join(whenClauses, sql` `)} END
        WHERE slot IN (${sql.join(slotList, sql`, `)})
          AND frozen_at IS NULL
      `.execute(db),
    );
  }

  return {
    stamped: stampOnly.length + rollbackUpdates.length,
    rolledBack: rollbackUpdates.length,
  };
}
