import { normalizeWord } from '@sanakenno/shared';
import type { Kysely } from 'kysely';
import { runSingleWriteWithRetry } from '../../db/connection.js';
import type { Database } from '../../db/schema.js';
import { getWordlistsConfig } from '../puzzle/custom-words.queries.js';
import { computePuzzleSlotForDate, getEpochDate } from '../puzzle/puzzle.queries.js';
import { computePuzzle } from '../puzzle/wordlist.js';

async function getActivePuzzleScheduleMeta(db: Kysely<Database>) {
  return db
    .selectFrom('puzzles')
    .select(['slot', 'letters', 'center', 'max_score', 'word_count', 'pangram_count'])
    .where('is_active', '=', 1)
    .orderBy('slot', 'asc')
    .execute();
}

export async function getBlockedWordsList(db: Kysely<Database>) {
  return db
    .selectFrom('blocked_words')
    .select(['id', 'word', 'blocked_at'])
    .orderBy('word', 'asc')
    .execute();
}

/**
 * Insert a normalized word into `blocked_words` and clear any conflicting `'accepted'` row in
 * `word_decisions` within the caller's write transaction.
 */
export async function insertBlockedWord(db: Kysely<Database>, word: string): Promise<boolean> {
  const normalized = normalizeWord(word);
  if (!normalized) return false;

  const inserted = await db
    .insertInto('blocked_words')
    .values({ word: normalized })
    .onConflict((oc) => oc.column('word').doNothing())
    .returning('id')
    .executeTakeFirst();

  if (inserted === undefined) {
    return false;
  }

  await db
    .deleteFrom('word_decisions')
    .where('word', '=', normalized)
    .where('decision', '=', 'accepted')
    .execute();

  return true;
}

export async function deleteBlockedWord(db: Kysely<Database>, id: number): Promise<string | null> {
  const deleted = await db
    .deleteFrom('blocked_words')
    .where('id', '=', id)
    .returning('word')
    .executeTakeFirst();
  return deleted?.word ?? null;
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
