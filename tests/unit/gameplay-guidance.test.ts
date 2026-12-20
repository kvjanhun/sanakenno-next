import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isLikelyInflectedGuess,
  wordCountDifficultyLabel,
  type PuzzleResponse,
} from '../../packages/shared/src/index.js';
import { hashWord } from '../../packages/web/src/features/gameplay/hash.js';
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

describe('Spec 55 gameplay inflection feedback & hint discovery nudge', () => {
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

  it('surfaces the one-time hint nudge after 3 consecutive failures when eligible and resets on valid word or puzzle switch', async () => {
    const puzzle = await buildSamplePuzzle(7);
    await useGameStore.getState().loadPuzzle(puzzle);

    // Eligible requires >= 1 found word, 0 hints unlocked, score < 40% (max 25 -> < 10)
    await typeAndSubmit('kana');
    expect(useGameStore.getState().score).toBe(1);

    await typeAndSubmit('kaaa');
    await typeAndSubmit('kaee');
    expect(useUiStore.getState().hintNudgeShown).toBe(false);

    await typeAndSubmit('kaii');
    expect(useUiStore.getState().hintNudgeShown).toBe(true);
    expect(useUiStore.getState().message).toBe('Ei sanakirjassa');

    // After the rejection toast expires, the gentle nudge appears without opening hints
    vi.advanceTimersByTime(2000);
    expect(useUiStore.getState().message).toBe('Jumissa? Kokeile Avut-valikkoa!');
    expect(useGameStore.getState().hintsUnlocked.size).toBe(0);
    expect(useUiStore.getState().hintsHidden).toBe(true);

    // Subsequent failures do not re-trigger the nudge in the same puzzle
    await typeAndSubmit('kall');
    vi.advanceTimersByTime(2000);
    expect(useUiStore.getState().message).toBe('');

    // Accepting a valid word resets the counter and flag
    await typeAndSubmit('kala');
    expect(useUiStore.getState().consecutiveFailedGuesses).toBe(0);
    expect(useUiStore.getState().hintNudgeShown).toBe(false);

    // Switching puzzle also resets nudge state
    await typeAndSubmit('kaaa');
    await useGameStore.getState().loadPuzzle(await buildSamplePuzzle(8));
    expect(useUiStore.getState().consecutiveFailedGuesses).toBe(0);
    expect(useUiStore.getState().hintNudgeShown).toBe(false);
  });

  it('never fires the hint nudge when hints are already unlocked or score >= 40%', async () => {
    const puzzle = await buildSamplePuzzle(9);
    await useGameStore.getState().loadPuzzle(puzzle);

    await typeAndSubmit('kana');
    useGameStore.getState().unlockHint('pangrams');

    await typeAndSubmit('kaaa');
    await typeAndSubmit('kaee');
    await typeAndSubmit('kaii');
    expect(useUiStore.getState().hintNudgeShown).toBe(false);
    vi.advanceTimersByTime(2000);
    expect(useUiStore.getState().message).toBe('');

    // Now test score >= 40% with no hints unlocked
    await useGameStore.getState().loadPuzzle(await buildSamplePuzzle(10));
    await typeAndSubmit('kansallinen'); // 18 / 25 >= 40%
    expect(useGameStore.getState().score).toBe(18);
    expect(useGameStore.getState().hintsUnlocked.size).toBe(0);

    await typeAndSubmit('kaaa');
    await typeAndSubmit('kaee');
    await typeAndSubmit('kaii');
    expect(useUiStore.getState().hintNudgeShown).toBe(false);
  });
});
