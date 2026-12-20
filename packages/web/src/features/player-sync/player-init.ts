import { postPlayerAuthInit, postPlayerTransferUse } from '../../api/client.js';
import { loadStoredToken, removeFromStorage, saveToStorage } from '../gameplay/storage.js';
import {
  AUTH_TOKEN_STORAGE_KEY,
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

export function resetInFlightPlayerInit(): void {
  inFlightInitPromise = null;
}

/**
 * Lazily mint a new player identity on the server, deduplicated across concurrent callers.
 * Reuses an already-stored valid token without creating another `players` row.
 */
export async function createOrGetPlayerIdentity(
  onRecovered: (identity: PlayerSessionIdentity) => void,
): Promise<PlayerSessionIdentity | null> {
  const existingToken = loadStoredToken(AUTH_TOKEN_STORAGE_KEY);
  if (existingToken) {
    return null;
  }

  if (inFlightInitPromise) {
    return inFlightInitPromise;
  }

  inFlightInitPromise = (async () => {
    const { player_key, token, player_id } = await postPlayerAuthInit();
    saveToStorage(AUTH_TOKEN_STORAGE_KEY, token);
    saveToStorage(PLAYER_KEY_STORAGE_KEY, player_key);

    let activeToken = token;
    const local = gatherLocalData();
    if (local.stats.records.length > 0 || local.puzzle_states.length > 0) {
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
        saveToStorage(AUTH_TOKEN_STORAGE_KEY, res.token);
      }
    }

    const identity: PlayerSessionIdentity = {
      token: activeToken,
      playerId: player_id,
      playerKey: player_key,
      sessionCount: 1,
      isLinked: false,
    };
    onRecovered(identity);
    return identity;
  })().finally(() => {
    inFlightInitPromise = null;
  });

  return inFlightInitPromise;
}
