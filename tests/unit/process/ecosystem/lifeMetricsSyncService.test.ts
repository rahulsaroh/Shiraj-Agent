/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import { runMigrations } from '@process/services/database/migrations';
import { CURRENT_DB_VERSION } from '@process/services/database/schema';
import {
  EcosystemRepository,
  GrowthTrackerService,
  GYM_MENTOR_METRICS_FILENAME,
  HabitHealthService,
  HEALTH_METRICS_FILENAME,
  LIFE_METRICS_FILENAME,
  LifeMetricsSyncService,
} from '@process/services/ecosystem';
import { createInMemoryTestDb } from '../../pipeline/testDbHelper';

describe('LifeMetricsSyncService', () => {
  let db: ISqliteDriver;
  let repo: EcosystemRepository;
  let growthTracker: GrowthTrackerService;
  let tmpRoot: string;

  beforeEach(() => {
    db = createInMemoryTestDb();
    runMigrations(db, 49, CURRENT_DB_VERSION);
    repo = new EcosystemRepository(db);
    EcosystemRepository.setInstance(repo);
    growthTracker = new GrowthTrackerService(repo);
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aionui-life-metrics-'));
    vi.spyOn(os, 'homedir').mockReturnValue(tmpRoot);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 503 })));
  });

  afterEach(() => {
    EcosystemRepository.setInstance(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it('discovers life_metrics.json across org_projects and org_departments subfolders and populates GrowthTrackerService', async () => {
    const ytRoot = path.join(tmpRoot, 'Youtube Projects');
    const brainGymDir = path.join(ytRoot, 'BrainGym Labs');
    const newChannelDir = path.join(ytRoot, 'New Auto Channel');
    fs.mkdirSync(brainGymDir, { recursive: true });
    fs.mkdirSync(newChannelDir, { recursive: true });

    const now = Date.now();
    db.prepare(
      `INSERT INTO org_departments (id, name, workspace_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`
    ).run('dept-yt', 'Youtube', ytRoot, now, now);
    db.prepare(
      `INSERT INTO org_projects (id, name, department_id, workspace_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`
    ).run('proj-bg', 'BrainGym Labs', 'dept-yt', brainGymDir, now, now);

    // 1. Registered project with 7d + 30d windows and contentItems
    fs.writeFileSync(
      path.join(brainGymDir, LIFE_METRICS_FILENAME),
      JSON.stringify({
        schemaVersion: 1,
        platform: 'youtube',
        accountId: 'UC_BRAINGYM_01',
        handle: '@BrainGymLabs',
        displayName: 'BrainGym Labs',
        status: 'live',
        dateKey: '2026-12-27',
        windowDays: 30,
        analyticsAsOf: '2026-12-25',
        metrics: {
          subscribersTotal: 2500,
          subscriberDelta: 120,
          views: 64000,
          watchHours: 412.5,
          videosPosted: 14,
          likes: 3100,
          comments: 190,
          shares: 420,
          velocityScore: 84,
          topContentTitle: 'Only 1% Can Solve This',
          topContentViews: 19000,
        },
        windows: [
          {
            windowDays: 7,
            metrics: {
              subscribersTotal: 2500,
              subscriberDelta: 35,
              views: 15000,
              videosPosted: 4,
              likes: 800,
              comments: 55,
              velocityScore: 88,
            },
          },
          {
            windowDays: 30,
            metrics: {
              subscribersTotal: 2500,
              subscriberDelta: 120,
              views: 64000,
              watchHours: 412.5,
              videosPosted: 14,
              likes: 3100,
              comments: 190,
              unrepliedComments: 7,
              shares: 420,
              velocityScore: 84,
              topContentTitle: 'Only 1% Can Solve This',
              topContentViews: 19000,
            },
          },
        ],
        contentItems: [
          {
            id: 'yt:UC_BRAINGYM_01:vid1',
            title: 'Only 1% Can Solve This',
            format: 'short',
            stage: 'published',
            publishedAt: now - 86_400_000,
            postUrl: 'https://www.youtube.com/watch?v=vid1',
            views: 19000,
            comments: 42,
          },
          {
            id: 'yt:UC_BRAINGYM_01:vid2',
            title: 'Tomorrow Brain Puzzle',
            format: 'short',
            stage: 'scheduled',
            scheduledAt: now + 86_400_000,
            views: 0,
            comments: 0,
          },
        ],
        updatedAt: new Date(now).toISOString(),
      }),
      'utf-8'
    );

    // 2. Brand-new sibling channel folder not yet in org_projects
    fs.writeFileSync(
      path.join(newChannelDir, LIFE_METRICS_FILENAME),
      JSON.stringify({
        schemaVersion: 1,
        platform: 'youtube',
        accountId: 'UC_NEW_02',
        displayName: 'New Auto Channel',
        metrics: {
          subscribersTotal: 500,
          views: 12000,
          videosPosted: 6,
        },
        updatedAt: new Date(now).toISOString(),
      }),
      'utf-8'
    );

    const svc = new LifeMetricsSyncService({ repo });
    const result = await svc.syncAll(now);

    expect(result.filesFound).toBe(2);
    expect(result.channelsSynced).toBe(2);
    expect(result.snapshotsUpserted).toBe(3); // 7d + 30d for BrainGym, 30d for New Auto Channel
    expect(result.contentItemsUpserted).toBe(2);
    expect(result.errors).toEqual([]);

    const summary = await growthTracker.getSocialGrowthSummary({ windowDays: 30, referenceDateKey: '2026-12-27' });
    expect(summary.channels).toHaveLength(2);
    expect(summary.totalSubscribers).toBe(3000);
    expect(summary.totalViews).toBe(76000);
    expect(summary.totalVideosPosted).toBe(20);
    expect(summary.totalComments).toBe(190);
    expect(summary.totalUnrepliedComments).toBe(7);

    const bg = summary.channels.find((c) => c.channel.accountId === 'UC_BRAINGYM_01');
    expect(bg?.latestSnapshot?.unrepliedComments).toBe(7);
    expect(bg?.channel.projectId).toBe('proj-bg');
    expect(bg?.channel.departmentId).toBe('dept-yt');
    expect(bg?.channel.status).toBe('live');
    expect(bg?.channel.autonomyPolicy).toBe('approval_required');
    expect(bg?.scheduledCount).toBe(1);
    expect(bg?.publishedCount).toBe(1);
  });

  it('preserves existing autonomyPolicy, downgrades stale files (>72h), and isolates malformed JSON errors', async () => {
    const channelDir = path.join(tmpRoot, 'Weekly Tech News');
    const brokenDir = path.join(tmpRoot, 'Broken Channel');
    fs.mkdirSync(channelDir, { recursive: true });
    fs.mkdirSync(brokenDir, { recursive: true });

    const now = Date.now();
    // Pre-seed verified auto channel
    await repo.upsertSocialChannel({
      id: 'sch:youtube:uc_wtn',
      departmentId: 'dept-yt',
      projectId: 'proj-wtn',
      platform: 'youtube',
      accountId: 'UC_WTN',
      handle: '@WeeklyTechNews',
      displayName: 'Weekly Tech News',
      status: 'live',
      autonomyPolicy: 'auto_after_verified',
      lastSyncedAt: now - 10_000,
    });

    // Write stale file (5 days old)
    const fiveDaysAgo = now - 5 * 24 * 60 * 60 * 1000;
    fs.writeFileSync(
      path.join(channelDir, LIFE_METRICS_FILENAME),
      JSON.stringify({
        schemaVersion: 1,
        platform: 'youtube',
        accountId: 'UC_WTN',
        displayName: 'Weekly Tech News',
        status: 'live',
        metrics: { subscribersTotal: 900, views: 21000, videosPosted: 5 },
        updatedAt: new Date(fiveDaysAgo).toISOString(),
      }),
      'utf-8'
    );

    // Write malformed JSON in sibling folder
    fs.writeFileSync(path.join(brokenDir, LIFE_METRICS_FILENAME), '{ invalid json', 'utf-8');

    const svc = new LifeMetricsSyncService({ repo, extraScanRoots: [tmpRoot] });
    const summary = await svc.syncAll(now);

    expect(summary.filesFound).toBe(2);
    expect(summary.channelsSynced).toBe(1);
    expect(summary.errors).toHaveLength(1);
    expect(summary.errors[0].filePath).toContain('Broken Channel');

    const channels = await repo.listSocialChannels();
    expect(channels).toHaveLength(1);
    expect(channels[0].autonomyPolicy).toBe('auto_after_verified');
    expect(channels[0].status).toBe('cached_stale');
  });

  it('ingests health_metrics.json (Samsung Health / Google Fit daily batch) into steps, daily health logs, and workouts', async () => {
    const healthDir = path.join(tmpRoot, 'Conditioning and Exercise');
    fs.mkdirSync(healthDir, { recursive: true });

    const now = Date.now();
    fs.writeFileSync(
      path.join(healthDir, HEALTH_METRICS_FILENAME),
      JSON.stringify({
        schemaVersion: 1,
        kind: 'health',
        source: 'samsung_health_google_fit',
        days: [
          {
            dateKey: '2026-12-26',
            steps: 8420,
            goalSteps: 8000,
            distanceKm: 6.4,
            activeMinutes: 58,
            calories: 490,
            sleepHours: 7.4,
            weightKg: 74.8,
            workouts: [
              {
                syncId: 'gfit_act:2026-12-26:80',
                workoutName: 'Weightlifting',
                kind: 'strength',
                durationMinutes: 45,
              },
            ],
          },
          {
            dateKey: '2026-12-27',
            steps: 3150,
            goalSteps: 8000,
            activeMinutes: 25,
            calories: 210,
            sleepHours: 7.1,
          },
        ],
        updatedAt: new Date(now).toISOString(),
      }),
      'utf-8'
    );

    const svc = new LifeMetricsSyncService({ repo, extraScanRoots: [tmpRoot] });
    const summary = await svc.syncAll(now);

    expect(summary.filesFound).toBe(1);
    expect(summary.healthDaysSynced).toBe(2);
    expect(summary.workoutsUpserted).toBe(1);
    expect(summary.errors).toEqual([]);

    const steps26 = await repo.getStepsDaily('2026-12-26');
    expect(steps26?.steps).toBe(8420);
    const log27 = await repo.getHealthDailyLog('2026-12-27');
    expect(log27?.sleepHours).toBe(7.1);
    expect(log27?.exerciseMinutes).toBe(25);
    const workouts = await repo.listWorkouts('2026-12-26', '2026-12-26');
    expect(workouts).toHaveLength(1);
    expect(workouts[0].workoutName).toBe('Weightlifting');
  });

  it('ingests gym_mentor_metrics.json and body composition history into HabitHealthService dashboard payload', async () => {
    const healthDir = path.join(tmpRoot, 'Conditioning and Exercise');
    fs.mkdirSync(healthDir, { recursive: true });

    const now = Date.now();
    fs.writeFileSync(
      path.join(healthDir, HEALTH_METRICS_FILENAME),
      JSON.stringify({
        schemaVersion: 2,
        kind: 'health',
        heightCm: 178,
        days: [
          {
            dateKey: '2026-12-27',
            steps: 6200,
            activeMinutes: 42,
            calories: 380,
            totalCaloriesExpended: 2150,
            heartPoints: 26,
            sleepHours: 7.6,
            restingHr: 58,
            avgHr: 74,
            maxHr: 146,
            weightKg: 76.5,
            bodyFatPct: 22.8,
          },
        ],
        bodyCompositionHistory: [
          {
            dateKey: '2026-12-27',
            weightKg: 76.5,
            bodyFatPct: 22.8,
            bmi: 24.1,
            leanMassKg: 59.1,
            muscleMassKg: 55.2,
            fatMassKg: 17.4,
            visceralFat: 8.4,
          },
        ],
        updatedAt: new Date(now).toISOString(),
      }),
      'utf-8'
    );

    fs.writeFileSync(
      path.join(healthDir, GYM_MENTOR_METRICS_FILENAME),
      JSON.stringify({
        schemaVersion: 1,
        kind: 'gym_mentor',
        source: 'ai_gym_mentor',
        planName: 'Master 6-Day PPL',
        summary: {
          workouts7d: 3,
          workouts30d: 12,
          totalSets30d: 240,
          totalVolume30dKg: 32500,
          avgRecoveryPct: 82,
          totalWorkoutsSynced: 12,
          totalMeasurements: 6,
        },
        muscleRecovery: [
          {
            muscle: 'Chest',
            fatiguePct: 35,
            recoveryPct: 65,
            status: 'recovering',
            lastTrainedAt: '2026-12-26T18:00:00Z',
            hoursSinceTrained: 20,
            setsLast7d: 16,
          },
        ],
        bodyMeasurements: [{ dateKey: '2026-12-27', chestCm: 101, shouldersCm: 121, waistCm: 91, armRightCm: 36.8 }],
        dailyTraining: [
          {
            dateKey: '2026-12-27',
            workoutsCount: 1,
            exercisesCount: 6,
            setsCount: 22,
            volumeKg: 3420,
            durationMinutes: 55,
          },
        ],
        recentWorkouts: [
          {
            syncId: 'gm_test_1',
            dateKey: '2026-12-27',
            workoutName: 'Push 1 Heavy',
            kind: 'strength',
            durationMinutes: 55,
            totalExercises: 6,
            totalSets: 22,
            totalVolumeKg: 3420,
          },
        ],
        topPrs: [
          {
            exerciseName: 'Flat Barbell Bench Press',
            bestWeightKg: 80,
            bestReps: 6,
            bestSetVolumeKg: 480,
            dateKey: '2026-12-27',
          },
        ],
        updatedAt: new Date(now).toISOString(),
      }),
      'utf-8'
    );

    const svc = new LifeMetricsSyncService({ repo, extraScanRoots: [tmpRoot] });
    const summary = await svc.syncAll(now);
    expect(summary.errors).toEqual([]);
    expect(summary.filesFound).toBeGreaterThanOrEqual(2);

    const habitHealth = new HabitHealthService(repo);
    const dashboard = await habitHealth.getLifeHealthDashboard('2026-12-27');

    expect(dashboard.latestBiometrics.bmi).toBe(24.1);
    expect(dashboard.latestBiometrics.leanMassKg).toBe(59.1);
    expect(dashboard.latestBiometrics.totalCalories7dTotal).toBe(2150);
    expect(dashboard.latestBiometrics.avgHr).toBe(74);
    expect(dashboard.bodyCompositionHistory).toHaveLength(1);
    expect(dashboard.gymMentor?.planName).toBe('Master 6-Day PPL');
    expect(dashboard.gymMentor?.muscleRecovery[0].muscle).toBe('Chest');
    expect(dashboard.gymMentor?.bodyMeasurements[0].chestCm).toBe(101);
  });

  it('ingests unrepliedComments from life_metrics.json and rolls up totalComments and totalUnrepliedComments', async () => {
    const channelDir = path.join(tmpRoot, 'Weekly Tech Brief');
    fs.mkdirSync(channelDir, { recursive: true });
    const filePath = path.join(channelDir, LIFE_METRICS_FILENAME);
    const now = Date.now();

    fs.writeFileSync(
      filePath,
      JSON.stringify({
        schemaVersion: 1,
        platform: 'youtube',
        accountId: 'UC_WTB_TEST',
        displayName: 'Weekly Tech Brief',
        status: 'live',
        dateKey: '2026-12-27',
        windowDays: 30,
        metrics: {
          subscribersTotal: 28,
          views: 1137,
          videosPosted: 5,
          comments: 10,
          unrepliedComments: 3,
        },
        updatedAt: new Date(now).toISOString(),
      }),
      'utf-8'
    );

    const svc = new LifeMetricsSyncService({ repo });
    await svc.ingestFile(filePath, { nowMs: now });

    const summary = await growthTracker.getSocialGrowthSummary({ windowDays: 30, referenceDateKey: '2026-12-27' });
    expect(summary.totalViews).toBe(1137);
    expect(summary.totalComments).toBe(10);
    expect(summary.totalUnrepliedComments).toBe(3);
    expect(summary.channels[0]?.latestSnapshot?.unrepliedComments).toBe(3);

    // Ingest next day snapshot and verify daily gain/loss delta computation
    fs.writeFileSync(
      filePath,
      JSON.stringify({
        schemaVersion: 1,
        platform: 'youtube',
        accountId: 'UC_WTB_TEST',
        displayName: 'Weekly Tech Brief',
        status: 'live',
        dateKey: '2026-12-28',
        windowDays: 30,
        metrics: {
          subscribersTotal: 26,
          views: 1260,
          videosPosted: 5,
          comments: 14,
          unrepliedComments: 1,
        },
        updatedAt: new Date(now + 86_400_000).toISOString(),
      }),
      'utf-8'
    );
    await svc.ingestFile(filePath, { nowMs: now + 86_400_000 });

    const nextDay = await growthTracker.getSocialGrowthSummary({ windowDays: 30, referenceDateKey: '2026-12-28' });
    expect(nextDay.dailyDelta.baselineDateKey).toBe('2026-12-27');
    expect(nextDay.dailyDelta.viewsDelta).toBe(123);
    expect(nextDay.dailyDelta.subscribersDelta).toBe(-2);
    expect(nextDay.dailyDelta.commentsDelta).toBe(4);
    expect(nextDay.dailyDelta.unrepliedCommentsDelta).toBe(-2);
    expect(nextDay.channels[0]?.dailyDelta.viewsDelta).toBe(123);
    expect(nextDay.channels[0]?.dailyDelta.subscribersDelta).toBe(-2);
  });
});
