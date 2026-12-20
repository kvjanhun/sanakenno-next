import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deriveHintData,
  isLikelyInflectedGuess,
  wordCountDifficultyLabel,
  type PuzzleResponse,
} from '../../packages/shared/src/index.js';
import { hashWord } from '../../packages/web/src/features/gameplay/hash.js';
import { HintPanels } from '../../packages/web/src/features/gameplay/HintPanels.js';
import { useGameStore } from '../../packages/web/src/features/gameplay/useGameStore.js';
import { useUiStore } from '../../packages/web/src/features/gameplay/useUiStore.js';

const mockPostFailedGuess = vi.fn();

vi.mock('../../packages/web/src/api/client.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../packages/web/src/api/client.js')>();
  return {
    ...actual,
    postFailedGuess: (payload: unknown) => mockPostFailedGuess(payload),
    postWordFind: vi.fn(),
    postAchievement: vi.fn(),
  };
});

async function buildSamplePuzzle(slot = 7): Promise<PuzzleResponse> {
  const words = ['kana', 'kala', 'lakana', 'kansallinen'];
  const wordHashes = await Promise.all(words.map((w) => hashWord(w)));

  return {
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
    max_score: 25,
    puzzle_number: slot,
    display_number: 3,
    total_puzzles: 10,
  };
}

async function typeAndSubmit(word: string): Promise<void> {
  useGameStore.setState({ currentWord: word });
  await useGameStore.getState().submitWord();
}

describe('Spec 55 inflection heuristic & difficulty band labels', () => {
  it('detects curated non-lemma words, direct found-word extensions, and oblique endings', () => {
    const found = new Set(['talo', 'kana']);

    // Curated non-lemmas from production telemetry
    expect(isLikelyInflectedGuess('emme', found)).toBe(true);
    expect(isLikelyInflectedGuess('lyöty', found)).toBe(true);
    expect(isLikelyInflectedGuess('tätä', found)).toBe(true);
    expect(isLikelyInflectedGuess('saanut', new Set())).toBe(true);

    // Direct extensions of already-found words
    expect(isLikelyInflectedGuess('talot', found)).toBe(true);
    expect(isLikelyInflectedGuess('talossa', found)).toBe(true);
    expect(isLikelyInflectedGuess('kanan', found)).toBe(true);
    expect(isLikelyInflectedGuess('talonkin', found)).toBe(false);
    expect(isLikelyInflectedGuess('talokin', found)).toBe(true);
    expect(isLikelyInflectedGuess('kanalla', found)).toBe(true);

    // Unambiguous oblique endings on length >= 6 without needing base in foundWords
    expect(isLikelyInflectedGuess('metsässä', new Set())).toBe(true);
    expect(isLikelyInflectedGuess('pöydälle', new Set())).toBe(true);
    expect(isLikelyInflectedGuess('koulusta', new Set())).toBe(true);

    // Normal uninflected guesses / short typos stay false
    expect(isLikelyInflectedGuess('dodo', found)).toBe(false);
    expect(isLikelyInflectedGuess('tökkö', found)).toBe(false);
    expect(isLikelyInflectedGuess('kala', found)).toBe(false);
    expect(isLikelyInflectedGuess('kassa', new Set())).toBe(false);
    expect(isLikelyInflectedGuess('', found)).toBe(false);
  });

  it('maps word count boundaries to Finnish difficulty labels', () => {
    expect(wordCountDifficultyLabel(18)).toBe('Lyhyt');
    expect(wordCountDifficultyLabel(27)).toBe('Lyhyt');
    expect(wordCountDifficultyLabel(28)).toBe('Tavallinen');
    expect(wordCountDifficultyLabel(39)).toBe('Tavallinen');
    expect(wordCountDifficultyLabel(40)).toBe('Runsas');
    expect(wordCountDifficultyLabel(55)).toBe('Runsas');
    expect(wordCountDifficultyLabel(56)).toBe('Pitkä');
    expect(wordCountDifficultyLabel(80)).toBe('Pitkä');
  });
});

describe('Spec 55 gameplay inflection feedback & hint discovery pop-up bubble', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    window.localStorage.clear();
    mockPostFailedGuess.mockReset();
    useGameStore.getState().reset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows inflection rejection copy while still logging failed guesses to telemetry', async () => {
    const puzzle = await buildSamplePuzzle(7);
    await useGameStore.getState().loadPuzzle(puzzle);

    // Find 'kana' first so 'kanan' is a direct extension of an already-found word
    await typeAndSubmit('kana');
    expect(useGameStore.getState().foundWords.has('kana')).toBe(true);

    await typeAndSubmit('kanan');
    expect(useUiStore.getState().message).toBe('Ei sanakirjassa — vain perusmuodot kelpaavat');
    expect(useUiStore.getState().messageType).toBe('error');
    expect(mockPostFailedGuess).toHaveBeenCalledTimes(1);
    expect(mockPostFailedGuess).toHaveBeenCalledWith(expect.objectContaining({ word: 'kanan' }));

    // Plain unknown guess still shows short message
    await typeAndSubmit('kaaa');
    expect(useUiStore.getState().message).toBe('Ei sanakirjassa');
    expect(mockPostFailedGuess).toHaveBeenCalledTimes(2);
  });

  it('shows the one-time hint nudge bubble immediately on 3rd consecutive failure without touching MessageBar', async () => {
    const puzzle = await buildSamplePuzzle(7);
    await useGameStore.getState().loadPuzzle(puzzle);

    // Eligible requires >= 1 found word, hintsHidden, 0 hints unlocked, score < 40% (max 25 -> < 10)
    await typeAndSubmit('kana');
    expect(useGameStore.getState().score).toBe(1);

    await typeAndSubmit('kaaa');
    await typeAndSubmit('kaee');
    expect(useUiStore.getState().hintNudgeShown).toBe(false);
    expect(useUiStore.getState().hintNudgeVisible).toBe(false);

    await typeAndSubmit('kaii');
    expect(useUiStore.getState().hintNudgeShown).toBe(true);
    expect(useUiStore.getState().hintNudgeVisible).toBe(true);
    expect(useUiStore.getState().message).toBe('Ei sanakirjassa');
    expect(useGameStore.getState().hintsUnlocked.size).toBe(0);
    expect(useUiStore.getState().hintsHidden).toBe(true);

    // MessageBar timer clears rejection message without touching the bubble
    vi.advanceTimersByTime(2000);
    expect(useUiStore.getState().message).toBe('');
    expect(useUiStore.getState().hintNudgeVisible).toBe(true);

    // Accepting a valid word hides the bubble and resets streak, but keeps hintNudgeShown true for this puzzle
    await typeAndSubmit('kala');
    expect(useUiStore.getState().consecutiveFailedGuesses).toBe(0);
    expect(useUiStore.getState().hintNudgeVisible).toBe(false);
    expect(useUiStore.getState().hintNudgeShown).toBe(true);

    // Does not re-trigger in the same puzzle
    await typeAndSubmit('kaaa');
    await typeAndSubmit('kaee');
    await typeAndSubmit('kaii');
    expect(useUiStore.getState().hintNudgeVisible).toBe(false);

    // Switching puzzle resets both flags
    await useGameStore.getState().loadPuzzle(await buildSamplePuzzle(8));
    expect(useUiStore.getState().consecutiveFailedGuesses).toBe(0);
    expect(useUiStore.getState().hintNudgeShown).toBe(false);
    expect(useUiStore.getState().hintNudgeVisible).toBe(false);
  });

  it('never fires when foundWords is empty, hints deck is open, hints unlocked, or score >= 40%', async () => {
    // 0 found words
    await useGameStore.getState().loadPuzzle(await buildSamplePuzzle(6));
    await typeAndSubmit('kaaa');
    await typeAndSubmit('kaee');
    await typeAndSubmit('kaii');
    expect(useUiStore.getState().hintNudgeVisible).toBe(false);
    expect(useUiStore.getState().hintNudgeShown).toBe(false);

    // Hints deck already open
    await useGameStore.getState().loadPuzzle(await buildSamplePuzzle(8));
    await typeAndSubmit('kana');
    useUiStore.getState().setHintsHidden(false);
    await typeAndSubmit('kaaa');
    await typeAndSubmit('kaee');
    await typeAndSubmit('kaii');
    expect(useUiStore.getState().hintNudgeVisible).toBe(false);

    // Hints already unlocked
    await useGameStore.getState().loadPuzzle(await buildSamplePuzzle(9));
    await typeAndSubmit('kana');
    useGameStore.getState().unlockHint('pangrams');
    await typeAndSubmit('kaaa');
    await typeAndSubmit('kaee');
    await typeAndSubmit('kaii');
    expect(useUiStore.getState().hintNudgeVisible).toBe(false);

    // Score >= 40% with no hints unlocked
    await useGameStore.getState().loadPuzzle(await buildSamplePuzzle(10));
    await typeAndSubmit('kansallinen'); // 18 / 25 >= 40%
    expect(useGameStore.getState().score).toBe(18);
    expect(useGameStore.getState().hintsUnlocked.size).toBe(0);
    await typeAndSubmit('kaaa');
    await typeAndSubmit('kaee');
    await typeAndSubmit('kaii');
    expect(useUiStore.getState().hintNudgeVisible).toBe(false);
  });

  it('renders HintPanels pop-up bubble, opens hints without unlocking on CTA, and dismisses cleanly', () => {
    const onUnlock = vi.fn();
    const hintData = deriveHintData(
      {
        word_count: 4,
        pangram_count: 1,
        by_letter: { k: 3, l: 1 },
        by_length: { '4': 2, '6': 1, '11': 1 },
        by_pair: { ka: 3, la: 1 },
      },
      new Set(['kana']),
      new Set(['a', 'e', 'i', 'k', 'l', 'n', 's']),
    );

    useUiStore.setState({ hintsHidden: true, hintNudgeVisible: true, hintNudgeShown: true });
    render(<HintPanels hintsUnlocked={new Set()} onUnlock={onUnlock} hintData={hintData} />);

    expect(screen.getByTestId('hint-nudge-bubble')).toBeInTheDocument();
    expect(screen.getByText('Jumissa?')).toBeInTheDocument();

    // Dismiss button hides bubble without opening hints or unlocking anything
    fireEvent.click(screen.getByRole('button', { name: 'Sulje vinkki' }));
    expect(useUiStore.getState().hintNudgeVisible).toBe(false);
    expect(useUiStore.getState().hintsHidden).toBe(true);
    expect(onUnlock).not.toHaveBeenCalled();

    // Re-show and click CTA -> opens hints deck without forfeiting unassisted milestones
    act(() => {
      useUiStore.getState().showHintNudge();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Avaa avut' }));
    expect(useUiStore.getState().hintsHidden).toBe(false);
    expect(useUiStore.getState().hintNudgeVisible).toBe(false);
    expect(onUnlock).not.toHaveBeenCalled();
  });
});
