/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Main-process Organization automation scheduler (Phase R2).
 *
 * Owns the 30-second tick that used to live only in the renderer while the
 * Organization page was mounted (`orgTaskAutoRunner`): due cron jobs and due
 * recurring planned tasks are dispatched through the durable main execution
 * engine, so work continues with every window closed. Dependent-task
 * triggering on completion lives in `orgStateToolExecutor`.
 */

import {
  computeNextCronRunAt,
  isCronJobDue,
  ORG_CRON_TICK_MS,
  resolveMissedRunAction,
} from '@/common/org/orgCronRules';
import { findDueRecurringTasks } from '@/common/org/orgTaskRules';
import { createLogger } from '@/common/utils/logger';
import type { OrgCronJob } from '@/types/organization';
import { orgBackendFetch } from './orgBackendClient';
import { executeDirective } from './orgExecutionEngine';
import { runOrgDirectiveStep } from './orgExecutionService';
import { orgStorageService } from './orgStorageService';
import { orgTaskService } from './orgTaskService';
import { runOrgAssignmentTimeoutSweep } from './orgTimeoutRuntime';
import { triggerReadyDependentTasksInMain } from './orgStateToolExecutor';

const logger = createLogger('orgMainScheduler');

const CRON_JOBS_KEY = 'aionui:org-cron-jobs';

let timer: ReturnType<typeof setInterval> | undefined;
let tickRunning = false;

async function dispatchCronJob(job: OrgCronJob, scheduledAt: number): Promise<void> {
  const directive = job.taskDirective;
  if (job.backendJobId) {
    const response = await orgBackendFetch(`/api/teams/${encodeURIComponent(job.backendJobId)}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: directive }),
    });
    if (!response.ok) throw new Error(`Backend team dispatch failed (${response.status})`);
    return;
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
  if (!result.success) throw new Error(result.summary);
}

async function tickCronJobs(now: number): Promise<void> {
  const bundle = await orgStorageService.getFullBundle().catch((): null => null);
  const jobs = bundle?.cronJobs;
  if (!jobs?.length) return;
  let changed = false;
  for (const job of jobs) {
    if (!job.enabled) continue;
    // Backfill nextRunAt for jobs created before the scheduler existed.
    if (!job.nextRunAt) {
      job.nextRunAt = computeNextCronRunAt(job.cronExpression, Math.max(now, job.lastRunAt ?? 0));
      changed = true;
    }
    if (!isCronJobDue(job, now)) continue;
    const scheduledAt = job.nextRunAt ?? now;
    // A scheduled time far in the past means the app was closed when it was
    // due (missed run). Honour the job's missed-run policy instead of always
    // firing once: `skip` jobs never catch up; default jobs fire exactly once.
    const missed = now - scheduledAt > ORG_CRON_TICK_MS * 2;
    if (resolveMissedRunAction(job, missed) === 'skip') {
      logger.info(`[orgMainScheduler] skipping missed cron job ${job.id} (policy=skip, missedAt=${scheduledAt})`);
      job.nextRunAt = computeNextCronRunAt(job.cronExpression, now);
      changed = true;
      continue;
    }
    try {
      await dispatchCronJob(job, scheduledAt);
      job.lastRunAt = now;
    } catch (err) {
      logger.warn(`[orgMainScheduler] cron job ${job.id} dispatch failed:`, err);
      job.lastRunAt = now;
    }
    job.nextRunAt = computeNextCronRunAt(job.cronExpression, now);
    changed = true;
  }
  if (changed) {
    await orgStorageService.saveData(CRON_JOBS_KEY, JSON.stringify(jobs)).catch((): boolean => false);
  }
}

async function tickRecurringTasks(now: number): Promise<void> {
  const { tasks } = await orgTaskService.listTasks({ statuses: ['planned'], limit: 500 });
  const due = findDueRecurringTasks(tasks, now);
  for (const task of due) {
    const directive = [task.title, task.description].filter(Boolean).join('\n\n') + `\n\n[org-task:${task.id}]`;
    try {
      const result = await executeDirective({
        fromNodeId: 'org-scheduler',
        toNodeId: task.ownerMemberId || task.departmentId || 'root-ceo',
        directive,
        depth: 0,
        projectId: task.projectId ?? undefined,
        departmentId: task.departmentId ?? undefined,
        targetType: task.ownerMemberId ? 'member' : task.projectId ? 'project_head' : 'department_head',
        targetId: task.ownerMemberId || task.projectId || task.departmentId || undefined,
        idempotencyKey: `rectask:${task.id}:${task.dueDate ?? scheduledKey(now)}`,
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
 * and verified before its slot is handed back or a retry is issued, so an
 * attempt that cannot be proven stopped keeps running and stays visible.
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
    await tickCronJobs(now);
    await tickRecurringTasks(now);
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
}
