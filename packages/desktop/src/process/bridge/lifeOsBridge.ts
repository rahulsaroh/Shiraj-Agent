/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcMain } from 'electron';
import {
  isValidLifeCockpitState,
  LIFE_COCKPIT_MAX_PAYLOAD_BYTES,
  type LifeCockpitState,
} from '@/common/lifeos/lifeCockpitTypes';
import type {
  LifeOsAppEntry,
  LifeOsAppLaunchRequest,
  LifeOsAppPlatform,
  LifeOsBriefing,
  LifeOsContentItem,
  LifeOsDepartmentSummary,
  LifeOsHabitDefinition,
  LifeOsHabitLog,
  LifeOsMentorSnapshot,
  LifeOsMetricSnapshot,
  LifeOsOkr,
  LifeOsRoiEntry,
  LifeOsRoiSummary,
  LifeOsRoutineCheckIn,
  LifeOsStoreData,
} from '@/common/lifeos/types';
import { ecosystemRepository, migrateLifeOsJsonToSqlite } from '../services/ecosystem';
import { getAppLauncherService, getGoogleDriveSyncService, getLifeOsStore } from '../services/lifeos';

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function yesterdayIsoDate(date: string): string {
  const base = new Date(`${date}T00:00:00Z`);
  base.setUTCDate(base.getUTCDate() - 1);
  return base.toISOString().slice(0, 10);
}

let migrationPromise: Promise<void> | null = null;

async function ensureMigrated(): Promise<void> {
  if (!migrationPromise) {
    const legacyStore = getLifeOsStore();
    migrationPromise = migrateLifeOsJsonToSqlite({
      repository: ecosystemRepository,
      jsonFilePath: legacyStore.getFilePath(),
    })
      .then((): void => undefined)
      .catch((): void => undefined);
  }
  await migrationPromise;
}

async function listSqliteApps(): Promise<LifeOsAppEntry[]> {
  const products = await ecosystemRepository.listAppProducts();
  return products.map((p) => ({
    appId: p.appId,
    name: p.name,
    departmentId: p.departmentId ?? undefined,
    projectId: p.projectId ?? undefined,
    platforms: (p.platforms.length ? p.platforms : ['windows']) as LifeOsAppPlatform[],
    windowsExePath: p.exePath ?? undefined,
    uriScheme: p.uriScheme ?? undefined,
    webUrl: p.webUrl ?? undefined,
    driveFolderId: p.driveFolderId ?? undefined,
    spreadsheetId: p.spreadsheetId ?? undefined,
    allowedActions: p.allowedActions,
    updatedAt: new Date(p.updatedAt).toISOString(),
  }));
}

async function listSqliteHabits(): Promise<LifeOsHabitDefinition[]> {
  const rows = await ecosystemRepository.listHabits(true);
  return rows.map((h) => ({
    habitId: h.id,
    name: h.name,
    appId: h.appId ?? undefined,
    cadence: h.cadence === 'weekdays' || h.cadence === 'weekends' || h.cadence === 'weekly' ? h.cadence : 'daily',
    targetLabel: h.targetUnit ?? undefined,
    active: h.active,
  }));
}

async function listSqliteHabitLogs(): Promise<LifeOsHabitLog[]> {
  const rows = await ecosystemRepository.listHabitLogs();
  return rows.map((l) => ({
    syncId: l.syncId,
    habitId: l.habitId,
    date: l.dateKey,
    completed: l.completed,
    value: l.value ?? undefined,
    unit: l.unit ?? undefined,
    notes: l.notes ?? undefined,
    source: (l.source === 'windows_app' || l.source === 'mobile_app' || l.source === 'remote'
      ? l.source
      : 'aionui') as LifeOsHabitLog['source'],
    updatedAt: new Date(l.updatedAt).toISOString(),
  }));
}

async function listSqliteOkrs(): Promise<LifeOsOkr[]> {
  const db = await ecosystemRepository.getDriver();
  const rows = db
    .prepare(
      `SELECT id, name, department_id, quarter, metric_label, metric_current, metric_target, metric_unit, updated_at
       FROM org_goals
       WHERE metric_target IS NOT NULL OR quarter IS NOT NULL
       ORDER BY updated_at DESC`
    )
    .all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    quarter: String(r.quarter || '2027-Q1'),
    departmentId: (r.department_id as string | null) ?? undefined,
    title: String(r.name),
    metric: String(r.metric_label || 'progress'),
    current: Number(r.metric_current ?? 0),
    target: Number(r.metric_target ?? 100),
    unit: (r.metric_unit as string | null) ?? undefined,
    updatedAt: new Date(Number(r.updated_at)).toISOString(),
  }));
}

async function listSqliteContentItems(): Promise<LifeOsContentItem[]> {
  const rows = await ecosystemRepository.listContentItems();
  return rows.map((c) => ({
    id: c.id,
    channelName: c.channelName,
    title: c.title,
    stage: c.stage === 'producing' ? 'script' : c.stage,
    scheduledDate: c.scheduledAt ? new Date(c.scheduledAt).toISOString().slice(0, 10) : undefined,
    url: c.postUrl ?? undefined,
    views: c.views,
    updatedAt: new Date(c.updatedAt).toISOString(),
  }));
}

async function listSqliteRoiEntries(): Promise<LifeOsRoiEntry[]> {
  const rows = await ecosystemRepository.listRoiEntries();
  return rows.map((r) => ({
    id: r.id,
    departmentId: r.departmentId ?? undefined,
    projectId: r.projectId ?? undefined,
    label: r.label,
    kind: r.kind,
    amount: r.amount,
    currency: r.currency,
    date: r.dateKey,
    notes: r.notes ?? undefined,
  }));
}

function summarizeRoiEntries(entries: LifeOsRoiEntry[]): LifeOsRoiSummary {
  let totalRevenue = 0;
  let totalCost = 0;
  const projectMap = new Map<string, { key: string; label: string; revenue: number; cost: number }>();

  for (const entry of entries) {
    if (entry.kind === 'revenue') totalRevenue += entry.amount;
    else totalCost += entry.amount;
    const key = entry.projectId ?? entry.departmentId ?? 'general';
    const current = projectMap.get(key) ?? {
      key,
      label: entry.projectId ?? entry.departmentId ?? 'General',
      revenue: 0,
      cost: 0,
    };
    if (entry.kind === 'revenue') current.revenue += entry.amount;
    else current.cost += entry.amount;
    projectMap.set(key, current);
  }

  return {
    totalRevenue,
    totalCost,
    netProfit: totalRevenue - totalCost,
    byProject: Array.from(projectMap.values()).map((row) => ({
      ...row,
      net: row.revenue - row.cost,
    })),
  };
}

async function buildDailyMetricsForDate(dateKey: string): Promise<LifeOsMetricSnapshot[]> {
  const metrics: LifeOsMetricSnapshot[] = [];
  const steps = await ecosystemRepository.getStepsDaily(dateKey);
  if (steps && steps.steps > 0) {
    metrics.push({
      appId: 'step_count',
      date: dateKey,
      label: 'Steps',
      value: steps.steps,
      unit: 'steps',
      source: 'mobile_app',
      updatedAt: new Date(steps.updatedAt).toISOString(),
    });
  }
  const health = await ecosystemRepository.getHealthDailyLog(dateKey);
  if (health) {
    if (health.exerciseMinutes > 0) {
      metrics.push({
        appId: 'ai_gym_mentor',
        date: dateKey,
        label: 'Exercise',
        value: health.exerciseMinutes,
        unit: 'min',
        source: 'aionui',
        updatedAt: new Date(health.updatedAt).toISOString(),
      });
    }
    if (health.sleepHours != null) {
      metrics.push({
        appId: 'life_health',
        date: dateKey,
        label: 'Sleep',
        value: health.sleepHours,
        unit: 'hrs',
        source: 'aionui',
        updatedAt: new Date(health.updatedAt).toISOString(),
      });
    }
  }
  return metrics;
}

export function registerLifeOsBridge(): void {
  const store = getLifeOsStore();
  const sync = getGoogleDriveSyncService();
  const launcher = getAppLauncherService();

  // Trigger non-blocking one-time migration on bridge registration
  void ensureMigrated();

  ipcMain.handle(
    'lifeos:getState',
    async (): Promise<{ success: true; data: LifeOsStoreData } | { success: false; error: string }> => {
      try {
        await ensureMigrated();
        const [apps, habits, habitLogs, okrs, contentPipeline, roiLedger] = await Promise.all([
          listSqliteApps(),
          listSqliteHabits(),
          listSqliteHabitLogs(),
          listSqliteOkrs(),
          listSqliteContentItems(),
          listSqliteRoiEntries(),
        ]);
        const legacy = store.getData();
        return {
          success: true,
          data: {
            ...legacy,
            version: 1,
            apps,
            habits,
            habitLogs,
            okrs,
            contentPipeline,
            roiLedger,
          },
        };
      } catch (error) {
        return { success: false, error: toErrorMessage(error) };
      }
    }
  );

  ipcMain.handle('lifeos:getSyncState', async () => {
    try {
      return { success: true, data: sync.getSyncState() };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('lifeos:setDriveConfig', async (_event, params: { folderId?: string; accessToken?: string }) => {
    try {
      if (params?.folderId) sync.setDriveFolderId(params.folderId);
      if (params?.accessToken !== undefined) sync.setAccessToken(params.accessToken || undefined);
      return { success: true, data: sync.getSyncState() };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('lifeos:syncNow', async () => {
    try {
      const result = await sync.syncWithDrive();
      return { success: true, data: result };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle(
    'lifeos:resolveConflict',
    async (_event, params: { syncId: string; resolution: 'keep_local' | 'keep_remote' }) => {
      try {
        const resolved = sync.resolveConflict(params.syncId, params.resolution);
        if (!resolved) return { success: false, error: `Conflict not found: ${params.syncId}` };
        return { success: true, data: resolved };
      } catch (error) {
        return { success: false, error: toErrorMessage(error) };
      }
    }
  );

  ipcMain.handle('lifeos:listApps', async () => {
    try {
      await ensureMigrated();
      return { success: true, data: await listSqliteApps() };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('lifeos:registerApp', async (_event, entry: LifeOsAppEntry) => {
    try {
      await ensureMigrated();
      await ecosystemRepository.upsertAppProduct({
        id: `app-${entry.appId}`,
        projectId: entry.projectId ?? null,
        departmentId: entry.departmentId ?? null,
        appId: entry.appId,
        name: entry.name,
        kind: entry.platforms.includes('web') && !entry.platforms.includes('android') ? 'website' : 'mobile_app',
        platforms: entry.platforms,
        status: 'active',
        activeVersion: null,
        isFeaturedActive: false,
        exePath: entry.windowsExePath ?? null,
        uriScheme: entry.uriScheme ?? null,
        webUrl: entry.webUrl ?? null,
        repoUrl: null,
        driveFolderId: entry.driveFolderId ?? null,
        spreadsheetId: entry.spreadsheetId ?? null,
        allowedActions: entry.allowedActions ?? [],
      });
      // Keep launcher allowlist in sync for immediate launch calls
      launcher.registerApp(entry);
      return { success: true, data: entry };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('lifeos:launchApp', async (_event, request: LifeOsAppLaunchRequest) => {
    try {
      await ensureMigrated();
      // Sync SQLite apps into launcher before executing
      const apps = await listSqliteApps();
      for (const app of apps) {
        if (!launcher.findApp(app.appId)) launcher.registerApp(app);
      }
      const result = await launcher.launch(request);
      return { success: true, data: result };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('lifeos:upsertHabit', async (_event, habit: LifeOsHabitDefinition) => {
    try {
      await ensureMigrated();
      await ecosystemRepository.upsertHabit({
        id: habit.habitId,
        departmentId: null,
        projectId: null,
        goalId: null,
        appId: habit.appId ?? null,
        externalSheetId: null,
        name: habit.name,
        category: 'Life',
        cadence: habit.cadence,
        targetValue: null,
        targetUnit: habit.targetLabel ?? null,
        targetPerWeek:
          habit.cadence === 'weekdays' ? 5 : habit.cadence === 'weekends' ? 2 : habit.cadence === 'weekly' ? 1 : 7,
        active: habit.active,
        colorToken: null,
      });
      return { success: true, data: habit };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle(
    'lifeos:logHabit',
    async (
      _event,
      input: { habitId: string; date?: string; completed: boolean; value?: number; unit?: string; notes?: string }
    ) => {
      try {
        await ensureMigrated();
        const dateKey = input.date ?? todayIsoDate();
        const saved = await ecosystemRepository.upsertHabitLog({
          habitId: input.habitId,
          dateKey,
          completed: input.completed,
          value: input.value ?? null,
          unit: input.unit ?? null,
          notes: input.notes ?? null,
          source: 'aionui',
        });
        const log: LifeOsHabitLog = {
          syncId: saved.syncId,
          habitId: saved.habitId,
          date: saved.dateKey,
          completed: saved.completed,
          value: saved.value ?? undefined,
          unit: saved.unit ?? undefined,
          notes: saved.notes ?? undefined,
          source: 'aionui',
          updatedAt: new Date(saved.updatedAt).toISOString(),
        };
        return { success: true, data: log };
      } catch (error) {
        return { success: false, error: toErrorMessage(error) };
      }
    }
  );

  ipcMain.handle('lifeos:recordMetric', async (_event, snapshot: LifeOsMetricSnapshot) => {
    try {
      await ensureMigrated();
      const lower = snapshot.label.toLowerCase();
      if (lower.includes('step')) {
        await ecosystemRepository.upsertStepsDaily({
          dateKey: snapshot.date,
          steps: Math.round(snapshot.value),
          goalSteps: 8000,
          distanceKm: 0,
          activeMinutes: 0,
          calories: 0,
          hourlySteps: [],
          sourceDevice: snapshot.source,
        });
      } else if (lower.includes('exercise') || lower.includes('workout')) {
        await ecosystemRepository.upsertHealthDailyLog({
          dateKey: snapshot.date,
          exerciseMinutes: snapshot.value,
          source: snapshot.source,
        });
      } else {
        await ecosystemRepository.upsertConnectorSnapshot({
          connectorId: `lifeos:${snapshot.appId}`,
          entityKey: `${snapshot.date}:${snapshot.label}`,
          payload: snapshot as unknown as Record<string, unknown>,
        });
      }
      return { success: true, data: snapshot };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('lifeos:getMorningBriefing', async (_event, date?: string) => {
    try {
      await ensureMigrated();
      const dateKey = date ?? todayIsoDate();
      const yesterday = yesterdayIsoDate(dateKey);
      const [habits, habitLogs, apps, contentItems, okrs, metrics] = await Promise.all([
        listSqliteHabits(),
        listSqliteHabitLogs(),
        listSqliteApps(),
        listSqliteContentItems(),
        listSqliteOkrs(),
        buildDailyMetricsForDate(yesterday),
      ]);
      const activeHabits = habits.filter((h) => h.active);
      const completedSet = new Set(habitLogs.filter((l) => l.date === yesterday && l.completed).map((l) => l.habitId));
      const completedHabits = activeHabits.filter((h) => completedSet.has(h.habitId));
      const missedHabits = activeHabits.filter((h) => !completedSet.has(h.habitId));
      const activeChannelCount = new Set(contentItems.map((c) => c.channelName)).size;
      const metricPhrase =
        metrics.length > 0
          ? metrics.map((m) => `${m.label}: ${m.value}${m.unit ? ` ${m.unit}` : ''}`).join(', ')
          : 'no app metrics synced yet for yesterday';

      const spokenSummary = [
        `Good morning. Here is your briefing for ${dateKey}.`,
        `Yesterday's metrics: ${metricPhrase}.`,
        activeHabits.length > 0
          ? `Habits completed yesterday: ${completedHabits.length} of ${activeHabits.length}.`
          : 'No active habits configured yet.',
        `Tracking ${apps.length} app(s), ${activeChannelCount} channel(s), and ${okrs.length} 2027 OKR(s).`,
      ].join(' ');

      const briefing: LifeOsBriefing = {
        kind: 'morning',
        date: dateKey,
        generatedAt: new Date().toISOString(),
        headline: `Morning Briefing — ${dateKey}`,
        metrics,
        completedHabits,
        missedHabits,
        activeAppCount: apps.length,
        activeChannelCount,
        activeOkrCount: okrs.length,
        spokenSummary,
      };
      return { success: true, data: briefing };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('lifeos:getGoodNightRoutine', async (_event, date?: string) => {
    try {
      await ensureMigrated();
      const dateKey = date ?? todayIsoDate();
      const [habits, habitLogs, apps, contentItems, okrs, metrics] = await Promise.all([
        listSqliteHabits(),
        listSqliteHabitLogs(),
        listSqliteApps(),
        listSqliteContentItems(),
        listSqliteOkrs(),
        buildDailyMetricsForDate(dateKey),
      ]);
      const activeHabits = habits.filter((h) => h.active);
      const todayLogs = new Map(habitLogs.filter((l) => l.date === dateKey).map((l) => [l.habitId, l]));
      const completedHabits = activeHabits.filter((h) => Boolean(todayLogs.get(h.habitId)?.completed));
      const missedHabits = activeHabits.filter((h) => !todayLogs.get(h.habitId)?.completed);
      const activeChannelCount = new Set(contentItems.map((c) => c.channelName)).size;

      const checkIns: LifeOsRoutineCheckIn[] = activeHabits.map((habit) => {
        const log = todayLogs.get(habit.habitId);
        const completed = Boolean(log?.completed);
        return {
          date: dateKey,
          habitId: habit.habitId,
          habitName: habit.name,
          completed,
          value: log?.value,
          unit: log?.unit,
          prompt: completed
            ? `${habit.name} is already logged as complete today.`
            : `You haven't logged "${habit.name}" yet today. Did you complete it, or want to log it now?`,
        };
      });

      const spokenSummary =
        missedHabits.length === 0
          ? `Good night routine: you completed all ${completedHabits.length} tracked habits today.`
          : `Good night routine: ${completedHabits.length} of ${activeHabits.length} habits logged. Remaining: ${missedHabits.map((h) => h.name).join(', ')}.`;

      const briefing: LifeOsBriefing = {
        kind: 'night',
        date: dateKey,
        generatedAt: new Date().toISOString(),
        headline: `Good Night Routine — ${dateKey}`,
        metrics,
        completedHabits,
        missedHabits,
        activeAppCount: apps.length,
        activeChannelCount,
        activeOkrCount: okrs.length,
        spokenSummary,
      };
      return { success: true, data: { briefing, checkIns } };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('lifeos:setDepartments', async (_event, departments: LifeOsDepartmentSummary[]) => {
    try {
      await ensureMigrated();
      store.setDepartments(departments);
      return { success: true, data: departments };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('lifeos:getMentorSnapshot', async (_event, date?: string) => {
    try {
      await ensureMigrated();
      const todayDate = date ?? todayIsoDate();
      const [apps, habits, habitLogs, okrs, contentItems, roiEntries, channels] = await Promise.all([
        listSqliteApps(),
        listSqliteHabits(),
        listSqliteHabitLogs(),
        listSqliteOkrs(),
        listSqliteContentItems(),
        listSqliteRoiEntries(),
        ecosystemRepository.listSocialChannels(),
      ]);
      const roi = summarizeRoiEntries(roiEntries);
      const activeHabits = habits.filter((h) => h.active);
      const completedToday = activeHabits.filter((h) =>
        habitLogs.some((l) => l.habitId === h.habitId && l.date === todayDate && l.completed)
      ).length;
      const habitCompletionTodayPct =
        activeHabits.length > 0 ? Math.round((completedToday / activeHabits.length) * 100) : 0;
      const avgOkrProgressPct =
        okrs.length > 0
          ? Math.round(
              okrs.reduce(
                (sum, okr) =>
                  okr.target > 0 ? sum + Math.min(100, Math.round((okr.current / okr.target) * 100)) : sum,
                0
              ) / okrs.length
            )
          : 0;
      const totalYoutubeChannels = Math.max(
        channels.filter((c) => c.platform === 'youtube').length,
        new Set(contentItems.map((c) => c.channelName)).size
      );
      const totalSocialAccounts = channels.filter((c) => c.platform !== 'youtube').length;
      const departments = store.getData().departments;
      const pendingConflicts = store.getData().conflicts.filter((c) => c.resolution === 'pending').length;

      const snapshot: LifeOsMentorSnapshot = {
        generatedAt: new Date().toISOString(),
        totalDepartments: departments.length,
        totalApps: apps.length,
        totalYoutubeChannels,
        totalSocialAccounts,
        habitCompletionTodayPct,
        activeOkrs: okrs.length,
        avgOkrProgressPct,
        netRoi: roi.netProfit,
        totalRevenue: roi.totalRevenue,
        totalCost: roi.totalCost,
        pendingConflicts,
        departments,
        highlights: [
          `Active apps: ${apps.length} | YouTube channels: ${totalYoutubeChannels} | Social accounts: ${totalSocialAccounts}`,
          `Today's habit completion: ${habitCompletionTodayPct}%`,
          `2027 OKR average progress: ${avgOkrProgressPct}% across ${okrs.length} goal(s)`,
          `Side-hustle ROI: ${roi.netProfit >= 0 ? '+' : ''}${roi.netProfit} net`,
        ],
      };
      return { success: true, data: snapshot };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('lifeos:upsertOkr', async (_event, okr: LifeOsOkr) => {
    try {
      await ensureMigrated();
      const db = await ecosystemRepository.getDriver();
      const now = Date.now();
      db.prepare(
        `INSERT INTO org_goals (
           id, name, description, outcome, target_date, department_id, owner_member_id,
           status, linked_project_ids, linked_task_ids, created_at, updated_at,
           horizon, quarter, metric_label, metric_current, metric_target, metric_unit
         ) VALUES (?, ?, NULL, ?, NULL, ?, NULL, 'active', '[]', '[]', ?, ?, 'year_2027', ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           quarter = excluded.quarter,
           metric_label = excluded.metric_label,
           metric_current = excluded.metric_current,
           metric_target = excluded.metric_target,
           metric_unit = excluded.metric_unit,
           updated_at = excluded.updated_at`
      ).run(
        okr.id,
        okr.title,
        `${okr.metric}: ${okr.current}/${okr.target}${okr.unit ? ` ${okr.unit}` : ''}`,
        okr.departmentId ?? null,
        now,
        now,
        okr.quarter,
        okr.metric,
        okr.current,
        okr.target,
        okr.unit ?? null
      );
      return { success: true, data: okr };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('lifeos:upsertContentItem', async (_event, item: LifeOsContentItem) => {
    try {
      await ensureMigrated();
      await ecosystemRepository.upsertContentItem({
        id: item.id,
        channelId: null,
        channelName: item.channelName,
        projectId: null,
        platform: 'youtube',
        format: 'long_video',
        title: item.title,
        stage: item.stage,
        scriptPath: null,
        artifactPath: null,
        scheduledAt: item.scheduledDate ? Date.parse(item.scheduledDate) || null : null,
        publishedAt: item.stage === 'published' ? Date.now() : null,
        publishRecordId: null,
        postUrl: item.url ?? null,
        views: item.views ?? 0,
        comments: 0,
        autoGenerated: false,
        autonomyPolicy: 'approval_required',
      });
      return { success: true, data: item };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('lifeos:addRoiEntry', async (_event, entry: LifeOsRoiEntry) => {
    try {
      await ensureMigrated();
      await ecosystemRepository.addRoiEntry({
        id: entry.id,
        departmentId: entry.departmentId ?? null,
        projectId: entry.projectId ?? null,
        label: entry.label,
        kind: entry.kind,
        amount: entry.amount,
        currency: entry.currency || 'USD',
        dateKey: entry.date,
        notes: entry.notes ?? null,
      });
      return { success: true, data: entry };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('lifeos:getRoiSummary', async () => {
    try {
      await ensureMigrated();
      const entries = await listSqliteRoiEntries();
      return { success: true, data: summarizeRoiEntries(entries) };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('lifeos:getCockpitState', async () => {
    try {
      await ensureMigrated();
      return { success: true, data: store.getCockpitState() };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('lifeos:saveCockpitState', async (_event, cockpitState: unknown) => {
    try {
      await ensureMigrated();
      if (!isValidLifeCockpitState(cockpitState)) {
        return { success: false, error: 'Invalid cockpit state payload' };
      }
      const serializedBytes = Buffer.byteLength(JSON.stringify(cockpitState), 'utf-8');
      if (serializedBytes > LIFE_COCKPIT_MAX_PAYLOAD_BYTES) {
        return { success: false, error: 'Invalid cockpit state payload' };
      }
      const saved = store.setCockpitState(cockpitState as LifeCockpitState);
      // Best-effort mirror of water & supplements to SQLite connector snapshot for cross-view queries
      try {
        await ecosystemRepository.upsertConnectorSnapshot({
          connectorId: 'lifeos:cockpit',
          entityKey: `daily:${saved.dateKey}`,
          payload: {
            dateKey: saved.dateKey,
            waterOz: saved.water.consumedOz,
            waterGoalOz: saved.water.goalOz,
            supplementsTaken: saved.supplements.filter((s) => s.takenToday).map((s) => s.name),
            pagesReadToday: saved.books.reduce((sum, b) => sum + b.pagesReadToday, 0),
            contactedToday: saved.people.filter((p) => p.contactedToday).map((p) => p.name),
            streakDays: saved.streakDays,
            updatedAt: saved.updatedAt,
          },
        });
      } catch {
        // Non-fatal mirroring error; primary cockpit snapshot is already persisted
      }
      return { success: true, data: saved };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });
}
