import { getHelsinkiDateString, type StatsRecord } from '@sanakenno/shared';
import { sql, type Kysely } from 'kysely';
import { getAcceptedCustomWords } from '../features/puzzle/custom-words.queries.js';
import {
  computePuzzle,
  getWordlist,
  loadWordlist,
  normalizeWord,
} from '../features/puzzle/wordlist.js';
import { CURATED_BLOCKED_WORDS } from './baseline-sql.js';
import { runSingleWriteWithRetry } from './retry.js';
import type { Database } from './schema.js';

interface LegacyPlayerStatRow {
  player_id: number;
  puzzle_number: number;
  date: string;
  best_rank: string;
  best_score: number;
  max_score: number;
  words_found: number;
  hints_used: number;
  elapsed_ms: number;
  longest_word: string | null;
  pangrams_found: number;
  best_no_hint_score: number;
  long_words_count?: number;
  is_daily?: number;
  played_at_date?: string | null;
}

export async function hasTableAsync(db: Kysely<Database>, table: string): Promise<boolean> {
  const result = await sql<{ name: string }>`
    SELECT name FROM sqlite_master WHERE type = 'table' AND name = ${table}
  `.execute(db);
  return result.rows.length > 0;
}

export async function ensureColumnAsync(
  db: Kysely<Database>,
  table: string,
  column: string,
  decl: string,
): Promise<void> {
  if (!(await hasTableAsync(db, table))) return;
  const info = await sql<{ name: string }>`PRAGMA table_info(${sql.raw(table)})`.execute(db);
  if (info.rows.some((row) => row.name === column)) return;
  await sql`ALTER TABLE ${sql.raw(table)} ADD COLUMN ${sql.raw(column)} ${sql.raw(decl)}`.execute(
    db,
  );
}

export async function seedCuratedBlockedWordsAsync(
  db: Kysely<Database>,
  words: readonly string[] = CURATED_BLOCKED_WORDS,
): Promise<void> {
  if (!(await hasTableAsync(db, 'blocked_words'))) return;
  if (words.length === 0) return;

  await db
    .insertInto('blocked_words')
    .values(words.map((word) => ({ word })))
    .onConflict((oc) => oc.column('word').doNothing())
    .execute();
}

export async function consolidateLegacyPlayerStatsAsync(db: Kysely<Database>): Promise<void> {
  if (!(await hasTableAsync(db, 'player_stats'))) return;

  const statRowsResult = await sql<LegacyPlayerStatRow>`
    SELECT player_id, puzzle_number, date, best_rank, best_score, max_score,
           words_found, hints_used, elapsed_ms, longest_word, pangrams_found,
           best_no_hint_score, long_words_count, is_daily, played_at_date
    FROM player_stats
  `.execute(db);

  const existingStates = await db
    .selectFrom('player_puzzle_states')
    .select([
      'player_id',
      'puzzle_number',
      'found_words',
      'score',
      'hints_unlocked',
      'score_before_hints',
      'revealed',
    ])
    .execute();

  const stateMap = new Map(
    existingStates.map((row) => [`${Number(row.player_id)}:${Number(row.puzzle_number)}`, row]),
  );

  for (const r of statRowsResult.rows) {
    const playerId = Number(r.player_id);
    const puzzleNumber = Number(r.puzzle_number);
    const statRecord: StatsRecord = {
      puzzle_number: puzzleNumber,
      date: r.date,
      best_rank: r.best_rank,
      best_score: Number(r.best_score),
      max_score: Number(r.max_score),
      words_found: Number(r.words_found),
      hints_used: Number(r.hints_used),
      elapsed_ms: Number(r.elapsed_ms),
      longest_word: r.longest_word ?? undefined,
      pangrams_found: Number(r.pangrams_found),
      best_no_hint_score: Number(r.best_no_hint_score),
      long_words_count: Number(r.long_words_count ?? 0),
      is_daily: Boolean(r.is_daily),
      played_at_date: r.played_at_date ?? undefined,
    };

    const existing = stateMap.get(`${playerId}:${puzzleNumber}`);
    if (existing) {
      let foundCount = 0;
      let hintsCount = 0;
      try {
        const fw = JSON.parse(existing.found_words) as unknown;
        if (Array.isArray(fw)) foundCount = fw.length;
        const hu = JSON.parse(existing.hints_unlocked) as unknown;
        if (Array.isArray(hu)) hintsCount = hu.length;
      } catch {
        // fallback to frozen snapshot
      }
      const stateScore = Number(existing.score);
      const stateNoHint = hintsCount === 0 ? stateScore : Number(existing.score_before_hints ?? 0);
      const needsFrozen =
        Boolean(existing.revealed) ||
        foundCount === 0 ||
        statRecord.best_score > stateScore ||
        statRecord.words_found > foundCount ||
        (statRecord.best_no_hint_score ?? 0) > stateNoHint;

      await db
        .updateTable('player_puzzle_states')
        .set({
          date: statRecord.date,
          max_score: statRecord.max_score,
          is_daily: statRecord.is_daily ? 1 : 0,
          played_at_date: statRecord.played_at_date ?? null,
          elapsed_ms: statRecord.elapsed_ms,
          frozen_stats_json: needsFrozen ? JSON.stringify(statRecord) : null,
        })
        .where('player_id', '=', playerId)
        .where('puzzle_number', '=', puzzleNumber)
        .execute();
    } else {
      await db
        .insertInto('player_puzzle_states')
        .values({
          player_id: playerId,
          puzzle_number: puzzleNumber,
          found_words: '[]',
          score: statRecord.best_score,
          hints_unlocked: '[]',
          started_at: 0,
          total_paused_ms: 0,
          score_before_hints: null,
          revealed: 0,
          date: statRecord.date,
          max_score: statRecord.max_score,
          is_daily: statRecord.is_daily ? 1 : 0,
          played_at_date: statRecord.played_at_date ?? null,
          elapsed_ms: statRecord.elapsed_ms,
          frozen_stats_json: JSON.stringify(statRecord),
        })
        .execute();
    }
  }

  await sql`DROP TABLE IF EXISTS player_stats`.execute(db);
}

export async function backfillMissingActivePuzzlesAsync(db: Kysely<Database>): Promise<void> {
  if (!(await hasTableAsync(db, 'puzzles'))) return;

  const missingRows = await db
    .selectFrom('puzzles')
    .select(['slot', 'letters', 'center'])
    .where('is_active', '=', 1)
    .where('computed_data', 'is', null)
    .orderBy('slot', 'asc')
    .execute();
  if (missingRows.length === 0) return;

  if (getWordlist().size === 0) {
    loadWordlist();
  }
  if (getWordlist().size === 0) return;

  const [blockedRows, extraWords] = await Promise.all([
    (await hasTableAsync(db, 'blocked_words'))
      ? db.selectFrom('blocked_words').select('word').orderBy('word', 'asc').execute()
      : Promise.resolve([]),
    getAcceptedCustomWords(db),
  ]);
  const blockedWords = blockedRows.map((r) => r.word);

  const CHUNK_SIZE = 5;
  for (let i = 0; i < missingRows.length; i += CHUNK_SIZE) {
    const chunk = missingRows.slice(i, i + CHUNK_SIZE);
    await Promise.all(
      chunk.map(async (row) => {
        const slot = Number(row.slot);
        const computed = computePuzzle(row.letters, row.center, blockedWords, extraWords);
        const computedJson = JSON.stringify(computed);
        await runSingleWriteWithRetry(() =>
          db
            .updateTable('puzzles')
            .set({
              max_score: computed.max_score,
              word_count: computed.hint_data.word_count,
              pangram_count: computed.hint_data.pangram_count,
              computed_data: computedJson,
            })
            .where('slot', '=', slot)
            .where('computed_data', 'is', null)
            .execute(),
        );
      }),
    );
  }
}

function normalizeLettersKeyForMigration(letters: string): string {
  const chars = Array.from(letters.toLowerCase().replace(/[^a-zåäö]/g, ''));
  return Array.from(new Set(chars)).sort().join('');
}

export async function syncCombinationsInRotationAsync(db: Kysely<Database>): Promise<void> {
  if (!(await hasTableAsync(db, 'combinations')) || !(await hasTableAsync(db, 'puzzles'))) {
    return;
  }

  const [activePuzzles, combinations] = await Promise.all([
    db.selectFrom('puzzles').select('letters').where('is_active', '=', 1).execute(),
    db.selectFrom('combinations').select(['letters', 'in_rotation']).execute(),
  ]);

  const activeKeys = new Set(activePuzzles.map((p) => normalizeLettersKeyForMigration(p.letters)));
  const updates: Array<{ letters: string; inRotation: number }> = [];

  for (const row of combinations) {
    const normalizedKey = normalizeLettersKeyForMigration(row.letters);
    const shouldBeInRotation = activeKeys.has(normalizedKey) ? 1 : 0;
    if (Number(row.in_rotation) !== shouldBeInRotation) {
      updates.push({ letters: row.letters, inRotation: shouldBeInRotation });
    }
  }

  const CHUNK_SIZE = 10;
  for (let i = 0; i < updates.length; i += CHUNK_SIZE) {
    const chunk = updates.slice(i, i + CHUNK_SIZE);
    await Promise.all(
      chunk.map((item) =>
        runSingleWriteWithRetry(() =>
          db
            .updateTable('combinations')
            .set({ in_rotation: item.inRotation })
            .where('letters', '=', item.letters)
            .execute(),
        ),
      ),
    );
  }
}

export async function repairIsDailyFromStartedAtAsync(db: Kysely<Database>): Promise<void> {
  if (!(await hasTableAsync(db, 'player_puzzle_states'))) return;

  const candidateRows = await db
    .selectFrom('player_puzzle_states')
    .select(['id', 'date', 'started_at', 'played_at_date'])
    .where('is_daily', '=', 0)
    .where('date', 'is not', null)
    .where('started_at', '>', 0)
    .where('found_words', '!=', '[]')
    .execute();

  const toFix = candidateRows.filter((row) => {
    const dateStr = row.date;
    const startedAt = Number(row.started_at);
    if (!dateStr || !Number.isFinite(startedAt) || startedAt <= 0) return false;
    return getHelsinkiDateString(new Date(startedAt)) === dateStr;
  });

  const CHUNK_SIZE = 10;
  for (let i = 0; i < toFix.length; i += CHUNK_SIZE) {
    const chunk = toFix.slice(i, i + CHUNK_SIZE);
    await Promise.all(
      chunk.map((row) => {
        const shouldNormalizePlayedAt =
          row.played_at_date === null || (row.date !== null && row.played_at_date < row.date);
        return runSingleWriteWithRetry(() =>
          db
            .updateTable('player_puzzle_states')
            .set({
              is_daily: 1,
              ...(shouldNormalizePlayedAt ? { played_at_date: row.date } : {}),
            })
            .where('id', '=', row.id)
            .where('is_daily', '=', 0)
            .execute(),
        );
      }),
    );
  }
}

function isWordFormableByPuzzle(word: string, letters: string, center: string): boolean {
  const centerChar = center.trim().toLowerCase();
  if (!centerChar || !word.includes(centerChar)) return false;
  const letterSet = new Set(Array.from(normalizeLettersKeyForMigration(letters)));
  for (const ch of word) {
    if (!letterSet.has(ch)) return false;
  }
  return true;
}

/**
 * Recompute only active puzzles whose (letters, center) can form at least one word in `words`.
 * Deduplicates affected slots and writes in bounded chunks of 5 via single-write retry.
 */
export async function recomputeActivePuzzlesAffectedByWordsAsync(
  db: Kysely<Database>,
  words: readonly string[],
): Promise<number> {
  if (!(await hasTableAsync(db, 'puzzles')) || words.length === 0) return 0;

  if (getWordlist().size === 0) {
    loadWordlist();
  }
  if (getWordlist().size === 0) return 0;

  const normalizedTargets = Array.from(
    new Set(words.map((w) => normalizeWord(w)).filter((w) => w.length >= 4)),
  );
  if (normalizedTargets.length === 0) return 0;

  const activeRows = await db
    .selectFrom('puzzles')
    .select(['slot', 'letters', 'center'])
    .where('is_active', '=', 1)
    .orderBy('slot', 'asc')
    .execute();

  const affectedMap = new Map<number, { slot: number; letters: string; center: string }>();
  for (const row of activeRows) {
    const slot = Number(row.slot);
    if (affectedMap.has(slot)) continue;
    const isAffected = normalizedTargets.some((word) =>
      isWordFormableByPuzzle(word, row.letters, row.center),
    );
    if (isAffected) {
      affectedMap.set(slot, { slot, letters: row.letters, center: row.center });
    }
  }

  const affectedRows = Array.from(affectedMap.values());
  if (affectedRows.length === 0) return 0;

  const [blockedRows, extraWords] = await Promise.all([
    (await hasTableAsync(db, 'blocked_words'))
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
        await runSingleWriteWithRetry(() =>
          db
            .updateTable('puzzles')
            .set({
              max_score: computed.max_score,
              word_count: computed.hint_data.word_count,
              pangram_count: computed.hint_data.pangram_count,
              computed_data: computedJson,
              updated_at: sql`datetime('now')`,
            })
            .where('slot', '=', row.slot)
            .where('is_active', '=', 1)
            .execute(),
        );
      }),
    );
  }

  return affectedRows.length;
}
