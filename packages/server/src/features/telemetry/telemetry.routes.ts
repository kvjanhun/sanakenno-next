import { zValidator } from '@hono/zod-validator';
import {
  AchievementPayloadSchema,
  FailedGuessPayloadSchema,
  getHelsinkiDateString,
  MAX_WORD_LENGTH,
  MIN_WORD_LENGTH,
  normalizeWord,
  rankForScore,
  WordFindPayloadSchema,
} from '@sanakenno/shared';
import { Hono, type Context, type Next } from 'hono';
import type { Kysely } from 'kysely';
import { runSingleWriteWithRetry } from '../../db/connection.js';
import type { Database } from '../../db/schema.js';
import { zodErrorHook } from '../../lib/zod-validator.js';
import {
  getClientIp,
  getRateLimitKey,
  SlidingWindowRateLimiter,
} from '../player-auth/rate-limiter.js';
import { validatePlayerToken } from '../player-auth/player-auth.queries.js';
import {
  computePuzzleSlotForDate,
  getActiveSlots,
  getEpochDate,
  getFullPuzzleBySlot,
  getPuzzleForSync,
  getSlotScheduleInfo,
} from '../puzzle/puzzle.queries.js';
import { isValidIsoCalendarDate } from '../puzzle/puzzle.routes.js';
import {
  getActivePuzzleMaxScore,
  insertAchievement,
  upsertFailedGuess,
  upsertWordFind,
} from './telemetry.queries.js';

const ACHIEVEMENT_RATE_LIMIT = 10;
const FAILED_GUESS_RATE_LIMIT = 30;
const WORD_FIND_RATE_LIMIT = 60;
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;

const achievementLimiter = new SlidingWindowRateLimiter({
  windowMs: RATE_LIMIT_WINDOW_MS,
  maxRequests: ACHIEVEMENT_RATE_LIMIT,
});
const failedGuessLimiter = new SlidingWindowRateLimiter({
  windowMs: RATE_LIMIT_WINDOW_MS,
  maxRequests: FAILED_GUESS_RATE_LIMIT,
});
const wordFindLimiter = new SlidingWindowRateLimiter({
  windowMs: RATE_LIMIT_WINDOW_MS,
  maxRequests: WORD_FIND_RATE_LIMIT,
});

export function resetTelemetryRateLimits(): void {
  achievementLimiter.reset();
  failedGuessLimiter.reset();
  wordFindLimiter.reset();
}

function createRateLimiterMiddleware(
  db: Kysely<Database>,
  limiter: SlidingWindowRateLimiter,
  errorMessage: string,
) {
  return async (c: Context, next: Next) => {
    const ipKey = `ip:${getClientIp(c)}`;
    const now = Date.now();
    // Synchronously consume an IP slot before any async DB call so concurrent
    // invalid-Bearer bursts cannot trigger unthrottled player_sessions lookups.
    if (!limiter.isAllowed(ipKey, now)) {
      return c.json({ error: errorMessage }, 429);
    }

    const auth = c.req.header('Authorization') || c.req.header('authorization');
    if (auth?.startsWith('Bearer ')) {
      const token = auth.slice(7).trim();
      if (token) {
        const session = await validatePlayerToken(db, token);
        if (session) {
          limiter.release(ipKey, now);
          if (!limiter.isAllowed(getRateLimitKey(c), now)) {
            return c.json({ error: errorMessage }, 429);
          }
          return next();
        }
      }
    }

    return next();
  };
}

/**
 * Mount `POST /api/achievement`.
 */
export function createAchievementRoutes(db: Kysely<Database>) {
  const achievementRateLimiter = createRateLimiterMiddleware(
    db,
    achievementLimiter,
    'Rate limit exceeded',
  );
  return new Hono().post(
    '/',
    achievementRateLimiter,
    zValidator('json', AchievementPayloadSchema, zodErrorHook('Invalid achievement payload')),
    async (c) => {
      const payload = c.req.valid('json');

      const { relation } = await getSlotScheduleInfo(
        db,
        payload.puzzle_number,
        getHelsinkiDateString(),
      );
      if (relation === 'inactive') {
        return c.json({ error: 'Valittua peliä ei löydy tai se ei ole aktiivinen' }, 404);
      }
      if (relation === 'future') {
        return c.json({ error: 'Tulevaa kennoa ei voi vielä hakea' }, 403);
      }

      const scalarMaxScore = await getActivePuzzleMaxScore(db, payload.puzzle_number);
      if (scalarMaxScore === undefined) {
        return c.json({ error: 'Valittua peliä ei löydy tai se ei ole aktiivinen' }, 404);
      }
      const puzzleMaxScore =
        scalarMaxScore ?? (await getPuzzleForSync(db, payload.puzzle_number))?.max_score ?? null;
      if (puzzleMaxScore === null || puzzleMaxScore <= 0) {
        return c.json({ error: 'Valittua peliä ei löydy tai se ei ole aktiivinen' }, 404);
      }

      if (
        payload.score > puzzleMaxScore ||
        payload.rank !== rankForScore(payload.score, puzzleMaxScore)
      ) {
        return c.json({ error: 'Invalid achievement payload' }, 400);
      }

      await runSingleWriteWithRetry(() =>
        insertAchievement(db, {
          ...payload,
          max_score: puzzleMaxScore,
        }),
      );

      return c.json({ status: 'recorded' as const }, 201);
    },
  );
}

/**
 * Mount `POST /api/failed-guess`.
 */
export function createFailedGuessRoutes(db: Kysely<Database>) {
  const failedGuessRateLimiter = createRateLimiterMiddleware(
    db,
    failedGuessLimiter,
    'Too many requests',
  );
  return new Hono().post(
    '/',
    failedGuessRateLimiter,
    zValidator(
      'json',
      FailedGuessPayloadSchema,
      zodErrorHook((err) => ({
        error: err.issues[0]?.path[0] === 'date' ? 'Invalid date' : 'Invalid word',
      })),
    ),
    async (c) => {
      const { word, date } = c.req.valid('json');

      if (!isValidIsoCalendarDate(date)) {
        return c.json({ error: 'Invalid date' }, 400);
      }

      const todayHelsinki = getHelsinkiDateString();
      if (date > todayHelsinki) {
        return c.json({ error: 'Invalid date' }, 400);
      }

      const normalized = normalizeWord(word);
      if (normalized.length < MIN_WORD_LENGTH || normalized.length > MAX_WORD_LENGTH) {
        return c.json({ error: 'Invalid word' }, 400);
      }

      const [activeSlots, epochDateStr] = await Promise.all([getActiveSlots(db), getEpochDate(db)]);
      if (date < epochDateStr) {
        return c.json({ error: 'Invalid date' }, 400);
      }

      const slot = computePuzzleSlotForDate(activeSlots, epochDateStr, date);
      const puzzleData = slot !== null ? await getFullPuzzleBySlot(db, slot, activeSlots) : null;
      if (!puzzleData) {
        return c.json({ error: 'Peliä ei löydy' }, 400);
      }

      if (!normalized.includes(puzzleData.center)) {
        return c.json({ error: 'Keskuskirjain puuttuu' }, 400);
      }

      const allowed = new Set([puzzleData.center, ...puzzleData.letters]);
      for (const ch of normalized) {
        if (!allowed.has(ch)) {
          return c.json({ error: 'Sana sisältää virheellisiä kirjaimia' }, 400);
        }
      }

      if (puzzleData.words.includes(normalized)) {
        return c.json({ error: 'Sana on jo ratkaisulistalla' }, 400);
      }

      await runSingleWriteWithRetry(() => upsertFailedGuess(db, normalized, date));

      return c.json({ ok: true as const }, 200);
    },
  );
}

/**
 * Mount `POST /api/word-find`.
 */
export function createWordFindRoutes(db: Kysely<Database>) {
  const wordFindRateLimiter = createRateLimiterMiddleware(db, wordFindLimiter, 'Too many requests');
  return new Hono().post(
    '/',
    wordFindRateLimiter,
    zValidator(
      'json',
      WordFindPayloadSchema,
      zodErrorHook((err) => ({
        error:
          err.issues[0]?.path[0] === 'puzzle_number' ? 'Invalid puzzle_number' : 'Invalid word',
      })),
    ),
    async (c) => {
      const { word, puzzle_number } = c.req.valid('json');

      const normalized = normalizeWord(word);
      if (normalized.length === 0) {
        return c.json({ error: 'Invalid word' }, 400);
      }

      const { relation, activeSlots } = await getSlotScheduleInfo(
        db,
        puzzle_number,
        getHelsinkiDateString(),
      );
      if (relation === 'inactive') {
        return c.json({ error: 'Valittua peliä ei löydy tai se ei ole aktiivinen' }, 400);
      }
      if (relation === 'future') {
        return c.json({ error: 'Tulevaa kennoa ei voi vielä hakea' }, 403);
      }

      const puzzleData = await getFullPuzzleBySlot(db, puzzle_number, activeSlots);
      if (!puzzleData) {
        return c.json({ error: 'Valittua peliä ei löydy tai se ei ole aktiivinen' }, 400);
      }
      if (!puzzleData.words.includes(normalized)) {
        return c.json({ error: 'Sana ei kuulu peliin' }, 400);
      }

      await runSingleWriteWithRetry(() => upsertWordFind(db, normalized, puzzle_number));

      return c.json({ ok: true as const }, 200);
    },
  );
}
