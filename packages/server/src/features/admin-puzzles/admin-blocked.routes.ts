import { zValidator } from '@hono/zod-validator';
import {
  AdminBlockWordPayloadSchema,
  AdminScheduleQuerySchema,
  getHelsinkiDateString,
  normalizeWord,
} from '@sanakenno/shared';
import { Hono } from 'hono';
import type { Kysely } from 'kysely';
import { runImmediateTransactionWithRetry } from '../../db/connection.js';
import type { Database } from '../../db/schema.js';
import { zodErrorHook } from '../../lib/zod-validator.js';
import type { AdminVariables } from '../admin-auth/admin-auth.middleware.js';
import { insertAdminLog } from '../admin-auth/admin-auth.queries.js';
import { recomputeActivePuzzlesAffectedByWordsAsync } from '../puzzle/puzzle-freeze.queries.js';
import { isValidIsoCalendarDate } from '../puzzle/puzzle.routes.js';
import {
  buildAdminSchedule,
  deleteBlockedWord,
  getBlockedWordsList,
  insertBlockedWord,
} from './admin-blocked.queries.js';

/**
 * Sub-router for `/blocked`, `/block`, `/block/:id`, and `/schedule`, mounted inside
 * `createAdminPuzzleRoutes` so parent admin auth + CSRF middleware apply uniformly.
 */
export function createAdminBlockedRoutes(db: Kysely<Database>) {
  return new Hono<{ Variables: AdminVariables }>()
    .get('/blocked', async (c) => {
      const blocked = await getBlockedWordsList(db);
      return c.json({ blocked }, 200);
    })
    .post(
      '/block',
      zValidator('json', AdminBlockWordPayloadSchema, zodErrorHook('Estettävä sana vaaditaan')),
      async (c) => {
        const admin = c.get('admin');
        const body = c.req.valid('json');
        const word = normalizeWord(body.word);
        if (!word) {
          return c.json({ error: 'Estettävä sana vaaditaan' }, 400);
        }

        const inserted = await runImmediateTransactionWithRetry(db, async (trx) => {
          const ok = await insertBlockedWord(trx, word);
          if (!ok) return false;
          await insertAdminLog(trx, admin.adminId, 'block_word', `word=${word}`);
          return true;
        });

        if (!inserted) {
          return c.json({ error: 'Sana on jo estetty' }, 409);
        }

        const affectedPuzzles = await recomputeActivePuzzlesAffectedByWordsAsync(db, [word]);

        return c.json({ status: 'blocked' as const, word, affected_puzzles: affectedPuzzles }, 200);
      },
    )
    .delete('/block/:id', async (c) => {
      const admin = c.get('admin');
      const id = Number(c.req.param('id'));
      if (!Number.isInteger(id) || id <= 0) {
        return c.json({ error: 'Virheellinen tunniste' }, 400);
      }

      const deletedWord = await runImmediateTransactionWithRetry(db, async (trx) => {
        const word = await deleteBlockedWord(trx, id);
        if (!word) return null;
        await insertAdminLog(trx, admin.adminId, 'unblock_word', `id=${id},word=${word}`);
        return word;
      });

      if (!deletedWord) {
        return c.json({ error: 'Estettyä sanaa ei löydy' }, 404);
      }

      const affectedPuzzles = await recomputeActivePuzzlesAffectedByWordsAsync(db, [deletedWord]);

      return c.json({ status: 'unblocked' as const, id, affected_puzzles: affectedPuzzles }, 200);
    })
    .get('/schedule', zValidator('query', AdminScheduleQuerySchema), async (c) => {
      const query = c.req.valid('query') ?? {};
      const requestedDays = parseInt(query.days || '14', 10);
      const days = Math.min(90, Math.max(1, Number.isFinite(requestedDays) ? requestedDays : 14));
      const todayStr = getHelsinkiDateString();
      const startParam = query.start;

      if (startParam !== undefined && startParam !== '' && !isValidIsoCalendarDate(startParam)) {
        return c.json({ error: 'Virheellinen aloituspäivämäärä' }, 400);
      }

      const startDateStr = startParam && startParam !== '' ? startParam : todayStr;
      const result = await buildAdminSchedule(db, startDateStr, days, todayStr);
      return c.json(result, 200);
    });
}
