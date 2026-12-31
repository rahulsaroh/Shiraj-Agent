/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { LifeCockpitState } from './lifeCockpitTypes';

export type LifeOsIpcResult<T> = { success: true; data: T } | { success: false; error: string };

// ─── App Registry & Deep-Link Launching ──────────────────────────────────────

export type LifeOsAppPlatform = 'windows' | 'android' | 'ios' | 'web';

export type LifeOsAppEntry = {
  appId: string;
  name: string;
  departmentId?: string;
  projectId?: string;
  platforms: LifeOsAppPlatform[];
  /** Absolute path to the Windows executable when built. */
  windowsExePath?: string;
  /** Custom URI scheme prefix, e.g. "gymmentor://". */
  uriScheme?: string;
  /** Fallback embedded web/PWA URL. */
  webUrl?: string;
  /** Google Drive folder ID or Sheets spreadsheet ID backing this app. */
  driveFolderId?: string;
  spreadsheetId?: string;
  /** Allowed action slugs that can be triggered via voice or UI. */
  allowedActions: string[];
  updatedAt: string;
};

export type LifeOsAppLaunchRequest = {
  appId: string;
  action?: string;
  mode?: 'auto' | 'windows_app' | 'uri_scheme' | 'embedded_tab';
  source?: 'ui' | 'jarvis' | 'mentor' | 'routine';
};

export type LifeOsAppLaunchResult = {
  ok: boolean;
  appId: string;
  launchedVia?: 'windows_exe' | 'uri_scheme' | 'embedded_tab';
  target?: string;
  message: string;
};

// ─── Shared Google Drive / Sheets Sync (SyncSchemaV2) ────────────────────────

export type LifeOsSyncSource = 'aionui' | 'windows_app' | 'mobile_app' | 'remote';

export type LifeOsSyncRecord<T = Record<string, unknown>> = {
  syncId: string;
  appId: string;
  kind: string;
  updatedAt: string;
  source: LifeOsSyncSource;
  version: number;
  deleted?: boolean;
  payload: T;
};

export type LifeOsSyncConflict = {
  syncId: string;
  appId: string;
  kind: string;
  local: LifeOsSyncRecord;
  remote: LifeOsSyncRecord;
  detectedAt: string;
  resolution: 'pending' | 'keep_local' | 'keep_remote';
};

export type LifeOsSyncQueueItem = {
  id: string;
  record: LifeOsSyncRecord;
  queuedAt: string;
  attempts: number;
  lastError?: string;
};

export type LifeOsSyncState = {
  connected: boolean;
  driveFolderId?: string;
  lastSyncedAt?: string;
  recordCount: number;
  queuedWrites: number;
  pendingConflicts: number;
};

export type LifeOsSyncResult = {
  mergedCount: number;
  pushedCount: number;
  pulledCount: number;
  conflicts: LifeOsSyncConflict[];
  lastSyncedAt: string;
};

// ─── Habits, Routines & Daily Briefings ──────────────────────────────────────

export type LifeOsHabitDefinition = {
  habitId: string;
  name: string;
  appId?: string;
  cadence: 'daily' | 'weekdays' | 'weekends' | 'weekly';
  targetLabel?: string;
  active: boolean;
};

export type LifeOsHabitLog = {
  syncId: string;
  habitId: string;
  date: string;
  completed: boolean;
  value?: number;
  unit?: string;
  notes?: string;
  source: LifeOsSyncSource;
  updatedAt: string;
};

export type LifeOsMetricSnapshot = {
  appId: string;
  date: string;
  label: string;
  value: number;
  unit?: string;
  source: LifeOsSyncSource;
  updatedAt: string;
};

export type LifeOsBriefing = {
  kind: 'morning' | 'night';
  date: string;
  generatedAt: string;
  headline: string;
  metrics: LifeOsMetricSnapshot[];
  completedHabits: LifeOsHabitDefinition[];
  missedHabits: LifeOsHabitDefinition[];
  activeAppCount: number;
  activeChannelCount: number;
  activeOkrCount: number;
  spokenSummary: string;
};

export type LifeOsRoutineCheckIn = {
  date: string;
  habitId: string;
  habitName: string;
  prompt: string;
  completed: boolean;
  value?: number;
  unit?: string;
};

// ─── Root Mentor Cross-Department Aggregator ─────────────────────────────────

export type LifeOsDepartmentKind = 'apps' | 'youtube' | 'social' | 'freelance' | 'habits' | 'mentor' | 'other';

export type LifeOsDepartmentSummary = {
  id: string;
  name: string;
  kind: LifeOsDepartmentKind;
  projectCount: number;
  activeProjects: string[];
  status: 'active' | 'paused' | 'planning';
};

export type LifeOsMentorSnapshot = {
  generatedAt: string;
  totalDepartments: number;
  totalApps: number;
  totalYoutubeChannels: number;
  totalSocialAccounts: number;
  habitCompletionTodayPct: number;
  activeOkrs: number;
  avgOkrProgressPct: number;
  netRoi: number;
  totalRevenue: number;
  totalCost: number;
  pendingConflicts: number;
  departments: LifeOsDepartmentSummary[];
  highlights: string[];
};

// ─── 2027 OKRs, YouTube Content Pipeline & ROI Ledger ────────────────────────

export type LifeOsOkr = {
  id: string;
  quarter: string;
  departmentId?: string;
  title: string;
  metric: string;
  current: number;
  target: number;
  unit?: string;
  updatedAt: string;
};

export type LifeOsContentStage = 'idea' | 'script' | 'thumbnail' | 'scheduled' | 'published';

export type LifeOsContentItem = {
  id: string;
  channelName: string;
  title: string;
  stage: LifeOsContentStage;
  scheduledDate?: string;
  url?: string;
  views?: number;
  updatedAt: string;
};

export type LifeOsRoiEntry = {
  id: string;
  departmentId?: string;
  projectId?: string;
  label: string;
  kind: 'revenue' | 'cost';
  amount: number;
  currency: string;
  date: string;
  notes?: string;
};

export type LifeOsRoiSummary = {
  totalRevenue: number;
  totalCost: number;
  netProfit: number;
  byProject: Array<{
    key: string;
    label: string;
    revenue: number;
    cost: number;
    net: number;
  }>;
};

// ─── Persisted Store Shape ───────────────────────────────────────────────────

export type LifeOsStoreData = {
  version: 1;
  driveFolderId?: string;
  lastSyncedAt?: string;
  apps: LifeOsAppEntry[];
  habits: LifeOsHabitDefinition[];
  habitLogs: LifeOsHabitLog[];
  metrics: LifeOsMetricSnapshot[];
  syncRecords: LifeOsSyncRecord[];
  conflicts: LifeOsSyncConflict[];
  offlineQueue: LifeOsSyncQueueItem[];
  departments: LifeOsDepartmentSummary[];
  okrs: LifeOsOkr[];
  contentPipeline: LifeOsContentItem[];
  roiLedger: LifeOsRoiEntry[];
  /** Optional Life OS v2 cockpit state persisted alongside legacy LifeOS data. */
  cockpitState?: LifeCockpitState;
};
