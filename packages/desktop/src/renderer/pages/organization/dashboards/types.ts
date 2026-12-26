/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { OrgHomeDateRange } from '../home/types';

// ─── Phase 2 · Habits & Live Gym Sheet ──────────────────────────────────────

export type HabitRecord = {
  habitId: string;
  name: string;
  category: string;
  /** ISO date strings (YYYY-MM-DD) when the habit was completed. */
  completedDates: string[];
  targetPerWeek: number;
  updatedAt: string;
};

export type HabitWeeklyRow = {
  habitId: string;
  name: string;
  category: string;
  days: Array<{ date: string; label: string; completed: boolean }>;
  completedCount: number;
  targetPerWeek: number;
  streakDays: number;
};

export type HabitsDashboardSummary = {
  rows: HabitWeeklyRow[];
  todayDate: string;
  todayCompleted: number;
  todayTotal: number;
  todayPercent: number;
  weeklyTotals: Array<{ date: string; label: string; completed: number; total: number; percent: number }>;
  weekDates: string[];
};

export type GymSheetLinkConfig = {
  spreadsheetId: string;
  accountLabel?: string;
  sheetTabName: string;
  lastSyncedAt?: number;
  isOffline?: boolean;
  lastError?: string;
};

// ─── Phase 3 · Registered App Launcher & Cross-Device Sync ──────────────────

export type ProjectOpenMode = 'windows_app' | 'embedded_tab';

export type RegisteredDesktopApp = {
  appId: string;
  displayName: string;
  projectKeywords: string[];
  platform: 'windows';
  executableHint: string;
  installed: boolean;
  supportedActions: string[];
  webOrigin?: string;
};

export type AppLaunchRequest = {
  projectId: string;
  projectName: string;
  appId: string;
  action: 'open' | 'start_workout';
  source: 'button' | 'department_head';
};

export type AppLaunchResult = {
  ok: boolean;
  code: 'launched' | 'missing_app' | 'disallowed_action' | 'unregistered_app' | 'scope_mismatch';
  message: string;
  appId?: string;
  action?: string;
};

export type SyncRecord = {
  syncId: string;
  payloadHash: string;
  updatedAt: number;
  deviceId: string;
  deleted?: boolean;
  summary: string;
};

export type SyncConflictRecord = {
  syncId: string;
  local: SyncRecord;
  remote: SyncRecord;
  detectedAt: number;
  resolution?: 'keep_local' | 'keep_remote' | 'pending';
};

export type SyncReconcileResult = {
  merged: SyncRecord[];
  addedFromRemote: number;
  addedFromLocal: number;
  conflicts: SyncConflictRecord[];
};

// ─── Phase 4 · YouTube & Social Channel Analytics ───────────────────────────

export type SocialPlatform = 'youtube' | 'x' | 'instagram' | 'facebook' | 'linkedin';

export type SocialRankingMetric = 'views' | 'watchHours' | 'subscriberDelta';

export type SocialChannelSnapshot = {
  channelId: string;
  accountId: string;
  platform: SocialPlatform;
  channelName: string;
  windowDays: number;
  views: number | null;
  watchHours: number | null;
  subscriberDelta: number | null;
  topContentTitle?: string;
  topContentViews?: number | null;
  lastRefreshedAt: number;
  revoked?: boolean;
};

export type RankedSocialChannel = SocialChannelSnapshot & {
  rank: number;
  rankingMetric: SocialRankingMetric;
  rankingValue: number | null;
  missingMetrics: SocialRankingMetric[];
  recommendation: string;
};

export type SocialComparisonResult = {
  windowDays: number;
  rankingMetric: SocialRankingMetric;
  ranked: RankedSocialChannel[];
  totals: { views: number; watchHours: number; subscriberDelta: number; channelsCount: number };
};

// ─── Phase 5 · Freelancing Inbox & Activity Feed ────────────────────────────

export type FreelancePlatform = 'upwork' | 'fiverr' | 'email' | 'direct';

export type FreelanceMessageItem = {
  id: string;
  threadId: string;
  platform: FreelancePlatform;
  accountLabel: string;
  senderName: string;
  subject: string;
  snippet: string;
  kind: 'inquiry' | 'reply';
  sourceUrl?: string;
  timestamp: number;
  read: boolean;
  dismissed: boolean;
  dedupeKey: string;
};

export type InboxFilter = 'all' | 'unread' | 'inquiry' | 'reply';

// ─── Phase 6 · Structured Department-Head Dashboard Editor ──────────────────

export type DashboardPanelId = 'connections' | 'workouts' | 'habits' | 'cost' | 'chats' | 'sync';

export type DashboardLayoutConfig = {
  scopeKey: string;
  scopeType: 'personal' | 'shared_department';
  panelOrder: DashboardPanelId[];
  hiddenPanels: DashboardPanelId[];
  chartRange: OrgHomeDateRange;
  chatFilter: string;
  updatedAt: number;
  updatedBy: 'user' | 'department_head';
};

export type DashboardEditCommand =
  | { type: 'reorder_panels'; panelOrder: DashboardPanelId[] }
  | { type: 'toggle_section'; panelId: DashboardPanelId; visible: boolean }
  | { type: 'set_chart_range'; range: OrgHomeDateRange }
  | { type: 'set_chat_filter'; query: string };

export type DashboardEditHistoryEntry = {
  id: string;
  command: DashboardEditCommand;
  actor: 'user' | 'department_head';
  summary: string;
  timestamp: number;
  applied: boolean;
  reason?: string;
};

export type DashboardEditResult = {
  ok: boolean;
  layout: DashboardLayoutConfig;
  historyEntry: DashboardEditHistoryEntry;
  error?: string;
};

// ─── Phase 7 · Optional Embedded App Tab ────────────────────────────────────

export type EmbeddedAppTabState = {
  open: boolean;
  appId: string;
  title: string;
  origin: string;
  projectId: string;
};
