import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import argon2 from 'argon2';
import SQLite from 'better-sqlite3';
import { getHelsinkiDateString } from '@sanakenno/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDb } from '../../packages/server/src/db/connection.js';
import { createAdminUser } from '../../packages/server/src/features/admin-auth/admin-auth.queries.js';
import { resetLoginRateLimit } from '../../packages/server/src/features/admin-auth/admin-auth.routes.js';
import { freezeReachedPuzzlesAndRollbackPostFreezeCustomWordsAsync } from '../../packages/server/src/features/puzzle/puzzle-freeze.queries.js';
import { addDaysToIsoDate } from '../../packages/server/src/features/puzzle/puzzle-rotation.js';
import {
  computePuzzle,
  DEFAULT_SEED_WORDS,
  setWordlist,
} from '../../packages/server/src/features/puzzle/wordlist.js';
import { createTestHarness } from '../../packages/server/src/testing.js';

describe('Scheduled Puzzle Freezing & Retroactive Rollback (Spec 62)', () => {
  const tempFiles: string[] = [];

  function makeTempDbPath(): string {
    const file = path.join(
      os.tmpdir(),
      `sanakenno-freeze-${Date.now()}-${Math.random().toString(16).slice(2)}.db`,
    );
    tempFiles.push(file);
    return file;
  }

  afterEach(() => {
    resetLoginRateLimit();
    for (const file of tempFiles.splice(0)) {
      for (const suffix of ['', '-wal', '-shm']) {
        const candidate = `${file}${suffix}`;
        if (fs.existsSync(candidate)) fs.unlinkSync(candidate);
      }
    }
  });

  it('migration 0014 stamps past/today frozen_at, strips only post-freeze custom words, leaves blocked words untouched, and is idempotent', async () => {
    const dbPath = makeTempDbPath();
    setWordlist(DEFAULT_SEED_WORDS);

    const today = getHelsinkiDateString();
    const yesterday = addDaysToIsoDate(today, -1);
    const twoDaysAgo = addDaysToIsoDate(today, -2);
    const threeDaysAgo = addDaysToIsoDate(today, -3);

    const rawSqlite = new SQLite(dbPath);
    rawSqlite.exec(`
      CREATE TABLE puzzles (
        slot INTEGER PRIMARY KEY,
        letters TEXT NOT NULL,
        center TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        max_score INTEGER,
        word_count INTEGER DEFAULT NULL,
        pangram_count INTEGER DEFAULT NULL,
        computed_data TEXT DEFAULT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE config (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE blocked_words (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        word TEXT NOT NULL UNIQUE,
        blocked_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE word_decisions (
        word TEXT PRIMARY KEY,
        decision TEXT NOT NULL CHECK (decision IN ('accepted', 'rejected')),
        decided_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE schema_migrations (
        version TEXT PRIMARY KEY,
        applied_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO schema_migrations (version) VALUES
        ('0001-baseline'),
        ('0002-add-puzzle-max-score'),
        ('0003-seed-curated-blocked-words'),
        ('0004-add-player-stats-long-words-and-streak-integrity'),
        ('0005-add-player-transfer-tickets'),
        ('0006-add-player-puzzle-state-revealed'),
        ('0007-cleanup-legacy-schema'),
        ('0008-add-puzzle-computed-data'),
        ('0009-consolidate-player-stats-into-puzzle-states'),
        ('0010-puzzle-metadata-columns-and-indexes'),
        ('0011-turso-hygiene-and-data-repair'),
        ('0012-curated-unfindable-words-and-recompute'),
        ('0013-add-word-decisions-table');
    `);

    // Epoch = twoDaysAgo -> slot 1 = twoDaysAgo (past), slot 2 = yesterday (past), slot 3 = today, slot 4 = tomorrow (future)
    rawSqlite
      .prepare('INSERT INTO config (key, value) VALUES (?, ?)')
      .run('epoch_date', twoDaysAgo);

    // Existing blocked word 'kana' (must stay blocked on past puzzles; never re-added!)
    rawSqlite.prepare('INSERT INTO blocked_words (word) VALUES (?)').run('kana');

    // Accepted custom words:
    // - 'sali' decided threeDaysAgo (BEFORE all slots -> must STAY on slot 1, 2, 3, 4)
    // - 'alasi' decided yesterday noon UTC -> Helsinki date = yesterday (post-freeze for slot 1 & 2; pre-freeze for slot 3 & 4)
    rawSqlite
      .prepare('INSERT INTO word_decisions (word, decision, decided_at) VALUES (?, ?, ?)')
      .run('sali', 'accepted', `${threeDaysAgo} 10:00:00`);
    rawSqlite
      .prepare('INSERT INTO word_decisions (word, decision, decided_at) VALUES (?, ?, ?)')
      .run('alasi', 'accepted', `${yesterday} 12:00:00`);

    // All 4 active puzzles + 1 inactive puzzle were computed with 'kana' blocked AND both 'sali' + 'alasi' included
    const preMigrationPayload = computePuzzle('a,e,i,k,l,n,s', 'a', ['kana'], ['sali', 'alasi']);
    expect(preMigrationPayload.words).toContain('sali');
    expect(preMigrationPayload.words).toContain('alasi');
    expect(preMigrationPayload.words).not.toContain('kana');

    const insertPuzzle = rawSqlite.prepare(
      'INSERT INTO puzzles (slot, letters, center, is_active, max_score, word_count, pangram_count, computed_data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );
    const payloadJson = JSON.stringify(preMigrationPayload);
    for (const [slot, active] of [
      [1, 1],
      [2, 1],
      [3, 1],
      [4, 1],
      [5, 0],
    ] as const) {
      insertPuzzle.run(
        slot,
        'a,e,i,k,l,n,s',
        'a',
        active,
        preMigrationPayload.max_score,
        preMigrationPayload.hint_data.word_count,
        preMigrationPayload.hint_data.pangram_count,
        payloadJson,
      );
    }
    rawSqlite.close();

    const db = await createDb(dbPath);
    try {
      const rows = await db
        .selectFrom('puzzles')
        .select(['slot', 'frozen_at', 'max_score', 'word_count', 'computed_data'])
        .orderBy('slot', 'asc')
        .execute();

      const bySlot = new Map(rows.map((r) => [Number(r.slot), r]));
      const expectedRolledBack = computePuzzle('a,e,i,k,l,n,s', 'a', ['kana'], ['sali']);

      // Slot 1 (twoDaysAgo) & Slot 2 (yesterday): stamped, 'alasi' stripped, 'sali' preserved, 'kana' still excluded
      for (const [slot, expectedDate] of [
        [1, twoDaysAgo],
        [2, yesterday],
      ] as const) {
        const row = bySlot.get(slot)!;
        expect(row.frozen_at).toBe(expectedDate);
        expect(row.max_score).toBe(expectedRolledBack.max_score);
        expect(row.word_count).toBe(expectedRolledBack.hint_data.word_count);
        const words = (JSON.parse(row.computed_data!) as { words: string[] }).words;
        expect(words).not.toContain('alasi');
        expect(words).toContain('sali');
        expect(words).not.toContain('kana');
      }

      // Slot 3 (today): stamped with today, keeps BOTH 'sali' and 'alasi' (accepted before today's midnight!)
      const slot3 = bySlot.get(3)!;
      expect(slot3.frozen_at).toBe(today);
      expect(slot3.max_score).toBe(preMigrationPayload.max_score);
      expect((JSON.parse(slot3.computed_data!) as { words: string[] }).words).toContain('alasi');

      // Slot 4 (future) & Slot 5 (inactive): NOT stamped, unchanged
      expect(bySlot.get(4)!.frozen_at).toBeNull();
      expect(bySlot.get(4)!.max_score).toBe(preMigrationPayload.max_score);
      expect(bySlot.get(5)!.frozen_at).toBeNull();

      // Re-running helper is an idempotent no-op
      const secondRun = await freezeReachedPuzzlesAndRollbackPostFreezeCustomWordsAsync(db, today);
      expect(secondRun).toEqual({ stamped: 0, rolledBack: 0 });
    } finally {
      await db.destroy();
    }
  });

  describe('Runtime Freeze Enforcement & Admin Parity', () => {
    let harness: Awaited<ReturnType<typeof createTestHarness>>;
    let sessionCookie: string;
    let csrfToken: string;
    const today = getHelsinkiDateString();
    const yesterday = addDaysToIsoDate(today, -1);

    beforeEach(async () => {
      resetLoginRateLimit();
      harness = await createTestHarness();
      setWordlist(DEFAULT_SEED_WORDS);

      const hash = await argon2.hash('freeze-admin-secret');
      await createAdminUser(harness.db, 'admin', hash);

      const p = computePuzzle('a,e,i,k,l,n,s', 'a');
      const pJson = JSON.stringify(p);

      // epoch = yesterday -> slot 1 = yesterday (past), slot 2 = today, slot 3 = tomorrow (future)
      await harness.db
        .insertInto('puzzles')
        .values([
          {
            slot: 1,
            letters: 'a,e,i,k,l,n,s',
            center: 'a',
            is_active: 1,
            max_score: p.max_score,
            word_count: p.hint_data.word_count,
            pangram_count: p.hint_data.pangram_count,
            computed_data: pJson,
            frozen_at: yesterday,
          },
          {
            slot: 2,
            letters: 'a,e,i,k,l,n,s',
            center: 'a',
            is_active: 1,
            max_score: p.max_score,
            word_count: p.hint_data.word_count,
            pangram_count: p.hint_data.pangram_count,
            computed_data: pJson,
            frozen_at: null, // Intentionally unstamped to test schedule-rule + lazy stamping
          },
          {
            slot: 3,
            letters: 'a,e,i,k,l,n,s',
            center: 'a',
            is_active: 1,
            max_score: p.max_score,
            word_count: p.hint_data.word_count,
            pangram_count: p.hint_data.pangram_count,
            computed_data: pJson,
            frozen_at: null,
          },
        ])
        .execute();

      await harness.db
        .insertInto('config')
        .values({ key: 'epoch_date', value: yesterday })
        .execute();

      const loginRes = await harness.client.api.auth.login.$post({
        json: { username: 'admin', password: 'freeze-admin-secret' },
      });
      sessionCookie = loginRes.headers.get('set-cookie')?.split(';')[0] ?? '';
      csrfToken = ((await loginRes.json()) as { csrfToken: string }).csrfToken;
    });

    afterEach(async () => {
      await harness.destroy();
    });

    function adminHeaders() {
      return { Cookie: sessionCookie, 'X-CSRF-Token': csrfToken };
    }

    it('lazily stamps frozen_at on first GET /api/puzzle serve for today', async () => {
      const before = await harness.db
        .selectFrom('puzzles')
        .select('frozen_at')
        .where('slot', '=', 2)
        .executeTakeFirstOrThrow();
      expect(before.frozen_at).toBeNull();

      const res = await harness.app.request('/api/puzzle');
      expect(res.status).toBe(200);

      const after = await harness.db
        .selectFrom('puzzles')
        .select('frozen_at')
        .where('slot', '=', 2)
        .executeTakeFirstOrThrow();
      expect(after.frozen_at).toBe(today);
    });

    it('never mutates past/today puzzles on word-review accept/undo or block/unblock, only recomputes unfrozen future puzzles', async () => {
      await harness.db
        .insertInto('failed_guesses')
        .values({ word: 'alasi', puzzle_date: yesterday, count: 12 })
        .execute();

      // WordReview preview counts ONLY unfrozen future slot 3 (not frozen slots 1 & 2)
      const nextRes = await harness.app.request('/api/admin/word-review/next', {
        headers: adminHeaders(),
      });
      expect(nextRes.status).toBe(200);
      const nextBody = (await nextRes.json()) as {
        candidate: { word: string; affected_puzzles: number };
      };
      expect(nextBody.candidate.word).toBe('alasi');
      expect(nextBody.candidate.affected_puzzles).toBe(1);

      // Accept 'alasi' -> updates ONLY slot 3, leaves slot 1 (past) & slot 2 (today, even before lazy stamp!) untouched
      const acceptRes = await harness.app.request('/api/admin/word-review', {
        method: 'POST',
        headers: { ...adminHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ word: 'alasi', decision: 'accepted' }),
      });
      expect(acceptRes.status).toBe(200);
      expect(await acceptRes.json()).toEqual({
        word: 'alasi',
        decision: 'accepted',
        affected_puzzles: 1,
      });

      const afterAccept = await harness.db
        .selectFrom('puzzles')
        .select(['slot', 'computed_data'])
        .orderBy('slot', 'asc')
        .execute();
      expect(
        (JSON.parse(afterAccept[0]!.computed_data!) as { words: string[] }).words,
      ).not.toContain('alasi');
      expect(
        (JSON.parse(afterAccept[1]!.computed_data!) as { words: string[] }).words,
      ).not.toContain('alasi');
      expect((JSON.parse(afterAccept[2]!.computed_data!) as { words: string[] }).words).toContain(
        'alasi',
      );

      // Block 'kana' -> removes ONLY from future slot 3; past slot 1 & today slot 2 KEEP 'kana'
      const blockRes = await harness.client.api.admin.block.$post(
        { json: { word: 'kana' } },
        { headers: adminHeaders() },
      );
      expect(blockRes.status).toBe(200);
      expect(await blockRes.json()).toEqual({
        status: 'blocked',
        word: 'kana',
        affected_puzzles: 1,
      });

      const afterBlock = await harness.db
        .selectFrom('puzzles')
        .select(['slot', 'computed_data'])
        .orderBy('slot', 'asc')
        .execute();
      expect((JSON.parse(afterBlock[0]!.computed_data!) as { words: string[] }).words).toContain(
        'kana',
      );
      expect((JSON.parse(afterBlock[1]!.computed_data!) as { words: string[] }).words).toContain(
        'kana',
      );
      expect(
        (JSON.parse(afterBlock[2]!.computed_data!) as { words: string[] }).words,
      ).not.toContain('kana');

      // GET /api/admin/puzzle/variations for frozen slot 1 returns frozen_words including 'kana' and NOT 'alasi'
      const frozenVarRes = await harness.client.api.admin.puzzle.variations.$get(
        { query: { slot: '1' } },
        { headers: adminHeaders() },
      );
      expect(frozenVarRes.status).toBe(200);
      const frozenVarBody = (await frozenVarRes.json()) as unknown as {
        is_frozen: boolean;
        frozen_at: string | null;
        frozen_words: string[];
        frozen_max_score: number;
        variations: Array<{ center: string; word_count: number; is_active?: boolean }>;
      };
      expect(frozenVarBody.is_frozen).toBe(true);
      expect(frozenVarBody.frozen_at).toBe(yesterday);
      expect(frozenVarBody.frozen_words).toContain('kana');
      expect(frozenVarBody.frozen_words).not.toContain('alasi');
      const activeVar = frozenVarBody.variations.find((v) => v.is_active);
      expect(activeVar?.word_count).toBe(frozenVarBody.frozen_words.length);

      // HardestWords excludes newly blocked 'kana' even though frozen slot 1 still contains it
      await harness.db
        .insertInto('word_finds')
        .values([
          { word: 'kala', puzzle_number: 1, count: 10 },
          { word: 'kana', puzzle_number: 1, count: 0 },
        ])
        .execute();
      const hardestRes = await harness.app.request(
        '/api/admin/word-finds/hardest?min_puzzles=1&max_find_rate=0.5',
        { headers: adminHeaders() },
      );
      expect(hardestRes.status).toBe(200);
      const hardestBody = (await hardestRes.json()) as { words: Array<{ word: string }> };
      expect(hardestBody.words.map((w) => w.word)).not.toContain('kana');

      // Delete accepted 'alasi' -> removes from future slot 3 only
      const undoRes = await harness.app.request('/api/admin/word-review/decisions/alasi', {
        method: 'DELETE',
        headers: adminHeaders(),
      });
      expect(undoRes.status).toBe(200);
      expect(await undoRes.json()).toEqual({
        status: 'deleted',
        word: 'alasi',
        affected_puzzles: 1,
      });

      // Unblock 'kana' -> restores on future slot 3 only
      const blockedList = await harness.db
        .selectFrom('blocked_words')
        .select(['id', 'word'])
        .where('word', '=', 'kana')
        .executeTakeFirstOrThrow();
      const unblockRes = await harness.client.api.admin.block[':id'].$delete(
        { param: { id: String(blockedList.id) } },
        { headers: adminHeaders() },
      );
      expect(unblockRes.status).toBe(200);
      expect(await unblockRes.json()).toEqual({
        status: 'unblocked',
        id: Number(blockedList.id),
        affected_puzzles: 1,
      });

      const finalSlot3 = await harness.db
        .selectFrom('puzzles')
        .select('computed_data')
        .where('slot', '=', 3)
        .executeTakeFirstOrThrow();
      const finalWords = (JSON.parse(finalSlot3.computed_data!) as { words: string[] }).words;
      expect(finalWords).toContain('kana');
      expect(finalWords).not.toContain('alasi');
    });
  });
});
