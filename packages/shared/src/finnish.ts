/**
 * Canonical Finnish alphabet, word normalization, and letter-set primitives.
 */

export const FINNISH_ALPHABET_ORDER = 'abcdefghijklmnopqrstuvwxyzåäö';

/** Valid Finnish alphabet letters for puzzle validation (a–ö, including å). */
export const FINNISH_LETTERS: ReadonlySet<string> = new Set(FINNISH_ALPHABET_ORDER.split(''));

/** Minimum valid puzzle word length in Sanakenno. */
export const MIN_WORD_LENGTH = 4;

/** Maximum accepted word length across client input and telemetry (covers longest 30-char Kotus words). */
export const MAX_WORD_LENGTH = 32;

/**
 * Normalize a raw candidate word by trimming, lowercasing, and stripping standard/non-breaking hyphens.
 */
export function normalizeWord(raw: string): string {
  return raw.trim().toLowerCase().replaceAll('\u2011', '-').replaceAll('-', '');
}

/**
 * Return true when `word` is non-empty and consists strictly of Finnish alphabet letters (a–ö).
 */
export function isFinnishAlphabetOnly(word: string): boolean {
  if (word.length === 0) return false;
  for (const ch of word) {
    if (!FINNISH_LETTERS.has(ch)) {
      return false;
    }
  }
  return true;
}

/**
 * Normalize a 7-letter set (string or array) into a canonical deduplicated UTF-16-sorted key
 * matching `combinations.letters` and `suggestion_rejections.letters_key`.
 */
export function normalizeLettersKey(letters: string | readonly string[]): string {
  const raw = typeof letters === 'string' ? letters : letters.join('');
  const chars = Array.from(raw.toLowerCase().replace(/[^a-zåäö]/g, ''));
  return Array.from(new Set(chars)).sort().join('');
}

/**
 * Parse a comma-separated string, compact string, or array into lowercased non-empty letters.
 */
export function parseLettersList(input: string | readonly string[]): string[] {
  if (typeof input !== 'string') {
    return input.map((l) => l.trim().toLowerCase()).filter(Boolean);
  }
  const separator = input.includes(',') ? ',' : '';
  return input
    .split(separator)
    .map((l) => l.trim().toLowerCase())
    .filter(Boolean);
}
