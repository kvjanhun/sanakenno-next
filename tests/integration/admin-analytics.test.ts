import argon2 from 'argon2';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../packages/server/src/app.js';
import { createAdminUser } from '../../packages/server/src/features/admin-auth/admin-auth.queries.js';
import { resetLoginRateLimit } from '../../packages/server/src/features/admin-auth/admin-auth.routes.js';
import {
  computePuzzle,
  DEFAULT_SEED_WORDS,
  setWordlist,
} from '../../packages/server/src/features/puzzle/wordlist.js';
import { createTestHarness } from '../../packages/server/src/testing.js';

describe('Admin Analytics & Word Data (Kysely + Hono integration)', () => {
  let harness: Awaited<ReturnType<typeof createTestHarness>>;
  let sessionCookie: string;
  let csrfToken: string;

  beforeEach(async () => {
    resetLoginRateLimit();
    harness = await createTestHarness();
    setWordlist(DEFAULT_SEED_WORDS);

    const hash = await argon2.hash('admin-analytics-secret');
    await createAdminUser(harness.db, 'admin', hash);

    // Seed puzzle 1
    await harness.db
      .insertInto('puzzles')
      .values([{ slot: 1, letters: 'a,e,i,k,l,n,s', center: 'a', is_active: 1 }])
      .execute();

    await harness.db
      .insertInto('config')
      .values({ key: 'epoch_date', value: '2026-01-01' })
      .execute();

    // Login as admin
    const loginRes = await harness.client.api.auth.login.$post({
      json: { username: 'admin', password: 'admin-analytics-secret' },
    });
    expect(loginRes.status).toBe(200);

    const rawCookies = loginRes.headers.get('set-cookie');
    sessionCookie = rawCookies?.split(';')[0] ?? '';

    const data = (await loginRes.json()) as { csrfToken: string };
    csrfToken = data.csrfToken;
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

  describe('GET /api/admin/achievements', () => {
    it('refuses unauthenticated requests with 401', async () => {
      const res = await harness.app.request('/api/admin/achievements');
      expect(res.status).toBe(401);
    });

    it('aggregates achievements: unique users mode vs raw events mode', async () => {
      const nowIso = new Date().toISOString().slice(0, 19).replace('T', ' ');

      // Insert achievements for same session: 'Hyvä alku' and higher 'Onnistuja'
      await harness.db
        .insertInto('achievements')
        .values([
          {
            puzzle_number: 1,
            rank: 'Hyvä alku',
            score: 10,
            max_score: 100,
            words_found: 2,
            session_id: 'player-session-1',
            achieved_at: nowIso,
          },
          {
            puzzle_number: 1,
            rank: 'Onnistuja',
            score: 30,
            max_score: 100,
            words_found: 6,
            session_id: 'player-session-1',
            achieved_at: nowIso,
          },
          // Out-of-window historical achievement that must NOT leak into 7-day totals
          {
            puzzle_number: 1,
            rank: 'Täysi kenno',
            score: 100,
            max_score: 100,
            words_found: 20,
            session_id: 'old-session-2020',
            achieved_at: '2020-01-01 12:00:00',
          },
        ])
        .execute();

      // Query mode=users
      const usersRes = await harness.app.request('/api/admin/achievements?days=7&mode=users', {
        headers: adminHeaders(),
      });
      expect(usersRes.status).toBe(200);
      const usersData = (await usersRes.json()) as {
        totals: Record<string, number>;
        daily: Array<{ total: number; counts: Record<string, number> }>;
      };

      // In users mode, only highest rank 'Onnistuja' is counted for the user, and out-of-window rows are excluded
      expect(usersData.totals['Onnistuja']).toBe(1);
      expect(usersData.totals['Hyvä alku']).toBe(0);
      expect(usersData.totals['Sanataituri']).toBe(0);
      expect(usersData.totals['Täysi kenno']).toBe(0);
      expect(usersData.daily[0]?.counts).toHaveProperty('Sanataituri');

      // Query mode=all
      const allRes = await harness.app.request('/api/admin/achievements?days=7&mode=all', {
        headers: adminHeaders(),
      });
      expect(allRes.status).toBe(200);
      const allData = (await allRes.json()) as {
        totals: Record<string, number>;
        daily: Array<{ total: number; counts: Record<string, number> }>;
      };

      // In all mode, both in-window events are counted and totals match sum of daily buckets
      expect(allData.totals['Onnistuja']).toBe(1);
      expect(allData.totals['Hyvä alku']).toBe(1);
      expect(allData.totals['Täysi kenno']).toBe(0);
      const sumOfDaily = allData.daily.reduce((sum, d) => sum + d.total, 0);
      const sumOfTotals = Object.values(allData.totals).reduce((sum, c) => sum + c, 0);
      expect(sumOfTotals).toBe(sumOfDaily);
    });
  });

  describe('GET /api/admin/failed-guesses', () => {
    it('returns daily failed guess counts and top words per day', async () => {
      const todayStr = new Date().toISOString().slice(0, 10);

      await harness.db
        .insertInto('failed_guesses')
        .values([
          { puzzle_date: todayStr, word: 'kissa', count: 12 },
          { puzzle_date: todayStr, word: 'koira', count: 5 },
        ])
        .execute();

      const res = await harness.app.request('/api/admin/failed-guesses?days=7', {
        headers: adminHeaders(),
      });
      expect(res.status).toBe(200);

      const body = (await res.json()) as {
        days: number;
        grand_total: number;
        daily: Array<{
          date: string;
          total_count: number;
          words: Array<{ word: string; count: number }>;
        }>;
      };

      expect(body.grand_total).toBe(17);
      const todayEntry = body.daily.find((d) => d.date === todayStr);
      expect(todayEntry).toBeDefined();
      expect(todayEntry?.total_count).toBe(17);
      expect(todayEntry?.words[0]?.word).toBe('kissa');
      expect(todayEntry?.words[0]?.count).toBe(12);
    });
  });

  describe('GET /api/admin/word-finds', () => {
    it('returns per-puzzle find counts including zero-count unfound words', async () => {
      // Record find for 'aika'
      await harness.db
        .insertInto('word_finds')
        .values([{ puzzle_number: 1, word: 'aika', count: 8 }])
        .execute();

      const res = await harness.app.request('/api/admin/word-finds?display_number=1', {
        headers: adminHeaders(),
      });
      expect(res.status).toBe(200);

      const body = (await res.json()) as {
        puzzle_number: number;
        display_number: number;
        total_words: number;
        recorded_words: number;
        total_finds: number;
        words: Array<{ word: string; find_count: number }>;
      };

      expect(body.display_number).toBe(1);
      expect(body.total_words).toBeGreaterThan(0);
      expect(body.recorded_words).toBe(1);
      expect(body.total_finds).toBe(8);

      const aika = body.words.find((w) => w.word === 'aika');
      expect(aika?.find_count).toBe(8);

      // Other valid words in slot 1 have find_count = 0
      const unfound = body.words.filter((w) => w.find_count === 0);
      expect(unfound.length).toBeGreaterThan(0);

      // Supports slot 0 via puzzle_number=0 and rejects fractional puzzle_number/display_number with 400
      await harness.db
        .insertInto('puzzles')
        .values({ slot: 0, letters: 'a,e,i,k,l,n,s', center: 'a', is_active: 1 })
        .execute();
      const slot0Res = await harness.app.request('/api/admin/word-finds?puzzle_number=0', {
        headers: adminHeaders(),
      });
      expect(slot0Res.status).toBe(200);
      const slot0Body = (await slot0Res.json()) as { puzzle_number: number };
      expect(slot0Body.puzzle_number).toBe(0);

      const floatSlotRes = await harness.app.request('/api/admin/word-finds?puzzle_number=1.5', {
        headers: adminHeaders(),
      });
      expect(floatSlotRes.status).toBe(400);

      const floatDispRes = await harness.app.request('/api/admin/word-finds?display_number=1.5', {
        headers: adminHeaders(),
      });
      expect(floatDispRes.status).toBe(400);
    });
  });

  describe('GET /api/admin/word-finds/hardest', () => {
    it('refuses unauthenticated requests with 401', async () => {
      const res = await harness.app.request('/api/admin/word-finds/hardest');
      expect(res.status).toBe(401);
    });

    it('computes cross-puzzle find rates including zero-find words, skips low-traffic slots, and drops blocked words', async () => {
      const computed1 = computePuzzle('a,e,i,k,l,n,s', 'a');
      const computed2 = computePuzzle('a,e,i,k,l,n,s', 'k');
      const computed3 = computePuzzle('a,e,i,k,l,n,s', 's');

      await harness.db
        .updateTable('puzzles')
        .set({
          max_score: computed1.max_score,
          word_count: computed1.hint_data.word_count,
          pangram_count: computed1.hint_data.pangram_count,
          computed_data: JSON.stringify(computed1),
        })
        .where('slot', '=', 1)
        .execute();

      await harness.db
        .insertInto('puzzles')
        .values([
          {
            slot: 2,
            letters: 'a,e,i,k,l,n,s',
            center: 'k',
            is_active: 1,
            max_score: computed2.max_score,
            word_count: computed2.hint_data.word_count,
            pangram_count: computed2.hint_data.pangram_count,
            computed_data: JSON.stringify(computed2),
          },
          {
            slot: 3,
            letters: 'a,e,i,k,l,n,s',
            center: 's',
            is_active: 1,
            max_score: computed3.max_score,
            word_count: computed3.hint_data.word_count,
            pangram_count: computed3.hint_data.pangram_count,
            computed_data: JSON.stringify(computed3),
          },
        ])
        .execute();

      // Slot 1 (max 10 >= 5), Slot 2 (max 20 >= 5), Slot 3 (max 3 < 5 -> excluded!)
      await harness.db
        .insertInto('word_finds')
        .values([
          { puzzle_number: 1, word: 'kana', count: 10 },
          { puzzle_number: 1, word: 'sanka', count: 1 },
          { puzzle_number: 2, word: 'kana', count: 20 },
          { puzzle_number: 2, word: 'sanka', count: 2 },
          { puzzle_number: 3, word: 'sana', count: 3 },
        ])
        .execute();

      const res = await harness.app.request(
        '/api/admin/word-finds/hardest?min_puzzles=2&max_find_rate=0.2',
        { headers: adminHeaders() },
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        puzzles_analyzed: number;
        words: Array<{
          word: string;
          puzzles_appeared: number;
          total_finds: number;
          estimated_players: number;
          find_rate: number;
        }>;
      };

      expect(body.puzzles_analyzed).toBe(2);
      // 'lakana' appears in both slot 1 & slot 2 with 0 finds -> find_rate = 0
      const lakana = body.words.find((w) => w.word === 'lakana');
      expect(lakana).toBeDefined();
      expect(lakana?.puzzles_appeared).toBe(2);
      expect(lakana?.total_finds).toBe(0);
      expect(lakana?.estimated_players).toBe(30);
      expect(lakana?.find_rate).toBe(0);

      // 'sanka' has (1+2) / (10+20) = 0.1
      const sanka = body.words.find((w) => w.word === 'sanka');
      expect(sanka).toBeDefined();
      expect(sanka?.total_finds).toBe(3);
      expect(sanka?.estimated_players).toBe(30);
      expect(sanka?.find_rate).toBeCloseTo(0.1);

      // 'kana' has 30/30 = 1.0 -> excluded
      expect(body.words.find((w) => w.word === 'kana')).toBeUndefined();

      // Blocking 'sanka' removes it from hardest words immediately
      const blockRes = await harness.app.request('/api/admin/block', {
        method: 'POST',
        headers: { ...adminHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ word: 'sanka' }),
      });
      expect(blockRes.status).toBe(200);

      const resAfter = await harness.app.request(
        '/api/admin/word-finds/hardest?min_puzzles=2&max_find_rate=0.2',
        { headers: adminHeaders() },
      );
      expect(resAfter.status).toBe(200);
      const bodyAfter = (await resAfter.json()) as {
        words: Array<{ word: string }>;
      };
      expect(bodyAfter.words.find((w) => w.word === 'sanka')).toBeUndefined();
    });

    it('fetches computed_data strictly for qualifying played slots and short-circuits when no puzzle meets MAX(count) >= 5', async () => {
      const computed1 = computePuzzle('a,e,i,k,l,n,s', 'a');
      const computed4 = computePuzzle('e,h,i,k,n,o,s', 'n');

      await harness.db
        .updateTable('puzzles')
        .set({
          max_score: computed1.max_score,
          word_count: computed1.hint_data.word_count,
          pangram_count: computed1.hint_data.pangram_count,
          computed_data: JSON.stringify(computed1),
        })
        .where('slot', '=', 1)
        .execute();
      await harness.db
        .insertInto('puzzles')
        .values({
          slot: 4,
          letters: 'e,h,i,k,n,o,s',
          center: 'n',
          is_active: 1,
          max_score: computed4.max_score,
          word_count: computed4.hint_data.word_count,
          pangram_count: computed4.hint_data.pangram_count,
          computed_data: JSON.stringify(computed4),
        })
        .execute();

      const puzzleQueries: Array<{ sql: string; parameters: readonly unknown[] }> = [];
      const spiedDb = harness.db.withPlugin({
        transformQuery: (args) => args.node,
        transformResult: (args) => Promise.resolve(args.result),
      });
      const executor = spiedDb.getExecutor();
      const origExecute = executor.executeQuery.bind(executor);
      executor.executeQuery = async (compiledQuery, queryId) => {
        if (compiledQuery.sql.includes('from "puzzles"')) {
          puzzleQueries.push({ sql: compiledQuery.sql, parameters: compiledQuery.parameters });
        }
        return origExecute(compiledQuery, queryId);
      };
      const spiedApp = createApp(spiedDb);

      // No word_finds >= 5 -> short-circuits before querying puzzles table
      const emptyRes = await spiedApp.request('/api/admin/word-finds/hardest', {
        headers: adminHeaders(),
      });
      expect(emptyRes.status).toBe(200);
      expect(await emptyRes.json()).toEqual({ puzzles_analyzed: 0, words: [] });
      expect(puzzleQueries).toHaveLength(0);

      // Slot 1 qualifies (count 10 >= 5); unplayed future slot 4 has 0 finds
      await harness.db
        .insertInto('word_finds')
        .values({ puzzle_number: 1, word: 'kana', count: 10 })
        .execute();

      const res = await spiedApp.request(
        '/api/admin/word-finds/hardest?min_puzzles=1&max_find_rate=0.2',
        { headers: adminHeaders() },
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        puzzles_analyzed: number;
        words: Array<{ word: string }>;
      };
      expect(body.puzzles_analyzed).toBe(1);
      expect(body.words.some((w) => w.word === 'lakana')).toBe(true);

      expect(puzzleQueries).toHaveLength(1);
      expect(puzzleQueries[0]!.sql.toLowerCase()).toContain('"slot" in');
      expect(puzzleQueries[0]!.parameters).not.toContain(4);
    });
  });
});
