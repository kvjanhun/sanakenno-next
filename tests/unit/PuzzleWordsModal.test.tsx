import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PuzzleWordsResponse } from '@sanakenno/shared';
import { puzzleStateKey, saveToStorage } from '../../packages/web/src/features/gameplay/storage.js';
import { PuzzleWordsModal } from '../../packages/web/src/features/modals/PuzzleWordsModal.js';

const puzzlePayloads = new Map<number, PuzzleWordsResponse>();

vi.mock('../../packages/web/src/api/client.js', () => ({
  apiClient: {
    api: {
      puzzle: {
        ':number': {
          words: {
            $get: vi.fn(async ({ param }: { param: { number: string } }) => {
              const slot = Number(param.number);
              const payload = puzzlePayloads.get(slot);
              if (!payload) {
                return { ok: false, status: 404, json: async () => ({}) };
              }
              return {
                ok: true,
                status: 200,
                json: async () => payload,
              };
            }),
          },
        },
      },
    },
  },
}));

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };
}

describe('PuzzleWordsModal 7-letter pangram detection, canonical lemmas, and pinned filter tabs', () => {
  beforeEach(() => {
    window.localStorage.clear();
    puzzlePayloads.clear();

    // Slot 7: center 'a' + 6 outer letters ['e', 'i', 'k', 'l', 'n', 's']
    // Note: 'leikkisieni' uses all 6 outer letters WITHOUT center 'a' -> must NOT be classified as a pangram!
    puzzlePayloads.set(7, {
      puzzle_number: 7,
      display_number: 7,
      center: 'a',
      letters: ['e', 'i', 'k', 'l', 'n', 's'],
      words: ['aasi', 'aksiaalinen', 'kansalainen', 'leikkisieni', 'palo-ovi'],
      max_score: 120,
    });

    // Slot 8: puzzle with 0 pangrams and 100% words found to verify empty states and filter reset
    puzzlePayloads.set(8, {
      puzzle_number: 8,
      display_number: 8,
      center: 'n',
      letters: ['e', 'h', 'i', 'k', 'o', 's'],
      words: ['ehken', 'esine'],
      max_score: 40,
    });
  });

  it('detects 7-letter pangrams using center + 6 outer letters (rejecting 6-outer-only words), preserves canonical hyphenated Kotus links, and filters via Kaikki / Puuttuvat / Pangrammit while keeping total header count stable', async () => {
    // Player found 'kansalainen' (pangram) and 'paloovi' (normalized hyphenated word)
    saveToStorage(puzzleStateKey(7), {
      foundWords: ['kansalainen', 'paloovi'],
      score: 30,
      hintsUnlocked: [],
      startedAt: 1000,
      totalPausedMs: 0,
      scoreBeforeHints: null,
    });

    const Wrapper = createWrapper();
    const { rerender } = render(
      <Wrapper>
        <PuzzleWordsModal show={true} puzzleNumber={7} displayNumber={7} onClose={vi.fn()} />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByText('2/5 löydetty')).toBeInTheDocument();
    });

    const dialog = screen.getByRole('dialog', { name: 'Kenno #7' });
    const header = dialog.querySelector('[data-modal-header]')!;
    expect(within(header as HTMLElement).getByText('2/5 löydetty')).toBeInTheDocument();

    const subHeader = dialog.querySelector('[data-modal-subheader]') as HTMLElement | null;
    expect(subHeader).not.toBeNull();
    const tablist = within(subHeader!).getByRole('tablist', { name: 'Sanalistan suodatin' });
    const allTab = within(tablist).getByRole('tab', { name: 'Kaikki' });
    const missingTab = within(tablist).getByRole('tab', { name: 'Puuttuvat' });
    const pangramsTab = within(tablist).getByRole('tab', { name: 'Pangrammit' });
    expect(allTab).toHaveAttribute('aria-selected', 'true');

    // Canonical hyphenated lemma 'palo-ovi' matched normalized 'paloovi' in foundWords
    const hyphenatedLink = screen.getByRole('link', {
      name: 'Avaa sanan "palo-ovi" määritelmä Kotuksessa',
    });
    expect(hyphenatedLink).toHaveAttribute(
      'href',
      'https://www.kielitoimistonsanakirja.fi/#/palo-ovi',
    );
    expect(hyphenatedLink.closest('li')).toHaveAttribute('data-word-found', 'true');
    expect(hyphenatedLink.closest('li')).toHaveAttribute('data-word-pangram', 'false');

    // 7-letter pangrams ('aksiaalinen' missed, 'kansalainen' found) vs 6-outer-letter 'leikkisieni' (NOT a pangram!)
    const foundPangramItem = screen
      .getByRole('link', { name: 'Avaa sanan "kansalainen" määritelmä Kotuksessa' })
      .closest('li');
    const missedPangramItem = screen
      .getByRole('link', { name: 'Avaa sanan "aksiaalinen" määritelmä Kotuksessa' })
      .closest('li');
    const sixOuterOnlyItem = screen
      .getByRole('link', { name: 'Avaa sanan "leikkisieni" määritelmä Kotuksessa' })
      .closest('li');

    expect(foundPangramItem).toHaveAttribute('data-word-found', 'true');
    expect(foundPangramItem).toHaveAttribute('data-word-pangram', 'true');
    expect(missedPangramItem).toHaveAttribute('data-word-found', 'false');
    expect(missedPangramItem).toHaveAttribute('data-word-pangram', 'true');
    expect(sixOuterOnlyItem).toHaveAttribute('data-word-pangram', 'false');

    // Filter to Puuttuvat -> shows only the 3 missed words while header remains '2/5 löydetty'
    fireEvent.click(missingTab);
    expect(missingTab).toHaveAttribute('aria-selected', 'true');
    expect(within(header as HTMLElement).getByText('2/5 löydetty')).toBeInTheDocument();

    const panel = screen.getByRole('tabpanel');
    expect(within(panel).getAllByRole('listitem')).toHaveLength(3);
    expect(
      within(panel).queryByRole('link', { name: 'Avaa sanan "kansalainen" määritelmä Kotuksessa' }),
    ).not.toBeInTheDocument();
    expect(
      within(panel).getByRole('link', { name: 'Avaa sanan "aksiaalinen" määritelmä Kotuksessa' }),
    ).toBeInTheDocument();

    // Keyboard ArrowRight from Puuttuvat moves selection & focus to Pangrammit -> shows only the 2 true 7-letter pangrams
    fireEvent.keyDown(missingTab, { key: 'ArrowRight' });
    expect(pangramsTab).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(pangramsTab);
    expect(within(header as HTMLElement).getByText('2/5 löydetty')).toBeInTheDocument();
    expect(within(panel).getAllByRole('listitem')).toHaveLength(2);
    expect(
      within(panel).getByRole('link', { name: 'Avaa sanan "kansalainen" määritelmä Kotuksessa' }),
    ).toBeInTheDocument();
    expect(
      within(panel).getByRole('link', { name: 'Avaa sanan "aksiaalinen" määritelmä Kotuksessa' }),
    ).toBeInTheDocument();
    expect(
      within(panel).queryByRole('link', { name: 'Avaa sanan "leikkisieni" määritelmä Kotuksessa' }),
    ).not.toBeInTheDocument();

    // Switching puzzleNumber resets active filter back to Kaikki, and proves empty states on Slot 8 (all found, 0 pangrams)
    saveToStorage(puzzleStateKey(8), {
      foundWords: ['ehken', 'esine'],
      score: 40,
      hintsUnlocked: [],
      startedAt: 1000,
      totalPausedMs: 0,
      scoreBeforeHints: null,
    });

    rerender(
      <Wrapper>
        <PuzzleWordsModal show={true} puzzleNumber={8} displayNumber={8} onClose={vi.fn()} />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByText('2/2 löydetty')).toBeInTheDocument();
    });
    expect(screen.getByRole('tab', { name: 'Kaikki' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByRole('listitem')).toHaveLength(2);

    fireEvent.click(screen.getByRole('tab', { name: 'Puuttuvat' }));
    expect(screen.getByText('Kaikki sanat löydetty!')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Pangrammit' }));
    expect(screen.getByText('Ei pangrammeja.')).toBeInTheDocument();
  });
});
