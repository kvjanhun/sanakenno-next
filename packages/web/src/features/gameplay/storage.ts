import {
  emptyStats,
  getHelsinkiDateString,
  isPangram,
  STATS_STORAGE_KEY,
  updateStatsRecord,
  type PlayerStats,
  type PuzzleResponse,
} from '@sanakenno/shared';

export { STATS_STORAGE_KEY };

/** Bounded localStorage key storing recently fetched PuzzleResponse payloads for offline reopen. */
export const PUZZLE_CACHE_STORAGE_KEY = 'sanakenno_puzzle_cache_v1';
const MAX_CACHED_PUZZLES = 7;

/** Anonymous 32-hex browser telemetry session ID (kept strictly separate from auth credentials). */
export const TELEMETRY_SESSION_ID_KEY = 'sanakenno_telemetry_session_id';

/** Persisted player preference: permanently suppress the 3-fail hint discovery nudge. */
export const HINT_NUDGE_DISMISSED_KEY = 'sanakenno_hint_nudge_dismissed';

/** Local Europe/Helsinki YYYY-MM-DD date when the hint discovery nudge was last shown. */
export const HINT_NUDGE_LAST_SHOWN_DATE_KEY = 'sanakenno_hint_nudge_last_shown_date';

interface CachedPuzzleEntry {
  puzzle: PuzzleResponse;
  cachedAt: number;
}

/** Persisted puzzle progress shape stored under `sanakenno_state_<slot>`. */
export interface PersistedPuzzleState {
  foundWords: string[];
  score: number;
  hintsUnlocked: string[];
  /** Monotonic active visible/focused play time in milliseconds. */
  elapsedMs?: number;
  /** Score at the moment the first hint was unlocked; null if no hints used. */
  scoreBeforeHints: number | null;
  /** Legacy fields retained solely as optional migration inputs for older localStorage entries. */
  startedAt?: number;
  totalPausedMs?: number;
  lastActiveAt?: number;
}

/**
 * Resolve monotonic active elapsedMs from a persisted puzzle state.
 * Migrates legacy `startedAt`/`totalPausedMs`/`lastActiveAt` entries safely without
 * ever inflating from raw `Date.now() - startedAt`.
 */
export function resolvePersistedElapsedMs(
  saved: PersistedPuzzleState,
  existingStatsElapsedMs = 0,
): number {
  const safeStatsElapsed =
    Number.isFinite(existingStatsElapsedMs) && existingStatsElapsedMs > 0
      ? Math.floor(existingStatsElapsedMs)
      : 0;
  if (
    typeof saved.elapsedMs === 'number' &&
    Number.isFinite(saved.elapsedMs) &&
    saved.elapsedMs >= 0
  ) {
    return Math.max(Math.floor(saved.elapsedMs), safeStatsElapsed);
  }
  const startedAt =
    typeof saved.startedAt === 'number' && Number.isFinite(saved.startedAt) && saved.startedAt > 0
      ? saved.startedAt
      : 0;
  const totalPausedMs =
    typeof saved.totalPausedMs === 'number' &&
    Number.isFinite(saved.totalPausedMs) &&
    saved.totalPausedMs >= 0
      ? saved.totalPausedMs
      : 0;
  const legacyElapsed =
    typeof saved.lastActiveAt === 'number' &&
    Number.isFinite(saved.lastActiveAt) &&
    saved.lastActiveAt > 0 &&
    startedAt > 0
      ? Math.max(0, Math.floor(saved.lastActiveAt - startedAt - totalPausedMs))
      : 0;
  return Math.max(safeStatsElapsed, legacyElapsed);
}

/** Build the localStorage key for a puzzle slot (`sanakenno_state_<slot>`). */
export function puzzleStateKey(puzzleNumber: number): string {
  return `sanakenno_state_${puzzleNumber}`;
}

/** Build the localStorage key for a revealed puzzle flag (`revealed_<slot>`). */
export function revealedKey(puzzleNumber: number): string {
  return `revealed_${puzzleNumber}`;
}

/** Return true when the player has revealed answers for the given puzzle slot. */
export function isPuzzleRevealed(puzzleNumber: number): boolean {
  return getRawStorage(revealedKey(puzzleNumber)) === 'true';
}

/** Serialize and write a value to localStorage, ignoring quota errors gracefully. */
export function saveToStorage<T>(key: string, data: T): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(data));
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === 'QuotaExceededError') {
      return;
    }
    throw err;
  }
}

/** Read and parse a JSON value from localStorage, returning null on missing/corrupt data. */
export function loadFromStorage<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/** Remove a key from localStorage. */
export function removeFromStorage(key: string): void {
  window.localStorage.removeItem(key);
}

/** Read a raw string value from localStorage. */
export function getRawStorage(key: string): string | null {
  return window.localStorage.getItem(key);
}

/** Write a raw string value to localStorage. */
export function setRawStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === 'QuotaExceededError') {
      return;
    }
    throw err;
  }
}

/** Read saved puzzle state for a slot. */
export function readSavedPuzzleState(puzzleNumber: number): PersistedPuzzleState | null {
  return loadFromStorage<PersistedPuzzleState>(puzzleStateKey(puzzleNumber));
}

/** Update `sanakenno_player_stats` in localStorage unless `revealed_<slot>` is set. */
export function recordLocalStatsUpdate(params: {
  puzzleNumber: number;
  dateStr: string;
  rank: string;
  score: number;
  maxScore: number;
  foundWords: Set<string>;
  validLetters: Set<string>;
  hintsUsed: number;
  elapsedMs: number;
  bestNoHintScore: number;
  isDaily?: boolean;
}): { previous: PlayerStats; updated: PlayerStats } | null {
  if (isPuzzleRevealed(params.puzzleNumber)) return null;
  let longestWord = '';
  let pangramsFound = 0;
  let longWordsCount = 0;
  for (const w of params.foundWords) {
    if (w.length > longestWord.length) longestWord = w;
    if (isPangram(w, params.validLetters)) pangramsFound++;
    if (w.length >= 10) longWordsCount++;
  }
  const existing = loadFromStorage<PlayerStats>(STATS_STORAGE_KEY) ?? emptyStats();
  const updated = updateStatsRecord(existing, {
    puzzle_number: params.puzzleNumber,
    date: params.dateStr,
    best_rank: params.rank,
    best_score: params.score,
    max_score: params.maxScore,
    words_found: params.foundWords.size,
    hints_used: params.hintsUsed,
    elapsed_ms: params.elapsedMs,
    longest_word: longestWord,
    pangrams_found: pangramsFound,
    best_no_hint_score: params.bestNoHintScore,
    is_daily: params.isDaily ?? false,
    played_at_date: getHelsinkiDateString(),
    long_words_count: longWordsCount,
  });
  saveToStorage(STATS_STORAGE_KEY, updated);
  return { previous: existing, updated };
}

/** Copy text to clipboard or Web Share API, returning the method used. */
export async function shareText(text: string): Promise<'share' | 'clipboard' | 'none'> {
  if (typeof navigator !== 'undefined' && navigator.share) {
    try {
      await navigator.share({ text });
      return 'share';
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return 'none';
      }
    }
  }
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return 'clipboard';
    }
  } catch {
    // Fall through
  }
  return 'none';
}

/** Cache a fetched PuzzleResponse by date/key in localStorage (bounded to 7 recent entries). */
export function saveCachedPuzzleResponse(dateKey: string, puzzle: PuzzleResponse): void {
  const existing =
    loadFromStorage<Record<string, CachedPuzzleEntry>>(PUZZLE_CACHE_STORAGE_KEY) ?? {};
  existing[dateKey] = { puzzle, cachedAt: Date.now() };
  const trimmed = Object.entries(existing)
    .sort((a, b) => b[1].cachedAt - a[1].cachedAt)
    .slice(0, MAX_CACHED_PUZZLES);
  saveToStorage(PUZZLE_CACHE_STORAGE_KEY, Object.fromEntries(trimmed));
}

/** Load a previously cached PuzzleResponse for offline fallback, or null if absent. */
export function loadCachedPuzzleResponse(dateKey: string): PuzzleResponse | null {
  const existing = loadFromStorage<Record<string, CachedPuzzleEntry>>(PUZZLE_CACHE_STORAGE_KEY);
  return existing?.[dateKey]?.puzzle ?? null;
}

/**
 * Read a token from localStorage supporting both JSON-quoted strings (canonical v2.0 format)
 * and legacy unquoted raw strings (v1.0 format). Rewrites legacy values to canonical JSON.
 */
export function loadStoredToken(key: string): string | null {
  if (typeof window === 'undefined') return null;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(key);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed === 'string') {
      const trimmed = parsed.trim();
      return trimmed.length > 0 ? trimmed : null;
    }
    return null;
  } catch {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    saveToStorage(key, trimmed);
    return trimmed;
  }
}

function generateHex32(): string {
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  let out = '';
  for (let i = 0; i < 32; i++) {
    out += Math.floor(Math.random() * 16).toString(16);
  }
  return out;
}

/**
 * Return a persistent random 32-hex anonymous browser ID for achievement telemetry.
 */
export function getOrCreateTelemetrySessionId(): string {
  const existing = loadStoredToken(TELEMETRY_SESSION_ID_KEY);
  if (existing && /^[0-9a-f]{32}$/i.test(existing)) {
    return existing.toLowerCase();
  }
  const fresh = generateHex32();
  if (typeof window !== 'undefined') {
    saveToStorage(TELEMETRY_SESSION_ID_KEY, fresh);
  }
  return fresh;
}
