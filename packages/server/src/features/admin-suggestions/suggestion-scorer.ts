import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  AdminCombinationVariation,
  AdminSuggestionOverlap,
  AdminSuggestionResponse,
  PangramQualityGrade,
  SuggestionQualityGrade,
} from '@sanakenno/shared';

const __dirname = dirname(fileURLToPath(import.meta.url));
const QUALITY_PATH = join(__dirname, '..', '..', '..', 'assets', 'pangram-quality.json');

export interface WordCountBand {
  id: 'short' | 'regular' | 'open' | 'long';
  label: string;
  min: number;
  max: number;
  target: number;
}

export interface SuggestionTarget {
  wordBand: WordCountBand['id'];
  pangrams: number;
}

export const WORD_COUNT_BANDS: WordCountBand[] = [
  { id: 'short', label: 'lyhyt', min: 18, max: 27, target: 23 },
  { id: 'regular', label: 'tavallinen', min: 28, max: 39, target: 34 },
  { id: 'open', label: 'runsas', min: 40, max: 55, target: 46 },
  { id: 'long', label: 'pitkä', min: 56, max: 80, target: 64 },
];

const WORD_COUNT_BAND_BY_ID = new Map(WORD_COUNT_BANDS.map((band) => [band.id, band]));

const SUGGESTION_TARGET_SEQUENCE: SuggestionTarget[] = [
  { wordBand: 'regular', pangrams: 1 },
  { wordBand: 'open', pangrams: 2 },
  { wordBand: 'short', pangrams: 1 },
  { wordBand: 'regular', pangrams: 3 },
  { wordBand: 'open', pangrams: 1 },
  { wordBand: 'regular', pangrams: 2 },
  { wordBand: 'long', pangrams: 4 },
  { wordBand: 'regular', pangrams: 1 },
  { wordBand: 'open', pangrams: 2 },
  { wordBand: 'short', pangrams: 3 },
  { wordBand: 'regular', pangrams: 1 },
  { wordBand: 'open', pangrams: 4 },
  { wordBand: 'regular', pangrams: 2 },
  { wordBand: 'long', pangrams: 5 },
];

let qualityOverride: Record<string, PangramQualityGrade> | null = null;
let cachedCuratedQuality: Record<string, PangramQualityGrade> | null = null;

export function setSuggestionQualityForTesting(
  quality: Record<string, PangramQualityGrade> | null,
): void {
  qualityOverride = quality;
  cachedCuratedQuality = null;
}

export function loadCuratedPangramQuality(): Record<string, PangramQualityGrade> {
  if (qualityOverride) return qualityOverride;
  if (cachedCuratedQuality) return cachedCuratedQuality;
  if (!existsSync(QUALITY_PATH)) return {};
  try {
    const raw = JSON.parse(readFileSync(QUALITY_PATH, 'utf-8')) as {
      grades?: Record<string, PangramQualityGrade>;
    };
    cachedCuratedQuality = raw.grades ?? {};
    return cachedCuratedQuality;
  } catch {
    return {};
  }
}

export function normalizeLettersKey(letters: string | string[]): string {
  const chars = Array.isArray(letters)
    ? letters.flatMap((l) => Array.from(l.toLowerCase().trim()))
    : Array.from(letters.toLowerCase().replace(/[^a-zåäö]/g, ''));
  return Array.from(new Set(chars)).sort().join('');
}

export function suggestionKey(letters: string | string[], center: string): string {
  return `${normalizeLettersKey(letters)}:${center.trim().toLowerCase()}`;
}

export function qualityLabel(grade: SuggestionQualityGrade): string {
  switch (grade) {
    case 'good':
      return 'Hyvä pangrammilaatu';
    case 'ok':
      return 'Ok pangrammilaatu';
    case 'risky':
      return 'Riskialtis pangrammilaatu';
    default:
      return 'Ei arvioitu';
  }
}

export function wordCountBandFor(wordCount: number): WordCountBand {
  return (
    WORD_COUNT_BANDS.find((band) => wordCount >= band.min && wordCount <= band.max) ??
    (wordCount < WORD_COUNT_BANDS[0]!.min
      ? WORD_COUNT_BANDS[0]!
      : WORD_COUNT_BANDS[WORD_COUNT_BANDS.length - 1]!)
  );
}

export function preferredSuggestionTarget(total: number, declinedCount: number): SuggestionTarget {
  return SUGGESTION_TARGET_SEQUENCE[(total + declinedCount) % SUGGESTION_TARGET_SEQUENCE.length]!;
}

export function preferredWordCountBand(target: SuggestionTarget): WordCountBand {
  return WORD_COUNT_BAND_BY_ID.get(target.wordBand) ?? WORD_COUNT_BANDS[1]!;
}

export function wordCountPenalty(wordCount: number, preferred: WordCountBand): number {
  if (wordCount >= preferred.min && wordCount <= preferred.max) {
    return Math.abs(wordCount - preferred.target) * 2;
  }
  const distance =
    wordCount < preferred.min ? preferred.min - wordCount : wordCount - preferred.max;
  return 70 + distance * 6;
}

export function pangramPenalty(count: number, preferred: number): number {
  if (count === preferred) return 0;
  const distance = Math.abs(count - preferred);
  const onePangramPenalty = preferred > 1 && count === 1 ? 18 : 0;
  return 38 + distance * 12 + onePangramPenalty;
}

export function qualityScore(grade: SuggestionQualityGrade): number {
  switch (grade) {
    case 'good':
      return 35;
    case 'ok':
      return 15;
    case 'risky':
      return -80;
    default:
      return -10;
  }
}

export interface RecentPenaltyStats {
  letterCounts: ReadonlyMap<string, number>;
  centerCounts: ReadonlyMap<string, number>;
}

export function buildRecentPenaltyStats(
  recent: Array<{ letters: string; center: string }>,
): RecentPenaltyStats {
  const letterCounts = new Map<string, number>();
  const centerCounts = new Map<string, number>();

  for (const row of recent) {
    centerCounts.set(row.center, (centerCounts.get(row.center) ?? 0) + 1);
    for (const letter of Array.from(normalizeLettersKey(row.letters))) {
      letterCounts.set(letter, (letterCounts.get(letter) ?? 0) + 1);
    }
  }

  return { letterCounts, centerCounts };
}

export function recentPenaltyFromStats(
  letters: string[],
  center: string,
  stats: RecentPenaltyStats,
): number {
  let letterPenalty = 0;
  for (const letter of letters) {
    const count = stats.letterCounts.get(letter) ?? 0;
    if (count > 2) {
      letterPenalty += (count - 2) * 4;
    }
  }
  const centerCount = stats.centerCounts.get(center) ?? 0;
  return letterPenalty + centerCount * 8;
}

export function recentPenalty(
  letters: string[],
  center: string,
  recent: Array<{ letters: string; center: string }>,
): number {
  return recentPenaltyFromStats(letters, center, buildRecentPenaltyStats(recent));
}

export const SIBLING_CENTER_REJECTION_PENALTY = 45;

/**
 * Penalize alternative center choices of a 7-letter set when another center of
 * that same set has already been rejected.
 */
export function siblingRejectionPenalty(
  lettersKey: string,
  rejectedLetterKeys: ReadonlySet<string>,
): number {
  return rejectedLetterKeys.has(lettersKey) ? SIBLING_CENTER_REJECTION_PENALTY : 0;
}

const FINNISH_LETTER_WEIGHTS: Readonly<Record<string, number>> = {
  a: 11.6,
  i: 10.7,
  t: 9.8,
  n: 8.8,
  e: 8.2,
  s: 7.9,
  l: 5.8,
  k: 5.3,
  o: 5.3,
  u: 5.0,
  ä: 4.0,
  m: 3.5,
  v: 2.5,
  r: 2.4,
  j: 1.9,
  h: 1.8,
  y: 1.8,
  p: 1.7,
  d: 0.9,
  ö: 0.5,
  g: 0.3,
  b: 0.1,
  f: 0.1,
  c: 0.05,
  w: 0.05,
  å: 0.05,
};

const TOTAL_LETTER_WEIGHT = Object.values(FINNISH_LETTER_WEIGHTS).reduce((a, b) => a + b, 0);

function expectedLetterShare(letter: string): number {
  const weight = FINNISH_LETTER_WEIGHTS[letter.toLowerCase()] ?? 0.5;
  return weight / TOTAL_LETTER_WEIGHT;
}

export interface GlobalLetterBalanceStats {
  totalPuzzles: number;
  letterShares: ReadonlyMap<string, number>;
  centerShares: ReadonlyMap<string, number>;
}

export function buildGlobalLetterBalanceStats(
  activePuzzles: Array<{ letters: string; center: string }>,
): GlobalLetterBalanceStats {
  const totalPuzzles = activePuzzles.length;
  const letterCounts = new Map<string, number>();
  const centerCounts = new Map<string, number>();

  for (const row of activePuzzles) {
    const center = row.center.trim().toLowerCase();
    if (center) {
      centerCounts.set(center, (centerCounts.get(center) ?? 0) + 1);
    }
    for (const letter of Array.from(normalizeLettersKey(row.letters))) {
      letterCounts.set(letter, (letterCounts.get(letter) ?? 0) + 1);
    }
  }

  const totalLetters = totalPuzzles * 7;
  const letterShares = new Map<string, number>();
  const centerShares = new Map<string, number>();

  if (totalLetters > 0) {
    for (const [letter, count] of letterCounts) {
      letterShares.set(letter, count / totalLetters);
    }
  }
  if (totalPuzzles > 0) {
    for (const [center, count] of centerCounts) {
      centerShares.set(center, count / totalPuzzles);
    }
  }

  return { totalPuzzles, letterShares, centerShares };
}

/**
 * Bounded additive penalty balancing global rotation letter & center frequency.
 * Positive values penalize over-represented letters (up to +30); negative values
 * gently reward under-represented letters (down to -15, i.e. +15 score boost).
 */
export function globalLetterBalancePenalty(
  letters: string[],
  center: string,
  stats: GlobalLetterBalanceStats,
): number {
  if (stats.totalPuzzles === 0) return 0;

  let raw = 0;
  for (const letter of new Set(letters.map((l) => l.toLowerCase()))) {
    const expected = expectedLetterShare(letter);
    const actual = stats.letterShares.get(letter) ?? 0;
    const ratio = actual / expected;
    if (ratio > 1.4) {
      raw += (ratio - 1.4) * 15;
    } else if (ratio < 0.75) {
      raw += (ratio - 0.75) * 6;
    }
  }

  const centerKey = center.toLowerCase();
  const cExpected = expectedLetterShare(centerKey);
  const cActual = stats.centerShares.get(centerKey) ?? 0;
  const cRatio = cActual / cExpected;
  if (cRatio > 1.4) {
    raw += (cRatio - 1.4) * 12;
  } else if (cRatio < 0.75) {
    raw += (cRatio - 0.75) * 5;
  }

  return Math.max(-15, Math.min(30, Math.round(raw * 10) / 10));
}

function intersectCount<T>(a: Set<T>, b: Set<T>): number {
  let count = 0;
  for (const value of a) {
    if (b.has(value)) count++;
  }
  return count;
}

export function letterOverlap(letters: string[], otherLetters: string[] | null): number {
  if (!otherLetters) return 0;
  return intersectCount(new Set(letters), new Set(otherLetters));
}

export function neighborOverlap(
  slot: number | null,
  letters: string[],
  candidateShortWords: Set<string>,
  neighborShortWords: Set<string> | null,
  neighborLetters: string[] | null,
): AdminSuggestionOverlap {
  return {
    slot,
    shared_letters: letterOverlap(letters, neighborLetters),
    shared_short_words: neighborShortWords
      ? intersectCount(candidateShortWords, neighborShortWords)
      : 0,
  };
}

export function candidateReasons(
  candidate: AdminSuggestionResponse,
  preferredBand: WordCountBand,
  preferredPangramCount: number,
  balancePenalty = 0,
): string[] {
  const reasons: string[] = [];
  const actualBand = wordCountBandFor(candidate.word_count);
  reasons.push(
    actualBand.id === preferredBand.id
      ? `sanamäärä tuo vaihtelua (${actualBand.label})`
      : `sanamäärä poikkeaa vaihtelutavoitteesta (${actualBand.label})`,
  );
  reasons.push(
    candidate.pangram_count === preferredPangramCount
      ? `${candidate.pangram_count} pangrammia osuu vaihteluun`
      : `${candidate.pangram_count} pangrammia`,
  );
  reasons.push(candidate.quality_label);
  reasons.push(
    `lyhyiden sanojen naapuri-osumat ${candidate.overlaps.previous.shared_short_words} + ${candidate.overlaps.next.shared_short_words}`,
  );
  if (balancePenalty < 0) {
    reasons.push('tasapainottaa harvinaisten kirjainten jakaumaa');
  }
  return reasons;
}

export interface PreliminaryCandidate {
  letters: string[];
  lettersKey: string;
  center: string;
  variation: AdminCombinationVariation;
  variations: AdminCombinationVariation[];
  grade: SuggestionQualityGrade;
  score: number;
  balancePenalty?: number;
}

export function selectCandidatePool(
  candidates: PreliminaryCandidate[],
  preferredBand: WordCountBand,
  preferredPangramCount: number,
): PreliminaryCandidate[] {
  const rankedPools = [
    candidates.filter((c) => c.grade === 'good' || c.grade === 'ok'),
    candidates.filter((c) => c.grade === 'unreviewed'),
    candidates.filter((c) => c.grade === 'risky'),
  ];

  for (const pool of rankedPools) {
    if (pool.length === 0) continue;

    const preferred = pool.filter(
      (c) =>
        c.variation.word_count >= preferredBand.min && c.variation.word_count <= preferredBand.max,
    );
    const preferredWithPangrams = preferred.filter(
      (c) => c.variation.pangrams === preferredPangramCount,
    );
    if (preferredWithPangrams.length > 0) return preferredWithPangrams;
    if (preferred.length > 0) return preferred;

    const pangramPreferred = pool.filter((c) => c.variation.pangrams === preferredPangramCount);
    if (pangramPreferred.length > 0) return pangramPreferred;
    return pool;
  }

  return candidates;
}
