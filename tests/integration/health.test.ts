import { APP_VERSION, getHelsinkiDateString, HealthResponseSchema } from '@sanakenno/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addDaysToIsoDate } from '../../packages/server/src/features/puzzle/puzzle-rotation.js';
import { createTestHarness } from '../../packages/server/src/testing.js';

describe('GET /api/health (Kysely + Hono RPC integration)', () => {
  let harness: Awaited<ReturnType<typeof createTestHarness>>;

  beforeEach(async () => {
    harness = await createTestHarness();
  });

  afterEach(async () => {
    await harness.destroy();
  });

  it('returns 0 active puzzles on an empty database', async () => {
    const res = await harness.client.api.health.$get();
    expect(res.status).toBe(200);

    const body = HealthResponseSchema.parse(await res.json());
    expect(body).toEqual({
      status: 'ok',
      engine: 'kysely-sqlite',
      version: APP_VERSION,
      total_puzzles: 0,
      days_remaining: 0,
      timezone: 'Europe/Helsinki',
    });
  });

  it('counts only active (is_active = 1) puzzles and reports 0 days_remaining after cycle wrap-around', async () => {
    await harness.seed();
    await harness.db
      .insertInto('puzzles')
      .values({
        slot: 3,
        letters: 'a,i,o,p,r,s,t',
        center: 'a',
        is_active: 0,
      })
      .execute();

    const res = await harness.client.api.health.$get();
    const body = await res.json();

    expect(body.version).toBe(APP_VERSION);
    expect(body.total_puzzles).toBe(2);
    // Default seed epoch is 2026-01-01 with 2 puzzles -> wrapped past Cycle 1
    expect(body.days_remaining).toBe(0);
  });

  it('counts down days_remaining in an active cycle and returns 0 once daysSinceEpoch >= totalActive', async () => {
    await harness.seed();
    const today = getHelsinkiDateString();

    const setEpochAndFetch = async (epochDate: string) => {
      await harness.db
        .updateTable('config')
        .set({ value: epochDate })
        .where('key', '=', 'epoch_date')
        .execute();
      const res = await harness.client.api.health.$get();
      expect(res.status).toBe(200);
      return HealthResponseSchema.parse(await res.json());
    };

    // Pre-epoch: all 2 active puzzles remain
    expect((await setEpochAndFetch(addDaysToIsoDate(today, 3))).days_remaining).toBe(2);
    // Day 0 (epoch === today): 2 days remain (today + tomorrow)
    expect((await setEpochAndFetch(today)).days_remaining).toBe(2);
    // Day 1 (last fresh day): 1 day remains
    expect((await setEpochAndFetch(addDaysToIsoDate(today, -1))).days_remaining).toBe(1);
    // Day 2 (exact wrap, daysSinceEpoch === totalActive): 0 days remain
    expect((await setEpochAndFetch(addDaysToIsoDate(today, -2))).days_remaining).toBe(0);
    // Day 10 (well past wrap): stays 0 instead of resetting
    expect((await setEpochAndFetch(addDaysToIsoDate(today, -10))).days_remaining).toBe(0);
  });
});
