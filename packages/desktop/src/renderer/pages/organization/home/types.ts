/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export type OrgHomeTab = 'departments' | 'active';

export type OrgHomeDateRange = '7d' | '30d' | '90d' | 'all';

export type OrgHomeRoute =
  | { level: 'home'; tab: OrgHomeTab }
  | { level: 'department'; departmentId: string }
  | { level: 'project'; departmentId: string; projectId: string; focusPanel?: string };

export type OrgHomePinKind = 'project' | 'panel';

export type OrgHomePin = {
  id: string;
  kind: OrgHomePinKind;
  departmentId: string;
  projectId: string;
  panelKey?: string;
  title: string;
  subtitle?: string;
  createdAt: number;
};

export type ConnectionStatus = 'connected' | 'disconnected' | 'loading' | 'error' | 'empty';

export type ExternalAppRegistration = {
  appId: string;
  displayName: string;
  installed: boolean;
  launchActionLabel: string;
  platform: 'windows' | 'web' | 'mobile';
  setupHint?: string;
};

export type ProjectConnectionState = {
  id: string;
  provider: 'google_sheets' | 'google_drive' | 'youtube' | 'gmail' | 'local_fixture' | 'unconnected';
  label: string;
  account?: string;
  sourceName?: string;
  sourceId?: string;
  lastRefreshedAt?: number;
  staleAfterMs?: number;
  status: ConnectionStatus;
  errorMessage?: string;
  isFixture?: boolean;
  externalApp?: ExternalAppRegistration;
};

/**
 * Mirrors canonical Gym Mentor `SyncSchemaV2.workoutsLogHeaders` from
 * `lib/services/sync_schema_v2.dart` (base unit: kg, upsert key: `Set Sync ID`).
 */
export type GymMentorWorkoutRow = {
  date: string;
  startTime: string;
  workoutName: string;
  durationMin: number;
  exerciseName: string;
  setNumber: number;
  setType: string;
  weight: number;
  unit: 'kg' | 'lbs';
  reps: number;
  rpe?: number;
  rir?: number;
  isPr: boolean;
  setNotes?: string;
  workoutNotes?: string;
  workoutSyncId: string;
  setSyncId: string;
  exerciseKey: string;
  updatedAt: string;
};

export type GymMentorWorkoutSession = {
  workoutSyncId: string;
  date: string;
  startTime: string;
  workoutName: string;
  durationMin: number;
  exerciseCount: number;
  setCount: number;
  totalVolumeKg: number;
  prCount: number;
  updatedAt: string;
  topExercise: string;
};

export type OrgHomeSourceEvent = {
  id: string;
  projectId: string;
  departmentId: string;
  sourceId: string;
  kind: 'workout_logged' | 'workout_updated' | 'habit_checkin' | 'sync_refreshed';
  title: string;
  summary: string;
  timestamp: number;
  dedupeKey: string;
};

export type GymMentorSummary = {
  sessions: GymMentorWorkoutSession[];
  latestSession: GymMentorWorkoutSession | null;
  trend: Array<{ label: string; date: string; volumeKg: number; sets: number }>;
  totalSessions: number;
  totalVolumeKg: number;
  totalPrs: number;
  unit: 'kg';
};
