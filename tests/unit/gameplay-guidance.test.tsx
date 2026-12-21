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
import {
  HINT_NUDGE_DISMISSED_KEY,
  HINT_NUDGE_LAST_SHOWN_DATE_KEY,
  loadFromStorage,
  puzzleStateKey,
  saveToStorage,
} from '../../packages/web/src/features/gameplay/storage.js';
import { useGameStore } from '../../packages/web/src/features/gameplay/useGameStore.js';
import {
  HINT_NUDGE_AUTO_DISMISS_MS,
  useUiStore,
} from '../../packages/web/src/features/gameplay/useUiStore.js';
import {
  applyServerPreferences,
  buildLocalPreferences,
  PREFERENCES_UPDATED_AT_KEY,
} from '../../packages/web/src/features/player-sync/sync-reconcile.js';
import { useAuthStore } from '../../packages/web/src/features/player-sync/useAuthStore.js';

const mockPostFailedGuess = vi.fn();
const mockPostPlayerAuthInit = vi.fn();
const mockPostPlayerTransferUse = vi.fn();
const mockPostSyncPreferences = vi.fn();

vi.mock('../../packages/web/src/api/client.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../packages/web/src/api/client.js')>();
  return {
    ...actual,
    postFailedGuess: (payload: unknown) => mockPostFailedGuess(payload),
    postWordFind: vi.fn(),
    postAchievement: vi.fn(),
    postPlayerAuthInit: () => mockPostPlayerAuthInit(),
    postPlayerTransferUse: (payload: unknown, token: unknown) =>
      mockPostPlayerTransferUse(payload, token),
    postSyncPreferences: (token: unknown, prefs: unknown) => mockPostSyncPreferences(token, prefs),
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

describe('Spec 55 & 60 gameplay inflection feedback & hint discovery pop-up bubble', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-21T10:00:00.000Z'));
    window.localStorage.clear();
    mockPostFailedGuess.mockReset();
    mockPostPlayerAuthInit.mockReset();
    mockPostPlayerTransferUse.mockReset();
    mockPostSyncPreferences.mockReset().mockResolvedValue(undefined);
    useAuthStore.setState({
      isLoggedIn: false,
      playerId: null,
      playerKey: null,
      isLinked: false,
      sessionCount: 1,
      isLoading: false,
      error: null,
    });
    useGameStore.getState().reset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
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

  it('shows the hint nudge on 3rd consecutive failure, auto-dismisses after 8s, and caps at once per Helsinki day across reloads and puzzle switches', async () => {
    const puzzle = await buildSamplePuzzle(7);
    await useGameStore.getState().loadPuzzle(puzzle);

    // Eligible requires >= 1 found word, hintsHidden, 0 hints unlocked, score < 40% (max 25 -> < 10)
    await typeAndSubmit('kana');
    expect(useGameStore.getState().score).toBe(1);

    await typeAndSubmit('kaaa');
    await typeAndSubmit('kaee');
    expect(useUiStore.getState().hintNudgeVisible).toBe(false);
    expect(useUiStore.getState().hintNudgeLastShownDate).toBeNull();

    await typeAndSubmit('kaii');
    expect(useUiStore.getState().hintNudgeVisible).toBe(true);
    expect(useUiStore.getState().hintNudgeLastShownDate).toBe('2026-12-21');
    expect(loadFromStorage<string>(HINT_NUDGE_LAST_SHOWN_DATE_KEY)).toBe('2026-12-21');
    expect(useUiStore.getState().message).toBe('Ei sanakirjassa');
    expect(useGameStore.getState().hintsUnlocked.size).toBe(0);
    expect(useUiStore.getState().hintsHidden).toBe(true);

    // MessageBar clears at 2s; bubble stays visible until 8000ms
    vi.advanceTimersByTime(2000);
    expect(useUiStore.getState().message).toBe('');
    expect(useUiStore.getState().hintNudgeVisible).toBe(true);

    vi.advanceTimersByTime(HINT_NUDGE_AUTO_DISMISS_MS - 2001);
    expect(useUiStore.getState().hintNudgeVisible).toBe(true);
    vi.advanceTimersByTime(1);
    expect(useUiStore.getState().hintNudgeVisible).toBe(false);

    // Switching puzzle on the same Helsinki day does NOT re-trigger
    await useGameStore.getState().loadPuzzle(await buildSamplePuzzle(8));
    await typeAndSubmit('kana');
    await typeAndSubmit('kaaa');
    await typeAndSubmit('kaee');
    await typeAndSubmit('kaii');
    expect(useUiStore.getState().hintNudgeVisible).toBe(false);

    // Simulated PWA close/reopen on the same Helsinki day preserves localStorage cooldown
    useGameStore.getState().reset();
    await useGameStore.getState().loadPuzzle(await buildSamplePuzzle(9));
    await typeAndSubmit('kana');
    await typeAndSubmit('kaaa');
    await typeAndSubmit('kaee');
    await typeAndSubmit('kaii');
    expect(useUiStore.getState().hintNudgeVisible).toBe(false);

    // Next Helsinki day (2026-12-22 00:05 EET = 2026-12-21T22:05:00Z) becomes eligible again
    vi.setSystemTime(new Date('2026-12-21T22:05:00.000Z'));
    useGameStore.getState().reset();
    await useGameStore.getState().loadPuzzle(await buildSamplePuzzle(10));
    await typeAndSubmit('kana');
    await typeAndSubmit('kaaa');
    await typeAndSubmit('kaee');
    await typeAndSubmit('kaii');
    expect(useUiStore.getState().hintNudgeVisible).toBe(true);
    expect(useUiStore.getState().hintNudgeLastShownDate).toBe('2026-12-22');

    // Accepting a valid word hides the bubble immediately, resets the streak, and cancels the 8s timer
    vi.advanceTimersByTime(5000);
    await typeAndSubmit('kala');
    expect(useUiStore.getState().consecutiveFailedGuesses).toBe(0);
    expect(useUiStore.getState().hintNudgeVisible).toBe(false);

    // Re-showing proves the previous 5s-elapsed timer was cancelled (still visible at +4s)
    useUiStore.getState().showHintNudge();
    vi.advanceTimersByTime(4000);
    expect(useUiStore.getState().hintNudgeVisible).toBe(true);
    vi.advanceTimersByTime(4000);
    expect(useUiStore.getState().hintNudgeVisible).toBe(false);
  });

  it('never fires when foundWords is empty, hints deck is open, hints unlocked, or score >= 40%', async () => {
    // 0 found words
    await useGameStore.getState().loadPuzzle(await buildSamplePuzzle(6));
    await typeAndSubmit('kaaa');
    await typeAndSubmit('kaee');
    await typeAndSubmit('kaii');
    expect(useUiStore.getState().hintNudgeVisible).toBe(false);
    expect(useUiStore.getState().hintNudgeLastShownDate).toBeNull();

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

  it('renders HintPanels pop-up bubble with opt-out checkbox, opens hints without unlocking on CTA, and permanently suppresses on opt-out', async () => {
    const onUnlock = vi.fn();
    const syncSpy = vi.fn().mockResolvedValue(undefined);
    const originalSyncPrefs = useAuthStore.getState().syncPreferences;
    useAuthStore.setState({ syncPreferences: syncSpy });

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

    try {
      useUiStore.setState({ hintsHidden: true });
      act(() => {
        useUiStore.getState().showHintNudge();
      });
      render(<HintPanels hintsUnlocked={new Set()} onUnlock={onUnlock} hintData={hintData} />);

      expect(screen.getByTestId('hint-nudge-bubble')).toBeInTheDocument();
      expect(screen.getByText('Jumissa?')).toBeInTheDocument();
      expect(screen.getByLabelText('Selvä, älä näytä uudelleen.')).toBeInTheDocument();

      // Dismiss button hides bubble and cancels pending auto-dismiss timer without opting out
      vi.advanceTimersByTime(5000);
      fireEvent.click(screen.getByRole('button', { name: 'Sulje vinkki' }));
      expect(useUiStore.getState().hintNudgeVisible).toBe(false);
      expect(useUiStore.getState().hintNudgeDismissed).toBe(false);
      expect(useUiStore.getState().hintsHidden).toBe(true);
      expect(onUnlock).not.toHaveBeenCalled();

      // Re-show -> old 5s timer was cancelled, so advancing 4s keeps the fresh bubble visible
      act(() => {
        useUiStore.getState().showHintNudge();
      });
      act(() => {
        vi.advanceTimersByTime(4000);
      });
      expect(useUiStore.getState().hintNudgeVisible).toBe(true);

      // Click CTA -> opens hints deck, cancels auto-dismiss timer, without forfeiting milestones or opting out
      fireEvent.click(screen.getByRole('button', { name: 'Avaa avut' }));
      expect(useUiStore.getState().hintsHidden).toBe(false);
      expect(useUiStore.getState().hintNudgeVisible).toBe(false);
      expect(useUiStore.getState().hintNudgeDismissed).toBe(false);
      expect(onUnlock).not.toHaveBeenCalled();

      // Re-collapse and show again -> advancing 5s proves CTA cancelled the prior 4s-remaining timer
      act(() => {
        useUiStore.getState().setHintsHidden(true);
        useUiStore.getState().showHintNudge();
      });
      act(() => {
        vi.advanceTimersByTime(5000);
      });
      expect(useUiStore.getState().hintNudgeVisible).toBe(true);

      // Check "Selvä, älä näytä uudelleen." -> permanent opt-out + sync + immediate close
      fireEvent.click(screen.getByTestId('hint-nudge-opt-out'));

      expect(useUiStore.getState().hintNudgeVisible).toBe(false);
      expect(useUiStore.getState().hintNudgeDismissed).toBe(true);
      expect(loadFromStorage<boolean>(HINT_NUDGE_DISMISSED_KEY)).toBe(true);
      expect(loadFromStorage<string>(PREFERENCES_UPDATED_AT_KEY)).toBeTruthy();
      expect(buildLocalPreferences().hintNudgeDismissed).toBe(true);
      expect(syncSpy).toHaveBeenCalledTimes(1);
      expect(onUnlock).not.toHaveBeenCalled();

      // Next day after simulated PWA reopen: permanently suppressed
      vi.setSystemTime(new Date('2026-12-22T10:00:00.000Z'));
      useGameStore.getState().reset();
      await useGameStore.getState().loadPuzzle(await buildSamplePuzzle(11));
      await typeAndSubmit('kana');
      await typeAndSubmit('kaaa');
      await typeAndSubmit('kaee');
      await typeAndSubmit('kaii');
      expect(useUiStore.getState().hintNudgeVisible).toBe(false);
    } finally {
      useAuthStore.setState({ syncPreferences: originalSyncPrefs });
    }
  });

  it('reconciles hintNudgeDismissed monotonically with server preferences and clears only on full device reset', async () => {
    // 1) Server opt-out applies even when local theme timestamp is newer (and hides visible nudge)
    saveToStorage(PREFERENCES_UPDATED_AT_KEY, '2026-12-21T12:00:00.000Z');
    useUiStore.getState().showHintNudge();
    let pushed = 0;
    applyServerPreferences(
      {
        themeId: 'hehku',
        themePreference: 'dark',
        hintNudgeDismissed: true,
        updated_at: '2026-12-21T10:00:00.000Z',
      },
      () => {
        pushed += 1;
      },
    );
    expect(useUiStore.getState().hintNudgeDismissed).toBe(true);
    expect(useUiStore.getState().hintNudgeVisible).toBe(false);
    expect(loadFromStorage<boolean>(HINT_NUDGE_DISMISSED_KEY)).toBe(true);
    expect(pushed).toBe(1); // local theme timestamp was newer

    // 2) Local opt-out triggers push even when server theme timestamp is newer without opt-out
    pushed = 0;
    applyServerPreferences(
      {
        themeId: 'metsa',
        themePreference: 'light',
        updated_at: '2099-01-01T00:00:00.000Z',
      },
      () => {
        pushed += 1;
      },
    );
    expect(useUiStore.getState().hintNudgeDismissed).toBe(true);
    expect(pushed).toBe(1);

    // 3) Unlink without clearing local progress preserves opt-out and cooldown date
    saveToStorage(HINT_NUDGE_LAST_SHOWN_DATE_KEY, '2026-12-21');
    await useAuthStore.getState().logout({ clearLocalProgress: false });
    expect(loadFromStorage<boolean>(HINT_NUDGE_DISMISSED_KEY)).toBe(true);
    expect(loadFromStorage<string>(HINT_NUDGE_LAST_SHOWN_DATE_KEY)).toBe('2026-12-21');

    // 4) Full device reset clears both persisted keys and in-memory state
    await useAuthStore.getState().logout({ clearLocalProgress: true });
    expect(loadFromStorage<boolean>(HINT_NUDGE_DISMISSED_KEY)).toBeNull();
    expect(loadFromStorage<string>(HINT_NUDGE_LAST_SHOWN_DATE_KEY)).toBeNull();
    expect(useUiStore.getState().hintNudgeDismissed).toBe(false);
    expect(useUiStore.getState().hintNudgeLastShownDate).toBeNull();
  });

  it('pushes pending offline opt-out on first identity init, handles push failure safely, and avoids duplicate POST on lazy syncPreferences', async () => {
    const seedOfflineOptOut = (slot: number, id: number, keyChar: string) => {
      window.localStorage.clear();
      useAuthStore.setState({ isLoggedIn: false, playerId: null, playerKey: null });
      saveToStorage(puzzleStateKey(slot), {
        foundWords: ['kana'],
        score: 1,
        hintsUnlocked: [],
        startedAt: 1000,
        totalPausedMs: 0,
        scoreBeforeHints: null,
      });
      saveToStorage(HINT_NUDGE_DISMISSED_KEY, true);
      saveToStorage(PREFERENCES_UPDATED_AT_KEY, '2026-12-21T08:00:00.000Z');
      useUiStore.getState().resetUi();
      mockPostPlayerAuthInit.mockResolvedValueOnce({
        player_key: keyChar.repeat(64),
        token: `tok-init-${id}`,
        player_id: id,
      });
      mockPostPlayerTransferUse.mockResolvedValueOnce({
        token: `tok-up-${id}`,
        player_id: id,
        session_count: 1,
        stats: { version: 1, records: [] },
        puzzle_states: [],
      });
    };

    // Case A: Offline opt-out before auth token -> initialize() mints identity and pushes opt-out once
    seedOfflineOptOut(1, 51, 'a');
    await useAuthStore.getState().initialize();
    expect(useAuthStore.getState()).toMatchObject({ isLoggedIn: true, playerId: 51 });
    expect(mockPostSyncPreferences).toHaveBeenCalledTimes(1);
    expect(mockPostSyncPreferences).toHaveBeenCalledWith(
      'tok-up-51',
      expect.objectContaining({ hintNudgeDismissed: true }),
    );

    // Case B: Preference push rejection during new-identity mint still leaves player logged in
    seedOfflineOptOut(2, 52, 'b');
    mockPostSyncPreferences.mockReset().mockRejectedValueOnce(new Error('offline'));
    await useAuthStore.getState().initialize();
    expect(useAuthStore.getState()).toMatchObject({ isLoggedIn: true, playerId: 52 });
    expect(mockPostSyncPreferences).toHaveBeenCalledTimes(1);

    // Case C: Unauthenticated lazy syncPreferences() after opting out sends exactly ONE POST
    window.localStorage.clear();
    useAuthStore.setState({ isLoggedIn: false, playerId: null, playerKey: null });
    useUiStore.getState().resetUi();
    mockPostSyncPreferences.mockReset().mockResolvedValue(undefined);
    mockPostPlayerAuthInit.mockResolvedValueOnce({
      player_key: 'c'.repeat(64),
      token: 'tok-lazy',
      player_id: 53,
    });
    useUiStore.getState().setHintNudgeDismissedLocal(true);
    saveToStorage(PREFERENCES_UPDATED_AT_KEY, '2026-12-21T09:00:00.000Z');
    await useAuthStore.getState().syncPreferences();

    expect(useAuthStore.getState()).toMatchObject({ isLoggedIn: true, playerId: 53 });
    expect(mockPostSyncPreferences).toHaveBeenCalledTimes(1);
    expect(mockPostSyncPreferences).toHaveBeenCalledWith(
      'tok-lazy',
      expect.objectContaining({ hintNudgeDismissed: true }),
    );
  });
});
