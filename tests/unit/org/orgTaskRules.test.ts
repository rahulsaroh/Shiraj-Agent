/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import {
  computeDashboardReport,
  computeGoalProgress,
  computeNextDueDate,
  isDueTodayLocal,
  isTaskOverdue,
  mapBackendStatusToOrgStatus,
  parseDueAtLocal,
  reconcileSyncedStatus,
  wouldCreateDependencyCycle,
} from '@/common/org/orgTaskRules';
import type { OrgGoal, OrgMilestone, OrgTask } from '@/types/orgTasks';

function makeTask(overrides: Partial<OrgTask> = {}): OrgTask {
  return {
    id: 'task-1',
    title: 'Sample task',
    priority: 'normal',
    status: 'planned',
    dependsOnTaskIds: [],
    deliverables: [],
    createdAt: 1000,
    updatedAt: 1000,
    completionHistoryKnown: true,
    ...overrides,
  };
}

describe('orgTaskRules', () => {
  it('treats date-only deadlines as due at the end of the local day', () => {
    const dueAt = parseDueAtLocal('2026-12-01');
    expect(dueAt).not.toBeNull();
    const d = new Date(dueAt!);
    expect(d.getFullYear()).toBe(2026);
    expect(d.getMonth()).toBe(11);
    expect(d.getDate()).toBe(1);
    expect(d.getHours()).toBe(23);
    expect(d.getMinutes()).toBe(59);
  });

  it('never marks completed or cancelled tasks as overdue', () => {
    const pastDue = parseDueAtLocal('2020-01-01')!;
    const now = new Date(2026, 11, 1, 12, 0, 0).getTime();
    expect(isTaskOverdue(makeTask({ status: 'in_progress', dueAt: pastDue }), now)).toBe(true);
    expect(isTaskOverdue(makeTask({ status: 'completed', dueAt: pastDue }), now)).toBe(false);
    expect(isTaskOverdue(makeTask({ status: 'cancelled', dueAt: pastDue }), now)).toBe(false);
  });

  it('identifies tasks due today or explicitly scheduled for today', () => {
    const now = new Date(2026, 11, 1, 14, 0, 0).getTime();
    const dueToday = parseDueAtLocal('2026-12-01')!;
    expect(isDueTodayLocal(makeTask({ dueAt: dueToday }), now)).toBe(true);
    expect(isDueTodayLocal(makeTask({ scheduledForToday: true }), now)).toBe(true);
    expect(isDueTodayLocal(makeTask({ status: 'completed', dueAt: dueToday }), now)).toBe(false);
  });

  it('maps backend team_tasks statuses explicitly', () => {
    expect(mapBackendStatusToOrgStatus('pending')).toBe('planned');
    expect(mapBackendStatusToOrgStatus('working')).toBe('in_progress');
    expect(mapBackendStatusToOrgStatus('ready_for_review')).toBe('ready_for_review');
    expect(mapBackendStatusToOrgStatus('done')).toBe('completed');
    expect(mapBackendStatusToOrgStatus('failed')).toBe('blocked');
  });

  it('detects direct and transitive circular dependencies', () => {
    const tasks = [
      makeTask({ id: 'a', dependsOnTaskIds: ['b'] }),
      makeTask({ id: 'b', dependsOnTaskIds: ['c'] }),
      makeTask({ id: 'c', dependsOnTaskIds: [] }),
    ];
    expect(wouldCreateDependencyCycle('a', ['a'], tasks)).toBe(true);
    expect(wouldCreateDependencyCycle('c', ['a'], tasks)).toBe(true);
    expect(wouldCreateDependencyCycle('d', ['a'], tasks)).toBe(false);
  });

  it('computes goal progress from milestones when present and separates task counts when absent', () => {
    const goal: OrgGoal = {
      id: 'g1',
      name: 'Launch',
      status: 'active',
      linkedProjectIds: [],
      linkedTaskIds: ['t1', 't2'],
      createdAt: 1,
      updatedAt: 1,
    };
    const tasks = [
      makeTask({ id: 't1', goalId: 'g1', status: 'completed' }),
      makeTask({ id: 't2', goalId: 'g1', status: 'in_progress' }),
    ];
    const withoutMs = computeGoalProgress(goal, [], tasks);
    expect(withoutMs.hasMilestones).toBe(false);
    expect(withoutMs.milestonePercent).toBeNull();
    expect(withoutMs.completedTasks).toBe(1);

    const milestones: OrgMilestone[] = [
      {
        id: 'm1',
        goalId: 'g1',
        title: 'M1',
        completed: true,
        orderIndex: 0,
        linkedProjectIds: [],
        linkedTaskIds: [],
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'm2',
        goalId: 'g1',
        title: 'M2',
        completed: false,
        orderIndex: 1,
        linkedProjectIds: [],
        linkedTaskIds: [],
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    const withMs = computeGoalProgress(goal, milestones, tasks);
    expect(withMs.hasMilestones).toBe(true);
    expect(withMs.milestonePercent).toBe(50);
  });

  it('excludes tasks with unknown completion history from period completion counts', () => {
    const now = new Date(2026, 11, 1, 15, 0, 0).getTime();
    const todayCompleted = makeTask({
      id: 't-known',
      status: 'completed',
      completedAt: now - 1000,
      completionHistoryKnown: true,
      createdAt: now - 5000,
    });
    const legacyCompleted = makeTask({
      id: 't-unknown',
      status: 'completed',
      completedAt: null,
      completionHistoryKnown: false,
      createdAt: now - 100000,
    });
    const report = computeDashboardReport([todayCompleted, legacyCompleted], {
      period: 'today',
      now,
    });
    expect(report.completedInPeriod).toBe(1);
    expect(report.unknownCompletionHistoryCount).toBe(1);
  });

  it('computes next due dates for daily, weekly, monthly, and fixed_days recurrences', () => {
    expect(computeNextDueDate('2026-12-01', { type: 'daily', interval: 1 })).toBe('2026-12-02');
    expect(computeNextDueDate('2026-12-01', { type: 'fixed_days', interval: 3 })).toBe('2026-12-04');
    // 2026-12-01 is Tuesday (2); next matching weekday in [Thu=4, Sat=6] is 2026-12-03
    expect(computeNextDueDate('2026-12-01', { type: 'weekly', daysOfWeek: [4, 6] })).toBe('2026-12-03');
    // Month-end clamping: Jan 31 -> Feb 28
    expect(computeNextDueDate('2026-01-31', { type: 'monthly', interval: 1 })).toBe('2026-02-28');
    // Respects endDate cutoff
    expect(computeNextDueDate('2026-12-01', { type: 'daily', interval: 2, endDate: '2026-12-02' })).toBeNull();
  });

  it('includes all completions in trend buckets for custom ranges longer than 90 days', () => {
    const start = new Date(2026, 0, 1, 10, 0, 0).getTime();
    const day170 = new Date(2026, 5, 20, 10, 0, 0).getTime();
    const end = new Date(2026, 6, 1, 20, 0, 0).getTime();

    const t1 = makeTask({ id: 't1', status: 'completed', completedAt: start + 1000, createdAt: start });
    const t2 = makeTask({ id: 't2', status: 'completed', completedAt: day170, createdAt: start });

    const report = computeDashboardReport([t1, t2], {
      period: 'custom',
      customStart: start,
      customEnd: end,
    });
    const trendSum = report.trend.reduce((sum, pt) => sum + pt.completedCount, 0);
    expect(report.completedInPeriod).toBe(2);
    expect(trendSum).toBe(2);
  });

  it('enforces authoritative status reconciliation rules on sync', () => {
    // User-gated states are never overwritten by backend changes
    expect(
      reconcileSyncedStatus({
        orgStatus: 'ready_for_review',
        lastBackendStatus: 'in_progress',
        nextBackendStatus: 'completed',
      })
    ).toBe('ready_for_review');
    expect(
      reconcileSyncedStatus({
        orgStatus: 'completed',
        lastBackendStatus: 'in_progress',
        nextBackendStatus: 'in_progress',
      })
    ).toBe('completed');
    // Backend completion with acceptanceCriteria moves to ready_for_review
    expect(
      reconcileSyncedStatus({
        orgStatus: 'in_progress',
        lastBackendStatus: 'in_progress',
        nextBackendStatus: 'completed',
        hasAcceptanceCriteria: true,
      })
    ).toBe('ready_for_review');
  });
});
