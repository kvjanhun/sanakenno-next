import { getHelsinkiDateString, normalizeLettersKey } from '@sanakenno/shared';
import type { Kysely } from 'kysely';
import type { Database } from '../../db/schema.js';
import { getWordlistsConfig } from '../puzzle/custom-words.queries.js';
import { getScheduledAirDateIfReached, isPuzzleFrozen } from '../puzzle/puzzle-rotation.js';
import { getEpochDate } from '../puzzle/puzzle.queries.js';
import { computePuzzle } from '../puzzle/wordlist.js';
import { syncCombinationRotationFlag } from './combination-rotation.queries.js';

export { normalizeLettersKey };
export {
  buildAdminSchedule,
  deleteBlockedWord,
  getBlockedWordsList,
  insertBlockedWord,
} from './admin-blocked.queries.js';

export type SlotMutabilityResult = { ok: true } | { ok: false; error: string };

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

export function parseAdminLetters(raw: unknown): string[] | null {
  if (Array.isArray(raw)) {
    const list = raw.map((l) => String(l).trim().toLowerCase()).filter((l) => l.length === 1);
    return list.length === 7 && new Set(list).size === 7 ? list : null;
  }
  if (typeof raw === 'string') {
    const cleaned = raw.toLowerCase().trim();
    const list =
      cleaned.includes(',') || cleaned.includes(' ')
        ? cleaned
            .split(/[,\s]+/)
            .map((l) => l.trim())
            .filter(Boolean)
        : Array.from(cleaned);
    return list.length === 7 && new Set(list).size === 7 ? list : null;
  }
  return null;
}

async function getActivePuzzleLetters(db: Kysely<Database>) {
  return db
    .selectFrom('puzzles')
    .select(['slot', 'letters', 'center'])
    .where('is_active', '=', 1)
    .orderBy('slot', 'asc')
    .execute();
}

export async function getPuzzleBySlot(db: Kysely<Database>, slot: number) {
  return db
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
      'frozen_at',
      'created_at',
    ])
    .where('slot', '=', slot)
    .executeTakeFirst();
}

/**
 * Verify inside a `BEGIN IMMEDIATE` write transaction that `slot` is neither frozen (`past`/`today`)
 * nor being reactivated/inserted before the latest frozen slot (which would shift frozen indices).
 */
export async function assertSlotMutable(
  trx: Kysely<Database>,
  slot: number,
): Promise<SlotMutabilityResult> {
  const [activeRows, epochDate, existing] = await Promise.all([
    trx
      .selectFrom('puzzles')
      .select(['slot', 'frozen_at', 'created_at'])
      .where('is_active', '=', 1)
      .orderBy('slot', 'asc')
      .execute(),
    getEpochDate(trx),
    getPuzzleBySlot(trx, slot),
  ]);

  const activeSlots = activeRows.map((r) => Number(r.slot));
  const today = getHelsinkiDateString();

  let maxFrozenSlot: number | null = null;
  for (const row of activeRows) {
    const rowSlot = Number(row.slot);
    const airDate = getScheduledAirDateIfReached(activeSlots, epochDate, rowSlot, today, {
      frozenAt: row.frozen_at,
      createdAt: row.created_at,
    });
    if (isPuzzleFrozen(row.frozen_at, airDate)) {
      maxFrozenSlot = maxFrozenSlot === null ? rowSlot : Math.max(maxFrozenSlot, rowSlot);
    }
  }

  if (existing) {
    const airDate =
      existing.is_active === 1
        ? getScheduledAirDateIfReached(activeSlots, epochDate, slot, today, {
            frozenAt: existing.frozen_at,
            createdAt: existing.created_at,
          })
        : null;
    if (isPuzzleFrozen(existing.frozen_at, airDate)) {
      return {
        ok: false,
        error: 'Jäädytettyä (mennyttä tai tämän päivän) peliä ei voi muokata, vaihtaa tai poistaa.',
      };
    }
    if (existing.is_active === 0 && maxFrozenSlot !== null && slot < maxFrozenSlot) {
      return {
        ok: false,
        error: 'Poistettua slottia ei voi palauttaa kiertoon jäädytetyn pelin edelle.',
      };
    }
  } else if (maxFrozenSlot !== null && slot < maxFrozenSlot) {
    return {
      ok: false,
      error: 'Uutta peliä ei voi lisätä jäädytetyn pelin edelle.',
    };
  }

  return { ok: true };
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
