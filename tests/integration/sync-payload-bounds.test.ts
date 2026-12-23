import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_SEED_WORDS,
  setWordlist,
} from '../../packages/server/src/features/puzzle/wordlist.js';
import { createTestHarness } from '../../packages/server/src/testing.js';

describe('Player Sync Payload Bounds & Legacy Hint Compatibility (Spec 67)', () => {
  let harness: Awaited<ReturnType<typeof createTestHarness>>;

  beforeEach(async () => {
    setWordlist(DEFAULT_SEED_WORDS);
    harness = await createTestHarness();
    await harness.db
      .insertInto('puzzles')
      .values([{ slot: 1, letters: 'a,e,i,k,l,n,s', center: 'a', is_active: 1 }])
      .execute();
  });

  afterEach(async () => {
    setWordlist(DEFAULT_SEED_WORDS);
    await harness.destroy();
  });

  it('rejects oversized found_words (> 2000), word length (> 32), and hints_unlocked (> 20) on POST /api/player/sync/progress with 400', async () => {
    const initRes = await harness.client.api.player.auth.init.$post();
    const { token } = (await initRes.json()) as { token: string };
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };

    const basePayload = {
      puzzle_number: 1,
      date: '2026-12-23',
      found_words: ['kana'],
      score: 1,
      hints_unlocked: ['grid', 'summary', 'tier1'],
      started_at: 1000,
      total_paused_ms: 0,
      score_before_hints: 1,
      max_score: 39,
    };

    // Valid payload with legacy + current hint IDs succeeds
    const okRes = await harness.app.request('/api/player/sync/progress', {
      method: 'POST',
      headers,
      body: JSON.stringify(basePayload),
    });
    expect(okRes.status).toBe(200);

    // > 2000 found_words rejected
    const tooManyWordsRes = await harness.app.request('/api/player/sync/progress', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        ...basePayload,
        found_words: Array.from({ length: 2001 }, () => 'kana'),
      }),
    });
    expect(tooManyWordsRes.status).toBe(400);

    // Single word > 32 chars rejected
    const tooLongWordRes = await harness.app.request('/api/player/sync/progress', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        ...basePayload,
        found_words: ['a'.repeat(33)],
      }),
    });
    expect(tooLongWordRes.status).toBe(400);

    // > 20 hints_unlocked rejected
    const tooManyHintsRes = await harness.app.request('/api/player/sync/progress', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        ...basePayload,
        hints_unlocked: Array.from({ length: 21 }, (_, i) => `hint_${i}`),
      }),
    });
    expect(tooManyHintsRes.status).toBe(400);
  });

  it('rejects oversized stats.records (> 5000) and puzzle_states (> 5000) on POST /api/player/auth/transfer/use with 400', async () => {
    const initRes = await harness.client.api.player.auth.init.$post();
    const { player_key } = (await initRes.json()) as { player_key: string };

    const oversizedRecords = Array.from({ length: 5001 }, (_, i) => ({
      puzzle_number: i + 1,
      date: '2026-12-23',
      best_rank: 'Hyvä alku',
      best_score: 1,
    }));

    const recordsRes = await harness.app.request('/api/player/auth/transfer/use', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: player_key,
        stats: { records: oversizedRecords },
      }),
    });
    expect(recordsRes.status).toBe(400);

    const oversizedStates = Array.from({ length: 5001 }, (_, i) => ({
      puzzle_number: i + 1,
      found_words: ['kana'],
    }));

    const statesRes = await harness.app.request('/api/player/auth/transfer/use', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: player_key,
        puzzle_states: oversizedStates,
      }),
    });
    expect(statesRes.status).toBe(400);
  });
});
