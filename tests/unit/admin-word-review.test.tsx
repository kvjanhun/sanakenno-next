import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WordData, WordReview } from '@sanakenno/admin';

const mockGetNext = vi.fn();
const mockSubmitDecision = vi.fn();
const mockGetDecisions = vi.fn();
const mockDeleteDecision = vi.fn();
const mockGetFailedGuesses = vi.fn();

vi.mock('../../packages/admin/src/api/admin-client.js', () => ({
  adminGetNextWordReview: (...args: unknown[]) => mockGetNext(...args),
  adminSubmitWordDecision: (...args: unknown[]) => mockSubmitDecision(...args),
  adminGetWordDecisions: (...args: unknown[]) => mockGetDecisions(...args),
  adminDeleteWordDecision: (...args: unknown[]) => mockDeleteDecision(...args),
  adminGetFailedGuesses: (...args: unknown[]) => mockGetFailedGuesses(...args),
}));

function renderWithQuery(ui: ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

describe('WordReview admin queue UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders candidate metadata, inflection badge, accepts/skips/rejects, and undoes decisions', async () => {
    mockGetNext
      .mockResolvedValueOnce({
        candidate: {
          word: 'metsässä',
          total_count: 14,
          days_count: 5,
          first_seen: '2026-11-01',
          last_seen: '2026-12-10',
          affected_puzzles: 3,
          is_likely_inflection: true,
        },
        remaining_count: 2,
      })
      .mockResolvedValueOnce({
        candidate: {
          word: 'kalske',
          total_count: 9,
          days_count: 2,
          first_seen: '2026-12-01',
          last_seen: '2026-12-05',
          affected_puzzles: 1,
          is_likely_inflection: false,
        },
        remaining_count: 1,
      })
      .mockResolvedValueOnce({
        candidate: {
          word: 'säilö',
          total_count: 7,
          days_count: 2,
          first_seen: '2026-12-03',
          last_seen: '2026-12-06',
          affected_puzzles: 1,
          is_likely_inflection: false,
        },
        remaining_count: 1,
      })
      .mockResolvedValueOnce({
        candidate: null,
        remaining_count: 0,
      });

    mockGetDecisions.mockResolvedValue({
      decisions: [{ word: 'pitsa', decision: 'accepted', decided_at: '2026-12-19 12:00:00' }],
    });
    mockSubmitDecision
      .mockResolvedValueOnce({
        word: 'kalske',
        decision: 'accepted',
        affected_puzzles: 1,
      })
      .mockResolvedValueOnce({
        word: 'säilö',
        decision: 'rejected',
        affected_puzzles: 0,
      });
    mockDeleteDecision.mockResolvedValueOnce({
      status: 'deleted',
      word: 'pitsa',
      affected_puzzles: 2,
    });

    renderWithQuery(<WordReview csrfToken="test-csrf-token" />);

    await waitFor(() => {
      expect(screen.getByText('metsässä')).toBeInTheDocument();
      expect(screen.getByText('Mahdollinen taivutusmuoto')).toBeInTheDocument();
      expect(screen.getByText('14 kertaa')).toBeInTheDocument();
      expect(screen.getByText('5 eri päivänä')).toBeInTheDocument();
      expect(screen.getByText('3 aktiiviseen peliin')).toBeInTheDocument();
      expect(screen.getByText('pitsa')).toBeInTheDocument();
    });

    // Skip 'metsässä' -> loads 'kalske' with skip=['metsässä']
    fireEvent.click(screen.getByRole('button', { name: 'Ohita' }));
    await waitFor(() => {
      expect(screen.getByText('kalske')).toBeInTheDocument();
      expect(mockGetNext).toHaveBeenNthCalledWith(2, 'test-csrf-token', {
        sort: 'count',
        skip: ['metsässä'],
      });
    });

    // Accept 'kalske' -> loads 'säilö'
    fireEvent.click(screen.getByRole('button', { name: 'Hyväksy sanastoon' }));
    await waitFor(() => {
      expect(mockSubmitDecision).toHaveBeenCalledWith('test-csrf-token', 'kalske', 'accepted');
      expect(screen.getByText('säilö')).toBeInTheDocument();
    });

    // Reject 'säilö' -> queue empty
    fireEvent.click(screen.getByRole('button', { name: 'Hylkää' }));
    await waitFor(() => {
      expect(mockSubmitDecision).toHaveBeenCalledWith('test-csrf-token', 'säilö', 'rejected');
      expect(screen.getByText('Ei enää tarkistettavia sanoja jonossa.')).toBeInTheDocument();
    });

    // Undo 'pitsa'
    fireEvent.click(screen.getByRole('button', { name: 'Kumoa' }));
    await waitFor(() => {
      expect(mockDeleteDecision).toHaveBeenCalledWith('test-csrf-token', 'pitsa');
    });
  });

  it('mounts WordReview under WordData Sanatarkistus tab', async () => {
    mockGetFailedGuesses.mockResolvedValue({ days: 7, daily: [], grand_total: 0 });
    mockGetNext.mockResolvedValue({ candidate: null, remaining_count: 0 });
    mockGetDecisions.mockResolvedValue({ decisions: [] });

    renderWithQuery(<WordData csrfToken="test-csrf-token" />);

    fireEvent.click(screen.getByRole('button', { name: 'Sanatarkistus' }));

    await waitFor(() => {
      expect(mockGetNext).toHaveBeenCalledWith('test-csrf-token', { sort: 'count', skip: [] });
      expect(screen.getByText('Ei enää tarkistettavia sanoja jonossa.')).toBeInTheDocument();
    });
  });

  it('surfaces decisionsQuery errors instead of silently rendering empty decisions', async () => {
    mockGetNext.mockResolvedValue({ candidate: null, remaining_count: 0 });
    mockGetDecisions.mockRejectedValueOnce(new Error('Päätösten lataus epäonnistui'));

    renderWithQuery(<WordReview csrfToken="test-csrf-token" />);

    await waitFor(() => {
      expect(screen.getByText('Päätösten lataus epäonnistui')).toBeInTheDocument();
    });
  });
});
