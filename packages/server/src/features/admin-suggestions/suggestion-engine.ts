import type {
  AdminCombinationVariation,
  AdminSuggestionResponse,
  PangramQualityGrade,
  SuggestionQualityGrade,
} from '@sanakenno/shared';
import type { Kysely } from 'kysely';
import type { Database } from '../../db/schema.js';
import { getAcceptedCustomWords, getBlockedWords } from '../puzzle/custom-words.queries.js';
import { computePuzzle, computeVariations, isPangram, puzzleWords } from '../puzzle/wordlist.js';
import {
  getAllPuzzlesSummary,
  getCombinationCandidateRows,
  persistedSuggestionRejectionKeys,
} from './admin-suggestions.queries.js';
import {
  buildGlobalLetterBalanceStats,
  buildRecentPenaltyStats,
  candidateReasons,
  globalLetterBalancePenalty,
  loadCuratedPangramQuality,
  neighborOverlap,
  normalizeLettersKey,
  pangramPenalty,
  preferredSuggestionTarget,
  preferredWordCountBand,
  qualityLabel,
  qualityScore,
  recentPenaltyFromStats,
  selectCandidatePool,
  siblingRejectionPenalty,
  suggestionKey,
  wordCountPenalty,
  type PreliminaryCandidate,
} from './suggestion-scorer.js';

export interface SuggestPuzzleOptions {
  declined?: string[];
  includePersistedRejections?: boolean;
  minWords?: number;
  maxWords?: number;
}

const DEFAULT_MIN_WORDS = 18;
const DEFAULT_MAX_WORDS = 80;
const MAX_PANGRAMS = 5;
const PRELIMINARY_LIMIT = 300;
const RECENT_PUZZLES_LIMIT = 7;

export function parseVariations(raw: string): AdminCombinationVariation[] {
  try {
    const list = JSON.parse(raw) as unknown[];
    if (!Array.isArray(list)) return [];
    return list
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .map((rec) => ({
        center: String(rec.center ?? ''),
        word_count: Number(rec.word_count ?? 0),
        max_score: Number(rec.max_score ?? 0),
        pangrams: Number(rec.pangrams ?? rec.pangram_count ?? 0),
      }));
  } catch {
    return [];
  }
}

function shortWordSet(
  letters: string[],
  center: string,
  blocked: string[],
  extraWords: string[],
): Set<string> {
  const words = puzzleWords(letters, center, blocked, { minLength: 4, maxLength: 5 }, extraWords);
  return new Set(words);
}

export async function suggestPuzzle(
  db: Kysely<Database>,
  options: SuggestPuzzleOptions = {},
): Promise<AdminSuggestionResponse | null> {
  const minWords = options.minWords ?? DEFAULT_MIN_WORDS;
  const maxWords = options.maxWords ?? DEFAULT_MAX_WORDS;

  const curatedQuality = loadCuratedPangramQuality();
  const [allPuzzles, blockedWords, extraWords, rows, persistedDeclined] = await Promise.all([
    getAllPuzzlesSummary(db),
    getBlockedWords(db),
    getAcceptedCustomWords(db),
    getCombinationCandidateRows(db, minWords, maxWords, MAX_PANGRAMS),
    options.includePersistedRejections ? persistedSuggestionRejectionKeys(db) : Promise.resolve([]),
  ]);

  const declined = new Set(
    [...(options.declined ?? []), ...persistedDeclined]
      .map((d) => d.trim().toLowerCase())
      .filter(Boolean),
  );
  const rejectedWholeSets = new Set<string>();
  const rejectedSiblingKeys = new Set<string>();
  for (const entry of declined) {
    const colonIdx = entry.indexOf(':');
    if (colonIdx <= 0) continue;
    const prefix = entry.slice(0, colonIdx);
    const centerPart = entry.slice(colonIdx + 1);
    if (centerPart === '*') {
      rejectedWholeSets.add(prefix);
    } else {
      rejectedSiblingKeys.add(prefix);
    }
  }

  const activePuzzles = allPuzzles.filter((p) => p.is_active === 1);
  const usedKeys = new Set(activePuzzles.map((p) => normalizeLettersKey(p.letters)));
  const recentRows = activePuzzles
    .slice(-RECENT_PUZZLES_LIMIT)
    .reverse()
    .map(({ slot, letters, center }) => ({ slot, letters, center }));
  const recentStats = buildRecentPenaltyStats(recentRows);
  const globalBalanceStats = buildGlobalLetterBalanceStats(activePuzzles);
  const total = activePuzzles.length;

  const preferredTarget = preferredSuggestionTarget(total, declined.size);
  const preferredBand = preferredWordCountBand(preferredTarget);
  const preferredPangrams = preferredTarget.pangrams;

  const preliminary: PreliminaryCandidate[] = [];

  for (const row of rows) {
    const lettersKey = normalizeLettersKey(row.letters);
    if (usedKeys.has(lettersKey) || rejectedWholeSets.has(lettersKey)) continue;

    const letters = Array.from(lettersKey);
    const variations = parseVariations(row.variations);
    const siblingPenalty = siblingRejectionPenalty(lettersKey, rejectedSiblingKeys);

    for (const variation of variations) {
      const key = suggestionKey(letters, variation.center);
      if (declined.has(key)) continue;

      if (
        variation.word_count < minWords ||
        variation.word_count > maxWords ||
        variation.pangrams < 1 ||
        variation.pangrams > MAX_PANGRAMS
      ) {
        continue;
      }

      const qualityGrade = curatedQuality[key];
      if (qualityGrade === 'reject') continue;

      const grade: SuggestionQualityGrade = (qualityGrade as PangramQualityGrade) || 'unreviewed';
      const balancePenalty = globalLetterBalancePenalty(
        letters,
        variation.center,
        globalBalanceStats,
      );
      const score =
        1000 -
        wordCountPenalty(variation.word_count, preferredBand) -
        pangramPenalty(variation.pangrams, preferredPangrams) -
        recentPenaltyFromStats(letters, variation.center, recentStats) -
        siblingPenalty -
        balancePenalty +
        qualityScore(grade);

      preliminary.push({
        letters,
        lettersKey,
        center: variation.center,
        variation,
        variations,
        grade,
        score,
        balancePenalty,
      });
    }
  }

  const eligible = selectCandidatePool(preliminary, preferredBand, preferredPangrams)
    .sort((a, b) => b.score - a.score)
    .slice(0, PRELIMINARY_LIMIT);

  if (eligible.length === 0) return null;

  const previousPuzzle = activePuzzles.length > 0 ? activePuzzles[activePuzzles.length - 1]! : null;
  const nextPuzzle = activePuzzles.length > 0 ? activePuzzles[0]! : null;
  const previousSlot = previousPuzzle ? previousPuzzle.slot : null;
  const nextSlot = nextPuzzle ? nextPuzzle.slot : null;

  const previousLetters = previousPuzzle
    ? Array.from(normalizeLettersKey(previousPuzzle.letters))
    : null;
  const nextLetters = nextPuzzle ? Array.from(normalizeLettersKey(nextPuzzle.letters)) : null;

  const previousShortWords =
    previousPuzzle && previousLetters
      ? shortWordSet(previousLetters, previousPuzzle.center, blockedWords, extraWords)
      : null;
  const nextShortWords =
    previousSlot !== null && previousSlot === nextSlot
      ? previousShortWords
      : nextPuzzle && nextLetters
        ? shortWordSet(nextLetters, nextPuzzle.center, blockedWords, extraWords)
        : null;

  const scoredCandidates: Array<{
    suggestion: AdminSuggestionResponse;
    balancePenalty: number;
  }> = [];

  for (const candidate of eligible) {
    const candidateShorts = shortWordSet(
      candidate.letters,
      candidate.center,
      blockedWords,
      extraWords,
    );

    const previous = neighborOverlap(
      previousSlot,
      candidate.letters,
      candidateShorts,
      previousShortWords,
      previousLetters,
    );
    const next = neighborOverlap(
      nextSlot,
      candidate.letters,
      candidateShorts,
      nextShortWords,
      nextLetters,
    );

    const finalScore =
      candidate.score -
      (previous.shared_short_words + next.shared_short_words) * 34 -
      Math.max(0, previous.shared_letters - 3) * 14 -
      Math.max(0, next.shared_letters - 3) * 14;

    const balPenalty = candidate.balancePenalty ?? 0;
    const suggestion: AdminSuggestionResponse = {
      letters: candidate.letters,
      letters_key: candidate.lettersKey,
      center: candidate.center,
      word_count: candidate.variation.word_count,
      pangram_count: candidate.variation.pangrams,
      max_score: candidate.variation.max_score,
      quality_grade: candidate.grade,
      quality_label: qualityLabel(candidate.grade),
      score: Math.round(finalScore),
      overlaps: {
        previous,
        next,
      },
      variations: candidate.variations,
      reasons: [],
    };
    scoredCandidates.push({ suggestion, balancePenalty: balPenalty });
  }

  scoredCandidates.sort((a, b) => b.suggestion.score - a.suggestion.score);

  for (const { suggestion, balancePenalty } of scoredCandidates) {
    const computed = computePuzzle(suggestion.letters, suggestion.center, blockedWords, extraWords);
    const liveWordCount = computed.hint_data.word_count;
    const livePangramCount = computed.hint_data.pangram_count;

    if (
      liveWordCount < minWords ||
      liveWordCount > maxWords ||
      livePangramCount < 1 ||
      livePangramCount > MAX_PANGRAMS
    ) {
      continue;
    }

    const letterSet = new Set(suggestion.letters);
    suggestion.word_count = liveWordCount;
    suggestion.pangram_count = livePangramCount;
    suggestion.max_score = computed.max_score;
    suggestion.pangrams = computed.words.filter((w) => isPangram(w, letterSet));
    suggestion.variations = computeVariations(suggestion.letters, blockedWords, extraWords).map(
      (v) => ({
        center: v.center,
        word_count: v.word_count,
        max_score: v.max_score,
        pangrams: v.pangram_count,
      }),
    );
    suggestion.reasons = candidateReasons(
      suggestion,
      preferredBand,
      preferredPangrams,
      balancePenalty,
    );
    return suggestion;
  }

  return null;
}
