const CURATED_INFLECTED_WORDS = new Set([
  'emme',
  'ette',
  'tätä',
  'mulle',
  'sulle',
  'hällä',
  'mennen',
  'mene',
  'lyöty',
  'syöty',
  'tehty',
  'jäävä',
  'ollut',
  'tullut',
  'mennyt',
  'saanut',
]);

const DIRECT_INFLECTION_SUFFIXES = [
  'seen',
  'siin',
  'kaan',
  'kään',
  'ssa',
  'ssä',
  'sta',
  'stä',
  'lla',
  'llä',
  'lta',
  'ltä',
  'lle',
  'ksi',
  'tta',
  'ttä',
  'hin',
  'kin',
  'na',
  'nä',
  't',
  'n',
] as const;

const STEM_VOWELS = new Set(['a', 'ä', 'e', 'i', 'o', 'ö', 'u', 'y']);

const UNAMBIGUOUS_OBLIQUE_ENDINGS = [
  'seen',
  'siin',
  'kaan',
  'kään',
  'ssa',
  'ssä',
  'sta',
  'stä',
  'lla',
  'llä',
  'lta',
  'ltä',
  'lle',
  'ksi',
  'tta',
  'ttä',
] as const;

function matchesInflectionExtension(candidate: string, base: string): boolean {
  if (candidate.length <= base.length || !candidate.startsWith(base)) {
    return false;
  }
  const rest = candidate.slice(base.length);
  if (DIRECT_INFLECTION_SUFFIXES.includes(rest as (typeof DIRECT_INFLECTION_SUFFIXES)[number])) {
    return true;
  }
  if (rest.length >= 2 && STEM_VOWELS.has(rest[0]!)) {
    const afterVowel = rest.slice(1);
    if (
      DIRECT_INFLECTION_SUFFIXES.includes(afterVowel as (typeof DIRECT_INFLECTION_SUFFIXES)[number])
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Pure zero-spoiler heuristic detecting whether a rejected Finnish guess is likely
 * an inflected word form. Only inspects the guess itself and the player's already-found
 * words — never inspects unfound solution words.
 */
export function isLikelyInflectedGuess(
  normalizedWord: string,
  foundWords: ReadonlySet<string>,
): boolean {
  if (!normalizedWord) return false;

  if (CURATED_INFLECTED_WORDS.has(normalizedWord)) {
    return true;
  }

  for (const found of foundWords) {
    if (matchesInflectionExtension(normalizedWord, found)) {
      return true;
    }
  }

  if (normalizedWord.length >= 6) {
    for (const ending of UNAMBIGUOUS_OBLIQUE_ENDINGS) {
      if (normalizedWord.endsWith(ending)) {
        return true;
      }
    }
  }

  return false;
}

/** Map a puzzle word count to its Finnish difficulty band label. */
export function wordCountDifficultyLabel(wordCount: number): string {
  if (wordCount <= 27) return 'Lyhyt';
  if (wordCount <= 39) return 'Tavallinen';
  if (wordCount <= 55) return 'Runsas';
  return 'Pitkä';
}
