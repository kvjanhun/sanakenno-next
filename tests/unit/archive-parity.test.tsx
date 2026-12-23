import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  evaluateAchievements,
  STATS_STORAGE_KEY,
  type ArchiveResponse,
  type PlayerStats,
} from '../../packages/shared/src/index.js';
import {
  puzzleStateKey,
  revealedKey,
  saveToStorage,
} from '../../packages/web/src/features/gameplay/storage.js';
import { ArchiveModal } from '../../packages/web/src/features/modals/ArchiveModal.js';
import { useAuthStore } from '../../packages/web/src/features/player-sync/useAuthStore.js';

const mockEntries: ArchiveResponse = [
  {
    date: '2026-04-05',
    puzzle_number: 25,
    display_number: 5,
    letters: ['a', 'e', 'i', 'k', 'l', 'n', 's'],
    center: 'a',
    is_today: true,
    max_score: 100,
    word_count: 20,
  },
  {
    date: '2026-04-04',
    puzzle_number: 24,
    display_number: 4,
    letters: ['a', 'e', 'i', 'k', 'l', 'n', 's'],
    center: 'a',
    is_today: false,
    max_score: 100,
    word_count: 20,
  },
  {
    date: '2026-04-03',
    puzzle_number: 23,
    display_number: 3,
    letters: ['a', 'e', 'i', 'k', 'l', 'n', 's'],
    center: 'a',
    is_today: false,
    max_score: 105,
    word_count: 21,
  },
  {
    date: '2026-04-02',
    puzzle_number: 22,
    display_number: 2,
    letters: ['a', 'e', 'i', 'k', 'l', 'n', 's'],
    center: 'a',
    is_today: false,
    max_score: 90,
    word_count: 18,
  },
  {
    date: '2026-04-01',
    puzzle_number: 21,
    display_number: 1,
    letters: ['a', 'e', 'i', 'k', 'l', 'n', 's'],
    center: 'a',
    is_today: false,
    max_score: 80,
    word_count: 16,
  },
];

vi.mock('../../packages/web/src/api/client.js', () => ({
  apiClient: {
    api: {
      archive: {
        $get: vi.fn(async () => ({
          ok: true,
          status: 200,
          json: async () => mockEntries,
        })),
      },
    },
  },
}));

function createWrapper() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };
}

describe('Archive & Achievements Täysi kenno Parity (Spec 63)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('keeps Archive täyttä kennoa in parity with Achievements across stale scores, record-only entries, revealed puzzles, and live sync-reload', async () => {
    // Slot 24: stale lower state.score (70) while stats record holds Täysi kenno (100)
    saveToStorage(puzzleStateKey(24), {
      foundWords: ['kana', 'kala'],
      score: 70,
      hintsUnlocked: [],
      startedAt: 1000,
      totalPausedMs: 0,
      scoreBeforeHints: null,
    });
    // Slot 23: StatsRecord-only (no sanakenno_state_23), best_rank Täysi kenno with best_score < entry.max_score
    // Slot 22: Revealed BEFORE completion (pre-reveal Ällistyttävä), then words typed afterward to score 90
    window.localStorage.setItem(revealedKey(22), 'true');
    saveToStorage(puzzleStateKey(22), {
      foundWords: ['kana', 'kala', 'lakana'],
      score: 90,
      hintsUnlocked: [],
      startedAt: 1000,
      totalPausedMs: 0,
      scoreBeforeHints: null,
    });
    // Slot 21: Revealed AFTER earning Täysi kenno -> pre-reveal frozen record stays Täysi kenno
    window.localStorage.setItem(revealedKey(21), 'true');
    saveToStorage(puzzleStateKey(21), {
      foundWords: ['kana', 'kala'],
      score: 80,
      hintsUnlocked: [],
      startedAt: 1000,
      totalPausedMs: 0,
      scoreBeforeHints: null,
    });

    const stats: PlayerStats = {
      version: 1,
      records: [
        {
          puzzle_number: 24,
          date: '2026-04-04',
          best_rank: 'Täysi kenno',
          best_score: 100,
          max_score: 100,
          words_found: 20,
          hints_used: 0,
          elapsed_ms: 5000,
        },
        {
          puzzle_number: 23,
          date: '2026-04-03',
          best_rank: 'Täysi kenno',
          best_score: 100,
          max_score: 105,
          words_found: 20,
          hints_used: 0,
          elapsed_ms: 5000,
        },
        {
          puzzle_number: 22,
          date: '2026-04-02',
          best_rank: 'Ällistyttävä',
          best_score: 65,
          max_score: 90,
          words_found: 12,
          hints_used: 0,
          elapsed_ms: 5000,
        },
        {
          puzzle_number: 21,
          date: '2026-04-01',
          best_rank: 'Täysi kenno',
          best_score: 80,
          max_score: 80,
          words_found: 16,
          hints_used: 0,
          elapsed_ms: 5000,
        },
      ],
    };
    saveToStorage(STATS_STORAGE_KEY, stats);

    const achFullBoards = evaluateAchievements(stats, { current: 0, best: 0 }).find(
      (a) => a.id === 'full_board',
    )?.currentValue;
    expect(achFullBoards).toBe(3);

    render(
      <ArchiveModal
        show={true}
        onClose={() => {}}
        onSelectPuzzle={() => {}}
        onRevealAnswers={() => {}}
        currentPuzzleNumber={25}
      />,
      { wrapper: createWrapper() },
    );

    await waitFor(() => {
      expect(screen.getByText('Pelattu 4 / 5')).toBeInTheDocument();
      expect(screen.getByText('3 täyttä kennoa')).toBeInTheDocument();
    });

    // Today (slot 25) initially unplayed in ArchiveDayPanel
    expect(screen.getByText('Ei pelattu')).toBeInTheDocument();

    // Verify calendar indicator dots match full-board (accent) vs non-full-board (tertiary)
    const dotFor = (displayNumber: number) =>
      screen
        .getByTestId(`archive-entry-${displayNumber}`)
        .querySelector('span[title]') as HTMLElement | null;
    expect(dotFor(4)).toHaveAttribute('title', 'Täysi kenno');
    expect(dotFor(4)?.style.backgroundColor).toBe('var(--color-accent)');
    expect(dotFor(3)).toHaveAttribute('title', 'Täysi kenno');
    expect(dotFor(3)?.style.backgroundColor).toBe('var(--color-accent)');
    expect(dotFor(2)).toHaveAttribute('title', 'Ällistyttävä');
    expect(dotFor(2)?.style.backgroundColor).toBe('var(--color-text-tertiary)');
    expect(dotFor(1)).toHaveAttribute('title', 'Täysi kenno');
    expect(dotFor(1)?.style.backgroundColor).toBe('var(--color-accent)');

    // Slot 24 (stale state.score 70, stats record Täysi kenno 100/100) displays Täysi kenno & 20/20
    fireEvent.click(screen.getByTestId('archive-entry-4'));
    expect(screen.getByText('Täysi kenno')).toBeInTheDocument();
    expect(screen.getByText('20/20 sanaa')).toBeInTheDocument();

    // Slot 23 (record-only, best_score 100 < entry.max_score 105, best_rank Täysi kenno) shows Täysi kenno
    fireEvent.click(screen.getByTestId('archive-entry-3'));
    expect(screen.getByText('Täysi kenno')).toBeInTheDocument();
    expect(screen.getByText('20/21 sanaa')).toBeInTheDocument();

    // Slot 22 (revealed at Ällistyttävä, later typed all words) still displays frozen pre-reveal Ällistyttävä
    fireEvent.click(screen.getByTestId('archive-entry-2'));
    expect(screen.getByText('Ällistyttävä')).toBeInTheDocument();
    expect(screen.getByText('12/18 sanaa')).toBeInTheDocument();

    // Slot 21 (revealed AFTER earning Täysi kenno) retains pre-reveal Täysi kenno
    fireEvent.click(screen.getByTestId('archive-entry-1'));
    expect(screen.getByText('Täysi kenno')).toBeInTheDocument();
    expect(screen.getByText('16/16 sanaa')).toBeInTheDocument();

    // Select today (slot 25) -> unplayed, then background sync completes and bumps syncRevision
    fireEvent.click(screen.getByTestId('archive-entry-5'));
    expect(screen.getByText('Ei pelattu')).toBeInTheDocument();

    act(() => {
      saveToStorage(STATS_STORAGE_KEY, {
        version: 1,
        records: [
          ...stats.records,
          {
            puzzle_number: 25,
            date: '2026-04-05',
            best_rank: 'Täysi kenno',
            best_score: 100,
            max_score: 100,
            words_found: 20,
            hints_used: 0,
            elapsed_ms: 5000,
          },
        ],
      });
      useAuthStore.getState().bumpSyncRevision();
    });

    await waitFor(() => {
      expect(screen.getByText('Pelattu 5 / 5')).toBeInTheDocument();
      expect(screen.getByText('4 täyttä kennoa')).toBeInTheDocument();
      expect(screen.getByText('Täysi kenno')).toBeInTheDocument();
      expect(screen.getByText('20/20 sanaa')).toBeInTheDocument();
      expect(dotFor(5)).toHaveAttribute('title', 'Täysi kenno');
      expect(dotFor(5)?.style.backgroundColor).toBe('var(--color-accent)');
    });
  });
});
