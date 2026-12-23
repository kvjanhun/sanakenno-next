import {
  postPlayerAuthInit,
  postPlayerTransferUse,
  postSyncPreferences,
} from '../../api/client.js';
import { loadStoredToken, removeFromStorage, saveToStorage } from '../gameplay/storage.js';
import {
  AUTH_TOKEN_STORAGE_KEY,
  buildLocalPreferences,
  hasPendingLocalPreferences,
  LINKED_STATE_STORAGE_KEY,
  PLAYER_KEY_STORAGE_KEY,
  gatherLocalData,
  pullAndMergeData,
} from './sync-reconcile.js';

export interface PlayerSessionIdentity {
  token: string;
  playerId: number;
  playerKey: string | null;
  sessionCount: number;
  isLinked: boolean;
}

export function persistLinkedFlag(sessionCount: number): boolean {
  const isLinked = sessionCount > 1;
  if (isLinked) {
    saveToStorage(LINKED_STATE_STORAGE_KEY, 'true');
  } else {
    removeFromStorage(LINKED_STATE_STORAGE_KEY);
  }
  return isLinked;
}

export function hasLocalProgress(): boolean {
  const local = gatherLocalData();
  return local.stats.records.length > 0 || local.puzzle_states.length > 0;
}

export function clearStoredAuthCredentials(): void {
  removeFromStorage(AUTH_TOKEN_STORAGE_KEY);
  removeFromStorage(PLAYER_KEY_STORAGE_KEY);
  removeFromStorage(LINKED_STATE_STORAGE_KEY);
}

export type PlayerKeyRecoveryResult =
  | { status: 'recovered'; identity: PlayerSessionIdentity; changed: boolean }
  | { status: 'rejected' }
  | { status: 'transient_error' };

/**
 * Attempt to recover an existing player identity after session expiration or missing token
 * by redeeming `storedPlayerKey` against `POST /api/player/auth/transfer/use`.
 * Returns `'rejected'` only on explicit HTTP 400 (or malformed key); transient errors keep the key.
 */
export async function recoverSessionWithPlayerKey(
  storedPlayerKey: string,
  onPushPreferences: () => void,
): Promise<PlayerKeyRecoveryResult> {
  if (!/^[0-9a-f]{64}$/i.test(storedPlayerKey)) return { status: 'rejected' };
  try {
    const local = gatherLocalData();
    const res = await postPlayerTransferUse(
      {
        token: storedPlayerKey,
        stats: local.stats,
        puzzle_states: local.puzzle_states,
      },
      null,
    );
    saveToStorage(AUTH_TOKEN_STORAGE_KEY, res.token);
    saveToStorage(PLAYER_KEY_STORAGE_KEY, storedPlayerKey);
    const sessionCount = res.session_count ?? 1;
    const isLinked = persistLinkedFlag(sessionCount);
    const changed = pullAndMergeData(res, onPushPreferences);
    return {
      status: 'recovered',
      identity: {
        token: res.token,
        playerId: res.player_id,
        playerKey: storedPlayerKey,
        sessionCount,
        isLinked,
      },
      changed,
    };
  } catch (err: unknown) {
    const status =
      typeof err === 'object' && err !== null && 'status' in err
        ? (err as { status?: unknown }).status
        : undefined;
    if (status === 400) {
      return { status: 'rejected' };
    }
    return { status: 'transient_error' };
  }
}

let inFlightInitPromise: Promise<PlayerSessionIdentity | null> | null = null;

export function hasInFlightPlayerInit(): boolean {
  return inFlightInitPromise !== null;
}

export function resetInFlightPlayerInit(): void {
  inFlightInitPromise = null;
}

export interface CreatePlayerIdentityOptions {
  pushPendingPreferences?: boolean;
  /** Slots already queued for an immediate `POST /api/player/sync/progress` push right after init. */
  pendingSlots?: ReadonlySet<number>;
}

/**
 * Lazily establish a player identity on the server, deduplicated across concurrent callers.
 * Recovers via `storedPlayerKey` before minting a new player so transient offline/5xx failures
 * never clone an existing player, and persists the final token only after any initial bulk sync.
 */
export async function createOrGetPlayerIdentity(
  onRecovered: (identity: PlayerSessionIdentity, changed?: boolean) => void,
  onPushPreferences: () => void = () => undefined,
  options: CreatePlayerIdentityOptions = {},
): Promise<PlayerSessionIdentity | null> {
  if (inFlightInitPromise) {
    return inFlightInitPromise;
  }

  const existingToken = loadStoredToken(AUTH_TOKEN_STORAGE_KEY);
  if (existingToken) {
    return null;
  }

  const shouldPushPreferences = options.pushPendingPreferences !== false;
  const pendingSlots = options.pendingSlots;

  inFlightInitPromise = (async () => {
    const storedPlayerKey = loadStoredToken(PLAYER_KEY_STORAGE_KEY);
    if (storedPlayerKey) {
      const recovery = await recoverSessionWithPlayerKey(
        storedPlayerKey,
        shouldPushPreferences ? onPushPreferences : () => undefined,
      );
      if (recovery.status === 'recovered') {
        onRecovered(recovery.identity, recovery.changed);
        return recovery.identity;
      }
      if (recovery.status === 'transient_error') {
        return null;
      }
      clearStoredAuthCredentials();
    }

    const { player_key, token, player_id } = await postPlayerAuthInit();

    let activeToken = token;
    const local = gatherLocalData();
    const hasUncoveredLocalProgress =
      local.stats.records.some((r) => !pendingSlots?.has(r.puzzle_number)) ||
      local.puzzle_states.some((s) => !pendingSlots?.has(s.puzzle_number));
    if (hasUncoveredLocalProgress) {
      const res = await postPlayerTransferUse(
        {
          token: player_key,
          stats: local.stats,
          puzzle_states: local.puzzle_states,
        },
        token,
      ).catch(() => undefined);
      if (res?.token) {
        activeToken = res.token;
      }
    }

    saveToStorage(AUTH_TOKEN_STORAGE_KEY, activeToken);
    saveToStorage(PLAYER_KEY_STORAGE_KEY, player_key);

    const identity: PlayerSessionIdentity = {
      token: activeToken,
      playerId: player_id,
      playerKey: player_key,
      sessionCount: 1,
      isLinked: false,
    };
    onRecovered(identity, false);
    if (shouldPushPreferences && hasPendingLocalPreferences()) {
      await postSyncPreferences(activeToken, buildLocalPreferences()).catch(() => undefined);
    }
    return identity;
  })().finally(() => {
    inFlightInitPromise = null;
  });

  return inFlightInitPromise;
}
