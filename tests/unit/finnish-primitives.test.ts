import { describe, expect, it } from 'vitest';
import {
  computeLifetimeNoHintStats,
  evaluateAchievements,
  FINNISH_ALPHABET_ORDER,
  FINNISH_LETTERS,
  isFinnishAlphabetOnly,
  MAX_WORD_LENGTH,
  MIN_WORD_LENGTH,
  normalizeLettersKey,
  normalizeWord,
  parseLettersList,
  rankForScore,
  type StatsRecord,
} from '@sanakenno/shared';

describe('@sanakenno/shared — Finnish Primitives & Exact Thresholds (Spec 67)', () => {
  it('defines canonical Finnish alphabet constants and word length bounds', () => {
    expect(FINNISH_ALPHABET_ORDER).toBe('abcdefghijklmnopqrstuvwxyzåäö');
    expect(FINNISH_LETTERS.size).toBe(29);
    expect(MIN_WORD_LENGTH).toBe(4);
    expect(MAX_WORD_LENGTH).toBe(32);
  });

  it('normalizes words across whitespace, uppercase, ASCII hyphens, and non-breaking hyphens', () => {
    expect(normalizeWord('  Aamu-Uninen  ')).toBe('aamuuninen');
    expect(normalizeWord('E\u2011Kirja')).toBe('ekirja');
    expect(normalizeWord('ELÄINLÄÄKETIETEELLINEN')).toBe('eläinlääketieteellinen');
  });

  it('validates Finnish alphabet membership strictly', () => {
    expect(isFinnishAlphabetOnly('äiti')).toBe(true);
    expect(isFinnishAlphabetOnly('åländer')).toBe(true);
    expect(isFinnishAlphabetOnly('öljyinen')).toBe(true);
    expect(isFinnishAlphabetOnly('')).toBe(false);
    expect(isFinnishAlphabetOnly('aamu-uninen')).toBe(false);
    expect(isFinnishAlphabetOnly('sana1')).toBe(false);
    expect(isFinnishAlphabetOnly('café')).toBe(false);
  });

  it('normalizes letter keys and parses letter lists consistently across string and array forms', () => {
    expect(normalizeLettersKey('S, a, n, k, e, i, l')).toBe('aeiklns');
    expect(normalizeLettersKey(['S', 'A', 'n', 'k', 'e', 'i', 'l', 'a'])).toBe('aeiklns');
    expect(normalizeLettersKey('ä,ö,å,a')).toBe('aäåö');
    expect(parseLettersList('A, e, I, k, l, n, s')).toEqual(['a', 'e', 'i', 'k', 'l', 'n', 's']);
    expect(parseLettersList('aeiklns')).toEqual(['a', 'e', 'i', 'k', 'l', 'n', 's']);
    expect(parseLettersList([' A ', '', 'Ä'])).toEqual(['a', 'ä']);
  });

  it('agrees identically on exact 70% integer threshold across scoring, stats, and achievements', () => {
    // 70% of 10 = 7 exact; 6/10 = 60% fails; 70% of 29 = 20.3 -> 21 passes, 20 fails
    const cases: Array<{ noHint: number; maxScore: number; expectedReached: boolean }> = [
      { noHint: 6, maxScore: 10, expectedReached: false },
      { noHint: 7, maxScore: 10, expectedReached: true },
      { noHint: 20, maxScore: 29, expectedReached: false },
      { noHint: 21, maxScore: 29, expectedReached: true },
      { noHint: 69, maxScore: 100, expectedReached: false },
      { noHint: 70, maxScore: 100, expectedReached: true },
    ];

    for (const { noHint, maxScore, expectedReached } of cases) {
      expect(rankForScore(noHint, maxScore) === 'Ällistyttävä').toBe(expectedReached);

      const rec: StatsRecord = {
        puzzle_number: 1,
        date: '2026-12-23',
        best_rank: 'Sanataituri',
        best_score: noHint,
        max_score: maxScore,
        words_found: 5,
        hints_used: 1,
        elapsed_ms: 1000,
        best_no_hint_score: noHint,
      };

      expect(computeLifetimeNoHintStats([rec]).topTierCount).toBe(expectedReached ? 1 : 0);
      const unassisted = evaluateAchievements(
        { records: [rec], version: 1 },
        { current: 0, best: 0 },
      ).find((a) => a.id === 'unassisted_master');
      expect(unassisted?.currentValue).toBe(expectedReached ? 1 : 0);
    }
  });
});
