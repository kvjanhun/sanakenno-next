import { pathToFileURL } from 'node:url';
import { getHelsinkiDateString, mergeIsDaily, type StatsRecord } from '@sanakenno/shared';
import type { Kysely } from 'kysely';
import {
  checkpointAndDestroyDb,
  initDb,
  runImmediateTransactionWithRetry,
} from '../packages/server/src/db/connection.js';
import type { Database } from '../packages/server/src/db/schema.js';

export interface PuzzleStartFingerprint {
  player_id: number;
  puzzle_number: number;
  started_at: number;
}

export interface ClonedClusterPlan {
  canonicalPlayerId: number;
  duplicatePlayerIds: number[];
  memberPlayerIds: number[];
  matchedEdges: number;
}

function parseJsonArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

function parseFrozenStats(raw: string | null | undefined): StatsRecord | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StatsRecord;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Group player IDs strictly by exact 13-digit millisecond `(puzzle_number, started_at)` matches.
 * Zero word-set heuristics are used to avoid merging distinct players who solved the same board.
 */
export function findClonedPlayerClusters(rows: readonly PuzzleStartFingerprint[]): number[][] {
  const parent = new Map<number, number>();
  const find = (id: number): number => {
    let cur = id;
    while (parent.get(cur) !== cur) {
      const next = parent.get(cur)!;
      parent.set(cur, parent.get(next)!);
      cur = next;
    }
    return cur;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return;
    if (ra < rb) parent.set(rb, ra);
    else parent.set(ra, rb);
  };

  const byStart = new Map<string, Set<number>>();
  for (const row of rows) {
    if (!parent.has(row.player_id)) parent.set(row.player_id, row.player_id);
    if (!Number.isFinite(row.started_at) || row.started_at < 1_000_000_000_000) continue;
    const key = `${row.puzzle_number}:${row.started_at}`;
    let set = byStart.get(key);
    if (!set) {
      set = new Set();
      byStart.set(key, set);
    }
    set.add(row.player_id);
  }

  for (const ids of byStart.values()) {
    if (ids.size < 2) continue;
    const sorted = [...ids].sort((a, b) => a - b);
    for (let i = 1; i < sorted.length; i++) {
      union(sorted[0]!, sorted[i]!);
    }
  }

  const groups = new Map<number, number[]>();
  for (const id of parent.keys()) {
    const root = find(id);
    let group = groups.get(root);
    if (!group) {
      group = [];
      groups.set(root, group);
    }
    group.push(id);
  }

  return [...groups.values()]
    .filter((group) => group.length > 1)
    .map((group) => group.sort((a, b) => a - b))
    .sort((a, b) => a[0]! - b[0]!);
}

interface StateRowData {
  player_id: number;
  puzzle_number: number;
  found_words: string;
  score: number;
  hints_unlocked: string;
  started_at: number;
  total_paused_ms: number;
  score_before_hints: number | null;
  revealed: number;
  date: string | null;
  max_score: number;
  is_daily: number;
  played_at_date: string | null;
  elapsed_ms: number;
  frozen_stats_json: string | null;
  updated_at: string;
}

function mergeTwoStates(base: StateRowData, incoming: StateRowData): StateRowData {
  const words = new Set([
    ...parseJsonArray(base.found_words),
    ...parseJsonArray(incoming.found_words),
  ]);
  const hints = new Set([
    ...parseJsonArray(base.hints_unlocked),
    ...parseJsonArray(incoming.hints_unlocked),
  ]);
  const startedAt =
    base.started_at > 0 && incoming.started_at > 0
      ? Math.min(base.started_at, incoming.started_at)
      : Math.max(base.started_at, incoming.started_at);
  const date = base.date ?? incoming.date;
  const maxScore = Math.max(base.max_score, incoming.max_score);
  const score = Math.max(base.score, incoming.score);
  const hintsArr = [...hints].sort();
  const scoreBeforeHints =
    hintsArr.length === 0
      ? null
      : base.score_before_hints !== null && incoming.score_before_hints !== null
        ? Math.max(base.score_before_hints, incoming.score_before_hints)
        : (base.score_before_hints ?? incoming.score_before_hints);
  const startedSameDay =
    words.size > 0 &&
    startedAt > 0 &&
    date !== null &&
    getHelsinkiDateString(new Date(startedAt)) === date;
  const isDaily =
    words.size > 0 &&
    (startedSameDay ||
      mergeIsDaily(
        {
          puzzle_number: base.puzzle_number,
          date: base.date ?? '',
          best_rank: '',
          best_score: base.score,
          max_score: base.max_score,
          words_found: parseJsonArray(base.found_words).length,
          hints_used: parseJsonArray(base.hints_unlocked).length,
          elapsed_ms: base.elapsed_ms,
          is_daily: Boolean(base.is_daily),
          played_at_date: base.played_at_date ?? undefined,
        },
        {
          puzzle_number: incoming.puzzle_number,
          date: incoming.date ?? '',
          best_rank: '',
          best_score: incoming.score,
          max_score: incoming.max_score,
          words_found: parseJsonArray(incoming.found_words).length,
          hints_used: parseJsonArray(incoming.hints_unlocked).length,
          elapsed_ms: incoming.elapsed_ms,
          is_daily: Boolean(incoming.is_daily),
          played_at_date: incoming.played_at_date ?? undefined,
        },
      ));

  const baseFrozen = parseFrozenStats(base.frozen_stats_json);
  const incFrozen = parseFrozenStats(incoming.frozen_stats_json);
  const frozen = baseFrozen ?? incFrozen;
  const updatedAt = base.updated_at >= incoming.updated_at ? base.updated_at : incoming.updated_at;

  return {
    player_id: base.player_id,
    puzzle_number: base.puzzle_number,
    found_words: JSON.stringify([...words].sort()),
    score,
    hints_unlocked: JSON.stringify(hintsArr),
    started_at: startedAt,
    total_paused_ms: Math.max(base.total_paused_ms, incoming.total_paused_ms),
    score_before_hints: scoreBeforeHints,
    revealed: base.revealed || incoming.revealed ? 1 : 0,
    date,
    max_score: maxScore,
    is_daily: isDaily ? 1 : 0,
    played_at_date:
      base.played_at_date && incoming.played_at_date
        ? base.played_at_date <= incoming.played_at_date
          ? base.played_at_date
          : incoming.played_at_date
        : (base.played_at_date ?? incoming.played_at_date),
    elapsed_ms: Math.max(base.elapsed_ms, incoming.elapsed_ms),
    frozen_stats_json: frozen ? JSON.stringify(frozen) : null,
    updated_at: updatedAt,
  };
}

export interface DedupReport {
  clusters: ClonedClusterPlan[];
  duplicatePlayersRemoved: number;
  duplicateStatesMerged: number;
  sessionsRepointed: number;
  applied: boolean;
}

export async function runDeduplication(
  db: Kysely<Database>,
  options: { apply?: boolean } = {},
): Promise<DedupReport> {
  const apply = Boolean(options.apply);
  const [stateRows, sessionRows] = await Promise.all([
    db.selectFrom('player_puzzle_states').selectAll().execute(),
    db.selectFrom('player_sessions').select(['id', 'player_id', 'expires_at']).execute(),
  ]);

  const rawFingerprints: PuzzleStartFingerprint[] = stateRows.map((r) => ({
    player_id: Number(r.player_id),
    puzzle_number: Number(r.puzzle_number),
    started_at: Number(r.started_at),
  }));

  const rawClusters = findClonedPlayerClusters(rawFingerprints);
  const activeSessionCountByPid = new Map<number, number>();
  const latestExpiryMsByPid = new Map<number, number>();
  const nowMs = Date.now();

  for (const s of sessionRows) {
    const pid = Number(s.player_id);
    const iso = s.expires_at.includes('T') ? s.expires_at : `${s.expires_at.replace(' ', 'T')}Z`;
    const expiresMs = Date.parse(iso);
    if (Number.isFinite(expiresMs) && expiresMs > nowMs) {
      activeSessionCountByPid.set(pid, (activeSessionCountByPid.get(pid) ?? 0) + 1);
      const prev = latestExpiryMsByPid.get(pid) ?? 0;
      if (expiresMs > prev) latestExpiryMsByPid.set(pid, expiresMs);
    }
  }

  const statesByPid = new Map<number, StateRowData[]>();
  for (const r of stateRows) {
    const pid = Number(r.player_id);
    let list = statesByPid.get(pid);
    if (!list) {
      list = [];
      statesByPid.set(pid, list);
    }
    list.push({
      player_id: pid,
      puzzle_number: Number(r.puzzle_number),
      found_words: r.found_words,
      score: Number(r.score),
      hints_unlocked: r.hints_unlocked,
      started_at: Number(r.started_at),
      total_paused_ms: Number(r.total_paused_ms),
      score_before_hints: r.score_before_hints !== null ? Number(r.score_before_hints) : null,
      revealed: Number(r.revealed),
      date: r.date,
      max_score: Number(r.max_score),
      is_daily: Number(r.is_daily),
      played_at_date: r.played_at_date,
      elapsed_ms: Number(r.elapsed_ms),
      frozen_stats_json: r.frozen_stats_json,
      updated_at: r.updated_at,
    });
  }

  const plans: ClonedClusterPlan[] = [];
  let duplicatePlayersRemoved = 0;
  let duplicateStatesMerged = 0;
  let sessionsRepointed = 0;

  for (const memberIds of rawClusters) {
    const ranked = [...memberIds].sort((a, b) => {
      const sessDiff =
        (activeSessionCountByPid.get(b) ?? 0) - (activeSessionCountByPid.get(a) ?? 0);
      if (sessDiff !== 0) return sessDiff;
      const expDiff = (latestExpiryMsByPid.get(b) ?? 0) - (latestExpiryMsByPid.get(a) ?? 0);
      if (expDiff !== 0) return expDiff;
      const countDiff = (statesByPid.get(b)?.length ?? 0) - (statesByPid.get(a)?.length ?? 0);
      if (countDiff !== 0) return countDiff;
      return b - a;
    });

    const canonicalPlayerId = ranked[0]!;
    const duplicatePlayerIds = ranked.slice(1);
    const mergedBySlot = new Map<number, StateRowData>();
    let totalRows = 0;

    for (const pid of memberIds) {
      for (const row of statesByPid.get(pid) ?? []) {
        totalRows += 1;
        const existing = mergedBySlot.get(row.puzzle_number);
        if (!existing) {
          mergedBySlot.set(row.puzzle_number, { ...row, player_id: canonicalPlayerId });
        } else {
          mergedBySlot.set(
            row.puzzle_number,
            mergeTwoStates({ ...existing, player_id: canonicalPlayerId } as StateRowData, row),
          );
        }
      }
    }

    duplicatePlayersRemoved += duplicatePlayerIds.length;
    duplicateStatesMerged += totalRows - mergedBySlot.size;
    const repointCount = duplicatePlayerIds.reduce(
      (sum, pid) => sum + (activeSessionCountByPid.get(pid) ?? 0),
      0,
    );
    sessionsRepointed += repointCount;

    plans.push({
      canonicalPlayerId,
      duplicatePlayerIds,
      memberPlayerIds: memberIds,
      matchedEdges: totalRows - mergedBySlot.size,
    });

    if (apply) {
      await runImmediateTransactionWithRetry(db, async (trx) => {
        for (const merged of mergedBySlot.values()) {
          await trx
            .insertInto('player_puzzle_states')
            .values(merged)
            .onConflict((oc) =>
              oc.columns(['player_id', 'puzzle_number']).doUpdateSet({
                found_words: merged.found_words,
                score: merged.score,
                hints_unlocked: merged.hints_unlocked,
                started_at: merged.started_at,
                total_paused_ms: merged.total_paused_ms,
                score_before_hints: merged.score_before_hints,
                revealed: merged.revealed,
                date: merged.date,
                max_score: merged.max_score,
                is_daily: merged.is_daily,
                played_at_date: merged.played_at_date,
                elapsed_ms: merged.elapsed_ms,
                frozen_stats_json: merged.frozen_stats_json,
                updated_at: merged.updated_at,
              }),
            )
            .execute();
        }

        await trx
          .updateTable('player_sessions')
          .set({ player_id: canonicalPlayerId })
          .where('player_id', 'in', duplicatePlayerIds)
          .execute();

        await trx
          .updateTable('player_transfer_tickets')
          .set({ player_id: canonicalPlayerId })
          .where('player_id', 'in', duplicatePlayerIds)
          .execute();

        await trx
          .deleteFrom('player_puzzle_states')
          .where('player_id', 'in', duplicatePlayerIds)
          .execute();

        await trx.deleteFrom('players').where('id', 'in', duplicatePlayerIds).execute();
      });
    }
  }

  return {
    clusters: plans,
    duplicatePlayersRemoved,
    duplicateStatesMerged,
    sessionsRepointed,
    applied: apply,
  };
}

async function main() {
  const apply = process.argv.includes('--apply');
  const env = process.env.DB_PATH
    ? process.env
    : process.env.SQLITE_DB_PATH
      ? { ...process.env, DB_PATH: process.env.SQLITE_DB_PATH }
      : process.env;
  const { db, engine } = await initDb(env);
  try {
    const report = await runDeduplication(db, { apply });
    console.log(
      JSON.stringify(
        {
          mode: report.applied ? 'APPLY' : 'DRY_RUN',
          engine,
          clusters_found: report.clusters.length,
          duplicate_players_removed: report.duplicatePlayersRemoved,
          duplicate_states_merged: report.duplicateStatesMerged,
          sessions_repointed: report.sessionsRepointed,
          clusters: report.clusters,
        },
        null,
        2,
      ),
    );
  } finally {
    await checkpointAndDestroyDb(db, engine);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main();
}
