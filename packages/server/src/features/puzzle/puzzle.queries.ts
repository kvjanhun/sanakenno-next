import type { ArchiveEntry } from '@sanakenno/shared';
import type { Kysely } from 'kysely';
import { runSingleWriteWithRetry } from '../../db/connection.js';
import type { Database } from '../../db/schema.js';
import {
  addDaysToIsoDate,
  computeDaysRemainingInCycle,
  computePuzzleSlotForDate,
  getCycleStartIndex,
  normalizeHelsinkiDate,
  parseIsoDateUtcMs,
  parseOuterLetters,
  type SlotScheduleInfo,
  type SlotScheduleRelation,
} from './puzzle-rotation.js';
import {
  computePuzzle,
  parseComputedPuzzleData,
  type FullPuzzleData,
  type PuzzleData,
} from './wordlist.js';

export {
  computeDaysRemainingInCycle,
  computePuzzleSlotForDate,
  type SlotScheduleInfo,
  type SlotScheduleRelation,
};

export interface PuzzleRow {
  slot: number;
  letters: string;
  center: string;
  max_score?: number | null;
  word_count?: number | null;
  pangram_count?: number | null;
  computed_data?: string | null;
}

export interface SyncPuzzleData extends PuzzleData {
  center: string;
  letters: string[];
  all_letters: string;
  slot: number;
}

/**
 * Return all active (`is_active = 1`) puzzle slots ordered ascending by slot.
 */
export async function getActiveSlots(db: Kysely<Database>): Promise<number[]> {
  const rows = await db
    .selectFrom('puzzles')
    .select('slot')
    .where('is_active', '=', 1)
    .orderBy('slot', 'asc')
    .execute();

  return rows.map((r) => Number(r.slot));
}

/**
 * Return the count of active (`is_active = 1`) puzzles in rotation.
 */
export async function totalPuzzles(db: Kysely<Database>): Promise<number> {
  const row = await db
    .selectFrom('puzzles')
    .select((eb) => eb.fn.countAll<number>().as('count'))
    .where('is_active', '=', 1)
    .executeTakeFirstOrThrow();

  return Number(row.count);
}

/**
 * Return the next free permanent slot number (`MAX(slot) + 1`, or `0` if empty).
 * Includes soft-deleted rows so historical slot keys are never reused.
 */
export async function nextFreeSlot(db: Kysely<Database>): Promise<number> {
  const row = await db
    .selectFrom('puzzles')
    .select((eb) => eb.fn.max<number | null>('slot').as('max_slot'))
    .executeTakeFirst();

  if (!row || row.max_slot === null || row.max_slot === undefined) {
    return 0;
  }
  return Number(row.max_slot) + 1;
}

/**
 * Resolve a storage slot to its 1-based display number among active puzzles.
 * Returns null if the slot is inactive or does not exist.
 */
export async function getDisplayNumber(db: Kysely<Database>, slot: number): Promise<number | null> {
  const activeSlots = await getActiveSlots(db);
  const index = activeSlots.indexOf(slot);
  return index === -1 ? null : index + 1;
}

/**
 * Resolve a 1-based display number back to its permanent storage slot.
 * Returns null when the display number is outside the active rotation.
 */
export async function getSlotByDisplayNumber(
  db: Kysely<Database>,
  displayNumber: number,
): Promise<number | null> {
  if (!Number.isInteger(displayNumber) || displayNumber < 1) {
    return null;
  }
  const activeSlots = await getActiveSlots(db);
  if (displayNumber > activeSlots.length) {
    return null;
  }
  return activeSlots[displayNumber - 1] ?? null;
}

/**
 * Return all blocked words from the database.
 */
export async function getBlockedWords(db: Kysely<Database>): Promise<string[]> {
  const rows = await db.selectFrom('blocked_words').select('word').orderBy('word', 'asc').execute();

  return rows.map((r) => r.word);
}

/**
 * Return the rotation epoch date string (`YYYY-MM-DD`) from config.
 */
export async function getEpochDate(db: Kysely<Database>): Promise<string> {
  const row = await db
    .selectFrom('config')
    .select('value')
    .where('key', '=', 'epoch_date')
    .executeTakeFirst();

  return row?.value ?? '2026-02-24';
}

/** Resolve the active puzzle slot for a calendar date in Europe/Helsinki. */
export async function getPuzzleSlotForDate(
  db: Kysely<Database>,
  dateInput: string | Date = new Date(),
): Promise<number | null> {
  const [activeSlots, epochDateStr] = await Promise.all([getActiveSlots(db), getEpochDate(db)]);
  return computePuzzleSlotForDate(activeSlots, epochDateStr, dateInput);
}

/** Count fresh puzzle days remaining in the current active cycle (today included). */
export async function getDaysRemainingInCycle(
  db: Kysely<Database>,
  helsinkiDate: string | Date = new Date(),
): Promise<number> {
  const [activeSlots, epochDateStr] = await Promise.all([getActiveSlots(db), getEpochDate(db)]);
  return computeDaysRemainingInCycle(activeSlots, epochDateStr, helsinkiDate);
}

/** Determine a slot's schedule relation alongside the fetched active slots list. */
export async function getSlotScheduleInfo(
  db: Kysely<Database>,
  slot: number,
  todayHelsinki: string | Date = new Date(),
): Promise<SlotScheduleInfo> {
  const [activeSlots, epochDateStr] = await Promise.all([getActiveSlots(db), getEpochDate(db)]);
  if (!activeSlots.includes(slot)) {
    return { relation: 'inactive', activeSlots };
  }

  const todayDateStr = normalizeHelsinkiDate(todayHelsinki);
  const daysSinceEpoch = Math.round(
    (parseIsoDateUtcMs(todayDateStr) - parseIsoDateUtcMs(epochDateStr)) / 86_400_000,
  );
  const startIndex = getCycleStartIndex(activeSlots);
  const totalActive = activeSlots.length;
  const todayIndex = (((startIndex + daysSinceEpoch) % totalActive) + totalActive) % totalActive;
  if (activeSlots[todayIndex] === slot) return { relation: 'today', activeSlots };
  if (daysSinceEpoch <= 0) return { relation: 'future', activeSlots };
  if (daysSinceEpoch >= totalActive) return { relation: 'past', activeSlots };

  for (let offset = 0; offset < daysSinceEpoch; offset += 1) {
    if (activeSlots[(startIndex + offset) % totalActive] === slot) {
      return { relation: 'past', activeSlots };
    }
  }
  return { relation: 'future', activeSlots };
}

/**
 * Fetch the raw active puzzle row for a given slot, or null if missing/inactive.
 */
export async function getPuzzleRowBySlot(
  db: Kysely<Database>,
  slot: number,
): Promise<PuzzleRow | null> {
  const row = await db
    .selectFrom('puzzles')
    .select([
      'slot',
      'letters',
      'center',
      'max_score',
      'word_count',
      'pangram_count',
      'computed_data',
    ])
    .where('slot', '=', slot)
    .where('is_active', '=', 1)
    .executeTakeFirst();

  if (!row) {
    return null;
  }

  return {
    slot: Number(row.slot),
    letters: row.letters,
    center: row.center,
    max_score: row.max_score !== null && row.max_score !== undefined ? Number(row.max_score) : null,
    word_count:
      row.word_count !== null && row.word_count !== undefined ? Number(row.word_count) : null,
    pangram_count:
      row.pangram_count !== null && row.pangram_count !== undefined
        ? Number(row.pangram_count)
        : null,
    computed_data: row.computed_data ?? null,
  };
}

async function resolveOrBackfillPuzzleData(
  db: Kysely<Database>,
  row: PuzzleRow,
): Promise<PuzzleData> {
  const precomputed = parseComputedPuzzleData(row.computed_data);
  if (precomputed) {
    if (row.max_score === null || row.word_count === null || row.pangram_count === null) {
      await runSingleWriteWithRetry(() =>
        db
          .updateTable('puzzles')
          .set({
            max_score: precomputed.max_score,
            word_count: precomputed.hint_data.word_count,
            pangram_count: precomputed.hint_data.pangram_count,
          })
          .where('slot', '=', row.slot)
          .where((eb) =>
            eb.or([
              eb('max_score', 'is', null),
              eb('word_count', 'is', null),
              eb('pangram_count', 'is', null),
            ]),
          )
          .execute(),
      );
    }
    return precomputed;
  }

  const blockedWords = await getBlockedWords(db);
  const computed = computePuzzle(row.letters, row.center, blockedWords);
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
      .where('slot', '=', row.slot)
      .where((eb) =>
        eb.or([
          eb('computed_data', 'is', null),
          eb('word_count', 'is', null),
          eb('max_score', 'is', null),
        ]),
      )
      .execute(),
  );

  return computed;
}

/**
 * Retrieve precomputed puzzle data for an active slot without querying all active slots.
 * Used by `POST /api/player/sync/progress`, which does not need `display_number` or `total_puzzles`.
 */
export async function getPuzzleForSync(
  db: Kysely<Database>,
  slot: number,
): Promise<SyncPuzzleData | null> {
  const row = await getPuzzleRowBySlot(db, slot);
  if (!row) {
    return null;
  }

  const centerNormalized = row.center.trim().toLowerCase();
  const outerLetters = parseOuterLetters(row.letters, centerNormalized);
  const computed = await resolveOrBackfillPuzzleData(db, row);

  return {
    center: centerNormalized,
    letters: outerLetters,
    all_letters: row.letters,
    slot: row.slot,
    ...computed,
  };
}

/**
 * Retrieve precomputed full puzzle data for an active slot directly from `puzzles.computed_data`,
 * falling back to lazy write-through computation if `computed_data` is absent.
 * Returns null if the slot does not exist or is soft-deleted (`is_active = 0`).
 */
export async function getFullPuzzleBySlot(
  db: Kysely<Database>,
  slot: number,
  preloadedActiveSlots?: number[],
  preloadedRow?: PuzzleRow | null,
): Promise<FullPuzzleData | null> {
  const [row, activeSlots] =
    preloadedActiveSlots !== undefined && preloadedRow !== undefined
      ? [preloadedRow, preloadedActiveSlots]
      : preloadedActiveSlots !== undefined
        ? [await getPuzzleRowBySlot(db, slot), preloadedActiveSlots]
        : preloadedRow !== undefined
          ? [preloadedRow, await getActiveSlots(db)]
          : await Promise.all([getPuzzleRowBySlot(db, slot), getActiveSlots(db)]);

  if (!row) {
    return null;
  }

  const activeIndex = activeSlots.indexOf(slot);
  if (activeIndex === -1) {
    return null;
  }

  const displayNumber = activeIndex + 1;
  const totalActive = activeSlots.length;
  const centerNormalized = row.center.trim().toLowerCase();
  const outerLetters = parseOuterLetters(row.letters, centerNormalized);
  const computed = await resolveOrBackfillPuzzleData(db, row);

  return {
    center: centerNormalized,
    letters: outerLetters,
    all_letters: row.letters,
    slot: row.slot,
    display_number: displayNumber,
    total_puzzles: totalActive,
    ...computed,
  };
}

/**
 * Resolve the active puzzle for a given date (or today in Helsinki) and return its full data.
 */
export async function getFullPuzzleForDate(
  db: Kysely<Database>,
  dateStr: string | Date = new Date(),
): Promise<FullPuzzleData | null> {
  const [activeSlots, epochDateStr] = await Promise.all([getActiveSlots(db), getEpochDate(db)]);
  const slot = computePuzzleSlotForDate(activeSlots, epochDateStr, dateStr);
  if (slot === null) {
    return null;
  }
  return getFullPuzzleBySlot(db, slot, activeSlots);
}

/**
 * Retrieve high-level archive metadata from `idx_puzzles_active_meta` without `computed_data` overflow reads.
 * Caps returned days so the archive never walks before `epoch_date` or wraps modulo into future slots.
 */
export async function getArchiveMetadata(
  db: Kysely<Database>,
  todayHelsinki: string,
  requestedDays: number | 'all' = 7,
): Promise<ArchiveEntry[]> {
  const [activeRows, epochDateStr] = await Promise.all([
    db
      .selectFrom('puzzles')
      .select(['slot', 'letters', 'center', 'max_score', 'word_count'])
      .where('is_active', '=', 1)
      .orderBy('slot', 'asc')
      .execute(),
    getEpochDate(db),
  ]);

  if (activeRows.length === 0) {
    return [];
  }

  const activeSlots = activeRows.map((r) => Number(r.slot));
  const slotToRow = new Map(activeRows.map((r) => [Number(r.slot), r]));
  const startIndex = getCycleStartIndex(activeSlots);
  const totalActive = activeSlots.length;
  const epochUtcMs = parseIsoDateUtcMs(epochDateStr);
  const todayUtcMs = parseIsoDateUtcMs(todayHelsinki);
  const daysSinceEpoch = Math.round((todayUtcMs - epochUtcMs) / 86_400_000);
  if (daysSinceEpoch < 0) {
    return [];
  }

  const targetDays = requestedDays === 'all' ? totalActive : requestedDays;
  const days = Math.max(0, Math.min(targetDays, daysSinceEpoch + 1, totalActive));

  const entries: ArchiveEntry[] = [];
  const missingToUpdate: Array<{
    slot: number;
    max_score: number;
    word_count: number;
    pangram_count: number;
    computed_data: string;
  }> = [];
  let blockedWords: string[] | null = null;

  for (let daysAgo = 0; daysAgo < days; daysAgo++) {
    const dateStr = addDaysToIsoDate(todayHelsinki, -daysAgo);
    const daysDiff = Math.round((parseIsoDateUtcMs(dateStr) - epochUtcMs) / 86_400_000);
    const activeIndex = (((startIndex + daysDiff) % totalActive) + totalActive) % totalActive;
    const slot = activeSlots[activeIndex];
    if (slot === undefined) continue;

    const row = slotToRow.get(slot);
    if (!row) continue;

    const parsedMaxScore =
      row.max_score !== null && row.max_score !== undefined ? Number(row.max_score) : null;
    let maxScore =
      parsedMaxScore !== null && Number.isInteger(parsedMaxScore) && parsedMaxScore >= 0
        ? parsedMaxScore
        : null;
    const parsedWordCount =
      row.word_count !== null && row.word_count !== undefined ? Number(row.word_count) : null;
    let wordCount =
      parsedWordCount !== null && Number.isInteger(parsedWordCount) && parsedWordCount >= 0
        ? parsedWordCount
        : null;
    if (maxScore === null || wordCount === null) {
      if (blockedWords === null) {
        blockedWords = await getBlockedWords(db);
      }
      const computed = computePuzzle(row.letters, row.center, blockedWords);
      maxScore = computed.max_score;
      wordCount = computed.hint_data.word_count;
      missingToUpdate.push({
        slot,
        max_score: maxScore,
        word_count: wordCount,
        pangram_count: computed.hint_data.pangram_count,
        computed_data: JSON.stringify(computed),
      });
      row.max_score = maxScore;
      row.word_count = wordCount;
    }

    const centerNormalized = row.center.trim().toLowerCase();
    const outerLetters = parseOuterLetters(row.letters, centerNormalized);

    entries.push({
      date: dateStr,
      puzzle_number: slot,
      display_number: activeIndex + 1,
      letters: [centerNormalized, ...outerLetters],
      center: centerNormalized,
      is_today: daysAgo === 0,
      max_score: maxScore,
      word_count: wordCount,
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
            eb('max_score', 'is', null),
            eb('max_score', '<', 0),
          ]),
        )
        .execute(),
    );
  }

  return entries;
}
