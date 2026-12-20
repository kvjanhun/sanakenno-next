import { z } from 'zod';

export const WordDecisionSchema = z.enum(['accepted', 'rejected']);
export type WordDecision = z.infer<typeof WordDecisionSchema>;

export const AdminWordReviewNextQuerySchema = z
  .object({
    sort: z.enum(['count', 'days']).optional(),
    skip: z.string().optional(),
  })
  .optional();

export const AdminWordReviewCandidateSchema = z.object({
  word: z.string(),
  total_count: z.number(),
  days_count: z.number(),
  first_seen: z.string(),
  last_seen: z.string(),
  affected_puzzles: z.number(),
  is_likely_inflection: z.boolean(),
});
export type AdminWordReviewCandidate = z.infer<typeof AdminWordReviewCandidateSchema>;

export const AdminWordReviewNextResponseSchema = z.object({
  candidate: AdminWordReviewCandidateSchema.nullable(),
  remaining_count: z.number(),
});
export type AdminWordReviewNextResponse = z.infer<typeof AdminWordReviewNextResponseSchema>;

export const AdminWordReviewDecisionPayloadSchema = z.object({
  word: z.string().trim().min(1),
  decision: WordDecisionSchema,
});
export type AdminWordReviewDecisionPayload = z.infer<typeof AdminWordReviewDecisionPayloadSchema>;

export const AdminWordReviewDecisionResponseSchema = z.object({
  word: z.string(),
  decision: WordDecisionSchema,
  affected_puzzles: z.number(),
});
export type AdminWordReviewDecisionResponse = z.infer<typeof AdminWordReviewDecisionResponseSchema>;

export const AdminWordReviewListQuerySchema = z
  .object({
    decision: WordDecisionSchema.optional(),
  })
  .optional();

export const AdminWordReviewDecisionItemSchema = z.object({
  word: z.string(),
  decision: WordDecisionSchema,
  decided_at: z.string(),
});
export type AdminWordReviewDecisionItem = z.infer<typeof AdminWordReviewDecisionItemSchema>;

export const AdminWordReviewListResponseSchema = z.object({
  decisions: z.array(AdminWordReviewDecisionItemSchema),
});
export type AdminWordReviewListResponse = z.infer<typeof AdminWordReviewListResponseSchema>;
