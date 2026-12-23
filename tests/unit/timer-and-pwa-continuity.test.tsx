// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  STATS_STORAGE_KEY,
  type PlayerStats,
  type PuzzleResponse,
} from '../../packages/shared/src/index.js';
import { saveToStorage } from '../../packages/web/src/features/gameplay/storage.js';
import { GameplayView } from '../../packages/web/src/features/gameplay/GameplayView.js';
import { useGameStore } from '../../packages/web/src/features/gameplay/useGameStore.js';
import { useGameTimer } from '../../packages/web/src/features/gameplay/useGameTimer.js';
import { useUiStore } from '../../packages/web/src/features/gameplay/useUiStore.js';
import { StatsModal } from '../../packages/web/src/features/modals/StatsModal.js';
import { useAuthStore } from '../../packages/web/src/features/player-sync/useAuthStore.js';
import { useForegroundSync } from '../../packages/web/src/features/player-sync/useForegroundSync.js';

const mockPuzzleGet = vi.fn();

vi.mock('../../packages/web/src/api/client.js', () => ({
  apiClient: {
    api: {
      puzzle: {
        $get: (...args: unknown[]) => mockPuzzleGet(...args),
      },
      archive: {
        $get: vi.fn(async () => ({
          ok: true,
          status: 200,
          json: async () => [],
        })),
      },
    },
  },
  fetchPlayerMe: vi.fn(async () => null),
  fetchPlayerSync: vi.fn(async () => null),
  postAchievement: vi.fn(),
  postFailedGuess: vi.fn(),
  postWordFind: vi.fn(),
  postSyncProgress: vi.fn(async () => ({ status: 'synced' })),
}));

function makePuzzle(slot: number, date: string): PuzzleResponse {
  return {
    puzzle_number: slot,
    display_number: slot,
    total_puzzles: 10,
    date,
    center: 'a',
    letters: ['a', 'e', 'i', 'k', 'l', 'n', 's'],
    word_hashes: [],
    max_score: 50,
    hint_data: {
      word_count: 5,
      pangram_count: 1,
      by_letter: { k: 5 },
      by_length: { '4': 5 },
      by_pair: { ka: 5 },
    },
  };
}

describe('Monotonic Timer, Foreground PWA Sync, Midnight Rollover & Live StatsModal (Spec 69)', () => {
  const originalHiddenDescriptor = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');
  const originalVisibilityDescriptor = Object.getOwnPropertyDescriptor(
    Document.prototype,
    'visibilityState',
  );

  function setDocumentVisibility(hidden: boolean) {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => (hidden ? 'hidden' : 'visible'),
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    setDocumentVisibility(false);
    useGameStore.getState().reset();
    useUiStore.getState().resetUi();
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

  afterEach(() => {
    vi.useRealTimers();
    if (originalHiddenDescriptor) {
      Object.defineProperty(document, 'hidden', originalHiddenDescriptor);
    }
    if (originalVisibilityDescriptor) {
      Object.defineProperty(document, 'visibilityState', originalVisibilityDescriptor);
    }
  });

  it('accumulates only foreground time in useGameTimer, pauses on blur/hidden, and restore() clears hidden state without double-pause wipeout', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-04-10T10:00:00.000Z'));
    const onSync = vi.fn();

    const { result } = renderHook(() => useGameTimer(onSync, 15_000));

    act(() => {
      result.current.restore(30_000);
    });
    expect(result.current.getElapsedMs()).toBe(30_000);

    // 10s of active play -> 40_000ms
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(result.current.getElapsedMs()).toBe(40_000);

    // Tab blurs and hides for 2 hours -> time must pause at 40_000ms
    act(() => {
      window.dispatchEvent(new Event('blur'));
      setDocumentVisibility(true);
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(onSync).toHaveBeenLastCalledWith(40_000);

    act(() => {
      vi.advanceTimersByTime(2 * 60 * 60 * 1000);
    });
    expect(result.current.getElapsedMs()).toBe(40_000);

    // Returning to foreground resumes cleanly; restoring while visible clears any stale paused state
    act(() => {
      setDocumentVisibility(false);
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
    });

    // Repeated blur/hidden + restore must NEVER double-pause or drop elapsedMs to 0
    act(() => {
      vi.advanceTimersByTime(5_000);
      result.current.restore(45_000);
      vi.advanceTimersByTime(15_000);
    });
    expect(result.current.getElapsedMs()).toBe(60_000);
    expect(onSync).toHaveBeenLastCalledWith(60_000);
  });

  it('throttles foreground visibilitychange pullAndMerge to >= 60s and flushes pending sync on window online', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-04-10T10:00:00.000Z'));

    const pullSpy = vi.fn().mockResolvedValue(false);
    const flushSpy = vi.fn().mockResolvedValue(undefined);
    useAuthStore.setState({
      pullAndMerge: pullSpy,
      flushPendingSync: flushSpy,
    } as unknown as Partial<ReturnType<typeof useAuthStore.getState>>);

    renderHook(() => useForegroundSync());

    // First return to foreground pulls immediately
    act(() => {
      setDocumentVisibility(false);
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(pullSpy).toHaveBeenCalledTimes(1);

    // Another visibilitychange 30s later is throttled
    act(() => {
      vi.advanceTimersByTime(30_000);
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(pullSpy).toHaveBeenCalledTimes(1);

    // After >= 60s total elapsed, foreground return pulls again
    act(() => {
      vi.advanceTimersByTime(30_000);
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(pullSpy).toHaveBeenCalledTimes(2);

    // Network reconnection immediately flushes queued sync
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(flushSpy).toHaveBeenCalledTimes(1);
  });

  it('invalidates archive and today queries and triggers pullAndMerge on midnight rollover even while viewing an archive date', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // 2026-04-01 23:59:55 Europe/Helsinki (EEST = UTC+3 -> 20:59:55Z)
    vi.setSystemTime(new Date('2026-04-01T20:59:55.000Z'));

    mockPuzzleGet.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => makePuzzle(1, '2026-03-30'),
    });

    const pullSpy = vi.fn().mockResolvedValue(false);
    useAuthStore.setState({
      initialize: vi.fn().mockResolvedValue(undefined),
      pullAndMerge: pullSpy,
      flushPendingSync: vi.fn().mockResolvedValue(undefined),
    } as unknown as Partial<ReturnType<typeof useAuthStore.getState>>);
    useUiStore.setState({ viewingPuzzleDate: '2026-03-30' });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    render(
      <QueryClientProvider client={queryClient}>
        <GameplayView />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(mockPuzzleGet).toHaveBeenCalledTimes(1);
    });

    // Advance past Helsinki midnight while still viewing archive date '2026-03-30'
    act(() => {
      vi.advanceTimersByTime(10_000);
    });

    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['archive'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['puzzle', 'today'] });
    expect(pullSpy).toHaveBeenCalledTimes(1);
    // Must stay on archive date without refetching active archive view
    expect(useUiStore.getState().viewingPuzzleDate).toBe('2026-03-30');
    expect(mockPuzzleGet).toHaveBeenCalledTimes(1);
  });

  it('refreshes StatsModal live when syncRevision increments while the modal is open', async () => {
    useAuthStore.setState({
      flushPendingSync: vi.fn().mockResolvedValue(undefined),
    } as unknown as Partial<ReturnType<typeof useAuthStore.getState>>);

    render(<StatsModal show={true} onClose={() => {}} />);
    expect(screen.getByText('Ei vielä tilastoja. Pelaa kenno!')).toBeInTheDocument();

    const mergedStats: PlayerStats = {
      version: 1,
      records: [
        {
          puzzle_number: 5,
          date: '2026-04-10',
          best_rank: 'Täysi kenno',
          best_score: 50,
          max_score: 50,
          words_found: 10,
          hints_used: 0,
          elapsed_ms: 40_000,
          longest_word: 'kansallinen',
          pangrams_found: 1,
        },
      ],
    };

    act(() => {
      saveToStorage(STATS_STORAGE_KEY, mergedStats);
      useAuthStore.getState().bumpSyncRevision();
    });

    await waitFor(() => {
      expect(screen.getByText('kansallinen')).toBeInTheDocument();
      expect(screen.getByText('10')).toBeInTheDocument();
    });
  });
});
