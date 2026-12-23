import { useMemo } from 'react';
import {
  deriveHintData,
  type DerivedHintData,
  type PairEntry,
  type SuffixEntry,
} from '@sanakenno/shared';
import {
  filterVisibleHintIds,
  isVisibleHintId,
  VISIBLE_HINT_IDS,
  type VisibleHintId,
} from './hint-ids.js';
import { useGameStore } from './useGameStore.js';

export {
  filterVisibleHintIds,
  isVisibleHintId,
  VISIBLE_HINT_IDS,
  type DerivedHintData,
  type PairEntry,
  type SuffixEntry,
  type VisibleHintId,
};

/**
 * Subscribe to the Zustand game store and return memoised derived hint data.
 */
export function useHintData(): DerivedHintData | null {
  const puzzle = useGameStore((s) => s.puzzle);
  const foundWords = useGameStore((s) => s.foundWords);

  return useMemo(() => {
    if (!puzzle) return null;
    const allLetters = new Set<string>([puzzle.center, ...puzzle.letters]);
    return deriveHintData(puzzle.hint_data, foundWords, allLetters);
  }, [puzzle, foundWords]);
}
