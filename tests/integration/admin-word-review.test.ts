import argon2 from 'argon2';
import { getHelsinkiDateString } from '@sanakenno/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../packages/server/src/app.js';
import { createAdminUser } from '../../packages/server/src/features/admin-auth/admin-auth.queries.js';
import { resetLoginRateLimit } from '../../packages/server/src/features/admin-auth/admin-auth.routes.js';
import {
  computePuzzle,
  DEFAULT_SEED_WORDS,
  getWordlist,
  hashWord,
  setWordlist,
} from '../../packages/server/src/features/puzzle/wordlist.js';
import { createTestHarness } from '../../packages/server/src/testing.js';

describe('Admin Word Review Queue & Custom Words (Kysely + Hono integration)', () => {
  let harness: Awaited<ReturnType<typeof createTestHarness>>;
  let sessionCookie: string;
  let csrfToken: string;

  beforeEach(async () => {
    resetLoginRateLimit();
    harness = await createTestHarness();
    setWordlist(DEFAULT_SEED_WORDS);

    const hash = await argon2.hash('admin-word-review-secret');
    await createAdminUser(harness.db, 'admin', hash);

    const computedFrozen = computePuzzle('a,e,i,k,l,n,s', 'a');
    const computedFuture = computePuzzle('a,e,i,k,l,n,s', 'a');
    await harness.db
      .insertInto('puzzles')
      .values([
        {
          slot: 1,
          letters: 'a,e,i,k,l,n,s',
          center: 'a',
          is_active: 1,
          max_score: computedFrozen.max_score,
          word_count: computedFrozen.hint_data.word_count,
          pangram_count: computedFrozen.hint_data.pangram_count,
          computed_data: JSON.stringify(computedFrozen),
        },
        {
          slot: 2,
          letters: 'a,e,i,k,l,n,s',
          center: 'a',
          is_active: 1,
          max_score: computedFuture.max_score,
          word_count: computedFuture.hint_data.word_count,
          pangram_count: computedFuture.hint_data.pangram_count,
          computed_data: JSON.stringify(computedFuture),
        },
      ])
      .execute();

    // Epoch = today -> slot 1 is today (frozen), slot 2 is strictly future (unfrozen)
    await harness.db
      .insertInto('config')
      .values({ key: 'epoch_date', value: getHelsinkiDateString() })
      .execute();

    const loginRes = await harness.client.api.auth.login.$post({
      json: { username: 'admin', password: 'admin-word-review-secret' },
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

  it('enforces admin auth and CSRF protection on word-review endpoints', async () => {
    const unauthNext = await harness.app.request('/api/admin/word-review/next');
    expect(unauthNext.status).toBe(401);

    const noCsrfPost = await harness.app.request('/api/admin/word-review', {
      method: 'POST',
      headers: { Cookie: sessionCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ word: 'kalske', decision: 'accepted' }),
    });
    expect(noCsrfPost.status).toBe(403);
  });

  it('ranks queue by count vs days, excludes Kotus/blocked/decided/skipped words, and computes affected puzzles', async () => {
    await harness.db
      .insertInto('blocked_words')
      .values({ word: 'estetty' })
      .onConflict((oc) => oc.column('word').doNothing())
      .execute();

    await harness.db
      .insertInto('failed_guesses')
      .values([
        // High count, 1 day: 'alasi' (15x on 1 day, formable in slot 1)
        { word: 'alasi', puzzle_date: '2026-12-01', count: 15 },
        // Moderate count, 3 days: 'säkää' (non-slot1, let's use 'sali' which is 4x3=12 across 3 days, formable in slot 1)
        { word: 'sali', puzzle_date: '2026-12-01', count: 4 },
        { word: 'sali', puzzle_date: '2026-12-02', count: 4 },
        { word: 'sali', puzzle_date: '2026-12-03', count: 4 },
        // Excluded: in Kotus ('kana'), blocked ('estetty'), too short ('aaa'), invalid chars ('abc1')
        { word: 'kana', puzzle_date: '2026-12-01', count: 100 },
        { word: 'estetty', puzzle_date: '2026-12-01', count: 90 },
        { word: 'aaa', puzzle_date: '2026-12-01', count: 80 },
        { word: 'abc1', puzzle_date: '2026-12-01', count: 70 },
      ])
      .execute();

    // Default sort=count -> 'alasi' (15 total, 1 day)
    const countRes = await harness.app.request('/api/admin/word-review/next?sort=count', {
      headers: adminHeaders(),
    });
    expect(countRes.status).toBe(200);
    const countBody = (await countRes.json()) as {
      candidate: {
        word: string;
        total_count: number;
        days_count: number;
        first_seen: string;
        last_seen: string;
        affected_puzzles: number;
      };
      remaining_count: number;
    };
    expect(countBody.remaining_count).toBe(2);
    expect(countBody.candidate.word).toBe('alasi');
    expect(countBody.candidate.total_count).toBe(15);
    expect(countBody.candidate.days_count).toBe(1);
    expect(countBody.candidate.affected_puzzles).toBe(1);

    // sort=days -> 'sali' (12 total, 3 days)
    const daysRes = await harness.app.request('/api/admin/word-review/next?sort=days', {
      headers: adminHeaders(),
    });
    const daysBody = (await daysRes.json()) as {
      candidate: { word: string; total_count: number; days_count: number };
    };
    expect(daysBody.candidate.word).toBe('sali');
    expect(daysBody.candidate.total_count).toBe(12);
    expect(daysBody.candidate.days_count).toBe(3);

    // skip='alasi' under sort=count -> returns 'sali'
    const skipRes = await harness.app.request('/api/admin/word-review/next?sort=count&skip=alasi', {
      headers: adminHeaders(),
    });
    const skipBody = (await skipRes.json()) as {
      candidate: { word: string };
      remaining_count: number;
    };
    expect(skipBody.candidate.word).toBe('sali');
    expect(skipBody.remaining_count).toBe(1);
  });

  it('accepts a word into puzzles immediately, rejects Kotus/blocked accepts, rejects queue words, and removes on DELETE', async () => {
    await harness.db
      .insertInto('failed_guesses')
      .values([
        { word: 'alasi', puzzle_date: '2026-12-01', count: 10 },
        { word: 'kalske', puzzle_date: '2026-12-01', count: 8 },
      ])
      .execute();

    // Cannot accept word already in Kotus
    const kotusRes = await harness.app.request('/api/admin/word-review', {
      method: 'POST',
      headers: { ...adminHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ word: 'kana', decision: 'accepted' }),
    });
    expect(kotusRes.status).toBe(400);

    // Cannot accept word currently on blocked_words list
    await harness.db
      .insertInto('blocked_words')
      .values({ word: 'estetty' })
      .onConflict((oc) => oc.column('word').doNothing())
      .execute();
    const blockedRes = await harness.app.request('/api/admin/word-review', {
      method: 'POST',
      headers: { ...adminHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ word: 'estetty', decision: 'accepted' }),
    });
    expect(blockedRes.status).toBe(400);

    // Accept 'alasi' -> immediately recomputes slot 1 without mutating global _allWords
    const acceptRes = await harness.app.request('/api/admin/word-review', {
      method: 'POST',
      headers: { ...adminHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ word: 'alasi', decision: 'accepted' }),
    });
    expect(acceptRes.status).toBe(200);
    const accepted = (await acceptRes.json()) as {
      word: string;
      decision: string;
      affected_puzzles: number;
    };
    expect(accepted).toEqual({ word: 'alasi', decision: 'accepted', affected_puzzles: 1 });
    expect(getWordlist().has('alasi')).toBe(false); // Global Kotus wordlist never mutated

    // Verify future slot 2 computed_data now includes 'alasi' and its hash, while frozen slot 1 stays untouched
    const [frozenRowAfterAccept, futureRowAfterAccept] = await Promise.all([
      harness.db
        .selectFrom('puzzles')
        .select(['computed_data', 'word_count'])
        .where('slot', '=', 1)
        .executeTakeFirstOrThrow(),
      harness.db
        .selectFrom('puzzles')
        .select(['computed_data', 'word_count'])
        .where('slot', '=', 2)
        .executeTakeFirstOrThrow(),
    ]);
    const parsedFrozenAfterAccept = JSON.parse(frozenRowAfterAccept.computed_data!) as {
      words: string[];
    };
    const parsedFutureAfterAccept = JSON.parse(futureRowAfterAccept.computed_data!) as {
      words: string[];
      word_hashes: string[];
    };
    expect(parsedFrozenAfterAccept.words).not.toContain('alasi');
    expect(parsedFutureAfterAccept.words).toContain('alasi');
    expect(parsedFutureAfterAccept.word_hashes).toContain(hashWord('alasi'));

    // Reject 'kalske'
    const rejectRes = await harness.app.request('/api/admin/word-review', {
      method: 'POST',
      headers: { ...adminHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ word: 'kalske', decision: 'rejected' }),
    });
    expect(rejectRes.status).toBe(200);

    // Verify GET /api/admin/word-review/decisions lists accepted & rejected filtered cleanly
    const acceptedListRes = await harness.app.request(
      '/api/admin/word-review/decisions?decision=accepted',
      { headers: adminHeaders() },
    );
    expect(acceptedListRes.status).toBe(200);
    const acceptedList = (await acceptedListRes.json()) as {
      decisions: Array<{ word: string; decision: string }>;
    };
    expect(acceptedList.decisions.map((d) => d.word)).toEqual(['alasi']);

    const rejectedListRes = await harness.app.request(
      '/api/admin/word-review/decisions?decision=rejected',
      { headers: adminHeaders() },
    );
    expect(rejectedListRes.status).toBe(200);
    const rejectedList = (await rejectedListRes.json()) as {
      decisions: Array<{ word: string; decision: string }>;
    };
    expect(rejectedList.decisions.map((d) => d.word)).toEqual(['kalske']);

    // Queue is now empty
    const emptyRes = await harness.app.request('/api/admin/word-review/next', {
      headers: adminHeaders(),
    });
    const emptyBody = (await emptyRes.json()) as { candidate: null; remaining_count: number };
    expect(emptyBody.candidate).toBeNull();
    expect(emptyBody.remaining_count).toBe(0);

    // Delete accepted 'alasi' -> removes from future slot 2 computed_data
    const delRes = await harness.app.request('/api/admin/word-review/decisions/alasi', {
      method: 'DELETE',
      headers: adminHeaders(),
    });
    expect(delRes.status).toBe(200);

    const rowAfterDelete = await harness.db
      .selectFrom('puzzles')
      .select(['computed_data'])
      .where('slot', '=', 2)
      .executeTakeFirstOrThrow();
    const parsedAfterDelete = JSON.parse(rowAfterDelete.computed_data!) as { words: string[] };
    expect(parsedAfterDelete.words).not.toContain('alasi');

    // Re-accept 'alasi' and then flip it directly to 'rejected' via POST -> must recompute future slot 2 and remove it
    const reAcceptRes = await harness.app.request('/api/admin/word-review', {
      method: 'POST',
      headers: { ...adminHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ word: 'alasi', decision: 'accepted' }),
    });
    expect(reAcceptRes.status).toBe(200);

    const flipRejectRes = await harness.app.request('/api/admin/word-review', {
      method: 'POST',
      headers: { ...adminHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ word: 'alasi', decision: 'rejected' }),
    });
    expect(flipRejectRes.status).toBe(200);
    const flipBody = (await flipRejectRes.json()) as {
      decision: string;
      affected_puzzles: number;
    };
    expect(flipBody.decision).toBe('rejected');
    expect(flipBody.affected_puzzles).toBe(1);

    const rowAfterFlip = await harness.db
      .selectFrom('puzzles')
      .select(['computed_data'])
      .where('slot', '=', 2)
      .executeTakeFirstOrThrow();
    const parsedAfterFlip = JSON.parse(rowAfterFlip.computed_data!) as { words: string[] };
    expect(parsedAfterFlip.words).not.toContain('alasi');
  });

  it('pushes word_decisions and blocked_words exclusion into SQL while preserving normalization fallback', async () => {
    await harness.db
      .insertInto('word_decisions')
      .values({ word: 'decidedword', decision: 'rejected', decided_at: '2026-12-01 10:00:00' })
      .execute();
    await harness.db
      .insertInto('blocked_words')
      .values({ word: 'paloovi' })
      .onConflict((oc) => oc.column('word').doNothing())
      .execute();
    await harness.db
      .insertInto('failed_guesses')
      .values([
        { word: 'decidedword', puzzle_date: '2026-12-01', count: 50 },
        { word: 'paloovi', puzzle_date: '2026-12-01', count: 40 },
        { word: 'palo-ovi', puzzle_date: '2026-12-01', count: 35 },
        { word: 'alasi', puzzle_date: '2026-12-01', count: 12 },
      ])
      .execute();

    const executedSql: string[] = [];
    const spiedDb = harness.db.withPlugin({
      transformQuery: (args) => args.node,
      transformResult: (args) => Promise.resolve(args.result),
    });
    const executor = spiedDb.getExecutor();
    const origExecute = executor.executeQuery.bind(executor);
    executor.executeQuery = async (compiledQuery, queryId) => {
      executedSql.push(compiledQuery.sql);
      return origExecute(compiledQuery, queryId);
    };
    const spiedApp = createApp(spiedDb);

    const res = await spiedApp.request('/api/admin/word-review/next', {
      headers: adminHeaders(),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      candidate: { word: string } | null;
      remaining_count: number;
    };

    expect(body.candidate?.word).toBe('alasi');
    expect(body.remaining_count).toBe(1);
    const failedGuessesSql = executedSql.find((sql) => sql.includes('FROM failed_guesses'));
    expect(failedGuessesSql).toContain('NOT IN (SELECT word FROM word_decisions)');
    expect(failedGuessesSql).toContain('NOT IN (SELECT word FROM blocked_words)');
  });
});
