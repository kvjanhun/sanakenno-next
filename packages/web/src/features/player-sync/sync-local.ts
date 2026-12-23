import {
  emptyStats,
  getHelsinkiDateString,
  STATS_STORAGE_KEY,
  type PlayerPreferences,
  type PlayerStats,
  type SyncProgressPayload,
  type SyncPuzzleState,
} from '@sanakenno/shared';
import { filterVisibleHintIds } from '../gameplay/hint-ids.js';
import {
  getRawStorage,
  HINT_NUDGE_DISMISSED_KEY,
  isPuzzleRevealed,
  loadFromStorage,
  puzzleStateKey,
  readSavedPuzzleState,
  removeFromStorage,
  resolvePersistedElapsedMs,
  saveToStorage,
  type PersistedPuzzleState,
} from '../gameplay/storage.js';
import { useUiStore } from '../gameplay/useUiStore.js';
import { PREFERENCES_UPDATED_AT_KEY, usePaletteStore } from '../theme/usePaletteStore.js';
import { useThemePreferenceStore } from '../theme/useThemePreferenceStore.js';

export function gatherLocalData(): {
  stats: PlayerStats;
  puzzle_states: SyncPuzzleState[];
} {
  const stats = loadFromStorage<PlayerStats>(STATS_STORAGE_KEY) ?? emptyStats();
  const puzzle_states: SyncPuzzleState[] = [];
  const statsBySlot = new Map(stats.records.map((r) => [r.puzzle_number, r]));
  const candidateSlots = new Set<number>(statsBySlot.keys());

  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      for (let i = 0; i < window.localStorage.length; i++) {
        const key = window.localStorage.key(i);
        const stateMatch = key ? /^sanakenno_state_(\d+)$/.exec(key) : null;
        if (stateMatch?.[1]) {
          candidateSlots.add(Number(stateMatch[1]));
          continue;
        }
        const revealedMatch = key ? /^revealed_(\d+)$/.exec(key) : null;
        if (revealedMatch?.[1] && window.localStorage.getItem(key!) === 'true') {
          candidateSlots.add(Number(revealedMatch[1]));
        }
      }
    } catch {
      // Ignore storage enumeration issues
    }
  }

  for (const puzzleNumber of candidateSlots) {
    const revealed = isPuzzleRevealed(puzzleNumber);
    const raw = getRawStorage(puzzleStateKey(puzzleNumber));
    const statsRecord = statsBySlot.get(puzzleNumber);
    if (!raw) {
      if (revealed) {
        puzzle_states.push({
          puzzle_number: puzzleNumber,
          found_words: [],
          score: 0,
          hints_unlocked: [],
          started_at: 0,
          total_paused_ms: 0,
          score_before_hints: null,
          revealed: true,
          elapsed_ms: statsRecord?.elapsed_ms ?? 0,
        });
      }
      continue;
    }
    try {
      const saved = JSON.parse(raw) as PersistedPuzzleState;
      const foundWords = Array.isArray(saved.foundWords) ? saved.foundWords : [];
      const hintsUnlocked = filterVisibleHintIds(saved.hintsUnlocked ?? []);
      if (!revealed && !statsRecord && foundWords.length === 0 && hintsUnlocked.length === 0) {
        continue;
      }
      const elapsedMs = resolvePersistedElapsedMs(saved, statsRecord?.elapsed_ms ?? 0);
      puzzle_states.push({
        puzzle_number: puzzleNumber,
        found_words: foundWords,
        score: saved.score ?? 0,
        hints_unlocked: hintsUnlocked,
        started_at: 0,
        total_paused_ms: 0,
        score_before_hints: hintsUnlocked.length > 0 ? (saved.scoreBeforeHints ?? null) : null,
        elapsed_ms: elapsedMs,
        ...(revealed ? { revealed: true } : {}),
      });
    } catch {
      if (revealed) {
        puzzle_states.push({
          puzzle_number: puzzleNumber,
          found_words: [],
          score: 0,
          hints_unlocked: [],
          started_at: 0,
          total_paused_ms: 0,
          score_before_hints: null,
          revealed: true,
          elapsed_ms: statsRecord?.elapsed_ms ?? 0,
        });
      }
    }
  }

  return { stats, puzzle_states };
}

export function buildRevealedSyncPayload(puzzleNumber: number): SyncProgressPayload {
  const saved = readSavedPuzzleState(puzzleNumber);
  const stats = loadFromStorage<PlayerStats>(STATS_STORAGE_KEY);
  const record = stats?.records.find((r) => r.puzzle_number === puzzleNumber);
  const hintsUnlocked = filterVisibleHintIds(saved?.hintsUnlocked ?? []);
  const elapsedMs = saved
    ? resolvePersistedElapsedMs(saved, record?.elapsed_ms ?? 0)
    : (record?.elapsed_ms ?? 0);
  return {
    puzzle_number: puzzleNumber,
    date: record?.date ?? getHelsinkiDateString(),
    found_words: saved?.foundWords ?? [],
    score: saved?.score ?? 0,
    hints_unlocked: hintsUnlocked,
    started_at: 0,
    total_paused_ms: 0,
    score_before_hints: hintsUnlocked.length > 0 ? (saved?.scoreBeforeHints ?? null) : null,
    revealed: true,
    max_score: record?.max_score ?? 0,
    elapsed_ms: elapsedMs,
  };
}

export function clearAllLocalProgress(): void {
  removeFromStorage(STATS_STORAGE_KEY);
  clearLocalHintNudgeState();
  if (typeof window === 'undefined') return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key && (key.startsWith('sanakenno_state_') || key.startsWith('revealed_'))) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // ignore quota/storage issues
  }
}

function isHintNudgeDismissedLocally(): boolean {
  return (
    useUiStore.getState().hintNudgeDismissed ||
    loadFromStorage<boolean>(HINT_NUDGE_DISMISSED_KEY) === true
  );
}

export function clearLocalHintNudgeState(): void {
  useUiStore.getState().clearHintNudgePersistenceLocal();
}

export function hasPendingLocalPreferences(): boolean {
  const localTs = loadFromStorage<string>(PREFERENCES_UPDATED_AT_KEY);
  return Boolean((localTs && Date.parse(localTs) > 0) || isHintNudgeDismissedLocally());
}

export function buildLocalPreferences(): PlayerPreferences {
  const hintNudgeDismissed = isHintNudgeDismissedLocally();
  return {
    themeId: usePaletteStore.getState().themeId,
    themePreference: useThemePreferenceStore.getState().preference,
    ...(hintNudgeDismissed ? { hintNudgeDismissed: true } : {}),
    updated_at: loadFromStorage<string>(PREFERENCES_UPDATED_AT_KEY) ?? new Date(0).toISOString(),
  };
}

export function applyServerPreferences(
  server: PlayerPreferences | null | undefined,
  syncPush: () => void,
): void {
  const localTs = loadFromStorage<string>(PREFERENCES_UPDATED_AT_KEY) ?? new Date(0).toISOString();
  const localDismissed = isHintNudgeDismissedLocally();

  if (!server) {
    if (Date.parse(localTs) > 0 || localDismissed) syncPush();
    return;
  }

  if (server.hintNudgeDismissed && !localDismissed) {
    useUiStore.getState().setHintNudgeDismissedLocal(true);
  }

  const needsPushForDismissed = localDismissed && !server.hintNudgeDismissed;

  if (Date.parse(localTs) >= Date.parse(server.updated_at)) {
    if (Date.parse(localTs) > Date.parse(server.updated_at) || needsPushForDismissed) {
      syncPush();
    }
    return;
  }

  if (server.themeId) usePaletteStore.getState().setLocal(server.themeId);
  if (server.themePreference) {
    useThemePreferenceStore.getState().setLocal(server.themePreference);
  }
  saveToStorage(PREFERENCES_UPDATED_AT_KEY, server.updated_at);

  if (needsPushForDismissed) {
    syncPush();
  }
}
