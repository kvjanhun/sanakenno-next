import { z } from 'zod';
import { MAX_WORD_LENGTH } from '../finnish.js';
import { RANK_NAMES } from '../scoring.js';
import {
  PlayerPreferencesSchema,
  PlayerStatsSchema,
  PuzzleStateSchema,
  StatsRecordSchema,
  SyncPayloadSchema,
} from './domain.js';

export const SyncPuzzleStateSchema = PuzzleStateSchema;

export const PlayerAuthInitResponseSchema = z.object({
  player_key: z.string().min(1),
  token: z.string().min(1),
  player_id: z.number().int().positive(),
});

export type PlayerAuthInitResponse = z.infer<typeof PlayerAuthInitResponseSchema>;

export const PlayerAuthRotateResponseSchema = z.object({
  player_key: z.string().min(1),
});

export type PlayerAuthRotateResponse = z.infer<typeof PlayerAuthRotateResponseSchema>;

export const PlayerMeResponseSchema = z.object({
  player_id: z.number().int().positive(),
  session_count: z.number().int().nonnegative().default(1),
});

export type PlayerMeResponse = z.infer<typeof PlayerMeResponseSchema>;

export const TransferCreatePayloadSchema = z.object({
  email: z.string().trim().min(1).email(),
  player_key: z.string().trim().min(1).optional(),
});

export type TransferCreatePayload = z.infer<typeof TransferCreatePayloadSchema>;

export const TransferTicketResponseSchema = z.object({
  ticket: z.string().min(1),
  code: z.string().min(1),
  expires_at: z.string().min(1),
});

export type TransferTicketResponse = z.infer<typeof TransferTicketResponseSchema>;

export const TransferUsePayloadSchema = z.object({
  token: z.string().trim().min(1),
  stats: PlayerStatsSchema.optional(),
  puzzle_states: z.array(PuzzleStateSchema).max(5000).optional(),
});

export type TransferUsePayload = z.infer<typeof TransferUsePayloadSchema>;

export const TransferUseResponseSchema = SyncPayloadSchema.extend({
  token: z.string().min(1),
  player_id: z.number().int().positive(),
  session_count: z.number().int().positive(),
});

export type TransferUseResponse = z.infer<typeof TransferUseResponseSchema>;

export const SyncProgressPayloadSchema = z.object({
  puzzle_number: z.number().int().nonnegative(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  found_words: z.array(z.string().max(MAX_WORD_LENGTH)).max(2000),
  score: z.number().int().nonnegative(),
  hints_unlocked: z.array(z.string()).max(20),
  started_at: z.number().int().nonnegative().optional().default(0),
  total_paused_ms: z.number().int().nonnegative().optional().default(0),
  score_before_hints: z.number().int().nonnegative().nullable(),
  revealed: z.boolean().optional().default(false),
  max_score: z.number().int().nonnegative(),
  best_no_hint_score: z.number().int().nonnegative().optional(),
  is_daily: z.boolean().optional(),
  played_at_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  elapsed_ms: z.number().int().nonnegative().optional(),
});

export const SyncProgressResponseSchema = z.object({
  status: z.literal('synced'),
  state: PuzzleStateSchema.optional(),
  stats_record: StatsRecordSchema.optional(),
});

export type SyncProgressResponse = z.infer<typeof SyncProgressResponseSchema>;

export const SyncPreferencesPayloadSchema = PlayerPreferencesSchema;

export const AchievementPayloadSchema = z.object({
  puzzle_number: z.number().int().nonnegative(),
  rank: z.enum(RANK_NAMES),
  score: z.number().int().nonnegative(),
  max_score: z.number().int().nonnegative(),
  words_found: z.number().int().nonnegative(),
  elapsed_ms: z.number().int().nonnegative().optional(),
  session_id: z.string().optional(),
});

export type AchievementPayload = z.infer<typeof AchievementPayloadSchema>;

export const FailedGuessPayloadSchema = z.object({
  word: z.string().min(1).max(MAX_WORD_LENGTH),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export type FailedGuessPayload = z.infer<typeof FailedGuessPayloadSchema>;

export const WordFindPayloadSchema = z.object({
  word: z.string().min(1).max(MAX_WORD_LENGTH),
  puzzle_number: z.number().int().nonnegative(),
});

export type WordFindPayload = z.infer<typeof WordFindPayloadSchema>;
