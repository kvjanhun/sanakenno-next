import { getHelsinkiDateString } from '@sanakenno/shared';
import { APP_VERSION } from '@sanakenno/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../packages/server/src/app.js';
import {
  getActiveSlots,
  getDaysRemainingInCycle,
  getDisplayNumber,
  getFullPuzzleForDate,
  getSlotByDisplayNumber,
  nextFreeSlot,
  totalPuzzles,
} from '../../packages/server/src/features/puzzle/puzzle.queries.js';
import {
  DEFAULT_SEED_WORDS,
  setWordlist,
} from '../../packages/server/src/features/puzzle/wordlist.js';
import { createTestHarness } from '../../packages/server/src/testing.js';

describe('Daily Puzzle & Archive RPC (Kysely + Hono integration)', () => {
  let harness: Awaited<ReturnType<typeof createTestHarness>>;

  beforeEach(async () => {
    vi.useFakeTimers();
    // Fix time to 2026-01-03 12:00:00 Europe/Helsinki (UTC+2)
    vi.setSystemTime(new Date('2026-01-03T10:00:00Z'));

    harness = await createTestHarness();
    setWordlist(DEFAULT_SEED_WORDS);

    await harness.db
      .insertInto('puzzles')
      .values([
        { slot: 1, letters: 'a,e,i,k,l,n,s', center: 'a', is_active: 1 },
        { slot: 2, letters: 'e,h,i,k,n,o,s', center: 'n', is_active: 1 },
        { slot: 3, letters: 'a,e,i,k,l,n,s', center: 'k', is_active: 1 },
        { slot: 4, letters: 'e,h,i,k,n,o,s', center: 'k', is_active: 1 },
      ])
      .execute();

    await harness.db
      .insertInto('config')
      .values({ key: 'epoch_date', value: '2026-01-01' })
      .execute();
  });

  afterEach(async () => {
    vi.useRealTimers();
    await harness.destroy();
  });

  describe('slot vs display_number separation across soft-deleted gaps', () => {
    it('closes display_number gaps when a puzzle slot is soft-deleted and preserves permanent slot keys', async () => {
      // Soft-delete slot 2
      await harness.db.updateTable('puzzles').set({ is_active: 0 }).where('slot', '=', 2).execute();
      // Also soft-delete highest slot 4 to verify nextFreeSlot never reuses it
      await harness.db.updateTable('puzzles').set({ is_active: 0 }).where('slot', '=', 4).execute();

      expect(await getActiveSlots(harness.db)).toEqual([1, 3]);
      expect(await totalPuzzles(harness.db)).toBe(2);
      expect(await nextFreeSlot(harness.db)).toBe(5);

      expect(await getDisplayNumber(harness.db, 1)).toBe(1);
      expect(await getDisplayNumber(harness.db, 2)).toBeNull();
      expect(await getDisplayNumber(harness.db, 3)).toBe(2);
      expect(await getDisplayNumber(harness.db, 4)).toBeNull();

      expect(await getSlotByDisplayNumber(harness.db, 1)).toBe(1);
      expect(await getSlotByDisplayNumber(harness.db, 2)).toBe(3);
      expect(await getSlotByDisplayNumber(harness.db, 3)).toBeNull();

      // GET /api/puzzle/3 returns permanent puzzle_number = 3 but display_number = 2
      const resSlot3 = await harness.client.api.puzzle[':number'].$get({
        param: { number: '3' },
      });
      expect(resSlot3.status).toBe(200);
      if (resSlot3.status !== 200) throw new Error('Expected 200');
      const bodySlot3 = await resSlot3.json();
      expect(bodySlot3.puzzle_number).toBe(3);
      expect(bodySlot3.display_number).toBe(2);
      expect(bodySlot3.total_puzzles).toBe(2);

      // Soft-deleted slot 2 returns 404
      const resSlot2 = await harness.client.api.puzzle[':number'].$get({
        param: { number: '2' },
      });
      expect(resSlot2.status).toBe(404);
    });
  });

  describe('Europe/Helsinki date rotation & ?date= query handling', () => {
    it('rotates sequentially across active slots and skips soft-deleted slots without duplicate days', async () => {
      // Soft-delete slot 2 so active slots are [1, 3, 4]
      await harness.db.updateTable('puzzles').set({ is_active: 0 }).where('slot', '=', 2).execute();

      // epoch 2026-01-01 -> index 0 -> slot 1 (display 1)
      // 2026-01-02 -> index 1 -> slot 3 (display 2)
      // 2026-01-03 (today) -> index 2 -> slot 4 (display 3)
      const p1 = await getFullPuzzleForDate(harness.db, '2026-01-01');
      const p2 = await getFullPuzzleForDate(harness.db, '2026-01-02');
      const p3 = await getFullPuzzleForDate(harness.db, '2026-01-03');
      // 2025-12-31 (1 day before epoch) wraps to last active slot 4
      const pPrev = await getFullPuzzleForDate(harness.db, '2025-12-31');

      expect(p1?.slot).toBe(1);
      expect(p1?.display_number).toBe(1);
      expect(p2?.slot).toBe(3);
      expect(p2?.display_number).toBe(2);
      expect(p3?.slot).toBe(4);
      expect(p3?.display_number).toBe(3);
      expect(pPrev?.slot).toBe(4);
    });

    it('serves today puzzle by default, honors valid past ?date=, and rejects future or malformed dates', async () => {
      expect(getHelsinkiDateString()).toBe('2026-01-03');

      const todayRes = await harness.client.api.puzzle.$get();
      expect(todayRes.status).toBe(200);
      if (todayRes.status !== 200) throw new Error('Expected 200');
      const todayBody = await todayRes.json();
      expect(todayBody.puzzle_number).toBe(3);

      const pastRes = await harness.app.request('/api/puzzle?date=2026-01-01');
      expect(pastRes.status).toBe(200);
      const pastBody = (await pastRes.json()) as { puzzle_number: number };
      expect(pastBody.puzzle_number).toBe(1);

      const futureRes = await harness.app.request('/api/puzzle?date=2026-01-04');
      expect(futureRes.status).toBe(400);

      const invalidRes = await harness.app.request('/api/puzzle?date=2026-02-31');
      expect(invalidRes.status).toBe(400);
    });

    it('computes days_remaining in GET /api/health from cycle position rather than slot numbers', async () => {
      // Soft-delete slot 2 -> active slots are [1, 3, 4] (3 active puzzles)
      await harness.db.updateTable('puzzles').set({ is_active: 0 }).where('slot', '=', 2).execute();

      // Today is 2026-01-03 -> day 2 -> index 2 (slot 4, last active puzzle in cycle) -> 1 day remaining
      expect(await getDaysRemainingInCycle(harness.db, '2026-01-03')).toBe(1);
      const healthLastDay = await (await harness.client.api.health.$get()).json();
      expect(healthLastDay.days_remaining).toBe(1);
      expect(healthLastDay.total_puzzles).toBe(3);

      // Advance to rollover day 2026-01-04 (daysSinceEpoch === totalActive) -> 0 fresh days remaining
      vi.setSystemTime(new Date('2026-01-04T10:00:00Z'));
      let healthQueries = 0;
      const countedDb = harness.db.withPlugin({
        transformQuery(args) {
          healthQueries += 1;
          return args.node;
        },
        transformResult: (args) => Promise.resolve(args.result),
      });
      const countedApp = createApp(countedDb);
      const healthRolloverRes = await countedApp.request('/api/health');
      expect(healthRolloverRes.status).toBe(200);
      const healthRollover = (await healthRolloverRes.json()) as {
        status: string;
        engine: string;
        version: string;
        total_puzzles: number;
        days_remaining: number;
        timezone: string;
      };
      expect(healthRollover).toEqual({
        status: 'ok',
        engine: 'kysely-sqlite',
        version: APP_VERSION,
        total_puzzles: 3,
        days_remaining: 0,
        timezone: 'Europe/Helsinki',
      });
      // Only 2 parallel queries: active slots + epoch date (no separate countActivePuzzles or duplicate getActiveSlots)
      expect(healthQueries).toBe(2);

      // When slot 0 is active (played last in the cycle), computeDaysRemainingInCycle counts down from totalActive to 1 and reaches 0 on wrap
      const { computeDaysRemainingInCycle } =
        await import('../../packages/server/src/features/puzzle/puzzle.queries.js');
      expect(computeDaysRemainingInCycle([0, 1, 2], '2026-01-01', '2026-01-01')).toBe(3);
      expect(computeDaysRemainingInCycle([0, 1, 2], '2026-01-01', '2026-01-02')).toBe(2);
      expect(computeDaysRemainingInCycle([0, 1, 2], '2026-01-01', '2026-01-03')).toBe(1);
      expect(computeDaysRemainingInCycle([0, 1, 2], '2026-01-01', '2026-01-04')).toBe(0);
    });
  });

  describe('anti-spoiler protection on GET /api/puzzle/:number/words', () => {
    it('blocks today active puzzle slot with 403 and serves past active puzzle words with 200', async () => {
      // Today (2026-01-03) resolves to slot 3
      const spoilerRes = await harness.client.api.puzzle[':number'].words.$get({
        param: { number: '3' },
      });
      expect(spoilerRes.status).toBe(403);

      // Past puzzle slot 1 is allowed
      const pastWordsRes = await harness.client.api.puzzle[':number'].words.$get({
        param: { number: '1' },
      });
      expect(pastWordsRes.status).toBe(200);
      if (pastWordsRes.status !== 200) throw new Error('Expected 200');
      const pastWordsBody = await pastWordsRes.json();
      expect(pastWordsBody.puzzle_number).toBe(1);
      expect(pastWordsBody.display_number).toBe(1);
      expect(pastWordsBody.center).toBe('a');
      expect(pastWordsBody.words).toContain('kansallinen');
      expect(pastWordsBody.max_score).toBeGreaterThan(0);

      // Supports pangramOnly filter
      const pangramRes = await harness.app.request('/api/puzzle/1/words?pangramOnly=true');
      expect(pangramRes.status).toBe(200);
      const pangramBody = (await pangramRes.json()) as { words: string[] };
      expect(pangramBody.words).toEqual(['kansallinen']);
    });

    it('returns 404 for soft-deleted or out-of-range slots and 400 for non-numeric params', async () => {
      await harness.db.updateTable('puzzles').set({ is_active: 0 }).where('slot', '=', 2).execute();

      const deletedRes = await harness.client.api.puzzle[':number'].words.$get({
        param: { number: '2' },
      });
      expect(deletedRes.status).toBe(404);

      const missingRes = await harness.client.api.puzzle[':number'].words.$get({
        param: { number: '99' },
      });
      expect(missingRes.status).toBe(404);

      const badParamRes = await harness.client.api.puzzle[':number'].words.$get({
        param: { number: 'abc' },
      });
      expect(badParamRes.status).toBe(400);
    });

    it('returns canonical hyphenated lemmas for compound words in GET /api/puzzle/:number/words', async () => {
      setWordlist([...DEFAULT_SEED_WORDS, 'laina-aika']);

      const res = await harness.client.api.puzzle[':number'].words.$get({
        param: { number: '1' },
      });
      expect(res.status).toBe(200);
      if (res.status !== 200) throw new Error('Expected 200');
      const body = await res.json();
      expect(body.words).toContain('laina-aika');
      expect(body.words).not.toContain('lainaaika');
    });
  });

  describe('GET /api/archive (7-day window and ?all=true cycle walk)', () => {
    it('caps early-epoch archive responses so they never wrap backwards into future slots, and returns 7 newest-first entries once >=7 days have elapsed', async () => {
      // On day 3 after epoch (2026-01-03, epoch 2026-01-01), only 3 days have elapsed -> must NOT wrap into future slot 4
      const earlyRes = await harness.client.api.archive.$get();
      expect(earlyRes.status).toBe(200);
      const earlyEntries = await earlyRes.json();
      expect(earlyEntries.map((e) => e.date)).toEqual(['2026-01-03', '2026-01-02', '2026-01-01']);
      expect(earlyEntries.map((e) => e.puzzle_number)).toEqual([3, 2, 1]);

      // On day 1 after epoch (2026-01-01), ?all=true also caps to 1 entry
      vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));
      const day1AllRes = await harness.app.request('/api/archive?all=true');
      const day1Entries = (await day1AllRes.json()) as Array<{ puzzle_number: number }>;
      expect(day1Entries.map((e) => e.puzzle_number)).toEqual([1]);

      // Once >=7 days have elapsed with >=7 active slots, default archive returns full 7-day window
      for (let s = 5; s <= 8; s++) {
        await harness.db
          .insertInto('puzzles')
          .values({ slot: s, letters: 'a,e,i,k,l,n,s', center: 'a', is_active: 1 })
          .execute();
      }
      vi.setSystemTime(new Date('2026-01-08T10:00:00Z'));

      const res = await harness.client.api.archive.$get();
      expect(res.status).toBe(200);
      const entries = await res.json();

      expect(entries).toHaveLength(7);
      expect(entries[0]?.date).toBe('2026-01-08');
      expect(entries[0]?.is_today).toBe(true);
      expect(entries[0]?.letters).toHaveLength(7);
      expect(entries[0]?.letters[0]).toBe(entries[0]?.center);
      expect(entries[6]?.date).toBe('2026-01-02');
      expect(entries.filter((e) => e.is_today)).toHaveLength(1);
    });

    it('walks the active cycle by cycle position on ?all=true and skips soft-deleted slots', async () => {
      // Soft-delete slot 2 so active slots are [1, 3, 4]
      await harness.db.updateTable('puzzles').set({ is_active: 0 }).where('slot', '=', 2).execute();

      // Today (2026-01-03) is at active cycle index 2 (slot 4) -> ?all=true returns 3 entries (slots 4, 3, 1)
      const resMidCycle = await harness.app.request('/api/archive?all=true');
      expect(resMidCycle.status).toBe(200);
      const midEntries = (await resMidCycle.json()) as Array<{
        date: string;
        puzzle_number: number;
        display_number: number;
      }>;
      expect(midEntries.map((e) => e.puzzle_number)).toEqual([4, 3, 1]);
      expect(midEntries.map((e) => e.display_number)).toEqual([3, 2, 1]);

      // On rollover day (2026-01-04), today is at active cycle index 0 (slot 1) -> returns full 3-puzzle cycle
      vi.setSystemTime(new Date('2026-01-04T10:00:00Z'));
      const resCycleStart = await harness.app.request('/api/archive?all=true');
      const startEntries = (await resCycleStart.json()) as Array<{ puzzle_number: number }>;
      expect(startEntries.map((e) => e.puzzle_number)).toEqual([1, 4, 3]);
    });

    it('returns archive entries directly from scalar columns without reading computed_data and lazily repairs missing or negative counts', async () => {
      // Advance to day 4 so all 4 active slots are included in ?all=true
      vi.setSystemTime(new Date('2026-01-04T10:00:00Z'));

      // Slot 1: already precomputed with distinct scalar sentinel values (even with minimal computed_data)
      await harness.db
        .updateTable('puzzles')
        .set({
          max_score: 99,
          word_count: 13,
          pangram_count: 1,
          computed_data: JSON.stringify({
            words: ['kana'],
            word_hashes: ['abc'],
            max_score: 99,
            hint_data: { word_count: 13, pangram_count: 1 },
          }),
        })
        .where('slot', '=', 1)
        .execute();

      // Slot 2: stale max_score present while word_count and computed_data are NULL
      await harness.db
        .updateTable('puzzles')
        .set({ max_score: 27, word_count: null, computed_data: null })
        .where('slot', '=', 2)
        .execute();

      // Slot 3: missing word_count alongside malformed computed_data
      await harness.db
        .updateTable('puzzles')
        .set({ max_score: 40, word_count: null, computed_data: '{not-valid-json' })
        .where('slot', '=', 3)
        .execute();

      // Slot 4: missing word_count
      await harness.db
        .updateTable('puzzles')
        .set({
          max_score: 50,
          word_count: null,
          computed_data: JSON.stringify({ hint_data: { word_count: 'bad' } }),
        })
        .where('slot', '=', 4)
        .execute();

      const res = await harness.app.request('/api/archive?all=true');
      expect(res.status).toBe(200);
      const entries = (await res.json()) as Array<{
        puzzle_number: number;
        max_score: number;
        word_count: number;
      }>;

      expect(entries).toHaveLength(4);

      // Slot 1 served directly from scalar columns without overwriting precomputed values
      const slot1Entry = entries.find((e) => e.puzzle_number === 1);
      expect(slot1Entry?.max_score).toBe(99);
      expect(slot1Entry?.word_count).toBe(13);

      // Slots 2, 3, 4 lazily recomputed and persisted with matching max_score, word_count, pangram_count, and computed_data
      for (const slot of [2, 3, 4]) {
        const persisted = await harness.db
          .selectFrom('puzzles')
          .select(['slot', 'max_score', 'word_count', 'pangram_count', 'computed_data'])
          .where('slot', '=', slot)
          .executeTakeFirstOrThrow();
        expect(persisted.computed_data).toBeTruthy();
        const parsed = JSON.parse(persisted.computed_data!) as {
          max_score: number;
          hint_data: { word_count: number; pangram_count: number };
        };
        const matchingEntry = entries.find((e) => e.puzzle_number === slot);
        expect(persisted.max_score).toBe(parsed.max_score);
        expect(persisted.word_count).toBe(parsed.hint_data.word_count);
        expect(persisted.pangram_count).toBe(parsed.hint_data.pangram_count);
        expect(matchingEntry?.max_score).toBe(parsed.max_score);
        expect(matchingEntry?.word_count).toBe(parsed.hint_data.word_count);
        expect(matchingEntry?.word_count).toBeGreaterThan(0);
      }

      // Negative integer word_count also triggers lazy repair instead of failing Zod validation
      await harness.db
        .updateTable('puzzles')
        .set({
          max_score: 50,
          word_count: -5,
        })
        .where('slot', '=', 4)
        .execute();

      const repairRes = await harness.app.request('/api/archive?all=true');
      expect(repairRes.status).toBe(200);
      const repairedEntries = (await repairRes.json()) as Array<{
        puzzle_number: number;
        word_count: number;
      }>;
      expect(repairedEntries.find((e) => e.puzzle_number === 4)?.word_count).toBeGreaterThan(0);
    });
  });
});
