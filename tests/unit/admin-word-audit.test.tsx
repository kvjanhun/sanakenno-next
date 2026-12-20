import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HardestWords, WordData } from '@sanakenno/admin';

const mockAdminGetHardestWords = vi.fn();
const mockAdminBlockWord = vi.fn();
const mockAdminGetFailedGuesses = vi.fn();

vi.mock('../../packages/admin/src/api/admin-client.js', () => ({
  adminGetHardestWords: (...args: unknown[]) => mockAdminGetHardestWords(...args),
  adminBlockWord: (...args: unknown[]) => mockAdminBlockWord(...args),
  adminGetFailedGuesses: (...args: unknown[]) => mockAdminGetFailedGuesses(...args),
}));

function renderWithQuery(ui: ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

describe('HardestWords admin audit view', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders cross-puzzle low-find words and blocks a word on click', async () => {
    mockAdminGetHardestWords
      .mockResolvedValueOnce({
        puzzles_analyzed: 42,
        words: [
          {
            word: 'pöytye',
            puzzles_appeared: 3,
            total_finds: 0,
            estimated_players: 45,
            find_rate: 0,
          },
          {
            word: 'selys',
            puzzles_appeared: 2,
            total_finds: 1,
            estimated_players: 20,
            find_rate: 0.05,
          },
        ],
      })
      .mockResolvedValueOnce({
        puzzles_analyzed: 42,
        words: [
          {
            word: 'selys',
            puzzles_appeared: 2,
            total_finds: 1,
            estimated_players: 20,
            find_rate: 0.05,
          },
        ],
      });
    mockAdminBlockWord.mockResolvedValueOnce({ status: 'blocked' });

    renderWithQuery(<HardestWords csrfToken="test-csrf-token" />);

    await waitFor(() => {
      expect(screen.getByText('pöytye')).toBeInTheDocument();
      expect(screen.getByText('selys')).toBeInTheDocument();
      expect(screen.getByText(/analysoitu 42 peliä/)).toBeInTheDocument();
      expect(screen.getByText('0 %')).toBeInTheDocument();
      expect(screen.getByText('5 %')).toBeInTheDocument();
    });

    const blockButtons = screen.getAllByRole('button', { name: 'Estä sana' });
    fireEvent.click(blockButtons[0]!);

    await waitFor(() => {
      expect(mockAdminBlockWord).toHaveBeenCalledWith('test-csrf-token', 'pöytye');
      expect(mockAdminGetHardestWords).toHaveBeenCalledTimes(2);
      expect(screen.queryByText('pöytye')).not.toBeInTheDocument();
    });
  });

  it('mounts HardestWords under WordData Vaikeimmat sanat tab', async () => {
    mockAdminGetFailedGuesses.mockResolvedValue({ days: 7, daily: [], grand_total: 0 });
    mockAdminGetHardestWords.mockResolvedValue({ puzzles_analyzed: 10, words: [] });

    renderWithQuery(<WordData csrfToken="test-csrf-token" />);

    fireEvent.click(screen.getByRole('button', { name: 'Vaikeimmat sanat' }));

    await waitFor(() => {
      expect(mockAdminGetHardestWords).toHaveBeenCalledWith('test-csrf-token', {
        min_puzzles: 2,
        max_find_rate: 0.15,
        limit: 50,
      });
      expect(screen.getByText('Ei valittuihin suodattimiin sopivia sanoja.')).toBeInTheDocument();
    });
  });
});
