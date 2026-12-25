/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import { runMigrations } from '@process/services/database/migrations';
import { CURRENT_DB_VERSION } from '@process/services/database/schema';
import {
  EcosystemRepository,
  FreelancePipelineService,
  GrowthTrackerService,
  HabitHealthService,
} from '@process/services/ecosystem';
import { executeOrgStateTool } from '@process/services/org/orgStateToolExecutor';
import { createInMemoryTestDb } from '../../pipeline/testDbHelper';

describe('Ecosystem Domain Services & Root CEO Mentor Tools', () => {
  let db: ISqliteDriver;
  let repo: EcosystemRepository;
  let habitHealth: HabitHealthService;
  let growthTracker: GrowthTrackerService;
  let freelance: FreelancePipelineService;

  beforeEach(() => {
    db = createInMemoryTestDb();
    runMigrations(db, 49, CURRENT_DB_VERSION);
    repo = new EcosystemRepository(db);
    EcosystemRepository.setInstance(repo);
    habitHealth = new HabitHealthService(repo);
    growthTracker = new GrowthTrackerService(repo);
    freelance = new FreelancePipelineService(repo);
  });

  afterEach(() => {
    EcosystemRepository.setInstance(null);
    db.close();
  });

  it('HabitHealthService tracks Mountain Climb habits, increments goal lineage, check-ins, and Weekly Mentor Letter', async () => {
    db.prepare(
      `INSERT INTO org_goals (id, name, status, horizon, metric_label, metric_current, metric_target, metric_unit, created_at, updated_at)
       VALUES (?, ?, 'active', 'year_2027', 'Meditations', 10, 200, 'sessions', ?, ?)`
    ).run('goal-calm-2027', '200 Meditation Sessions in 2027', Date.now(), Date.now());

    await repo.upsertHabit({
      id: 'h-meditate',
      departmentId: 'dept-life',
      projectId: null,
      goalId: 'goal-calm-2027',
      appId: 'habit_tracker',
      externalSheetId: null,
      name: 'Morning Meditation',
      category: 'Mind',
      cadence: 'daily',
      targetValue: 1,
      targetUnit: 'session',
      targetPerWeek: 7,
      active: true,
      colorToken: null,
    });

    const logged = await habitHealth.logHabitCompletion({
      habitId: 'h-meditate',
      dateKey: '2026-12-25',
      completed: true,
    });
    expect(logged.goalIncremented).toBe(true);
    expect(logged.climb?.altitudeSteps).toBe(1);

    const goalRow = db.prepare('SELECT metric_current FROM org_goals WHERE id = ?').get('goal-calm-2027') as {
      metric_current: number;
    };
    expect(goalRow.metric_current).toBe(11);

    const checkin = await habitHealth.recordDailyCheckin({
      dateKey: '2026-12-25',
      moodScore: 5,
      energyScore: 4,
      sleepHours: 7.8,
      exerciseMinutes: 45,
      steps: 8600,
      waterGlasses: 8,
      medicinesTaken: ['Vitamin D3', 'Magnesium'],
    });
    expect(checkin.readiness.score).toBeGreaterThanOrEqual(80);
    expect(checkin.medicinesTaken).toEqual(['Vitamin D3', 'Magnesium']);

    const letter = await habitHealth.buildWeeklyMentorLetterContext('2026-12-25');
    expect(letter.letterMarkdown).toContain('# Weekly Mentor Letter');
    expect(letter.balanceWheel.slices.length).toBe(5);
  });

  it('GrowthTrackerService enforces graduated AutonomyPolicy, Launch-Readiness Rubric, local Git reader, and ROI Waterfall', async () => {
    await repo.upsertSocialChannel({
      id: 'ch-yt-1',
      departmentId: 'dept-yt',
      projectId: null,
      platform: 'youtube',
      accountId: 'yt-acc-1',
      handle: '@shirajdev',
      displayName: 'Shiraj Dev',
      status: 'unconnected',
      autonomyPolicy: 'approval_required',
      lastSyncedAt: null,
    });

    // Must block auto_after_verified before live verification!
    await expect(
      growthTracker.setChannelAutonomyPolicy('ch-yt-1', 'auto_after_verified', { verifiedAccount: false })
    ).rejects.toThrow(/account verification/i);

    // Mark live + verified -> graduation allowed
    await repo.upsertSocialChannel({
      id: 'ch-yt-1',
      departmentId: 'dept-yt',
      projectId: null,
      platform: 'youtube',
      accountId: 'yt-acc-1',
      handle: '@shirajdev',
      displayName: 'Shiraj Dev',
      status: 'live',
      autonomyPolicy: 'approval_required',
      lastSyncedAt: Date.now(),
    });
    const graduated = await growthTracker.setChannelAutonomyPolicy('ch-yt-1', 'auto_after_verified', {
      verifiedAccount: true,
    });
    expect(graduated.autonomyPolicy).toBe('auto_after_verified');

    // App Launch-Readiness Rubric
    await repo.upsertAppProduct({
      id: 'app-gym-mentor',
      projectId: null,
      departmentId: 'dept-apps',
      appId: 'ai_gym_mentor',
      name: 'AI Gym Mentor',
      kind: 'mobile_app',
      platforms: ['android'],
      status: 'beta',
      activeVersion: '2.1.0',
      isFeaturedActive: true,
      exePath: null,
      uriScheme: 'gymmentor://',
      webUrl: null,
      repoUrl: null,
      driveFolderId: null,
      spreadsheetId: null,
      allowedActions: ['open'],
    });
    const checkRes = await growthTracker.recordLaunchCheck({
      productId: 'app-gym-mentor',
      category: 'features',
      label: 'SyncSchemaV2 stable',
      completed: true,
    });
    expect(checkRes.readiness.score).toBe(30);
    expect(checkRes.readiness.singleBottleneck).not.toBeNull();

    // Safe read-only Git repo summary against current AIonUI repo root
    const gitSummary = await growthTracker.readLocalGitRepoSummary(process.cwd(), 3);
    expect(gitSummary.available).toBe(true);
    expect(gitSummary.recentCommits.length).toBeGreaterThan(0);

    // ROI analytics
    await repo.addRoiEntry({
      id: 'roi-1',
      departmentId: 'Freelance',
      projectId: null,
      label: 'Client milestone',
      kind: 'revenue',
      amount: 950,
      currency: 'USD',
      dateKey: '2026-12-24',
      notes: null,
    });
    const roi = await growthTracker.getRoiAnalytics({ referenceDateKey: '2026-12-25', months: 3 });
    expect(roi.waterfall.totalRevenueUsd).toBe(950);
    expect(roi.monthlySeries).toHaveLength(3);
  });

  it('FreelancePipelineService enforces strict Green-Zone human-only submission', async () => {
    const lead = await freelance.upsertLeadWithScore({
      id: 'lead-upwork-1',
      contactId: null,
      projectId: null,
      platform: 'upwork',
      title: 'Build Flutter + AI Fitness App with Sync',
      budgetMin: 800,
      budgetMax: 1500,
      currency: 'USD',
      stage: 'lead',
      sourceUrl: 'https://www.upwork.com/jobs/example',
      unreadMessagesCount: 0,
      nextFollowupAt: null,
      dedupeKey: 'upwork:example',
    });
    expect(lead.matchScore).toBeGreaterThanOrEqual(75);

    const drafted = await freelance.draftProposal({
      leadId: lead.id,
      highlights: ['Built AI Gym Mentor with Drift + Sheets sync'],
    });
    expect(drafted.workflowStatus).toBe('draft');
    expect(drafted.proposal.status).toBe('draft');

    // Automated / unconfirmed submit MUST be blocked!
    await expect(
      freelance.markProposalSubmittedByHuman(drafted.proposal.id, {
        confirmedByHuman: true,
        actorKind: 'ai',
      })
    ).rejects.toThrow(/Green-Zone compliance/i);

    const copied = await freelance.markProposalCopied(drafted.proposal.id);
    expect(copied.workflowStatus).toBe('copied');

    const submitted = await freelance.markProposalSubmittedByHuman(drafted.proposal.id, {
      confirmedByHuman: true,
      actorKind: 'human',
    });
    expect(submitted.workflowStatus).toBe('submitted_by_human');
    expect(submitted.proposal.status).toBe('submitted');
  });

  it('Root CEO mentor tools execute cleanly via executeOrgStateTool', async () => {
    await repo.upsertAppProduct({
      id: 'app-step-count',
      projectId: null,
      departmentId: 'dept-apps',
      appId: 'step_count',
      name: 'Step count',
      kind: 'mobile_app',
      platforms: ['android'],
      status: 'building',
      activeVersion: '0.9.0',
      isFeaturedActive: false,
      exePath: null,
      uriScheme: null,
      webUrl: null,
      repoUrl: null,
      driveFolderId: null,
      spreadsheetId: null,
      allowedActions: [],
    });
    await freelance.upsertLeadWithScore({
      id: 'lead-ceo-1',
      contactId: null,
      projectId: null,
      platform: 'freelancer',
      title: 'TypeScript Electron Dashboard Developer',
      budgetMin: 500,
      budgetMax: 900,
      currency: 'USD',
      stage: 'qualified',
      sourceUrl: null,
      unreadMessagesCount: 0,
      nextFollowupAt: null,
      dedupeKey: null,
    });

    const checkin = (await executeOrgStateTool('log_life_checkin', {
      dateKey: '2026-12-25',
      moodScore: 4,
      steps: 7800,
      exerciseMinutes: 40,
    })) as { readiness: { score: number } };
    expect(checkin.readiness.score).toBeGreaterThan(0);

    const check = (await executeOrgStateTool('record_app_launch_check', {
      productId: 'app-step-count',
      category: 'qa',
      label: 'Health Connect sync verified',
      completed: true,
    })) as { readiness: { score: number } };
    expect(check.readiness.score).toBe(20);

    const draft = (await executeOrgStateTool('draft_freelance_proposal', {
      leadId: 'lead-ceo-1',
      bidAmount: 750,
    })) as { workflowStatus: string };
    expect(draft.workflowStatus).toBe('draft');

    const briefing = (await executeOrgStateTool('get_morning_briefing', {
      dateKey: '2026-12-25',
    })) as { snapshot: { spokenSummary: string } };
    expect(briefing.snapshot.spokenSummary).not.toMatch(/[()[\]{}]/);

    const plan = (await executeOrgStateTool('get_today_action_plan', {
      dateKey: '2026-12-25',
      energyPct: 65,
    })) as { dateKey: string };
    expect(plan.dateKey).toBe('2026-12-25');

    const approved = (await executeOrgStateTool('approve_ai_daily_plan', {
      dateKey: '2026-12-25',
    })) as { approved: boolean };
    expect(approved.approved).toBe(true);

    const snapshot = (await executeOrgStateTool('get_ecosystem_snapshot', {
      dateKey: '2026-12-25',
    })) as { apps: Array<{ id: string }> };
    expect(snapshot.apps.some((a) => a.id === 'app-step-count')).toBe(true);

    const letter = (await executeOrgStateTool('generate_weekly_mentor_letter', {
      referenceDateKey: '2026-12-25',
    })) as { letterMarkdown: string };
    expect(letter.letterMarkdown).toContain('# Weekly Mentor Letter');
  });
});
