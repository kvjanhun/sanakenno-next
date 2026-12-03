import { createClient } from '@libsql/client';
import { Kysely } from 'kysely';
import { describe, expect, it, vi } from 'vitest';
import { runMigrationsAsync } from '../../packages/server/src/db/async-migrations.js';
import {
  checkpointAndDestroyDb,
  runImmediateTransactionWithRetry,
  runSingleWriteWithRetry,
  type DbRetryLogInfo,
} from '../../packages/server/src/db/connection.js';
import { LibsqlDialect } from '../../packages/server/src/db/libsql-dialect.js';
import type { Database } from '../../packages/server/src/db/schema.js';

describe('DB Retry Observability & Parameter Redaction (Spec 51 integration)', () => {
  it('emits structured db_retry info with 1-based attempt and parameter redaction while staying silent by default in Vitest', async () => {
    const client = createClient({ url: ':memory:' });
    const db = new Kysely<Database>({ dialect: new LibsqlDialect({ client }) });
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    try {
      await runMigrationsAsync(db);

      // 1. Default Vitest execution without onRetry must stay completely silent on console.warn
      let silentAttempts = 0;
      await runSingleWriteWithRetry(
        async () => {
          silentAttempts += 1;
          if (silentAttempts === 1) {
            const err = new Error('SQLITE_BUSY: locked') as Error & { code: string };
            err.code = 'SQLITE_BUSY';
            throw err;
          }
        },
        { maxRetries: 2, retryDelayMs: 1 },
      );
      expect(warnSpy).not.toHaveBeenCalled();

      // 2. onRetry callback receives 1-based attempts, delay_ms, UNKNOWN fallback code, and redacted message
      const events: DbRetryLogInfo[] = [];
      let txAttempts = 0;
      await runImmediateTransactionWithRetry(
        db,
        async (trx) => {
          txAttempts += 1;
          if (txAttempts <= 2) {
            throw new Error(
              "database is locked on VALUES ('secret-param') Bearer my-secret-jwt 0123456789abcdef0123456789abcdef",
            );
          }
          await trx.insertInto('config').values({ key: 'logged', value: '1' }).execute();
        },
        { maxRetries: 4, retryDelayMs: 2, onRetry: (info) => events.push(info) },
      );

      expect(warnSpy).not.toHaveBeenCalled();
      expect(events).toHaveLength(2);
      expect(events[0]).toMatchObject({
        severity: 'WARNING',
        event: 'db_retry',
        attempt: 1,
        max_retries: 4,
        error_code: 'UNKNOWN',
      });
      expect(events[0]?.delay_ms).toBeGreaterThanOrEqual(2);
      expect(events[1]?.attempt).toBe(2);
      expect(events[0]?.message).not.toContain('secret-param');
      expect(events[0]?.message).not.toContain('my-secret-jwt');
      expect(events[0]?.message).not.toContain('0123456789abcdef0123456789abcdef');

      // 3. Non-test production runtime emits single-line Cloud Logging JSON via console.warn
      const prevNodeEnv = process.env.NODE_ENV;
      const prevVitest = process.env.VITEST;
      process.env.NODE_ENV = 'production';
      delete process.env.VITEST;
      try {
        let singleAttempts = 0;
        await runSingleWriteWithRetry(
          async () => {
            singleAttempts += 1;
            if (singleAttempts === 1) {
              const err = new Error(
                "SQLITE_BUSY: can't lock 'pii@example.com' or 'o''brien'",
              ) as Error & {
                code: string;
              };
              err.code = 'SQLITE_BUSY';
              throw err;
            }
          },
          { maxRetries: 2, retryDelayMs: 1 },
        );
        expect(warnSpy).toHaveBeenCalledTimes(1);
        const logged = JSON.parse(String(warnSpy.mock.calls[0]?.[0])) as DbRetryLogInfo;
        expect(logged).toMatchObject({
          severity: 'WARNING',
          event: 'db_retry',
          attempt: 1,
          max_retries: 2,
          error_code: 'SQLITE_BUSY',
        });
        expect(logged.message).toContain("can't lock '?' or '?'");
        expect(logged.message).not.toContain('pii@example.com');
        expect(logged.message).not.toContain('brien');
      } finally {
        process.env.NODE_ENV = prevNodeEnv;
        if (prevVitest !== undefined) process.env.VITEST = prevVitest;
      }
    } finally {
      warnSpy.mockRestore();
      await checkpointAndDestroyDb(db, 'kysely-libsql');
    }
  });
});
