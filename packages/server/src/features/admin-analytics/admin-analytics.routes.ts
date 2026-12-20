import { zValidator } from '@hono/zod-validator';
import {
  AdminAchievementsQuerySchema,
  AdminFailedGuessesQuerySchema,
  AdminHardestWordsQuerySchema,
  AdminWordFindsQuerySchema,
  compareFinnishAlphabetically,
} from '@sanakenno/shared';
import { Hono } from 'hono';
import type { Kysely } from 'kysely';
import type { Database } from '../../db/schema.js';
import {
  requireAdminAuth,
  securityHeaders,
  type AdminVariables,
} from '../admin-auth/admin-auth.middleware.js';
import { getActiveSlots, getFullPuzzleBySlot } from '../puzzle/puzzle.queries.js';
import {
  getAchievementRows,
  getFailedGuessRows,
  getHardestWordsAcrossPuzzles,
  getWordFindRows,
  groupAchievementsByDay,
  groupFailedGuessesByDay,
} from './admin-analytics.queries.js';

export function createAdminAnalyticsRoutes(db: Kysely<Database>) {
  const admin = new Hono<{ Variables: AdminVariables }>();

  admin.use('*', securityHeaders);
  admin.use('*', requireAdminAuth(db));

  return admin
    .get('/achievements', zValidator('query', AdminAchievementsQuerySchema), async (c) => {
      const q = c.req.valid('query') ?? {};
      const rawDays = q.days ? Number(q.days) : 7;
      const days = Math.min(90, Math.max(1, isNaN(rawDays) ? 7 : rawDays));
      const requestedMode = q.mode;
      const mode: 'users' | 'all' =
        requestedMode === 'users' || requestedMode === 'sessions' ? 'users' : 'all';

      const rows = await getAchievementRows(db, days);
      const result = groupAchievementsByDay(rows, mode, days);

      return c.json(result, 200);
    })
    .get('/failed-guesses', zValidator('query', AdminFailedGuessesQuerySchema), async (c) => {
      const q = c.req.valid('query') ?? {};
      const rawDays = q.days ? Number(q.days) : 7;
      const days = Math.min(90, Math.max(1, isNaN(rawDays) ? 7 : rawDays));

      const rows = await getFailedGuessRows(db, days);
      const result = groupFailedGuessesByDay(rows, days);

      return c.json(result, 200);
    })
    .get('/word-finds', zValidator('query', AdminWordFindsQuerySchema), async (c) => {
      const q = c.req.valid('query') ?? {};
      const rawPuzzleNumber = q.puzzle_number;
      const rawDisplayNumber = q.display_number;

      let slot: number | null = null;
      let preloadedActiveSlots: number[] | undefined;

      if (rawDisplayNumber !== undefined && rawDisplayNumber !== '') {
        const dispNum = Number(rawDisplayNumber);
        if (!Number.isInteger(dispNum) || dispNum < 1) {
          return c.json({ error: 'Virheellinen display_number' }, 400);
        }
        preloadedActiveSlots = await getActiveSlots(db);
        slot = preloadedActiveSlots[dispNum - 1] ?? null;
        if (slot === null) {
          return c.json({ error: 'Peliä ei löydy' }, 404);
        }
      } else if (rawPuzzleNumber !== undefined && rawPuzzleNumber !== '') {
        const pNum = Number(rawPuzzleNumber);
        if (!Number.isInteger(pNum) || pNum < 0) {
          return c.json({ error: 'Virheellinen puzzle_number' }, 400);
        }
        slot = pNum;
      } else {
        return c.json({ error: 'puzzle_number tai display_number vaaditaan' }, 400);
      }

      const [puzzle, findRows] = await Promise.all([
        getFullPuzzleBySlot(db, slot, preloadedActiveSlots),
        getWordFindRows(db, slot),
      ]);
      if (!puzzle) {
        return c.json({ error: 'Peliä ei löydy' }, 404);
      }
      const countsByWord = new Map(findRows.map((r) => [r.word, r.count]));

      const words = puzzle.words
        .map((word) => ({
          word,
          find_count: countsByWord.get(word) ?? 0,
        }))
        .sort((a, b) => {
          if (a.find_count !== b.find_count) {
            return a.find_count - b.find_count;
          }
          return compareFinnishAlphabetically(a.word, b.word);
        });

      const totalFinds = words.reduce((sum, item) => sum + item.find_count, 0);
      const recordedWords = words.filter((item) => item.find_count > 0).length;

      return c.json(
        {
          puzzle_number: slot,
          display_number: puzzle.display_number,
          center: puzzle.center,
          letters: puzzle.all_letters,
          total_words: words.length,
          recorded_words: recordedWords,
          total_finds: totalFinds,
          words,
        },
        200,
      );
    })
    .get('/word-finds/hardest', zValidator('query', AdminHardestWordsQuerySchema), async (c) => {
      const q = c.req.valid('query') ?? {};
      const minPuzzles = q.min_puzzles ?? 2;
      const maxFindRate = q.max_find_rate ?? 0.15;
      const limit = q.limit ?? 50;

      const result = await getHardestWordsAcrossPuzzles(db, {
        minPuzzles,
        maxFindRate,
        limit,
      });

      return c.json(result, 200);
    });
}
