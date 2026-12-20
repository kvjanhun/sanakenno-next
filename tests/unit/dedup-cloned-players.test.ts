import { afterEach, describe, expect, it } from 'vitest';
import { createDb } from '../../packages/server/src/db/connection.js';
import { findClonedPlayerClusters, runDeduplication } from '../../scripts/dedup-cloned-players.js';

describe('scripts/dedup-cloned-players', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  it('clusters player IDs strictly by exact 13-digit ms (puzzle_number, started_at) matches', () => {
    const clusters = findClonedPlayerClusters([
      { player_id: 1, puzzle_number: 10, started_at: 1775941265001 },
      { player_id: 2, puzzle_number: 10, started_at: 1775941265001 },
      { player_id: 2, puzzle_number: 11, started_at: 1776027665123 },
      { player_id: 3, puzzle_number: 11, started_at: 1776027665123 },
      // Different ms on same puzzle -> distinct human
      { player_id: 4, puzzle_number: 10, started_at: 1775941265002 },
      // started_at === 0 -> never triggers merge
      { player_id: 5, puzzle_number: 10, started_at: 0 },
      { player_id: 6, puzzle_number: 10, started_at: 0 },
    ]);

    expect(clusters).toEqual([[1, 2, 3]]);
  });

  it('supports dry-run reporting and idempotent --apply merging in SQLite', async () => {
    const db = await createDb(':memory:');
    cleanups.push(() => db.destroy());

    const p1 = await db
      .insertInto('players')
      .values({ player_key_hash: 'hash-old' })
      .returning('id')
      .executeTakeFirstOrThrow();
    const p2 = await db
      .insertInto('players')
      .values({ player_key_hash: 'hash-new' })
      .returning('id')
      .executeTakeFirstOrThrow();
    const pOther = await db
      .insertInto('players')
      .values({ player_key_hash: 'hash-other' })
      .returning('id')
      .executeTakeFirstOrThrow();

    const sharedStart = 1796083200123;
    const earlierExpiry = new Date(Date.now() + 60 * 86_400_000).toISOString();
    const laterExpiry = new Date(Date.now() + 80 * 86_400_000).toISOString();

    await db
      .insertInto('player_sessions')
      .values([
        { id: 'sess-old', player_id: p1.id, expires_at: earlierExpiry },
        { id: 'sess-new', player_id: p2.id, expires_at: laterExpiry },
      ])
      .execute();

    await db
      .insertInto('player_puzzle_states')
      .values([
        {
          player_id: p1.id,
          puzzle_number: 5,
          found_words: '["kana"]',
          score: 1,
          hints_unlocked: '[]',
          started_at: sharedStart,
          date: '2026-12-01',
          max_score: 100,
          is_daily: 0,
        },
        {
          player_id: p2.id,
          puzzle_number: 5,
          found_words: '["kana","kala"]',
          score: 2,
          hints_unlocked: '["pairs"]',
          started_at: sharedStart,
          score_before_hints: 1,
          date: '2026-12-01',
          max_score: 100,
          is_daily: 1,
        },
        {
          player_id: p1.id,
          puzzle_number: 4,
          found_words: '["sana"]',
          score: 1,
          hints_unlocked: '[]',
          started_at: 1795996800456,
          date: '2026-11-30',
          max_score: 80,
          is_daily: 1,
        },
        {
          player_id: pOther.id,
          puzzle_number: 5,
          found_words: '["kana","kala"]',
          score: 2,
          hints_unlocked: '[]',
          started_at: sharedStart + 5000,
          date: '2026-12-01',
          max_score: 100,
          is_daily: 1,
        },
      ])
      .execute();

    const dryReport = await runDeduplication(db, { apply: false });
    expect(dryReport.applied).toBe(false);
    expect(dryReport.clusters).toHaveLength(1);
    expect(dryReport.clusters[0]?.canonicalPlayerId).toBe(p2.id);
    expect(dryReport.duplicatePlayersRemoved).toBe(1);
    expect(dryReport.duplicateStatesMerged).toBe(1);
    expect(dryReport.sessionsRepointed).toBe(1);

    // Dry-run must not mutate DB
    expect(await db.selectFrom('players').select('id').execute()).toHaveLength(3);

    const applied = await runDeduplication(db, { apply: true });
    expect(applied.applied).toBe(true);
    expect(applied.duplicatePlayersRemoved).toBe(1);
    expect(applied.sessionsRepointed).toBe(1);

    const repointedSession = await db
      .selectFrom('player_sessions')
      .select('player_id')
      .where('id', '=', 'sess-old')
      .executeTakeFirstOrThrow();
    expect(Number(repointedSession.player_id)).toBe(p2.id);

    const remainingPlayers = await db.selectFrom('players').select('id').execute();
    expect(remainingPlayers.map((r) => r.id).sort((a, b) => a - b)).toEqual(
      [p2.id, pOther.id].sort((a, b) => a - b),
    );

    const canonicalStates = await db
      .selectFrom('player_puzzle_states')
      .selectAll()
      .where('player_id', '=', p2.id)
      .orderBy('puzzle_number', 'asc')
      .execute();
    expect(canonicalStates).toHaveLength(2);
    expect(canonicalStates[0]?.puzzle_number).toBe(4);
    expect(canonicalStates[1]?.score).toBe(2);
    expect(canonicalStates[1]?.is_daily).toBe(1);
  });

  it('never promotes 0-word hint-only rows to is_daily=1 and ranks mixed legacy/ISO session expiries chronologically', async () => {
    const db = await createDb(':memory:');
    cleanups.push(() => db.destroy());

    const pLegacySpace = await db
      .insertInto('players')
      .values({ player_key_hash: 'hash-space-later' })
      .returning('id')
      .executeTakeFirstOrThrow();
    const pIsoEarlier = await db
      .insertInto('players')
      .values({ player_key_hash: 'hash-iso-earlier' })
      .returning('id')
      .executeTakeFirstOrThrow();

    // Same date: space-formatted 23:59:59 is chronologically LATER than ISO 00:00:00Z
    await db
      .insertInto('player_sessions')
      .values([
        { id: 'sess-space', player_id: pLegacySpace.id, expires_at: '2099-07-01 23:59:59' },
        { id: 'sess-iso', player_id: pIsoEarlier.id, expires_at: '2099-07-01T00:00:00.000Z' },
      ])
      .execute();

    const hintOnlyStart = Date.parse('2026-12-01T10:00:00Z');
    await db
      .insertInto('player_puzzle_states')
      .values([
        {
          player_id: pLegacySpace.id,
          puzzle_number: 9,
          found_words: '[]',
          score: 0,
          hints_unlocked: '["tier1"]',
          started_at: hintOnlyStart,
          date: '2026-12-01',
          max_score: 100,
          is_daily: 0,
        },
        {
          player_id: pIsoEarlier.id,
          puzzle_number: 9,
          found_words: '[]',
          score: 0,
          hints_unlocked: '["tier1"]',
          started_at: hintOnlyStart,
          date: '2026-12-01',
          max_score: 100,
          is_daily: 0,
        },
      ])
      .execute();

    const report = await runDeduplication(db, { apply: true });
    expect(report.clusters[0]?.canonicalPlayerId).toBe(pLegacySpace.id);

    const merged = await db
      .selectFrom('player_puzzle_states')
      .select(['is_daily', 'found_words'])
      .where('player_id', '=', pLegacySpace.id)
      .where('puzzle_number', '=', 9)
      .executeTakeFirstOrThrow();
    expect(merged.found_words).toBe('[]');
    expect(merged.is_daily).toBe(0);
  });
});
