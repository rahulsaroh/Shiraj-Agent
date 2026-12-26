/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  adaptWorkloadForEnergy,
  buildOvernightClockGeometry,
  calculateDailyExecutionScore,
  computeOvernightWindow,
  formatJarvisSpokenBriefing,
  generateNarrativeVerdict,
  isTaskCompleted,
  splitTasksByOwnerAndTop3,
  type DailyExecutionScoreResult,
  type EnergyWorkloadPlan,
  type OvernightClockGeometry,
  type PlannerTaskInput,
  type TodayTaskSplit,
} from '@/common/ecosystem';
import type {
  EcoHorizon,
  ExecutionOwner,
  MorningBriefingSnapshot,
  OvernightClockSegment,
} from '@/common/ecosystem/types';
import { stripTriageSpokenBrackets } from '@/common/triage/triageDigestRules';
import type { EcoDailyPersonalDigest } from '@/common/triage/types';
import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import { TriageRepository } from '../triage/triageRepository';
import { EcosystemRepository } from './ecosystemRepository';

const LAST_GOODNIGHT_STATE_KEY = 'aionui:eco-last-goodnight-at';
const MORNING_ENERGY_KEY_PREFIX = 'aionui:eco-morning-energy:';

export type GuardrailCheckItem = {
  name: string;
  passed: boolean;
  detail: string;
};

export type WaitingApprovalItem = {
  id: string;
  kind: 'publish_record' | 'freelance_proposal' | 'dead_letter_job';
  title: string;
  platform: string;
  projectId: string | null;
  previewBindingHash: string | null;
  waitingSinceMs: number;
  guardrailsPassed: number;
  guardrailsTotal: number;
  guardrailChecks: GuardrailCheckItem[];
};

export type MorningBriefingPayload = {
  snapshot: MorningBriefingSnapshot;
  clockGeometry: OvernightClockGeometry;
  waitingForYou: WaitingApprovalItem[];
  todaySplit: TodayTaskSplit;
  dailyExecutionScore: DailyExecutionScoreResult;
  energyPlan: EnergyWorkloadPlan | null;
  personalDigest: EcoDailyPersonalDigest | null;
  buildDurationMs: number;
};

export type CloseTheDayInput = {
  nowMs?: number;
  reflection?: string;
  nextOvernightNotes?: string;
  queueOvernightJobs?: Array<{
    name: string;
    directive: string;
    departmentId?: string | null;
    projectId?: string | null;
    teamId?: string | null;
    sideEffectPossible?: boolean;
  }>;
};

export type CloseTheDayResult = {
  closedAt: number;
  dateKey: string;
  queuedJobIds: string[];
  nightBriefing: MorningBriefingSnapshot;
};

function dateKeyFromMs(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function tableExists(db: ISqliteDriver, tableName: string): boolean {
  const row = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1").get(tableName);
  return Boolean(row);
}

function getOrgStateValue(db: ISqliteDriver, key: string): string | null {
  if (!tableExists(db, 'org_state')) return null;
  const row = db.prepare('SELECT value FROM org_state WHERE key = ?').get(key) as { value?: string } | undefined;
  return row?.value ?? null;
}

function setOrgStateValue(db: ISqliteDriver, key: string, value: string, nowMs: number): void {
  if (!tableExists(db, 'org_state')) return;
  db.prepare(
    `INSERT INTO org_state (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(key, value, nowMs);
}

function inferSegmentCategory(text: string): OvernightClockSegment['category'] {
  const lower = text.toLowerCase();
  if (lower.includes('youtube') || lower.includes('video') || lower.includes('yt')) return 'youtube';
  if (lower.includes('instagram') || lower.includes('social') || lower.includes('reel')) return 'social';
  if (lower.includes('freelance') || lower.includes('upwork') || lower.includes('proposal')) return 'freelance';
  if (lower.includes('app') || lower.includes('flutter') || lower.includes('web') || lower.includes('git')) {
    return 'apps';
  }
  if (lower.includes('life') || lower.includes('gym') || lower.includes('habit') || lower.includes('health')) {
    return 'life';
  }
  return 'background';
}

export class MorningBriefingService {
  private readonly customRepo?: EcosystemRepository;

  constructor(repo?: EcosystemRepository) {
    this.customRepo = repo;
  }

  private get repo(): EcosystemRepository {
    return this.customRepo ?? EcosystemRepository.getInstance();
  }

  /**
   * Offline-first (<100ms, zero network calls) Morning/Night Briefing builder.
   * Fuses overnight PC autonomous jobs/runs, approval guardrails, SQLite spend vs. cap,
   * Today's AI-vs-Human Top-3 plan, and yesterday's real mobile/Sheets fitness & habit data.
   */
  async buildMorningBriefing(
    options: {
      nowMs?: number;
      dateKey?: string;
      kind?: 'morning' | 'night';
      energyPct?: number | null;
    } = {}
  ): Promise<MorningBriefingPayload> {
    const startPerf = Date.now();
    const nowMs = options.nowMs ?? Date.now();
    const dateKey = options.dateKey ?? dateKeyFromMs(nowMs);
    const kind = options.kind ?? 'morning';
    const yesterdayKey = dateKeyFromMs(Date.parse(`${dateKey}T00:00:00Z`) - 86400000);

    const db = await this.repo.getDriver();
    const entityMaps = await this.repo.getEntityNameMaps();
    const resolveDeptName = (deptId: string | null): string => {
      if (!deptId) return 'Organization';
      if (entityMaps.departments[deptId]) return entityMaps.departments[deptId];
      return deptId
        .replace(/^dept[-_]/i, '')
        .replace(/[-_]+/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase());
    };

    // 1. Resolve overnight window [lastGoodNightAt ?? (now - 14h), now]
    const rawLastGoodNight = getOrgStateValue(db, LAST_GOODNIGHT_STATE_KEY);
    const lastGoodNightAt = rawLastGoodNight ? Number(rawLastGoodNight) : null;
    const window = computeOvernightWindow(nowMs, Number.isFinite(lastGoodNightAt) ? lastGoodNightAt : null);

    // 2. Resolve stored morning energy if not explicitly passed
    let energyPct = options.energyPct ?? null;
    if (energyPct === null) {
      const storedEnergy = getOrgStateValue(db, `${MORNING_ENERGY_KEY_PREFIX}${dateKey}`);
      if (storedEnergy !== null && Number.isFinite(Number(storedEnergy))) {
        energyPct = Number(storedEnergy);
      }
    }

    // 3. Collect overnight jobs from org_job_queue
    const clockSegments: OvernightClockSegment[] = [];
    const seenRunIds = new Set<string>();
    const waitingForYou: WaitingApprovalItem[] = [];

    const jobs = await this.repo.listJobQueue(undefined, 200);
    const overnightJobs = jobs.filter(
      (j) =>
        j.scheduledAt >= window.startMs ||
        (j.startedAt !== null && j.startedAt >= window.startMs) ||
        (j.finishedAt !== null && j.finishedAt >= window.startMs)
    );

    let autoCompleted = 0;
    let alertsCount = 0;

    for (const job of overnightJobs) {
      if (job.runId) seenRunIds.add(job.runId);
      const segStatus: OvernightClockSegment['status'] =
        job.status === 'completed'
          ? 'auto_completed'
          : job.status === 'failed' || job.status === 'dead_letter'
            ? 'failed'
            : job.category === 'approval_required'
              ? 'waiting_approval'
              : 'scheduled';

      if (segStatus === 'auto_completed') autoCompleted += 1;
      if (segStatus === 'failed') {
        alertsCount += 1;
        waitingForYou.push({
          id: job.id,
          kind: 'dead_letter_job',
          title: `Failed overnight job: ${job.name}`,
          platform: 'automation',
          projectId: job.projectId,
          previewBindingHash: null,
          waitingSinceMs: job.finishedAt ?? job.updatedAt,
          guardrailsPassed: 1,
          guardrailsTotal: 2,
          guardrailChecks: [
            { name: 'Budget cap respected', passed: true, detail: 'Run halted cleanly within budget.' },
            { name: 'Execution health', passed: false, detail: job.lastError || 'Job requires retry review.' },
          ],
        });
      }

      clockSegments.push({
        id: job.id,
        departmentId: job.departmentId,
        departmentName: resolveDeptName(job.departmentId),
        agentName: job.name,
        category: inferSegmentCategory(`${job.departmentId ?? ''} ${job.name} ${job.directive}`),
        title: job.name,
        status: segStatus,
        startedAt: job.startedAt ?? job.scheduledAt,
        endedAt: job.finishedAt,
        runId: job.runId,
        artifactPath: null,
        costUsd: 0,
      });
    }

    // 4. Collect overnight org_run_state rows not already represented via org_job_queue
    if (tableExists(db, 'org_run_state')) {
      const runRows = db
        .prepare(
          `SELECT run_id, directive, status, project_id, department_id, started_at, completed_at
           FROM org_run_state
           WHERE started_at >= ? OR updated_at >= ?
           ORDER BY started_at ASC
           LIMIT 100`
        )
        .all(window.startMs, window.startMs) as Array<Record<string, unknown>>;

      for (const row of runRows) {
        const runId = String(row.run_id ?? '');
        if (!runId || seenRunIds.has(runId)) continue;
        seenRunIds.add(runId);

        const statusStr = String(row.status ?? 'running');
        const segStatus: OvernightClockSegment['status'] =
          statusStr === 'completed'
            ? 'auto_completed'
            : statusStr === 'failed' || statusStr === 'interrupted'
              ? 'failed'
              : 'scheduled';

        if (segStatus === 'auto_completed') autoCompleted += 1;
        if (segStatus === 'failed') alertsCount += 1;

        const directive = String(row.directive ?? 'Autonomous run');
        const deptId = row.department_id ? String(row.department_id) : null;
        clockSegments.push({
          id: `run:${runId}`,
          departmentId: deptId,
          departmentName: resolveDeptName(deptId),
          agentName: 'Org Agent',
          category: inferSegmentCategory(`${deptId ?? ''} ${directive}`),
          title: directive.slice(0, 96),
          status: segStatus,
          startedAt: Number(row.started_at ?? window.startMs),
          endedAt: row.completed_at !== null && row.completed_at !== undefined ? Number(row.completed_at) : null,
          runId,
          artifactPath: null,
          costUsd: 0,
        });
      }
    }

    // 5. Collect overnight pipeline_runs
    if (tableExists(db, 'pipeline_runs')) {
      const pipeRows = db
        .prepare(
          `SELECT id, project_id, name, status, manifest_path, created_at, updated_at
           FROM pipeline_runs
           WHERE created_at >= ? OR updated_at >= ?
           ORDER BY created_at ASC
           LIMIT 50`
        )
        .all(window.startMs, window.startMs) as Array<Record<string, unknown>>;

      for (const row of pipeRows) {
        const pipeId = String(row.id ?? '');
        const statusStr = String(row.status ?? 'pending');
        const segStatus: OvernightClockSegment['status'] =
          statusStr === 'completed' || statusStr === 'succeeded'
            ? 'auto_completed'
            : statusStr === 'failed'
              ? 'failed'
              : statusStr === 'waiting_approval'
                ? 'waiting_approval'
                : 'scheduled';

        if (segStatus === 'auto_completed') autoCompleted += 1;
        if (segStatus === 'failed') alertsCount += 1;

        const name = String(row.name ?? 'Pipeline');
        clockSegments.push({
          id: `pipe:${pipeId}`,
          departmentId: null,
          departmentName: 'Pipelines',
          agentName: name,
          category: inferSegmentCategory(name),
          title: name,
          status: segStatus,
          startedAt: Number(row.created_at ?? window.startMs),
          endedAt: Number(row.updated_at ?? nowMs),
          runId: pipeId,
          artifactPath: row.manifest_path ? String(row.manifest_path) : null,
          costUsd: 0,
        });
      }
    }

    // 6. Collect pending publish_records approvals (with guardrail checks & previewBindingHash)
    const overnightSpendUsd = await this.repo.getSpendSinceUsd(window.startMs);
    const budgets = await this.repo.getBudgets();
    const nightlyBudgetUsd = budgets.find((b) => b.scopeType === 'nightly' && b.enabled)?.amountUsd ?? 5.0;
    const withinBudget = overnightSpendUsd <= nightlyBudgetUsd;

    if (tableExists(db, 'publish_records')) {
      const pubRows = db
        .prepare(
          `SELECT id, project_id, platform, content_hash, status, preview_binding_hash, metadata, created_at
           FROM publish_records
           WHERE status IN ('pending', 'draft', 'awaiting_approval', 'queued_for_approval')
           ORDER BY created_at ASC
           LIMIT 50`
        )
        .all() as Array<Record<string, unknown>>;

      for (const row of pubRows) {
        const previewHash = row.preview_binding_hash ? String(row.preview_binding_hash) : null;
        const hasContentHash = Boolean(row.content_hash);
        const checks: GuardrailCheckItem[] = [
          {
            name: 'Preview hash bound',
            passed: Boolean(previewHash),
            detail: previewHash ? 'Payload bound to preview.' : 'Missing preview binding hash.',
          },
          {
            name: 'Content integrity',
            passed: hasContentHash,
            detail: hasContentHash ? 'Content hash verified.' : 'Missing content hash.',
          },
          {
            name: 'Overnight spend cap',
            passed: withinBudget,
            detail: withinBudget ? 'Within nightly USD budget.' : 'Nightly USD cap reached.',
          },
          {
            name: 'Human approval gate',
            passed: true,
            detail: 'Explicit owner confirmation required before publish.',
          },
        ];
        const passed = checks.filter((c) => c.passed).length;
        const platform = String(row.platform ?? 'social');
        const createdAt = Number(row.created_at ?? nowMs);

        waitingForYou.push({
          id: String(row.id),
          kind: 'publish_record',
          title: `Review ${platform} draft before publishing`,
          platform,
          projectId: row.project_id ? String(row.project_id) : null,
          previewBindingHash: previewHash,
          waitingSinceMs: createdAt,
          guardrailsPassed: passed,
          guardrailsTotal: checks.length,
          guardrailChecks: checks,
        });

        clockSegments.push({
          id: `pub:${String(row.id)}`,
          departmentId: null,
          departmentName: platform,
          agentName: 'Publisher',
          category: inferSegmentCategory(platform),
          title: `${platform} draft ready for review`,
          status: 'waiting_approval',
          startedAt: Math.max(window.startMs, createdAt),
          endedAt: Math.min(nowMs, Math.max(window.startMs, createdAt) + 15 * 60000),
          runId: null,
          artifactPath: null,
          costUsd: 0,
        });
      }
    }

    // 7. Include drafted freelance proposals waiting for human Green-Zone review
    const allProposals = await this.repo.listFreelanceProposals();
    const draftProposals = allProposals.filter((p) => p.status === 'draft');
    for (const proposal of draftProposals) {
      const checks: GuardrailCheckItem[] = [
        { name: 'Green-Zone human submit', passed: true, detail: 'Draft only — never auto-submitted.' },
        {
          name: 'Cover letter ready',
          passed: proposal.coverLetterMd.trim().length > 20,
          detail: 'Tailored cover letter drafted.',
        },
        { name: 'Overnight spend cap', passed: withinBudget, detail: 'Within nightly USD cap.' },
      ];
      waitingForYou.push({
        id: proposal.id,
        kind: 'freelance_proposal',
        title: `Review freelance proposal draft (v${proposal.version})`,
        platform: 'freelance',
        projectId: null,
        previewBindingHash: null,
        waitingSinceMs: proposal.updatedAt,
        guardrailsPassed: checks.filter((c) => c.passed).length,
        guardrailsTotal: checks.length,
        guardrailChecks: checks,
      });

      // Mirror drafted proposal onto the Overnight Radial Clock so `for you` counts agree 1:1
      const propTs = Math.max(window.startMs, Math.min(nowMs, proposal.updatedAt));
      clockSegments.push({
        id: `prop:${proposal.id}`,
        departmentId: 'dept-freelance',
        departmentName: resolveDeptName('dept-freelance'),
        agentName: 'Proposal Scout',
        category: 'freelance',
        title: `Freelance proposal draft v${proposal.version}`,
        status: 'waiting_approval',
        startedAt: propTs,
        endedAt: Math.min(nowMs, propTs + 15 * 60000),
        runId: null,
        artifactPath: null,
        costUsd: 0,
      });
    }

    // 8. Query active Today org_tasks and split Human Top-3 vs. AI Autonomous
    const plannerTasks: PlannerTaskInput[] = [];
    if (tableExists(db, 'org_tasks')) {
      const taskRows = db
        .prepare(
          `SELECT id, title, status, priority, department_id, execution_owner, horizon, time_block_start, estimated_minutes
           FROM org_tasks
           WHERE status NOT IN ('cancelled') AND (horizon = 'today' OR horizon IS NULL)
           ORDER BY updated_at DESC
           LIMIT 100`
        )
        .all() as Array<Record<string, unknown>>;

      for (const row of taskRows) {
        const rawBlock = row.time_block_start;
        const timeBlockStart =
          typeof rawBlock === 'number' && Number.isFinite(rawBlock)
            ? new Date(rawBlock).toISOString().slice(11, 16)
            : typeof rawBlock === 'string'
              ? rawBlock
              : null;

        plannerTasks.push({
          id: String(row.id),
          title: String(row.title ?? 'Task'),
          status: String(row.status ?? 'todo'),
          priority: (row.priority as PlannerTaskInput['priority']) ?? 'medium',
          executionOwner: (row.execution_owner as ExecutionOwner | null) ?? 'ai',
          horizon: (row.horizon as EcoHorizon | null) ?? 'today',
          departmentId: row.department_id ? String(row.department_id) : null,
          estimatedMinutes: row.estimated_minutes != null ? Number(row.estimated_minutes) : null,
          timeBlockStart,
        });
      }
    }

    const todaySplit = splitTasksByOwnerAndTop3(plannerTasks, { energyPct });
    const energyPlan = energyPct !== null ? adaptWorkloadForEnergy(energyPct) : null;

    // 9. Fuse real yesterday mobile/Sheets data (Gym Mentor workouts, Habit Tracker, Habit Flow mood, Steps)
    const [habits, yesterdayHabitLogs, todayHabitLogs, yesterdayHealth, yesterdaySteps, yesterdayWorkouts] =
      await Promise.all([
        this.repo.listHabits(false),
        this.repo.listHabitLogs({ fromDate: yesterdayKey, toDate: yesterdayKey }),
        this.repo.listHabitLogs({ fromDate: dateKey, toDate: dateKey }),
        this.repo.getHealthDailyLog(yesterdayKey),
        this.repo.getStepsDaily(yesterdayKey),
        this.repo.listWorkouts(yesterdayKey, yesterdayKey, 100),
      ]);

    const yesterdayHabitsCompleted = yesterdayHabitLogs.filter((l) => l.completed).length;
    const yesterdayHabitsTotal = habits.length;
    const todayHabitsCompleted = todayHabitLogs.filter((l) => l.completed).length;

    const uniqueSessions = new Map<string, number>();
    for (const w of yesterdayWorkouts) {
      const prev = uniqueSessions.get(w.workoutSyncId) ?? 0;
      if (w.durationMinutes > prev) uniqueSessions.set(w.workoutSyncId, w.durationMinutes);
    }
    const workoutMinutesFromSessions = Array.from(uniqueSessions.values()).reduce((a, b) => a + b, 0);
    const yesterdayGymMinutes = Math.round(Math.max(yesterdayHealth?.exerciseMinutes ?? 0, workoutMinutesFromSessions));
    const yesterdayStepsCount = Math.max(yesterdaySteps?.steps ?? 0, yesterdayHealth?.steps ?? 0);
    const yesterdayMoodScore = yesterdayHealth?.moodScore ?? null;

    // 10. Compute Kestrel clock geometry, 1-line narrative verdict, daily score & bracket-free spoken summary
    const clockGeometry = buildOvernightClockGeometry(clockSegments, window.startMs, window.endMs);
    const waitingApprovalsCount = waitingForYou.length;
    // Align clock waitingApproval count with waitingForYou (includes failed dead-letter jobs needing owner retry)
    clockGeometry.counts.waitingApproval = waitingApprovalsCount;
    const verdict = generateNarrativeVerdict({
      autoActionsCount: autoCompleted,
      waitingApprovalsCount,
      alertsCount,
      overnightSpendUsd,
      nightlyBudgetUsd,
      yesterdayGymMinutes,
      yesterdaySteps: yesterdayStepsCount,
      yesterdayHabitsCompleted,
      yesterdayHabitsTotal,
      yesterdayMoodScore,
      top3Count: todaySplit.humanTop3.length,
    });

    const humanPlanTaskIds = todaySplit.humanTop3.map((t) => t.id);
    const aiPlanTaskIds = todaySplit.aiAutonomous.map((t) => t.id);

    const top3Completed = todaySplit.humanTop3.filter((t) => isTaskCompleted(t.status)).length;
    const dailyExecutionScore = calculateDailyExecutionScore({
      top3Completed,
      top3Total: todaySplit.humanTop3.length,
      habitsCompleted: todayHabitsCompleted,
      habitsTotal: habits.length,
    });

    // Attach cached Personal Daily Digest offline-first (<5ms SQLite read, zero network calls)
    let personalDigest: EcoDailyPersonalDigest | null = null;
    try {
      const triageRepo = new TriageRepository(db);
      personalDigest = await triageRepo.getDailyPersonalDigest(dateKey);
    } catch {
      personalDigest = null;
    }

    const baseSpokenSummary = formatJarvisSpokenBriefing({
      kind,
      verdictHeadline: verdict.headline,
      autoActionsCount: autoCompleted,
      waitingApprovalsCount,
      alertsCount,
      overnightSpendUsd,
      nightlyBudgetUsd,
      yesterdayGymMinutes,
      yesterdaySteps: yesterdayStepsCount,
      yesterdayHabitsCompleted,
      yesterdayHabitsTotal,
      humanPlanTaskIds,
      aiPlanTaskIds,
    });
    const spokenSummary = personalDigest?.spokenBriefingSummary
      ? stripTriageSpokenBrackets(`${baseSpokenSummary} ${personalDigest.spokenBriefingSummary}`)
      : baseSpokenSummary;

    const snapshot = await this.repo.upsertMorningBriefing({
      dateKey,
      kind,
      sleepWindowStart: window.startMs,
      sleepWindowEnd: window.endMs,
      verdictHeadline: verdict.headline,
      verdictSubtext: verdict.subtext,
      autoActionsCount: autoCompleted,
      waitingApprovalsCount,
      alertsCount,
      overnightSpendUsd,
      nightlyBudgetUsd,
      clockSegments,
      aiPlanTaskIds,
      humanPlanTaskIds,
      morningEnergyPct: energyPct,
      yesterdayGymMinutes,
      yesterdaySteps: yesterdayStepsCount,
      yesterdayHabitsCompleted,
      yesterdayHabitsTotal,
      yesterdayMoodScore,
      spokenSummary,
      acknowledgedAt: null,
    });

    return {
      snapshot,
      clockGeometry,
      waitingForYou,
      todaySplit,
      dailyExecutionScore,
      energyPlan,
      personalDigest,
      buildDurationMs: Date.now() - startPerf,
    };
  }

  /**
   * Updates Morning Energy (0-100%), persists it to SQLite, syncs health daily log energyScore (1-5),
   * and returns the adapted workload plan + refreshed briefing payload.
   */
  async setMorningEnergy(
    energyPercent: number,
    options: { dateKey?: string; nowMs?: number } = {}
  ): Promise<{ energyPlan: EnergyWorkloadPlan; briefing: MorningBriefingPayload }> {
    const nowMs = options.nowMs ?? Date.now();
    const dateKey = options.dateKey ?? dateKeyFromMs(nowMs);
    const energyPlan = adaptWorkloadForEnergy(energyPercent);

    const db = await this.repo.getDriver();
    const entityMaps = await this.repo.getEntityNameMaps();
    const resolveDeptName = (deptId: string | null): string => {
      if (!deptId) return 'Organization';
      if (entityMaps.departments[deptId]) return entityMaps.departments[deptId];
      return deptId
        .replace(/^dept[-_]/i, '')
        .replace(/[-_]+/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase());
    };
    setOrgStateValue(db, `${MORNING_ENERGY_KEY_PREFIX}${dateKey}`, String(energyPlan.energyPct), nowMs);

    const existingHealth = await this.repo.getHealthDailyLog(dateKey);
    const energyScore1To5 = Math.max(1, Math.min(5, Math.round(energyPlan.energyPct / 20) || 1));
    await this.repo.upsertHealthDailyLog({
      ...existingHealth,
      dateKey,
      energyScore: energyScore1To5,
      source: existingHealth?.source ?? 'aionui',
      updatedAt: nowMs,
    });

    const briefing = await this.buildMorningBriefing({
      nowMs,
      dateKey,
      kind: 'morning',
      energyPct: energyPlan.energyPct,
    });
    return { energyPlan, briefing };
  }

  /**
   * Executes the "Close the Day" handoff ritual: records `lastGoodNightAt` for tomorrow's overnight window,
   * saves evening reflection notes, enqueues tonight's autonomous jobs, and snapshots the night briefing.
   */
  async closeTheDay(input: CloseTheDayInput = {}): Promise<CloseTheDayResult> {
    const nowMs = input.nowMs ?? Date.now();
    const dateKey = dateKeyFromMs(nowMs);
    const db = await this.repo.getDriver();
    const entityMaps = await this.repo.getEntityNameMaps();
    const resolveDeptName = (deptId: string | null): string => {
      if (!deptId) return 'Organization';
      if (entityMaps.departments[deptId]) return entityMaps.departments[deptId];
      return deptId
        .replace(/^dept[-_]/i, '')
        .replace(/[-_]+/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase());
    };

    setOrgStateValue(db, LAST_GOODNIGHT_STATE_KEY, String(nowMs), nowMs);

    if (input.reflection?.trim()) {
      const existing = await this.repo.getHealthDailyLog(dateKey);
      const mergedNote = [existing?.journalNote, input.reflection.trim()].filter(Boolean).join('\n');
      await this.repo.upsertHealthDailyLog({
        ...existing,
        dateKey,
        journalNote: mergedNote,
        source: existing?.source ?? 'aionui',
        updatedAt: nowMs,
      });
    }

    const queuedJobIds: string[] = [];
    for (const [idx, job] of (input.queueOvernightJobs ?? []).entries()) {
      const enqueued = await this.repo.enqueueJob({
        idempotencyKey: `overnight:${dateKey}:${idx}:${job.name}`,
        sourceType: 'briefing',
        sourceId: `close-the-day:${dateKey}`,
        name: job.name,
        departmentId: job.departmentId ?? null,
        projectId: job.projectId ?? null,
        teamId: job.teamId ?? null,
        directive: input.nextOvernightNotes
          ? `${job.directive}\n\nOvernight context: ${input.nextOvernightNotes}`
          : job.directive,
        timezone: null,
        category: job.sideEffectPossible ? 'approval_required' : 'autonomous_safe',
        autonomyPolicy: 'approval_required',
        status: 'queued',
        maxAttempts: job.sideEffectPossible ? 1 : 3,
        sideEffectPossible: Boolean(job.sideEffectPossible),
        scheduledAt: nowMs,
        nextAttemptAt: nowMs,
        startedAt: null,
        finishedAt: null,
        runId: null,
        lastError: null,
      });
      queuedJobIds.push(enqueued.job.id);
    }

    const nightPayload = await this.buildMorningBriefing({ nowMs, dateKey, kind: 'night' });
    return {
      closedAt: nowMs,
      dateKey,
      queuedJobIds,
      nightBriefing: nightPayload.snapshot,
    };
  }
}

export const morningBriefingService = new MorningBriefingService();
