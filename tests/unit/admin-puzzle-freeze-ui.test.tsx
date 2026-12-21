import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VariationData } from '@sanakenno/shared';
import { PuzzleEditor, useAdminStore } from '@sanakenno/admin';

const mockAdminGetSlots = vi.fn();
const mockAdminGetPuzzleVariations = vi.fn();
const mockAdminPreview = vi.fn();

vi.mock('../../packages/admin/src/api/admin-client.js', () => ({
  adminGetSlots: (...args: unknown[]) => mockAdminGetSlots(...args),
  adminGetPuzzleVariations: (...args: unknown[]) => mockAdminGetPuzzleVariations(...args),
  adminPreview: (...args: unknown[]) => mockAdminPreview(...args),
  adminSavePuzzle: vi.fn(),
  adminGetSuggestion: vi.fn(),
  adminRejectSuggestion: vi.fn(),
  adminDeletePuzzle: vi.fn(),
  adminSwapPuzzles: vi.fn(),
  adminBlockWord: vi.fn(),
}));

function renderWithQuery(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

describe('PuzzleEditor Frozen Snapshot UI (Spec 62)', () => {
  const sampleVariations: VariationData[] = [
    { center: 'a', word_count: 2, max_score: 12, pangram_count: 0, is_active: true },
    { center: 'k', word_count: 3, max_score: 20, pangram_count: 1, is_active: false },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    useAdminStore.setState({
      isAuthenticated: true,
      username: 'admin',
      csrfToken: 'test-csrf',
      isLoading: false,
      error: null,
    });
  });

  it('displays Jäädytetty badge and frozen_words snapshot for an unmodified frozen puzzle, and falls back to live preview when center changes', async () => {
    mockAdminGetSlots.mockResolvedValue({
      slots: [{ slot: 5, display_number: 1 }],
      active_slots: [5],
      total_puzzles: 1,
      today_slot: 5,
    });

    mockAdminGetPuzzleVariations.mockResolvedValue({
      slot: 5,
      display_number: 1,
      total_puzzles: 1,
      prev_slot: null,
      next_slot: null,
      letters: ['a', 'e', 'i', 'k', 'l', 'n', 's'],
      center: 'a',
      variations: sampleVariations,
      is_active: true,
      is_frozen: true,
      frozen_at: '2026-12-20',
      frozen_words: ['kana', 'lakana'],
      frozen_max_score: 7,
    });

    mockAdminPreview.mockImplementation(async (_token: string, payload: { center: string }) => {
      if (payload.center === 'k') {
        return {
          words: ['kansa', 'kansallinen'],
          max_score: 23,
          word_count: 2,
          pangram_count: 1,
          hint_data: { word_count: 2, pangram_count: 1 },
          variations: [],
        };
      }
      // Live dictionary differs from frozen snapshot (e.g. new custom word 'alasi' added later)
      return {
        words: ['alasi', 'kana', 'lakana'],
        max_score: 12,
        word_count: 3,
        pangram_count: 0,
        hint_data: { word_count: 3, pangram_count: 0 },
        variations: [],
      };
    });

    renderWithQuery(<PuzzleEditor />);

    await waitFor(() => {
      expect(screen.getByText('Jäädytetty 2026-12-20')).toBeInTheDocument();
      expect(screen.getByText('kana')).toBeInTheDocument();
      expect(screen.getByText('lakana')).toBeInTheDocument();
    });
    // Live-only post-freeze word 'alasi' must NOT appear while viewing unmodified frozen puzzle
    expect(screen.queryByText('alasi')).not.toBeInTheDocument();

    // Selecting a different center switches to live preview
    fireEvent.click(screen.getByTitle('Valitse K keskuskirjaimeksi'));
    await waitFor(() => {
      expect(screen.getByText('kansallinen')).toBeInTheDocument();
    });
  });
});
