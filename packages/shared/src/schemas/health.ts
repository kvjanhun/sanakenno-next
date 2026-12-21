import { z } from 'zod';
import { CALVER_REGEX } from '../version-history.js';

export const HealthResponseSchema = z.object({
  status: z.literal('ok'),
  engine: z.enum(['kysely-sqlite', 'kysely-libsql']),
  version: z.string().regex(CALVER_REGEX),
  total_puzzles: z.number().int().nonnegative(),
  days_remaining: z.number().int().nonnegative(),
  timezone: z.literal('Europe/Helsinki'),
});

export type HealthResponse = z.infer<typeof HealthResponseSchema>;
