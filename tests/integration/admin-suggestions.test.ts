import argon2 from 'argon2';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../packages/server/src/app.js';
import { createAdminUser } from '../../packages/server/src/features/admin-auth/admin-auth.queries.js';
import { resetLoginRateLimit } from '../../packages/server/src/features/admin-auth/admin-auth.routes.js';
import { setSuggestionQualityForTesting } from '../../packages/server/src/features/admin-suggestions/suggestion-scorer.js';
import {
  DEFAULT_SEED_WORDS,
  setWordlist,
} from '../../packages/server/src/features/puzzle/wordlist.js';
import { createTestHarness } from '../../packages/server/src/testing.js';

const SUGGESTION_TEST_WORDS = [
  ...DEFAULT_SEED_WORDS,
  // aekmnos words (pangram: kaamoksen)
  'kamo',
  'sako',
  'omena',
  'masa',
  'maksa',
  'kama',
  'kaamoksen',
  // eilmors words (pangram: reilomies)
  'melo',
  'meri',
  'liesi',
  'mies',
  'mieli',
  'reilomies',
];

describe('Admin Suggestions & Combinations (Kysely + Hono integration)', () => {
  let harness: Awaited<ReturnType<typeof createTestHarness>>;
  let sessionCookie: string;
  let csrfToken: string;

  beforeEach(async () => {
    resetLoginRateLimit();
    harness = await createTestHarness();
    setWordlist(SUGGESTION_TEST_WORDS);

    const hash = await argon2.hash('admin-suggestions-secret');
    await createAdminUser(harness.db, 'admin', hash);

    // Seed puzzles so letters 'aeiklns' are marked as used
    await harness.db
      .insertInto('puzzles')
      .values([{ slot: 1, letters: 'a,e,i,k,l,n,s', center: 'a', is_active: 1 }])
      .execute();

    await harness.db
      .insertInto('config')
      .values({ key: 'epoch_date', value: '2026-01-01' })
      .execute();

    // Seed combinations
    await harness.db
      .insertInto('combinations')
      .values([
        {
          letters: 'aeiklns',
          total_pangrams: 1,
          min_word_count: 25,
          max_word_count: 42,
          min_max_score: 90,
          max_max_score: 140,
          variations: JSON.stringify([
            { center: 'a', word_count: 35, max_score: 120, pangrams: 1 },
          ]),
          in_rotation: 1,
        },
        {
          letters: 'aekmnos',
          total_pangrams: 1,
          min_word_count: 20,
          max_word_count: 35,
          min_max_score: 90,
          max_max_score: 130,
          variations: JSON.stringify([
            { center: 'a', word_count: 30, max_score: 110, pangrams: 1 },
            { center: 'm', word_count: 22, max_score: 85, pangrams: 1 },
          ]),
          in_rotation: 0,
        },
        {
          letters: 'eilmors',
          total_pangrams: 2,
          min_word_count: 40,
          max_word_count: 55,
          min_max_score: 140,
          max_max_score: 190,
          variations: JSON.stringify([
            { center: 'e', word_count: 45, max_score: 160, pangrams: 2 },
          ]),
          in_rotation: 1,
        },
      ])
      .execute();

    // Login as admin
    const loginRes = await harness.client.api.auth.login.$post({
      json: { username: 'admin', password: 'admin-suggestions-secret' },
    });
    expect(loginRes.status).toBe(200);

    const rawCookies = loginRes.headers.get('set-cookie');
    sessionCookie = rawCookies?.split(';')[0] ?? '';

    const data = (await loginRes.json()) as { csrfToken: string };
    csrfToken = data.csrfToken;
  });

  afterEach(async () => {
    resetLoginRateLimit();
    setSuggestionQualityForTesting(null);
    await harness.destroy();
  });

  function adminHeaders() {
    return {
      Cookie: sessionCookie,
      'X-CSRF-Token': csrfToken,
    };
  }

  describe('GET /api/admin/combinations', () => {
    it('refuses unauthenticated requests with 401', async () => {
      const res = await harness.app.request('/api/admin/combinations');
      expect(res.status).toBe(401);
    });

    it('returns paginated combinations and respects filters', async () => {
      const res = await harness.app.request('/api/admin/combinations', {
        headers: adminHeaders(),
      });
      expect(res.status).toBe(200);

      const body = (await res.json()) as {
        combinations: Array<{ letters: string; in_rotation: boolean; total_pangrams: number }>;
        total: number;
        page: number;
      };
      expect(body.total).toBe(3);
      expect(body.combinations).toHaveLength(3);

      // Filter: requires 'k'
      const reqRes = await harness.app.request('/api/admin/combinations?requires=k', {
        headers: adminHeaders(),
      });
      const reqBody = (await reqRes.json()) as { combinations: Array<{ letters: string }> };
      expect(reqBody.combinations.map((c) => c.letters)).toEqual(
        expect.arrayContaining(['aeiklns', 'aekmnos']),
      );
      expect(reqBody.combinations.map((c) => c.letters)).not.toContain('eilmors');

      // Filter: in_rotation=1
      const rotRes = await harness.app.request('/api/admin/combinations?in_rotation=1', {
        headers: adminHeaders(),
      });
      const rotBody = (await rotRes.json()) as { combinations: Array<{ letters: string }> };
      expect(rotBody.combinations.map((c) => c.letters)).toContain('eilmors');
      expect(rotBody.combinations.map((c) => c.letters)).not.toContain('aekmnos');

      // Empty query strings (e.g. ?in_rotation=) are treated as omitted/unfiltered
      const emptyRotRes = await harness.app.request('/api/admin/combinations?in_rotation=', {
        headers: adminHeaders(),
      });
      expect(emptyRotRes.status).toBe(200);
      const emptyRotBody = (await emptyRotRes.json()) as { total: number };
      expect(emptyRotBody.total).toBe(3);

      // Invalid numeric query params or out-of-range per_page/in_rotation return 400
      for (const badQuery of ['per_page=0', 'per_page=201', 'per_page=abc', 'in_rotation=2']) {
        const badRes = await harness.app.request(`/api/admin/combinations?${badQuery}`, {
          headers: adminHeaders(),
        });
        expect(badRes.status, `Expected 400 for ?${badQuery}`).toBe(400);
      }
    });
  });

  describe('GET /api/admin/suggestion', () => {
    it('returns a suggestion with pangrams (no full word list) skipping already used puzzles', async () => {
      setSuggestionQualityForTesting({
        'aekmnos:a': 'good',
        'eilmors:e': 'ok',
      });

      const res = await harness.app.request('/api/admin/suggestion?min_words=3', {
        headers: adminHeaders(),
      });
      expect(res.status).toBe(200);

      const suggestion = (await res.json()) as {
        letters: string[];
        letters_key: string;
        center: string;
        word_count: number;
        max_score: number;
        quality_grade: string;
        quality_label: string;
        score: number;
        words?: unknown;
        pangrams?: string[];
      };

      // Used letters 'aeiklns' should NOT be suggested
      expect(suggestion.letters_key).not.toBe('aeiklns');
      expect(suggestion.words).toBeUndefined(); // Never expose full solution word list
      expect(Array.isArray(suggestion.pangrams)).toBe(true);
      expect(suggestion.quality_label).toBeTruthy();
    });

    it('reads variations stored with Sanakenno 1.0 pangram_count key and skips declined suggestions', async () => {
      setWordlist(SUGGESTION_TEST_WORDS);
      await harness.db.deleteFrom('combinations').execute();
      await harness.db
        .insertInto('combinations')
        .values([
          {
            letters: 'aekmnos',
            total_pangrams: 1,
            min_word_count: 20,
            max_word_count: 35,
            min_max_score: 90,
            max_max_score: 130,
            variations: JSON.stringify([
              { center: 'a', word_count: 30, max_score: 110, pangram_count: 1 },
            ]),
            in_rotation: 0,
          },
          {
            letters: 'eilmors',
            total_pangrams: 2,
            min_word_count: 40,
            max_word_count: 55,
            min_max_score: 140,
            max_max_score: 190,
            variations: JSON.stringify([
              { center: 'e', word_count: 45, max_score: 160, pangram_count: 2 },
            ]),
            in_rotation: 0,
          },
        ])
        .execute();

      setSuggestionQualityForTesting({
        'aekmnos:a': 'good',
        'eilmors:e': 'good',
      });

      const firstRes = await harness.app.request('/api/admin/suggestion?min_words=3', {
        headers: adminHeaders(),
      });
      expect(firstRes.status).toBe(200);
      const first = (await firstRes.json()) as {
        letters_key: string;
        center: string;
        pangram_count: number;
        variations: Array<{ center: string; pangrams: number }>;
      };
      expect(first.pangram_count).toBeGreaterThanOrEqual(1);
      expect(first.variations[0]?.pangrams).toBeGreaterThanOrEqual(1);

      const secondRes = await harness.app.request(
        `/api/admin/suggestion?min_words=3&declined=${encodeURIComponent(`${first.letters_key}:${first.center}`)}`,
        { headers: adminHeaders() },
      );
      expect(secondRes.status).toBe(200);
      const second = (await secondRes.json()) as { letters_key: string; center: string };
      expect(`${second.letters_key}:${second.center}`).not.toBe(
        `${first.letters_key}:${first.center}`,
      );
    });

    it('queries puzzles in a single wave, reuses single-active-puzzle neighbor overlaps (previousSlot === nextSlot), and adjusts counts/pangrams for blocked words', async () => {
      setWordlist(['kamo', 'sako', 'kaamoksen', 'omena']);
      await harness.db.deleteFrom('combinations').execute();
      await harness.db
        .insertInto('combinations')
        .values([
          {
            letters: 'aekmnos',
            total_pangrams: 1,
            min_word_count: 20,
            max_word_count: 35,
            min_max_score: 90,
            max_max_score: 130,
            variations: JSON.stringify([
              { center: 'a', word_count: 30, max_score: 110, pangrams: 1 },
            ]),
            in_rotation: 0,
          },
        ])
        .execute();
      await harness.db
        .insertInto('blocked_words')
        .values({ word: 'sako' })
        .onConflict((oc) => oc.column('word').doNothing())
        .execute();

      setSuggestionQualityForTesting({ 'aekmnos:a': 'good' });

      let puzzlesQueryCount = 0;
      const spiedDb = harness.db.withPlugin({
        transformQuery: (args) => args.node,
        transformResult: (args) => Promise.resolve(args.result),
      });
      const executor = spiedDb.getExecutor();
      const origExecute = executor.executeQuery.bind(executor);
      executor.executeQuery = async (compiledQuery, queryId) => {
        if (compiledQuery.sql.includes('"puzzles"')) {
          puzzlesQueryCount += 1;
        }
        return origExecute(compiledQuery, queryId);
      };
      const spiedApp = createApp(spiedDb);

      const res = await spiedApp.request('/api/admin/suggestion?min_words=3', {
        headers: adminHeaders(),
      });
      expect(res.status).toBe(200);
      expect(puzzlesQueryCount).toBe(1);

      const suggestion = (await res.json()) as {
        letters_key: string;
        center: string;
        word_count: number;
        pangram_count: number;
        pangrams: string[];
        reasons: string[];
        overlaps: {
          previous: { slot: number | null; shared_short_words: number };
          next: { slot: number | null; shared_short_words: number };
        };
      };
      expect(suggestion.letters_key).toBe('aekmnos');
      // Only slot 1 is active -> previousSlot === nextSlot === 1
      expect(suggestion.overlaps.previous.slot).toBe(1);
      expect(suggestion.overlaps.next.slot).toBe(1);
      expect(suggestion.overlaps.previous.shared_short_words).toBe(
        suggestion.overlaps.next.shared_short_words,
      );
      // 'sako' was blocked, leaving 'kamo', 'omena', 'kaamoksen' (3 words -> 'lyhyt' band, 1 pangram)
      expect(suggestion.word_count).toBe(3);
      expect(suggestion.pangram_count).toBe(1);
      expect(suggestion.pangrams).toEqual(['kaamoksen']);
      expect(suggestion.reasons).toHaveLength(4);
      expect(suggestion.reasons[0]).toContain('(lyhyt)');
      expect(suggestion.reasons[2]).toBe('Hyvä pangrammilaatu');
      expect(suggestion.reasons[3]).toContain('lyhyiden sanojen naapuri-osumat');
    });

    it('skips top candidate invalidated by blocked_words, recomputes variations with custom words, and re-suggests soft-deleted sets', async () => {
      setSuggestionQualityForTesting({ 'aekmnos:a': 'good', 'eilmors:e': 'ok' });
      // Block aekmnos's only pangram ('kaamoksen') and one eilmors word ('liesi'); accept custom eilmors word 'roimies'
      await harness.db
        .insertInto('blocked_words')
        .values([{ word: 'kaamoksen' }, { word: 'liesi' }])
        .execute();
      await harness.db
        .insertInto('word_decisions')
        .values({ word: 'roimies', decision: 'accepted', decided_at: '2026-12-01 10:00:00' })
        .execute();

      const fallbackRes = await harness.app.request('/api/admin/suggestion?min_words=3', {
        headers: adminHeaders(),
      });
      expect(fallbackRes.status).toBe(200);
      const fallback = (await fallbackRes.json()) as {
        letters_key: string;
        center: string;
        word_count: number;
        pangrams: string[];
        variations: Array<{ center: string; word_count: number; pangrams: number }>;
      };
      expect(fallback.letters_key).toBe('eilmors');
      expect(fallback.pangrams).toEqual(['reilomies']);
      // Live eilmors:e words = melo, meri, mies, mieli, reilomies, roimies (liesi excluded) = 6
      expect(fallback.word_count).toBe(6);
      const eVar = fallback.variations.find((v) => v.center === 'e');
      expect(eVar?.word_count).toBe(6);
      expect(eVar?.pangrams).toBe(1);

      // Soft-delete slot 1 ('aeiklns') and leave only 'aeiklns' in combinations -> must be eligible again
      await harness.db.updateTable('puzzles').set({ is_active: 0 }).where('slot', '=', 1).execute();
      await harness.db.deleteFrom('combinations').where('letters', '!=', 'aeiklns').execute();
      const resuggestRes = await harness.app.request('/api/admin/suggestion?min_words=3', {
        headers: adminHeaders(),
      });
      expect(resuggestRes.status).toBe(200);
      const resuggested = (await resuggestRes.json()) as { letters_key: string };
      expect(resuggested.letters_key).toBe('aeiklns');
    });
  });

  describe('POST & DELETE /api/admin/suggestion-rejections', () => {
    it('persists a suggestion rejection and omits both persisted and query-param rejections from future suggestions', async () => {
      setSuggestionQualityForTesting({
        'aekmnos:a': 'good',
        'aekmnos:m': 'good',
        'eilmors:e': 'good',
      });

      // Reject suggestion aekmnos:a
      const rejectRes = await harness.app.request('/api/admin/suggestion-rejections', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...adminHeaders(),
        },
        body: JSON.stringify({
          letters: 'aekmnos',
          center: 'a',
        }),
      });
      expect(rejectRes.status).toBe(200);
      const rejected = (await rejectRes.json()) as {
        id: number;
        letters_key: string;
        center: string;
      };
      expect(rejected.letters_key).toBe('aekmnos');
      expect(rejected.center).toBe('a');

      // GET /api/admin/suggestion?declined=aekmnos:m must skip BOTH persisted aekmnos:a AND query-param aekmnos:m
      const suggDuringReject = await harness.app.request(
        '/api/admin/suggestion?min_words=3&declined=aekmnos%3Am',
        { headers: adminHeaders() },
      );
      expect(suggDuringReject.status).toBe(200);
      const picked = (await suggDuringReject.json()) as { letters_key: string; center: string };
      expect(`${picked.letters_key}:${picked.center}`).toBe('eilmors:e');

      // List rejections
      const listRes = await harness.app.request('/api/admin/suggestion-rejections', {
        headers: adminHeaders(),
      });
      const list = (await listRes.json()) as {
        rejections: Array<{ id: number; letters_key: string }>;
      };
      expect(list.rejections.some((r) => r.letters_key === 'aekmnos')).toBe(true);

      // Restore rejection
      const restoreRes = await harness.app.request(
        `/api/admin/suggestion-rejections/${rejected.id}`,
        {
          method: 'DELETE',
          headers: adminHeaders(),
        },
      );
      expect(restoreRes.status).toBe(200);

      // Verify removed
      const listAfter = (await (
        await harness.app.request('/api/admin/suggestion-rejections', { headers: adminHeaders() })
      ).json()) as { rejections: Array<{ id: number }> };
      expect(listAfter.rejections.some((r) => r.id === rejected.id)).toBe(false);
    });

    it('rejects empty letters payload on POST /api/admin/suggestion-rejections', async () => {
      for (const payload of [
        { letters: '', center: 'a' },
        { letters: [], center: 'a' },
      ]) {
        const res = await harness.app.request('/api/admin/suggestion-rejections', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...adminHeaders(),
          },
          body: JSON.stringify(payload),
        });
        expect(res.status).toBe(400);
        const body = (await res.json()) as { error: string };
        expect(body.error).toBe('Kirjaimet ja keskuskirjain vaaditaan');
      }
    });
  });
});
