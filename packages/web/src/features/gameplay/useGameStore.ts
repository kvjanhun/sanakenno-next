import { create } from 'zustand';
import {
  buildShareText,
  getHelsinkiDateString,
  isPangram,
  MAX_WORD_LENGTH,
  rankForScore,
  recalcScore,
  scoreWord,
  STATS_STORAGE_KEY,
  type HintData,
  type PlayerStats,
  type PuzzleResponse,
} from '@sanakenno/shared';
import { postFailedGuess } from '../../api/client.js';
import { useAuthStore } from '../player-sync/useAuthStore.js';
import { handleAcceptedWordEffects, handleHintUnlockedEffects } from './gameplay-effects.js';
import { hashWord } from './hash.js';
import { filterVisibleHintIds, isVisibleHintId } from './hint-ids.js';
import {
  isPuzzleRevealed,
  loadFromStorage,
  puzzleStateKey,
  readSavedPuzzleState,
  recordLocalStatsUpdate,
  resolvePersistedElapsedMs,
  saveToStorage,
  shareText,
  type PersistedPuzzleState,
} from './storage.js';
import { useUiStore } from './useUiStore.js';

export type { HintData };
export type Puzzle = PuzzleResponse;

export interface GameState {
  puzzle: Puzzle | null;
  outerLetters: string[];
  currentWord: string;
  foundWords: Set<string>;
  score: number;
  hintsUnlocked: Set<string>;
  scoreBeforeHints: number | null;
  elapsedMs: number;
  timerEpoch: number;

  center: () => string;
  allLetters: () => Set<string>;
  wordHashSet: () => Set<string>;
  rank: () => string;
  recentFoundWords: () => string[];
  sortedFoundWords: () => string[];

  loadPuzzle: (puzzle: Puzzle) => Promise<void>;
  addLetter: (letter: string) => void;
  deleteLetter: () => void;
  clearWord: () => void;
  shuffleLetters: () => void;
  submitWord: () => Promise<void>;
  unlockHint: (id: string) => void;
  tickTimer: (elapsedMs: number) => void;
  saveState: () => void;
  loadState: () => Promise<void>;
  copyStatus: () => Promise<void>;
  reset: () => void;
}

let liveElapsedMsReader: (() => number) | null = null;

/** Register the active `useGameTimer` reader so word/hint submissions capture live foreground time. */
export function setLiveElapsedMsReader(reader: (() => number) | null): void {
  liveElapsedMsReader = reader;
}

function readCurrentElapsedMs(storedElapsedMs: number): number {
  const live = liveElapsedMsReader ? liveElapsedMsReader() : storedElapsedMs;
  return Math.max(storedElapsedMs, Number.isFinite(live) && live > 0 ? Math.floor(live) : 0);
}

function fisherYatesShuffle<T>(arr: readonly T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = a[i]!;
    a[i] = a[j]!;
    a[j] = tmp;
  }
  return a;
}

function rejectWord(msg: string, resubmittedWord: string | null = null): void {
  const ui = useUiStore.getState();
  ui.triggerWordShake(resubmittedWord);
  ui.showToast(msg, 'error', 2000, '', 'ok', () => {
    if (useUiStore.getState().wordRejected) {
      useUiStore.getState().clearWordRejection();
      useGameStore.setState({ currentWord: '' });
    }
  });
}

export const useGameStore = create<GameState>()((set, get) => ({
  puzzle: null,
  outerLetters: [],
  currentWord: '',
  foundWords: new Set<string>(),
  score: 0,
  hintsUnlocked: new Set<string>(),
  scoreBeforeHints: null,
  elapsedMs: 0,
  timerEpoch: 0,

  center: () => get().puzzle?.center ?? '',
  allLetters: () => {
    const { puzzle, outerLetters } = get();
    const s = new Set<string>(outerLetters);
    if (puzzle) s.add(puzzle.center);
    return s;
  },
  wordHashSet: () => new Set<string>(get().puzzle?.word_hashes ?? []),
  rank: () => rankForScore(get().score, get().puzzle?.max_score ?? 0),
  recentFoundWords: () => [...get().foundWords].reverse(),
  sortedFoundWords: () => [...get().foundWords].sort((a, b) => a.localeCompare(b, 'fi')),

  loadPuzzle: async (data: Puzzle) => {
    const prev = get();
    if (prev.puzzle && liveElapsedMsReader) {
      const live = readCurrentElapsedMs(prev.elapsedMs);
      if (live > prev.elapsedMs) {
        set({ elapsedMs: live });
        get().saveState();
      }
    }
    void useAuthStore.getState().flushPendingSync();
    useUiStore.getState().setCelebration(null);
    useUiStore.getState().clearWordRejection();
    useUiStore.getState().resetGuessNudge();
    useUiStore.getState().setHintsHidden(true);
    set({
      puzzle: data,
      outerLetters: data.letters.filter((l) => l !== data.center),
      currentWord: '',
      foundWords: new Set<string>(),
      score: 0,
      hintsUnlocked: new Set<string>(),
      scoreBeforeHints: null,
      elapsedMs: 0,
    });
    await get().loadState();
  },

  addLetter: (letter: string) => {
    const ui = useUiStore.getState();
    if (ui.wordRejected) {
      ui.clearWordRejection();
      set({ currentWord: letter });
      return;
    }
    set((s) =>
      s.currentWord.length >= MAX_WORD_LENGTH ? s : { currentWord: s.currentWord + letter },
    );
  },

  deleteLetter: () => {
    const ui = useUiStore.getState();
    if (ui.wordRejected) {
      ui.clearWordRejection();
      set({ currentWord: '' });
      return;
    }
    set((s) => ({ currentWord: s.currentWord.slice(0, -1) }));
  },

  clearWord: () => {
    const ui = useUiStore.getState();
    if (ui.wordRejected) {
      ui.clearWordRejection();
    }
    set({ currentWord: '' });
  },

  shuffleLetters: () => {
    useUiStore.getState().triggerShuffleSpin();
    set((s) => ({ outerLetters: fisherYatesShuffle(s.outerLetters) }));
  },

  submitWord: async () => {
    const state = get();
    const { puzzle, currentWord, foundWords } = state;
    if (!puzzle) return;

    const normalized = currentWord.toLowerCase().replace(/-/g, '');
    if (normalized.length < 4) return rejectWord('Liian lyhyt!');
    if (!normalized.includes(puzzle.center)) {
      return rejectWord(`Kirjain '${puzzle.center.toUpperCase()}' puuttuu!`);
    }

    const validLetters = state.allLetters();
    for (const ch of normalized) {
      if (!validLetters.has(ch)) return rejectWord('Käytä vain annettuja kirjaimia!');
    }
    if (foundWords.has(normalized)) return rejectWord('Löysit jo tämän!', normalized);

    const wordHash = await hashWord(normalized);
    const fresh = get();
    if (
      !fresh.puzzle ||
      fresh.puzzle.puzzle_number !== puzzle.puzzle_number ||
      fresh.foundWords.has(normalized)
    ) {
      return;
    }

    if (!fresh.wordHashSet().has(wordHash)) {
      if (!isPuzzleRevealed(fresh.puzzle.puzzle_number)) {
        postFailedGuess({
          word: normalized,
          date:
            useUiStore.getState().viewingPuzzleDate ?? fresh.puzzle.date ?? getHelsinkiDateString(),
        });
      }
      const ui = useUiStore.getState();
      const fails = ui.recordFailedGuess();
      const visibleHintsUnlocked = filterVisibleHintIds(fresh.hintsUnlocked);
      const todayHelsinki = getHelsinkiDateString();
      const shouldNudge =
        fails === 3 &&
        ui.canShowHintNudge(todayHelsinki) &&
        ui.hintsHidden &&
        fresh.foundWords.size >= 1 &&
        visibleHintsUnlocked.length === 0 &&
        fresh.score * 100 < 40 * fresh.puzzle.max_score;
      if (shouldNudge) {
        ui.showHintNudge({ recordDate: todayHelsinki });
      }
      return rejectWord('Ei sanakirjassa');
    }

    const freshValidLetters = fresh.allLetters();
    const pts = scoreWord(normalized, freshValidLetters);
    const pangram = isPangram(normalized, freshValidLetters);
    const newFoundWords = new Set(fresh.foundWords).add(normalized);
    const newScore = fresh.score + pts;
    const previousRank = rankForScore(fresh.score, fresh.puzzle.max_score);
    const newRank = rankForScore(newScore, fresh.puzzle.max_score);
    const visibleHintsUnlocked = filterVisibleHintIds(fresh.hintsUnlocked);
    const bestNoHintScore =
      visibleHintsUnlocked.length === 0 ? newScore : (fresh.scoreBeforeHints ?? 0);

    const currentElapsedMs = readCurrentElapsedMs(fresh.elapsedMs);
    useUiStore.getState().clearWordRejection();
    useUiStore.getState().resetFailedGuessStreak();
    set({
      foundWords: newFoundWords,
      score: newScore,
      currentWord: '',
      elapsedMs: currentElapsedMs,
    });
    get().saveState();

    handleAcceptedWordEffects({
      normalized,
      pts,
      pangram,
      newFoundWords,
      previousScore: fresh.score,
      newScore,
      previousRank,
      newRank,
      visibleHintsUnlocked,
      bestNoHintScore,
      validLetters: freshValidLetters,
      puzzle: fresh.puzzle,
      elapsedMs: currentElapsedMs,
      scoreBeforeHints: fresh.scoreBeforeHints,
      foundWords: fresh.foundWords,
    });
  },

  unlockHint: (id: string) => {
    const state = get();
    if (!state.puzzle || !isVisibleHintId(id) || state.hintsUnlocked.has(id)) return;
    const wasFirstHint = filterVisibleHintIds(state.hintsUnlocked).length === 0;
    const nextHints = new Set(state.hintsUnlocked).add(id);
    const nextScoreBeforeHints = wasFirstHint ? state.score : state.scoreBeforeHints;
    const currentElapsedMs = readCurrentElapsedMs(state.elapsedMs);

    useUiStore.getState().setHintsHidden(false);
    set({
      hintsUnlocked: nextHints,
      elapsedMs: currentElapsedMs,
      ...(wasFirstHint ? { scoreBeforeHints: state.score } : {}),
    });
    get().saveState();

    handleHintUnlockedEffects({
      puzzle: state.puzzle,
      foundWords: state.foundWords,
      score: state.score,
      visibleHintsUnlocked: filterVisibleHintIds(nextHints),
      scoreBeforeHints: nextScoreBeforeHints,
      elapsedMs: currentElapsedMs,
      validLetters: state.allLetters(),
      wasFirstHint,
    });
  },

  tickTimer: (elapsedMs: number) => {
    const nextElapsed = Math.max(get().elapsedMs, Math.max(0, Math.floor(elapsedMs)));
    set({ elapsedMs: nextElapsed });
    get().saveState();
  },

  saveState: () => {
    const { puzzle, foundWords, score, hintsUnlocked, elapsedMs, scoreBeforeHints } = get();
    if (!puzzle) return;
    const data: PersistedPuzzleState = {
      foundWords: [...foundWords],
      score,
      hintsUnlocked: filterVisibleHintIds(hintsUnlocked),
      elapsedMs: Math.max(0, Math.floor(elapsedMs)),
      scoreBeforeHints,
    };
    saveToStorage(puzzleStateKey(puzzle.puzzle_number), data);
  },

  loadState: async () => {
    const { puzzle } = get();
    if (!puzzle) return;
    const saved = readSavedPuzzleState(puzzle.puzzle_number);
    if (!saved) {
      set((s) => ({
        foundWords: new Set<string>(),
        score: 0,
        hintsUnlocked: new Set<string>(),
        scoreBeforeHints: null,
        elapsedMs: 0,
        timerEpoch: s.timerEpoch + 1,
      }));
      useUiStore.getState().setHintsHidden(true);
      return;
    }

    const hashSet = new Set(puzzle.word_hashes);
    const validWords: string[] = [];
    for (const word of saved.foundWords) {
      if (hashSet.has(await hashWord(word))) validWords.push(word);
    }

    const allLetters = new Set<string>([puzzle.center, ...puzzle.letters]);
    const score = recalcScore(validWords, allLetters);
    const visibleHints = filterVisibleHintIds(saved.hintsUnlocked ?? []);
    const existingStats = loadFromStorage<PlayerStats>(STATS_STORAGE_KEY)?.records.find(
      (r) => r.puzzle_number === puzzle.puzzle_number,
    );
    const elapsedMs = resolvePersistedElapsedMs(saved, existingStats?.elapsed_ms ?? 0);

    set((s) => ({
      foundWords: new Set(validWords),
      score,
      hintsUnlocked: new Set(visibleHints),
      scoreBeforeHints: saved.scoreBeforeHints ?? null,
      elapsedMs,
      timerEpoch: s.timerEpoch + 1,
    }));

    const needsMigration =
      saved.elapsedMs === undefined ||
      saved.startedAt !== undefined ||
      saved.totalPausedMs !== undefined ||
      saved.lastActiveAt !== undefined;
    if (
      score !== saved.score ||
      validWords.length !== saved.foundWords.length ||
      elapsedMs !== saved.elapsedMs ||
      needsMigration
    ) {
      saveToStorage<PersistedPuzzleState>(puzzleStateKey(puzzle.puzzle_number), {
        foundWords: validWords,
        score,
        hintsUnlocked: visibleHints,
        elapsedMs,
        scoreBeforeHints: saved.scoreBeforeHints ?? null,
      });
    }

    const hasHintsOpened = visibleHints.length > 0;
    useUiStore.getState().setHintsHidden(!hasHintsOpened);

    if (validWords.length > 0) {
      const viewingDate = useUiStore.getState().viewingPuzzleDate;
      const isDaily =
        viewingDate === null && (puzzle.date ? puzzle.date === getHelsinkiDateString() : true);
      const newRank = rankForScore(score, puzzle.max_score);
      const bestNoHintScore = visibleHints.length === 0 ? score : (saved.scoreBeforeHints ?? 0);

      recordLocalStatsUpdate({
        puzzleNumber: puzzle.puzzle_number,
        dateStr: viewingDate ?? puzzle.date ?? getHelsinkiDateString(),
        rank: newRank,
        score,
        maxScore: puzzle.max_score,
        foundWords: new Set(validWords),
        validLetters: allLetters,
        hintsUsed: visibleHints.length,
        elapsedMs,
        bestNoHintScore,
        isDaily,
      });
    }
  },

  copyStatus: async () => {
    const { puzzle, score, hintsUnlocked, scoreBeforeHints } = get();
    if (!puzzle) return;
    const text = buildShareText({
      displayNumber: puzzle.display_number,
      score,
      maxScore: puzzle.max_score,
      hintsUnlocked,
      scoreBeforeHints,
    });
    if ((await shareText(text)) === 'clipboard') {
      useUiStore.getState().setShareCopied(true);
      setTimeout(() => useUiStore.getState().setShareCopied(false), 2000);
    }
  },

  reset: () => {
    useUiStore.getState().resetUi();
    set((s) => ({
      puzzle: null,
      outerLetters: [],
      currentWord: '',
      foundWords: new Set<string>(),
      score: 0,
      hintsUnlocked: new Set<string>(),
      scoreBeforeHints: null,
      elapsedMs: 0,
      timerEpoch: s.timerEpoch + 1,
    }));
  },
}));

useAuthStore.subscribe((state, prevState) => {
  if (state.syncRevision !== prevState.syncRevision) {
    void useGameStore.getState().loadState();
  }
});
