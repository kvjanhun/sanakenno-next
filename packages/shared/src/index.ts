export {
  AdminLoginPayloadSchema,
  AdminChangePasswordPayloadSchema,
  AdminPuzzleSavePayloadSchema,
  AdminPuzzleSwapPayloadSchema,
  AdminPuzzleCenterPayloadSchema,
  AdminPreviewPayloadSchema,
  AdminBlockWordPayloadSchema,
  AdminSuggestionRejectionPayloadSchema,
  AdminVariationsQuerySchema,
  AdminScheduleQuerySchema,
  AdminCombinationsQuerySchema,
  AdminSuggestionQuerySchema,
  AdminAchievementsQuerySchema,
  AdminFailedGuessesQuerySchema,
  AdminWordFindsQuerySchema,
  type AdminLoginPayload,
  type AdminChangePasswordPayload,
  type AdminPuzzleSavePayload,
  type AdminPuzzleSwapPayload,
  type AdminPuzzleCenterPayload,
  type AdminPreviewPayload,
  type AdminBlockWordPayload,
  type PangramQualityGrade,
  type SuggestionQualityGrade,
  type AdminCombinationVariation,
  type VariationData,
  type AdminCombinationItem,
  type AdminSuggestionOverlap,
  type AdminSuggestionResponse,
  type AdminSuggestionRejection,
  type AdminSuggestionRejectionPayload,
  type AdminAchievementsResponse,
  type AdminFailedGuessesResponse,
  type AdminWordFindsResponse,
} from './schemas/admin.js';
export { HealthResponseSchema, type HealthResponse } from './schemas/health.js';
export {
  PuzzleResponseSchema,
  PuzzleWordsResponseSchema,
  ArchiveResponseSchema,
  PuzzleDateQuerySchema,
  ArchiveQuerySchema,
  type PuzzleResponse,
  type PuzzleWordsResponse,
  type ArchiveEntry,
  type ArchiveResponse,
} from './schemas/puzzle.js';
export {
  HintDataSchema,
  StatsRecordSchema,
  PlayerStatsSchema,
  PuzzleStateSchema,
} from './schemas/domain.js';
export {
  TransferCreatePayloadSchema,
  TransferUsePayloadSchema,
  SyncProgressPayloadSchema,
  SyncPreferencesPayloadSchema,
  AchievementPayloadSchema,
  FailedGuessPayloadSchema,
  WordFindPayloadSchema,
  type PlayerAuthInitResponse,
  type PlayerAuthRotateResponse,
  type PlayerMeResponse,
  type TransferCreatePayload,
  type TransferTicketResponse,
  type TransferUsePayload,
  type TransferUseResponse,
  type AchievementPayload,
  type FailedGuessPayload,
  type WordFindPayload,
} from './schemas/player-sync.js';

export {
  RANKS,
  RANK_NAMES,
  type RankName,
  NO_HINT_MILESTONES,
  scoreWord,
  isPangram,
  recalcScore,
  rankForScore,
  rankThresholds,
  noHintMilestoneStates,
  progressToNextRank,
  colorizeWord,
  toColumns,
  type Rank,
  type NoHintMilestone,
  type NoHintMilestoneState,
} from './scoring.js';

export {
  deriveHintData,
  getTopPairs,
  getTopSuffixes,
  compareFinnishAlphabetically,
  matchSuffix,
  type HintData,
  type HintPangramDetail,
  type PairEntry,
  type PangramStats,
  type SuffixEntry,
  type HintMatrix,
  type DerivedHintData,
} from './hint-data.js';

export {
  STATS_STORAGE_KEY,
  rankIndex,
  updateStatsRecord,
  bestNoHintScoreForRecord,
  computeStreak,
  computeLifetimeStats,
  computeLifetimeNoHintStats,
  getHelsinkiDateString,
  computeRankDistribution,
  computeAverageCompletion,
  emptyStats,
  isDailyRecord,
  mergeIsDaily,
  type StatsRecord,
  type PlayerStats,
  type LifetimeStats,
  type LifetimeNoHintStats,
} from './stats.js';

export { buildShareText } from './share-text.js';
export { buildKotusUrl, getCanonicalLemma } from './kotus.js';
export { isLikelyInflectedGuess, wordCountDifficultyLabel } from './inflection-hint.js';

export {
  AUTH_TOKEN_STORAGE_KEY,
  DEFAULT_THEME_ID,
  THEME_IDS,
  type SyncPuzzleState,
  type SyncProgressPayload,
  type SyncPayload,
  type PlayerPreferences,
  type ThemeId,
  type ThemePreference,
} from './auth-types.js';

export {
  getHoneycombCenterOverlayStops,
  getHoneycombCenterOverlayVariant,
  type HoneycombCenterOverlayVariant,
  type HoneycombCenterOverlayStop,
} from './honeycomb-theme.js';

export {
  deriveStatsRecordFromState,
  mergeStatsRecord,
  mergePuzzleState,
  isStatsRecordBetterThanServer,
  isPuzzleStateBetterThanServer,
  type CanonicalPuzzleState,
  type PuzzleMetaForStats,
} from './sync-merge.js';

export {
  ACHIEVEMENT_DEFINITIONS,
  ACHIEVEMENT_TIER_NAMES,
  evaluateAchievements,
  type AchievementId,
  type AchievementTier,
  type AchievementTierKey,
  type AchievementTierName,
  type AchievementDefinition,
  type PlayerAchievementProgress,
} from './achievements.js';
