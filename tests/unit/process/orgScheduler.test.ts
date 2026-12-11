/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { OrgScheduler, type OrgJob } from '@/process/services/org/orgScheduler';

function makeJob(overrides: Partial<OrgJob> = {}): OrgJob {
  return {
    id: 'job-1',
    orgId: 'org-1',
    departmentId: 'dept-1',
    schedule: '0 9 * * *',
    taskDirective: 'Summarize changes',
    enabled: true,
    missedRunPolicy: 'skip',
    ...overrides,
  };
}

describe('OrgScheduler', () => {
  let scheduler: OrgScheduler;

  afterEach(() => {
    scheduler?.stopAll();
    vi.useRealTimers();
  });

  it('registers a job and lists it', () => {
    scheduler = new OrgScheduler();
    const job = makeJob();
    scheduler.register(job);

    expect(scheduler.list()).toHaveLength(1);
    expect(scheduler.get(job.id)).toEqual(job);
  });

  it('computes nextRunAt for an enabled job', () => {
    scheduler = new OrgScheduler();
    const job = makeJob();
    scheduler.register(job);

    expect(job.nextRunAt).toBeTypeOf('number');
    expect(job.nextRunAt!).toBeGreaterThan(Date.now() - 1000);
  });

  it('fires a process-side scheduled job with no renderer attached', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T08:59:58Z'));
    scheduler = new OrgScheduler();
    const handler = vi.fn().mockResolvedValue(undefined);
    scheduler.setHandler(handler);
    const job = makeJob({ timezone: 'UTC' });
    scheduler.register(job);

    await vi.advanceTimersByTimeAsync(2000);

    expect(handler).toHaveBeenCalledOnce();
    expect(job.nextRunAt).toBe(Date.parse('2026-01-02T09:00:00Z'));
  });

  it('does not schedule a disabled job (no nextRunAt)', () => {
    scheduler = new OrgScheduler();
    const job = makeJob({ enabled: false });
    scheduler.register(job);

    expect(scheduler.get(job.id)).toBe(job);
    expect(job.nextRunAt).toBeUndefined();
  });

  it('re-registering the same id replaces the job without duplicating', () => {
    scheduler = new OrgScheduler();
    scheduler.register(makeJob({ taskDirective: 'first' }));
    scheduler.register(makeJob({ taskDirective: 'second' }));

    expect(scheduler.list()).toHaveLength(1);
    expect(scheduler.get('job-1')!.taskDirective).toBe('second');
  });

  it('unregister removes the job', () => {
    scheduler = new OrgScheduler();
    scheduler.register(makeJob());
    scheduler.unregister('job-1');

    expect(scheduler.get('job-1')).toBeUndefined();
    expect(scheduler.list()).toHaveLength(0);
  });

  it('tolerates an invalid cron expression without throwing', () => {
    scheduler = new OrgScheduler();
    const job = makeJob({ schedule: 'not-a-cron-expression' });
    expect(() => scheduler.register(job)).not.toThrow();
    // Job is still tracked even though scheduling failed.
    expect(scheduler.get('job-1')).toBe(job);
  });

  it('handleMissedRuns fires the handler once for a missed run-once-on-resume job', () => {
    scheduler = new OrgScheduler();
    const handler = vi.fn().mockResolvedValue(undefined);
    scheduler.setHandler(handler);

    const now = Date.now();
    const job = makeJob({
      enabled: true,
      missedRunPolicy: 'run-once-on-resume',
      lastRunAt: now - 1000,
      nextRunAt: now - 500,
    });
    scheduler.register(job);
    // Force a missed state independent of the (valid) schedule timer.
    job.nextRunAt = now - 500;
    job.lastRunAt = now - 1000;

    scheduler.handleMissedRuns(now);
    scheduler.handleMissedRuns(now);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith(job);
  });

  it('handleMissedRuns skips jobs with skip policy and disabled jobs', () => {
    scheduler = new OrgScheduler();
    const handler = vi.fn().mockResolvedValue(undefined);
    scheduler.setHandler(handler);

    const now = Date.now();
    const skipJob = makeJob({
      id: 'job-skip',
      enabled: true,
      missedRunPolicy: 'skip',
      lastRunAt: now - 1000,
      nextRunAt: now - 500,
    });
    scheduler.register(skipJob);
    const disabledJob = makeJob({
      id: 'job-off',
      enabled: false,
      missedRunPolicy: 'run-once-on-resume',
      lastRunAt: now - 1000,
      nextRunAt: now - 500,
    });
    scheduler.register(disabledJob);

    scheduler.handleMissedRuns(now);
    expect(handler).not.toHaveBeenCalled();
  });

  it('fires a missed run with the window closed, driven by a fake clock', async () => {
    vi.useFakeTimers();
    // Window open on Jan 1 at 08:00 UTC; a daily 09:00 job is registered.
    vi.setSystemTime(new Date('2026-01-01T08:00:00Z'));
    scheduler = new OrgScheduler();
    const handler = vi.fn().mockResolvedValue(undefined);
    scheduler.setHandler(handler);
    const job = makeJob({
      schedule: '0 9 * * *',
      timezone: 'UTC',
      missedRunPolicy: 'run-once-on-resume',
      // The job ran on Dec 31 before the window closed.
      lastRunAt: Date.parse('2025-12-31T09:00:00Z'),
    });
    scheduler.register(job);
    expect(job.nextRunAt).toBe(Date.parse('2026-01-01T09:00:00Z'));

    // Window closes and the machine stays off past the 09:00 slot. The clock
    // jumps to Jan 2 10:00 UTC; no timers fire while closed.
    vi.setSystemTime(new Date('2026-01-02T10:00:00Z'));
    scheduler.handleMissedRuns();

    // Exactly one catch-up run fires; a second resume does not re-fire it.
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith(job);
    expect(job.nextRunAt).toBeGreaterThan(Date.now());
    scheduler.handleMissedRuns();
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
