import {
  rankForScore,
  rankIndex,
  STATS_STORAGE_KEY,
  type ArchiveEntry,
  type PlayerStats,
} from '@sanakenno/shared';
import { isPuzzleRevealed, loadFromStorage, readSavedPuzzleState } from '../gameplay/storage.js';

export interface ArchiveProgressSummary {
  playedCount: number;
  fullBoardCount: number;
  totalCount: number;
  nextUnplayed: ArchiveEntry | null;
}

export interface ArchivePlayStatus {
  played: boolean;
  rank: string | null;
  wordsFound: number;
  isFullBoard: boolean;
  isRevealed: boolean;
}

/** Load persisted player stats once so calendar grids can reuse them across all days. */
export function loadArchivePlayerStats(): PlayerStats | null {
  return loadFromStorage<PlayerStats>(STATS_STORAGE_KEY);
}

/** Format a YYYY-MM-DD date string as Finnish short date (e.g. "ma 31.3."). */
export function formatFinnishDate(dateStr: string): string {
  const date = new Date(dateStr + 'T12:00:00');
  return date.toLocaleDateString('fi-FI', {
    weekday: 'short',
    day: 'numeric',
    month: 'numeric',
  });
}

/** Format year and 0-indexed month as Finnish month name and year (e.g. "Maaliskuu 2026"). */
export function formatFinnishMonth(year: number, monthIndex: number): string {
  const d = new Date(Date.UTC(year, monthIndex, 1, 12, 0, 0));
  const monthName = d.toLocaleDateString('fi-FI', { month: 'long', timeZone: 'UTC' });
  return `${monthName.charAt(0).toUpperCase() + monthName.slice(1)} ${year}`;
}

export function getArchivePlayStatus(
  puzzleNumber: number,
  maxScore: number,
  preloadedStats?: PlayerStats | null,
): ArchivePlayStatus {
  const isRevealed = isPuzzleRevealed(puzzleNumber);
  const stats = preloadedStats !== undefined ? preloadedStats : loadArchivePlayerStats();
  const record = stats?.records.find((r) => r.puzzle_number === puzzleNumber);

  if (isRevealed) {
    if (record && record.words_found > 0) {
      const score = record.best_score;
      const derivedRank = rankForScore(score, maxScore);
      const rank =
        record.best_rank && rankIndex(record.best_rank) > rankIndex(derivedRank)
          ? record.best_rank
          : derivedRank;
      const isFullBoard = rank === 'Täysi kenno' || (maxScore > 0 && score >= maxScore);

      return {
        played: true,
        rank,
        wordsFound: record.words_found,
        isFullBoard,
        isRevealed: true,
      };
    }

    return {
      played: false,
      rank: null,
      wordsFound: 0,
      isFullBoard: false,
      isRevealed: true,
    };
  }

  const state = readSavedPuzzleState(puzzleNumber);
  const stateWords = state && Array.isArray(state.foundWords) ? state.foundWords.length : 0;
  const recordWords = record?.words_found ?? 0;
  const wordsFound = Math.max(stateWords, recordWords);

  if (wordsFound === 0) {
    return {
      played: false,
      rank: null,
      wordsFound: 0,
      isFullBoard: false,
      isRevealed: false,
    };
  }

  const stateScore = stateWords > 0 && typeof state?.score === 'number' ? state.score : 0;
  const recordScore = recordWords > 0 ? record!.best_score : 0;
  const score = Math.max(stateScore, recordScore);
  const derivedRank = rankForScore(score, maxScore);
  const rank =
    record && recordWords > 0 && rankIndex(record.best_rank) > rankIndex(derivedRank)
      ? record.best_rank
      : derivedRank;
  const isFullBoard = rank === 'Täysi kenno' || (maxScore > 0 && score >= maxScore);

  return {
    played: true,
    rank,
    wordsFound,
    isFullBoard,
    isRevealed: false,
  };
}

/** Summarize overall archive progress and pick the most recent unplayed, unrevealed past puzzle. */
export function summarizeArchiveProgress(
  entries: ArchiveEntry[],
  stats: PlayerStats | null,
): ArchiveProgressSummary {
  let playedCount = 0;
  let fullBoardCount = 0;
  let nextUnplayed: ArchiveEntry | null = null;

  const sortedDesc = [...entries].sort((a, b) => b.date.localeCompare(a.date));
  for (const entry of sortedDesc) {
    const status = getArchivePlayStatus(entry.puzzle_number, entry.max_score, stats);
    if (status.played) {
      playedCount += 1;
      if (status.isFullBoard) fullBoardCount += 1;
    } else if (!status.isRevealed && !entry.is_today && nextUnplayed === null) {
      nextUnplayed = entry;
    }
  }

  return {
    playedCount,
    fullBoardCount,
    totalCount: entries.length,
    nextUnplayed,
  };
}
