import type { HintData } from '@sanakenno/shared';

export interface ParsedPuzzleData {
  words: string[];
  word_hashes: string[];
  max_score: number;
  hint_data: HintData;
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
