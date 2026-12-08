/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  OrgDashboardReport,
  OrgGoal,
  OrgMilestone,
  OrgReportBreakdownRow,
  OrgReportPeriod,
  OrgReportStatusSlice,
  OrgReportTrendPoint,
  OrgTask,
  OrgTaskPriority,
  OrgTaskRecurrence,
  OrgTaskStatus,
} from '@/types/orgTasks';

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Parses a due date string into epoch ms in the user's local timezone.
 * - Date-only (`YYYY-MM-DD`) is due at the end of that local date (`23:59:59.999`).
 * - Timed ISO strings use their parsed timestamp.
 */
export function parseDueAtLocal(dueDate?: string | null): number | null {
  if (!dueDate || typeof dueDate !== 'string') return null;
  const trimmed = dueDate.trim();
  if (!trimmed) return null;

  const dateOnly = DATE_ONLY_RE.exec(trimmed);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]) - 1;
    const day = Number(dateOnly[3]);
    const d = new Date(year, month, day, 23, 59, 59, 999);
    return Number.isNaN(d.getTime()) ? null : d.getTime();
  }

  const parsed = Date.parse(trimmed);
  return Number.isNaN(parsed) ? null : parsed;
}

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Computes the next YYYY-MM-DD due date for a recurring task in local time.
 * Returns null if recurrence is none or if the next occurrence exceeds `endDate`.
 */
export function computeNextDueDate(
  currentDueDate: string | null | undefined,
  recurrence: OrgTaskRecurrence | null | undefined,
  now = Date.now()
): string | null {
  if (!recurrence || recurrence.type === 'none') return null;

  const baseTs = parseDueAtLocal(currentDueDate) ?? now;
  const base = new Date(baseTs);
  const baseLocal = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 12, 0, 0, 0);
  const interval = Math.max(1, Math.floor(recurrence.interval ?? 1));

  let next = new Date(baseLocal.getTime());

  if (recurrence.type === 'daily') {
    next.setDate(next.getDate() + interval);
  } else if (recurrence.type === 'fixed_days') {
    const days = (recurrence.daysOfWeek || []).filter((d) => d >= 0 && d <= 6);
    if (days.length > 0) {
      const daySet = new Set(days);
      for (let offset = 1; offset <= 7; offset++) {
        const cand = new Date(baseLocal.getTime());
        cand.setDate(cand.getDate() + offset);
        if (daySet.has(cand.getDay())) {
          next = cand;
          break;
        }
      }
    } else {
      next.setDate(next.getDate() + interval);
    }
  } else if (recurrence.type === 'weekly') {
    const days = (recurrence.daysOfWeek || []).filter((d) => d >= 0 && d <= 6);
    if (days.length > 0) {
      const daySet = new Set(days);
      let found: Date | null = null;
      for (let offset = 1; offset <= 7 * interval; offset++) {
        const cand = new Date(baseLocal.getTime());
        cand.setDate(cand.getDate() + offset);
        if (daySet.has(cand.getDay())) {
          found = cand;
          break;
        }
      }
      next = found ?? new Date(baseLocal.getFullYear(), baseLocal.getMonth(), baseLocal.getDate() + 7 * interval);
    } else {
      next.setDate(next.getDate() + 7 * interval);
    }
  } else if (recurrence.type === 'monthly') {
    const targetDay = recurrence.dayOfMonth ?? baseLocal.getDate();
    const targetMonthIndex = baseLocal.getMonth() + interval;
    const targetYear = baseLocal.getFullYear() + Math.floor(targetMonthIndex / 12);
    const normalizedMonth = ((targetMonthIndex % 12) + 12) % 12;
    const lastDayOfTargetMonth = new Date(targetYear, normalizedMonth + 1, 0).getDate();
    next = new Date(targetYear, normalizedMonth, Math.min(targetDay, lastDayOfTargetMonth), 12, 0, 0, 0);
  }

  const nextKey = formatLocalDateKey(next.getTime());
  if (recurrence.endDate) {
    const endKey = recurrence.endDate.trim().slice(0, 10);
    if (endKey && nextKey > endKey) {
      return null;
    }
  }
  return nextKey;
}

export function formatRecurrenceLabel(recurrence?: OrgTaskRecurrence | null): string {
  if (!recurrence || recurrence.type === 'none') return '';
  const interval = Math.max(1, Math.floor(recurrence.interval ?? 1));
  if (recurrence.type === 'daily') {
    return interval === 1 ? 'Daily' : `Every ${interval} days`;
  }
  if (recurrence.type === 'weekly') {
    const days = (recurrence.daysOfWeek || []).filter((d) => d >= 0 && d <= 6).map((d) => WEEKDAY_NAMES[d]);
    if (days.length > 0) return `Weekly (${days.join(', ')})`;
    return interval === 1 ? 'Weekly' : `Every ${interval} weeks`;
  }
  if (recurrence.type === 'monthly') {
    return interval === 1 ? 'Monthly' : `Every ${interval} months`;
  }
  if (recurrence.type === 'fixed_days') {
    const days = (recurrence.daysOfWeek || []).filter((d) => d >= 0 && d <= 6).map((d) => WEEKDAY_NAMES[d]);
    if (days.length > 0) return `Fixed days (${days.join(', ')})`;
    return `Every ${interval} days`;
  }
  return '';
}

export function startOfLocalDay(ts: number): number {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime();
}

export function endOfLocalDay(ts: number): number {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).getTime();
}

export function formatLocalDateKey(ts: number): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function isTaskTerminal(status: OrgTaskStatus): boolean {
  return status === 'completed' || status === 'cancelled';
}

export function isTaskOverdue(task: Pick<OrgTask, 'status' | 'dueAt'>, now = Date.now()): boolean {
  if (isTaskTerminal(task.status)) return false;
  if (task.dueAt == null) return false;
  return now > task.dueAt;
}

export function isDueTodayLocal(
  task: Pick<OrgTask, 'dueAt' | 'scheduledForToday' | 'status'>,
  now = Date.now()
): boolean {
  if (isTaskTerminal(task.status)) return false;
  if (task.scheduledForToday) return true;
  if (task.dueAt == null) return false;
  const dayStart = startOfLocalDay(now);
  const dayEnd = endOfLocalDay(now);
  return task.dueAt >= dayStart && task.dueAt <= dayEnd;
}

export function isDueUpcomingLocal(task: Pick<OrgTask, 'dueAt' | 'status'>, now = Date.now()): boolean {
  if (isTaskTerminal(task.status)) return false;
  if (task.dueAt == null) return false;
  return task.dueAt > endOfLocalDay(now);
}

/**
 * Explicit mapping from AionCore `team_tasks` status strings to authoritative `OrgTaskStatus`.
 */
export function mapBackendStatusToOrgStatus(backendStatus?: string | null): OrgTaskStatus {
  const normalized = (backendStatus || '').trim().toLowerCase();
  switch (normalized) {
    case 'in_progress':
    case 'working':
    case 'running':
      return 'in_progress';
    case 'ready_for_review':
    case 'review':
    case 'awaiting_review':
      return 'ready_for_review';
    case 'completed':
    case 'done':
    case 'finished':
      return 'completed';
    case 'blocked':
    case 'failed':
    case 'error':
      return 'blocked';
    case 'cancelled':
    case 'canceled':
      return 'cancelled';
    case 'pending':
    case 'planned':
    case 'todo':
    default:
      return 'planned';
  }
}

export function mapOrgStatusToBackendStatus(status: OrgTaskStatus): string {
  switch (status) {
    case 'planned':
      return 'pending';
    case 'in_progress':
      return 'in_progress';
    case 'ready_for_review':
      return 'ready_for_review';
    case 'completed':
      return 'completed';
    case 'blocked':
      return 'blocked';
    case 'cancelled':
      return 'cancelled';
  }
}

/**
 * Authoritative status reconciliation rule between Organization (`org_tasks`) and AionCore (`team_tasks`).
 * - User-gated Organization states (`ready_for_review`, `completed`, `cancelled`) are never overwritten by backend sync.
 * - Active states (`planned`, `in_progress`, `blocked`) only adopt backend changes when `bt.status` actually changed
 *   since the last sync.
 * - If a task has `acceptanceCriteria` and the backend reports completion, it moves to `ready_for_review` for user acceptance.
 */
export function reconcileSyncedStatus(params: {
  orgStatus: OrgTaskStatus;
  lastBackendStatus?: string | null;
  nextBackendStatus?: string | null;
  hasAcceptanceCriteria?: boolean;
}): OrgTaskStatus {
  const { orgStatus, lastBackendStatus, nextBackendStatus, hasAcceptanceCriteria } = params;
  if (orgStatus === 'ready_for_review' || orgStatus === 'completed' || orgStatus === 'cancelled') {
    return orgStatus;
  }
  const backendChanged = (nextBackendStatus ?? null) !== (lastBackendStatus ?? null);
  if (!backendChanged) {
    return orgStatus;
  }
  const mapped = mapBackendStatusToOrgStatus(nextBackendStatus);
  if (mapped === 'completed' && hasAcceptanceCriteria) {
    return 'ready_for_review';
  }
  return mapped;
}

export const PRIORITY_WEIGHT: Record<OrgTaskPriority, number> = {
  urgent: 4,
  high: 3,
  normal: 2,
  low: 1,
};

/**
 * Returns true if setting `dependsOnTaskIds` on `taskId` would introduce a cycle.
 */
export function wouldCreateDependencyCycle(
  taskId: string,
  dependsOnTaskIds: string[],
  allTasks: Array<Pick<OrgTask, 'id' | 'dependsOnTaskIds'>>
): boolean {
  if (dependsOnTaskIds.includes(taskId)) return true;

  const adj = new Map<string, string[]>();
  for (const t of allTasks) {
    adj.set(t.id, t.id === taskId ? dependsOnTaskIds : t.dependsOnTaskIds || []);
  }
  if (!adj.has(taskId)) {
    adj.set(taskId, dependsOnTaskIds);
  }

  const visited = new Set<string>();
  const stack = [...dependsOnTaskIds];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current === taskId) return true;
    if (visited.has(current)) continue;
    visited.add(current);
    const deps = adj.get(current) || [];
    for (const dep of deps) {
      if (!visited.has(dep)) stack.push(dep);
    }
  }
  return false;
}

/**
 * Computes goal progress based on completed milestones when milestones exist.
 * When no milestones exist, returns task counts separately without claiming milestone completion.
 */
export function computeGoalProgress(
  goal: Pick<OrgGoal, 'id' | 'linkedTaskIds'>,
  milestones: OrgMilestone[],
  tasks: OrgTask[]
): {
  hasMilestones: boolean;
  completedMilestones: number;
  totalMilestones: number;
  milestonePercent: number | null;
  completedTasks: number;
  totalTasks: number;
} {
  const goalMilestones = milestones.filter((m) => m.goalId === goal.id);
  const linkedTaskSet = new Set(goal.linkedTaskIds || []);
  const goalTasks = tasks.filter((t) => t.goalId === goal.id || linkedTaskSet.has(t.id));
  const completedTasks = goalTasks.filter((t) => t.status === 'completed').length;

  if (goalMilestones.length > 0) {
    const completedMilestones = goalMilestones.filter((m) => m.completed).length;
    return {
      hasMilestones: true,
      completedMilestones,
      totalMilestones: goalMilestones.length,
      milestonePercent: Math.round((completedMilestones / goalMilestones.length) * 100),
      completedTasks,
      totalTasks: goalTasks.length,
    };
  }

  return {
    hasMilestones: false,
    completedMilestones: 0,
    totalMilestones: 0,
    milestonePercent: null,
    completedTasks,
    totalTasks: goalTasks.length,
  };
}

export function getPeriodBounds(
  period: OrgReportPeriod,
  now = Date.now(),
  customStart?: number,
  customEnd?: number
): { rangeStart: number; rangeEnd: number } {
  const d = new Date(now);
  if (period === 'today') {
    return {
      rangeStart: startOfLocalDay(now),
      rangeEnd: endOfLocalDay(now),
    };
  }
  if (period === 'week') {
    // Local week starting Monday
    const day = d.getDay();
    const diffToMonday = day === 0 ? -6 : 1 - day;
    const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() + diffToMonday, 0, 0, 0, 0);
    const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6, 23, 59, 59, 999);
    return {
      rangeStart: monday.getTime(),
      rangeEnd: sunday.getTime(),
    };
  }
  if (period === 'month') {
    const first = new Date(d.getFullYear(), d.getMonth(), 1, 0, 0, 0, 0);
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59, 999);
    return {
      rangeStart: first.getTime(),
      rangeEnd: last.getTime(),
    };
  }
  const start = customStart != null ? startOfLocalDay(customStart) : startOfLocalDay(now);
  const end = customEnd != null ? endOfLocalDay(customEnd) : endOfLocalDay(now);
  return { rangeStart: Math.min(start, end), rangeEnd: Math.max(start, end) };
}

export function computeDashboardReport(
  tasks: OrgTask[],
  params: {
    period: OrgReportPeriod;
    now?: number;
    customStart?: number;
    customEnd?: number;
    departmentNames?: Record<string, string>;
    projectNames?: Record<string, string>;
    memberNames?: Record<string, string>;
  }
): OrgDashboardReport {
  const now = params.now ?? Date.now();
  const { rangeStart, rangeEnd } = getPeriodBounds(params.period, now, params.customStart, params.customEnd);

  const completedInPeriodTasks = tasks.filter(
    (t) =>
      t.status === 'completed' &&
      t.completionHistoryKnown &&
      t.completedAt != null &&
      t.completedAt >= rangeStart &&
      t.completedAt <= rangeEnd
  );

  const createdInPeriodTasks = tasks.filter((t) => t.createdAt >= rangeStart && t.createdAt <= rangeEnd);

  const unknownCompletionHistoryCount = tasks.filter(
    (t) => t.status === 'completed' && (!t.completionHistoryKnown || t.completedAt == null)
  ).length;

  const currentlyInProgress = tasks.filter((t) => t.status === 'in_progress').length;
  const currentlyBlocked = tasks.filter((t) => t.status === 'blocked').length;
  const currentlyOverdue = tasks.filter((t) => isTaskOverdue(t, now)).length;
  const needsReviewCount = tasks.filter((t) => t.status === 'ready_for_review').length;

  // Build trend buckets across [rangeStart, rangeEnd]:
  // <= 90 days: daily; <= 365 days: weekly; > 365 days: monthly
  const trendMap = new Map<string, OrgReportTrendPoint>();
  const startDay = startOfLocalDay(rangeStart);
  const endDay = startOfLocalDay(rangeEnd);
  const rawDays = Math.max(1, Math.round((endDay - startDay) / 86400000) + 1);
  const granularity: 'day' | 'week' | 'month' = rawDays <= 90 ? 'day' : rawDays <= 365 ? 'week' : 'month';

  const getBucketKeyAndLabel = (ts: number): { key: string; label: string } => {
    const d = new Date(ts);
    if (granularity === 'day') {
      return { key: formatLocalDateKey(ts), label: `${d.getMonth() + 1}/${d.getDate()}` };
    }
    if (granularity === 'week') {
      const day = d.getDay();
      const diffToMonday = day === 0 ? -6 : 1 - day;
      const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() + diffToMonday, 0, 0, 0, 0);
      return {
        key: formatLocalDateKey(monday.getTime()),
        label: `W ${monday.getMonth() + 1}/${monday.getDate()}`,
      };
    }
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    return { key: `${y}-${m}`, label: `${y}-${m}` };
  };

  // Pre-populate empty buckets across the full range
  if (granularity === 'day') {
    for (let i = 0; i < rawDays; i++) {
      const dayTs = startDay + i * 86400000;
      const { key, label } = getBucketKeyAndLabel(dayTs);
      trendMap.set(key, { key, label, completedCount: 0, createdCount: 0, taskIds: [] });
    }
  } else if (granularity === 'week') {
    for (let ts = startDay; ts <= endDay; ts += 7 * 86400000) {
      const { key, label } = getBucketKeyAndLabel(ts);
      if (!trendMap.has(key)) trendMap.set(key, { key, label, completedCount: 0, createdCount: 0, taskIds: [] });
    }
    const last = getBucketKeyAndLabel(endDay);
    if (!trendMap.has(last.key)) trendMap.set(last.key, { ...last, completedCount: 0, createdCount: 0, taskIds: [] });
  } else {
    const cur = new Date(startDay);
    cur.setDate(1);
    while (cur.getTime() <= endDay) {
      const { key, label } = getBucketKeyAndLabel(cur.getTime());
      if (!trendMap.has(key)) trendMap.set(key, { key, label, completedCount: 0, createdCount: 0, taskIds: [] });
      cur.setMonth(cur.getMonth() + 1);
    }
  }

  for (const t of completedInPeriodTasks) {
    const { key, label } = getBucketKeyAndLabel(t.completedAt!);
    let bucket = trendMap.get(key);
    if (!bucket) {
      bucket = { key, label, completedCount: 0, createdCount: 0, taskIds: [] };
      trendMap.set(key, bucket);
    }
    bucket.completedCount += 1;
    bucket.taskIds.push(t.id);
  }
  for (const t of createdInPeriodTasks) {
    const { key } = getBucketKeyAndLabel(t.createdAt);
    const bucket = trendMap.get(key);
    if (bucket) {
      bucket.createdCount += 1;
    }
  }

  const allStatuses: OrgTaskStatus[] = [
    'planned',
    'in_progress',
    'ready_for_review',
    'completed',
    'blocked',
    'cancelled',
  ];
  const statusDistribution: OrgReportStatusSlice[] = allStatuses.map((status) => {
    const matching = tasks.filter((t) => t.status === status);
    return { status, count: matching.length, taskIds: matching.map((t) => t.id) };
  });

  const buildBreakdown = (
    getKey: (t: OrgTask) => string | null | undefined,
    nameMap?: Record<string, string>
  ): OrgReportBreakdownRow[] => {
    const map = new Map<string, OrgReportBreakdownRow>();
    for (const t of tasks) {
      const k = getKey(t);
      if (!k) continue;
      let row = map.get(k);
      if (!row) {
        row = {
          id: k,
          name: nameMap?.[k] || k,
          completedCount: 0,
          inProgressCount: 0,
          blockedCount: 0,
          overdueCount: 0,
          taskIds: [],
        };
        map.set(k, row);
      }
      row.taskIds.push(t.id);
      if (
        t.status === 'completed' &&
        t.completionHistoryKnown &&
        t.completedAt != null &&
        t.completedAt >= rangeStart &&
        t.completedAt <= rangeEnd
      ) {
        row.completedCount += 1;
      }
      if (t.status === 'in_progress') row.inProgressCount += 1;
      if (t.status === 'blocked') row.blockedCount += 1;
      if (isTaskOverdue(t, now)) row.overdueCount += 1;
    }
    return Array.from(map.values()).toSorted((a, b) => b.taskIds.length - a.taskIds.length);
  };

  return {
    period: params.period,
    rangeStart,
    rangeEnd,
    completedInPeriod: completedInPeriodTasks.length,
    completedTaskIds: completedInPeriodTasks.map((t) => t.id),
    createdInPeriod: createdInPeriodTasks.length,
    createdTaskIds: createdInPeriodTasks.map((t) => t.id),
    currentlyInProgress,
    currentlyBlocked,
    currentlyOverdue,
    needsReviewCount,
    unknownCompletionHistoryCount,
    trend: Array.from(trendMap.values()),
    statusDistribution,
    byDepartment: buildBreakdown((t) => t.departmentId, params.departmentNames),
    byProject: buildBreakdown((t) => t.projectId, params.projectNames),
    byEmployee: buildBreakdown((t) => t.ownerMemberId, params.memberNames),
  };
}

/**
 * Returns `'planned'` tasks that depend on `completedTaskId` and now have all of
 * their prerequisites (`dependsOnTaskIds`) in `'completed'` status.
 */
export function findReadyDependentTasks(completedTaskId: string, allTasks: OrgTask[]): OrgTask[] {
  if (!completedTaskId) return [];
  const statusById = new Map<string, OrgTaskStatus>();
  for (const task of allTasks) {
    statusById.set(task.id, task.status);
  }
  if (statusById.get(completedTaskId) !== 'completed') return [];

  return allTasks.filter((task) => {
    if (task.status !== 'planned') return false;
    if (!task.dependsOnTaskIds || task.dependsOnTaskIds.length === 0) return false;
    if (!task.dependsOnTaskIds.includes(completedTaskId)) return false;
    return task.dependsOnTaskIds.every((depId) => statusById.get(depId) === 'completed');
  });
}

/**
 * Returns recurring `'planned'` tasks (`recurrenceParentId` set) whose scheduled
 * occurrence date (`dueDate` / `scheduledStartAt`) has arrived and whose
 * prerequisites are all `'completed'`.
 */
export function findDueRecurringTasks(allTasks: OrgTask[], now = Date.now()): OrgTask[] {
  const statusById = new Map<string, OrgTaskStatus>();
  for (const task of allTasks) {
    statusById.set(task.id, task.status);
  }
  const todayKey = formatLocalDateKey(now);

  return allTasks.filter((task) => {
    if (task.status !== 'planned') return false;
    if (!task.recurrenceParentId) return false;
    if (task.dependsOnTaskIds.some((depId) => statusById.get(depId) !== 'completed')) return false;

    if (task.scheduledStartAt != null) {
      return task.scheduledStartAt <= now;
    }
    if (task.dueDate) {
      const dateKey = task.dueDate.trim().slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
        return dateKey <= todayKey;
      }
      const parsed = Date.parse(task.dueDate);
      return !Number.isNaN(parsed) && parsed <= now;
    }
    return false;
  });
}
