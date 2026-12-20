import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AdminLayout,
  SuggestionPanel,
  SuggestionRejections,
  useAdminStore,
} from '@sanakenno/admin';

const mockAdminGetHealth = vi.fn();
const mockAdminGetSuggestion = vi.fn();
const mockAdminRejectSuggestion = vi.fn();
const mockAdminGetSuggestionRejections = vi.fn();
const mockAdminDeleteSuggestionRejection = vi.fn();
const mockAdminGetSlots = vi.fn();
const mockAdminGetPuzzleVariations = vi.fn();
const mockAdminPreview = vi.fn();

vi.mock('../../packages/admin/src/api/admin-client.js', () => ({
  adminCheckSession: vi.fn().mockResolvedValue({ username: 'admin', csrfToken: 'test-csrf-token' }),
  adminLogout: vi.fn(),
  adminGetHealth: (...args: unknown[]) => mockAdminGetHealth(...args),
  adminGetSuggestion: (...args: unknown[]) => mockAdminGetSuggestion(...args),
  adminRejectSuggestion: (...args: unknown[]) => mockAdminRejectSuggestion(...args),
  adminGetSuggestionRejections: (...args: unknown[]) => mockAdminGetSuggestionRejections(...args),
  adminDeleteSuggestionRejection: (...args: unknown[]) =>
    mockAdminDeleteSuggestionRejection(...args),
  adminGetSlots: (...args: unknown[]) => mockAdminGetSlots(...args),
  adminGetPuzzleVariations: (...args: unknown[]) => mockAdminGetPuzzleVariations(...args),
  adminPreview: (...args: unknown[]) => mockAdminPreview(...args),
  adminSavePuzzle: vi.fn(),
  adminDeletePuzzle: vi.fn(),
  adminSwapPuzzles: vi.fn(),
  adminBlockWord: vi.fn(),
}));

function renderWithQuery(ui: ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

const firstSuggestion = {
  letters: ['a', 'e', 'k', 'm', 'n', 'o', 's'],
  letters_key: 'aekmnos',
  center: 'a',
  word_count: 30,
  pangram_count: 1,
  max_score: 110,
  quality_grade: 'good',
  quality_label: 'Hyvä pangrammilaatu',
  score: 900,
  overlaps: {
    previous: { slot: 1, shared_letters: 2, shared_short_words: 1 },
    next: { slot: 2, shared_letters: 1, shared_short_words: 0 },
  },
  variations: [],
  reasons: ['sanamäärä tuo vaihtelua (tavallinen)'],
  pangrams: ['kaamoksen'],
};

const secondSuggestion = {
  ...firstSuggestion,
  letters: ['e', 'i', 'l', 'm', 'o', 'r', 's'],
  letters_key: 'eilmors',
  center: 'e',
  word_count: 45,
  pangram_count: 2,
  max_score: 160,
  pangrams: ['reilomies', 'mielisero'],
};

describe('Spec 57 Admin Rotation Headroom, Whole-Set Rejections & Rapid Queue UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAdminGetSlots.mockResolvedValue({
      slots: [],
      active_slots: [],
      total_puzzles: 0,
      today_slot: null,
    });
    useAdminStore.setState({
      isAuthenticated: true,
      username: 'admin',
      csrfToken: 'test-csrf-token',
      isLoading: false,
      error: null,
    });
  });

  it('shows rotation headroom warning banner when days_remaining <= 45 and hides banner when > 45', async () => {
    mockAdminGetHealth.mockResolvedValueOnce({
      status: 'ok',
      days_remaining: 30,
      total_puzzles: 329,
    });

    const { unmount } = renderWithQuery(<AdminLayout />);

    await waitFor(() => {
      expect(screen.getByText('30 pv kierrossa')).toBeInTheDocument();
      expect(screen.getByText(/Kierto päättyy 30 pv kuluttua/)).toBeInTheDocument();
    });
    unmount();

    mockAdminGetHealth.mockResolvedValueOnce({
      status: 'ok',
      days_remaining: 90,
      total_puzzles: 389,
    });

    renderWithQuery(<AdminLayout />);

    await waitFor(() => {
      expect(screen.getByText('90 pv kierrossa')).toBeInTheDocument();
    });
    expect(screen.queryByText(/Kierto päättyy/)).not.toBeInTheDocument();
  });

  it('supports "Hylkää koko yhdistelmä" (center = *) and "Lisää ja seuraava" in SuggestionPanel', async () => {
    mockAdminGetSuggestion
      .mockResolvedValueOnce(firstSuggestion)
      .mockResolvedValueOnce(secondSuggestion)
      .mockResolvedValueOnce({ ...firstSuggestion, letters_key: 'abiklot', word_count: 52 });
    mockAdminRejectSuggestion.mockResolvedValueOnce({ id: 5 });

    const onAddSuggestion = vi.fn().mockResolvedValue(undefined);

    renderWithQuery(
      <SuggestionPanel csrfToken="test-csrf-token" onAddSuggestion={onAddSuggestion} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Ehdota peliä' }));
    await waitFor(() => {
      expect(screen.getByText('30')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Hylkää koko yhdistelmä' }));
    await waitFor(() => {
      expect(mockAdminRejectSuggestion).toHaveBeenCalledWith(
        'test-csrf-token',
        firstSuggestion.letters,
        '*',
      );
      expect(screen.getByText('45')).toBeInTheDocument();
    });
    expect(mockAdminGetSuggestion).toHaveBeenNthCalledWith(2, 'test-csrf-token', {
      declined: ['aekmnos:*'],
    });

    fireEvent.click(screen.getByRole('button', { name: 'Lisää ja seuraava' }));
    await waitFor(() => {
      expect(onAddSuggestion).toHaveBeenCalledWith('e,i,l,m,o,r,s', 'e');
      expect(mockAdminGetSuggestion).toHaveBeenCalledTimes(3);
      expect(screen.getByText('52')).toBeInTheDocument();
    });
  });

  it('renders "Kaikki" badge for wildcard (*) rejections in SuggestionRejections', async () => {
    mockAdminGetSuggestionRejections.mockResolvedValue({
      rejections: [
        {
          id: 11,
          letters_key: 'ehimnov',
          letters: ['e', 'h', 'i', 'm', 'n', 'o', 'v'],
          center: '*',
          rejected_at: '2026-12-20 12:00:00',
        },
      ],
    });

    renderWithQuery(<SuggestionRejections csrfToken="test-csrf-token" />);

    await waitFor(() => {
      expect(screen.getByText('ehimnov')).toBeInTheDocument();
      expect(screen.getByText('Kaikki')).toBeInTheDocument();
    });
  });
});
