import type { Kysely } from 'kysely';
import { runSingleWriteWithRetry } from '../../db/connection.js';
import type { Database } from '../../db/schema.js';
import { getWordlistsConfig } from '../puzzle/custom-words.queries.js';
import { computePuzzleSlotForDate, getEpochDate } from '../puzzle/puzzle.queries.js';
import { computePuzzle, MIN_WORD_LENGTH, normalizeWord } from '../puzzle/wordlist.js';
import { syncCombinationRotationFlag } from './combination-rotation.queries.js';

export interface PuzzleRow {
  slot: number;
  letters: string;
  center: string;
  is_active: number;
  max_score?: number | null;
  word_count?: number | null;
  pangram_count?: number | null;
  computed_data?: string | null;
}

export function normalizeLettersKey(letters: string | string[]): string {
  const chars = Array.isArray(letters)
    ? letters.flatMap((l) => Array.from(l.toLowerCase().trim()))
    : Array.from(letters.toLowerCase().replace(/[^a-zåäö]/g, ''));
  return Array.from(new Set(chars)).sort().join('');
}

async function getActivePuzzleLetters(db: Kysely<Database>) {
  return db
    .selectFrom('puzzles')
    .select(['slot', 'letters', 'center'])
    .where('is_active', '=', 1)
    .orderBy('slot', 'asc')
    .execute();
}

async function getActivePuzzleScheduleMeta(db: Kysely<Database>) {
  return db
    .selectFrom('puzzles')
    .select(['slot', 'letters', 'center', 'max_score', 'word_count', 'pangram_count'])
    .where('is_active', '=', 1)
    .orderBy('slot', 'asc')
    .execute();
}

export async function getPuzzleBySlot(db: Kysely<Database>, slot: number) {
  return db
    .selectFrom('puzzles')
    .select(['slot', 'letters', 'center', 'is_active', 'max_score'])
    .where('slot', '=', slot)
    .executeTakeFirst();
}

/**
 * Derive immediate active neighbour slots (`MAX(s < slot)` and `MIN(s > slot)`) from a sorted
 * `activeSlots` list, preserving exact behaviour for both active and soft-deleted slots.
 */
export function deriveNeighbourSlotsFromActive(
  activeSlots: number[],
  slot: number,
): { prev_slot: number | null; next_slot: number | null } {
  let prevSlot: number | null = null;
  let nextSlot: number | null = null;
  for (const activeSlot of activeSlots) {
    if (activeSlot < slot) {
      prevSlot = activeSlot;
    } else if (activeSlot > slot) {
      nextSlot = activeSlot;
      break;
    }
  }
  return { prev_slot: prevSlot, next_slot: nextSlot };
}

export async function findDuplicateConflicts(
  db: Kysely<Database>,
  lettersKey: string,
  excludeSlot?: number,
) {
  const activePuzzles = await getActivePuzzleLetters(db);
  const conflicts: Array<{ slot: number; letters: string; center: string }> = [];

  for (const p of activePuzzles) {
    const pSlot = Number(p.slot);
    if (excludeSlot !== undefined && pSlot === excludeSlot) continue;
    if (normalizeLettersKey(p.letters) === lettersKey) {
      conflicts.push({ slot: pSlot, letters: p.letters, center: p.center });
    }
  }

  return conflicts;
}

export async function insertOrUpdatePuzzle(
  db: Kysely<Database>,
  slot: number,
  letters: string,
  center: string,
) {
  const [previous, wordlists] = await Promise.all([
    getPuzzleBySlot(db, slot),
    getWordlistsConfig(db),
  ]);
  const computed = computePuzzle(letters, center, wordlists.blockedWords, wordlists.extraWords);
  const computedJson = JSON.stringify(computed);

  await db
    .insertInto('puzzles')
    .values({
      slot,
      letters,
      center,
      max_score: computed.max_score,
      word_count: computed.hint_data.word_count,
      pangram_count: computed.hint_data.pangram_count,
      computed_data: computedJson,
      is_active: 1,
    })
    .onConflict((oc) =>
      oc.column('slot').doUpdateSet({
        letters,
        center,
        max_score: computed.max_score,
        word_count: computed.hint_data.word_count,
        pangram_count: computed.hint_data.pangram_count,
        computed_data: computedJson,
        is_active: 1,
        updated_at: new Date().toISOString(),
      }),
    )
    .execute();

  const nextKey = normalizeLettersKey(letters);
  await syncCombinationRotationFlag(db, nextKey);
  if (previous) {
    const prevKey = normalizeLettersKey(previous.letters);
    if (prevKey && prevKey !== nextKey) {
      await syncCombinationRotationFlag(db, prevKey);
    }
  }
}

export async function softDeletePuzzle(db: Kysely<Database>, slot: number) {
  const previous = await getPuzzleBySlot(db, slot);
  await db
    .updateTable('puzzles')
    .set({
      is_active: 0,
      updated_at: new Date().toISOString(),
    })
    .where('slot', '=', slot)
    .execute();
  if (previous) {
    await syncCombinationRotationFlag(db, normalizeLettersKey(previous.letters));
  }
}

export async function swapPuzzles(
  db: Kysely<Database>,
  slotA: number,
  slotB: number,
): Promise<boolean> {
  const rows = await db
    .selectFrom('puzzles')
    .select([
      'slot',
      'letters',
      'center',
      'is_active',
      'max_score',
      'word_count',
      'pangram_count',
      'computed_data',
    ])
    .where('slot', 'in', [slotA, slotB])
    .where('is_active', '=', 1)
    .execute();

  const pA = rows.find((r) => Number(r.slot) === slotA);
  const pB = rows.find((r) => Number(r.slot) === slotB);
  if (!pA || !pB) {
    return false;
  }

  const now = new Date().toISOString();
  await db
    .updateTable('puzzles')
    .set({
      letters: pB.letters,
      center: pB.center,
      max_score: pB.max_score,
      word_count: pB.word_count,
      pangram_count: pB.pangram_count,
      computed_data: pB.computed_data,
      is_active: pB.is_active,
      updated_at: now,
    })
    .where('slot', '=', slotA)
    .execute();

  await db
    .updateTable('puzzles')
    .set({
      letters: pA.letters,
      center: pA.center,
      max_score: pA.max_score,
      word_count: pA.word_count,
      pangram_count: pA.pangram_count,
      computed_data: pA.computed_data,
      is_active: pA.is_active,
      updated_at: now,
    })
    .where('slot', '=', slotB)
    .execute();

  return true;
}

export async function updatePuzzleCenter(db: Kysely<Database>, slot: number, center: string) {
  const puzzle = await getPuzzleBySlot(db, slot);
  if (!puzzle) {
    throw new Error('Peliä ei löydy');
  }
  const { blockedWords, extraWords } = await getWordlistsConfig(db);
  const computed = computePuzzle(puzzle.letters, center, blockedWords, extraWords);

  await db
    .updateTable('puzzles')
    .set({
      center,
      max_score: computed.max_score,
      word_count: computed.hint_data.word_count,
      pangram_count: computed.hint_data.pangram_count,
      computed_data: JSON.stringify(computed),
      updated_at: new Date().toISOString(),
    })
    .where('slot', '=', slot)
    .execute();
}

export async function getBlockedWordsList(db: Kysely<Database>) {
  return db
    .selectFrom('blocked_words')
    .select(['id', 'word', 'blocked_at'])
    .orderBy('word', 'asc')
    .execute();
}

export async function insertBlockedWord(db: Kysely<Database>, word: string): Promise<boolean> {
  const inserted = await db
    .insertInto('blocked_words')
    .values({
      word: word.toLowerCase().trim(),
    })
    .onConflict((oc) => oc.column('word').doNothing())
    .returning('id')
    .executeTakeFirst();
  return inserted !== undefined;
}

export async function deleteBlockedWord(db: Kysely<Database>, id: number): Promise<string | null> {
  const deleted = await db
    .deleteFrom('blocked_words')
    .where('id', '=', id)
    .returning('word')
    .executeTakeFirst();
  return deleted?.word ?? null;
}

/**
 * Recompute and persist `puzzles` scalar metadata + `computed_data` ONLY for active
 * puzzles whose `(letters, center)` can form the newly blocked or unblocked word.
 */
export async function recomputeAffectedPuzzlesForWord(
  db: Kysely<Database>,
  rawWord: string,
): Promise<number> {
  const normWord = normalizeWord(rawWord);
  if (normWord.length < MIN_WORD_LENGTH) return 0;

  const activePuzzles = await getActivePuzzleLetters(db);
  const affected = activePuzzles.filter((p) => {
    const centerChar = p.center.trim().toLowerCase();
    if (!normWord.includes(centerChar)) return false;
    const letterSet = new Set(normalizeLettersKey(p.letters));
    for (const ch of normWord) {
      if (!letterSet.has(ch)) return false;
    }
    return true;
  });

  if (affected.length === 0) return 0;

  const { blockedWords, extraWords } = await getWordlistsConfig(db);
  let updated = 0;

  for (const p of affected) {
    const computed = computePuzzle(p.letters, p.center, blockedWords, extraWords);
    const computedJson = JSON.stringify(computed);
    await db
      .updateTable('puzzles')
      .set({
        max_score: computed.max_score,
        word_count: computed.hint_data.word_count,
        pangram_count: computed.hint_data.pangram_count,
        computed_data: computedJson,
        updated_at: new Date().toISOString(),
      })
      .where('slot', '=', Number(p.slot))
      .execute();
    updated += 1;
  }

  return updated;
}

function toNonNegativeIntOrNull(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const num = Number(value);
  return Number.isInteger(num) && num >= 0 ? num : null;
}

/**
 * Assemble the N-day admin schedule directly from `idx_puzzles_active_meta` scalar columns in 2 parallel DB queries,
 * falling back to `computePuzzle` + lazy write-back only for rows with `NULL` counts.
 */
export async function buildAdminSchedule(
  db: Kysely<Database>,
  startDateStr: string,
  days: number,
  todayStr: string,
) {
  const [activePuzzles, epochDate] = await Promise.all([
    getActivePuzzleScheduleMeta(db),
    getEpochDate(db),
  ]);
  let wordlists: { blockedWords: string[]; extraWords: string[] } | null = null;

  const activeSlots = activePuzzles.map((p) => Number(p.slot));
  const puzzleBySlot = new Map(activePuzzles.map((p) => [Number(p.slot), p]));
  const displayNumberBySlot = new Map(activeSlots.map((slot, index) => [slot, index + 1]));
  const computedBySlot = new Map<
    number,
    { letters: string[]; center: string; wordCount: number; maxScore: number; pangramCount: number }
  >();
  const missingToUpdate: Array<{
    slot: number;
    max_score: number;
    word_count: number;
    pangram_count: number;
    computed_data: string;
  }> = [];

  const startDate = new Date(`${startDateStr}T00:00:00Z`);
  const schedule = [];

  for (let d = 0; d < days; d++) {
    const curDate = new Date(startDate.getTime() + d * 86_400_000);
    const dateKey = curDate.toISOString().slice(0, 10);
    const slot = computePuzzleSlotForDate(activeSlots, epochDate, curDate);

    let letters: string[] | null = null;
    let center: string | null = null;
    let wordCount = 0;
    let maxScore = 0;
    let pangramCount = 0;

    if (slot !== null) {
      let stats = computedBySlot.get(slot);
      if (!stats) {
        const puzzle = puzzleBySlot.get(slot);
        if (puzzle) {
          const parsedLetters = puzzle.letters.split(',').map((l) => l.trim());
          const scalarMaxScore = toNonNegativeIntOrNull(puzzle.max_score);
          const scalarWordCount = toNonNegativeIntOrNull(puzzle.word_count);
          const scalarPangramCount = toNonNegativeIntOrNull(puzzle.pangram_count);

          if (scalarMaxScore !== null && scalarWordCount !== null && scalarPangramCount !== null) {
            stats = {
              letters: parsedLetters,
              center: puzzle.center,
              wordCount: scalarWordCount,
              maxScore: scalarMaxScore,
              pangramCount: scalarPangramCount,
            };
          } else {
            if (wordlists === null) {
              wordlists = await getWordlistsConfig(db);
            }
            const computed = computePuzzle(
              parsedLetters,
              puzzle.center,
              wordlists.blockedWords,
              wordlists.extraWords,
            );
            stats = {
              letters: parsedLetters,
              center: puzzle.center,
              wordCount: computed.hint_data.word_count,
              maxScore: computed.max_score,
              pangramCount: computed.hint_data.pangram_count,
            };
            missingToUpdate.push({
              slot,
              max_score: computed.max_score,
              word_count: computed.hint_data.word_count,
              pangram_count: computed.hint_data.pangram_count,
              computed_data: JSON.stringify(computed),
            });
          }
          computedBySlot.set(slot, stats);
        }
      }

      if (stats) {
        letters = stats.letters;
        center = stats.center;
        wordCount = stats.wordCount;
        maxScore = stats.maxScore;
        pangramCount = stats.pangramCount;
      }
    }

    const dispNum = slot !== null ? (displayNumberBySlot.get(slot) ?? null) : null;

    schedule.push({
      date: dateKey,
      slot: slot ?? 0,
      display_number: dispNum ?? (slot !== null ? slot : 1),
      letters,
      center,
      word_count: wordCount,
      max_score: maxScore,
      pangram_count: pangramCount,
      is_today: dateKey === todayStr,
    });
  }

  for (const update of missingToUpdate) {
    await runSingleWriteWithRetry(() =>
      db
        .updateTable('puzzles')
        .set({
          max_score: update.max_score,
          word_count: update.word_count,
          pangram_count: update.pangram_count,
          computed_data: update.computed_data,
        })
        .where('slot', '=', update.slot)
        .where((eb) =>
          eb.or([
            eb('computed_data', 'is', null),
            eb('word_count', 'is', null),
            eb('word_count', '<', 0),
            eb('pangram_count', 'is', null),
            eb('pangram_count', '<', 0),
            eb('max_score', 'is', null),
            eb('max_score', '<', 0),
          ]),
        )
        .execute(),
    );
  }

  return {
    start: startDateStr,
    days,
    schedule,
    total_puzzles: activeSlots.length,
  };
}
