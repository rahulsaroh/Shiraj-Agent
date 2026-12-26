/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import { ALL_MIGRATIONS, runMigrations } from '@process/services/database/migrations';
import { MIGRATIONS_V50 } from '@process/services/database/migrations/migrationsV50';
import { MIGRATIONS_V51 } from '@process/services/database/migrations/migrationsV51';
import { MIGRATIONS_V52 } from '@process/services/database/migrations/migrationsV52';
import { CURRENT_DB_VERSION } from '@process/services/database/schema';
import { EcosystemRepository } from '@process/services/ecosystem/ecosystemRepository';
import { createInMemoryTestDb } from '../../pipeline/testDbHelper';

describe('Ecosystem SQLite Migrations (v50-v51) & EcosystemRepository', () => {
  let db: ISqliteDriver;
  let repo: EcosystemRepository;

  beforeEach(() => {
    db = createInMemoryTestDb();
    runMigrations(db, 49, CURRENT_DB_VERSION);
    repo = new EcosystemRepository(db);
  });

  afterEach(() => {
    db.close();
  });

  it('registers v50, v51, and v52 up to CURRENT_DB_VERSION and runs idempotently', () => {
    const highest = Math.max(...ALL_MIGRATIONS.map((m) => m.version));
    expect(CURRENT_DB_VERSION).toBe(52);
    expect(highest).toBe(52);

    // Re-running migrations v50, v51 & v52 directly must be idempotent without errors
    expect(() => {
      for (const m of MIGRATIONS_V50) m.up(db);
      for (const m of MIGRATIONS_V51) m.up(db);
      for (const m of MIGRATIONS_V52) m.up(db);
    }).not.toThrow();

    // Verify extended columns on org_tasks, org_goals, org_departments
    const taskCols = (db.prepare('PRAGMA table_info(org_tasks)').all() as Array<{ name: string }>).map((r) => r.name);
    expect(taskCols).toEqual(
      expect.arrayContaining([
        'execution_owner',
        'horizon',
        'time_block_start',
        'time_block_end',
        'estimated_minutes',
        'run_id',
      ])
    );

    const goalCols = (db.prepare('PRAGMA table_info(org_goals)').all() as Array<{ name: string }>).map((r) => r.name);
    expect(goalCols).toEqual(
      expect.arrayContaining(['horizon', 'quarter', 'metric_label', 'metric_current', 'metric_target', 'metric_unit'])
    );

    const deptCols = (db.prepare('PRAGMA table_info(org_departments)').all() as Array<{ name: string }>).map(
      (r) => r.name
    );
    expect(deptCols).toContain('kind');
  });

  it('seeds default $5/night budget and tracks SQLite spend without localStorage', async () => {
    const budgets = await repo.getBudgets();
    const nightly = budgets.find((b) => b.scopeType === 'nightly' && b.scopeId === 'global');
    expect(nightly?.amountUsd).toBe(5.0);
    expect(nightly?.enabled).toBe(true);

    await repo.upsertBudget({
      scopeType: 'nightly',
      scopeId: 'global',
      amountUsd: 7.5,
      enabled: true,
    });

    await repo.recordCostEntry({
      runId: 'run-overnight-1',
      agentRole: 'department_head',
      provider: 'google',
      model: 'gemini-2.5-pro',
      inputTokens: 12000,
      outputTokens: 3000,
      estimatedCostUsd: 1.25,
    });
    await repo.recordCostEntry({
      runId: 'run-overnight-2',
      agentRole: 'specialist',
      provider: 'anthropic',
      model: 'claude-sonnet',
      inputTokens: 8000,
      outputTokens: 2000,
      estimatedCostUsd: 0.75,
    });

    const dailySpend = await repo.getDailySpendUsd();
    expect(dailySpend).toBeCloseTo(2.0, 5);
  });

  it('handles habits, logs, health, workouts, steps, sheet bindings, and idempotent companion events', async () => {
    const habit = await repo.upsertHabit({
      id: 'h-meditation',
      departmentId: 'dept-life',
      projectId: null,
      goalId: 'goal-2027-mind',
      appId: 'habit_tracker',
      externalSheetId: 'sheet-ht-1',
      name: 'Morning Meditation',
      category: 'Mind',
      cadence: 'daily',
      targetValue: 15,
      targetUnit: 'min',
      targetPerWeek: 7,
      active: true,
      colorToken: 'primary',
    });
    expect(habit.name).toBe('Morning Meditation');

    await repo.upsertHabitLog({
      habitId: habit.id,
      dateKey: '2026-12-25',
      completed: true,
      value: 15,
      unit: 'min',
      notes: 'Calm session',
      source: 'phone',
    });
    // Upsert same habit+date replaces cleanly without duplicates
    await repo.upsertHabitLog({
      habitId: habit.id,
      dateKey: '2026-12-25',
      completed: true,
      value: 20,
      unit: 'min',
      notes: 'Extended',
      source: 'aionui',
    });
    const logs = await repo.listHabitLogs({ habitId: habit.id });
    expect(logs).toHaveLength(1);
    expect(logs[0].value).toBe(20);

    await repo.upsertStepsDaily({
      dateKey: '2026-12-25',
      steps: 9420,
      goalSteps: 8000,
      distanceKm: 6.9,
      activeMinutes: 48,
      calories: 380,
      hourlySteps: [0, 0, 500, 1200],
      sourceDevice: 'wearos',
    });
    const steps = await repo.getStepsDaily('2026-12-25');
    expect(steps?.steps).toBe(9420);
    expect(steps?.hourlySteps).toEqual([0, 0, 500, 1200]);

    await repo.upsertWorkout({
      syncId: 'set-2026-12-25-bench-1',
      workoutSyncId: 'workout-2026-12-25-push',
      dateKey: '2026-12-25',
      startTime: '07:15',
      workoutName: 'Push Day',
      kind: 'strength',
      durationMinutes: 45,
      exerciseName: 'Bench Press',
      setNumber: 1,
      setType: 'working',
      weight: 85,
      unit: 'kg',
      reps: 8,
      rpe: 8.5,
      rir: 1.5,
      isPr: true,
      distanceKm: null,
      calories: 320,
      avgHr: 132,
      peakHr: 158,
      notes: null,
      source: 'gym_mentor_v2',
    });
    expect(await repo.listWorkouts('2026-12-20', '2026-12-26')).toHaveLength(1);

    await repo.upsertSheetBinding({
      appId: 'ai_gym_mentor',
      label: 'Gym Mentor Data',
      adapterKind: 'gym_mentor_v2',
      spreadsheetId: 'sheet-gym-123',
      driveFolderId: 'folder-life',
      sheetTabName: 'Workouts_Log',
      departmentId: 'dept-life',
      goalId: null,
      columnMapping: {},
      direction: 'pull_only',
      conflictPolicy: 'ask',
      cadenceMinutes: 15,
      headRevisionId: 'rev-1',
      lastSyncedAt: Date.now(),
      lastStatus: 'live',
      lastError: null,
      enabled: true,
    });
    expect(await repo.listSheetBindings()).toHaveLength(1);

    const first = await repo.recordCompanionEvent({
      eventId: 'ev-step-1',
      deviceId: 'pixel-9',
      appId: 'step_count',
      entityType: 'health_metric',
      entityId: 'steps:2026-12-25',
      op: 'upsert',
      sourceDevice: 'watch',
      payload: { steps: 9420 },
    });
    const dup = await repo.recordCompanionEvent({
      eventId: 'ev-step-1',
      deviceId: 'pixel-9',
      appId: 'step_count',
      entityType: 'health_metric',
      entityId: 'steps:2026-12-25',
      op: 'upsert',
      sourceDevice: 'watch',
      payload: { steps: 9420 },
    });
    expect(first.inserted).toBe(true);
    expect(dup.inserted).toBe(false);
  });

  it('supports social, apps/launch-checks, freelance CRM, durable job queue, pauseAll, and overview snapshot', async () => {
    const channel = await repo.upsertSocialChannel({
      id: 'yt-1',
      departmentId: 'dept-yt',
      projectId: null,
      platform: 'youtube',
      accountId: 'acc-1',
      handle: '@shiraj',
      displayName: 'Shiraj Builds',
      status: 'live',
      autonomyPolicy: 'approval_required',
      lastSyncedAt: Date.now(),
    });
    await repo.upsertSocialMetric({
      channelId: channel.id,
      dateKey: '2026-12-25',
      windowDays: 30,
      videosPosted: 6,
      views: 52000,
      watchHours: 2400,
      likes: 3100,
      comments: 290,
      shares: 140,
      subscribersTotal: 14500,
      subscriberDelta: 720,
      velocityScore: 88,
      topContentTitle: '2027 AI OS',
      topContentViews: 21000,
      analyticsAsOf: '2026-12-23',
    });

    const app = await repo.upsertAppProduct({
      projectId: 'proj-gym',
      departmentId: 'dept-apps',
      appId: 'ai_gym_mentor',
      name: 'AI Gym Mentor',
      kind: 'mobile_app',
      platforms: ['android', 'windows'],
      status: 'active',
      activeVersion: '2.1.0',
      isFeaturedActive: true,
      exePath: null,
      uriScheme: 'gymmentor://',
      webUrl: null,
      repoUrl: null,
      driveFolderId: null,
      spreadsheetId: 'sheet-gym-123',
      allowedActions: ['open', 'start_workout'],
    });
    await repo.upsertAppLaunchCheck({
      productId: app.id,
      category: 'qa',
      label: 'Unit tests green',
      weight: 20,
      completed: true,
      evidenceUrl: null,
    });
    expect(await repo.listAppLaunchChecks(app.id)).toHaveLength(1);

    const lead = await repo.upsertFreelanceLead({
      contactId: null,
      projectId: null,
      platform: 'upwork',
      title: 'Flutter + Electron Analytics Dashboard',
      budgetMin: 2000,
      budgetMax: 4000,
      currency: 'USD',
      stage: 'proposal_drafted',
      matchScore: 92,
      sourceUrl: 'https://www.upwork.com/jobs/123',
      unreadMessagesCount: 1,
      nextFollowupAt: null,
      dedupeKey: 'upwork:job:123',
    });
    await repo.upsertFreelanceProposal({
      leadId: lead.id,
      version: 1,
      bidAmount: 3200,
      currency: 'USD',
      coverLetterMd: 'Tailored proposal draft...',
      draftedBy: 'ai',
      status: 'draft',
      submittedAt: null,
    });

    const now = Date.now();
    const job1 = await repo.enqueueJob({
      idempotencyKey: 'cron:yt-nightly:2026-12-25',
      sourceType: 'cron',
      sourceId: 'cron-yt',
      name: 'YouTube Script Pipeline',
      departmentId: 'dept-yt',
      projectId: null,
      teamId: null,
      directive: 'Draft script for next video',
      timezone: 'Asia/Kolkata',
      category: 'autonomous_safe',
      autonomyPolicy: 'approval_required',
      status: 'queued',
      maxAttempts: 3,
      sideEffectPossible: false,
      scheduledAt: now,
      nextAttemptAt: now,
      startedAt: null,
      finishedAt: null,
      runId: null,
      lastError: null,
    });
    const jobDup = await repo.enqueueJob({
      ...job1.job,
      id: 'different-id',
    });
    expect(job1.inserted).toBe(true);
    expect(jobDup.inserted).toBe(false);

    expect(await repo.getPauseAll()).toBe(false);
    await repo.setPauseAll(true);
    expect(await repo.getPauseAll()).toBe(true);

    const overview = await repo.getOverviewSnapshot('2026-12-25');
    expect(overview.pauseAll).toBe(true);
    expect(overview.socialChannelsCount).toBe(1);
    expect(overview.appProductsCount).toBe(1);
    expect(overview.freelanceLeadsActiveCount).toBe(1);
    expect(overview.freelanceDraftProposalsCount).toBe(1);
    expect(overview.queuedJobsCount).toBe(1);
    expect(overview.nightlyBudgetUsd).toBe(5.0);
  });
});
