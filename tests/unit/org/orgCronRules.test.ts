/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import {
  buildOrgCronExpression,
  computeNextCronRunAt,
  getPendingMissedCronRun,
  isCronJobDue,
  ORG_CRON_TICK_MS,
  parseCronExpression,
  parseCronField,
  parseOrgCronPreset,
} from '@/common/org/orgCronRules';
import type { OrgCronJob } from '@/types/organization';

describe('orgCronRules', () => {
  describe('parseCronField & parseCronExpression', () => {
    it('parses wildcards, step values, ranges, and weekday names', () => {
      const expr = parseCronExpression('*/15 9-11 * * MON,WED,FRI');
      expect(expr).not.toBeNull();
      expect(Array.from(expr!.minutes)).toEqual([0, 15, 30, 45]);
      expect(Array.from(expr!.hours)).toEqual([9, 10, 11]);
      expect(Array.from(expr!.daysOfWeek)).toEqual([1, 3, 5]);
    });

    it('rejects invalid fields and reversed ranges', () => {
      expect(parseCronField('99', 0, 59)).toBeNull();
      expect(parseCronField('10-5', 0, 23)).toBeNull();
      expect(parseCronExpression('0 9 * *')).toBeNull();
      expect(parseCronExpression('bad * * * *')).toBeNull();
    });
  });

  describe('computeNextCronRunAt', () => {
    it('computes next weekly Monday 09:00 occurrence in local time', () => {
      // Tuesday 2026-12-01 10:00 local -> next Monday is 2026-12-07 09:00
      const tuesday = new Date(2026, 11, 1, 10, 0, 0, 0).getTime();
      const next = computeNextCronRunAt('0 9 * * MON', tuesday);
      expect(next).toBeDefined();
      const d = new Date(next!);
      expect(d.getFullYear()).toBe(2026);
      expect(d.getMonth()).toBe(11);
      expect(d.getDate()).toBe(7);
      expect(d.getHours()).toBe(9);
      expect(d.getMinutes()).toBe(0);
    });

    it('returns undefined when expression is invalid', () => {
      expect(computeNextCronRunAt('invalid-cron', Date.now())).toBeUndefined();
    });
  });

  describe('isCronJobDue', () => {
    const baseJob: OrgCronJob = {
      id: 'job-1',
      departmentId: 'dept-1',
      name: 'Weekly Video',
      cronExpression: '0 9 * * MON',
      taskDirective: 'Create and post weekly YouTube video',
      enabled: true,
      nextRunAt: 10_000,
    };

    it('returns true only when enabled, non-empty directive, and nextRunAt <= now', () => {
      expect(isCronJobDue(baseJob, 10_000)).toBe(true);
      expect(isCronJobDue(baseJob, 9_999)).toBe(false);
    });

    it('returns false when disabled, missing nextRunAt, or blank directive', () => {
      expect(isCronJobDue({ ...baseJob, enabled: false }, 20_000)).toBe(false);
      expect(isCronJobDue({ ...baseJob, nextRunAt: undefined }, 20_000)).toBe(false);
      expect(isCronJobDue({ ...baseJob, taskDirective: '   ' }, 20_000)).toBe(false);
    });
  });

  describe('buildOrgCronExpression & parseOrgCronPreset', () => {
    it('round-trips weekly presets with multiple weekdays', () => {
      const expr = buildOrgCronExpression({
        preset: 'weekly',
        time: '14:30',
        weekdays: ['MON', 'THU'],
      });
      expect(expr).toBe('30 14 * * MON,THU');

      const parsed = parseOrgCronPreset(expr);
      expect(parsed).toEqual({
        preset: 'weekly',
        time: '14:30',
        weekdays: ['MON', 'THU'],
        dayOfMonth: 1,
      });
    });

    it('falls back to custom preset for step expressions', () => {
      const parsed = parseOrgCronPreset('*/10 * * * *');
      expect(parsed.preset).toBe('custom');
    });
  });

  describe('getPendingMissedCronRun', () => {
    const base = { enabled: true, nextRunAt: 1_000_000, lastRunAt: undefined as number | undefined };

    it('derives pending missed run only after two ticks overdue, honouring policy', () => {
      expect(getPendingMissedCronRun(base, 1_000_000 + ORG_CRON_TICK_MS * 2)).toBeUndefined();
      expect(getPendingMissedCronRun(base, 1_000_000 + ORG_CRON_TICK_MS * 2 + 1)).toEqual({
        missedAt: 1_000_000,
        policy: 'run-once-on-resume',
        action: 'run',
      });
      expect(
        getPendingMissedCronRun({ ...base, missedRunPolicy: 'skip' }, 1_000_000 + ORG_CRON_TICK_MS * 2 + 1)
      ).toEqual({ missedAt: 1_000_000, policy: 'skip', action: 'skip' });
    });

    it('returns undefined for disabled, missing nextRunAt, or already-consumed runs', () => {
      const now = 1_000_000 + ORG_CRON_TICK_MS * 3;
      expect(getPendingMissedCronRun({ ...base, enabled: false }, now)).toBeUndefined();
      expect(
        getPendingMissedCronRun({ enabled: true, nextRunAt: undefined, lastRunAt: undefined }, now)
      ).toBeUndefined();
      expect(getPendingMissedCronRun({ ...base, lastRunAt: 1_000_000 }, now)).toBeUndefined();
    });
  });
});
