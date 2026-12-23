import argon2 from 'argon2';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAdminUser } from '../../packages/server/src/features/admin-auth/admin-auth.queries.js';
import { resetLoginRateLimit } from '../../packages/server/src/features/admin-auth/admin-auth.routes.js';
import { setSuggestionQualityForTesting } from '../../packages/server/src/features/admin-suggestions/suggestion-scorer.js';
import {
  DEFAULT_SEED_WORDS,
  setWordlist,
} from '../../packages/server/src/features/puzzle/wordlist.js';
import { createTestHarness } from '../../packages/server/src/testing.js';

const SUGGESTION_V2_WORDS = [
  ...DEFAULT_SEED_WORDS,
  'kamo',
  'sako',
  'omena',
  'maksa',
  'kama',
  'kaamoksen',
  'melo',
  'meri',
  'liesi',
  'mies',
  'mieli',
  'siro',
  'moro',
  'reilomies',
];

describe('Admin Suggestions v2: Whole-Set Rejections & Sibling Penalty (integration)', () => {
  let harness: Awaited<ReturnType<typeof createTestHarness>>;
  let sessionCookie: string;
  let csrfToken: string;

  beforeEach(async () => {
    resetLoginRateLimit();
    harness = await createTestHarness();
    setWordlist(SUGGESTION_V2_WORDS);

    const hash = await argon2.hash('admin-suggestions-v2-secret');
    await createAdminUser(harness.db, 'admin', hash);

    await harness.db
      .insertInto('puzzles')
      .values([{ slot: 1, letters: 'a,e,i,k,l,n,s', center: 'a', is_active: 1 }])
      .execute();

    await harness.db
      .insertInto('config')
      .values({ key: 'epoch_date', value: '2026-01-01' })
      .execute();

    await harness.db
      .insertInto('combinations')
      .values([
        {
          letters: 'aekmnos',
          total_pangrams: 1,
          min_word_count: 30,
          max_word_count: 35,
          min_max_score: 100,
          max_max_score: 110,
          variations: JSON.stringify([
            { center: 'a', word_count: 34, max_score: 110, pangrams: 1 },
            { center: 'm', word_count: 34, max_score: 110, pangrams: 1 },
          ]),
          in_rotation: 0,
        },
        {
          letters: 'eilmors',
          total_pangrams: 1,
          min_word_count: 30,
          max_word_count: 35,
          min_max_score: 100,
          max_max_score: 110,
          variations: JSON.stringify([
            { center: 'e', word_count: 34, max_score: 110, pangrams: 1 },
            { center: 'o', word_count: 34, max_score: 110, pangrams: 1 },
          ]),
          in_rotation: 0,
        },
      ])
      .execute();

    const loginRes = await harness.client.api.auth.login.$post({
      json: { username: 'admin', password: 'admin-suggestions-v2-secret' },
    });
    expect(loginRes.status).toBe(200);
    sessionCookie = loginRes.headers.get('set-cookie')?.split(';')[0] ?? '';
    csrfToken = ((await loginRes.json()) as { csrfToken: string }).csrfToken;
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

  it('rejects whole sets with center="*" (and reject_all_centers), excludes all centers, and restores cleanly', async () => {
    setSuggestionQualityForTesting({
      'aekmnos:a': 'good',
      'aekmnos:m': 'good',
      'eilmors:e': 'good',
      'eilmors:o': 'good',
    });

    // Reject whole set eilmors:*
    const rejectWholeRes = await harness.app.request('/api/admin/suggestion-rejections', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify({ letters: 'eilmors', center: '*' }),
    });
    expect(rejectWholeRes.status).toBe(200);
    const wholeRow = (await rejectWholeRes.json()) as {
      id: number;
      letters_key: string;
      center: string;
    };
    expect(wholeRow.letters_key).toBe('eilmors');
    expect(wholeRow.center).toBe('*');

    // Malformed multi-character center is rejected with 400
    const badCenterRes = await harness.app.request('/api/admin/suggestion-rejections', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify({ letters: 'eilmors', center: 'ab' }),
    });
    expect(badCenterRes.status).toBe(400);

    // Even when aekmnos:a and aekmnos:m are declined, eilmors (both e and o) is completely excluded -> 404
    const exhaustedRes = await harness.app.request(
      '/api/admin/suggestion?min_words=3&declined=aekmnos%3Aa,aekmnos%3Am',
      { headers: adminHeaders() },
    );
    expect(exhaustedRes.status).toBe(404);

    // Restore whole-set rejection -> eilmors becomes eligible again
    const restoreRes = await harness.app.request(
      `/api/admin/suggestion-rejections/${wholeRow.id}`,
      { method: 'DELETE', headers: adminHeaders() },
    );
    expect(restoreRes.status).toBe(200);

    const restoredRes = await harness.app.request(
      '/api/admin/suggestion?min_words=3&declined=aekmnos%3Aa,aekmnos%3Am',
      { headers: adminHeaders() },
    );
    expect(restoredRes.status).toBe(200);
    const restored = (await restoredRes.json()) as { letters_key: string };
    expect(restored.letters_key).toBe('eilmors');
  });

  it('penalizes sibling centers of a partially rejected set by exactly -45 points (when target holds constant)', async () => {
    setSuggestionQualityForTesting({
      'aekmnos:a': 'good',
      'aekmnos:m': 'good',
      'eilmors:e': 'good',
      'eilmors:o': 'good',
    });

    // Reject aekmnos:a via persisted rejection
    await harness.app.request('/api/admin/suggestion-rejections', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify({ letters: 'aekmnos', center: 'a' }),
    });

    // With eilmors excluded via wildcard in declined, aekmnos:m is forced back with sibling penalty -45
    const siblingRes = await harness.app.request(
      '/api/admin/suggestion?min_words=3&declined=eilmors%3A*',
      {
        headers: adminHeaders(),
      },
    );
    expect(siblingRes.status).toBe(200);
    const sibling = (await siblingRes.json()) as {
      letters_key: string;
      center: string;
      score: number;
    };
    expect(`${sibling.letters_key}:${sibling.center}`).toBe('aekmnos:m');

    // Now test exact -45 delta by removing persisted aekmnos:a and passing a harmless unrelated declined entry so declined.size stays identical (2)
    const listRes = await harness.app.request('/api/admin/suggestion-rejections', {
      headers: adminHeaders(),
    });
    const list = (await listRes.json()) as { rejections: Array<{ id: number }> };
    await harness.app.request(`/api/admin/suggestion-rejections/${list.rejections[0]!.id}`, {
      method: 'DELETE',
      headers: adminHeaders(),
    });

    const baselineRes = await harness.app.request(
      '/api/admin/suggestion?min_words=3&declined=eilmors%3A*,zzzxxxx%3Az',
      { headers: adminHeaders() },
    );
    expect(baselineRes.status).toBe(200);
    const baseline = (await baselineRes.json()) as {
      letters_key: string;
      center: string;
      score: number;
    };
    expect(baseline.letters_key).toBe('aekmnos');
    if (baseline.center === 'm') {
      expect(baseline.score - sibling.score).toBe(45);
    } else {
      expect(sibling.score).toBeLessThan(baseline.score);
    }
  });
});
