import { getHelsinkiDateString } from '@sanakenno/shared';
import argon2 from 'argon2';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAdminUser } from '../../packages/server/src/features/admin-auth/admin-auth.queries.js';
import { resetLoginRateLimit } from '../../packages/server/src/features/admin-auth/admin-auth.routes.js';
import { addDaysToIsoDate } from '../../packages/server/src/features/puzzle/puzzle-rotation.js';
import {
  computePuzzle,
  DEFAULT_SEED_WORDS,
  setWordlist,
} from '../../packages/server/src/features/puzzle/wordlist.js';
import { createTestHarness } from '../../packages/server/src/testing.js';

describe('Admin Puzzle Freeze Guards, Block Normalization & Saved Variations (Spec 70)', () => {
  let harness: Awaited<ReturnType<typeof createTestHarness>>;
  let sessionCookie: string;
  let csrfToken: string;

  beforeEach(async () => {
    resetLoginRateLimit();
    harness = await createTestHarness();
    setWordlist(DEFAULT_SEED_WORDS);

    const hash = await argon2.hash('freeze-guard-secret');
    await createAdminUser(harness.db, 'admin', hash);

    const today = getHelsinkiDateString();
    const yesterday = addDaysToIsoDate(today, -1);

    // epoch = yesterday -> slot 1 is past (frozen_at set), slot 2 is today (schedule-reached, frozen_at null),
    // slots 3 & 4 are strictly future (unfrozen).
    const c1 = computePuzzle('a,e,i,k,l,n,s', 'a');
    const c2 = computePuzzle('e,h,i,k,n,o,s', 'n');
    const c3 = computePuzzle('a,e,i,k,l,n,s', 'k');
    const c4 = computePuzzle('e,h,l,m,o,r,u', 'e');

    await harness.db
      .insertInto('puzzles')
      .values([
        {
          slot: 1,
          letters: 'a,e,i,k,l,n,s',
          center: 'a',
          is_active: 1,
          frozen_at: yesterday,
          max_score: c1.max_score,
          word_count: c1.hint_data.word_count,
          pangram_count: c1.hint_data.pangram_count,
          computed_data: JSON.stringify(c1),
        },
        {
          slot: 2,
          letters: 'e,h,i,k,n,o,s',
          center: 'n',
          is_active: 1,
          frozen_at: null,
          max_score: c2.max_score,
          word_count: c2.hint_data.word_count,
          pangram_count: c2.hint_data.pangram_count,
          computed_data: JSON.stringify(c2),
        },
        {
          slot: 3,
          letters: 'a,e,i,k,l,n,s',
          center: 'k',
          is_active: 1,
          frozen_at: null,
          max_score: c3.max_score,
          word_count: c3.hint_data.word_count,
          pangram_count: c3.hint_data.pangram_count,
          computed_data: JSON.stringify(c3),
        },
        {
          slot: 4,
          letters: 'e,h,l,m,o,r,u',
          center: 'e',
          is_active: 1,
          frozen_at: null,
          max_score: c4.max_score,
          word_count: c4.hint_data.word_count,
          pangram_count: c4.hint_data.pangram_count,
          computed_data: JSON.stringify(c4),
        },
      ])
      .execute();

    await harness.db.insertInto('config').values({ key: 'epoch_date', value: yesterday }).execute();

    const loginRes = await harness.client.api.auth.login.$post({
      json: { username: 'admin', password: 'freeze-guard-secret' },
    });
    expect(loginRes.status).toBe(200);
    sessionCookie = loginRes.headers.get('set-cookie')?.split(';')[0] ?? '';
    csrfToken = ((await loginRes.json()) as { csrfToken: string }).csrfToken;
  });

  afterEach(async () => {
    resetLoginRateLimit();
    await harness.destroy();
  });

  function adminHeaders() {
    return {
      Cookie: sessionCookie,
      'X-CSRF-Token': csrfToken,
    };
  }

  it('rejects DELETE, swap, overwrite, and center-change with 409 on both explicitly frozen and today-reached puzzles', async () => {
    for (const frozenSlot of [1, 2]) {
      const delRes = await harness.client.api.admin.puzzle[':slot'].$delete(
        { param: { slot: String(frozenSlot) } },
        { headers: adminHeaders() },
      );
      expect(delRes.status, `DELETE slot ${frozenSlot}`).toBe(409);

      const swapARes = await harness.client.api.admin.puzzle.swap.$post(
        { json: { slotA: frozenSlot, slotB: 3 } },
        { headers: adminHeaders() },
      );
      expect(swapARes.status, `SWAP slotA=${frozenSlot}`).toBe(409);

      const swapBRes = await harness.client.api.admin.puzzle.swap.$post(
        { json: { slotA: 3, slotB: frozenSlot } },
        { headers: adminHeaders() },
      );
      expect(swapBRes.status, `SWAP slotB=${frozenSlot}`).toBe(409);

      const overwriteRes = await harness.client.api.admin.puzzle.$post(
        { json: { slot: frozenSlot, letters: 'a,i,o,p,r,s,t', center: 'a', force: true } },
        { headers: adminHeaders() },
      );
      expect(overwriteRes.status, `POST overwrite slot ${frozenSlot}`).toBe(409);

      const centerRes = await harness.client.api.admin.puzzle.center.$post(
        { json: { slot: frozenSlot, center: 'e' } },
        { headers: adminHeaders() },
      );
      expect(centerRes.status, `POST center slot ${frozenSlot}`).toBe(409);
    }

    // Verify frozen slot 1 & 2 rows were never modified
    const rows = await harness.db
      .selectFrom('puzzles')
      .select(['slot', 'center', 'is_active'])
      .where('slot', 'in', [1, 2])
      .orderBy('slot', 'asc')
      .execute();
    expect(rows).toEqual([
      { slot: 1, center: 'a', is_active: 1 },
      { slot: 2, center: 'n', is_active: 1 },
    ]);

    // Unfrozen future slots 3 & 4 remain mutable
    const okSwap = await harness.client.api.admin.puzzle.swap.$post(
      { json: { slotA: 3, slotB: 4 } },
      { headers: adminHeaders() },
    );
    expect(okSwap.status).toBe(200);
  });

  it('rejects reactivating a soft-deleted slot or creating an explicit slot earlier than maxFrozenSlot with 409, while allowing reactivation after maxFrozenSlot', async () => {
    const today = getHelsinkiDateString();
    const yesterday = addDaysToIsoDate(today, -1);

    await harness.db.deleteFrom('puzzles').execute();
    await harness.db
      .insertInto('puzzles')
      .values([
        { slot: 1, letters: 'a,i,o,p,r,s,t', center: 'a', is_active: 0, frozen_at: null },
        { slot: 2, letters: 'a,e,i,k,l,n,s', center: 'a', is_active: 1, frozen_at: yesterday },
        { slot: 4, letters: 'e,h,i,k,n,o,s', center: 'n', is_active: 1, frozen_at: null },
        { slot: 5, letters: 'e,h,l,m,o,r,u', center: 'e', is_active: 0, frozen_at: null },
      ])
      .execute();
    // epoch = yesterday with active slots [2, 4] -> slot 2 is past (frozen), slot 4 is today (frozen) -> maxFrozenSlot = 4
    await harness.db
      .updateTable('config')
      .set({ value: yesterday })
      .where('key', '=', 'epoch_date')
      .execute();

    // Reactivating soft-deleted slot 1 (< 4) -> 409
    const reactivateBefore = await harness.client.api.admin.puzzle.$post(
      { json: { slot: 1, letters: 'a,i,o,p,r,s,t', center: 'a', force: true } },
      { headers: adminHeaders() },
    );
    expect(reactivateBefore.status).toBe(409);

    // Inserting brand-new explicit slot 3 (< 4) -> 409
    const insertBefore = await harness.client.api.admin.puzzle.$post(
      { json: { slot: 3, letters: 'a,i,o,p,r,s,t', center: 'i', force: true } },
      { headers: adminHeaders() },
    );
    expect(insertBefore.status).toBe(409);

    // Reactivating soft-deleted slot 5 (> 4) -> 200
    const reactivateAfter = await harness.client.api.admin.puzzle.$post(
      { json: { slot: 5, letters: 'e,h,l,m,o,r,u', center: 'e', force: true } },
      { headers: adminHeaders() },
    );
    expect(reactivateAfter.status).toBe(200);
    const row5 = await harness.db
      .selectFrom('puzzles')
      .select('is_active')
      .where('slot', '=', 5)
      .executeTakeFirstOrThrow();
    expect(row5.is_active).toBe(1);
  });

  it('keeps a post-wrap newly appended unfrozen puzzle mutable when it is not today’s slot', async () => {
    const today = getHelsinkiDateString();
    const tenDaysAgo = addDaysToIsoDate(today, -10);

    await harness.db.deleteFrom('puzzles').execute();
    await harness.db
      .insertInto('puzzles')
      .values([
        {
          slot: 1,
          letters: 'a,e,i,k,l,n,s',
          center: 'a',
          is_active: 1,
          frozen_at: tenDaysAgo,
          created_at: `${tenDaysAgo} 08:00:00`,
        },
        {
          slot: 2,
          letters: 'e,h,i,k,n,o,s',
          center: 'n',
          is_active: 1,
          frozen_at: addDaysToIsoDate(tenDaysAgo, 1),
          created_at: `${tenDaysAgo} 08:00:00`,
        },
      ])
      .execute();
    await harness.db
      .updateTable('config')
      .set({ value: tenDaysAgo })
      .where('key', '=', 'epoch_date')
      .execute();

    // Append slot 3 after cycle wrap (activeSlots = [1, 2, 3], daysSinceEpoch = 10 -> 10 % 3 = 1 -> todaySlot = 2, NOT 3)
    const createRes = await harness.client.api.admin.puzzle.$post(
      { json: { letters: 'a,i,o,p,r,s,t', center: 'a' } },
      { headers: adminHeaders() },
    );
    expect(createRes.status).toBe(200);
    const created = (await createRes.json()) as { slot: number };
    expect(created.slot).toBe(3);

    const varRes = await harness.client.api.admin.puzzle.variations.$get(
      { query: { slot: '3' } },
      { headers: adminHeaders() },
    );
    expect(varRes.status).toBe(200);
    const varBody = (await varRes.json()) as unknown as { is_frozen: boolean };
    expect(varBody.is_frozen).toBe(false);

    // Player endpoints must reject the newly appended post-wrap future slot with 403 and keep frozen_at NULL
    const playerSlotRes = await harness.client.api.puzzle[':number'].$get({
      param: { number: '3' },
    });
    expect(playerSlotRes.status).toBe(403);

    const playerWordsRes = await harness.client.api.puzzle[':number'].words.$get({
      param: { number: '3' },
    });
    expect(playerWordsRes.status).toBe(403);

    const slot3AfterPlayer = await harness.db
      .selectFrom('puzzles')
      .select('frozen_at')
      .where('slot', '=', 3)
      .executeTakeFirstOrThrow();
    expect(slot3AfterPlayer.frozen_at).toBeNull();

    // Mutating and deleting the newly appended post-wrap slot succeeds
    const centerRes = await harness.client.api.admin.puzzle.center.$post(
      { json: { slot: 3, center: 'i' } },
      { headers: adminHeaders() },
    );
    expect(centerRes.status).toBe(200);

    // When a post-wrap newly appended slot airs as today (daysSinceEpoch = 11 -> 11 % 3 = 2 -> slot 3),
    // GET /api/puzzle stamps frozen_at with today (not Cycle 1 firstCycleAirDate)
    await harness.db
      .updateTable('config')
      .set({ value: addDaysToIsoDate(today, -11) })
      .where('key', '=', 'epoch_date')
      .execute();

    const todayRes = await harness.client.api.puzzle.$get();
    expect(todayRes.status).toBe(200);
    if (todayRes.status !== 200) throw new Error('Expected 200');
    const todayBody = await todayRes.json();
    expect(todayBody.puzzle_number).toBe(3);

    const slot3AfterAiring = await harness.db
      .selectFrom('puzzles')
      .select('frozen_at')
      .where('slot', '=', 3)
      .executeTakeFirstOrThrow();
    expect(slot3AfterAiring.frozen_at).toBe(today);

    // Now that slot 3 has aired and been stamped frozen_at = today, deleting it is rejected with 409
    const delFrozenRes = await harness.client.api.admin.puzzle[':slot'].$delete(
      { param: { slot: '3' } },
      { headers: adminHeaders() },
    );
    expect(delFrozenRes.status).toBe(409);

    // And before airing (on a future day), a newly appended slot 4 can still be deleted cleanly
    const create4Res = await harness.client.api.admin.puzzle.$post(
      { json: { letters: 'a,e,i,k,l,n,s', center: 's', force: true } },
      { headers: adminHeaders() },
    );
    expect(create4Res.status).toBe(200);
    const created4 = (await create4Res.json()) as { slot: number };
    // activeSlots = [1, 2, 3, 4], daysSinceEpoch = 11 -> 11 % 4 = 3 -> todaySlot = 4! So shift epoch to -10 (10 % 4 = 2 -> todaySlot = 3, slot 4 future)
    await harness.db
      .updateTable('config')
      .set({ value: tenDaysAgo })
      .where('key', '=', 'epoch_date')
      .execute();
    const delRes = await harness.client.api.admin.puzzle[':slot'].$delete(
      { param: { slot: String(created4.slot) } },
      { headers: adminHeaders() },
    );
    expect(delRes.status).toBe(200);
  });

  it('normalizes hyphenated words on POST /api/admin/block and removes conflicting accepted rows in word_decisions', async () => {
    await harness.db
      .insertInto('word_decisions')
      .values([
        { word: 'paloovi', decision: 'accepted', decided_at: '2026-12-01 10:00:00' },
        { word: 'muusana', decision: 'rejected', decided_at: '2026-12-01 10:00:00' },
      ])
      .execute();

    const blockRes = await harness.client.api.admin.block.$post(
      { json: { word: '  Palo-Ovi ' } },
      { headers: adminHeaders() },
    );
    expect(blockRes.status).toBe(200);
    const body = (await blockRes.json()) as { status: string; word: string };
    expect(body.status).toBe('blocked');
    expect(body.word).toBe('paloovi');

    const blockedRow = await harness.db
      .selectFrom('blocked_words')
      .select('word')
      .where('word', '=', 'paloovi')
      .executeTakeFirst();
    expect(blockedRow?.word).toBe('paloovi');

    const decisions = await harness.db
      .selectFrom('word_decisions')
      .select(['word', 'decision'])
      .execute();
    expect(decisions).toEqual([{ word: 'muusana', decision: 'rejected' }]);

    // Normalized duplicate is rejected with 409
    const dupRes = await harness.client.api.admin.block.$post(
      { json: { word: 'paloovi' } },
      { headers: adminHeaders() },
    );
    expect(dupRes.status).toBe(409);
  });

  it('returns precomputed saved_words and saved_max_score from GET /api/admin/puzzle/variations for both frozen and unfrozen saved puzzles', async () => {
    const frozenRes = await harness.client.api.admin.puzzle.variations.$get(
      { query: { slot: '1' } },
      { headers: adminHeaders() },
    );
    expect(frozenRes.status).toBe(200);
    const frozenData = (await frozenRes.json()) as unknown as {
      is_frozen: boolean;
      saved_words: string[];
      saved_max_score: number;
      frozen_words?: string[];
      frozen_max_score?: number;
    };
    expect(frozenData.is_frozen).toBe(true);
    expect(frozenData.saved_words).toContain('kana');
    expect(frozenData.saved_max_score).toBeGreaterThan(0);
    expect(frozenData.frozen_words).toEqual(frozenData.saved_words);
    expect(frozenData.frozen_max_score).toBe(frozenData.saved_max_score);

    const unfrozenRes = await harness.client.api.admin.puzzle.variations.$get(
      { query: { slot: '3' } },
      { headers: adminHeaders() },
    );
    expect(unfrozenRes.status).toBe(200);
    const unfrozenData = (await unfrozenRes.json()) as unknown as {
      is_frozen: boolean;
      saved_words: string[];
      saved_max_score: number;
      frozen_words?: string[];
    };
    expect(unfrozenData.is_frozen).toBe(false);
    expect(unfrozenData.saved_words).toContain('kana');
    expect(unfrozenData.saved_max_score).toBeGreaterThan(0);
    expect(unfrozenData.frozen_words).toBeUndefined();
  });
});
