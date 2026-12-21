import { createHash } from 'node:crypto';
import {
  isPangram,
  matchSuffix,
  scoreWord,
  type HintData,
  type HintPangramDetail,
} from '@sanakenno/shared';

export interface ParsedPuzzleData {
  words: string[];
  word_hashes: string[];
  max_score: number;
  hint_data: HintData;
}

function parseLettersListHelper(letters: string | string[]): string[] {
  if (Array.isArray(letters)) {
    return letters.map((l) => l.trim().toLowerCase()).filter(Boolean);
  }
  const separator = letters.includes(',') ? ',' : '';
  return letters
    .split(separator)
    .map((l) => l.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Compute the lowercase SHA-256 hex digest of a word.
 */
export function hashWordDigest(word: string): string {
  return createHash('sha256').update(word).digest('hex');
}

/**
 * Build full `PuzzleData` (sorted words, SHA-256 hashes, max score, and hint breakdown)
 * directly from a pre-filtered word list without re-scanning Kotus or blocked lists.
 */
export function buildPuzzleDataFromWords(
  letters: string | string[],
  words: readonly string[],
): ParsedPuzzleData {
  const letterList = parseLettersListHelper(letters);
  const allLetterSet = new Set(letterList);
  const sortedWords = [...words].sort();

  let maxScore = 0;
  let pangramCount = 0;
  const byLetter: Record<string, number> = {};
  const byLength: Record<string, number> = {};
  const byPair: Record<string, number> = {};
  const matrix: Record<string, Record<string, number>> = {};
  const pangramDetails: HintPangramDetail[] = [];
  const bySuffix: Record<string, number> = {};

  for (const word of sortedWords) {
    maxScore += scoreWord(word, allLetterSet);
    const firstLetter = word[0];
    const lenKey = String(word.length);

    if (isPangram(word, allLetterSet)) {
      pangramCount += 1;
      if (firstLetter) {
        pangramDetails.push({ length: word.length, first_letter: firstLetter });
      }
    }

    if (firstLetter) {
      byLetter[firstLetter] = (byLetter[firstLetter] ?? 0) + 1;
      if (!matrix[firstLetter]) {
        matrix[firstLetter] = {};
      }
      matrix[firstLetter][lenKey] = (matrix[firstLetter][lenKey] ?? 0) + 1;
    }

    byLength[lenKey] = (byLength[lenKey] ?? 0) + 1;

    const pair = word.slice(0, 2);
    if (pair.length === 2) {
      byPair[pair] = (byPair[pair] ?? 0) + 1;
    }

    const s = matchSuffix(word);
    if (s) {
      bySuffix[s] = (bySuffix[s] ?? 0) + 1;
    }
  }

  return {
    words: sortedWords,
    word_hashes: sortedWords.map((w) => hashWordDigest(w)),
    max_score: maxScore,
    hint_data: {
      word_count: sortedWords.length,
      pangram_count: pangramCount,
      by_letter: byLetter,
      by_length: byLength,
      by_pair: byPair,
      matrix,
      pangram_details: pangramDetails,
      suffixes: bySuffix,
    },
  };
}

/**
 * Parse and validate a precomputed `PuzzleData` JSON string stored in `puzzles.computed_data`.
 * Returns null if absent, malformed, or missing required fields.
 */
export function parseComputedPuzzleData(raw: string | null | undefined): ParsedPuzzleData | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return null;
    const obj = parsed as Record<string, unknown>;
    if (
      !Array.isArray(obj.words) ||
      !Array.isArray(obj.word_hashes) ||
      typeof obj.max_score !== 'number' ||
      !Number.isFinite(obj.max_score) ||
      !obj.hint_data ||
      typeof obj.hint_data !== 'object'
    ) {
      return null;
    }
    const hintData = obj.hint_data as Record<string, unknown>;
    if (
      typeof hintData.word_count !== 'number' ||
      typeof hintData.pangram_count !== 'number' ||
      !obj.words.every((w) => typeof w === 'string') ||
      !obj.word_hashes.every((h) => typeof h === 'string')
    ) {
      return null;
    }
    return {
      words: obj.words as string[],
      word_hashes: obj.word_hashes as string[],
      max_score: obj.max_score,
      hint_data: obj.hint_data as HintData,
    };
  } catch {
    return null;
  }
}
