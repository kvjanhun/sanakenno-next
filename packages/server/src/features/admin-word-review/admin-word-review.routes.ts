import { zValidator } from '@hono/zod-validator';
import {
  AdminWordReviewDecisionPayloadSchema,
  AdminWordReviewListQuerySchema,
  AdminWordReviewNextQuerySchema,
} from '@sanakenno/shared';
import { Hono } from 'hono';
import type { Kysely } from 'kysely';
import { runImmediateTransactionWithRetry } from '../../db/connection.js';
import { recomputeActivePuzzlesAffectedByWordsAsync } from '../puzzle/puzzle-freeze.queries.js';
import type { Database } from '../../db/schema.js';
import { zodErrorHook } from '../../lib/zod-validator.js';
import {
  requireAdminAuth,
  requireCsrf,
  securityHeaders,
  type AdminVariables,
} from '../admin-auth/admin-auth.middleware.js';
import { insertAdminLog } from '../admin-auth/admin-auth.queries.js';
import {
  getWordlist,
  isFinnishAlphabetOnly,
  loadWordlist,
  MIN_WORD_LENGTH,
  normalizeWord,
} from '../puzzle/wordlist.js';
import {
  deleteWordDecision,
  getNextWordReviewCandidate,
  getWordDecision,
  isWordBlocked,
  listWordDecisions,
  upsertWordDecision,
} from './admin-word-review.queries.js';

export function createAdminWordReviewRoutes(db: Kysely<Database>) {
  const admin = new Hono<{ Variables: AdminVariables }>();

  admin.use('*', securityHeaders);
  admin.use('*', requireAdminAuth(db));

  return admin
    .get(
      '/word-review/next',
      zValidator(
        'query',
        AdminWordReviewNextQuerySchema,
        zodErrorHook('Virheelliset hakuparametrit'),
      ),
      async (c) => {
        const q = c.req.valid('query') ?? {};
        const sort = q.sort === 'days' ? 'days' : 'count';
        const skipWords = new Set(
          (q.skip ?? '')
            .split(',')
            .map((w) => normalizeWord(w))
            .filter(Boolean),
        );

        const result = await getNextWordReviewCandidate(db, { sort, skipWords });
        return c.json(result, 200);
      },
    )
    .post(
      '/word-review',
      requireCsrf,
      zValidator(
        'json',
        AdminWordReviewDecisionPayloadSchema,
        zodErrorHook('Sana ja päätös vaaditaan'),
      ),
      async (c) => {
        const parsed = c.req.valid('json');
        const word = normalizeWord(parsed.word);
        if (word.length < MIN_WORD_LENGTH || !isFinnishAlphabetOnly(word)) {
          return c.json({ error: 'Sanan tulee olla vähintään 4 suomalaista kirjainta' }, 400);
        }

        if (parsed.decision === 'accepted') {
          if (getWordlist().size === 0) loadWordlist();
          if (getWordlist().has(word)) {
            return c.json({ error: 'Sana löytyy jo Kotuksen sanalistasta' }, 400);
          }
          if (await isWordBlocked(db, word)) {
            return c.json(
              { error: 'Sana on estettyjen sanojen listalla — poista esto ensin' },
              400,
            );
          }
        }

        const adminUser = c.get('admin');
        const previousDecision = await runImmediateTransactionWithRetry(db, async (trx) => {
          const prev = await getWordDecision(trx, word);
          await upsertWordDecision(trx, word, parsed.decision);
          await insertAdminLog(
            trx,
            adminUser.adminId,
            parsed.decision === 'accepted' ? 'word_accept' : 'word_reject',
            `word=${word}`,
          );
          return prev;
        });

        let affectedPuzzles = 0;
        if (parsed.decision === 'accepted' || previousDecision === 'accepted') {
          affectedPuzzles = await recomputeActivePuzzlesAffectedByWordsAsync(db, [word]);
        }

        return c.json(
          {
            word,
            decision: parsed.decision,
            affected_puzzles: affectedPuzzles,
          },
          200,
        );
      },
    )
    .get(
      '/word-review/decisions',
      zValidator(
        'query',
        AdminWordReviewListQuerySchema,
        zodErrorHook('Virheelliset hakuparametrit'),
      ),
      async (c) => {
        const q = c.req.valid('query') ?? {};
        const decisions = await listWordDecisions(db, q.decision);
        return c.json({ decisions }, 200);
      },
    )
    .delete('/word-review/decisions/:word', requireCsrf, async (c) => {
      const word = normalizeWord(c.req.param('word') ?? '');
      if (!word) {
        return c.json({ error: 'Sana vaaditaan' }, 400);
      }

      const adminUser = c.get('admin');
      const deletedDecision = await runImmediateTransactionWithRetry(db, async (trx) => {
        const decision = await deleteWordDecision(trx, word);
        if (!decision) return null;
        await insertAdminLog(
          trx,
          adminUser.adminId,
          'word_decision_delete',
          `word=${word},decision=${decision}`,
        );
        return decision;
      });

      if (!deletedDecision) {
        return c.json({ error: 'Päätöstä ei löydy' }, 404);
      }

      let affectedPuzzles = 0;
      if (deletedDecision === 'accepted') {
        affectedPuzzles = await recomputeActivePuzzlesAffectedByWordsAsync(db, [word]);
      }

      return c.json({ status: 'deleted' as const, word, affected_puzzles: affectedPuzzles }, 200);
    });
}
