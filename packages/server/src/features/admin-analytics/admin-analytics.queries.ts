import {
  compareFinnishAlphabetically,
  getHelsinkiDateString,
  RANK_NAMES,
  type AdminHardestWordsResponse,
} from '@sanakenno/shared';
import type { Kysely } from 'kysely';
import type { Database } from '../../db/schema.js';
import { normalizeWord, parseComputedPuzzleData } from '../puzzle/wordlist.js';

interface AchievementStatRow {
  rank: string;
  achieved_at: string;
  session_id: string | null;
}

interface FailedGuessStatRow {
  puzzle_date: string;
  word: string;
  count: number;
}

interface WordFindStatRow {
  word: string;
  count: number;
}

const RANK_INDEX = new Map<string, number>(RANK_NAMES.map((name, i) => [name, i]));

export async function getAchievementRows(
  db: Kysely<Database>,
  days: number,
): Promise<AchievementStatRow[]> {
  const cutoff = new Date(Date.now() - days * 86_400_000)
    .toISOString()
    .slice(0, 19)
    .replace('T', ' ');
  const rows = await db
    .selectFrom('achievements')
    .select(['rank', 'achieved_at', 'session_id'])
    .where('achieved_at', '>=', cutoff)
    .orderBy('achieved_at', 'desc')
    .execute();

  return rows.map((r) => ({
    rank: r.rank,
    achieved_at: r.achieved_at,
    session_id: r.session_id,
  }));
}

export function groupAchievementsByDay(
  rows: AchievementStatRow[],
  mode: 'users' | 'all',
  days: number,
) {
  const todayHki = getHelsinkiDateString();
  const anchor = new Date(`${todayHki}T12:00:00Z`);
  const windowDates: string[] = [];
  for (let d = 0; d < days; d++) {
    const date = new Date(anchor.getTime() - d * 86_400_000);
    windowDates.push(date.toISOString().slice(0, 10));
  }
  const windowDateSet = new Set(windowDates);

  const dailyMap = new Map<string, Record<string, number>>();
  const totals: Record<string, number> = {};
  for (const rank of RANK_NAMES) totals[rank] = 0;

  if (mode === 'users') {
    const sessionBestDaily = new Map<string, { date: string; rankIdx: number }>();
    const sessionBestOverall = new Map<string, number>();

    for (const row of rows) {
      if (!row.session_id) continue;
      const isoStr = row.achieved_at.includes('T')
        ? row.achieved_at
        : `${row.achieved_at.replace(' ', 'T')}Z`;
      const utcDate = new Date(isoStr);
      const dateStr = getHelsinkiDateString(utcDate);
      if (!windowDateSet.has(dateStr)) continue;

      const key = `${dateStr}:${row.session_id}`;
      const idx = RANK_INDEX.get(row.rank) ?? 0;

      const existingDaily = sessionBestDaily.get(key);
      if (!existingDaily || idx > existingDaily.rankIdx) {
        sessionBestDaily.set(key, { date: dateStr, rankIdx: idx });
      }

      const existingOverall = sessionBestOverall.get(row.session_id);
      if (existingOverall === undefined || idx > existingOverall) {
        sessionBestOverall.set(row.session_id, idx);
      }
    }

    for (const { date, rankIdx } of sessionBestDaily.values()) {
      if (!dailyMap.has(date)) {
        dailyMap.set(date, Object.fromEntries(RANK_NAMES.map((r) => [r, 0])));
      }
      const rankName = RANK_NAMES[rankIdx]!;
      dailyMap.get(date)![rankName]!++;
    }

    for (const rankIdx of sessionBestOverall.values()) {
      const rankName = RANK_NAMES[rankIdx]!;
      totals[rankName]!++;
    }
  } else {
    for (const row of rows) {
      const isoStr = row.achieved_at.includes('T')
        ? row.achieved_at
        : `${row.achieved_at.replace(' ', 'T')}Z`;
      const utcDate = new Date(isoStr);
      const dateStr = getHelsinkiDateString(utcDate);
      if (!windowDateSet.has(dateStr)) continue;

      if (!dailyMap.has(dateStr)) {
        dailyMap.set(dateStr, Object.fromEntries(RANK_NAMES.map((r) => [r, 0])));
      }
      const dayCounts = dailyMap.get(dateStr)!;
      if (dayCounts[row.rank] !== undefined) dayCounts[row.rank]!++;
      if (totals[row.rank] !== undefined) totals[row.rank]!++;
    }
  }

  const daily: Array<{
    date: string;
    counts: Record<string, number>;
    total: number;
  }> = [];

  for (const dateStr of windowDates) {
    const counts = dailyMap.get(dateStr) ?? Object.fromEntries(RANK_NAMES.map((r) => [r, 0]));
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    daily.push({ date: dateStr, counts, total });
  }

  return { days, daily, totals, mode };
}

export async function getFailedGuessRows(
  db: Kysely<Database>,
  days: number,
): Promise<FailedGuessStatRow[]> {
  const cutoff = getHelsinkiDateString(new Date(Date.now() - days * 86_400_000));
  const rows = await db
    .selectFrom('failed_guesses')
    .select(['puzzle_date', 'word', 'count'])
    .where('puzzle_date', '>=', cutoff)
    .orderBy('puzzle_date', 'desc')
    .orderBy('count', 'desc')
    .orderBy('word', 'asc')
    .execute();

  return rows.map((r) => ({
    puzzle_date: r.puzzle_date,
    word: r.word,
    count: Number(r.count),
  }));
}

export function groupFailedGuessesByDay(rows: FailedGuessStatRow[], days: number) {
  const totalsByDay = new Map<string, number>();
  const wordsByDay = new Map<string, Array<{ word: string; count: number }>>();

  for (const row of rows) {
    totalsByDay.set(row.puzzle_date, (totalsByDay.get(row.puzzle_date) ?? 0) + row.count);

    if (!wordsByDay.has(row.puzzle_date)) {
      wordsByDay.set(row.puzzle_date, []);
    }

    const words = wordsByDay.get(row.puzzle_date)!;
    if (words.length < 50) {
      words.push({ word: row.word, count: row.count });
    }
  }

  const todayHki = getHelsinkiDateString();
  const anchor = new Date(`${todayHki}T12:00:00Z`);

  const daily: Array<{
    date: string;
    total_count: number;
    words: Array<{ word: string; count: number }>;
  }> = [];

  for (let d = 0; d < days; d++) {
    const date = new Date(anchor.getTime() - d * 86_400_000);
    const dateStr = date.toISOString().slice(0, 10);
    daily.push({
      date: dateStr,
      total_count: totalsByDay.get(dateStr) ?? 0,
      words: wordsByDay.get(dateStr) ?? [],
    });
  }

  const grandTotal = daily.reduce((sum, day) => sum + day.total_count, 0);
  return { days, daily, grand_total: grandTotal };
}

export async function getWordFindRows(
  db: Kysely<Database>,
  puzzleNumber: number,
): Promise<WordFindStatRow[]> {
  const rows = await db
    .selectFrom('word_finds')
    .select(['word', 'count'])
    .where('puzzle_number', '=', puzzleNumber)
    .orderBy('count', 'asc')
    .orderBy('word', 'asc')
    .execute();

  return rows.map((r) => ({
    word: r.word,
    count: Number(r.count),
  }));
}

export interface HardestWordsOptions {
  minPuzzles: number;
  maxFindRate: number;
  limit: number;
}

/**
 * Compute cross-puzzle lowest-find-rate valid words across active puzzles
 * that have at least 5 finds for their most-found word (MAX(count) >= 5).
 */
export async function getHardestWordsAcrossPuzzles(
  db: Kysely<Database>,
  options: HardestWordsOptions,
): Promise<AdminHardestWordsResponse> {
  const qualifyingRows = await db
    .selectFrom('word_finds')
    .select('puzzle_number')
    .groupBy('puzzle_number')
    .having((eb) => eb.fn.max('count'), '>=', 5)
    .execute();

  const qualifyingSlots = qualifyingRows.map((r) => Number(r.puzzle_number));
  if (qualifyingSlots.length === 0) {
    return { puzzles_analyzed: 0, words: [] };
  }

  const [findRows, activePuzzles, blockedRows] = await Promise.all([
    db
      .selectFrom('word_finds')
      .select(['puzzle_number', 'word', 'count'])
      .where('puzzle_number', 'in', qualifyingSlots)
      .execute(),
    db
      .selectFrom('puzzles')
      .select(['slot', 'computed_data'])
      .where('is_active', '=', 1)
      .where('slot', 'in', qualifyingSlots)
      .execute(),
    db.selectFrom('blocked_words').select('word').execute(),
  ]);
  const blockedSet = new Set(blockedRows.map((r) => normalizeWord(r.word)));

  const findsBySlot = new Map<number, Map<string, number>>();
  const maxBySlot = new Map<number, number>();

  for (const row of findRows) {
    const slot = Number(row.puzzle_number);
    const count = Number(row.count);
    let slotMap = findsBySlot.get(slot);
    if (!slotMap) {
      slotMap = new Map<string, number>();
      findsBySlot.set(slot, slotMap);
    }
    slotMap.set(row.word, count);
    const prevMax = maxBySlot.get(slot) ?? 0;
    if (count > prevMax) {
      maxBySlot.set(slot, count);
    }
  }

  let puzzlesAnalyzed = 0;
  const statsByWord = new Map<
    string,
    { puzzles_appeared: number; total_finds: number; estimated_players: number }
  >();

  for (const puzzle of activePuzzles) {
    const slot = Number(puzzle.slot);
    const puzMax = maxBySlot.get(slot) ?? 0;
    if (puzMax < 5) continue;

    const parsed = parseComputedPuzzleData(puzzle.computed_data);
    if (!parsed) continue;

    puzzlesAnalyzed += 1;
    const slotFinds = findsBySlot.get(slot);

    for (const word of parsed.words) {
      if (blockedSet.has(normalizeWord(word))) continue;
      let entry = statsByWord.get(word);
      if (!entry) {
        entry = { puzzles_appeared: 0, total_finds: 0, estimated_players: 0 };
        statsByWord.set(word, entry);
      }
      entry.puzzles_appeared += 1;
      entry.total_finds += slotFinds?.get(word) ?? 0;
      entry.estimated_players += puzMax;
    }
  }

  const words = Array.from(statsByWord.entries())
    .map(([word, entry]) => ({
      word,
      puzzles_appeared: entry.puzzles_appeared,
      total_finds: entry.total_finds,
      estimated_players: entry.estimated_players,
      find_rate: entry.estimated_players > 0 ? entry.total_finds / entry.estimated_players : 0,
    }))
    .filter(
      (item) =>
        item.puzzles_appeared >= options.minPuzzles && item.find_rate <= options.maxFindRate,
    )
    .sort((a, b) => {
      if (a.find_rate !== b.find_rate) return a.find_rate - b.find_rate;
      if (a.puzzles_appeared !== b.puzzles_appeared) return b.puzzles_appeared - a.puzzles_appeared;
      return compareFinnishAlphabetically(a.word, b.word);
    })
    .slice(0, options.limit);

  return {
    puzzles_analyzed: puzzlesAnalyzed,
    words,
  };
}
