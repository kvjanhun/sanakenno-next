import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  isPangram,
  scoreWord,
  matchSuffix,
  type HintData,
  type HintPangramDetail,
} from '@sanakenno/shared';
import { parseComputedPuzzleData } from './wordlist-helpers.js';

export { isPangram, scoreWord, parseComputedPuzzleData, type HintData, type HintPangramDetail };

const FINNISH_ALPHABET_ORDER = 'abcdefghijklmnopqrstuvwxyzåäö';

/** Valid Finnish alphabet letters for puzzle validation (a–ö, including å). */
export const FINNISH_LETTERS = new Set(FINNISH_ALPHABET_ORDER.split(''));

const LETTER_BIT_BY_CHAR = new Map<string, number>(
  Array.from(FINNISH_ALPHABET_ORDER).map((ch, idx) => [ch, 1 << idx]),
);

/** Minimum valid puzzle word length in Sanakenno. */
export const MIN_WORD_LENGTH = 4;

/** Fallback words covering seeded dev/test puzzles when kotus_words.txt is not loaded. */
export const DEFAULT_SEED_WORDS = [
  'kana',
  'aika',
  'lasi',
  'sana',
  'kala',
  'kansa',
  'sanka',
  'lakana',
  'kansallinen',
  'kenno',
  'onni',
  'kone',
  'hieno',
  'oksinen',
  'henkinen',
  'keinonen',
  'keskihieno',
];

export interface PuzzleData {
  words: string[];
  word_hashes: string[];
  max_score: number;
  hint_data: HintData;
}

export interface FullPuzzleData extends PuzzleData {
  center: string;
  letters: string[];
  all_letters: string;
  slot: number;
  display_number: number;
  total_puzzles: number;
}

export interface PuzzleWordFilterOptions {
  minLength?: number;
  maxLength?: number;
  pangramOnly?: boolean;
}

export interface VariationData {
  center: string;
  word_count: number;
  max_score: number;
  pangram_count: number;
}

interface WordBitmaskBucket {
  words: string[];
  masks: Int32Array;
}

interface WordBitmaskIndex {
  allValidWords: WordBitmaskBucket;
  shortWords: WordBitmaskBucket;
}

let _allWords = new Set<string>();
let _lemmaMap = new Map<string, string>();
let _wordlistLoaded = false;
let _bitmaskIndex: WordBitmaskIndex | null = null;

/**
 * Normalize a raw candidate word by trimming, lowercasing, and stripping hyphens.
 */
export function normalizeWord(raw: string): string {
  return raw.trim().toLowerCase().replaceAll('-', '');
}

export function isFinnishAlphabetOnly(word: string): boolean {
  if (word.length === 0) return false;
  for (const ch of word) {
    if (!FINNISH_LETTERS.has(ch)) {
      return false;
    }
  }
  return true;
}

function resolveDefaultWordlistPath(): string | null {
  const candidates = [
    process.env.WORDLIST_PATH,
    path.resolve(import.meta.dirname, '../../../assets/kotus_words.txt'),
  ];

  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Load the Finnish wordlist from disk, lowercasing and stripping hyphens.
 */
export function loadWordlist(customPath?: string): Set<string> {
  const targetPath = customPath ?? resolveDefaultWordlistPath();
  if (!targetPath || !existsSync(targetPath)) {
    _allWords = new Set();
    _lemmaMap = new Map();
    _wordlistLoaded = true;
    _bitmaskIndex = null;
    return _allWords;
  }

  const content = readFileSync(targetPath, 'utf8');
  const words = new Set<string>();
  const lemmaMap = new Map<string, string>();
  for (const line of content.split(/\r?\n/)) {
    const raw = line.trim().toLowerCase().replaceAll('\u2011', '-');
    if (!raw) continue;
    const normalized = normalizeWord(raw);
    if (isFinnishAlphabetOnly(normalized)) {
      words.add(normalized);
      if (raw.includes('-')) {
        lemmaMap.set(normalized, raw);
      }
    }
  }

  _allWords = words;
  _lemmaMap = lemmaMap;
  _wordlistLoaded = true;
  _bitmaskIndex = null;
  return _allWords;
}

/**
 * Return the currently loaded in-memory wordlist.
 */
export function getWordlist(): Set<string> {
  return _allWords;
}

/**
 * Return the canonical Kotus lemma for a normalized word if present, otherwise returns normalized word.
 */
export function getCanonicalLemma(word: string): string {
  ensureWordlist();
  const normalized = normalizeWord(word);
  return _lemmaMap.get(normalized) ?? normalized;
}

/**
 * Return the currently loaded in-memory lemma map.
 */
export function getLemmaMap(): Map<string, string> {
  ensureWordlist();
  return _lemmaMap;
}

/**
 * Replace the in-memory wordlist (for testing and deterministic seeding).
 */
export function setWordlist(words: Iterable<string>): void {
  const normalized = new Set<string>();
  const lemmaMap = new Map<string, string>();
  for (const raw of words) {
    const rawClean = raw.trim().toLowerCase().replaceAll('\u2011', '-');
    if (!rawClean) continue;
    const word = normalizeWord(rawClean);
    if (isFinnishAlphabetOnly(word)) {
      normalized.add(word);
      if (rawClean.includes('-')) {
        lemmaMap.set(word, rawClean);
      }
    }
  }
  _allWords = normalized;
  _lemmaMap = lemmaMap;
  _wordlistLoaded = true;
  _bitmaskIndex = null;
}

function wordToBitmask(word: string): number {
  let mask = 0;
  for (let i = 0; i < word.length; i += 1) {
    const bit = LETTER_BIT_BY_CHAR.get(word[i]!);
    if (bit === undefined) return -1;
    mask |= bit;
  }
  return mask;
}

function getBitmaskIndex(): WordBitmaskIndex {
  if (_bitmaskIndex) return _bitmaskIndex;

  const sortedValid: string[] = [];
  for (const word of _allWords) {
    if (word.length >= MIN_WORD_LENGTH) {
      sortedValid.push(word);
    }
  }
  sortedValid.sort();

  const allMasks = new Int32Array(sortedValid.length);
  const shortWords: string[] = [];
  const shortMasksList: number[] = [];

  for (let i = 0; i < sortedValid.length; i += 1) {
    const w = sortedValid[i]!;
    const mask = wordToBitmask(w);
    allMasks[i] = mask;
    if (w.length <= 5) {
      shortWords.push(w);
      shortMasksList.push(mask);
    }
  }

  _bitmaskIndex = {
    allValidWords: { words: sortedValid, masks: allMasks },
    shortWords: { words: shortWords, masks: Int32Array.from(shortMasksList) },
  };
  return _bitmaskIndex;
}

function ensureWordlist(): void {
  if (!_wordlistLoaded && _allWords.size === 0) {
    loadWordlist();
  }
}

function parseLettersList(letters: string | string[]): string[] {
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
export function hashWord(word: string): string {
  return createHash('sha256').update(word).digest('hex');
}

/**
 * Return valid sorted Finnish puzzle words for a letter set and center letter.
 * Accepts optional DB-sourced `extraWords` without mutating process-global `_allWords`.
 */
export function puzzleWords(
  letters: string | string[],
  center: string,
  blockedWords: string[] = [],
  options: PuzzleWordFilterOptions = {},
  extraWords: string[] = [],
): string[] {
  ensureWordlist();
  const letterList = parseLettersList(letters);
  const centerChar = center.trim().toLowerCase();
  const minLength = options.minLength ?? MIN_WORD_LENGTH;
  const maxLength = options.maxLength ?? Infinity;
  if (minLength > maxLength) return [];

  const blockedSet =
    blockedWords.length > 0 ? new Set(blockedWords.map((w) => normalizeWord(w))) : null;

  const appendExtraMatches = (matching: string[]): string[] => {
    if (extraWords.length === 0) return matching;
    const allLetterSet = new Set(letterList);
    const seen = new Set(matching);
    let added = false;

    for (const raw of extraWords) {
      const word = normalizeWord(raw);
      if (word.length < minLength || word.length > maxLength) continue;
      if (seen.has(word)) continue;
      if (blockedSet !== null && blockedSet.has(word)) continue;
      if (!word.includes(centerChar)) continue;
      if (!isFinnishAlphabetOnly(word)) continue;

      let allValid = true;
      for (const ch of word) {
        if (!allLetterSet.has(ch)) {
          allValid = false;
          break;
        }
      }
      if (!allValid) continue;
      if (options.pangramOnly && !isPangram(word, allLetterSet)) continue;

      seen.add(word);
      matching.push(word);
      added = true;
    }

    return added ? matching.sort() : matching;
  };

  if (minLength >= MIN_WORD_LENGTH && centerChar.length === 1) {
    const centerBit = LETTER_BIT_BY_CHAR.get(centerChar) ?? 0;
    if (centerBit === 0) return [];

    let allowedMask = 0;
    let hasInvalidLetter = false;
    for (const l of letterList) {
      const bit = l.length === 1 ? LETTER_BIT_BY_CHAR.get(l) : undefined;
      if (bit === undefined) {
        hasInvalidLetter = true;
      } else {
        allowedMask |= bit;
      }
    }

    if ((allowedMask & centerBit) === 0) return [];
    if (options.pangramOnly && hasInvalidLetter) return [];

    const index = getBitmaskIndex();
    const isShortLookup = minLength === 4 && maxLength === 5 && !options.pangramOnly;
    const bucket = isShortLookup ? index.shortWords : index.allValidWords;
    const { words, masks } = bucket;
    const disallowedMask = ~allowedMask;
    const pangramOnly = Boolean(options.pangramOnly);
    const matching: string[] = [];

    for (let i = 0; i < words.length; i += 1) {
      const mask = masks[i]!;
      if (pangramOnly) {
        if (mask !== allowedMask) continue;
      } else if ((mask & disallowedMask) !== 0 || (mask & centerBit) === 0) {
        continue;
      }

      const word = words[i]!;
      if (!isShortLookup && (word.length < minLength || word.length > maxLength)) continue;
      if (blockedSet !== null && blockedSet.has(word)) continue;
      matching.push(word);
    }

    return appendExtraMatches(matching);
  }

  const allLetterSet = new Set(letterList);
  const matching: string[] = [];
  for (const word of _allWords) {
    if (word.length < minLength || word.length > maxLength) continue;
    if (blockedSet !== null && blockedSet.has(word)) continue;
    if (!word.includes(centerChar)) continue;

    let allValid = true;
    for (const ch of word) {
      if (!FINNISH_LETTERS.has(ch) || !allLetterSet.has(ch)) {
        allValid = false;
        break;
      }
    }
    if (!allValid) continue;
    if (options.pangramOnly && !isPangram(word, allLetterSet)) continue;

    matching.push(word);
  }

  return appendExtraMatches(matching.sort());
}

/**
 * Compute full puzzle word list, SHA-256 hashes, max score, and hint breakdown.
 */
export function computePuzzle(
  letters: string | string[],
  center: string,
  blockedWords: string[] = [],
  extraWords: string[] = [],
): PuzzleData {
  const letterList = parseLettersList(letters);
  const allLetterSet = new Set(letterList);
  const words = puzzleWords(letterList, center, blockedWords, {}, extraWords);

  let maxScore = 0;
  let pangramCount = 0;
  const byLetter: Record<string, number> = {};
  const byLength: Record<string, number> = {};
  const byPair: Record<string, number> = {};
  const matrix: Record<string, Record<string, number>> = {};
  const pangramDetails: HintPangramDetail[] = [];
  const bySuffix: Record<string, number> = {};

  for (const word of words) {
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
    words,
    word_hashes: words.map((w) => hashWord(w)),
    max_score: maxScore,
    hint_data: {
      word_count: words.length,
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
 * Compute stats for every center-letter variation of a 7-letter combination.
 */
export function computeVariations(
  letters: string | string[],
  blockedWords: string[] = [],
  extraWords: string[] = [],
): VariationData[] {
  const letterList = parseLettersList(letters);
  return letterList.map((center) => {
    const result = computePuzzle(letterList, center, blockedWords, extraWords);
    return {
      center,
      word_count: result.hint_data.word_count,
      max_score: result.max_score,
      pangram_count: result.hint_data.pangram_count,
    };
  });
}
