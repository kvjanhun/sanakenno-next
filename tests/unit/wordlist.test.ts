import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  computePuzzle,
  computeVariations,
  DEFAULT_SEED_WORDS,
  FINNISH_LETTERS,
  getCanonicalLemma,
  getLemmaMap,
  getWordlist,
  hashWord,
  isPangram,
  loadWordlist,
  MIN_WORD_LENGTH,
  normalizeWord,
  parseComputedPuzzleData,
  puzzleWords,
  scoreWord,
  setWordlist,
} from '../../packages/server/src/features/puzzle/wordlist.js';

describe('wordlist engine (unit)', () => {
  const letters = 'a,e,i,k,l,n,s';
  const center = 'a';

  beforeEach(() => {
    setWordlist([
      'Kana',
      'aika',
      'lähi-itä',
      'lasi',
      'sana',
      'kansa',
      'kansallinen',
      'kone',
      'ala',
      'kalvo',
      '123invalid',
      'hello!',
    ]);
  });

  afterEach(() => {
    setWordlist(DEFAULT_SEED_WORDS);
  });

  it('defines the 29-letter Finnish alphabet and minimum word length of 4', () => {
    expect(MIN_WORD_LENGTH).toBe(4);
    expect(FINNISH_LETTERS.size).toBe(29);
    expect(FINNISH_LETTERS.has('ä')).toBe(true);
    expect(FINNISH_LETTERS.has('ö')).toBe(true);
    expect(FINNISH_LETTERS.has('å')).toBe(true);
  });

  it('normalizes words by lowercasing, stripping hyphens, and filtering non-Finnish tokens', () => {
    expect(normalizeWord('  Lähi-Itä  ')).toBe('lähiitä');

    const loaded = getWordlist();
    expect(loaded.has('kana')).toBe(true);
    expect(loaded.has('lähiitä')).toBe(true);
    expect(loaded.has('123invalid')).toBe(false);
    expect(loaded.has('hello!')).toBe(false);

    expect(getCanonicalLemma('lähiitä')).toBe('lähi-itä');
    expect(getCanonicalLemma('lähi-itä')).toBe('lähi-itä');
    expect(getCanonicalLemma('kana')).toBe('kana');
    expect(getLemmaMap().get('lähiitä')).toBe('lähi-itä');
  });

  it('guarantees hyphen normalization invariant: both hyphenated and un-hyphenated forms yield identical hash', () => {
    const rawHyphenated = 'aamu-uninen';
    const rawUnhyphenated = 'aamuuninen';
    expect(normalizeWord(rawHyphenated)).toBe(normalizeWord(rawUnhyphenated));
    expect(hashWord(normalizeWord(rawHyphenated))).toBe(hashWord(normalizeWord(rawUnhyphenated)));
  });

  it('loads and normalizes a wordlist file from disk via loadWordlist()', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sanakenno-wordlist-'));
    const tmpFile = path.join(tmpDir, 'kotus_test.txt');
    fs.writeFileSync(tmpFile, 'Kansallinen\nlähi-itä\nkala-auto\n12345\n', 'utf8');

    try {
      const words = loadWordlist(tmpFile);
      expect(words.has('kansallinen')).toBe(true);
      expect(words.has('lähiitä')).toBe(true);
      expect(words.has('kalaauto')).toBe(true);
      expect(words.has('12345')).toBe(false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('returns an empty set when loadWordlist points to a non-existent file', () => {
    const words = loadWordlist('/tmp/non-existent-sanakenno-wordlist-file.txt');
    expect(words.size).toBe(0);
  });

  it('computes SHA-256 hex digests via hashWord()', () => {
    const expected = createHash('sha256').update('kansallinen').digest('hex');
    expect(hashWord('kansallinen')).toBe(expected);
    expect(hashWord('kansallinen')).toMatch(/^[0-9a-f]{64}$/);
    expect(hashWord('kana')).not.toBe(hashWord('sana'));
  });

  it('detects 7-letter pangrams and awards +7 pangram bonus', () => {
    const letterSet = new Set(letters.split(','));
    expect(isPangram('kansallinen', letterSet)).toBe(true);
    expect(isPangram('kansa', letterSet)).toBe(false);

    expect(scoreWord('kana', letterSet)).toBe(1);
    expect(scoreWord('kansa', letterSet)).toBe(5);
    expect(scoreWord('kansallinen', letterSet)).toBe(11 + 7);
  });

  it('filters puzzleWords by length >= 4, center letter, allowed letters, and blocked words', () => {
    const words = puzzleWords(letters, center, ['sana']);
    expect(words).toEqual(['aika', 'kansa', 'kansallinen', 'kana', 'lasi'].sort());
    expect(words).not.toContain('ala'); // < 4 letters
    expect(words).not.toContain('kone'); // missing center 'a' and has 'o'
    expect(words).not.toContain('kalvo'); // 'v', 'o' not in letter set
    expect(words).not.toContain('sana'); // blocked
  });

  it('supports minLength, maxLength, and pangramOnly options in puzzleWords()', () => {
    expect(puzzleWords(letters, center, [], { minLength: 5, maxLength: 5 })).toEqual(['kansa']);
    expect(puzzleWords(letters, center, [], { pangramOnly: true })).toEqual(['kansallinen']);
  });

  it('computes full puzzle data including word_hashes, max_score, and hint_data', () => {
    const result = computePuzzle(letters, center);
    expect(result.words).toEqual(['aika', 'kana', 'kansa', 'kansallinen', 'lasi', 'sana']);
    expect(result.word_hashes).toHaveLength(result.words.length);

    for (let i = 0; i < result.words.length; i++) {
      const word = result.words[i]!;
      expect(result.word_hashes[i]).toBe(hashWord(word));
    }

    // Scores: aika(1) + kana(1) + kansa(5) + kansallinen(18) + lasi(1) + sana(1) = 27
    expect(result.max_score).toBe(27);
    expect(result.hint_data.word_count).toBe(6);
    expect(result.hint_data.pangram_count).toBe(1);
    expect(result.hint_data.by_letter).toEqual({ a: 1, k: 3, l: 1, s: 1 });
    expect(result.hint_data.by_length).toEqual({ '4': 4, '5': 1, '11': 1 });
    expect(result.hint_data.by_pair).toEqual({ ai: 1, ka: 3, la: 1, sa: 1 });
    expect(result.hint_data.matrix).toEqual({
      a: { '4': 1 },
      k: { '4': 1, '5': 1, '11': 1 },
      l: { '4': 1 },
      s: { '4': 1 },
    });
    expect(result.hint_data.pangram_details).toEqual([{ length: 11, first_letter: 'k' }]);
    expect(result.hint_data.suffixes).toEqual({
      inen: 1,
      ka: 1,
      na: 2,
      nsa: 1,
      si: 1,
    });
  });

  it('computes stats for all 7 center variations via computeVariations()', () => {
    const variations = computeVariations(letters);
    expect(variations).toHaveLength(7);
    expect(variations.map((v) => v.center)).toEqual(['a', 'e', 'i', 'k', 'l', 'n', 's']);

    const centerA = variations.find((v) => v.center === 'a');
    expect(centerA).toEqual({
      center: 'a',
      word_count: 6,
      max_score: 27,
      pangram_count: 1,
    });

    const centerE = variations.find((v) => v.center === 'e');
    expect(centerE).toEqual({
      center: 'e',
      word_count: 1, // only 'kansallinen' contains 'e' among valid words
      max_score: 18,
      pangram_count: 1,
    });
  });

  it('parses valid precomputed puzzle JSON snapshots and rejects null or malformed input', () => {
    const computed = computePuzzle(letters, center);
    const parsed = parseComputedPuzzleData(JSON.stringify(computed));
    expect(parsed).toEqual(computed);

    expect(parseComputedPuzzleData(null)).toBeNull();
    expect(parseComputedPuzzleData(undefined)).toBeNull();
    expect(parseComputedPuzzleData('')).toBeNull();
    expect(parseComputedPuzzleData('{not-json')).toBeNull();
    expect(parseComputedPuzzleData(JSON.stringify({ words: ['kana'] }))).toBeNull();
    expect(
      parseComputedPuzzleData(
        JSON.stringify({ words: [123], word_hashes: [], max_score: 1, hint_data: {} }),
      ),
    ).toBeNull();
  });

  it('matches reference filtering across 29-bit bitmask short-word and full-word paths including å/ä/ö, missing center, blocked words, and wordlist reloads', () => {
    const sampleWords = [
      'ääni',
      'äiti',
      'öisin',
      'åland',
      'åkeri',
      'äkäinen',
      'öljyinen',
      'äänekäs',
      'lähi-itä',
      'käki',
      'näkö',
      'sääli',
      'pääoma',
      'kääpiö',
      'åländer',
    ];
    setWordlist(sampleWords);

    function referenceFilter(
      letterSetArr: string[],
      centerChar: string,
      blocked: string[],
      opts: { minLength?: number; maxLength?: number; pangramOnly?: boolean } = {},
    ): string[] {
      const allowed = new Set(letterSetArr);
      const blockedNorm = new Set(blocked.map((b) => normalizeWord(b)));
      const minL = opts.minLength ?? MIN_WORD_LENGTH;
      const maxL = opts.maxLength ?? Infinity;
      const out: string[] = [];
      for (const w of getWordlist()) {
        if (w.length < minL || w.length > maxL) continue;
        if (blockedNorm.has(w)) continue;
        if (!w.includes(centerChar)) continue;
        if (![...w].every((c) => FINNISH_LETTERS.has(c) && allowed.has(c))) continue;
        if (opts.pangramOnly && !isPangram(w, allowed)) continue;
        out.push(w);
      }
      return out.sort();
    }

    const umlautSet = ['a', 'd', 'e', 'i', 'k', 'l', 'n', 'r', 's', 't', 'å', 'ä', 'ö'];
    for (const c of ['å', 'ä', 'ö', 'k']) {
      expect(puzzleWords(umlautSet, c, ['äiti'], { minLength: 4, maxLength: 5 })).toEqual(
        referenceFilter(umlautSet, c, ['äiti'], { minLength: 4, maxLength: 5 }),
      );
      expect(puzzleWords(umlautSet, c, ['äkäinen'])).toEqual(
        referenceFilter(umlautSet, c, ['äkäinen']),
      );
    }

    // Center absent from letters must return empty array (never implicitly added to allowedMask)
    expect(
      puzzleWords(['a', 'e', 'i', 'k', 'l', 'n', 's'], 'ö', [], { minLength: 4, maxLength: 5 }),
    ).toEqual([]);
    expect(
      puzzleWords(['a', 'e', 'i', 'k', 'l', 'n', 's'], '?', [], { minLength: 4, maxLength: 5 }),
    ).toEqual([]);

    // Pangram bitmask equality check matches isPangram
    const sevenSet = ['d', 'e', 'l', 'n', 'r', 'å', 'ä'];
    expect(puzzleWords(sevenSet, 'å', [], { pangramOnly: true })).toEqual(['åländer']);
    expect(puzzleWords(sevenSet, 'å', ['åländer'], { pangramOnly: true })).toEqual([]);

    // Reloading via setWordlist and loadWordlist invalidates the cached bitmask index immediately
    setWordlist(['uusi', 'kuusi']);
    expect(puzzleWords(['i', 'k', 's', 'u'], 'u', [], { minLength: 4, maxLength: 5 })).toEqual([
      'kuusi',
      'uusi',
    ]);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sanakenno-mask-reload-'));
    const tmpFile = path.join(tmpDir, 'words.txt');
    fs.writeFileSync(tmpFile, 'pöllö\nmökki\n', 'utf8');
    try {
      loadWordlist(tmpFile);
      expect(
        puzzleWords(['i', 'k', 'l', 'm', 'p', 'ö'], 'ö', [], { minLength: 4, maxLength: 5 }),
      ).toEqual(['mökki', 'pöllö']);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('merges extraWords cleanly in puzzleWords, computePuzzle, and computeVariations without mutating global wordlist', () => {
    setWordlist(['kana', 'aika', 'lasi', 'sana', 'kansa', 'kansallinen']);
    const beforeSize = getWordlist().size;

    const extras = [
      'alasi', // valid non-pangram
      'KANA', // duplicate of Kotus word (must deduplicate)
      'ala', // too short (<4)
      'kalvo', // invalid letter 'v'/'o'
      'kone', // missing center 'a' and invalid 'o'
      'kalske', // blocked below!
      'saneleikais', // valid pangram? has a,e,i,k,l,n,s
      'abc1', // non-Finnish
    ];

    const matched = puzzleWords(letters, center, ['kalske'], {}, extras);
    expect(matched).toEqual([
      'aika',
      'alasi',
      'kana',
      'kansa',
      'kansallinen',
      'lasi',
      'sana',
      'saneleikais',
    ]);
    expect(getWordlist().size).toBe(beforeSize);
    expect(getWordlist().has('alasi')).toBe(false);

    // Respects pangramOnly and length bounds
    expect(puzzleWords(letters, center, ['kalske'], { pangramOnly: true }, extras)).toEqual([
      'kansallinen',
      'saneleikais',
    ]);
    expect(
      puzzleWords(letters, center, ['kalske'], { minLength: 5, maxLength: 5 }, extras),
    ).toEqual(['alasi', 'kansa']);

    // computePuzzle and computeVariations include extraWords in max_score and counts
    const basePuzzle = computePuzzle(letters, center, ['kalske']);
    const withExtras = computePuzzle(letters, center, ['kalske'], extras);
    expect(withExtras.words).toContain('alasi');
    expect(withExtras.hint_data.word_count).toBe(basePuzzle.hint_data.word_count + 2);
    expect(withExtras.hint_data.pangram_count).toBe(basePuzzle.hint_data.pangram_count + 1);
    expect(withExtras.max_score).toBe(basePuzzle.max_score + 5 + (11 + 7));

    const variations = computeVariations(letters, ['kalske'], extras);
    const varE = variations.find((v) => v.center === 'e');
    expect(varE?.word_count).toBe(2); // kansallinen + saneleikais
  });
});
