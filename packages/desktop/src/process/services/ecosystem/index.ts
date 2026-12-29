/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export { EcosystemRepository, ecosystemRepository } from './ecosystemRepository';
export {
  LIFEOS_MIGRATION_MARKER_KEY,
  migrateLifeOsJsonToSqlite,
  type LifeOsMigrationCounts,
  type LifeOsMigrationResult,
} from './lifeOsMigrationService';
export {
  MorningBriefingService,
  morningBriefingService,
  type CloseTheDayInput,
  type CloseTheDayResult,
  type GuardrailCheckItem,
  type MorningBriefingPayload,
  type WaitingApprovalItem,
} from './morningBriefingService';
export {
  HabitHealthService,
  habitHealthService,
  type AbstinenceTrackerRecord,
  type DailyCheckinInput,
  type LifeHealthDashboardPayload,
  type WeeklyMentorLetterContext,
} from './habitHealthService';
export {
  GrowthTrackerService,
  growthTrackerService,
  type AppProductReadinessSummary,
  type LocalGitCommitEntry,
  type LocalGitRepoSummary,
  type RoiAnalyticsPayload,
  type SocialChannelSummary,
  type SocialGrowthSummaryPayload,
} from './growthTrackerService';
export {
  FreelancePipelineService,
  freelancePipelineService,
  scoreFreelanceLead,
  type DraftProposalResult,
  type FreelancePipelineSummary,
  type FreelanceScoringProfile,
  type GreenZoneProposalWorkflowStatus,
} from './freelancePipelineService';
export {
  OnboardingService,
  onboardingService,
  toConnectorCredentialSummary,
  validateGoogleWorkspaceServices,
  validateSaveConnectorCredentialInput,
  type OnboardingServiceDeps,
} from './onboardingService';
export {
  BIOMETRICS_STATE_KEY,
  DEFAULT_LIFE_METRICS_POLL_MS,
  GYM_MENTOR_METRICS_FILENAME,
  GYM_MENTOR_STATE_KEY,
  HEALTH_METRICS_FILENAME,
  LIFE_METRICS_FILENAME,
  LifeMetricsSyncService,
  lifeMetricsSyncService,
  type GymMentorMetricsFilePayload,
  type HealthMetricsFilePayload,
  type LifeMetricsContentItemPayload,
  type LifeMetricsFilePayload,
  type LifeMetricsSyncError,
  type LifeMetricsSyncSummary,
  type LifeMetricsWindowPayload,
} from './lifeMetricsSyncService';
