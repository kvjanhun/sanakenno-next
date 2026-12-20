import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArchiveResponse, PuzzleWordsResponse } from '../../packages/shared/src/index.js';
import {
  getRawStorage,
  puzzleStateKey,
  revealedKey,
  saveToStorage,
} from '../../packages/web/src/features/gameplay/storage.js';
import { ArchiveModal } from '../../packages/web/src/features/modals/ArchiveModal.js';
import { PuzzleWordsModal } from '../../packages/web/src/features/modals/PuzzleWordsModal.js';

let currentMockArchiveEntries: ArchiveResponse = [
  {
    date: '2026-04-02',
    puzzle_number: 10,
    display_number: 2,
    letters: ['a', 'e', 'i', 'k', 'l', 'n', 's'],
    center: 'a',
    is_today: true,
    max_score: 100,
    word_count: 18,
  },
  {
    date: '2026-04-01',
    puzzle_number: 5,
    display_number: 1,
    letters: ['n', 'e', 'h', 'i', 'k', 'o', 's'],
    center: 'n',
    is_today: false,
    max_score: 80,
    word_count: 14,
  },
];

const defaultMockArchiveEntries: ArchiveResponse = currentMockArchiveEntries;

const mockPuzzleWordsResponse: PuzzleWordsResponse = {
  puzzle_number: 5,
  display_number: 1,
  center: 'n',
  letters: ['e', 'h', 'i', 'k', 'n', 'o', 's'],
  words: ['koko', 'nenä', 'keskihieno', 'aamu-uninen'],
  max_score: 80,
};

vi.mock('../../packages/web/src/api/client.js', () => ({
  apiClient: {
    api: {
      archive: {
        $get: vi.fn(async () => ({
          ok: true,
          status: 200,
          json: async () => currentMockArchiveEntries,
        })),
      },
      puzzle: {
        ':number': {
          words: {
            $get: vi.fn(async () => ({
              ok: true,
              status: 200,
              json: async () => mockPuzzleWordsResponse,
            })),
          },
        },
      },
    },
  },
}));

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };
}

describe('ArchiveModal and PuzzleWordsModal', () => {
  beforeEach(() => {
    window.localStorage.clear();
    currentMockArchiveEntries = defaultMockArchiveEntries;
  });

  it('renders ArchiveModal with display_number (never raw slot), played n/N word counts, tooltip/aria-labels, and past-puzzle selection', async () => {
    // Save progress for past puzzle slot 5 (display_number 1): score 40 / 80 = 50% -> Sanavalmis
    saveToStorage(puzzleStateKey(5), {
      foundWords: ['nenä', 'keskihieno'],
      score: 40,
      hintsUnlocked: [],
      startedAt: 1000,
      totalPausedMs: 0,
      scoreBeforeHints: null,
    });

    const onSelectPuzzle = vi.fn();
    const onRevealAnswers = vi.fn();

    render(
      <ArchiveModal
        show={true}
        onClose={() => {}}
        onSelectPuzzle={onSelectPuzzle}
        onRevealAnswers={onRevealAnswers}
        currentPuzzleNumber={10}
      />,
      { wrapper: createWrapper() },
    );

    // Wait for archive entries to render using display_number (#2 and #1, NOT raw slots #10 and #5)
    await waitFor(() => {
      expect(screen.getByTestId('archive-entry-2')).toBeInTheDocument();
      expect(screen.getByTestId('archive-entry-1')).toBeInTheDocument();
      expect(screen.getByText('Kenno #2')).toBeInTheDocument();
    });

    // Calendar group always reserves 6 weeks (42 cells) so month changes never shift modal size
    const calendarGrid = screen.getByRole('group', { name: 'Arkiston kalenteripäivät' });
    expect(calendarGrid.children).toHaveLength(42);
    expect(screen.queryByText('Kenno #10')).not.toBeInTheDocument();
    expect(screen.queryByText('Kenno #5')).not.toBeInTheDocument();

    // Calendar button aria-labels include n/N sanaa for played days and "ei pelattu" for unplayed days
    const playedDayBtn = screen.getByTestId('archive-entry-1');
    const unplayedTodayBtn = screen.getByTestId('archive-entry-2');
    expect(playedDayBtn).toHaveAttribute(
      'aria-label',
      expect.stringContaining('Kenno #1, Sanavalmis, 2/14 sanaa'),
    );
    expect(unplayedTodayBtn).toHaveAttribute(
      'aria-label',
      expect.stringContaining('Kenno #2, tänään, ei pelattu'),
    );

    // Click past puzzle (Kenno #1, slot 5) -> updates day panel with visible count, tooltip, and aria-label
    fireEvent.click(playedDayBtn);
    expect(screen.getByText('Kenno #1')).toBeInTheDocument();
    expect(screen.getByText('Sanavalmis')).toBeInTheDocument();
    expect(screen.getByText('2/14 sanaa')).toBeInTheDocument();
    const statusBadge = screen.getByLabelText('Sanavalmis, 2/14 sanaa');
    expect(statusBadge).toHaveAttribute('title', '2/14 sanaa, Sanavalmis');
    expect(screen.getByRole('button', { name: 'Pelaa' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Näytä vastaukset' })).toBeInTheDocument();

    // Select Pelaa -> invokes onSelectPuzzle(5, '2026-04-01')
    fireEvent.click(screen.getByRole('button', { name: 'Pelaa' }));
    expect(onSelectPuzzle).toHaveBeenCalledWith(5, '2026-04-01');
  });

  it('supports day stepping, inline answer reveal confirmation, and month quick-jump in ArchiveModal', async () => {
    const onSelectPuzzle = vi.fn();
    const onRevealAnswers = vi.fn();

    render(
      <ArchiveModal
        show={true}
        onClose={() => {}}
        onSelectPuzzle={onSelectPuzzle}
        onRevealAnswers={onRevealAnswers}
        currentPuzzleNumber={10}
      />,
      { wrapper: createWrapper() },
    );

    await waitFor(() => {
      expect(screen.getByText('Kenno #2')).toBeInTheDocument();
    });

    // Step to previous day via day stepper
    const prevDayBtn = screen.getByRole('button', { name: 'Edellinen kenno' });
    expect(prevDayBtn).toBeEnabled();
    fireEvent.click(prevDayBtn);

    // Now Kenno #1 is selected; Tänään quick-jump pill appears in the modal header bar
    expect(screen.getByText('Kenno #1')).toBeInTheDocument();
    const todayBtn = screen.getByRole('button', { name: 'Tänään' });
    expect(todayBtn.closest('[data-modal-header]')).not.toBeNull();
    fireEvent.click(todayBtn);
    expect(screen.getByText('Kenno #2')).toBeInTheDocument();
    fireEvent.click(prevDayBtn);

    // Trigger reveal answers on unrevealed past puzzle -> shows inline confirmation
    fireEvent.click(screen.getByRole('button', { name: 'Näytä vastaukset' }));
    expect(
      screen.getByText('Vastauksien paljastamisen jälkeen tästä kennosta ei enää kerry tilastoja.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Takaisin' })).toBeInTheDocument();

    // Confirm reveal
    fireEvent.click(screen.getByRole('button', { name: 'Paljasta vastaukset' }));
    expect(onRevealAnswers).toHaveBeenCalledWith(5, 1);
  });

  it('sets revealed_<slot> = true in PuzzleWordsModal and renders found/missed words with Kotus links', async () => {
    saveToStorage(puzzleStateKey(5), {
      foundWords: ['keskihieno', 'aamuuninen'],
      score: 17,
      hintsUnlocked: [],
      startedAt: 1000,
      totalPausedMs: 0,
      scoreBeforeHints: null,
    });

    expect(getRawStorage(revealedKey(5))).toBeNull();
    const onBack = vi.fn();

    render(
      <PuzzleWordsModal
        show={true}
        onClose={() => {}}
        onBack={onBack}
        puzzleNumber={5}
        displayNumber={1}
      />,
      {
        wrapper: createWrapper(),
      },
    );

    await waitFor(() => {
      const counter = screen.getByText('2/4 löydetty');
      expect(counter).toBeInTheDocument();
      expect(counter.closest('[data-modal-header]')).not.toBeNull();
    });

    const backBtn = screen.getByRole('button', { name: 'Takaisin arkistoon' });
    expect(backBtn).toBeInTheDocument();
    fireEvent.click(backBtn);
    expect(onBack).toHaveBeenCalledTimes(1);

    expect(getRawStorage(revealedKey(5))).toBe('true');

    const foundLink = screen.getByRole('link', {
      name: 'Avaa sanan "keskihieno" määritelmä Kotuksessa',
    });
    expect(foundLink).toHaveAttribute(
      'href',
      'https://www.kielitoimistonsanakirja.fi/#/keskihieno',
    );
    expect(foundLink.closest('li')).toHaveAttribute('data-word-found', 'true');

    const hyphenatedFoundLink = screen.getByRole('link', {
      name: 'Avaa sanan "aamu-uninen" määritelmä Kotuksessa',
    });
    expect(hyphenatedFoundLink).toHaveAttribute(
      'href',
      'https://www.kielitoimistonsanakirja.fi/#/aamu-uninen',
    );
    expect(hyphenatedFoundLink.closest('li')).toHaveAttribute('data-word-found', 'true');

    const missedLink = screen.getByRole('link', {
      name: 'Avaa sanan "nenä" määritelmä Kotuksessa',
    });
    expect(missedLink.closest('li')).toHaveAttribute('data-word-found', 'false');
  });

  it('shows archive progress summary, difficulty band label, and Seuraava pelaamaton quick-jump', async () => {
    currentMockArchiveEntries = [
      {
        date: '2026-04-05',
        puzzle_number: 20,
        display_number: 5,
        letters: ['a', 'e', 'i', 'k', 'l', 'n', 's'],
        center: 'a',
        is_today: true,
        max_score: 100,
        word_count: 18,
      },
      {
        date: '2026-04-04',
        puzzle_number: 19,
        display_number: 4,
        letters: ['a', 'e', 'i', 'k', 'l', 'n', 's'],
        center: 'a',
        is_today: false,
        max_score: 80,
        word_count: 32,
      },
      {
        date: '2026-04-03',
        puzzle_number: 18,
        display_number: 3,
        letters: ['a', 'e', 'i', 'k', 'l', 'n', 's'],
        center: 'a',
        is_today: false,
        max_score: 90,
        word_count: 45,
      },
      {
        date: '2026-04-02',
        puzzle_number: 17,
        display_number: 2,
        letters: ['a', 'e', 'i', 'k', 'l', 'n', 's'],
        center: 'a',
        is_today: false,
        max_score: 120,
        word_count: 60,
      },
      {
        date: '2026-04-01',
        puzzle_number: 16,
        display_number: 1,
        letters: ['a', 'e', 'i', 'k', 'l', 'n', 's'],
        center: 'a',
        is_today: false,
        max_score: 60,
        word_count: 25,
      },
    ];

    // Slot 19 is full board (played), slot 18 is revealed (skip!)
    saveToStorage(puzzleStateKey(19), {
      foundWords: ['kana', 'kala'],
      score: 80,
      hintsUnlocked: [],
      startedAt: 1000,
      totalPausedMs: 0,
      scoreBeforeHints: null,
    });
    window.localStorage.setItem(revealedKey(18), 'true');

    render(
      <ArchiveModal
        show={true}
        onClose={() => {}}
        onSelectPuzzle={() => {}}
        onRevealAnswers={() => {}}
        currentPuzzleNumber={20}
      />,
      { wrapper: createWrapper() },
    );

    await waitFor(() => {
      expect(screen.getByText('Pelattu 1 / 5')).toBeInTheDocument();
      expect(screen.getByText('1 täysi kenno')).toBeInTheDocument();
    });
    // Today (word_count 18) displays Lyhyt
    expect(screen.getByText('· Lyhyt')).toBeInTheDocument();

    // Seuraava pelaamaton skips today (20), played (19), revealed (18) -> selects slot 17 (#2, Pitkä)
    const nextUnplayedBtn = screen.getByRole('button', { name: 'Seuraava pelaamaton' });
    fireEvent.click(nextUnplayedBtn);
    expect(screen.getByText('Kenno #2')).toBeInTheDocument();
    expect(screen.getByText('· Pitkä')).toBeInTheDocument();
  });

  it('hides Seuraava pelaamaton when all past puzzles are played or revealed', async () => {
    saveToStorage(puzzleStateKey(5), {
      foundWords: ['nenä'],
      score: 10,
      hintsUnlocked: [],
      startedAt: 1000,
      totalPausedMs: 0,
      scoreBeforeHints: null,
    });

    render(
      <ArchiveModal
        show={true}
        onClose={() => {}}
        onSelectPuzzle={() => {}}
        onRevealAnswers={() => {}}
        currentPuzzleNumber={10}
      />,
      { wrapper: createWrapper() },
    );

    await waitFor(() => {
      expect(screen.getByText('Pelattu 1 / 2')).toBeInTheDocument();
      expect(screen.getByText('0 täyttä kennoa')).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: 'Seuraava pelaamaton' })).not.toBeInTheDocument();
  });
});
