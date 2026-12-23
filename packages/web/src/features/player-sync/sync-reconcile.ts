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
  type PlayerStats,
  type StatsRecord,
  type SyncPayload,
  type SyncProgressPayload,
  type SyncProgressResponse,
  type SyncPuzzleState,
} from '@sanakenno/shared';
import {
  getRawStorage,
  isPuzzleRevealed,
  loadFromStorage,
  puzzleStateKey,
  resolvePersistedElapsedMs,
  revealedKey,
  saveToStorage,
  setRawStorage,
  type PersistedPuzzleState,
} from '../gameplay/storage.js';
import { PREFERENCES_UPDATED_AT_KEY } from '../theme/usePaletteStore.js';
import {
  applyServerPreferences,
  buildLocalPreferences,
  buildRevealedSyncPayload,
  clearAllLocalProgress,
  clearLocalHintNudgeState,
  gatherLocalData,
  hasPendingLocalPreferences,
} from './sync-local.js';

export {
  applyServerPreferences,
  AUTH_TOKEN_STORAGE_KEY,
  buildLocalPreferences,
  buildRevealedSyncPayload,
  clearAllLocalProgress,
  clearLocalHintNudgeState,
  gatherLocalData,
  hasPendingLocalPreferences,
  PREFERENCES_UPDATED_AT_KEY,
};
export const PLAYER_KEY_STORAGE_KEY = 'sanakenno_player_key';
export const LINKED_STATE_STORAGE_KEY = 'sanakenno_device_linked';

function mergeAuthoritativeStatsRecord(
  localRecord: StatsRecord,
  serverRecord: StatsRecord,
  revealed: boolean,
): StatsRecord {
  const mergedRaw = mergeStatsRecord(localRecord, serverRecord);
  if (serverRecord.max_score <= 0) return mergedRaw;
  const promotedRank = !revealed
    ? rankForScore(mergedRaw.best_score, serverRecord.max_score)
    : mergedRaw.best_rank;
  return {
    ...mergedRaw,
    max_score: serverRecord.max_score,
    best_rank:
      rankIndex(promotedRank) > rankIndex(mergedRaw.best_rank) ? promotedRank : mergedRaw.best_rank,
  };
}

/**
 * Persist authoritative server-recalculated `state` and `stats_record` returned by
 * `POST /api/player/sync/progress` into local storage, returning true when anything changed.
 */
export function applySyncedProgressResponse(response: SyncProgressResponse): boolean {
  let changed = false;

  if (response.state) {
    const serverState = response.state;
    const slot = serverState.puzzle_number;
    if (serverState.revealed && !isPuzzleRevealed(slot)) {
      setRawStorage(revealedKey(slot), 'true');
      changed = true;
    }

    const key = puzzleStateKey(slot);
    const localParsed = loadFromStorage<PersistedPuzzleState>(key);
    const serverElapsed = Math.max(0, serverState.elapsed_ms ?? 0);

    if (!localParsed) {
      saveToStorage<PersistedPuzzleState>(key, {
        foundWords: serverState.found_words,
        score: serverState.score,
        hintsUnlocked: serverState.hints_unlocked,
        elapsedMs: serverElapsed,
        scoreBeforeHints: serverState.score_before_hints,
      });
      changed = true;
    } else {
      const localElapsed = resolvePersistedElapsedMs(localParsed);
      const mergedWords = Array.from(
        new Set([...(localParsed.foundWords ?? []), ...serverState.found_words]),
      );
      const mergedHints = Array.from(
        new Set([...(localParsed.hintsUnlocked ?? []), ...serverState.hints_unlocked]),
      );
      const serverCoversAllWords = mergedWords.length === serverState.found_words.length;
      const nextScore = serverCoversAllWords
        ? serverState.score
        : Math.max(localParsed.score ?? 0, serverState.score);
      const nextScoreBeforeHints =
        mergedHints.length === 0
          ? null
          : serverCoversAllWords
            ? serverState.score_before_hints
            : (localParsed.scoreBeforeHints ?? serverState.score_before_hints);
      const nextPersisted: PersistedPuzzleState = {
        foundWords: mergedWords,
        score: nextScore,
        hintsUnlocked: mergedHints,
        elapsedMs: Math.max(localElapsed, serverElapsed),
        scoreBeforeHints: nextScoreBeforeHints,
      };
      const localNormalized: PersistedPuzzleState = {
        foundWords: localParsed.foundWords ?? [],
        score: localParsed.score ?? 0,
        hintsUnlocked: localParsed.hintsUnlocked ?? [],
        elapsedMs: localElapsed,
        scoreBeforeHints: localParsed.scoreBeforeHints ?? null,
      };
      if (JSON.stringify(nextPersisted) !== JSON.stringify(localNormalized)) {
        saveToStorage<PersistedPuzzleState>(key, nextPersisted);
        changed = true;
      }
    }
  }

  if (response.stats_record) {
    const serverRecord = response.stats_record;
    const slot = serverRecord.puzzle_number;
    const revealed = Boolean(response.state?.revealed) || isPuzzleRevealed(slot);
    const localStats = loadFromStorage<PlayerStats>(STATS_STORAGE_KEY) ?? emptyStats();
    const records = [...localStats.records];
    const idx = records.findIndex((r) => r.puzzle_number === slot);

    if (idx === -1) {
      if (!revealed || response.state?.revealed) {
        records.push(serverRecord);
        saveToStorage(STATS_STORAGE_KEY, { records, version: 1 });
        changed = true;
      }
    } else {
      const localRecord = records[idx]!;
      const nextRecord = revealed
        ? { ...localRecord, max_score: serverRecord.max_score || localRecord.max_score }
        : mergeAuthoritativeStatsRecord(localRecord, serverRecord, false);
      if (JSON.stringify(nextRecord) !== JSON.stringify(localRecord)) {
        records[idx] = nextRecord;
        saveToStorage(STATS_STORAGE_KEY, { records, version: 1 });
        changed = true;
      }
    }
  }

  return changed;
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
        const merged = mergeAuthoritativeStatsRecord(
          localRecord,
          serverRecord,
          isPuzzleRevealed(serverRecord.puzzle_number),
        );
        if (JSON.stringify(merged) !== JSON.stringify(localRecord)) {
          mergedRecords[idx] = merged;
          statsChanged = true;
        }
      }
    }
  }

  const statsElapsedByPuzzle = new Map<number, number>();
  for (const r of mergedRecords) {
    if (typeof r.elapsed_ms === 'number' && Number.isFinite(r.elapsed_ms) && r.elapsed_ms >= 0) {
      statsElapsedByPuzzle.set(r.puzzle_number, r.elapsed_ms);
    }
  }

  // Merge puzzle states monotonically with elapsedMs
  if (payload.puzzle_states) {
    for (const serverState of payload.puzzle_states) {
      const slot = serverState.puzzle_number;
      const stateRevealed = Boolean(serverState.revealed) || isPuzzleRevealed(slot);
      const key = puzzleStateKey(slot);
      const raw = getRawStorage(key);
      const remoteElapsedMs = serverState.elapsed_ms ?? statsElapsedByPuzzle.get(slot) ?? 0;
      let finalMergedScore = serverState.score;
      let finalMergedWordCount = serverState.found_words.length;

      if (!raw) {
        const newState: PersistedPuzzleState = {
          foundWords: serverState.found_words,
          score: serverState.score,
          hintsUnlocked: serverState.hints_unlocked,
          elapsedMs: Math.max(0, remoteElapsedMs),
          scoreBeforeHints: serverState.score_before_hints,
        };
        saveToStorage(key, newState);
        changed = true;
      } else {
        try {
          const localParsed = JSON.parse(raw) as PersistedPuzzleState;
          const localElapsedMs = resolvePersistedElapsedMs(
            localParsed,
            statsElapsedByPuzzle.get(slot) ?? 0,
          );
          const localAsSync: SyncPuzzleState = {
            puzzle_number: slot,
            found_words: localParsed.foundWords ?? [],
            score: localParsed.score ?? 0,
            hints_unlocked: localParsed.hintsUnlocked ?? [],
            started_at: 0,
            total_paused_ms: 0,
            score_before_hints: localParsed.scoreBeforeHints ?? null,
            elapsed_ms: localElapsedMs,
          };
          const normalizedServer: SyncPuzzleState = {
            ...serverState,
            elapsed_ms: Math.max(0, remoteElapsedMs),
          };
          const merged = mergePuzzleState(localAsSync, normalizedServer);
          finalMergedScore = merged.score;
          finalMergedWordCount = merged.found_words.length;
          const mergedPersisted: PersistedPuzzleState = {
            foundWords: merged.found_words,
            score: merged.score,
            hintsUnlocked: merged.hints_unlocked,
            elapsedMs: Math.max(0, merged.elapsed_ms ?? localElapsedMs),
            scoreBeforeHints: merged.score_before_hints,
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
        const recIdx = mergedRecords.findIndex((r) => r.puzzle_number === slot);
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
    syncProgress: (payload: SyncProgressPayload) => Promise<SyncProgressResponse | void>;
    onApplied?: () => void;
  },
): { pushedPuzzles: number; done: Promise<boolean> } {
  let pushedPuzzles = 0;
  const pending: Promise<boolean>[] = [];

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
      const elapsedMs = Math.max(localState?.elapsed_ms ?? 0, localRecord?.elapsed_ms ?? 0);
      const task = actions
        .syncProgress({
          puzzle_number: puzzleNumber,
          date: localRecord?.date ?? serverRecord?.date ?? getHelsinkiDateString(),
          found_words: localState?.found_words ?? [],
          score: localState?.score ?? localRecord?.best_score ?? 0,
          hints_unlocked: localState?.hints_unlocked ?? [],
          started_at: 0,
          total_paused_ms: 0,
          score_before_hints:
            localState && localState.hints_unlocked.length > 0
              ? (localState.score_before_hints ?? localRecord?.best_no_hint_score ?? null)
              : null,
          revealed: Boolean(localState?.revealed),
          max_score: localRecord?.max_score ?? serverRecord?.max_score ?? 100,
          best_no_hint_score: localRecord?.best_no_hint_score,
          is_daily: localRecord?.is_daily,
          played_at_date: localRecord?.played_at_date,
          elapsed_ms: elapsedMs,
        })
        .then((res) => (res ? applySyncedProgressResponse(res) : false))
        .catch(() => false);
      pending.push(task);
      pushedPuzzles++;
    }
  }

  const done = Promise.all(pending).then((results) => {
    const applied = results.some(Boolean);
    if (applied) {
      actions.onApplied?.();
    }
    return applied;
  });

  return { pushedPuzzles, done };
}
