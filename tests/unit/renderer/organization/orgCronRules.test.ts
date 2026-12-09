/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect } from 'vitest';
import {
  buildOrgCronExpression,
  computeNextCronRunAt,
  isCronJobDue,
  parseCronExpression,
  parseOrgCronPreset,
} from '@/common/org/orgCronRules';
import type { OrgCronJob } from '@/types/organization';

function job(overrides: Partial<OrgCronJob> = {}): OrgCronJob {
  return {
    id: 'cron-1',
    departmentId: 'dept-1',
    name: 'Daily summary',
    cronExpression: '0 9 * * *',
    taskDirective: 'Summarize changes',
    enabled: true,
    ...overrides,
  };
}

describe('computeNextCronRunAt', () => {
  it('returns the next 9 AM for a daily expression', () => {
    const from = new Date(2026, 0, 15, 8, 0, 0).getTime();
    const next = computeNextCronRunAt('0 9 * * *', from);
    const d = new Date(next!);
    expect(next).toBeTypeOf('number');
    expect(d.getHours()).toBe(9);
    expect(d.getMinutes()).toBe(0);
    expect(d.getDate()).toBe(15);
  });

  it("rolls to the next day once today's slot has passed", () => {
    const from = new Date(2026, 0, 15, 10, 0, 0).getTime();
    const next = computeNextCronRunAt('0 9 * * *', from);
    const d = new Date(next!);
    expect(d.getDate()).toBe(16);
    expect(d.getHours()).toBe(9);
  });

  it('supports weekday names and lists', () => {
    // 2026-01-15 is a Thursday; next Monday 9 AM should be 2026-01-19.
    const from = new Date(2026, 0, 15, 10, 0, 0).getTime();
    const next = computeNextCronRunAt('0 9 * * MON', from);
    const d = new Date(next!);
    expect(d.getDay()).toBe(1);
    expect(d.getDate()).toBe(19);
    expect(d.getHours()).toBe(9);
  });

  it('supports steps', () => {
    const from = new Date(2026, 0, 15, 8, 7, 0).getTime();
    const next = computeNextCronRunAt('*/15 * * * *', from);
    const d = new Date(next!);
    expect(d.getMinutes()).toBe(15);
  });

  it('returns undefined for invalid expressions', () => {
    expect(computeNextCronRunAt('not a cron')).toBeUndefined();
    expect(computeNextCronRunAt('99 99 99 99 99')).toBeUndefined();
    expect(computeNextCronRunAt('* * * *')).toBeUndefined();
  });
});

describe('parseCronExpression', () => {
  it('parses a daily expression with wildcards', () => {
    const parsed = parseCronExpression('0 9 * * *');
    expect(parsed).not.toBeNull();
    expect(parsed!.minutes.has(0)).toBe(true);
    expect(parsed!.hours.has(9)).toBe(true);
    expect(parsed!.domWildcard).toBe(true);
    expect(parsed!.dowWildcard).toBe(true);
  });

  it('returns null for a malformed expression', () => {
    expect(parseCronExpression('bogus')).toBeNull();
  });
});

describe('buildOrgCronExpression + parseOrgCronPreset round-trips', () => {
  it('daily preset', () => {
    const expr = buildOrgCronExpression({ preset: 'daily', time: '09:30' });
    expect(expr).toBe('30 9 * * *');
    const back = parseOrgCronPreset(expr);
    expect(back.preset).toBe('daily');
    expect(back.time).toBe('09:30');
  });

  it('weekly preset with weekdays', () => {
    const expr = buildOrgCronExpression({ preset: 'weekly', time: '08:00', weekdays: ['MON', 'WED'] });
    expect(expr).toBe('0 8 * * MON,WED');
    const back = parseOrgCronPreset(expr);
    expect(back.preset).toBe('weekly');
    expect(back.weekdays).toEqual(['MON', 'WED']);
  });

  it('monthly preset', () => {
    const expr = buildOrgCronExpression({ preset: 'monthly', time: '07:00', dayOfMonth: 15 });
    expect(expr).toBe('0 7 15 * *');
    const back = parseOrgCronPreset(expr);
    expect(back.preset).toBe('monthly');
    expect(back.dayOfMonth).toBe(15);
  });

  it('custom preset falls through', () => {
    const expr = buildOrgCronExpression({ preset: 'custom', customExpr: '*/30 * * * *' });
    expect(expr).toBe('*/30 * * * *');
    expect(parseOrgCronPreset(expr).preset).toBe('custom');
  });
});

describe('isCronJobDue', () => {
  const now = 1_800_000_000_000;

  it('is due when enabled and nextRunAt is in the past', () => {
    expect(isCronJobDue(job({ enabled: true, nextRunAt: now - 1 }), now)).toBe(true);
  });

  it('is not due in the future', () => {
    expect(isCronJobDue(job({ enabled: true, nextRunAt: now + 1000 }), now)).toBe(false);
  });

  it('is not due when disabled or without a directive', () => {
    expect(isCronJobDue(job({ enabled: false, nextRunAt: now - 1 }), now)).toBe(false);
    expect(isCronJobDue(job({ taskDirective: '   ', nextRunAt: now - 1 }), now)).toBe(false);
  });

  it('is not due without a computed nextRunAt', () => {
    expect(isCronJobDue(job({ enabled: true }), now)).toBe(false);
  });
});
