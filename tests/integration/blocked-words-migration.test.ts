import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import SQLite from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CURATED_BLOCKED_WORDS,
  EMPIRICAL_UNFINDABLE_BLOCKED_WORDS,
} from '../../packages/server/src/db/baseline-sql.js';
import { createDb } from '../../packages/server/src/db/connection.js';
import { getBlockedWords } from '../../packages/server/src/features/puzzle/puzzle.queries.js';
import { puzzleWords, setWordlist } from '../../packages/server/src/features/puzzle/wordlist.js';

describe('Blocked words curation & migration 0003 (integration)', () => {
  const tempFiles: string[] = [];

  function makeTempDbPath(): string {
    const file = path.join(
      os.tmpdir(),
      `sanakenno-blocked-${Date.now()}-${Math.random().toString(36).slice(2)}.db`,
    );
    tempFiles.push(file);
    return file;
  }

  afterEach(() => {
    for (const file of tempFiles.splice(0)) {
      for (const suffix of ['', '-wal', '-shm']) {
        if (fs.existsSync(file + suffix)) {
          fs.unlinkSync(file + suffix);
        }
      }
    }
  });

  it('seeds curated slurs, hate speech, and explicit violence into blocked_words', async () => {
    const dbPath = makeTempDbPath();
    const db = await createDb(dbPath);

    try {
      const blocked = await getBlockedWords(db);

      // Verify all curated offensive words are blocked in SQLite
      for (const word of CURATED_BLOCKED_WORDS) {
        expect(blocked).toContain(word);
      }

      // Check key categories
      expect(blocked).toContain('hintti'); // homophobic slur
      expect(blocked).toContain('huora'); // misogynistic slur
      expect(blocked).toContain('neekeri'); // racial slur
      expect(blocked).toContain('ryssä'); // ethnic slur
      expect(blocked).toContain('natsilainen'); // hate speech
      expect(blocked).toContain('pedofiili'); // sexual abuse
      expect(blocked).toContain('raiskaus'); // sexual violence
    } finally {
      await db.destroy();
    }
  });

  it('keeps religious/cultural words and standard Finnish swearwords unblocked and playable', async () => {
    const dbPath = makeTempDbPath();
    const db = await createDb(dbPath);

    try {
      const blocked = await getBlockedWords(db);

      // Religious and cultural words must NOT be blocked
      expect(blocked).not.toContain('raamattu');
      expect(blocked).not.toContain('koraani');
      expect(blocked).not.toContain('suvivirsi');

      // Conversational swearwords other than mulkku must NOT be in blocked_words
      expect(blocked).not.toContain('kulli');
      expect(blocked).not.toContain('kyrpä');
      expect(blocked).not.toContain('kusipää');
      expect(blocked).toContain('mulkku');

      // Verify playable in puzzleWords when letters permit
      setWordlist(['raamattu', 'koraani', 'suvivirsi', 'neekeri', 'kana']);

      // Letters: a, m, r, t, u (center: a) -> contains 'raamattu'
      const matchedReligious = puzzleWords('a,m,r,t,u,x,y', 'a', blocked);
      expect(matchedReligious).toContain('raamattu');

      // Letters: e, k, n, r, i (center: e) -> blocked words filtered out
      const matchedOffensive = puzzleWords('e,k,n,r,i,x,y', 'e', blocked);
      expect(matchedOffensive).not.toContain('neekeri');
    } finally {
      await db.destroy();
    }
  });

  it('merges cleanly and idempotently with existing manual blocked words from production history', async () => {
    const dbPath = makeTempDbPath();
    const rawSqlite = new SQLite(dbPath);

    // Create table and insert simulated 122 production manual words, some overlapping
    rawSqlite.exec(`
      CREATE TABLE IF NOT EXISTS blocked_words (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        word TEXT NOT NULL UNIQUE,
        blocked_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        applied_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO schema_migrations (version) VALUES ('0001-baseline'), ('0002-add-puzzle-max-score');
    `);

    const insertStmt = rawSqlite.prepare('INSERT OR IGNORE INTO blocked_words (word) VALUES (?)');
    // Insert 122 simulated historical words including overlap with 'neekeri'
    insertStmt.run('neekeri');
    insertStmt.run('legacy_bad_word_1');
    for (let i = 2; i <= 121; i++) {
      insertStmt.run(`prod_blocked_${i}`);
    }

    const countBefore = (
      rawSqlite.prepare('SELECT count(*) as count FROM blocked_words').get() as {
        count: number;
      }
    ).count;
    expect(countBefore).toBe(122);

    rawSqlite.close();

    const db = await createDb(dbPath);
    try {
      const blocked = await getBlockedWords(db);

      // Legacy words preserved
      expect(blocked).toContain('legacy_bad_word_1');
      expect(blocked).toContain('prod_blocked_50');

      // Curated words added cleanly
      expect(blocked).toContain('huora');
      expect(blocked).toContain('pedofiili');

      // Total count is 122 + new unique words (minus overlap 'neekeri')
      expect(blocked.length).toBeGreaterThan(122);
    } finally {
      await db.destroy();
    }
  });

  it('migration 0012 seeds EMPIRICAL_UNFINDABLE_BLOCKED_WORDS idempotently and recomputes only affected active puzzles', async () => {
    const dbPath = makeTempDbPath();
    setWordlist(['lues', 'lusa', 'sula', 'kana', 'kala', 'lakana']);

    const rawSqlite = new SQLite(dbPath);
    rawSqlite.exec(`
      CREATE TABLE IF NOT EXISTS puzzles (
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
      CREATE TABLE IF NOT EXISTS blocked_words (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        word TEXT NOT NULL UNIQUE,
        blocked_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS schema_migrations (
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
        ('0011-turso-hygiene-and-data-repair');
    `);

    // Pre-existing manual block overlapping with 'lues'
    rawSqlite.prepare('INSERT INTO blocked_words (word) VALUES (?)').run('lues');

    // Slot 1 (active, affected by 'lues')
    const staleAffectedData = JSON.stringify({
      words: ['lues', 'lusa', 'sula'],
      word_hashes: ['h1', 'h2', 'h3'],
      max_score: 3,
      hint_data: { word_count: 3, pangram_count: 0 },
    });
    // Slot 2 (active, unaffected by blocked batch)
    const unaffectedData = JSON.stringify({
      words: ['kana', 'kala', 'lakana'],
      word_hashes: ['a1', 'a2', 'a3'],
      max_score: 9,
      hint_data: { word_count: 3, pangram_count: 0 },
    });
    // Slot 3 (inactive, matches 'lues' — must NOT be recomputed)
    const inactiveData = JSON.stringify({
      words: ['lues', 'lusa'],
      word_hashes: ['i1', 'i2'],
      max_score: 99,
      hint_data: { word_count: 2, pangram_count: 0 },
    });

    const insertPuzzle = rawSqlite.prepare(
      'INSERT INTO puzzles (slot, letters, center, is_active, max_score, word_count, pangram_count, computed_data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );
    insertPuzzle.run(1, 'e,l,s,u,a,k,n', 'l', 1, 3, 3, 0, staleAffectedData);
    insertPuzzle.run(2, 'a,k,l,n,i,o,s', 'a', 1, 9, 3, 0, unaffectedData);
    insertPuzzle.run(3, 'e,l,s,u,a,k,n', 'l', 0, 99, 2, 0, inactiveData);
    rawSqlite.close();

    const db = await createDb(dbPath);
    try {
      const blocked = await getBlockedWords(db);
      expect(blocked).toContain('mulkku');
      for (const word of EMPIRICAL_UNFINDABLE_BLOCKED_WORDS) {
        expect(blocked).toContain(word);
      }

      const rows = await db
        .selectFrom('puzzles')
        .select(['slot', 'max_score', 'word_count', 'computed_data'])
        .orderBy('slot', 'asc')
        .execute();

      const slot1 = rows.find((r) => r.slot === 1)!;
      const slot1Parsed = JSON.parse(slot1.computed_data!) as { words: string[] };
      expect(slot1Parsed.words).toEqual(['kala', 'lakana', 'lusa', 'sula']);
      expect(slot1.word_count).toBe(4);
      expect(slot1.max_score).toBe(9);

      // Unaffected active slot kept exact stale sentinel JSON
      const slot2 = rows.find((r) => r.slot === 2)!;
      expect(slot2.computed_data).toBe(unaffectedData);
      expect(slot2.max_score).toBe(9);

      // Inactive slot left completely untouched
      const slot3 = rows.find((r) => r.slot === 3)!;
      expect(slot3.computed_data).toBe(inactiveData);
      expect(slot3.max_score).toBe(99);
    } finally {
      await db.destroy();
    }
  });
});
