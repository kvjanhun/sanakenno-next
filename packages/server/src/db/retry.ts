import type { Kysely } from 'kysely';
import type { Database } from './schema.js';

export interface DbRetryLogInfo {
  severity: 'WARNING';
  event: 'db_retry';
  attempt: number;
  max_retries: number;
  delay_ms: number;
  error_code: string;
  message: string;
}

export interface ImmediateTransactionOptions {
  maxRetries?: number;
  retryDelayMs?: number;
  onRetry?: (info: DbRetryLogInfo) => void;
}

export interface SingleWriteOptions {
  maxRetries?: number;
  retryDelayMs?: number;
  onRetry?: (info: DbRetryLogInfo) => void;
}

const RETRYABLE_ERROR_CODES = new Set([
  'SQLITE_BUSY',
  'SQLITE_BUSY_SNAPSHOT',
  'SQLITE_BUSY_TIMEOUT',
  'SQLITE_LOCKED',
  'STREAM_EXPIRED',
  'HRANA_STREAM_EXPIRED',
]);

/**
 * Return true for definite pre-commit SQLite/libSQL contention or Hrana stream-expiry errors
 * that are safe to retry. Intentionally excludes `HRANA_CLOSED_ERROR` because a post-commit
 * transport drop could double-apply non-idempotent writes.
 */
export function isSqliteBusyError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = (error as Error & { code?: unknown }).code;
  if (typeof code === 'string' && RETRYABLE_ERROR_CODES.has(code)) {
    return true;
  }

  return (
    error.message.includes('SQLITE_BUSY') ||
    error.message.includes('SQLITE_LOCKED') ||
    error.message.includes('STREAM_EXPIRED') ||
    error.message.includes('database is locked')
  );
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sanitizeRetryMessage(raw: string): string {
  return raw
    .replace(/(?<!\w)'(?:''|[^'])*'/g, "'?'")
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/\b[0-9a-f]{32,}\b/gi, '[redacted]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

function emitDbRetryLog(
  error: unknown,
  attemptOneBased: number,
  maxRetries: number,
  delayMs: number,
  onRetry?: (info: DbRetryLogInfo) => void,
): void {
  const rawCode = error instanceof Error ? (error as Error & { code?: unknown }).code : undefined;
  const errorCode =
    typeof rawCode === 'string' && rawCode.trim().length > 0 ? rawCode.trim() : 'UNKNOWN';
  const rawMessage = error instanceof Error ? error.message : 'Transient database error';
  const info: DbRetryLogInfo = {
    severity: 'WARNING',
    event: 'db_retry',
    attempt: attemptOneBased,
    max_retries: maxRetries,
    delay_ms: delayMs,
    error_code: errorCode,
    message: sanitizeRetryMessage(rawMessage),
  };

  if (onRetry) {
    onRetry(info);
    return;
  }

  if (process.env.NODE_ENV !== 'test' && !process.env.VITEST) {
    console.warn(JSON.stringify(info));
  }
}

/**
 * Run a Kysely `BEGIN IMMEDIATE` transaction with transient contention/stream-expiry retry backoff.
 */
export async function runImmediateTransactionWithRetry<T>(
  db: Kysely<Database>,
  work: (trx: Kysely<Database>) => Promise<T>,
  options: ImmediateTransactionOptions = {},
): Promise<T> {
  const maxRetries = options.maxRetries ?? 4;
  const retryDelayMs = options.retryDelayMs ?? 50;

  for (let attempt = 0; ; attempt += 1) {
    try {
      return await db.transaction().execute((trx) => work(trx));
    } catch (error) {
      if (!isSqliteBusyError(error) || attempt >= maxRetries) {
        throw error;
      }
      const jitterMs = Math.floor(Math.random() * retryDelayMs);
      const waitMs = retryDelayMs * (attempt + 1) + jitterMs;
      emitDbRetryLog(error, attempt + 1, maxRetries, waitMs, options.onRetry);
      await delay(waitMs);
    }
  }
}

/**
 * Execute a standalone single-statement write with transient contention/stream-expiry retry backoff
 * without opening an interactive `BEGIN IMMEDIATE` / `COMMIT` transaction.
 */
export async function runSingleWriteWithRetry<T>(
  work: () => Promise<T>,
  options: SingleWriteOptions = {},
): Promise<T> {
  const maxRetries = options.maxRetries ?? 4;
  const retryDelayMs = options.retryDelayMs ?? 50;

  for (let attempt = 0; ; attempt += 1) {
    try {
      return await work();
    } catch (error) {
      if (!isSqliteBusyError(error) || attempt >= maxRetries) {
        throw error;
      }
      const jitterMs = Math.floor(Math.random() * retryDelayMs);
      const waitMs = retryDelayMs * (attempt + 1) + jitterMs;
      emitDbRetryLog(error, attempt + 1, maxRetries, waitMs, options.onRetry);
      await delay(waitMs);
    }
  }
}
