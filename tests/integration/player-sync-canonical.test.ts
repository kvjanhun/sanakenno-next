import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { StatsRecord, SyncPuzzleState } from '@sanakenno/shared';
import { preloadBulkPuzzleMeta } from '../../packages/server/src/features/player-sync/player-sync.queries.js';
import {
  DEFAULT_SEED_WORDS,
  setWordlist,
} from '../../packages/server/src/features/puzzle/wordlist.js';
import { createTestHarness } from '../../packages/server/src/testing.js';

describe('Canonical Player Sync Progress Response, Hint Allowlist & Monotonic Elapsed Time (Spec 69)', () => {
  let harness: Awaited<ReturnType<typeof createTestHarness>>;

  beforeEach(async () => {
    setWordlist([...DEFAULT_SEED_WORDS, 'aasi', 'kissa', 'kala', 'lakana', 'kansallinen']);
    harness = await createTestHarness();

    await harness.db
      .insertInto('puzzles')
      .values([
        { slot: 1, letters: 'a,e,i,k,l,n,s', center: 'a', is_active: 1 },
        { slot: 2, letters: 'a,e,i,k,l,n,s', center: 'a', is_active: 0 },
      ])
      .execute();
  });

  afterEach(async () => {
    setWordlist(DEFAULT_SEED_WORDS);
    await harness.destroy();
  });

  async function createPlayer() {
    const res = await harness.client.api.player.auth.init.$post();
    expect(res.status).toBe(200);
    return (await res.json()) as { player_key: string; token: string; player_id: number };
  }

  it('returns server-recalculated union state and stats_record, strips unknown hint IDs, and keeps elapsed_ms monotonic without wall-clock inflation', async () => {
    const player = await createPlayer();
    const headers = { Authorization: `Bearer ${player.token}` };
    const twelveHoursAgo = Date.now() - 12 * 60 * 60 * 1000;

    // Device A submits 'kana' with bogus hint IDs and an old wall-clock started_at
    const firstRes = await harness.client.api.player.sync.progress.$post(
      {
        json: {
          puzzle_number: 1,
          date: '2026-04-10',
          found_words: ['kana'],
          score: 1,
          hints_unlocked: ['bogus_hint', '__proto__'],
          started_at: twelveHoursAgo,
          total_paused_ms: 0,
          score_before_hints: 1,
          max_score: 50,
          elapsed_ms: 42_000,
        },
      },
      { headers },
    );
    expect(firstRes.status).toBe(200);
    const firstBody = (await firstRes.json()) as {
      status: string;
      state?: SyncPuzzleState;
      stats_record?: StatsRecord;
    };
    expect(firstBody.status).toBe('synced');
    expect(firstBody.state?.found_words).toEqual(['kana']);
    expect(firstBody.state?.score).toBe(1);
    expect(firstBody.state?.hints_unlocked).toEqual([]);
    expect(firstBody.state?.score_before_hints).toBeNull();
    expect(firstBody.state?.elapsed_ms).toBe(42_000);
    expect(firstBody.stats_record?.elapsed_ms).toBe(42_000);
    expect(firstBody.stats_record?.best_score).toBe(1);

    // Device B pushes 'kansallinen' (pangram = 18 pts) + valid current & legacy hints + smaller elapsed_ms
    const secondRes = await harness.client.api.player.sync.progress.$post(
      {
        json: {
          puzzle_number: 1,
          date: '2026-04-10',
          found_words: ['kansallinen'],
          score: 18,
          hints_unlocked: ['tier1', 'grid', 'unknown_tier99'],
          started_at: twelveHoursAgo,
          total_paused_ms: 0,
          score_before_hints: 18,
          max_score: 50,
          elapsed_ms: 15_000,
        },
      },
      { headers },
    );
    expect(secondRes.status).toBe(200);
    const secondBody = (await secondRes.json()) as {
      status: string;
      state?: SyncPuzzleState;
      stats_record?: StatsRecord;
    };

    // Union of ['kana'] and ['kansallinen'] -> 1 + 18 = 19 pts, allowlisted hints only, monotonic elapsed_ms (42_000)
    expect(secondBody.state?.found_words.sort()).toEqual(['kana', 'kansallinen']);
    expect(secondBody.state?.score).toBe(19);
    expect(secondBody.state?.hints_unlocked.sort()).toEqual(['grid', 'tier1']);
    expect(secondBody.state?.elapsed_ms).toBe(42_000);
    expect(secondBody.stats_record?.best_score).toBe(19);
    expect(secondBody.stats_record?.words_found).toBe(2);
    expect(secondBody.stats_record?.pangrams_found).toBe(1);
    expect(secondBody.stats_record?.elapsed_ms).toBe(42_000);

    // Full sync pull includes elapsed_ms on puzzle_states and respects DB word_count / pangram_count
    const pullRes = await harness.client.api.player.sync.$get({}, { headers });
    expect(pullRes.status).toBe(200);
    const pullBody = (await pullRes.json()) as {
      stats: { records: StatsRecord[] };
      puzzle_states: SyncPuzzleState[];
    };
    expect(pullBody.puzzle_states[0]?.elapsed_ms).toBe(42_000);
    expect(pullBody.stats.records[0]?.best_score).toBe(19);
    expect(pullBody.stats.records[0]?.elapsed_ms).toBe(42_000);
  });

  it('retains soft-deleted puzzle metadata and includes accepted custom extraWords in preloadBulkPuzzleMeta fallback', async () => {
    await harness.db
      .insertInto('word_decisions')
      .values({ word: 'kalske', decision: 'accepted' })
      .execute();

    // Slot 2 has is_active = 0 and computed_data = null -> must still load and include 'kalske'
    const metaMap = await preloadBulkPuzzleMeta(harness.db, undefined, [
      {
        puzzle_number: 2,
        found_words: ['kalske'],
        score: 6,
        hints_unlocked: [],
        started_at: 0,
        total_paused_ms: 0,
        score_before_hints: null,
      },
    ]);
    const meta = metaMap.get(2);
    expect(meta).toBeDefined();
    expect(meta?.allLetters.has('a')).toBe(true);
    expect(meta?.validWords.has('kalske')).toBe(true);
    expect(meta?.validWords.has('kana')).toBe(true);
  });
});
