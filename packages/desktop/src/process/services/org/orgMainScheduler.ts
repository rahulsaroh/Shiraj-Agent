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
  lastStatus?: 'ok' | 'error';
  lastError?: string;
};

let timer: ReturnType<typeof setInterval> | undefined;
let tickRunning = false;
let timeoutSweepRunning = false;
let sharedQueue: OrgJobQueueService | null = null;

export type ConnectorSyncJobHandler = (job: OrgQueuedJob) => Promise<JobExecutionOutcome>;
export type BriefingJobHandler = (job: OrgQueuedJob) => Promise<JobExecutionOutcome>;

let customConnectorSyncHandler: ConnectorSyncJobHandler | null = null;
let customBriefingJobHandler: BriefingJobHandler | null = null;

/** Register a custom main-process handler for `connector_sync` jobs in `org_job_queue`. */
export function registerConnectorSyncHandler(handler: ConnectorSyncJobHandler | null): void {
  customConnectorSyncHandler = handler;
}

/** Register a custom main-process handler for `briefing` jobs in `org_job_queue`. */
export function registerBriefingJobHandler(handler: BriefingJobHandler | null): void {
  customBriefingJobHandler = handler;
}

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
  const state = queue.pauseAll(reason, actor);
  try {
    const { triageKillSwitchService } = await import('../triage/triageKillSwitchService');
    await triageKillSwitchService.setGlobalPauseAll(true, { reason, actor });
  } catch {
    // Triage kill switch sync is best-effort when running headless or in minimal unit tests
  }
  return state;
}

export async function resumeAllOrgAutomation(): Promise<OrgPauseState | null> {
  const queue = await getDurableQueue();
  if (!queue) return null;
  const state = queue.resumeAll();
  try {
    const { triageKillSwitchService } = await import('../triage/triageKillSwitchService');
    await triageKillSwitchService.setGlobalPauseAll(false, { actor: 'scheduler' });
  } catch {
    // Triage kill switch sync is best-effort
  }
  return state;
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

  if (job.jobKind === 'connector_sync') {
    if (customConnectorSyncHandler) {
      return customConnectorSyncHandler(job);
    }
    try {
      const { triageIngestService } = await import('../triage/triageIngestService');
      const syncRes = await triageIngestService.syncAccount(job.sourceId, { isBackground: true });
      if (syncRes.sourceStatus === 'error' || syncRes.sourceStatus === 'auth_required') {
        return { success: false, error: syncRes.lastError ?? `Connector sync returned ${syncRes.sourceStatus}` };
      }
      return { success: true };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  if (job.jobKind === 'briefing') {
    if (customBriefingJobHandler) {
      return customBriefingJobHandler(job);
    }
    try {
      const { personalDigestService } = await import('../triage/personalDigestService');
      await personalDigestService
        .buildAndSaveDailyDigest({ runClassifier: true, notifyIfFirstPush: true, pruneOldEvents: true })
        .catch((): null => null);
      const { morningBriefingService } = await import('../ecosystem/morningBriefingService');
      const kind = job.sourceId.includes('night') ? 'night' : 'morning';
      await morningBriefingService.buildMorningBriefing({ kind });
      return { success: true };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  return { success: false, error: `Unsupported queued job kind: ${job.jobKind}` };
}

/** Exported for targeted unit verification of `org_job_queue` job kinds. */
export async function executeOrgQueuedJob(job: OrgQueuedJob): Promise<JobExecutionOutcome> {
  return executeQueuedJob(job);
}

async function tickConnectedAccountSyncs(now: number, queue: OrgJobQueueService | null): Promise<void> {
  if (!queue) return;
  try {
    const storageWithDriver = orgStorageService as unknown as {
      getDriver?: () => Promise<import('../database/drivers/ISqliteDriver').ISqliteDriver>;
    };
    if (typeof storageWithDriver.getDriver !== 'function') return;
    const db = await storageWithDriver.getDriver();
    const { TriageRepository } = await import('../triage/triageRepository');
    const repo = new TriageRepository(db);
    const accounts = await repo.listConnectedAccounts({ enabledOnly: true });

    for (const acct of accounts) {
      if (acct.ingestionMode !== 'official_api' && acct.ingestionMode !== 'imap') continue;
      const intervalMs = Math.max(5, acct.pollIntervalMin) * 60_000;
      if (acct.lastSyncedAt !== null && now - acct.lastSyncedAt < intervalMs) continue;
      const bucket = Math.floor(now / intervalMs);
      queue.enqueue(
        {
          idempotencyKey: `connector_sync:${acct.id}:${bucket}`,
          jobKind: 'connector_sync',
          sourceId: acct.id,
          name: `Sync ${acct.displayName}`,
          directive: `Sync connected account ${acct.id}`,
          scheduledAt: now,
          sideEffectsPossible: false,
        },
        now
      );
    }
  } catch (err) {
    logger.warn('[orgMainScheduler] connected account sync enqueue skipped:', err);
  }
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
      // Advance nextRunAt even on failure to avoid a retry storm every tick,
      // but record the error state and log loudly so failures are not silently dropped.
      try {
        const outcome = await dispatchCronJobDirect(job, scheduledAt);
        if (!outcome.success) {
          job.lastStatus = 'error';
          job.lastError = outcome.error || 'Dispatch failed';
          logger.warn(`[orgMainScheduler] cron job ${job.id} dispatch failed:`, outcome.error);
        } else {
          job.lastStatus = 'ok';
          job.lastError = undefined;
        }
        job.lastRunAt = now;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        job.lastStatus = 'error';
        job.lastError = message;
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
 * Uses its own non-overlap flag so slow stop confirmations never block
 * cron, recurring task, or connector sync ticks.
 */
async function tickAssignmentTimeouts(now: number): Promise<void> {
  if (timeoutSweepRunning) return;
  timeoutSweepRunning = true;
  try {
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
  } finally {
    timeoutSweepRunning = false;
  }
}

/** Completed/failed/cancelled org runs older than this are pruned (30 days). */
export const ORG_RUN_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
let lastRetentionPruneAt = 0;

export async function runOrgMainSchedulerTick(now: number = Date.now()): Promise<void> {
  // Run timeout sweeps outside the global tickRunning lock so slow stop
  // verification cannot freeze cron/recurring/connector ticks.
  void tickAssignmentTimeouts(now);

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
    await tickConnectedAccountSyncs(now, queue);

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
  timeoutSweepRunning = false;
  customConnectorSyncHandler = null;
  customBriefingJobHandler = null;
  sharedQueue?.dispose();
  sharedQueue = null;
}
