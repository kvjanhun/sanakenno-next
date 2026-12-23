// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  STATS_STORAGE_KEY,
  type PlayerStats,
  type PuzzleResponse,
  type StatsRecord,
  type SyncPuzzleState,
} from '../../packages/shared/src/index.js';
import * as clientModule from '../../packages/web/src/api/client.js';
import { hashWord } from '../../packages/web/src/features/gameplay/hash.js';
import {
  isPuzzleRevealed,
  loadFromStorage,
  puzzleStateKey,
  revealedKey,
  saveToStorage,
  setRawStorage,
  type PersistedPuzzleState,
} from '../../packages/web/src/features/gameplay/storage.js';
import { useGameStore } from '../../packages/web/src/features/gameplay/useGameStore.js';
import {
  AUTH_TOKEN_STORAGE_KEY,
  gatherLocalData,
  pullAndMergeData,
  pushLocalDataAheadOfServer,
} from '../../packages/web/src/features/player-sync/sync-reconcile.js';
import { useAuthStore } from '../../packages/web/src/features/player-sync/useAuthStore.js';

function rec(overrides: Partial<StatsRecord> = {}): StatsRecord {
  return {
    puzzle_number: 1,
    date: '2026-12-01',
    best_rank: 'Hyvä alku',
    best_score: 10,
    max_score: 100,
    words_found: 2,
    hints_used: 0,
    elapsed_ms: 4000,
    ...overrides,
  };
}

function pState(overrides: Partial<SyncPuzzleState> = {}): SyncPuzzleState & { revealed: boolean } {
  return {
    puzzle_number: 1,
    found_words: [],
    score: 0,
    hints_unlocked: [],
    started_at: 0,
    total_paused_ms: 0,
    score_before_hints: null,
    revealed: false,
    ...overrides,
  };
}

describe('sync-reconcile monotonic elapsedMs & authoritative merge', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('preserves monotonic elapsedMs without wall-clock inflation across a 12-hour multi-device gap', () => {
    const now = Date.now();
    const twelveHoursMs = 12 * 60 * 60 * 1000;
    const activeElapsedMs = 45_000;
    const startedAt = now - twelveHoursMs - activeElapsedMs;

    const changed = pullAndMergeData(
      {
        stats: {
          version: 1,
          records: [
            rec({
              puzzle_number: 70,
              date: '2026-11-21',
              best_score: 5,
              elapsed_ms: activeElapsedMs,
            }),
          ],
        },
        puzzle_states: [
          pState({
            puzzle_number: 70,
            found_words: ['kana', 'kala'],
            score: 5,
            started_at: startedAt,
            elapsed_ms: activeElapsedMs,
          }),
        ],
      },
      vi.fn(),
    );

    expect(changed).toBe(true);
    expect(loadFromStorage<PersistedPuzzleState>(puzzleStateKey(70))?.elapsedMs).toBe(
      activeElapsedMs,
    );

    // Merging a second device's smaller elapsed_ms 12 hours later stays monotonic at 45_000ms
    const secondMerge = pullAndMergeData(
      {
        stats: { version: 1, records: [] },
        puzzle_states: [
          pState({
            puzzle_number: 70,
            found_words: ['kana', 'kala', 'lakana'],
            score: 11,
            started_at: startedAt,
            elapsed_ms: 20_000,
          }),
        ],
      },
      vi.fn(),
    );
    expect(secondMerge).toBe(true);
    expect(loadFromStorage<PersistedPuzzleState>(puzzleStateKey(70))?.elapsedMs).toBe(
      activeElapsedMs,
    );
  });

  it('applies authoritative server state and stats_record returned on non-open puzzle word-union push', async () => {
    saveToStorage<PlayerStats>(STATS_STORAGE_KEY, {
      version: 1,
      records: [rec({ puzzle_number: 64, date: '2026-12-07', elapsed_ms: 15_000 })],
    });
    saveToStorage<PersistedPuzzleState>(puzzleStateKey(64), {
      foundWords: ['kana', 'kala'],
      score: 10,
      hintsUnlocked: [],
      elapsedMs: 15_000,
      scoreBeforeHints: null,
    });

    const onApplied = vi.fn();
    const { pushedPuzzles, done } = pushLocalDataAheadOfServer(
      gatherLocalData(),
      {
        stats: {
          version: 1,
          records: [
            rec({
              puzzle_number: 64,
              date: '2026-12-07',
              best_rank: 'Hyvä',
              best_score: 20,
              elapsed_ms: 12_000,
            }),
          ],
        },
        puzzle_states: [
          pState({
            puzzle_number: 64,
            found_words: ['lakana', 'kansallinen'],
            score: 20,
            elapsed_ms: 12_000,
          }),
        ],
      },
      {
        syncProgress: async () => ({
          status: 'synced',
          state: pState({
            puzzle_number: 64,
            found_words: ['kana', 'kala', 'lakana', 'kansallinen'],
            score: 75,
            elapsed_ms: 15_000,
          }),
          stats_record: rec({
            puzzle_number: 64,
            date: '2026-12-07',
            best_rank: 'Ällistyttävä',
            best_score: 75,
            words_found: 4,
            elapsed_ms: 15_000,
          }),
        }),
        onApplied,
      },
    );

    expect(pushedPuzzles).toBe(1);
    expect(await done).toBe(true);
    expect(onApplied).toHaveBeenCalledTimes(1);

    const updatedState = loadFromStorage<PersistedPuzzleState>(puzzleStateKey(64));
    expect(updatedState?.score).toBe(75);
    expect(updatedState?.foundWords.sort()).toEqual(['kala', 'kana', 'kansallinen', 'lakana']);

    const updatedStats = loadFromStorage<PlayerStats>(STATS_STORAGE_KEY);
    expect(updatedStats?.records.find((r) => r.puzzle_number === 64)).toMatchObject({
      best_score: 75,
      best_rank: 'Ällistyttävä',
      words_found: 4,
    });
  });

  it('round-trips revealed_<slot> for unplayed puzzles across gatherLocalData, pushLocalDataAheadOfServer, pullAndMergeData, and syncRevealedPuzzle', async () => {
    setRawStorage(revealedKey(88), 'true');

    const gathered = gatherLocalData();
    expect(gathered.puzzle_states).toHaveLength(1);
    expect(gathered.puzzle_states[0]).toMatchObject({
      puzzle_number: 88,
      found_words: [],
      revealed: true,
    });

    const pushed: unknown[] = [];
    const { pushedPuzzles } = pushLocalDataAheadOfServer(
      gathered,
      { stats: { version: 1, records: [] }, puzzle_states: [] },
      {
        syncProgress: async (payload) => {
          pushed.push(payload);
        },
      },
    );
    expect(pushedPuzzles).toBe(1);
    expect(pushed[0]).toMatchObject({ puzzle_number: 88, revealed: true });

    // Pull onto a clean device sets revealed_<slot> = 'true'
    window.localStorage.clear();
    const changed = pullAndMergeData(
      {
        stats: { version: 1, records: [] },
        puzzle_states: [
          {
            puzzle_number: 89,
            found_words: [],
            score: 0,
            hints_unlocked: [],
            started_at: 0,
            total_paused_ms: 0,
            score_before_hints: null,
            revealed: true,
          },
        ],
      },
      vi.fn(),
    );
    expect(changed).toBe(true);
    expect(isPuzzleRevealed(89)).toBe(true);

    // syncRevealedPuzzle pushes revealed: true when logged in
    saveToStorage(AUTH_TOKEN_STORAGE_KEY, 'tok-reveal');
    const postSpy = vi
      .spyOn(clientModule, 'postSyncProgress')
      .mockResolvedValue({ status: 'synced' });
    await useAuthStore.getState().syncRevealedPuzzle(90);
    expect(postSpy).toHaveBeenCalledWith(
      'tok-reveal',
      expect.objectContaining({
        puzzle_number: 90,
        revealed: true,
        found_words: [],
      }),
    );
    postSpy.mockRestore();
  });

  it('adopts authoritative lowered server max_score, promotes best_rank when local score reaches new max, and stops infinite sync push loops', () => {
    const localStats: PlayerStats = {
      version: 1,
      records: [
        rec({
          puzzle_number: 42,
          best_rank: 'Täysi kenno',
          best_score: 150,
          max_score: 155,
          words_found: 30,
          elapsed_ms: 12000,
          longest_word: 'kansallinen',
          pangrams_found: 1,
          best_no_hint_score: 150,
          is_daily: true,
          played_at_date: '2026-12-01',
          long_words_count: 1,
        }),
        // Local ahead at 150/155 (Ällistyttävä); lowered server max_score=150 promotes rank to Täysi kenno
        rec({
          puzzle_number: 43,
          date: '2026-12-02',
          best_rank: 'Ällistyttävä',
          best_score: 150,
          max_score: 155,
          words_found: 30,
          elapsed_ms: 10000,
        }),
      ],
    };
    saveToStorage(STATS_STORAGE_KEY, localStats);

    const serverPayload = {
      stats: {
        version: 1 as const,
        records: [
          { ...localStats.records[0]!, max_score: 150 },
          rec({
            puzzle_number: 43,
            date: '2026-12-02',
            best_rank: 'Ällistyttävä',
            best_score: 140,
            max_score: 150,
            words_found: 28,
            elapsed_ms: 10000,
          }),
        ],
      },
      puzzle_states: [],
    };

    const changed = pullAndMergeData(serverPayload, vi.fn());
    expect(changed).toBe(true);

    const updated = loadFromStorage<PlayerStats>(STATS_STORAGE_KEY);
    const rec42 = updated?.records.find((r) => r.puzzle_number === 42);
    const rec43 = updated?.records.find((r) => r.puzzle_number === 43);
    expect(rec42?.max_score).toBe(150);
    expect(rec42?.best_rank).toBe('Täysi kenno');
    expect(rec42?.best_score).toBe(150);
    expect(rec43?.max_score).toBe(150);
    expect(rec43?.best_score).toBe(150);
    expect(rec43?.best_rank).toBe('Täysi kenno');

    // Must not treat stale higher local max_score alone as ahead of server
    const syncSpy = vi.fn().mockResolvedValue(undefined);
    const { pushedPuzzles } = pushLocalDataAheadOfServer(
      { stats: { version: 1, records: [localStats.records[0]!] }, puzzle_states: [] },
      { stats: { version: 1, records: [serverPayload.stats.records[0]!] }, puzzle_states: [] },
      { syncProgress: syncSpy },
    );
    expect(pushedPuzzles).toBe(0);
    expect(syncSpy).not.toHaveBeenCalled();
  });

  it('upgrades localStats from merged unrevealed puzzle_states while keeping revealed puzzle stats frozen', () => {
    setRawStorage(revealedKey(52), 'true');
    saveToStorage<PlayerStats>(STATS_STORAGE_KEY, {
      version: 1,
      records: [
        rec({
          puzzle_number: 51,
          date: '2026-12-05',
          best_rank: 'Ällistyttävä',
          best_score: 70,
          words_found: 10,
        }),
        rec({ puzzle_number: 52, date: '2026-12-06' }),
      ],
    });

    const words15 = Array.from({ length: 15 }, (_, i) => `sana${i}`);
    const changed = pullAndMergeData(
      {
        stats: { version: 1, records: [] },
        puzzle_states: [
          pState({ puzzle_number: 51, found_words: words15, score: 100, revealed: false }),
          pState({ puzzle_number: 52, found_words: words15, score: 100, revealed: true }),
        ],
      },
      vi.fn(),
    );

    expect(changed).toBe(true);
    const updated = loadFromStorage<PlayerStats>(STATS_STORAGE_KEY);
    const rec51 = updated?.records.find((r) => r.puzzle_number === 51);
    const rec52 = updated?.records.find((r) => r.puzzle_number === 52);

    expect(rec51).toMatchObject({ best_score: 100, best_rank: 'Täysi kenno', words_found: 15 });
    expect(rec52).toMatchObject({ best_score: 10, best_rank: 'Hyvä alku', words_found: 2 });
  });

  it('hydrates remote revealed flags before merging stats records so lowered server max_score does not promote rank on a cross-device revealed puzzle', () => {
    saveToStorage<PlayerStats>(STATS_STORAGE_KEY, {
      version: 1,
      records: [
        {
          puzzle_number: 53,
          date: '2026-04-06',
          best_rank: 'Ällistyttävä',
          best_score: 80,
          max_score: 100,
          words_found: 12,
          hints_used: 0,
          elapsed_ms: 40_000,
        },
      ],
    });

    const changed = pullAndMergeData(
      {
        stats: {
          version: 1,
          records: [
            {
              puzzle_number: 53,
              date: '2026-04-06',
              best_rank: 'Ällistyttävä',
              best_score: 80,
              max_score: 80,
              words_found: 12,
              hints_used: 0,
              elapsed_ms: 40_000,
            },
          ],
        },
        puzzle_states: [
          {
            puzzle_number: 53,
            found_words: Array.from({ length: 12 }, (_, i) => `sana${i}`),
            score: 80,
            hints_unlocked: [],
            started_at: 1000,
            total_paused_ms: 0,
            score_before_hints: null,
            revealed: true,
          },
        ],
      },
      vi.fn(),
    );

    expect(changed).toBe(true);
    expect(isPuzzleRevealed(53)).toBe(true);
    const updated = loadFromStorage<PlayerStats>(STATS_STORAGE_KEY);
    const rec53 = updated?.records.find((r) => r.puzzle_number === 53);
    expect(rec53).toMatchObject({ max_score: 80, best_score: 80, best_rank: 'Ällistyttävä' });
  });

  it('recalculates and persists true score in useGameStore.loadState when merged foundWords are all valid but saved score is stale', async () => {
    const fixedNow = Date.UTC(2026, 11, 21, 10, 0, 0);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(fixedNow);

    try {
      const words = ['kana', 'kala', 'lakana', 'kansallinen'];
      const wordHashes = await Promise.all(words.map((w) => hashWord(w)));
      const puzzle: PuzzleResponse = {
        center: 'a',
        letters: ['a', 'e', 'i', 'k', 'l', 'n', 's'],
        word_hashes: wordHashes,
        hint_data: {
          word_count: words.length,
          pangram_count: 1,
          by_letter: { k: 3, l: 1 },
          by_length: { '4': 2, '6': 1, '11': 1 },
          by_pair: { ka: 3, la: 1 },
        },
        max_score: 26,
        puzzle_number: 77,
        display_number: 1,
        total_puzzles: 1,
      };

      // Canonical elapsedMs already set, proving score !== saved.score alone triggers persistence
      saveToStorage<PersistedPuzzleState>(puzzleStateKey(77), {
        foundWords: words,
        score: 18,
        hintsUnlocked: [],
        elapsedMs: 5000,
        scoreBeforeHints: null,
      });

      await useGameStore.getState().loadPuzzle(puzzle);

      expect(useGameStore.getState().score).toBe(26);
      expect(useGameStore.getState().rank()).toBe('Täysi kenno');
      const healed = loadFromStorage<PersistedPuzzleState>(puzzleStateKey(77));
      expect(healed?.score).toBe(26);
      expect(healed?.elapsedMs).toBe(5000);
    } finally {
      vi.useRealTimers();
    }
  });
});
