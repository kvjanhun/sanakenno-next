import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import SQLite from 'better-sqlite3';
import { getHelsinkiDateString } from '@sanakenno/shared';
import { sql } from 'kysely';
import { afterEach, describe, expect, it } from 'vitest';
import { runMigrationsAsync } from '../../packages/server/src/db/async-migrations.js';
import { createDb } from '../../packages/server/src/db/connection.js';
import argon2 from 'argon2';
import { createAdminUser } from '../../packages/server/src/features/admin-auth/admin-auth.queries.js';
import {
  insertOrUpdatePuzzle,
  softDeletePuzzle,
} from '../../packages/server/src/features/admin-puzzles/admin-puzzles.queries.js';
import {
  DEFAULT_SEED_WORDS,
  setWordlist,
} from '../../packages/server/src/features/puzzle/wordlist.js';
import { createTestHarness } from '../../packages/server/src/testing.js';

describe('Spec 53 regressions (elapsed_ms, session_id, in_rotation, migration 0011)', () => {
  const tempFiles: string[] = [];

  function makeTempDbPath(): string {
    const file = path.join(
      os.tmpdir(),
      `sanakenno-spec53-${Date.now()}-${Math.random().toString(36).slice(2)}.db`,
    );
    tempFiles.push(file);
    return file;
  }

  afterEach(() => {
    setWordlist(DEFAULT_SEED_WORDS);
    for (const file of tempFiles.splice(0)) {
      for (const suffix of ['', '-wal', '-shm']) {
        if (fs.existsSync(file + suffix)) fs.unlinkSync(file + suffix);
      }
    }
  });

  it('uses client elapsed_ms monotonically and never inflates existing puzzle elapsed_ms to wall-clock age', async () => {
    const harness = await createTestHarness();
    try {
      await harness.db
        .insertInto('puzzles')
        .values([{ slot: 1, letters: 'a,e,i,k,l,n,s', center: 'a', is_active: 1, max_score: 100 }])
        .execute();

      const initRes = await harness.client.api.player.auth.init.$post();
      const player = (await initRes.json()) as { token: string };
      const headers = { Authorization: `Bearer ${player.token}` };
      const tenDaysAgo = Date.now() - 10 * 86_400_000;

      // Initial sync with explicit active elapsed_ms = 42_000
      const res1 = await harness.client.api.player.sync.progress.$post(
        {
          json: {
            puzzle_number: 1,
            date: '2026-12-01',
            found_words: ['kana'],
            score: 1,
            hints_unlocked: [],
            started_at: tenDaysAgo,
            total_paused_ms: 0,
            score_before_hints: null,
            max_score: 100,
            elapsed_ms: 42_000,
          },
        },
        { headers },
      );
      expect(res1.status).toBe(200);

      // Re-sync without elapsed_ms -> must preserve 42_000 instead of 10 days wall-clock!
      const res2 = await harness.client.api.player.sync.progress.$post(
        {
          json: {
            puzzle_number: 1,
            date: '2026-12-01',
            found_words: ['kana', 'kala'],
            score: 2,
            hints_unlocked: [],
            started_at: tenDaysAgo,
            total_paused_ms: 0,
            score_before_hints: null,
            max_score: 100,
          },
        },
        { headers },
      );
      expect(res2.status).toBe(200);

      const row = await harness.db
        .selectFrom('player_puzzle_states')
        .select('elapsed_ms')
        .where('puzzle_number', '=', 1)
        .executeTakeFirstOrThrow();
      expect(Number(row.elapsed_ms)).toBe(42_000);
    } finally {
      await harness.destroy();
    }
  });

  it('records achievement session_id and counts unique players in Admin Stats mode=users', async () => {
    const harness = await createTestHarness();
    try {
      await harness.db
        .insertInto('puzzles')
        .values([{ slot: 1, letters: 'a,e,i,k,l,n,s', center: 'a', is_active: 1, max_score: 100 }])
        .execute();
      const pwHash = await argon2.hash('admin-secret-123');
      await createAdminUser(harness.db, 'admin', pwHash);

      const sid = 'a'.repeat(32);
      const r1 = await harness.client.api.achievement.$post({
        json: {
          puzzle_number: 1,
          rank: 'Hyvä alku',
          score: 2,
          max_score: 100,
          words_found: 2,
          session_id: sid,
        },
      });
      const r2 = await harness.client.api.achievement.$post({
        json: {
          puzzle_number: 1,
          rank: 'Onnistuja',
          score: 25,
          max_score: 100,
          words_found: 6,
          session_id: sid,
        },
      });
      expect(r1.status).toBe(201);
      expect(r2.status).toBe(201);

      const loginRes = await harness.client.api.auth.login.$post({
        json: { username: 'admin', password: 'admin-secret-123' },
      });
      const cookie = loginRes.headers.get('set-cookie')?.split(';')[0] ?? '';

      const statsRes = await harness.client.api.admin.achievements.$get(
        { query: { days: '7', mode: 'users' } },
        { headers: { Cookie: cookie } },
      );
      expect(statsRes.status).toBe(200);
      const body = (await statsRes.json()) as { totals: Record<string, number> };
      expect(body.totals['Onnistuja']).toBe(1);
    } finally {
      await harness.destroy();
    }
  });

  it('keeps combinations.in_rotation accurate across create, letter update, duplicate sets, and soft delete', async () => {
    const db = await createDb(':memory:');
    try {
      await db
        .insertInto('combinations')
        .values([
          {
            letters: 'aeiklns',
            total_pangrams: 1,
            min_word_count: 10,
            max_word_count: 20,
            min_max_score: 50,
            max_max_score: 100,
            variations: '[]',
            in_rotation: 0,
          },
          {
            letters: 'ehiknos',
            total_pangrams: 1,
            min_word_count: 10,
            max_word_count: 20,
            min_max_score: 50,
            max_max_score: 100,
            variations: '[]',
            in_rotation: 0,
          },
        ])
        .execute();

      await insertOrUpdatePuzzle(db, 1, 'a,e,i,k,l,n,s', 'a');
      expect(
        (
          await db
            .selectFrom('combinations')
            .select('in_rotation')
            .where('letters', '=', 'aeiklns')
            .executeTakeFirstOrThrow()
        ).in_rotation,
      ).toBe(1);

      // Duplicate active slot sharing the same 7-letter set
      await insertOrUpdatePuzzle(db, 2, 'a,e,i,k,l,n,s', 'k');
      await softDeletePuzzle(db, 1);
      expect(
        (
          await db
            .selectFrom('combinations')
            .select('in_rotation')
            .where('letters', '=', 'aeiklns')
            .executeTakeFirstOrThrow()
        ).in_rotation,
      ).toBe(1);

      // Updating slot 2 to a different set flips old set to 0 and new set to 1
      await insertOrUpdatePuzzle(db, 2, 'e,h,i,k,n,o,s', 'n');
      const rows = await db
        .selectFrom('combinations')
        .select(['letters', 'in_rotation'])
        .orderBy('letters', 'asc')
        .execute();
      expect(rows).toEqual([
        { letters: 'aeiklns', in_rotation: 0 },
        { letters: 'ehiknos', in_rotation: 1 },
      ]);
    } finally {
      await db.destroy();
    }
  });

  it('migration 0011 cleans legacy artifacts, expired/orphan rows, syncs in_rotation, and repairs is_daily', async () => {
    const dbPath = makeTempDbPath();
    const db = await createDb(dbPath);
    await db.destroy();

    // Rewind migration 0011 and seed pre-0011 Turso-like state
    const raw = new SQLite(dbPath);
    raw.exec(`
      CREATE TABLE _litestream_lock (id INTEGER);
      CREATE TABLE _litestream_seq (id INTEGER PRIMARY KEY, seq INTEGER);
      INSERT INTO config (key, value) VALUES ('puzzle_cache_generation', '328');
      INSERT INTO puzzles (slot, letters, center, is_active, max_score, word_count, pangram_count)
        VALUES (1, 'a,e,i,k,l,n,s', 'a', 1, 50, 5, 1);
      INSERT INTO combinations (letters, total_pangrams, min_word_count, max_word_count, min_max_score, max_max_score, variations, in_rotation)
        VALUES ('aeiklns', 1, 5, 10, 50, 100, '[]', 0);
      INSERT INTO combinations (letters, total_pangrams, min_word_count, max_word_count, min_max_score, max_max_score, variations, in_rotation)
        VALUES ('ehiknos', 1, 5, 10, 50, 100, '[]', 1);
      DELETE FROM schema_migrations WHERE version = '0011-turso-hygiene-and-data-repair';
    `);

    const pastIso = '2020-01-01T00:00:00.000Z';
    const futureIso = '2099-01-01T00:00:00.000Z';
    const sameDayStartMs = Date.parse('2026-12-01T10:00:00Z');
    const sameDayHki = getHelsinkiDateString(new Date(sameDayStartMs));

    raw.exec(`
      INSERT INTO players (id, player_key_hash, preferences) VALUES
        (10, 'orphan-empty', NULL),
        (11, 'has-prefs', '{"themeId":"hehku"}'),
        (12, 'has-state', NULL),
        (13, 'has-active-sess', NULL);
      INSERT INTO player_sessions (id, player_id, expires_at) VALUES
        ('expired-s', 10, '${pastIso}'),
        ('active-s', 13, '${futureIso}');
      INSERT INTO player_transfer_tickets (id, player_id, code, expires_at) VALUES
        ('expired-t', 13, '111-222', '${pastIso}'),
        ('active-t', 13, '333-444', '${futureIso}');
      INSERT INTO player_puzzle_states (player_id, puzzle_number, found_words, score, started_at, date, is_daily, played_at_date) VALUES
        (12, 1, '["kana"]', 1, ${sameDayStartMs}, '${sameDayHki}', 0, NULL),
        (12, 2, '["kala"]', 1, ${sameDayStartMs}, '2026-11-01', 0, '2026-12-01'),
        (12, 3, '["sana"]', 1, ${sameDayStartMs}, '${sameDayHki}', 0, '2027-03-01');
    `);
    raw.close();

    const migrated = await createDb(dbPath);
    try {
      await runMigrationsAsync(migrated);

      const tables = await sql<{ name: string }>`
        SELECT name FROM sqlite_master WHERE type = 'table'
      `.execute(migrated);
      const tableNames = new Set(tables.rows.map((r) => r.name));
      expect(tableNames.has('_litestream_lock')).toBe(false);
      expect(tableNames.has('_litestream_seq')).toBe(false);

      const genConfig = await migrated
        .selectFrom('config')
        .selectAll()
        .where('key', '=', 'puzzle_cache_generation')
        .executeTakeFirst();
      expect(genConfig).toBeUndefined();

      expect(
        (await migrated.selectFrom('player_sessions').select('id').execute()).map((r) => r.id),
      ).toEqual(['active-s']);
      expect(
        (await migrated.selectFrom('player_transfer_tickets').select('id').execute()).map(
          (r) => r.id,
        ),
      ).toEqual(['active-t']);

      const playerIds = (
        await migrated.selectFrom('players').select('id').orderBy('id', 'asc').execute()
      ).map((r) => Number(r.id));
      expect(playerIds).toEqual([11, 12, 13]);

      const combs = await migrated
        .selectFrom('combinations')
        .select(['letters', 'in_rotation'])
        .orderBy('letters', 'asc')
        .execute();
      expect(combs).toEqual([
        { letters: 'aeiklns', in_rotation: 1 },
        { letters: 'ehiknos', in_rotation: 0 },
      ]);

      const states = await migrated
        .selectFrom('player_puzzle_states')
        .select(['puzzle_number', 'is_daily', 'played_at_date'])
        .where('player_id', '=', 12)
        .orderBy('puzzle_number', 'asc')
        .execute();
      expect(states).toEqual([
        { puzzle_number: 1, is_daily: 1, played_at_date: sameDayHki },
        { puzzle_number: 2, is_daily: 0, played_at_date: '2026-12-01' },
        { puzzle_number: 3, is_daily: 1, played_at_date: sameDayHki },
      ]);
    } finally {
      await migrated.destroy();
    }
  });
});
