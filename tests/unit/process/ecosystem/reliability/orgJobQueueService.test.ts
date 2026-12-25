/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import { createInMemoryTestDb } from '../../../pipeline/testDbHelper';
import {
  computeNextRunAtWithTimezone,
  isWithinOvernightWindow,
  OrgJobQueueService,
  type PowerBlockerAdapter,
  type PowerMonitorAdapter,
} from '@process/services/ecosystem/orgJobQueueService';
import { resolveCronBackendTeamId } from '@process/services/org/orgMainScheduler';
import type { OrgCronJob } from '@/types/organization';

function createMockPowerAdapters() {
  let nextId = 1;
  const startedIds = new Set<number>();
  const blocker: PowerBlockerAdapter = {
    start: vi.fn(() => {
      const id = nextId++;
      startedIds.add(id);
      return id;
    }),
    stop: vi.fn((id: number) => {
      startedIds.delete(id);
    }),
    isStarted: vi.fn((id: number) => startedIds.has(id)),
  };

  const listeners: Record<'suspend' | 'resume', Array<() => void>> = {
    suspend: [],
    resume: [],
  };
  const monitor: PowerMonitorAdapter = {
    on: (event, fn) => listeners[event].push(fn),
    removeListener: (event, fn) => {
      listeners[event] = listeners[event].filter((item) => item !== fn);
    },
  };

  return {
    blocker,
    monitor,
    emitSuspend: () => listeners.suspend.forEach((fn) => fn()),
    emitResume: () => listeners.resume.forEach((fn) => fn()),
  };
}

describe('OrgJobQueueService', () => {
  let db: ISqliteDriver;

  beforeEach(() => {
    db = createInMemoryTestDb();
  });

  afterEach(() => {
    db.close();
  });

  it('dispatches multiple jobs concurrently without blocking the tick', async () => {
    const queue = new OrgJobQueueService(db, {
      maxConcurrency: 3,
      powerBlocker: null,
      powerMonitor: null,
    });
    const now = Date.now();
    queue.enqueue({
      idempotencyKey: 'k-1',
      jobKind: 'cron',
      sourceId: 'c1',
      name: 'Slow Job 1',
      directive: 'Run 1',
      scheduledAt: now - 1000,
    });
    queue.enqueue({
      idempotencyKey: 'k-2',
      jobKind: 'cron',
      sourceId: 'c2',
      name: 'Slow Job 2',
      directive: 'Run 2',
      scheduledAt: now - 500,
    });

    // Duplicate idempotencyKey is ignored
    const dup = queue.enqueue({
      idempotencyKey: 'k-1',
      jobKind: 'cron',
      sourceId: 'c1',
      name: 'Slow Job 1',
      directive: 'Run 1',
      scheduledAt: now - 1000,
    });
    expect(dup.inserted).toBe(false);

    let resolvers: Array<() => void> = [];
    const started: string[] = [];

    const dispatched = queue.dispatchReady(async (job) => {
      started.push(job.sourceId);
      await new Promise<void>((resolve) => {
        resolvers.push(resolve);
      });
      return { success: true, runId: `run-${job.sourceId}` };
    }, now);

    // dispatchReady returns immediately while both workers run concurrently
    expect(dispatched).toHaveLength(2);
    expect(queue.getActiveWorkerCount()).toBe(2);
    expect(started).toEqual(['c1', 'c2']);

    resolvers.forEach((r) => r());
    await queue.waitForActiveWorkers();

    expect(queue.getActiveWorkerCount()).toBe(0);
    const completed = queue.listJobs({ statuses: ['completed'] });
    expect(completed).toHaveLength(2);
    queue.dispose();
  });

  it('uses exponential backoff for side-effect-free failures and 0 auto-retries for side-effect-possible failures', async () => {
    const queue = new OrgJobQueueService(db, {
      maxConcurrency: 2,
      backoffScheduleMs: [5_000, 15_000],
      jitterRatio: 0,
      powerBlocker: null,
      powerMonitor: null,
    });
    const now = Date.now();

    const safeJob = queue.enqueue(
      {
        idempotencyKey: 'safe-1',
        jobKind: 'cron',
        sourceId: 'safe',
        name: 'Safe Fetch',
        directive: 'Pull stats',
        scheduledAt: now,
        sideEffectsPossible: false,
        maxAttempts: 2,
      },
      now
    ).job;

    const riskyJob = queue.enqueue(
      {
        idempotencyKey: 'risky-1',
        jobKind: 'cron',
        sourceId: 'risky',
        name: 'External Publish',
        directive: 'Publish post',
        scheduledAt: now,
        sideEffectsPossible: true,
        maxAttempts: 3,
      },
      now
    ).job;

    queue.dispatchReady(async () => ({ success: false, error: 'upstream 503' }), now);
    await queue.waitForActiveWorkers();

    const safeAfter1 = queue.getJob(safeJob.id)!;
    expect(safeAfter1.status).toBe('retry_wait');
    expect(safeAfter1.attempt).toBe(1);
    expect(safeAfter1.nextRetryAt).toBeGreaterThan(now);

    const riskyAfter1 = queue.getJob(riskyJob.id)!;
    expect(riskyAfter1.status).toBe('dead_letter');
    expect(riskyAfter1.attempt).toBe(1);
    expect(riskyAfter1.lastError).toContain('0 auto-retries');

    // Second attempt on safeJob exhausts maxAttempts -> dead_letter
    const retryTime = (safeAfter1.nextRetryAt ?? now) + 10;
    queue.dispatchReady(async () => ({ success: false, error: 'still 503' }), retryTime);
    await queue.waitForActiveWorkers();

    const safeAfter2 = queue.getJob(safeJob.id)!;
    expect(safeAfter2.status).toBe('dead_letter');
    expect(safeAfter2.attempt).toBe(2);
    expect(queue.getDeadLetters()).toHaveLength(2);
    queue.dispose();
  });

  it('persists pauseAll kill switch in SQLite and immediately halts new dispatches', async () => {
    const queue = new OrgJobQueueService(db, {
      powerBlocker: null,
      powerMonitor: null,
    });
    const now = Date.now();
    queue.enqueue(
      {
        idempotencyKey: 'p-1',
        jobKind: 'cron',
        sourceId: 'c1',
        name: 'Overnight Job',
        directive: 'Draft script',
        scheduledAt: now - 1000,
      },
      now
    );

    const paused = queue.pauseAll('Emergency budget hold', 'jarvis', now);
    expect(paused.paused).toBe(true);
    expect(paused.reason).toBe('Emergency budget hold');

    // Verify persistence across new service instance on same SQLite DB
    const reloaded = new OrgJobQueueService(db, { powerBlocker: null, powerMonitor: null });
    expect(reloaded.getPauseState().paused).toBe(true);

    const executor = vi.fn(async () => ({ success: true }));
    expect(reloaded.dispatchReady(executor, now)).toEqual([]);
    expect(executor).not.toHaveBeenCalled();

    // Resume restores dispatch
    reloaded.resumeAll(now + 1000);
    expect(reloaded.dispatchReady(executor, now + 1000)).toHaveLength(1);
    await reloaded.waitForActiveWorkers();
    expect(executor).toHaveBeenCalledTimes(1);
    queue.dispose();
    reloaded.dispose();
  });

  it('manages overnight powerSaveBlocker (23:00-06:30) and staggers post-wake missed runs by 15s', async () => {
    const power = createMockPowerAdapters();
    const queue = new OrgJobQueueService(db, {
      maxConcurrency: 4,
      wakeStaggerMs: 15_000,
      overnightWindow: {
        enabled: true,
        startHour: 23,
        startMinute: 0,
        endHour: 6,
        endMinute: 30,
        timezone: 'UTC',
      },
      powerBlocker: power.blocker,
      powerMonitor: power.monitor,
    });

    const overnightTs = Date.parse('2026-12-25T01:30:00Z');
    const daytimeTs = Date.parse('2026-12-25T14:00:00Z');
    expect(isWithinOvernightWindow(overnightTs, queue.getOvernightWindow())).toBe(true);
    expect(isWithinOvernightWindow(daytimeTs, queue.getOvernightWindow())).toBe(false);

    // Enqueue 2 jobs during overnight window -> powerSaveBlocker acquired
    queue.enqueue(
      {
        idempotencyKey: 'wake-1',
        jobKind: 'cron',
        sourceId: 'w1',
        name: 'Missed 1',
        directive: 'Job 1',
        scheduledAt: overnightTs - 60_000,
      },
      overnightTs
    );
    queue.enqueue(
      {
        idempotencyKey: 'wake-2',
        jobKind: 'cron',
        sourceId: 'w2',
        name: 'Missed 2',
        directive: 'Job 2',
        scheduledAt: overnightTs - 30_000,
      },
      overnightTs
    );
    expect(queue.isPowerSaveBlockerActive()).toBe(true);

    // Suspend releases blocker
    power.emitSuspend();
    expect(queue.isPowerSaveBlockerActive()).toBe(false);

    // Resume triggers 15s stagger: only 1 job fires immediately, second waits 15s
    queue.handlePowerResume(overnightTs);
    expect(queue.isPowerSaveBlockerActive()).toBe(true);

    const exec = vi.fn(async () => ({ success: true }));
    expect(queue.dispatchReady(exec, overnightTs)).toHaveLength(1);
    expect(queue.dispatchReady(exec, overnightTs + 5_000)).toHaveLength(0);
    expect(queue.dispatchReady(exec, overnightTs + 15_000)).toHaveLength(1);

    await queue.waitForActiveWorkers();
    expect(exec).toHaveBeenCalledTimes(2);
    // Queue drained -> powerSaveBlocker automatically released
    expect(queue.isPowerSaveBlockerActive()).toBe(false);
    queue.dispose();
  });

  it('computes IANA timezone-aware next run via croner and resolves backendJobId collision safely', () => {
    const base = Date.parse('2026-12-25T00:00:00Z');
    const nextUtc = computeNextRunAtWithTimezone('0 9 * * *', base, 'UTC');
    const nextIst = computeNextRunAtWithTimezone('0 9 * * *', base, 'Asia/Kolkata');
    expect(nextUtc).toBe(Date.parse('2026-12-25T09:00:00Z'));
    // 09:00 IST is 03:30 UTC
    expect(nextIst).toBe(Date.parse('2026-12-25T03:30:00Z'));

    // backendJobId collision guard: aioncore cron IDs must not route to /api/teams
    const cronManagedJob = { id: 'j1', backendJobId: 'cron_abc123' } as OrgCronJob;
    const teamBackedJob = { id: 'j2', backendJobId: 'team-backend-9' } as OrgCronJob;
    expect(resolveCronBackendTeamId(cronManagedJob)).toBeUndefined();
    expect(resolveCronBackendTeamId(teamBackedJob)).toBe('team-backend-9');
  });
});
