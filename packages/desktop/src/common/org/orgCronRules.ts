/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { OrgCronJob } from '@/types/organization';

const DAY_NAMES: Record<string, number> = {
  SUN: 0,
  MON: 1,
  TUE: 2,
  WED: 3,
  THU: 4,
  FRI: 5,
  SAT: 6,
};

const MONTH_NAMES: Record<string, number> = {
  JAN: 1,
  FEB: 2,
  MAR: 3,
  APR: 4,
  MAY: 5,
  JUN: 6,
  JUL: 7,
  AUG: 8,
  SEP: 9,
  OCT: 10,
  NOV: 11,
  DEC: 12,
};

function parseTokenValue(raw: string, min: number, max: number, aliases?: Record<string, number>): number | null {
  const upper = raw.trim().toUpperCase();
  if (aliases && upper in aliases) {
    return aliases[upper];
  }
  if (!/^\d+$/.test(upper)) return null;
  let num = Number(upper);
  // Standard cron treats weekday 7 as Sunday (0)
  if (min === 0 && max === 6 && num === 7) num = 0;
  if (num < min || num > max) return null;
  return num;
}

/**
 * Parses a single 5-field cron field (supports `*`, `*\/n`, `a-b`, `a-b/n`, and comma lists).
 * Returns null when the field is syntactically invalid.
 */
export function parseCronField(
  field: string,
  min: number,
  max: number,
  aliases?: Record<string, number>
): Set<number> | null {
  const trimmed = field.trim();
  if (!trimmed) return null;

  const result = new Set<number>();
  const parts = trimmed.split(',');

  for (const part of parts) {
    const [rangePart, stepPart] = part.split('/');
    if (part.split('/').length > 2) return null;

    let step = 1;
    if (stepPart !== undefined) {
      if (!/^\d+$/.test(stepPart)) return null;
      step = Number(stepPart);
      if (step <= 0) return null;
    }

    if (rangePart === '*') {
      for (let v = min; v <= max; v += step) {
        result.add(v);
      }
      continue;
    }

    if (rangePart.includes('-')) {
      const bounds = rangePart.split('-');
      if (bounds.length !== 2) return null;
      const start = parseTokenValue(bounds[0], min, max, aliases);
      const end = parseTokenValue(bounds[1], min, max, aliases);
      if (start === null || end === null || start > end) return null;
      for (let v = start; v <= end; v += step) {
        result.add(v);
      }
      continue;
    }

    const single = parseTokenValue(rangePart, min, max, aliases);
    if (single === null) return null;
    if (stepPart !== undefined) {
      for (let v = single; v <= max; v += step) {
        result.add(v);
      }
    } else {
      result.add(single);
    }
  }

  return result.size > 0 ? result : null;
}

type ParsedCronExpr = {
  minutes: Set<number>;
  hours: Set<number>;
  daysOfMonth: Set<number>;
  months: Set<number>;
  daysOfWeek: Set<number>;
  domWildcard: boolean;
  dowWildcard: boolean;
};

/** Parses a 5-field cron expression (`min hour dom month dow`). */
export function parseCronExpression(expr: string): ParsedCronExpr | null {
  const fields = expr.trim().split(/\s+/);
  if (fields.length !== 5) return null;

  const minutes = parseCronField(fields[0], 0, 59);
  const hours = parseCronField(fields[1], 0, 23);
  const daysOfMonth = parseCronField(fields[2], 1, 31);
  const months = parseCronField(fields[3], 1, 12, MONTH_NAMES);
  const daysOfWeek = parseCronField(fields[4], 0, 6, DAY_NAMES);

  if (!minutes || !hours || !daysOfMonth || !months || !daysOfWeek) return null;

  return {
    minutes,
    hours,
    daysOfMonth,
    months,
    daysOfWeek,
    domWildcard: fields[2].trim() === '*',
    dowWildcard: fields[4].trim() === '*',
  };
}

/**
 * Computes the next matching local-time epoch ms strictly after `fromMs`
 * (searches up to 366 days ahead). Returns undefined for invalid expressions.
 */
export function computeNextCronRunAt(expr: string, fromMs = Date.now()): number | undefined {
  const parsed = parseCronExpression(expr);
  if (!parsed) return undefined;

  // Start at the next whole minute after fromMs
  const start = new Date(fromMs);
  start.setSeconds(0, 0);
  start.setMinutes(start.getMinutes() + 1);

  const maxMinutes = 366 * 24 * 60;
  const cursor = new Date(start.getTime());

  for (let i = 0; i < maxMinutes; i++) {
    const month = cursor.getMonth() + 1;
    if (!parsed.months.has(month)) {
      cursor.setMonth(cursor.getMonth() + 1, 1);
      cursor.setHours(0, 0, 0, 0);
      continue;
    }

    const dom = cursor.getDate();
    const dow = cursor.getDay();
    const domMatch = parsed.daysOfMonth.has(dom);
    const dowMatch = parsed.daysOfWeek.has(dow);
    const dayMatches = parsed.domWildcard || parsed.dowWildcard ? domMatch && dowMatch : domMatch || dowMatch;

    if (!dayMatches) {
      cursor.setDate(cursor.getDate() + 1);
      cursor.setHours(0, 0, 0, 0);
      continue;
    }

    if (!parsed.hours.has(cursor.getHours())) {
      cursor.setHours(cursor.getHours() + 1, 0, 0, 0);
      continue;
    }

    if (parsed.minutes.has(cursor.getMinutes())) {
      return cursor.getTime();
    }

    cursor.setMinutes(cursor.getMinutes() + 1);
  }

  return undefined;
}

/** Returns true when an enabled OrgCronJob is due to run at `nowMs`. */
export function isCronJobDue(job: OrgCronJob, nowMs = Date.now()): boolean {
  if (!job.enabled) return false;
  if (!job.taskDirective?.trim()) return false;
  if (typeof job.nextRunAt === 'number' && Number.isFinite(job.nextRunAt)) {
    return job.nextRunAt <= nowMs;
  }
  return false;
}

/**
 * Decide what a due cron job should do this tick, honouring its missed-run
 * policy. A job is "missed" when its scheduled time passed while the app was
 * closed/offline — only identifiable on the first tick after resume, when
 * `nextRunAt` is older than the previous tick window. Callers pass
 * `missed` explicitly; this helper only resolves the policy.
 *
 * - `skip` + missed → do not dispatch; caller advances `nextRunAt`.
 * - everything else → dispatch once (never a catch-up burst).
 */
export function resolveMissedRunAction(job: Pick<OrgCronJob, 'missedRunPolicy'>, missed: boolean): 'run' | 'skip' {
  if (missed && job.missedRunPolicy === 'skip') return 'skip';
  return 'run';
}

/** Scheduler tick cadence; a run is only "missed" after two ticks overdue. */
export const ORG_CRON_TICK_MS = 30_000;

/**
 * Derive a pending missed run from persisted fields only (no `lastMissedAt`
 * is stored). Mirrors the org scheduler tick: enabled job whose
 * `nextRunAt` is older than two ticks and not yet consumed by a later
 * `lastRunAt`. The would-be tick action follows `missedRunPolicy`.
 */
export function getPendingMissedCronRun(
  job: Pick<OrgCronJob, 'enabled' | 'missedRunPolicy' | 'nextRunAt' | 'lastRunAt'>,
  nowMs = Date.now()
): { missedAt: number; policy: NonNullable<OrgCronJob['missedRunPolicy']>; action: 'run' | 'skip' } | undefined {
  if (!job.enabled) return undefined;
  const nextRunAt = job.nextRunAt;
  if (typeof nextRunAt !== 'number' || !Number.isFinite(nextRunAt)) return undefined;
  if (nowMs - nextRunAt <= ORG_CRON_TICK_MS * 2) return undefined;
  if (typeof job.lastRunAt === 'number' && Number.isFinite(job.lastRunAt) && job.lastRunAt >= nextRunAt) {
    return undefined;
  }
  const policy = job.missedRunPolicy ?? 'run-once-on-resume';
  return { missedAt: nextRunAt, policy, action: resolveMissedRunAction({ missedRunPolicy: policy }, true) };
}

export type OrgCronPreset = 'daily' | 'weekly' | 'monthly' | 'custom';

export const ORG_CRON_WEEKDAYS = [
  { value: 'MON', label: 'Mon' },
  { value: 'TUE', label: 'Tue' },
  { value: 'WED', label: 'Wed' },
  { value: 'THU', label: 'Thu' },
  { value: 'FRI', label: 'Fri' },
  { value: 'SAT', label: 'Sat' },
  { value: 'SUN', label: 'Sun' },
] as const;

/** Builds a 5-field cron expression for common schedule presets. */
export function buildOrgCronExpression(opts: {
  preset: OrgCronPreset;
  time?: string;
  weekdays?: string[];
  dayOfMonth?: number;
  customExpr?: string;
}): string {
  const [hRaw, mRaw] = (opts.time || '09:00').split(':');
  const hour = Math.min(23, Math.max(0, Number(hRaw) || 0));
  const minute = Math.min(59, Math.max(0, Number(mRaw) || 0));

  switch (opts.preset) {
    case 'daily':
      return `${minute} ${hour} * * *`;
    case 'weekly': {
      const days = (opts.weekdays ?? []).filter(Boolean);
      const dow = days.length > 0 ? days.join(',') : 'MON';
      return `${minute} ${hour} * * ${dow}`;
    }
    case 'monthly': {
      const dom = Math.min(31, Math.max(1, Math.floor(opts.dayOfMonth ?? 1)));
      return `${minute} ${hour} ${dom} * *`;
    }
    case 'custom':
      return (opts.customExpr || '0 9 * * *').trim();
  }
}

/** Parses a 5-field cron expression back into a UI preset when possible. */
export function parseOrgCronPreset(expr: string): {
  preset: OrgCronPreset;
  time: string;
  weekdays: string[];
  dayOfMonth: number;
} {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) {
    return { preset: 'custom', time: '09:00', weekdays: ['MON'], dayOfMonth: 1 };
  }
  const [minStr, hourStr, domStr, monthStr, dowStr] = parts;
  const min = Number(minStr);
  const hour = Number(hourStr);
  const validTime = /^\d+$/.test(minStr) && /^\d+$/.test(hourStr) && min >= 0 && min <= 59 && hour >= 0 && hour <= 23;
  const time = validTime ? `${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}` : '09:00';

  if (validTime && domStr === '*' && monthStr === '*' && dowStr === '*') {
    return { preset: 'daily', time, weekdays: ['MON'], dayOfMonth: 1 };
  }

  if (validTime && domStr === '*' && monthStr === '*' && dowStr !== '*') {
    const validDays = new Set<string>(ORG_CRON_WEEKDAYS.map((w) => w.value));
    const days = dowStr
      .toUpperCase()
      .split(',')
      .filter((d) => validDays.has(d));
    if (days.length > 0) {
      return { preset: 'weekly', time, weekdays: days, dayOfMonth: 1 };
    }
  }

  if (validTime && /^\d+$/.test(domStr) && monthStr === '*' && dowStr === '*') {
    const dom = Number(domStr);
    if (dom >= 1 && dom <= 31) {
      return { preset: 'monthly', time, weekdays: ['MON'], dayOfMonth: dom };
    }
  }

  return { preset: 'custom', time, weekdays: ['MON'], dayOfMonth: 1 };
}
