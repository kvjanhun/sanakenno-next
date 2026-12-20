import {
  isLikelyInflectedGuess,
  type AdminWordReviewDecisionItem,
  type AdminWordReviewNextResponse,
  type WordDecision,
} from '@sanakenno/shared';
import { sql, type Kysely } from 'kysely';
import type { Database } from '../../db/schema.js';
import {
  getWordlist,
  isFinnishAlphabetOnly,
  loadWordlist,
  MIN_WORD_LENGTH,
  normalizeWord,
} from '../puzzle/wordlist.js';

function normalizeLettersKey(letters: string): string {
  const chars = Array.from(letters.toLowerCase().replace(/[^a-zåäö]/g, ''));
  return Array.from(new Set(chars)).sort().join('');
}

function countAffectedActivePuzzles(
  word: string,
  activePuzzles: Array<{ letters: string; center: string }>,
): number {
  let count = 0;
  for (const p of activePuzzles) {
    const centerChar = p.center.trim().toLowerCase();
    if (!centerChar || !word.includes(centerChar)) continue;
    const letterSet = new Set(Array.from(normalizeLettersKey(p.letters)));
    let ok = true;
    for (const ch of word) {
      if (!letterSet.has(ch)) {
        ok = false;
        break;
      }
    }
    if (ok) count += 1;
  }
  return count;
}

export async function getNextWordReviewCandidate(
  db: Kysely<Database>,
  options: { sort: 'count' | 'days'; skipWords: ReadonlySet<string> },
): Promise<AdminWordReviewNextResponse> {
  if (getWordlist().size === 0) {
    loadWordlist();
  }
  const kotusWords = getWordlist();

  const [aggRows, decidedRows, blockedRows, activePuzzles] = await Promise.all([
    sql<{
      word: string;
      total_count: number;
      days_count: number;
      first_seen: string;
      last_seen: string;
    }>`
      SELECT
        word,
        SUM(count) AS total_count,
        COUNT(DISTINCT puzzle_date) AS days_count,
        MIN(puzzle_date) AS first_seen,
        MAX(puzzle_date) AS last_seen
      FROM failed_guesses
      GROUP BY word
    `.execute(db),
    db.selectFrom('word_decisions').select('word').execute(),
    db.selectFrom('blocked_words').select('word').execute(),
    db.selectFrom('puzzles').select(['letters', 'center']).where('is_active', '=', 1).execute(),
  ]);

  const decidedSet = new Set(decidedRows.map((r) => normalizeWord(r.word)));
  const blockedSet = new Set(blockedRows.map((r) => normalizeWord(r.word)));

  const eligible = aggRows.rows
    .map((r) => ({
      word: normalizeWord(r.word),
      total_count: Number(r.total_count),
      days_count: Number(r.days_count),
      first_seen: r.first_seen,
      last_seen: r.last_seen,
    }))
    .filter((row) => {
      if (row.word.length < MIN_WORD_LENGTH) return false;
      if (!isFinnishAlphabetOnly(row.word)) return false;
      if (kotusWords.has(row.word)) return false;
      if (decidedSet.has(row.word)) return false;
      if (blockedSet.has(row.word)) return false;
      if (options.skipWords.has(row.word)) return false;
      return true;
    })
    .sort((a, b) => {
      if (options.sort === 'days') {
        if (b.days_count !== a.days_count) return b.days_count - a.days_count;
        if (b.total_count !== a.total_count) return b.total_count - a.total_count;
      } else {
        if (b.total_count !== a.total_count) return b.total_count - a.total_count;
        if (b.days_count !== a.days_count) return b.days_count - a.days_count;
      }
      return a.word.localeCompare(b.word, 'fi');
    });

  const top = eligible[0];
  if (!top) {
    return { candidate: null, remaining_count: 0 };
  }

  return {
    candidate: {
      word: top.word,
      total_count: top.total_count,
      days_count: top.days_count,
      first_seen: top.first_seen,
      last_seen: top.last_seen,
      affected_puzzles: countAffectedActivePuzzles(top.word, activePuzzles),
      is_likely_inflection: isLikelyInflectedGuess(top.word, new Set()),
    },
    remaining_count: eligible.length,
  };
}

export async function isWordBlocked(db: Kysely<Database>, word: string): Promise<boolean> {
  const row = await db
    .selectFrom('blocked_words')
    .select('id')
    .where('word', '=', word)
    .executeTakeFirst();
  return row !== undefined;
}

export async function getWordDecision(
  db: Kysely<Database>,
  word: string,
): Promise<WordDecision | null> {
  const row = await db
    .selectFrom('word_decisions')
    .select('decision')
    .where('word', '=', word)
    .executeTakeFirst();
  return row?.decision ?? null;
}

export async function upsertWordDecision(
  db: Kysely<Database>,
  word: string,
  decision: WordDecision,
): Promise<void> {
  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
  await db
    .insertInto('word_decisions')
    .values({ word, decision, decided_at: now })
    .onConflict((oc) => oc.column('word').doUpdateSet({ decision, decided_at: now }))
    .execute();
}

export async function listWordDecisions(
  db: Kysely<Database>,
  decision?: WordDecision,
): Promise<AdminWordReviewDecisionItem[]> {
  let q = db
    .selectFrom('word_decisions')
    .select(['word', 'decision', 'decided_at'])
    .orderBy('decided_at', 'desc')
    .orderBy('word', 'asc');
  if (decision) {
    q = q.where('decision', '=', decision);
  }
  const rows = await q.execute();
  return rows.map((r) => ({
    word: r.word,
    decision: r.decision,
    decided_at: r.decided_at,
  }));
}

export async function deleteWordDecision(
  db: Kysely<Database>,
  word: string,
): Promise<WordDecision | null> {
  const deleted = await db
    .deleteFrom('word_decisions')
    .where('word', '=', word)
    .returning('decision')
    .executeTakeFirst();
  return deleted?.decision ?? null;
}
