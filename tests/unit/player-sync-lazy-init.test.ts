import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PuzzleResponse, StatsRecord } from '@sanakenno/shared';
import * as clientModule from '../../packages/web/src/api/client.js';
import { handleAcceptedWordEffects } from '../../packages/web/src/features/gameplay/gameplay-effects.js';
import {
  getOrCreateTelemetrySessionId,
  loadFromStorage,
  puzzleStateKey,
  saveToStorage,
  STATS_STORAGE_KEY,
  TELEMETRY_SESSION_ID_KEY,
} from '../../packages/web/src/features/gameplay/storage.js';
import { resetInFlightPlayerInit } from '../../packages/web/src/features/player-sync/player-init.js';
import {
  AUTH_TOKEN_STORAGE_KEY,
  PLAYER_KEY_STORAGE_KEY,
} from '../../packages/web/src/features/player-sync/sync-reconcile.js';
import { useAuthStore } from '../../packages/web/src/features/player-sync/useAuthStore.js';

function makeStatRecord(overrides: Partial<StatsRecord> = {}): StatsRecord {
  return {
    puzzle_number: 1,
    date: '2026-04-10',
    best_rank: 'Onnistuja',
    best_score: 30,
    max_score: 100,
    words_found: 5,
    hints_used: 0,
    elapsed_ms: 60000,
    longest_word: '',
    pangrams_found: 0,
    best_no_hint_score: 30,
    is_daily: false,
    long_words_count: 0,
    ...overrides,
  };
}

describe('Lazy player initialization, token recovery & telemetry session_id (Spec 53)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    resetInFlightPlayerInit();
    window.localStorage.clear();
    useAuthStore.setState({
      isLoggedIn: false,
      playerId: null,
      playerKey: null,
      isLinked: false,
      sessionCount: 1,
      isLoading: false,
      error: null,
    });
  });

  it('stays guest without calling auth/init when storage is completely empty', async () => {
    const initSpy = vi.spyOn(clientModule, 'postPlayerAuthInit');

    await useAuthStore.getState().initialize();

    expect(initSpy).not.toHaveBeenCalled();
    expect(useAuthStore.getState()).toMatchObject({
      isLoggedIn: false,
      playerId: null,
      playerKey: null,
      isLinked: false,
      isLoading: false,
    });
  });

  it('deduplicates concurrent ensurePlayerInitialized calls into a single auth/init request', async () => {
    const newKey = 'd'.repeat(64);
    const initSpy = vi.spyOn(clientModule, 'postPlayerAuthInit').mockResolvedValueOnce({
      player_key: newKey,
      token: 'lazy-tok',
      player_id: 91,
    });

    const [tok1, tok2] = await Promise.all([
      useAuthStore.getState().ensurePlayerInitialized(),
      useAuthStore.getState().ensurePlayerInitialized(),
    ]);

    expect(initSpy).toHaveBeenCalledTimes(1);
    expect(tok1).toBe('lazy-tok');
    expect(tok2).toBe('lazy-tok');
    expect(useAuthStore.getState().playerId).toBe(91);
  });

  it('reads legacy unquoted v1.0 auth token and rewrites it to canonical JSON', async () => {
    window.localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, 'legacy-raw-hex-token');
    vi.spyOn(clientModule, 'fetchPlayerMe').mockResolvedValueOnce({
      player_id: 55,
      session_count: 1,
    });
    vi.spyOn(clientModule, 'fetchPlayerSync').mockResolvedValueOnce({
      stats: { version: 1, records: [] },
      puzzle_states: [],
    });

    await useAuthStore.getState().initialize();

    expect(useAuthStore.getState().playerId).toBe(55);
    expect(window.localStorage.getItem(AUTH_TOKEN_STORAGE_KEY)).toBe('"legacy-raw-hex-token"');
  });

  it('recovers an expired session via storedPlayerKey without minting a new player_id', async () => {
    const existingKey = 'c'.repeat(64);
    saveToStorage(AUTH_TOKEN_STORAGE_KEY, 'expired-tok');
    saveToStorage(PLAYER_KEY_STORAGE_KEY, existingKey);
    saveToStorage(STATS_STORAGE_KEY, { records: [makeStatRecord({ puzzle_number: 9 })] });

    vi.spyOn(clientModule, 'fetchPlayerMe').mockResolvedValueOnce(null);
    const initSpy = vi.spyOn(clientModule, 'postPlayerAuthInit');
    const transferSpy = vi.spyOn(clientModule, 'postPlayerTransferUse').mockResolvedValueOnce({
      token: 'recovered-tok',
      player_id: 42,
      session_count: 2,
      stats: { version: 1, records: [] },
      puzzle_states: [],
    });

    await useAuthStore.getState().initialize();

    expect(initSpy).not.toHaveBeenCalled();
    expect(transferSpy).toHaveBeenCalledWith(expect.objectContaining({ token: existingKey }), null);
    expect(useAuthStore.getState()).toMatchObject({
      isLoggedIn: true,
      playerId: 42,
      playerKey: existingKey,
      sessionCount: 2,
      isLinked: true,
    });
    expect(loadFromStorage(AUTH_TOKEN_STORAGE_KEY)).toBe('recovered-tok');
  });

  it('includes a persistent 32-hex anonymous session_id on rank achievement telemetry', () => {
    const achSpy = vi.spyOn(clientModule, 'postAchievement').mockImplementation(() => undefined);
    vi.spyOn(clientModule, 'postWordFind').mockImplementation(() => undefined);
    vi.spyOn(useAuthStore.getState(), 'syncProgressDebounced').mockImplementation(() => undefined);

    const sid = getOrCreateTelemetrySessionId();
    expect(sid).toMatch(/^[0-9a-f]{32}$/);
    expect(loadFromStorage<string>(TELEMETRY_SESSION_ID_KEY)).toBe(sid);
    expect(getOrCreateTelemetrySessionId()).toBe(sid);

    const puzzle: PuzzleResponse = {
      center: 'a',
      letters: ['a', 'e', 'i', 'k', 'l', 'n', 's'],
      word_hashes: [],
      hint_data: {
        word_count: 4,
        pangram_count: 1,
        by_letter: { k: 4 },
        by_length: { '4': 4 },
        by_pair: { ka: 4 },
      },
      max_score: 20,
      puzzle_number: 1,
      display_number: 1,
      total_puzzles: 1,
    };

    handleAcceptedWordEffects({
      normalized: 'kana',
      pts: 1,
      pangram: false,
      newFoundWords: new Set(['kana']),
      newScore: 1,
      previousRank: 'Etsi sanoja!',
      newRank: 'Hyvä alku',
      visibleHintsUnlocked: [],
      bestNoHintScore: 1,
      validLetters: new Set(['a', 'e', 'i', 'k', 'l', 'n', 's']),
      puzzle,
      elapsedMs: 5000,
      scoreBeforeHints: null,
      foundWords: new Set(),
    });

    expect(achSpy).toHaveBeenCalledWith(expect.objectContaining({ session_id: sid }));
  });

  it('preserves storedPlayerKey on transient 5xx recovery error and clears only on HTTP 400', async () => {
    const existingKey = 'b'.repeat(64);
    saveToStorage(AUTH_TOKEN_STORAGE_KEY, 'expired-tok');
    saveToStorage(PLAYER_KEY_STORAGE_KEY, existingKey);

    vi.spyOn(clientModule, 'fetchPlayerMe').mockResolvedValueOnce(null);
    vi.spyOn(clientModule, 'postPlayerTransferUse').mockRejectedValueOnce(
      Object.assign(new Error('Service unavailable'), { status: 503 }),
    );
    const initSpy = vi.spyOn(clientModule, 'postPlayerAuthInit');

    await useAuthStore.getState().initialize();

    expect(initSpy).not.toHaveBeenCalled();
    expect(loadFromStorage(PLAYER_KEY_STORAGE_KEY)).toBe(existingKey);
    expect(useAuthStore.getState().isLoading).toBe(false);

    // Explicit HTTP 400 rejection clears invalid credentials
    vi.spyOn(clientModule, 'fetchPlayerMe').mockResolvedValueOnce(null);
    vi.spyOn(clientModule, 'postPlayerTransferUse').mockRejectedValueOnce(
      Object.assign(new Error('Virheellinen tunniste'), { status: 400 }),
    );

    await useAuthStore.getState().initialize();

    expect(loadFromStorage(PLAYER_KEY_STORAGE_KEY)).toBeNull();
    expect(loadFromStorage(AUTH_TOKEN_STORAGE_KEY)).toBeNull();
  });

  it('preserves PIN-paired session token (no player_key) on transient 503 from fetchPlayerMe', async () => {
    saveToStorage(AUTH_TOKEN_STORAGE_KEY, 'pin-paired-session-tok');
    saveToStorage(STATS_STORAGE_KEY, { records: [makeStatRecord({ puzzle_number: 3 })] });

    vi.spyOn(clientModule, 'fetchPlayerMe').mockRejectedValueOnce(
      Object.assign(new Error('Huoltokatko'), { status: 503 }),
    );
    const initSpy = vi.spyOn(clientModule, 'postPlayerAuthInit');

    await useAuthStore.getState().initialize();

    expect(initSpy).not.toHaveBeenCalled();
    expect(loadFromStorage(AUTH_TOKEN_STORAGE_KEY)).toBe('pin-paired-session-tok');
    expect(useAuthStore.getState().isLoading).toBe(false);
  });

  it('recovers via storedPlayerKey in ensurePlayerInitialized and awaits initial bulk-sync token swap for concurrent callers', async () => {
    const existingKey = 'e'.repeat(64);
    saveToStorage(PLAYER_KEY_STORAGE_KEY, existingKey);

    const initSpy = vi.spyOn(clientModule, 'postPlayerAuthInit');
    const transferSpy = vi.spyOn(clientModule, 'postPlayerTransferUse').mockResolvedValueOnce({
      token: 'recovered-lazy-tok',
      player_id: 77,
      session_count: 1,
      stats: { version: 1, records: [] },
      puzzle_states: [],
    });

    const recoveredTok = await useAuthStore.getState().ensurePlayerInitialized();
    expect(recoveredTok).toBe('recovered-lazy-tok');
    expect(initSpy).not.toHaveBeenCalled();
    expect(transferSpy).toHaveBeenCalledWith(expect.objectContaining({ token: existingKey }), null);
    expect(useAuthStore.getState().playerId).toBe(77);

    // Reset and verify concurrent callers receive the final swapped token after bulk transfer
    window.localStorage.clear();
    resetInFlightPlayerInit();
    saveToStorage(STATS_STORAGE_KEY, { records: [makeStatRecord({ puzzle_number: 5 })] });

    const freshKey = 'f'.repeat(64);
    initSpy.mockResolvedValueOnce({
      player_key: freshKey,
      token: 'temp-initial-tok',
      player_id: 88,
    });
    let resolveTransfer!: (value: {
      token: string;
      player_id: number;
      session_count: number;
      stats: { version: 1; records: StatsRecord[] };
      puzzle_states: [];
    }) => void;
    transferSpy.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveTransfer = resolve;
      }),
    );

    const p1 = useAuthStore.getState().ensurePlayerInitialized();
    const p2 = useAuthStore.getState().ensurePlayerInitialized();
    await Promise.resolve();
    resolveTransfer({
      token: 'final-swapped-tok',
      player_id: 88,
      session_count: 1,
      stats: { version: 1, records: [] },
      puzzle_states: [],
    });

    const [t1, t2] = await Promise.all([p1, p2]);
    expect(t1).toBe('final-swapped-tok');
    expect(t2).toBe('final-swapped-tok');
    expect(loadFromStorage(AUTH_TOKEN_STORAGE_KEY)).toBe('final-swapped-tok');
  });

  it('completes word #1 lazy init in init + sync/progress without transfer/use, while preserving bulk upload for multi-puzzle offline progress', async () => {
    const firstKey = '1'.repeat(64);
    const initSpy = vi.spyOn(clientModule, 'postPlayerAuthInit').mockResolvedValueOnce({
      player_key: firstKey,
      token: 'word1-tok',
      player_id: 101,
    });
    const transferSpy = vi.spyOn(clientModule, 'postPlayerTransferUse');
    const syncSpy = vi
      .spyOn(clientModule, 'postSyncProgress')
      .mockResolvedValue({ status: 'synced' });

    // Local storage only contains slot 10, which is already queued in pendingSyncQueue
    saveToStorage(STATS_STORAGE_KEY, { records: [makeStatRecord({ puzzle_number: 10 })] });
    saveToStorage(puzzleStateKey(10), {
      foundWords: ['kana'],
      score: 1,
      hintsUnlocked: [],
      elapsedMs: 4000,
      scoreBeforeHints: null,
    });

    useAuthStore.getState().syncProgressDebounced({
      puzzle_number: 10,
      date: '2026-04-10',
      found_words: ['kana'],
      score: 1,
      max_score: 100,
      hints_unlocked: [],
      started_at: 0,
      total_paused_ms: 0,
      score_before_hints: null,
      elapsed_ms: 4000,
    });
    await useAuthStore.getState().flushPendingSync();

    expect(initSpy).toHaveBeenCalledTimes(1);
    expect(transferSpy).not.toHaveBeenCalled();
    expect(syncSpy).toHaveBeenCalledTimes(1);
    expect(syncSpy).toHaveBeenCalledWith(
      'word1-tok',
      expect.objectContaining({ puzzle_number: 10, found_words: ['kana'] }),
    );

    // Multi-puzzle offline progress (slot 11 uncovered by pending slot 12) STILL triggers bulk transfer/use
    window.localStorage.clear();
    resetInFlightPlayerInit();
    useAuthStore.setState({ isLoggedIn: false, playerId: null, playerKey: null });
    initSpy.mockClear();
    transferSpy.mockClear();
    syncSpy.mockClear();

    const secondKey = '2'.repeat(64);
    initSpy.mockResolvedValueOnce({
      player_key: secondKey,
      token: 'multi-init-tok',
      player_id: 102,
    });
    transferSpy.mockResolvedValueOnce({
      token: 'multi-swapped-tok',
      player_id: 102,
      session_count: 1,
      stats: { version: 1, records: [] },
      puzzle_states: [],
    });

    saveToStorage(STATS_STORAGE_KEY, {
      records: [makeStatRecord({ puzzle_number: 11 }), makeStatRecord({ puzzle_number: 12 })],
    });
    useAuthStore.getState().syncProgressDebounced({
      puzzle_number: 12,
      date: '2026-04-12',
      found_words: ['kala'],
      score: 1,
      max_score: 100,
      hints_unlocked: [],
      started_at: 0,
      total_paused_ms: 0,
      score_before_hints: null,
      elapsed_ms: 3000,
    });
    await useAuthStore.getState().flushPendingSync();

    expect(initSpy).toHaveBeenCalledTimes(1);
    expect(transferSpy).toHaveBeenCalledTimes(1);
    expect(syncSpy).toHaveBeenCalledWith(
      'multi-swapped-tok',
      expect.objectContaining({ puzzle_number: 12 }),
    );
  });
});
