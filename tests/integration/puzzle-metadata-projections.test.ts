import argon2 from 'argon2';
import { getHelsinkiDateString } from '@sanakenno/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../packages/server/src/app.js';
import { createAdminUser } from '../../packages/server/src/features/admin-auth/admin-auth.queries.js';
import { resetLoginRateLimit } from '../../packages/server/src/features/admin-auth/admin-auth.routes.js';
import { addDaysToIsoDate } from '../../packages/server/src/features/puzzle/puzzle-rotation.js';
import {
  computePuzzle,
  DEFAULT_SEED_WORDS,
  setWordlist,
} from '../../packages/server/src/features/puzzle/wordlist.js';
import { createTestHarness } from '../../packages/server/src/testing.js';

describe('Puzzle Scalar Metadata & Covered Projections (Spec 50 integration)', () => {
  let harness: Awaited<ReturnType<typeof createTestHarness>>;
  let sessionCookie: string;
  let csrfToken: string;

  beforeEach(async () => {
    resetLoginRateLimit();
    setWordlist(DEFAULT_SEED_WORDS);
    harness = await createTestHarness();

    const hash = await argon2.hash('admin-projections-secret');
    await createAdminUser(harness.db, 'admin', hash);

    await harness.db
      .insertInto('config')
      .values({ key: 'epoch_date', value: '2026-01-01' })
      .execute();

    const loginRes = await harness.client.api.auth.login.$post({
      json: { username: 'admin', password: 'admin-projections-secret' },
    });
    expect(loginRes.status).toBe(200);
    sessionCookie = loginRes.headers.get('set-cookie')?.split(';')[0] ?? '';
    csrfToken = ((await loginRes.json()) as { csrfToken: string }).csrfToken;
  });

  afterEach(async () => {
    resetLoginRateLimit();
    setWordlist(DEFAULT_SEED_WORDS);
    await harness.destroy();
  });

  function adminHeaders() {
    return {
      Cookie: sessionCookie,
      'X-CSRF-Token': csrfToken,
      'Content-Type': 'application/json',
    };
  }

  it('serves GET /api/archive?all=true and GET /api/admin/schedule directly from scalar columns without reading computed_data or wordlist, and lazily backfills NULL counts', async () => {
    await harness.db
      .insertInto('puzzles')
      .values([
        {
          slot: 1,
          letters: 'a,e,i,k,l,n,s',
          center: 'a',
          is_active: 1,
          max_score: 77,
          word_count: 19,
          pangram_count: 2,
          computed_data: '{"minimal":true}',
        },
        {
          slot: 2,
          letters: 'e,h,i,k,n,o,s',
          center: 'n',
          is_active: 1,
          max_score: 45,
          word_count: 12,
          pangram_count: 0,
          computed_data: 'not-even-json',
        },
      ])
      .execute();

    // Clear wordlist to prove zero computePuzzle fallback when scalar columns are populated
    setWordlist([]);

    const archiveRes = await harness.client.api.archive.$get({ query: { all: 'true' } });
    expect(archiveRes.status).toBe(200);
    const archiveEntries = (await archiveRes.json()) as Array<{
      puzzle_number: number;
      max_score: number;
      word_count: number;
    }>;
    const arch1 = archiveEntries.find((e) => e.puzzle_number === 1);
    const arch2 = archiveEntries.find((e) => e.puzzle_number === 2);
    expect(arch1).toMatchObject({ max_score: 77, word_count: 19 });
    expect(arch2).toMatchObject({ max_score: 45, word_count: 12 });

    const todayStr = getHelsinkiDateString();
    const schedRes = await harness.app.request(`/api/admin/schedule?start=2026-01-01&days=2`, {
      headers: adminHeaders(),
    });
    expect(schedRes.status).toBe(200);
    const schedBody = (await schedRes.json()) as {
      schedule: Array<{
        slot: number;
        max_score: number;
        word_count: number;
        pangram_count: number;
      }>;
    };
    expect(schedBody.schedule[0]).toMatchObject({
      slot: 1,
      max_score: 77,
      word_count: 19,
      pangram_count: 2,
    });
    // Legitimate 0 pangram_count must be preserved (never treated as falsy/missing)
    expect(schedBody.schedule[1]).toMatchObject({
      slot: 2,
      max_score: 45,
      word_count: 12,
      pangram_count: 0,
    });

    // Now test lazy 4-column backfill when word_count is NULL on both archive and schedule
    setWordlist(DEFAULT_SEED_WORDS);
    const expectedP1 = computePuzzle('a,e,i,k,l,n,s', 'a', []);
    const expectedP2 = computePuzzle('e,h,i,k,n,o,s', 'n', []);

    await harness.db
      .updateTable('puzzles')
      .set({ max_score: null, word_count: null, pangram_count: null, computed_data: null })
      .execute();

    // Slot 1 backfilled via GET /api/admin/schedule?start=2026-01-01&days=1
    const lazySched = await harness.app.request(`/api/admin/schedule?start=2026-01-01&days=1`, {
      headers: adminHeaders(),
    });
    expect(lazySched.status).toBe(200);
    const row1AfterSched = await harness.db
      .selectFrom('puzzles')
      .select(['max_score', 'word_count', 'pangram_count', 'computed_data'])
      .where('slot', '=', 1)
      .executeTakeFirstOrThrow();
    expect(row1AfterSched.max_score).toBe(expectedP1.max_score);
    expect(row1AfterSched.word_count).toBe(expectedP1.hint_data.word_count);
    expect(row1AfterSched.pangram_count).toBe(expectedP1.hint_data.pangram_count);
    expect(row1AfterSched.computed_data).toBeTruthy();

    // Slot 2 backfilled via GET /api/archive?all=true
    const lazyArchive = await harness.client.api.archive.$get({ query: { all: 'true' } });
    expect(lazyArchive.status).toBe(200);
    expect(todayStr >= '2026-01-02').toBe(true);
    const row2AfterArchive = await harness.db
      .selectFrom('puzzles')
      .select(['max_score', 'word_count', 'pangram_count', 'computed_data'])
      .where('slot', '=', 2)
      .executeTakeFirstOrThrow();
    expect(row2AfterArchive.max_score).toBe(expectedP2.max_score);
    expect(row2AfterArchive.word_count).toBe(expectedP2.hint_data.word_count);
    expect(row2AfterArchive.pangram_count).toBe(expectedP2.hint_data.pangram_count);
    expect(row2AfterArchive.computed_data).toBeTruthy();
  });

  it('keeps word_count and pangram_count atomically synchronized across create, update, center-change, swap, block, and unblock, and preserves inactive-slot neighbours', async () => {
    // Keep all created test slots strictly future (unfrozen) while exercising mutable metadata sync
    await harness.db
      .updateTable('config')
      .set({ value: addDaysToIsoDate(getHelsinkiDateString(), 1) })
      .where('key', '=', 'epoch_date')
      .execute();

    // 1. Create slot 0 and slot 1
    const createA = await harness.app.request('/api/admin/puzzle', {
      method: 'POST',
      headers: adminHeaders(),
      body: JSON.stringify({ letters: 'a,e,i,k,l,n,s', center: 'a' }),
    });
    expect(createA.status).toBe(200);
    const slotA = ((await createA.json()) as { slot: number }).slot;

    const createB = await harness.app.request('/api/admin/puzzle', {
      method: 'POST',
      headers: adminHeaders(),
      body: JSON.stringify({ letters: 'e,h,i,k,n,o,s', center: 'n' }),
    });
    expect(createB.status).toBe(200);
    const slotB = ((await createB.json()) as { slot: number }).slot;

    const createC = await harness.app.request('/api/admin/puzzle', {
      method: 'POST',
      headers: adminHeaders(),
      body: JSON.stringify({ letters: 'a,e,i,k,l,n,s', center: 'k', force: true }),
    });
    expect(createC.status).toBe(200);
    const slotC = ((await createC.json()) as { slot: number }).slot;

    const expectedA = computePuzzle('a,e,i,k,l,n,s', 'a', []);
    const expectedB = computePuzzle('e,h,i,k,n,o,s', 'n', []);
    const rowA1 = await harness.db
      .selectFrom('puzzles')
      .select(['word_count', 'pangram_count', 'max_score'])
      .where('slot', '=', slotA)
      .executeTakeFirstOrThrow();
    expect(rowA1).toEqual({
      word_count: expectedA.hint_data.word_count,
      pangram_count: expectedA.hint_data.pangram_count,
      max_score: expectedA.max_score,
    });

    // 2. Swap slotA and slotB -> word_count & pangram_count must swap cleanly
    const swapRes = await harness.app.request('/api/admin/puzzle/swap', {
      method: 'POST',
      headers: adminHeaders(),
      body: JSON.stringify({ slotA, slotB }),
    });
    expect(swapRes.status).toBe(200);
    const rowAAfterSwap = await harness.db
      .selectFrom('puzzles')
      .select(['word_count', 'pangram_count', 'max_score'])
      .where('slot', '=', slotA)
      .executeTakeFirstOrThrow();
    expect(rowAAfterSwap).toEqual({
      word_count: expectedB.hint_data.word_count,
      pangram_count: expectedB.hint_data.pangram_count,
      max_score: expectedB.max_score,
    });

    // 3. Change center on slotB (now holding 'a,e,i,k,l,n,s') from 'a' to 'e'
    const centerRes = await harness.app.request('/api/admin/puzzle/center', {
      method: 'POST',
      headers: adminHeaders(),
      body: JSON.stringify({ slot: slotB, center: 'e' }),
    });
    expect(centerRes.status).toBe(200);
    const expectedCenterE = computePuzzle('a,e,i,k,l,n,s', 'e', []);
    const rowBAfterCenter = await harness.db
      .selectFrom('puzzles')
      .select(['word_count', 'pangram_count', 'max_score'])
      .where('slot', '=', slotB)
      .executeTakeFirstOrThrow();
    expect(rowBAfterCenter).toEqual({
      word_count: expectedCenterE.hint_data.word_count,
      pangram_count: expectedCenterE.hint_data.pangram_count,
      max_score: expectedCenterE.max_score,
    });

    // 4. Block pangram 'kansallinen' -> decrements both word_count and pangram_count on unfrozen future slotC
    const blockRes = await harness.app.request('/api/admin/block', {
      method: 'POST',
      headers: adminHeaders(),
      body: JSON.stringify({ word: 'kansallinen' }),
    });
    expect(blockRes.status).toBe(200);

    const rowCAfterBlock = await harness.db
      .selectFrom('puzzles')
      .select(['word_count', 'pangram_count', 'max_score'])
      .where('slot', '=', slotC)
      .executeTakeFirstOrThrow();
    const expectedCBlocked = computePuzzle('a,e,i,k,l,n,s', 'k', ['kansallinen']);
    expect(rowCAfterBlock).toEqual({
      word_count: expectedCBlocked.hint_data.word_count,
      pangram_count: expectedCBlocked.hint_data.pangram_count,
      max_score: expectedCBlocked.max_score,
    });

    // 5. Unblock 'kansallinen' -> restores word_count and pangram_count
    const blockedRow = await harness.db
      .selectFrom('blocked_words')
      .select('id')
      .where('word', '=', 'kansallinen')
      .executeTakeFirstOrThrow();
    const unblockRes = await harness.app.request(`/api/admin/block/${blockedRow.id}`, {
      method: 'DELETE',
      headers: adminHeaders(),
    });
    expect(unblockRes.status).toBe(200);
    const expectedCUnblocked = computePuzzle('a,e,i,k,l,n,s', 'k', []);
    const rowCAfterUnblock = await harness.db
      .selectFrom('puzzles')
      .select(['word_count', 'pangram_count', 'max_score'])
      .where('slot', '=', slotC)
      .executeTakeFirstOrThrow();
    expect(rowCAfterUnblock).toEqual({
      word_count: expectedCUnblocked.hint_data.word_count,
      pangram_count: expectedCUnblocked.hint_data.pangram_count,
      max_score: expectedCUnblocked.max_score,
    });

    // 6. Soft-delete middle slotB and verify GET /api/admin/puzzle/variations?slot=<slotB> still finds prev=slotA, next=slotC
    const delRes = await harness.app.request(`/api/admin/puzzle/${slotB}`, {
      method: 'DELETE',
      headers: adminHeaders(),
    });
    expect(delRes.status).toBe(200);

    const varRes = await harness.app.request(`/api/admin/puzzle/variations?slot=${slotB}`, {
      headers: adminHeaders(),
    });
    expect(varRes.status).toBe(200);
    const varBody = (await varRes.json()) as {
      is_active: boolean;
      display_number: number | null;
      prev_slot: number | null;
      next_slot: number | null;
    };
    expect(varBody).toMatchObject({
      is_active: false,
      display_number: null,
      prev_slot: slotA,
      next_slot: slotC,
    });
  });

  it('syncs player progress via getPuzzleForSync without querying getActiveSlots, and supports retried player/admin logout', async () => {
    const computed1 = computePuzzle('a,e,i,k,l,n,s', 'a', []);
    await harness.db
      .insertInto('puzzles')
      .values({
        slot: 1,
        letters: 'a,e,i,k,l,n,s',
        center: 'a',
        is_active: 1,
        max_score: computed1.max_score,
        word_count: computed1.hint_data.word_count,
        pangram_count: computed1.hint_data.pangram_count,
        computed_data: JSON.stringify(computed1),
      })
      .execute();

    const initRes = await harness.client.api.player.auth.init.$post();
    expect(initRes.status).toBe(200);
    const { token } = (await initRes.json()) as { token: string };

    const puzzleQueries: string[] = [];
    const spiedDb = harness.db.withPlugin({
      transformQuery: (args) => args.node,
      transformResult: (args) => Promise.resolve(args.result),
    });
    const executor = spiedDb.getExecutor();
    const origExecute = executor.executeQuery.bind(executor);
    executor.executeQuery = async (compiledQuery, queryId) => {
      if (compiledQuery.sql.includes('"puzzles"')) {
        puzzleQueries.push(compiledQuery.sql);
      }
      return origExecute(compiledQuery, queryId);
    };
    const spiedApp = createApp(spiedDb);

    const res = await spiedApp.request('/api/player/sync/progress', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        puzzle_number: 1,
        date: '2026-01-01',
        found_words: ['kana', 'forged'],
        score: 999,
        max_score: computed1.max_score,
        best_rank: 'Hyvä alku',
        hints_unlocked: [],
        hints_used: 0,
        started_at: 1000,
        total_paused_ms: 0,
        elapsed_ms: 500,
        score_before_hints: null,
      }),
    });
    expect(res.status).toBe(200);
    // Only the single-row getPuzzleForSync query is executed (no ORDER BY slot active-slots scan)
    expect(puzzleQueries).toHaveLength(1);
    expect(puzzleQueries[0]).not.toMatch(/order by "slot"/i);

    const logoutPlayerRes = await harness.app.request('/api/player/auth/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(logoutPlayerRes.status).toBe(200);

    const logoutAdminRes = await harness.app.request('/api/auth/logout', {
      method: 'POST',
      headers: adminHeaders(),
    });
    expect(logoutAdminRes.status).toBe(200);
  });

  it('self-heals malformed non-null computed_data even when scalar columns are non-null', async () => {
    await harness.db
      .insertInto('puzzles')
      .values({
        slot: 1,
        letters: 'a,e,i,k,l,n,s',
        center: 'a',
        is_active: 1,
        max_score: 50,
        word_count: 10,
        pangram_count: 1,
        computed_data: '{malformed-json',
      })
      .execute();

    const res = await harness.app.request('/api/puzzle/1');
    expect(res.status).toBe(200);

    const expected = computePuzzle('a,e,i,k,l,n,s', 'a', []);
    const repaired = await harness.db
      .selectFrom('puzzles')
      .select(['max_score', 'word_count', 'pangram_count', 'computed_data'])
      .where('slot', '=', 1)
      .executeTakeFirstOrThrow();

    expect(repaired.max_score).toBe(expected.max_score);
    expect(repaired.word_count).toBe(expected.hint_data.word_count);
    expect(repaired.pangram_count).toBe(expected.hint_data.pangram_count);
    expect(() => JSON.parse(repaired.computed_data!)).not.toThrow();
  });
});
