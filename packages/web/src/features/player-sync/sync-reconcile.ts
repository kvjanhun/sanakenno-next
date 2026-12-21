import {
  AUTH_TOKEN_STORAGE_KEY,
  emptyStats,
  getHelsinkiDateString,
  isPuzzleStateBetterThanServer,
  isStatsRecordBetterThanServer,
  mergePuzzleState,
  mergeStatsRecord,
  rankForScore,
  rankIndex,
  STATS_STORAGE_KEY,
  type PlayerPreferences,
  type PlayerStats,
  type SyncPayload,
  type SyncProgressPayload,
  type SyncPuzzleState,
} from '@sanakenno/shared';
import { filterVisibleHintIds } from '../gameplay/hints.js';
import {
  getRawStorage,
  HINT_NUDGE_DISMISSED_KEY,
  isPuzzleRevealed,
  loadFromStorage,
  puzzleStateKey,
  revealedKey,
  saveToStorage,
  setRawStorage,
  type PersistedPuzzleState,
} from '../gameplay/storage.js';
import { useUiStore } from '../gameplay/useUiStore.js';
import { PREFERENCES_UPDATED_AT_KEY, usePaletteStore } from '../theme/usePaletteStore.js';
import { useThemePreferenceStore } from '../theme/useThemePreferenceStore.js';

export { AUTH_TOKEN_STORAGE_KEY, PREFERENCES_UPDATED_AT_KEY };
export const PLAYER_KEY_STORAGE_KEY = 'sanakenno_player_key';
export const LINKED_STATE_STORAGE_KEY = 'sanakenno_device_linked';

export function gatherLocalData(): {
  stats: PlayerStats;
  puzzle_states: SyncPuzzleState[];
} {
  const stats = loadFromStorage<PlayerStats>(STATS_STORAGE_KEY) ?? emptyStats();
  const puzzle_states: SyncPuzzleState[] = [];
  const statsSlotSet = new Set(stats.records.map((r) => r.puzzle_number));
  const candidateSlots = new Set<number>(statsSlotSet);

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
        });
      }
      continue;
    }
    try {
      const saved = JSON.parse(raw) as PersistedPuzzleState;
      const foundWords = Array.isArray(saved.foundWords) ? saved.foundWords : [];
      const hintsUnlocked = filterVisibleHintIds(saved.hintsUnlocked ?? []);
      if (
        !revealed &&
        !statsSlotSet.has(puzzleNumber) &&
        foundWords.length === 0 &&
        hintsUnlocked.length === 0
      ) {
        continue;
      }
      puzzle_states.push({
        puzzle_number: puzzleNumber,
        found_words: foundWords,
        score: saved.score ?? 0,
        hints_unlocked: hintsUnlocked,
        started_at: saved.startedAt ?? 0,
        total_paused_ms: saved.totalPausedMs ?? 0,
        score_before_hints: hintsUnlocked.length > 0 ? (saved.scoreBeforeHints ?? null) : null,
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
        });
      }
    }
  }

  return { stats, puzzle_states };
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

export function pullAndMergeData(payload: SyncPayload, onPushPreferences: () => void): boolean {
  let changed = false;
  const localStats = loadFromStorage<PlayerStats>(STATS_STORAGE_KEY) ?? emptyStats();

  // Hydrate remote revealed flags first so stats merging respects cross-device reveals
  if (payload.puzzle_states) {
    for (const serverState of payload.puzzle_states) {
      if (serverState.revealed && !isPuzzleRevealed(serverState.puzzle_number)) {
        setRawStorage(revealedKey(serverState.puzzle_number), 'true');
        changed = true;
      }
    }
  }

  // Merge stats
  const mergedRecords = [...localStats.records];
  let statsChanged = false;
  if (payload.stats?.records) {
    for (const serverRecord of payload.stats.records) {
      const idx = mergedRecords.findIndex((r) => r.puzzle_number === serverRecord.puzzle_number);
      if (idx === -1) {
        mergedRecords.push(serverRecord);
        statsChanged = true;
      } else {
        const localRecord = mergedRecords[idx]!;
        const mergedRaw = mergeStatsRecord(localRecord, serverRecord);
        let merged = mergedRaw;
        if (serverRecord.max_score > 0) {
          const promotedRank = !isPuzzleRevealed(serverRecord.puzzle_number)
            ? rankForScore(mergedRaw.best_score, serverRecord.max_score)
            : mergedRaw.best_rank;
          merged = {
            ...mergedRaw,
            max_score: serverRecord.max_score,
            best_rank:
              rankIndex(promotedRank) > rankIndex(mergedRaw.best_rank)
                ? promotedRank
                : mergedRaw.best_rank,
          };
        }
        if (JSON.stringify(merged) !== JSON.stringify(localRecord)) {
          mergedRecords[idx] = merged;
          statsChanged = true;
        }
      }
    }
  }

  const statsByPuzzle = new Map<number, number>();
  for (const r of payload.stats?.records ?? []) {
    if (typeof r.elapsed_ms === 'number' && Number.isFinite(r.elapsed_ms) && r.elapsed_ms >= 0) {
      statsByPuzzle.set(r.puzzle_number, r.elapsed_ms);
    }
  }

  // Merge puzzle states
  if (payload.puzzle_states) {
    const now = Date.now();
    for (const serverState of payload.puzzle_states) {
      const stateRevealed =
        Boolean(serverState.revealed) || isPuzzleRevealed(serverState.puzzle_number);
      const key = puzzleStateKey(serverState.puzzle_number);
      const raw = getRawStorage(key);
      const remoteElapsedMs = statsByPuzzle.get(serverState.puzzle_number);
      let finalMergedScore = serverState.score;
      let finalMergedWordCount = serverState.found_words.length;
      if (!raw) {
        const rebasedPausedMs =
          remoteElapsedMs !== undefined && serverState.started_at > 0
            ? Math.max(
                serverState.total_paused_ms,
                Math.max(0, now - serverState.started_at - remoteElapsedMs),
              )
            : serverState.total_paused_ms;
        const newState: PersistedPuzzleState = {
          foundWords: serverState.found_words,
          score: serverState.score,
          hintsUnlocked: serverState.hints_unlocked,
          startedAt: serverState.started_at,
          totalPausedMs: rebasedPausedMs,
          scoreBeforeHints: serverState.score_before_hints,
          ...(remoteElapsedMs !== undefined ? { lastActiveAt: now } : {}),
        };
        saveToStorage(key, newState);
        changed = true;
      } else {
        try {
          const localParsed = JSON.parse(raw) as PersistedPuzzleState;
          const localAsSync: SyncPuzzleState = {
            puzzle_number: serverState.puzzle_number,
            found_words: localParsed.foundWords ?? [],
            score: localParsed.score ?? 0,
            hints_unlocked: localParsed.hintsUnlocked ?? [],
            started_at: localParsed.startedAt ?? 0,
            total_paused_ms: localParsed.totalPausedMs ?? 0,
            score_before_hints: localParsed.scoreBeforeHints ?? null,
          };
          const merged = mergePuzzleState(localAsSync, serverState);
          finalMergedScore = merged.score;
          finalMergedWordCount = merged.found_words.length;
          const mergedPersisted: PersistedPuzzleState = {
            foundWords: merged.found_words,
            score: merged.score,
            hintsUnlocked: merged.hints_unlocked,
            startedAt: merged.started_at,
            totalPausedMs: merged.total_paused_ms,
            scoreBeforeHints: merged.score_before_hints,
            ...(localParsed.lastActiveAt !== undefined
              ? { lastActiveAt: localParsed.lastActiveAt }
              : {}),
          };
          if (JSON.stringify(mergedPersisted) !== JSON.stringify(localParsed)) {
            saveToStorage(key, mergedPersisted);
            changed = true;
          }
        } catch {
          // ignore parse errors
        }
      }

      if (!stateRevealed) {
        const recIdx = mergedRecords.findIndex(
          (r) => r.puzzle_number === serverState.puzzle_number,
        );
        if (recIdx !== -1) {
          const rec = mergedRecords[recIdx]!;
          if (finalMergedScore > rec.best_score || finalMergedWordCount > rec.words_found) {
            const nextScore = Math.max(rec.best_score, finalMergedScore);
            const derivedRank = rankForScore(nextScore, rec.max_score);
            const nextRank =
              rankIndex(derivedRank) > rankIndex(rec.best_rank) ? derivedRank : rec.best_rank;
            mergedRecords[recIdx] = {
              ...rec,
              best_score: nextScore,
              best_rank: nextRank,
              words_found: Math.max(rec.words_found, finalMergedWordCount),
            };
            statsChanged = true;
          }
        }
      }
    }
  }

  if (statsChanged) {
    saveToStorage(STATS_STORAGE_KEY, { records: mergedRecords, version: 1 });
    changed = true;
  }

  applyServerPreferences(payload.preferences, onPushPreferences);
  return changed;
}

export function pushLocalDataAheadOfServer(
  local: ReturnType<typeof gatherLocalData>,
  server: SyncPayload,
  actions: {
    syncProgress: (payload: SyncProgressPayload) => Promise<void>;
  },
): { pushedPuzzles: number } {
  let pushedPuzzles = 0;

  const localStatsByPuzzle = new Map(
    local.stats.records.map((record) => [record.puzzle_number, record]),
  );
  const localStatesByPuzzle = new Map(
    local.puzzle_states.map((state) => [state.puzzle_number, state]),
  );
  const serverStatsByPuzzle = new Map(
    (server.stats?.records ?? []).map((record) => [record.puzzle_number, record]),
  );
  const serverStatesByPuzzle = new Map(
    (server.puzzle_states ?? []).map((state) => [state.puzzle_number, state]),
  );

  const candidatePuzzles = new Set<number>([
    ...localStatsByPuzzle.keys(),
    ...localStatesByPuzzle.keys(),
  ]);

  for (const puzzleNumber of candidatePuzzles) {
    const localRecord = localStatsByPuzzle.get(puzzleNumber);
    const localState = localStatesByPuzzle.get(puzzleNumber);
    const serverRecord = serverStatsByPuzzle.get(puzzleNumber);
    const serverState = serverStatesByPuzzle.get(puzzleNumber);

    const statsAhead = Boolean(
      localRecord && isStatsRecordBetterThanServer(localRecord, serverRecord),
    );
    const stateAhead = Boolean(
      localState && isPuzzleStateBetterThanServer(localState, serverState),
    );

    if (statsAhead || stateAhead) {
      void actions.syncProgress({
        puzzle_number: puzzleNumber,
        date: localRecord?.date ?? serverRecord?.date ?? getHelsinkiDateString(),
        found_words: localState?.found_words ?? [],
        score: localState?.score ?? localRecord?.best_score ?? 0,
        hints_unlocked: localState?.hints_unlocked ?? [],
        started_at: localState?.started_at ?? 0,
        total_paused_ms: localState?.total_paused_ms ?? 0,
        score_before_hints:
          localState && localState.hints_unlocked.length > 0
            ? (localState.score_before_hints ?? localRecord?.best_no_hint_score ?? null)
            : null,
        revealed: Boolean(localState?.revealed),
        max_score: localRecord?.max_score ?? serverRecord?.max_score ?? 100,
        best_no_hint_score: localRecord?.best_no_hint_score,
        is_daily: localRecord?.is_daily,
        played_at_date: localRecord?.played_at_date,
        elapsed_ms: localRecord?.elapsed_ms,
      });
      pushedPuzzles++;
    }
  }

  return { pushedPuzzles };
}
