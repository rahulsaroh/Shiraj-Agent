/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Main-process Organization automation scheduler (Phase R2 + Phase 1B).
 *
 * Two-phase architecture:
 * 1. Fast enqueue tick (<50ms): evaluates due cron jobs (using `croner` with
 *    IANA timezone support) and due recurring planned tasks, persisting due
 *    work into the durable SQLite `org_job_queue`.
 * 2. Non-blocking concurrent worker dispatch: `OrgJobQueueService` runs up to
 *    `MAX_CONCURRENT_RUNS` jobs concurrently without blocking future ticks or
 *    timeout sweeps, enforces exponential backoff ONLY on side-effect-free
 *    failures, respects the global `pauseAll` kill switch, and manages
 *    Electron `powerMonitor` wake staggering + overnight `powerSaveBlocker`.
 */

import { isCronJobDue, ORG_CRON_TICK_MS, resolveMissedRunAction } from '@/common/org/orgCronRules';
import { findDueRecurringTasks } from '@/common/org/orgTaskRules';
import { createLogger } from '@/common/utils/logger';
import type { OrgCronJob } from '@/types/organization';
import { orgBackendFetch } from './orgBackendClient';
import { executeDirective, ORG_RUNAWAY_CAPS } from './orgExecutionEngine';
import { runOrgDirectiveStep } from './orgExecutionService';
import { orgStorageService } from './orgStorageService';
import { orgTaskService } from './orgTaskService';
import { runOrgAssignmentTimeoutSweep } from './orgTimeoutRuntime';
import { triggerReadyDependentTasksInMain } from './orgStateToolExecutor';
import {
  computeNextRunAtWithTimezone,
  OrgJobQueueService,
  type JobExecutionOutcome,
  type OrgPauseState,
  type OrgQueuedJob,
} from '../ecosystem/orgJobQueueService';

const logger = createLogger('orgMainScheduler');

const CRON_JOBS_KEY = 'aionui:org-cron-jobs';

type ExtendedCronJob = OrgCronJob & {
  timezone?: string;
  backendTeamId?: string;
  backendCronJobId?: string;
  sideEffectsPossible?: boolean;
};

let timer: ReturnType<typeof setInterval> | undefined;
let tickRunning = false;
let sharedQueue: OrgJobQueueService | null = null;

/**
 * Resolve whether a cron job should dispatch directly to an AionCore backend team.
 * Resolves the `backendJobId` collision between `orgMainScheduler` (team IDs) and
 * `useJarvisController` (`ipcBridge.cron` job IDs like `cron_...` / `cron-...`).
 */
export function resolveCronBackendTeamId(job: ExtendedCronJob): string | undefined {
  if (job.backendTeamId?.trim()) return job.backendTeamId.trim();
  const raw = job.backendJobId?.trim();
  if (!raw) return undefined;
  // Never route aioncore cron job IDs to `/api/teams/:id/messages`.
  if (job.backendCronJobId && raw === job.backendCronJobId) return undefined;
  if (/^cron[_:-]/i.test(raw)) return undefined;
  return raw;
}

async function getDurableQueue(): Promise<OrgJobQueueService | null> {
  if (sharedQueue) return sharedQueue;
  const storageWithDriver = orgStorageService as unknown as {
    getDriver?: () => Promise<import('../database/drivers/ISqliteDriver').ISqliteDriver>;
  };
  if (typeof storageWithDriver.getDriver !== 'function') {
    return null;
  }
  try {
    const db = await storageWithDriver.getDriver();
    sharedQueue = new OrgJobQueueService(db, {
      maxConcurrency: ORG_RUNAWAY_CAPS?.MAX_CONCURRENT_RUNS ?? 4,
      onWake: (wakeAt) => {
        void runOrgMainSchedulerTick(wakeAt);
      },
    });
    sharedQueue.recoverStuckRunningJobs();
    return sharedQueue;
  } catch (err) {
    logger.warn('[orgMainScheduler] Durable job queue unavailable; using direct dispatch fallback:', err);
    return null;
  }
}

export async function pauseAllOrgAutomation(reason: string, actor = 'user'): Promise<OrgPauseState | null> {
  const queue = await getDurableQueue();
  if (!queue) return null;
  return queue.pauseAll(reason, actor);
}

export async function resumeAllOrgAutomation(): Promise<OrgPauseState | null> {
  const queue = await getDurableQueue();
  if (!queue) return null;
  return queue.resumeAll();
}

export async function getOrgAutomationPauseState(): Promise<OrgPauseState> {
  const queue = await getDurableQueue();
  if (!queue) return { paused: false, reason: null, pausedAt: null, pausedBy: null };
  return queue.getPauseState();
}

export async function getOrgJobQueueService(): Promise<OrgJobQueueService | null> {
  return getDurableQueue();
}

async function dispatchCronJobDirect(job: ExtendedCronJob, scheduledAt: number): Promise<JobExecutionOutcome> {
  const directive = job.taskDirective;
  const backendTeamId = resolveCronBackendTeamId(job);
  if (backendTeamId) {
    const response = await orgBackendFetch(`/api/teams/${encodeURIComponent(backendTeamId)}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: directive }),
    });
    if (!response.ok) {
      return { success: false, error: `Backend team dispatch failed (${response.status})` };
    }
    return { success: true };
  }

  const result = await executeDirective({
    fromNodeId: 'root-ceo',
    toNodeId: job.departmentId,
    directive,
    depth: 0,
    projectId: job.projectId,
    departmentId: job.departmentId,
    teamId: job.teamId,
    targetType: job.projectId ? 'project_head' : 'department_head',
    targetId: job.projectId || job.departmentId,
    idempotencyKey: `cron:${job.id}:${scheduledAt}`,
    runStep: runOrgDirectiveStep,
  });

  if (result.status === 'queued') {
    return { success: false, runId: result.runId, error: result.summary, retryLater: true };
  }
  return result.success
    ? { success: true, runId: result.runId }
    : { success: false, runId: result.runId, error: result.summary };
}

async function executeQueuedJob(job: OrgQueuedJob): Promise<JobExecutionOutcome> {
  if (job.jobKind === 'cron') {
    const bundle = await orgStorageService.getFullBundle().catch((): null => null);
    const cron = (bundle?.cronJobs as ExtendedCronJob[] | undefined)?.find((c) => c.id === job.sourceId);
    if (cron) {
      return dispatchCronJobDirect(cron, job.scheduledAt);
    }
    // Cron definition removed after enqueue; dispatch stored directive safely.
    const result = await executeDirective({
      fromNodeId: 'root-ceo',
      toNodeId: job.departmentId || 'root-ceo',
      directive: job.directive,
      depth: 0,
      projectId: job.projectId ?? undefined,
      departmentId: job.departmentId ?? undefined,
      teamId: job.teamId ?? undefined,
      targetType: (job.targetType as 'department_head' | 'project_head' | undefined) ?? 'department_head',
      targetId: job.targetId ?? job.departmentId ?? undefined,
      idempotencyKey: job.idempotencyKey,
      runStep: runOrgDirectiveStep,
    });
    return result.status === 'queued'
      ? { success: false, runId: result.runId, error: result.summary, retryLater: true }
      : { success: result.success, runId: result.runId, error: result.success ? undefined : result.summary };
  }

  if (job.jobKind === 'recurring_task') {
    const result = await executeDirective({
      fromNodeId: 'org-scheduler',
      toNodeId: job.targetId || job.departmentId || 'root-ceo',
      directive: job.directive,
      depth: 0,
      projectId: job.projectId ?? undefined,
      departmentId: job.departmentId ?? undefined,
      targetType: (job.targetType as 'member' | 'project_head' | 'department_head' | undefined) ?? 'department_head',
      targetId: job.targetId ?? undefined,
      idempotencyKey: job.idempotencyKey,
      runStep: runOrgDirectiveStep,
    });
    if (result.status === 'queued') {
      return { success: false, runId: result.runId, error: result.summary, retryLater: true };
    }
    if (result.success) {
      await orgTaskService.updateTask({
        id: job.sourceId,
        status: 'completed',
        actorId: 'org-scheduler',
        actorName: 'automation',
        actorKind: 'system',
      });
      await triggerReadyDependentTasksInMain(job.sourceId).catch((): string[] => []);
      return { success: true, runId: result.runId };
    }
    return { success: false, runId: result.runId, error: result.summary };
  }

  return { success: false, error: `Unsupported queued job kind: ${job.jobKind}` };
}

async function tickCronJobs(now: number, queue: OrgJobQueueService | null): Promise<void> {
  const bundle = await orgStorageService.getFullBundle().catch((): null => null);
  const jobs = bundle?.cronJobs as ExtendedCronJob[] | undefined;
  if (!jobs?.length) return;
  let changed = false;

  for (const job of jobs) {
    if (!job.enabled) continue;
    // Backfill nextRunAt using timezone-aware croner evaluation.
    if (!job.nextRunAt) {
      job.nextRunAt = computeNextRunAtWithTimezone(job.cronExpression, Math.max(now, job.lastRunAt ?? 0), job.timezone);
      changed = true;
    }
    if (!isCronJobDue(job, now)) continue;
    const scheduledAt = job.nextRunAt ?? now;
    const missed = now - scheduledAt > ORG_CRON_TICK_MS * 2;
    if (resolveMissedRunAction(job, missed) === 'skip') {
      logger.info(`[orgMainScheduler] skipping missed cron job ${job.id} (policy=skip, missedAt=${scheduledAt})`);
      job.nextRunAt = computeNextRunAtWithTimezone(job.cronExpression, now, job.timezone);
      changed = true;
      continue;
    }

    if (queue) {
      // Phase 1: Fast durable enqueue; Phase 2 worker pool executes non-blocking.
      queue.enqueue(
        {
          idempotencyKey: `cron:${job.id}:${scheduledAt}`,
          jobKind: 'cron',
          sourceId: job.id,
          name: job.name,
          directive: job.taskDirective,
          scheduledAt,
          departmentId: job.departmentId,
          projectId: job.projectId ?? null,
          teamId: job.teamId ?? null,
          targetType: job.projectId ? 'project_head' : 'department_head',
          targetId: job.projectId || job.departmentId,
          timezone: job.timezone ?? null,
          sideEffectsPossible: Boolean(job.sideEffectsPossible),
        },
        now
      );
      job.lastRunAt = now;
    } else {
      // Fallback when SQLite driver is absent (e.g. lightweight mocked unit tests).
      try {
        const outcome = await dispatchCronJobDirect(job, scheduledAt);
        if (!outcome.success) {
          logger.warn(`[orgMainScheduler] cron job ${job.id} dispatch failed:`, outcome.error);
        }
        job.lastRunAt = now;
      } catch (err) {
        logger.warn(`[orgMainScheduler] cron job ${job.id} dispatch failed:`, err);
        job.lastRunAt = now;
      }
    }

    job.nextRunAt = computeNextRunAtWithTimezone(job.cronExpression, now, job.timezone);
    changed = true;
  }

  if (changed) {
    await orgStorageService.saveData(CRON_JOBS_KEY, JSON.stringify(jobs)).catch((): boolean => false);
  }
}

async function tickRecurringTasks(now: number, queue: OrgJobQueueService | null): Promise<void> {
  const { tasks } = await orgTaskService.listTasks({ statuses: ['planned'], limit: 500 });
  const due = findDueRecurringTasks(tasks, now);

  for (const task of due) {
    const directive = [task.title, task.description].filter(Boolean).join('\n\n') + `\n\n[org-task:${task.id}]`;
    const idempotencyKey = `rectask:${task.id}:${task.dueDate ?? scheduledKey(now)}`;
    const targetType = task.ownerMemberId ? 'member' : task.projectId ? 'project_head' : 'department_head';
    const targetId = task.ownerMemberId || task.projectId || task.departmentId || undefined;

    if (queue) {
      queue.enqueue(
        {
          idempotencyKey,
          jobKind: 'recurring_task',
          sourceId: task.id,
          name: task.title,
          directive,
          scheduledAt: task.scheduledStartAt ?? now,
          departmentId: task.departmentId ?? null,
          projectId: task.projectId ?? null,
          teamId: task.teamId ?? null,
          targetType,
          targetId: targetId ?? null,
        },
        now
      );
      continue;
    }

    try {
      const result = await executeDirective({
        fromNodeId: 'org-scheduler',
        toNodeId: task.ownerMemberId || task.departmentId || 'root-ceo',
        directive,
        depth: 0,
        projectId: task.projectId ?? undefined,
        departmentId: task.departmentId ?? undefined,
        targetType,
        targetId,
        idempotencyKey,
        runStep: runOrgDirectiveStep,
      });
      if (result.success) {
        await orgTaskService.updateTask({
          id: task.id,
          status: 'completed',
          actorId: 'org-scheduler',
          actorName: 'automation',
          actorKind: 'system',
        });
        await triggerReadyDependentTasksInMain(task.id).catch((): string[] => []);
      }
    } catch (err) {
      logger.warn(`[orgMainScheduler] recurring task ${task.id} dispatch failed:`, err);
    }
  }
}

function scheduledKey(now: number): number {
  return Math.floor(now / ORG_CRON_TICK_MS) * ORG_CRON_TICK_MS;
}

/**
 * Enforce the wall-clock assignment deadline. Every timed-out attempt is stopped
 * and verified before its slot is handed back or a retry is issued.
 */
async function tickAssignmentTimeouts(now: number): Promise<void> {
  const results = await runOrgAssignmentTimeoutSweep(now).catch((err): [] => {
    logger.warn('[orgMainScheduler] assignment timeout sweep failed:', err);
    return [];
  });
  for (const result of results) {
    if (result.outcome === 'requeued') {
      logger.info(`[orgMainScheduler] timed-out assignment ${result.taskId} requeued automatically`);
    } else if (result.outcome === 'blocked_unconfirmed') {
      logger.warn(`[orgMainScheduler] timed-out assignment ${result.taskId} is not confirmed stopped; slot retained`);
    }
  }
}

/** Completed/failed/cancelled org runs older than this are pruned (30 days). */
export const ORG_RUN_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
let lastRetentionPruneAt = 0;

export async function runOrgMainSchedulerTick(now: number = Date.now()): Promise<void> {
  if (tickRunning) return;
  tickRunning = true;
  try {
    const queue = await getDurableQueue();
    if (queue && queue.getPauseState().paused) {
      queue.releasePowerSaveBlocker();
      return;
    }

    await tickCronJobs(now, queue);
    await tickRecurringTasks(now, queue);

    // Phase 2: Non-blocking dispatch of queued/retryable jobs up to concurrency limit.
    if (queue) {
      queue.dispatchReady(executeQueuedJob, now);
    }

    // Retention: prune finished runs at most once per tick window per app run.
    if (now - lastRetentionPruneAt > ORG_CRON_TICK_MS) {
      lastRetentionPruneAt = now;
      const { orgRunManager } = await import('./orgRunManager');
      const pruned = await orgRunManager.pruneCompletedRuns(ORG_RUN_RETENTION_MS).catch((): number => 0);
      if (pruned > 0) logger.info(`[orgMainScheduler] pruned ${pruned} finished org runs past retention`);
    }
    await tickAssignmentTimeouts(now);
  } catch (err) {
    logger.warn('[orgMainScheduler] tick failed:', err);
  } finally {
    tickRunning = false;
  }
}

/** Start the main-process automation tick (idempotent). */
export function startOrgMainScheduler(): void {
  if (timer) return;
  timer = setInterval(() => {
    void runOrgMainSchedulerTick();
  }, ORG_CRON_TICK_MS);
  timer.unref?.();
}

export function stopOrgMainSchedulerForTests(): void {
  if (timer) clearInterval(timer);
  timer = undefined;
  tickRunning = false;
  sharedQueue?.dispose();
  sharedQueue = null;
}
