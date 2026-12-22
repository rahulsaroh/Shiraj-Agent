/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { GymMentorWorkoutRow } from '../home/types';
import type {
  AppLaunchRequest,
  AppLaunchResult,
  FreelanceMessageItem,
  HabitRecord,
  HabitsDashboardSummary,
  HabitWeeklyRow,
  RankedSocialChannel,
  RegisteredDesktopApp,
  SocialChannelSnapshot,
  SocialComparisonResult,
  SocialRankingMetric,
  SyncConflictRecord,
  SyncReconcileResult,
  SyncRecord,
} from './types';

// ─── Phase 2 · Live Google Sheets Parser & Habits Summary ───────────────────

const REQUIRED_WORKOUT_HEADERS = ['date', 'workout name', 'exercise name', 'weight', 'reps'];

/**
 * Parses raw Google Sheets API v4 `Workouts_Log` rows (or TSV/CSV exported rows)
 * into typed `GymMentorWorkoutRow` records using canonical `SyncSchemaV2` headers.
 */
export function parseGymMentorSheetValues(matrix: string[][]): { rows: GymMentorWorkoutRow[]; error?: string } {
  if (!matrix.length || matrix.length < 2) {
    return { rows: [], error: 'Sheet has no workout data rows.' };
  }
  const headerIndex = new Map<string, number>();
  matrix[0].forEach((raw, idx) => {
    headerIndex.set(raw.trim().toLowerCase(), idx);
  });

  const missing = REQUIRED_WORKOUT_HEADERS.filter((h) => !headerIndex.has(h));
  if (missing.length > 0) {
    return { rows: [], error: `Missing expected SyncSchemaV2 headers: ${missing.join(', ')}` };
  }

  const col = (row: string[], name: string): string => {
    const idx = headerIndex.get(name.toLowerCase());
    return idx !== undefined ? (row[idx] ?? '').trim() : '';
  };

  const rows: GymMentorWorkoutRow[] = [];
  for (let i = 1; i < matrix.length; i++) {
    const raw = matrix[i];
    const date = col(raw, 'Date');
    const workoutName = col(raw, 'Workout Name');
    const exerciseName = col(raw, 'Exercise Name');
    if (!date || !exerciseName) continue;

    const unitRaw = col(raw, 'Unit').toLowerCase();
    const unit: 'kg' | 'lbs' = unitRaw === 'lbs' || unitRaw === 'lb' ? 'lbs' : 'kg';
    const workoutSyncId = col(raw, 'Workout Sync ID') || `w-${date}-${workoutName.toLowerCase().replace(/\s+/g, '-')}`;
    const setNumber = Number.parseInt(col(raw, 'Set #') || '1', 10) || 1;
    const setSyncId = col(raw, 'Set Sync ID') || `${workoutSyncId}-${exerciseName}-${setNumber}`;
    const isPrRaw = col(raw, 'Is PR').toLowerCase();

    rows.push({
      date,
      startTime: col(raw, 'Start Time') || '00:00',
      workoutName: workoutName || 'Workout',
      durationMin: Number.parseFloat(col(raw, 'Duration (min)') || '0') || 0,
      exerciseName,
      setNumber,
      setType: col(raw, 'Set Type') || 'working',
      weight: Number.parseFloat(col(raw, 'Weight') || '0') || 0,
      unit,
      reps: Number.parseInt(col(raw, 'Reps') || '0', 10) || 0,
      rpe: col(raw, 'RPE') ? Number.parseFloat(col(raw, 'RPE')) : undefined,
      rir: col(raw, 'RIR') ? Number.parseFloat(col(raw, 'RIR')) : undefined,
      isPr: isPrRaw === 'true' || isPrRaw === '1' || isPrRaw === 'yes',
      setNotes: col(raw, 'Set Notes') || undefined,
      workoutNotes: col(raw, 'Workout Notes') || undefined,
      workoutSyncId,
      setSyncId,
      exerciseKey: col(raw, 'Exercise Key') || exerciseName.toLowerCase().replace(/\s+/g, '_'),
      updatedAt: col(raw, 'Updated At') || `${date}T00:00:00Z`,
    });
  }

  return { rows };
}

/** Builds a 7-day rolling window ending on `todayDate` (YYYY-MM-DD). */
export function buildRollingWeekDates(todayDate: string): string[] {
  const base = new Date(`${todayDate}T00:00:00Z`);
  const dates: string[] = [];
  for (let offset = 6; offset >= 0; offset--) {
    const d = new Date(base);
    d.setUTCDate(base.getUTCDate() - offset);
    dates.push(d.toISOString().slice(0, 10));
  }
  return dates;
}

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Computes the Habits grid, today's ring %, and weekly totals from one canonical record array. */
export function buildHabitsDashboardSummary(records: HabitRecord[], todayDate: string): HabitsDashboardSummary {
  const weekDates = buildRollingWeekDates(todayDate);
  const rows: HabitWeeklyRow[] = records.map((rec) => {
    const completedSet = new Set(rec.completedDates);
    const days = weekDates.map((date) => {
      const weekday = DAY_LABELS[new Date(`${date}T00:00:00Z`).getUTCDay()];
      return { date, label: weekday, completed: completedSet.has(date) };
    });
    const completedCount = days.filter((d) => d.completed).length;

    let streakDays = 0;
    const cursor = new Date(`${todayDate}T00:00:00Z`);
    for (let i = 0; i < 365; i++) {
      const iso = cursor.toISOString().slice(0, 10);
      if (!completedSet.has(iso)) break;
      streakDays += 1;
      cursor.setUTCDate(cursor.getUTCDate() - 1);
    }

    return {
      habitId: rec.habitId,
      name: rec.name,
      category: rec.category,
      days,
      completedCount,
      targetPerWeek: rec.targetPerWeek,
      streakDays,
    };
  });

  const todayCompleted = rows.filter((r) => r.days.some((d) => d.date === todayDate && d.completed)).length;
  const todayTotal = rows.length;
  const todayPercent = todayTotal > 0 ? Math.round((todayCompleted / todayTotal) * 100) : 0;

  const weeklyTotals = weekDates.map((date) => {
    const weekday = DAY_LABELS[new Date(`${date}T00:00:00Z`).getUTCDay()];
    const completed = rows.filter((r) => r.days.some((d) => d.date === date && d.completed)).length;
    const total = rows.length;
    return {
      date,
      label: weekday,
      completed,
      total,
      percent: total > 0 ? Math.round((completed / total) * 100) : 0,
    };
  });

  return {
    rows,
    todayDate,
    todayCompleted,
    todayTotal,
    todayPercent,
    weeklyTotals,
    weekDates,
  };
}

// ─── Phase 3 · Allowlisted App Launcher & Sync Reconciliation ───────────────

export const REGISTERED_APPS: RegisteredDesktopApp[] = [
  {
    appId: 'ai_gym_mentor',
    displayName: 'Gym Mentor',
    projectKeywords: ['gym', 'fitness', 'workout', 'physical'],
    platform: 'windows',
    executableHint: 'ai_gym_mentor.exe',
    installed: false,
    supportedActions: ['open', 'start_workout'],
    webOrigin: 'https://gym-mentor.local',
  },
];

/**
 * Strictly validates an app launch request against the fixed allowlist.
 * Never permits arbitrary executables, paths, or shell arguments from chat or data.
 */
export function resolveAllowedAppLaunch(
  request: AppLaunchRequest,
  registry: RegisteredDesktopApp[] = REGISTERED_APPS
): AppLaunchResult {
  const app = registry.find((entry) => entry.appId === request.appId);
  if (!app) {
    return {
      ok: false,
      code: 'unregistered_app',
      message: `App "${request.appId}" is not in the registered allowlist.`,
    };
  }

  const hay = `${request.projectId} ${request.projectName}`.toLowerCase();
  const scopeMatches = app.projectKeywords.some((kw) => hay.includes(kw));
  if (!scopeMatches) {
    return {
      ok: false,
      code: 'scope_mismatch',
      message: `${app.displayName} is not linked to project "${request.projectName}".`,
      appId: app.appId,
    };
  }

  if (!app.supportedActions.includes(request.action)) {
    return {
      ok: false,
      code: 'disallowed_action',
      message: `Action "${request.action}" is not allowed for ${app.displayName}.`,
      appId: app.appId,
    };
  }

  if (!app.installed) {
    return {
      ok: false,
      code: 'missing_app',
      message: `${app.displayName} Windows app (${app.executableHint}) is not installed yet. Complete Phase 3A build & install first.`,
      appId: app.appId,
      action: request.action,
    };
  }

  return {
    ok: true,
    code: 'launched',
    message: `Launched ${app.displayName} (${request.action}) via ${request.source}.`,
    appId: app.appId,
    action: request.action,
  };
}

/**
 * Reconciles local and remote records by `syncId`.
 * Identical `payloadHash` merges cleanly. Different payloads with concurrent timestamps
 * (within 60s or same `updatedAt`) surface an explicit conflict instead of silent data loss.
 */
export function reconcileSyncRecords(local: SyncRecord[], remote: SyncRecord[]): SyncReconcileResult {
  const localMap = new Map(local.map((r) => [r.syncId, r]));
  const remoteMap = new Map(remote.map((r) => [r.syncId, r]));
  const allIds = new Set([...localMap.keys(), ...remoteMap.keys()]);

  const merged: SyncRecord[] = [];
  const conflicts: SyncConflictRecord[] = [];
  let addedFromRemote = 0;
  let addedFromLocal = 0;

  for (const id of allIds) {
    const l = localMap.get(id);
    const r = remoteMap.get(id);
    if (l && !r) {
      merged.push(l);
      addedFromLocal += 1;
    } else if (r && !l) {
      merged.push(r);
      addedFromRemote += 1;
    } else if (l && r) {
      if (l.payloadHash === r.payloadHash) {
        merged.push(r.updatedAt >= l.updatedAt ? r : l);
      } else if (l.deviceId !== r.deviceId && Math.abs(l.updatedAt - r.updatedAt) <= 60_000) {
        conflicts.push({
          syncId: id,
          local: l,
          remote: r,
          detectedAt: Date.now(),
          resolution: 'pending',
        });
        // Keep the newer copy visible while flagging conflict explicitly.
        merged.push(r.updatedAt >= l.updatedAt ? r : l);
      } else {
        merged.push(r.updatedAt > l.updatedAt ? r : l);
      }
    }
  }

  return {
    merged: merged.toSorted((a, b) => b.updatedAt - a.updatedAt),
    addedFromRemote,
    addedFromLocal,
    conflicts,
  };
}

// ─── Phase 4 · Social Analytics Equal-Window Comparison ─────────────────────

/**
 * Compares authorized channels over an equal time window without double counting
 * across accounts and reports unavailable metrics explicitly.
 */
export function compareSocialChannels(
  snapshots: SocialChannelSnapshot[],
  windowDays: number,
  rankingMetric: SocialRankingMetric
): SocialComparisonResult {
  const seenAccountChannel = new Set<string>();
  const filtered: SocialChannelSnapshot[] = [];

  for (const snap of snapshots) {
    if (snap.windowDays !== windowDays) continue;
    const key = `${snap.platform}:${snap.accountId}:${snap.channelId}`;
    if (seenAccountChannel.has(key)) continue;
    seenAccountChannel.add(key);
    filtered.push(snap);
  }

  const rankedBase = filtered
    .map((snap) => {
      const missingMetrics: SocialRankingMetric[] = [];
      if (snap.views === null) missingMetrics.push('views');
      if (snap.watchHours === null) missingMetrics.push('watchHours');
      if (snap.subscriberDelta === null) missingMetrics.push('subscriberDelta');
      const rankingValue = snap[rankingMetric];
      const recommendation = snap.revoked
        ? 'Access revoked — reconnect account to refresh metrics.'
        : missingMetrics.length > 0
          ? `Partial data (missing ${missingMetrics.join(', ')}) over ${windowDays}d.`
          : snap.topContentTitle
            ? `Double down on formats similar to "${snap.topContentTitle}".`
            : `Healthy ${windowDays}d window tracked.`;
      return { snap, rankingValue, missingMetrics, recommendation };
    })
    .toSorted((a, b) => (b.rankingValue ?? -Infinity) - (a.rankingValue ?? -Infinity));

  const ranked: RankedSocialChannel[] = rankedBase.map((entry, idx) => ({
    ...entry.snap,
    rank: idx + 1,
    rankingMetric,
    rankingValue: entry.rankingValue,
    missingMetrics: entry.missingMetrics,
    recommendation: entry.recommendation,
  }));

  const totals = {
    views: ranked.reduce((acc, c) => acc + (c.views ?? 0), 0),
    watchHours: Math.round(ranked.reduce((acc, c) => acc + (c.watchHours ?? 0), 0) * 10) / 10,
    subscriberDelta: ranked.reduce((acc, c) => acc + (c.subscriberDelta ?? 0), 0),
    channelsCount: ranked.length,
  };

  return { windowDays, rankingMetric, ranked, totals };
}

// ─── Phase 5 · Freelancing Inbox Ingestion & Deduplication ──────────────────

/**
 * Ingests incoming marketplace notification messages without generating duplicates
 * when reprocessing existing messages, preserving read/dismiss state.
 */
export function ingestFreelanceMessages(
  existing: FreelanceMessageItem[],
  incoming: FreelanceMessageItem[]
): { items: FreelanceMessageItem[]; addedCount: number } {
  const byKey = new Map(existing.map((item) => [item.dedupeKey, item]));
  let addedCount = 0;

  for (const msg of incoming) {
    if (!byKey.has(msg.dedupeKey)) {
      byKey.set(msg.dedupeKey, msg);
      addedCount += 1;
    }
  }

  return {
    items: Array.from(byKey.values()).toSorted((a, b) => b.timestamp - a.timestamp),
    addedCount,
  };
}
