import { sql, type Kysely } from 'kysely';
import { BASELINE_STATEMENTS, EMPIRICAL_UNFINDABLE_BLOCKED_WORDS } from './baseline-sql.js';
import {
  backfillMissingActivePuzzlesAsync,
  consolidateLegacyPlayerStatsAsync,
  ensureColumnAsync,
  freezeReachedPuzzlesAndRollbackPostFreezeCustomWordsAsync,
  hasTableAsync,
  recomputeActivePuzzlesAffectedByWordsAsync,
  repairIsDailyFromStartedAtAsync,
  seedCuratedBlockedWordsAsync,
  syncCombinationsInRotationAsync,
} from './migration-helpers.js';
import { runImmediateTransactionWithRetry } from './retry.js';
import type { Database } from './schema.js';

export { ensureColumnAsync };

interface AsyncMigration {
  version: string;
  description: string;
  up: (db: Kysely<Database>) => Promise<void>;
  postUp?: (db: Kysely<Database>) => Promise<void>;
}

export const ASYNC_MIGRATIONS: readonly AsyncMigration[] = [
  {
    version: '0001-baseline',
    description: 'Adopt baseline schema columns',
    async up(db) {
      await ensureColumnAsync(db, 'players', 'preferences', 'TEXT');
      await ensureColumnAsync(db, 'puzzles', 'is_active', 'INTEGER NOT NULL DEFAULT 1');
      await ensureColumnAsync(
        db,
        'player_stats',
        'best_no_hint_score',
        'INTEGER NOT NULL DEFAULT 0',
      );
    },
  },
  {
    version: '0002-add-puzzle-max-score',
    description: 'Ensure max_score column exists on puzzles',
    async up(db) {
      await ensureColumnAsync(db, 'puzzles', 'max_score', 'INTEGER');
    },
  },
  {
    version: '0003-seed-curated-blocked-words',
    description: 'Seed curated slurs, hate speech, and explicit violence into blocked_words',
    async up(db) {
      await seedCuratedBlockedWordsAsync(db);
    },
  },
  {
    version: '0004-add-player-stats-long-words-and-streak-integrity',
    description: 'Ensure long_words_count, is_daily, and played_at_date exist on player_stats',
    async up(db) {
      await ensureColumnAsync(db, 'player_stats', 'long_words_count', 'INTEGER NOT NULL DEFAULT 0');
      await ensureColumnAsync(db, 'player_stats', 'is_daily', 'INTEGER NOT NULL DEFAULT 0');
      await ensureColumnAsync(db, 'player_stats', 'played_at_date', 'TEXT DEFAULT NULL');
    },
  },
  {
    version: '0005-add-player-transfer-tickets',
    description: 'Ensure player_transfer_tickets table exists for 15-minute pairing tickets',
    async up(db) {
      await sql`
        CREATE TABLE IF NOT EXISTS player_transfer_tickets (
          id         TEXT PRIMARY KEY,
          player_id  INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
          code       TEXT NOT NULL UNIQUE,
          expires_at TEXT NOT NULL,
          used_at    TEXT DEFAULT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        )
      `.execute(db);
      await sql`CREATE INDEX IF NOT EXISTS idx_transfer_tickets_code ON player_transfer_tickets(code)`.execute(
        db,
      );
      await sql`CREATE INDEX IF NOT EXISTS idx_transfer_tickets_expires ON player_transfer_tickets(expires_at)`.execute(
        db,
      );
    },
  },
  {
    version: '0006-add-player-puzzle-state-revealed',
    description: 'Add revealed flag to player_puzzle_states for monotonic answer-reveal sync',
    async up(db) {
      await ensureColumnAsync(db, 'player_puzzle_states', 'revealed', 'INTEGER NOT NULL DEFAULT 0');
    },
  },
  {
    version: '0007-cleanup-legacy-schema',
    description: 'Drop unused page_views table and normalize legacy config.rotation_epoch key',
    async up(db) {
      await sql`DROP TABLE IF EXISTS page_views`.execute(db);
      await sql`DROP TABLE IF EXISTS player_transfer_tokens`.execute(db);
      if (await hasTableAsync(db, 'config')) {
        await sql`
          INSERT OR IGNORE INTO config (key, value)
          SELECT 'epoch_date', value FROM config WHERE key = 'rotation_epoch'
        `.execute(db);
        await sql`DELETE FROM config WHERE key = 'rotation_epoch'`.execute(db);
      }
    },
  },
  {
    version: '0008-add-puzzle-computed-data',
    description: 'Add computed_data JSON column to puzzles for precomputed puzzle payloads',
    async up(db) {
      await ensureColumnAsync(db, 'puzzles', 'computed_data', 'TEXT DEFAULT NULL');
    },
  },
  {
    version: '0009-consolidate-player-stats-into-puzzle-states',
    description:
      'Consolidate player_stats metadata and frozen/orphan snapshots into player_puzzle_states and drop player_stats',
    async up(db) {
      await ensureColumnAsync(db, 'player_puzzle_states', 'date', 'TEXT DEFAULT NULL');
      await ensureColumnAsync(
        db,
        'player_puzzle_states',
        'max_score',
        'INTEGER NOT NULL DEFAULT 0',
      );
      await ensureColumnAsync(db, 'player_puzzle_states', 'is_daily', 'INTEGER NOT NULL DEFAULT 0');
      await ensureColumnAsync(db, 'player_puzzle_states', 'played_at_date', 'TEXT DEFAULT NULL');
      await ensureColumnAsync(
        db,
        'player_puzzle_states',
        'elapsed_ms',
        'INTEGER NOT NULL DEFAULT 0',
      );
      await ensureColumnAsync(db, 'player_puzzle_states', 'frozen_stats_json', 'TEXT DEFAULT NULL');
      await consolidateLegacyPlayerStatsAsync(db);
    },
  },
  {
    version: '0010-puzzle-metadata-columns-and-indexes',
    description:
      'Add puzzles.word_count and pangram_count scalar columns, backfill from computed_data, create covering/analytics indexes, and backfill active NULL puzzles lock-free',
    async up(db) {
      await ensureColumnAsync(db, 'puzzles', 'word_count', 'INTEGER DEFAULT NULL');
      await ensureColumnAsync(db, 'puzzles', 'pangram_count', 'INTEGER DEFAULT NULL');

      if (await hasTableAsync(db, 'puzzles')) {
        await sql`
          UPDATE puzzles
          SET word_count = json_extract(computed_data, '$.hint_data.word_count'),
              pangram_count = json_extract(computed_data, '$.hint_data.pangram_count')
          WHERE computed_data IS NOT NULL
            AND (word_count IS NULL OR pangram_count IS NULL)
            AND json_valid(computed_data)
            AND json_type(computed_data, '$.hint_data.word_count') = 'integer'
            AND json_type(computed_data, '$.hint_data.pangram_count') = 'integer'
        `.execute(db);

        await sql`
          CREATE INDEX IF NOT EXISTS idx_puzzles_active_meta
            ON puzzles(is_active, slot, letters, center, max_score, word_count, pangram_count)
        `.execute(db);
      }

      if (await hasTableAsync(db, 'achievements')) {
        await sql`
          CREATE INDEX IF NOT EXISTS idx_achievements_achieved_at
            ON achievements(achieved_at)
        `.execute(db);
      }
    },
    async postUp(db) {
      await backfillMissingActivePuzzlesAsync(db);
    },
  },
  {
    version: '0011-turso-hygiene-and-data-repair',
    description:
      'Drop legacy litestream tables and dead config key, prune expired sessions/tickets and empty orphan players, sync combinations.in_rotation, and repair is_daily via Helsinki started_at',
    async up(db) {
      await sql`DROP TABLE IF EXISTS _litestream_lock`.execute(db);
      await sql`DROP TABLE IF EXISTS _litestream_seq`.execute(db);
      if (await hasTableAsync(db, 'config')) {
        await sql`DELETE FROM config WHERE key = 'puzzle_cache_generation'`.execute(db);
      }

      const nowIso = new Date().toISOString();
      if (await hasTableAsync(db, 'player_sessions')) {
        await sql`
          DELETE FROM player_sessions
          WHERE julianday(expires_at) <= julianday(${nowIso})
        `.execute(db);
      }
      if (await hasTableAsync(db, 'player_transfer_tickets')) {
        await sql`
          DELETE FROM player_transfer_tickets
          WHERE expires_at <= ${nowIso}
        `.execute(db);
      }
      if (
        (await hasTableAsync(db, 'players')) &&
        (await hasTableAsync(db, 'player_puzzle_states')) &&
        (await hasTableAsync(db, 'player_sessions'))
      ) {
        await sql`
          DELETE FROM players
          WHERE preferences IS NULL
            AND NOT EXISTS (
              SELECT 1 FROM player_puzzle_states s WHERE s.player_id = players.id
            )
            AND NOT EXISTS (
              SELECT 1 FROM player_sessions ps WHERE ps.player_id = players.id
            )
        `.execute(db);
      }
    },
    async postUp(db) {
      await syncCombinationsInRotationAsync(db);
      await repairIsDailyFromStartedAtAsync(db);
    },
  },
  {
    version: '0012-curated-unfindable-words-and-recompute',
    description:
      'Seed empirically unfindable Kotus edge-case words and mulkku into blocked_words, then recompute affected active puzzles lock-free',
    async up(db) {
      await seedCuratedBlockedWordsAsync(db, ['mulkku', ...EMPIRICAL_UNFINDABLE_BLOCKED_WORDS]);
    },
    async postUp(db) {
      await recomputeActivePuzzlesAffectedByWordsAsync(
        db,
        ['mulkku', ...EMPIRICAL_UNFINDABLE_BLOCKED_WORDS],
        { skipFrozen: false },
      );
    },
  },
  {
    version: '0013-add-word-decisions-table',
    description:
      'Create word_decisions table for admin-reviewed custom accepted and rejected words',
    async up(db) {
      await sql`
        CREATE TABLE IF NOT EXISTS word_decisions (
          word       TEXT PRIMARY KEY,
          decision   TEXT NOT NULL CHECK (decision IN ('accepted', 'rejected')),
          decided_at TEXT NOT NULL DEFAULT (datetime('now'))
        )
      `.execute(db);
      await sql`
        CREATE INDEX IF NOT EXISTS idx_word_decisions_decision
          ON word_decisions(decision)
      `.execute(db);
    },
  },
  {
    version: '0014-freeze-scheduled-puzzles',
    description:
      'Add puzzles.frozen_at, stamp scheduled/past puzzles, and retroactively strip post-freeze accepted custom words lock-free',
    async up(db) {
      await ensureColumnAsync(db, 'puzzles', 'frozen_at', 'TEXT DEFAULT NULL');
    },
    async postUp(db) {
      await freezeReachedPuzzlesAndRollbackPostFreezeCustomWordsAsync(db);
    },
  },
];

/**
 * Apply baseline DDL and pending migrations asynchronously over Kysely.
 * Executes a single `schema_migrations` read fast-path on already-migrated databases.
 */
export async function runMigrationsAsync(db: Kysely<Database>): Promise<boolean> {
  const expectedVersions = ASYNC_MIGRATIONS.map((migration) => migration.version);

  try {
    const existing = await db.selectFrom('schema_migrations').select('version').execute();
    const appliedSet = new Set(existing.map((row) => row.version));
    if (expectedVersions.every((version) => appliedSet.has(version))) {
      return false;
    }
  } catch {
    // Fresh database without schema_migrations table yet
  }

  for (const statement of BASELINE_STATEMENTS) {
    await sql.raw(statement).execute(db);
  }

  await sql`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version     TEXT PRIMARY KEY,
      applied_at  TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `.execute(db);

  const appliedRows = await db.selectFrom('schema_migrations').select('version').execute();
  const applied = new Set(appliedRows.map((row) => row.version));

  let appliedAny = false;
  for (const migration of ASYNC_MIGRATIONS) {
    if (applied.has(migration.version)) continue;

    const didApply = await runImmediateTransactionWithRetry(db, async (trx) => {
      const check = await trx
        .selectFrom('schema_migrations')
        .select('version')
        .where('version', '=', migration.version)
        .executeTakeFirst();
      if (check) return false;

      await migration.up(trx);
      await trx.insertInto('schema_migrations').values({ version: migration.version }).execute();
      return true;
    });

    if (didApply) {
      if (migration.postUp) {
        await migration.postUp(db);
      }
      appliedAny = true;
    }
  }

  return appliedAny;
}
