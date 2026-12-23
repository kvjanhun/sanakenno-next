import { zValidator } from '@hono/zod-validator';
import {
  AdminPreviewPayloadSchema,
  AdminPuzzleCenterPayloadSchema,
  AdminPuzzleSavePayloadSchema,
  AdminPuzzleSwapPayloadSchema,
  AdminVariationsQuerySchema,
} from '@sanakenno/shared';
import { Hono } from 'hono';
import type { Kysely } from 'kysely';
import { runImmediateTransactionWithRetry } from '../../db/connection.js';
import type { Database } from '../../db/schema.js';
import { zodErrorHook } from '../../lib/zod-validator.js';
import {
  requireAdminAuth,
  requireCsrf,
  securityHeaders,
  type AdminVariables,
} from '../admin-auth/admin-auth.middleware.js';
import { insertAdminLog } from '../admin-auth/admin-auth.queries.js';
import { getWordlistsConfig } from '../puzzle/custom-words.queries.js';
import {
  getScheduledAirDateIfReached,
  isPuzzleFrozen,
  resolveEffectiveFrozenAt,
} from '../puzzle/puzzle-rotation.js';
import {
  computePuzzleSlotForDate,
  getActiveSlots,
  getEpochDate,
  nextFreeSlot,
  totalPuzzles,
} from '../puzzle/puzzle.queries.js';
import {
  computePuzzle,
  computeVariations,
  FINNISH_LETTERS,
  parseComputedPuzzleData,
} from '../puzzle/wordlist.js';
import { createAdminBlockedRoutes } from './admin-blocked.routes.js';
import {
  assertSlotMutable,
  deriveNeighbourSlotsFromActive,
  findDuplicateConflicts,
  getPuzzleBySlot,
  insertOrUpdatePuzzle,
  normalizeLettersKey,
  parseAdminLetters as parseLetters,
  softDeletePuzzle,
  swapPuzzles,
  updatePuzzleCenter,
} from './admin-puzzles.queries.js';

export function createAdminPuzzleRoutes(db: Kysely<Database>) {
  const authMiddleware = requireAdminAuth(db);

  return new Hono<{ Variables: AdminVariables }>()
    .use('*', securityHeaders, authMiddleware, requireCsrf)
    .post(
      '/puzzle',
      zValidator(
        'json',
        AdminPuzzleSavePayloadSchema,
        zodErrorHook('Seitsemän uniikkia kirjainta ja keskuskirjain vaaditaan'),
      ),
      async (c) => {
        const admin = c.get('admin');
        const body = c.req.valid('json');

        const letters = parseLetters(body.letters);
        const center = body.center.trim().toLowerCase();
        const force = Boolean(body.force);
        const requestedSlot = body.slot;

        if (!letters || !center) {
          return c.json({ error: 'Seitsemän uniikkia kirjainta ja keskuskirjain vaaditaan' }, 400);
        }

        if (!letters.includes(center)) {
          return c.json({ error: 'Keskuskirjaimen on oltava yksi kirjaimista' }, 400);
        }

        for (const ch of letters) {
          if (!FINNISH_LETTERS.has(ch)) {
            return c.json({ error: `Virheellinen kirjain: ${ch}` }, 400);
          }
        }

        const lettersKey = normalizeLettersKey(letters);
        const lettersString = letters.join(',');

        const saveResult = await runImmediateTransactionWithRetry(db, async (trx) => {
          if (requestedSlot !== undefined) {
            const mutability = await assertSlotMutable(trx, requestedSlot);
            if (!mutability.ok) {
              return { kind: 'frozen' as const, error: mutability.error };
            }
          }

          const conflicts = await findDuplicateConflicts(trx, lettersKey, requestedSlot);
          const exact = conflicts.find((conflict) => conflict.center === center);
          if (exact) {
            return { kind: 'exact_conflict' as const, conflict: exact };
          }

          if (conflicts.length > 0 && !force) {
            return { kind: 'force_required' as const, conflict: conflicts[0]! };
          }

          const targetSlot = requestedSlot ?? (await nextFreeSlot(trx));
          await insertOrUpdatePuzzle(trx, targetSlot, lettersString, center);
          await insertAdminLog(
            trx,
            admin.adminId,
            requestedSlot !== undefined ? 'update_puzzle' : 'create_puzzle',
            `slot=${targetSlot},letters=${lettersString},center=${center}`,
          );
          return { kind: 'saved' as const, targetSlot };
        });

        if (saveResult.kind === 'frozen') {
          return c.json({ error: saveResult.error }, 409);
        }

        if (saveResult.kind === 'exact_conflict') {
          return c.json(
            {
              error: `Sama peli on jo kierrossa slotissa ${saveResult.conflict.slot} keskuksella "${center}".`,
              duplicate: saveResult.conflict,
            },
            409,
          );
        }

        if (saveResult.kind === 'force_required') {
          return c.json(
            {
              error: `Samat kirjaimet ovat jo pelissä slotissa ${saveResult.conflict.slot} (keskus "${saveResult.conflict.center}"). Luodaanko silti?`,
              requires_force: true,
              duplicate: saveResult.conflict,
            },
            409,
          );
        }

        const targetSlot = saveResult.targetSlot;
        const activeSlots = await getActiveSlots(db);
        const activeIndex = activeSlots.indexOf(targetSlot);
        const displayNumber = activeIndex === -1 ? targetSlot + 1 : activeIndex + 1;

        return c.json(
          {
            status: 'saved' as const,
            slot: targetSlot,
            display_number: displayNumber,
            total_puzzles: activeSlots.length,
            letters,
            center,
            is_new: requestedSlot === undefined,
          },
          200,
        );
      },
    )
    .delete('/puzzle/:slot', async (c) => {
      const admin = c.get('admin');
      const slot = Number(c.req.param('slot'));
      if (!Number.isInteger(slot) || slot < 0) {
        return c.json({ error: 'Virheellinen slotti' }, 400);
      }

      const deleteResult = await runImmediateTransactionWithRetry(db, async (trx) => {
        const existing = await getPuzzleBySlot(trx, slot);
        if (!existing || existing.is_active === 0) {
          return { kind: 'not_found' as const };
        }
        const mutability = await assertSlotMutable(trx, slot);
        if (!mutability.ok) {
          return { kind: 'frozen' as const, error: mutability.error };
        }
        await softDeletePuzzle(trx, slot);
        await insertAdminLog(trx, admin.adminId, 'delete_puzzle', `slot=${slot}`);
        return { kind: 'deleted' as const };
      });

      if (deleteResult.kind === 'not_found') {
        return c.json({ error: 'Peliä ei löydy tai se on jo poistettu' }, 404);
      }
      if (deleteResult.kind === 'frozen') {
        return c.json({ error: deleteResult.error }, 409);
      }

      const total = await totalPuzzles(db);
      return c.json({ status: 'deleted' as const, slot, total_puzzles: total }, 200);
    })
    .post(
      '/puzzle/swap',
      zValidator(
        'json',
        AdminPuzzleSwapPayloadSchema,
        zodErrorHook('Molemmat slotit vaaditaan eri ei-negatiivisina kokonaislukuina'),
      ),
      async (c) => {
        const admin = c.get('admin');
        const body = c.req.valid('json');
        const slotA = (body.slotA ?? body.slot_a)!;
        const slotB = (body.slotB ?? body.slot_b)!;

        const swapResult = await runImmediateTransactionWithRetry(db, async (trx) => {
          const [pA, pB] = await Promise.all([
            getPuzzleBySlot(trx, slotA),
            getPuzzleBySlot(trx, slotB),
          ]);
          if (!pA || pA.is_active === 0 || !pB || pB.is_active === 0) {
            return { kind: 'not_found' as const };
          }
          const [mutA, mutB] = await Promise.all([
            assertSlotMutable(trx, slotA),
            assertSlotMutable(trx, slotB),
          ]);
          if (!mutA.ok) return { kind: 'frozen' as const, error: mutA.error };
          if (!mutB.ok) return { kind: 'frozen' as const, error: mutB.error };

          const ok = await swapPuzzles(trx, slotA, slotB);
          if (!ok) return { kind: 'not_found' as const };
          await insertAdminLog(trx, admin.adminId, 'swap_puzzles', `slotA=${slotA},slotB=${slotB}`);
          return { kind: 'swapped' as const };
        });

        if (swapResult.kind === 'not_found') {
          return c.json({ error: 'Molemmat aktiiviset pelit vaaditaan vaihtoon' }, 404);
        }
        if (swapResult.kind === 'frozen') {
          return c.json({ error: swapResult.error }, 409);
        }

        return c.json({ status: 'swapped' as const, slotA, slotB }, 200);
      },
    )
    .post(
      '/puzzle/center',
      zValidator(
        'json',
        AdminPuzzleCenterPayloadSchema,
        zodErrorHook('Slotti ja yksittäinen keskuskirjain vaaditaan'),
      ),
      async (c) => {
        const admin = c.get('admin');
        const body = c.req.valid('json');
        const slot = body.slot;
        const center = body.center.trim().toLowerCase();

        const centerResult = await runImmediateTransactionWithRetry(db, async (trx) => {
          const existing = await getPuzzleBySlot(trx, slot);
          if (!existing || existing.is_active === 0) {
            return { kind: 'not_found' as const };
          }
          const letters = parseLetters(existing.letters);
          if (!letters || !letters.includes(center)) {
            return { kind: 'invalid_center' as const };
          }
          const mutability = await assertSlotMutable(trx, slot);
          if (!mutability.ok) {
            return { kind: 'frozen' as const, error: mutability.error };
          }
          await updatePuzzleCenter(trx, slot, center);
          await insertAdminLog(
            trx,
            admin.adminId,
            'change_center',
            `slot=${slot},center=${center}`,
          );
          return { kind: 'updated' as const };
        });

        if (centerResult.kind === 'not_found') {
          return c.json({ error: 'Peliä ei löydy' }, 404);
        }
        if (centerResult.kind === 'invalid_center') {
          return c.json({ error: 'Keskuskirjaimen on oltava yksi pelin kirjaimista' }, 400);
        }
        if (centerResult.kind === 'frozen') {
          return c.json({ error: centerResult.error }, 409);
        }

        return c.json({ status: 'updated' as const, slot, center }, 200);
      },
    )
    .get('/puzzle/slots', async (c) => {
      const [slots, epochDate] = await Promise.all([getActiveSlots(db), getEpochDate(db)]);
      const todaySlot = computePuzzleSlotForDate(slots, epochDate);
      const mapped = slots.map((slot, index) => ({
        slot,
        display_number: index + 1,
      }));
      return c.json(
        {
          slots: mapped,
          active_slots: slots,
          total_puzzles: slots.length,
          today_slot: todaySlot,
        },
        200,
      );
    })
    .get('/puzzle/variations', zValidator('query', AdminVariationsQuerySchema), async (c) => {
      const query = c.req.valid('query') ?? {};
      const slotStr = query.slot;
      const displayStr = query.display_number;
      const lettersParam = query.letters;

      let requestedDisplay: number | null = null;
      let requestedSlot: number | null = null;
      if (displayStr !== undefined && displayStr !== '') {
        const displayNumber = parseInt(displayStr, 10);
        if (isNaN(displayNumber) || displayNumber < 1) {
          return c.json({ error: 'Virheellinen pelinumero' }, 400);
        }
        requestedDisplay = displayNumber;
      } else if (slotStr !== undefined && slotStr !== '') {
        const parsed = parseInt(slotStr, 10);
        if (isNaN(parsed) || parsed < 0) {
          return c.json({ error: 'Virheellinen slotti' }, 400);
        }
        requestedSlot = parsed;
      }

      if (requestedDisplay !== null || requestedSlot !== null) {
        const [wordlists, activeSlots, epochDate, preloadedPuzzle] = await Promise.all([
          getWordlistsConfig(db),
          getActiveSlots(db),
          getEpochDate(db),
          requestedSlot !== null ? getPuzzleBySlot(db, requestedSlot) : Promise.resolve(undefined),
        ]);

        const slot =
          requestedDisplay !== null ? (activeSlots[requestedDisplay - 1] ?? null) : requestedSlot;
        if (slot === null) {
          return c.json({ error: 'Peliä ei löydy' }, 404);
        }

        const puzzle = requestedSlot !== null ? preloadedPuzzle : await getPuzzleBySlot(db, slot);
        if (!puzzle) {
          return c.json({ error: 'Peliä ei löydy' }, 404);
        }

        const letters = parseLetters(puzzle.letters);
        if (!letters) {
          return c.json({ error: 'Pelin kirjaimet ovat virheelliset' }, 500);
        }

        const airDate =
          puzzle.is_active === 1
            ? getScheduledAirDateIfReached(activeSlots, epochDate, slot, undefined, {
                frozenAt: puzzle.frozen_at,
                createdAt: puzzle.created_at,
              })
            : null;
        const isFrozen = isPuzzleFrozen(puzzle.frozen_at, airDate);
        const frozenAt = resolveEffectiveFrozenAt(puzzle.frozen_at, airDate);
        const parsedComputed = parseComputedPuzzleData(puzzle.computed_data);
        const savedComputed =
          parsedComputed ??
          computePuzzle(letters, puzzle.center, wordlists.blockedWords, wordlists.extraWords);
        const frozenComputed = isFrozen ? parsedComputed : null;

        const variations = computeVariations(
          letters,
          wordlists.blockedWords,
          wordlists.extraWords,
        ).map((v) => {
          const isActiveCenter = v.center === puzzle.center;
          if (isActiveCenter && frozenComputed) {
            return {
              ...v,
              word_count: frozenComputed.hint_data.word_count,
              max_score: frozenComputed.max_score,
              pangram_count: frozenComputed.hint_data.pangram_count,
              is_active: true,
            };
          }
          return { ...v, is_active: isActiveCenter };
        });

        const neighbours = deriveNeighbourSlotsFromActive(activeSlots, slot);
        const activeIdx = activeSlots.indexOf(slot);
        const displayNumber = activeIdx === -1 ? null : activeIdx + 1;

        return c.json(
          {
            slot,
            display_number: displayNumber,
            total_puzzles: activeSlots.length,
            prev_slot: neighbours.prev_slot,
            next_slot: neighbours.next_slot,
            letters,
            center: puzzle.center,
            variations,
            is_active: puzzle.is_active === 1,
            is_frozen: isFrozen,
            frozen_at: frozenAt,
            saved_words: savedComputed.words,
            saved_max_score: savedComputed.max_score,
            ...(frozenComputed
              ? { frozen_words: frozenComputed.words, frozen_max_score: frozenComputed.max_score }
              : {}),
          },
          200,
        );
      }

      if (lettersParam) {
        const letters = parseLetters(lettersParam);
        if (!letters) {
          return c.json({ error: 'Seitsemän kirjainta vaaditaan' }, 400);
        }
        const { blockedWords, extraWords } = await getWordlistsConfig(db);
        const variations = computeVariations(letters, blockedWords, extraWords);
        return c.json({ slot: null, variations }, 200);
      }

      return c.json({ error: 'Slotti, pelinumero tai kirjaimet vaaditaan' }, 400);
    })
    .post(
      '/preview',
      zValidator(
        'json',
        AdminPreviewPayloadSchema,
        zodErrorHook('Virheelliset kirjaimet tai keskuskirjain'),
      ),
      async (c) => {
        const body = c.req.valid('json');
        const letters = parseLetters(body.letters);
        const center = body.center.trim().toLowerCase();

        if (!letters || !center || !letters.includes(center)) {
          return c.json({ error: 'Virheelliset kirjaimet tai keskuskirjain' }, 400);
        }

        const { blockedWords, extraWords } = await getWordlistsConfig(db);
        const preview = computePuzzle(letters, center, blockedWords, extraWords);
        const variations = computeVariations(letters, blockedWords, extraWords).map((v) => ({
          ...v,
          is_active: v.center === center,
        }));

        return c.json(
          {
            letters,
            center,
            words: preview.words,
            max_score: preview.max_score,
            word_count: preview.hint_data.word_count,
            pangram_count: preview.hint_data.pangram_count,
            hint_data: preview.hint_data,
            variations,
          },
          200,
        );
      },
    )
    .route('/', createAdminBlockedRoutes(db));
}
