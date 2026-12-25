/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import { runMigrations } from '@process/services/database/migrations';
import { CURRENT_DB_VERSION } from '@process/services/database/schema';
import { EcosystemRepository, MorningBriefingService } from '@process/services/ecosystem';
import { createInMemoryTestDb } from '../../pipeline/testDbHelper';

describe('MorningBriefingService', () => {
  let db: ISqliteDriver;
  let repo: EcosystemRepository;
  let service: MorningBriefingService;

  beforeEach(() => {
    db = createInMemoryTestDb();
    runMigrations(db, 49, CURRENT_DB_VERSION);
    repo = new EcosystemRepository(db);
    service = new MorningBriefingService(repo);
  });

  afterEach(() => {
    db.close();
  });

  it('builds offline-first in <100ms, fuses overnight runs/approvals/mobile data, and emits bracket-free TTS', async () => {
    const nowMs = Date.parse('2026-12-25T07:00:00Z');
    const overnightTs = Date.parse('2026-12-25T01:30:00Z');

    // Seed overnight completed job + failed job
    await repo.enqueueJob({
      idempotencyKey: 'job-yt-script-1',
      sourceType: 'cron',
      sourceId: 'cron-yt',
      name: 'YouTube Script Generator (Channel A)',
      departmentId: 'dept-youtube',
      projectId: 'proj-yt-1',
      teamId: null,
      directive: 'Generate 2027 Flutter tutorial script',
      timezone: 'Asia/Kolkata',
      category: 'autonomous_safe',
      autonomyPolicy: 'approval_required',
      status: 'completed',
      maxAttempts: 3,
      sideEffectPossible: false,
      scheduledAt: overnightTs,
      nextAttemptAt: overnightTs,
      startedAt: overnightTs,
      finishedAt: overnightTs + 15 * 60000,
      runId: 'run-yt-1',
      lastError: null,
    });

    // Seed pending publish_record requiring guardrail approval
    db.prepare(
      `INSERT INTO publish_records
         (id, idempotency_key, project_id, platform, content_hash, status, preview_binding_hash, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'pub-ig-1',
      'ig-key-1',
      'proj-ig-1',
      'instagram',
      'sha256:content',
      'awaiting_approval',
      'sha256:preview-binding',
      overnightTs + 30 * 60000,
      overnightTs + 30 * 60000
    );

    // Seed overnight spend in SQLite usage_ledger
    await repo.recordCostEntry({
      runId: 'run-yt-1',
      agentRole: 'specialist',
      provider: 'google',
      model: 'gemini-2.5-pro',
      inputTokens: 10000,
      outputTokens: 3000,
      estimatedCostUsd: 1.45,
      createdAt: overnightTs + 10 * 60000,
    });

    // Seed yesterday's real mobile/Sheets data (Gym Mentor workout + Habit Tracker + Steps + Mood)
    await repo.upsertHabit({
      id: 'h-gym',
      departmentId: 'dept-life',
      projectId: null,
      goalId: null,
      appId: 'habit_tracker',
      externalSheetId: null,
      name: 'Gym Workout',
      category: 'Fitness',
      cadence: 'daily',
      targetValue: 45,
      targetUnit: 'min',
      targetPerWeek: 5,
      active: true,
      colorToken: null,
    });
    await repo.upsertHabitLog({
      habitId: 'h-gym',
      dateKey: '2026-12-24',
      completed: true,
      value: 55,
      unit: 'min',
      notes: null,
      source: 'habit_tracker_sheet',
    });
    await repo.upsertWorkout({
      syncId: 'set-push-1',
      workoutSyncId: 'w-push-2026-12-24',
      dateKey: '2026-12-24',
      startTime: '07:00',
      workoutName: 'Push Day A',
      kind: 'strength',
      durationMinutes: 55,
      exerciseName: 'Bench Press',
      setNumber: 1,
      setType: 'working',
      weight: 80,
      unit: 'kg',
      reps: 8,
      rpe: 8.5,
      rir: 1.5,
      isPr: true,
      distanceKm: null,
      calories: null,
      avgHr: null,
      peakHr: null,
      notes: null,
      source: 'gym_mentor_sheet',
    });
    await repo.upsertStepsDaily({
      dateKey: '2026-12-24',
      steps: 9420,
      goalSteps: 8000,
      distanceKm: 6.9,
      activeMinutes: 48,
      calories: 390,
      hourlySteps: [],
      sourceDevice: 'wearos',
    });
    await repo.upsertHealthDailyLog({
      dateKey: '2026-12-24',
      moodScore: 4,
      energyScore: 4,
      source: 'habit_flow_sheet',
    });

    // Seed Today human + AI tasks
    db.prepare(
      `INSERT INTO org_tasks (id, title, status, priority, execution_owner, horizon, created_at, updated_at)
       VALUES (?, ?, 'todo', 'urgent', 'human', 'today', ?, ?)`
    ).run('task-h1', 'Record YouTube intro', nowMs, nowMs);
    db.prepare(
      `INSERT INTO org_tasks (id, title, status, priority, execution_owner, horizon, created_at, updated_at)
       VALUES (?, ?, 'todo', 'high', 'ai', 'today', ?, ?)`
    ).run('task-a1', 'Draft Instagram carousel copy', nowMs, nowMs);

    const payload = await service.buildMorningBriefing({ nowMs, dateKey: '2026-12-25', kind: 'morning' });

    expect(payload.buildDurationMs).toBeLessThan(100);
    expect(payload.snapshot.autoActionsCount).toBe(1);
    expect(payload.snapshot.waitingApprovalsCount).toBe(1);
    expect(payload.snapshot.overnightSpendUsd).toBeCloseTo(1.45, 2);
    expect(payload.snapshot.nightlyBudgetUsd).toBe(5.0);
    expect(payload.snapshot.yesterdayGymMinutes).toBe(55);
    expect(payload.snapshot.yesterdaySteps).toBe(9420);
    expect(payload.snapshot.yesterdayHabitsCompleted).toBe(1);
    expect(payload.snapshot.yesterdayHabitsTotal).toBe(1);
    expect(payload.snapshot.yesterdayMoodScore).toBe(4);
    expect(payload.waitingForYou[0]).toMatchObject({
      id: 'pub-ig-1',
      kind: 'publish_record',
      previewBindingHash: 'sha256:preview-binding',
      guardrailsPassed: 4,
      guardrailsTotal: 4,
    });
    expect(payload.todaySplit.humanTop3.map((t) => t.id)).toEqual(['task-h1']);
    expect(payload.todaySplit.aiAutonomous.map((t) => t.id)).toEqual(['task-a1']);
    expect(payload.clockGeometry.arcs.length).toBeGreaterThanOrEqual(2);
    // Strict Voice / TTS bracket-free rule
    expect(payload.snapshot.spokenSummary).not.toMatch(/[()[\]{}]/);
    expect(payload.snapshot.spokenSummary).toContain('Good morning.');
  });

  it('updates overnight window on closeTheDay and adapts workload on setMorningEnergy', async () => {
    const nightMs = Date.parse('2026-12-24T22:45:00Z');
    const closed = await service.closeTheDay({
      nowMs: nightMs,
      reflection: 'Finished Phase 2 cleanly and hit legs.',
      nextOvernightNotes: 'Prioritize Flutter release notes.',
      queueOvernightJobs: [
        {
          name: 'Nightly Git Changelog Digest',
          directive: 'Summarize commits across AI Gym Mentor and Habit Tracker',
          departmentId: 'dept-apps',
        },
      ],
    });

    expect(closed.closedAt).toBe(nightMs);
    expect(closed.queuedJobIds).toHaveLength(1);

    const morningMs = Date.parse('2026-12-25T06:45:00Z');
    const morning = await service.buildMorningBriefing({ nowMs: morningMs, dateKey: '2026-12-25' });
    expect(morning.snapshot.sleepWindowStart).toBe(nightMs);
    expect(morning.snapshot.sleepWindowEnd).toBe(morningMs);

    const energyRes = await service.setMorningEnergy(30, { dateKey: '2026-12-25', nowMs: morningMs });
    expect(energyRes.energyPlan.mode).toBe('recovery');
    expect(energyRes.energyPlan.recommendedTop3Cap).toBe(2);
    expect(energyRes.briefing.snapshot.morningEnergyPct).toBe(30);
  });
});
