/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export type EcoIpcResult<T> = { success: true; data: T } | { success: false; error: string };

export type EcoHorizon = 'today' | 'week' | 'month' | 'year_2027';

export type ExecutionOwner = 'human' | 'ai' | 'shared';

export type OrgDepartmentKind = 'apps' | 'youtube' | 'social' | 'freelance' | 'life' | 'mentor' | 'general';

export type AutonomyPolicy = 'approval_required' | 'auto_after_verified';

export type ConnectorHealthStatus = 'live' | 'cached_stale' | 'unconnected' | 'auth_required' | 'degraded' | 'offline';

export type ConnectorCircuitState = 'closed' | 'open' | 'half_open' | 'auth_required';

export type ConnectorStatusSummary = {
  connectorId: string;
  connectorType: string;
  label: string;
  status: ConnectorHealthStatus;
  circuitState: ConnectorCircuitState;
  lastSyncedAt: number | null;
  lastError: string | null;
  consecutiveFailures: number;
  cooldownUntil: number | null;
  quotaUsed: number;
  quotaLimit: number | null;
  recordCount: number;
  updatedAt: number;
};

// ─── Morning Briefing & Overnight Radial Clock ──────────────────────────────

export type OvernightClockSegmentStatus = 'auto_completed' | 'waiting_approval' | 'alert' | 'scheduled' | 'failed';

export type OvernightClockSegment = {
  id: string;
  departmentId: string | null;
  departmentName: string;
  agentName: string;
  category: 'social' | 'youtube' | 'apps' | 'freelance' | 'life' | 'background';
  title: string;
  status: OvernightClockSegmentStatus;
  startedAt: number;
  endedAt: number | null;
  runId: string | null;
  artifactPath: string | null;
  costUsd: number;
};

export type MorningBriefingSnapshot = {
  id: string;
  dateKey: string;
  kind: 'morning' | 'night';
  sleepWindowStart: number;
  sleepWindowEnd: number;
  verdictHeadline: string;
  verdictSubtext: string;
  autoActionsCount: number;
  waitingApprovalsCount: number;
  alertsCount: number;
  overnightSpendUsd: number;
  nightlyBudgetUsd: number;
  clockSegments: OvernightClockSegment[];
  aiPlanTaskIds: string[];
  humanPlanTaskIds: string[];
  morningEnergyPct: number | null;
  yesterdayGymMinutes: number;
  yesterdaySteps: number;
  yesterdayHabitsCompleted: number;
  yesterdayHabitsTotal: number;
  yesterdayMoodScore: number | null;
  spokenSummary: string;
  acknowledgedAt: number | null;
  createdAt: number;
  updatedAt: number;
};

// ─── Habits, Health, Workouts & Steps (Life Department) ─────────────────────

export type EcoHabitCadence = 'daily' | 'weekdays' | 'weekends' | 'weekly' | 'monthly' | 'quarterly' | 'yearly';

export type EcoHabit = {
  id: string;
  departmentId: string | null;
  projectId: string | null;
  goalId: string | null;
  appId: string | null;
  externalSheetId: string | null;
  name: string;
  category: string;
  cadence: EcoHabitCadence;
  targetValue: number | null;
  targetUnit: string | null;
  targetPerWeek: number;
  active: boolean;
  colorToken: string | null;
  createdAt: number;
  updatedAt: number;
};

export type EcoHabitLog = {
  id: string;
  habitId: string;
  dateKey: string;
  completed: boolean;
  value: number | null;
  unit: string | null;
  notes: string | null;
  source: string;
  syncId: string;
  updatedAt: number;
};

export type EcoHealthDailyLog = {
  dateKey: string;
  exerciseMinutes: number;
  steps: number;
  activeCalories: number;
  sleepHours: number | null;
  restingHr?: number | null;
  hrvMs?: number | null;
  weightKg?: number | null;
  bodyFatPct?: number | null;
  waterGlasses: number;
  moodScore: number | null;
  energyScore: number | null;
  stressScore: number | null;
  emotionTags: string[];
  journalNote: string | null;
  source: string;
  syncId: string;
  updatedAt: number;
};

export type EcoWorkout = {
  id: string;
  syncId: string;
  workoutSyncId: string;
  dateKey: string;
  startTime: string | null;
  workoutName: string;
  kind: 'strength' | 'cardio' | 'mobility' | 'other';
  durationMinutes: number;
  exerciseName: string | null;
  setNumber: number | null;
  setType: string | null;
  weight: number | null;
  unit: 'kg' | 'lbs';
  reps: number | null;
  rpe: number | null;
  rir: number | null;
  isPr: boolean;
  distanceKm: number | null;
  calories: number | null;
  avgHr: number | null;
  peakHr: number | null;
  notes: string | null;
  source: string;
  updatedAt: number;
};

export type EcoStepsDaily = {
  dateKey: string;
  steps: number;
  goalSteps: number;
  distanceKm: number;
  activeMinutes: number;
  calories: number;
  hourlySteps: number[];
  sourceDevice: string;
  syncId: string;
  updatedAt: number;
};

// ─── Social & YouTube Multi-Channel Growth ──────────────────────────────────

export type EcoSocialPlatform = 'youtube' | 'instagram' | 'facebook' | 'x' | 'linkedin';

export type EcoSocialChannel = {
  id: string;
  departmentId: string | null;
  projectId: string | null;
  platform: EcoSocialPlatform;
  accountId: string;
  handle: string | null;
  displayName: string;
  status: ConnectorHealthStatus;
  autonomyPolicy: AutonomyPolicy;
  lastSyncedAt: number | null;
  createdAt: number;
  updatedAt: number;
};

export type EcoSocialMetricSnapshot = {
  id: string;
  channelId: string;
  dateKey: string;
  windowDays: number;
  videosPosted: number;
  views: number;
  watchHours: number;
  likes: number;
  comments: number;
  unrepliedComments?: number | null;
  shares: number;
  subscribersTotal: number;
  subscriberDelta: number;
  velocityScore: number;
  topContentTitle: string | null;
  topContentViews: number | null;
  analyticsAsOf: string | null;
  recordedAt: number;
};

export type EcoContentFormat = 'long_video' | 'short' | 'reel' | 'carousel' | 'post';

export type EcoContentStage = 'idea' | 'script' | 'producing' | 'thumbnail' | 'scheduled' | 'published';

export type EcoContentItem = {
  id: string;
  channelId: string | null;
  channelName: string;
  projectId: string | null;
  platform: EcoSocialPlatform;
  format: EcoContentFormat;
  title: string;
  stage: EcoContentStage;
  scriptPath: string | null;
  artifactPath: string | null;
  scheduledAt: number | null;
  publishedAt: number | null;
  publishRecordId: string | null;
  postUrl: string | null;
  views: number;
  comments: number;
  autoGenerated: boolean;
  autonomyPolicy: AutonomyPolicy;
  updatedAt: number;
};

// ─── App & Website Development Tracker ──────────────────────────────────────

export type EcoAppProductKind = 'mobile_app' | 'desktop_app' | 'website' | 'saas';

export type EcoAppProductStatus = 'building' | 'beta' | 'launched' | 'active' | 'paused';

export type EcoAppProduct = {
  id: string;
  projectId: string | null;
  departmentId: string | null;
  appId: string;
  name: string;
  kind: EcoAppProductKind;
  platforms: string[];
  status: EcoAppProductStatus;
  activeVersion: string | null;
  isFeaturedActive: boolean;
  exePath: string | null;
  uriScheme: string | null;
  webUrl: string | null;
  repoUrl: string | null;
  driveFolderId: string | null;
  spreadsheetId: string | null;
  allowedActions: string[];
  updatedAt: number;
};

export type EcoAppMetricSnapshot = {
  id: string;
  productId: string;
  dateKey: string;
  downloadsTotal: number;
  downloadsDelta: number;
  activeUsers: number;
  featuresAddedCount: number;
  bugsOpenCount: number;
  revenueUsd: number;
  recordedAt: number;
};

export type EcoLaunchCheckCategory = 'features' | 'qa' | 'store' | 'analytics' | 'marketing' | 'infra';

export type EcoAppLaunchCheck = {
  id: string;
  productId: string;
  category: EcoLaunchCheckCategory;
  label: string;
  weight: number;
  completed: boolean;
  evidenceUrl: string | null;
  updatedAt: number;
};

// ─── Freelance / Upwork / Freelancer Green-Zone CRM ─────────────────────────

export type EcoFreelancePlatform =
  | 'upwork'
  | 'freelancer'
  | 'fiverr'
  | 'peopleperhour'
  | 'contra'
  | 'linkedin'
  | 'email'
  | 'direct';

export type EcoFreelanceLeadStage =
  | 'lead'
  | 'qualified'
  | 'proposal_drafted'
  | 'bid_sent'
  | 'interview'
  | 'won'
  | 'lost';

export type EcoFreelanceContact = {
  id: string;
  name: string;
  company: string | null;
  platform: EcoFreelancePlatform;
  profileUrl: string | null;
  email: string | null;
  tags: string[];
  notes: string | null;
  lastContactAt: number | null;
  createdAt: number;
  updatedAt: number;
};

export type EcoFreelanceLead = {
  id: string;
  contactId: string | null;
  projectId: string | null;
  platform: EcoFreelancePlatform;
  title: string;
  budgetMin: number | null;
  budgetMax: number | null;
  currency: string;
  stage: EcoFreelanceLeadStage;
  matchScore: number | null;
  sourceUrl: string | null;
  unreadMessagesCount: number;
  nextFollowupAt: number | null;
  dedupeKey: string | null;
  updatedAt: number;
};

export type EcoFreelanceProposalStatus =
  | 'draft'
  | 'approved'
  | 'submitted'
  | 'viewed'
  | 'shortlisted'
  | 'accepted'
  | 'rejected';

export type EcoFreelanceProposal = {
  id: string;
  leadId: string;
  version: number;
  bidAmount: number | null;
  currency: string;
  coverLetterMd: string;
  draftedBy: ExecutionOwner;
  status: EcoFreelanceProposalStatus;
  submittedAt: number | null;
  updatedAt: number;
};

// ─── ROI & SQLite Cost Budgets ──────────────────────────────────────────────

export type EcoRoiEntry = {
  id: string;
  departmentId: string | null;
  projectId: string | null;
  label: string;
  kind: 'revenue' | 'cost';
  amount: number;
  currency: string;
  dateKey: string;
  notes: string | null;
  createdAt: number;
};

export type OrgCostBudgetScope = 'run' | 'nightly' | 'team_daily' | 'department_monthly' | 'org_daily';

export type OrgCostBudget = {
  id: string;
  scopeType: OrgCostBudgetScope;
  scopeId: string;
  amountUsd: number;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
};

export type OrgCostLedgerEntry = {
  id: string;
  runId: string;
  agentRole: string;
  provider: string;
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
  estimatedCostUsd: number | null;
  createdAt: number;
};

// ─── Google Sheets Sync Bindings, Companion Devices & Durable Job Queue ─────

export type EcoSheetAdapterKind = 'gym_mentor_v2' | 'habit_tracker_matrix' | 'habit_flow' | 'generic_table_v1';

export type EcoSheetSyncDirection = 'pull_only' | 'two_way';

export type EcoSheetConflictPolicy = 'ask' | 'sheet_wins' | 'pc_wins';

export type EcoSheetSyncBinding = {
  id: string;
  appId: string;
  label: string;
  adapterKind: EcoSheetAdapterKind;
  spreadsheetId: string;
  driveFolderId: string | null;
  sheetTabName: string | null;
  departmentId: string | null;
  goalId: string | null;
  columnMapping: Record<string, string>;
  direction: EcoSheetSyncDirection;
  conflictPolicy: EcoSheetConflictPolicy;
  cadenceMinutes: number;
  headRevisionId: string | null;
  lastSyncedAt: number | null;
  lastStatus: ConnectorHealthStatus;
  lastError: string | null;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
};

export type EcoCompanionDevice = {
  id: string;
  deviceId: string;
  appId: string;
  name: string;
  platform: 'android' | 'ios' | 'wearos' | 'watchos' | 'pwa' | 'other';
  transport: 'tailscale' | 'lan' | 'sheets' | 'telegram';
  scopes: string[];
  tokenHash: string | null;
  lastSeenAt: number | null;
  revokedAt: number | null;
  createdAt: number;
  updatedAt: number;
};

export type EcoCompanionEvent = {
  eventId: string;
  deviceId: string;
  appId: string;
  entityType:
    | 'workout_set'
    | 'habit_log'
    | 'health_metric'
    | 'mood_log'
    | 'task_complete'
    | 'task_create'
    | 'jarvis_note';
  entityId: string;
  op: 'upsert' | 'delete';
  sourceDevice: string;
  payload: Record<string, unknown>;
  receivedAt: number;
  processedAt: number | null;
};

export type OrgJobQueueStatus =
  | 'queued'
  | 'running'
  | 'retry_wait'
  | 'completed'
  | 'failed'
  | 'dead_letter'
  | 'cancelled';

export type OrgJobQueueCategory = 'autonomous_safe' | 'approval_required';

export type OrgJobQueueItem = {
  id: string;
  idempotencyKey: string;
  sourceType: 'cron' | 'recurring_task' | 'connector_sync' | 'briefing' | 'manual';
  sourceId: string;
  name: string;
  departmentId: string | null;
  projectId: string | null;
  teamId: string | null;
  directive: string;
  timezone: string | null;
  category: OrgJobQueueCategory;
  autonomyPolicy: AutonomyPolicy;
  status: OrgJobQueueStatus;
  attempt: number;
  maxAttempts: number;
  sideEffectPossible: boolean;
  scheduledAt: number;
  nextAttemptAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  runId: string | null;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
};

// ─── Aggregated Ecosystem Overview Snapshot ─────────────────────────────────

export type EcoOverviewSnapshot = {
  generatedAt: number;
  dateKey: string;
  pauseAll: boolean;
  habitsCount: number;
  habitsCompletedToday: number;
  stepsToday: number;
  workoutsCount7d: number;
  socialChannelsCount: number;
  contentItemsCount: number;
  appProductsCount: number;
  freelanceLeadsActiveCount: number;
  freelanceDraftProposalsCount: number;
  sheetBindingsCount: number;
  companionDevicesCount: number;
  queuedJobsCount: number;
  deadLetterJobsCount: number;
  dailySpendUsd: number;
  nightlyBudgetUsd: number;
  connectors: ConnectorStatusSummary[];
};

/** Read-only observations for one local day. A missing observation is distinct from false. */
export type DailyCompanions = {
  dateKey: string;
  habitSource: 'bridge' | 'vault' | 'sync' | null;
  habits: { habitId: string; name: string; completedToday: boolean | null }[];
  gymPlan: { name: string; savedAt: string; exercises: string[]; live: boolean } | null;
  gymLogs: string[];
  gymUpdatedAt: string | null;
};
