/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { findDueRecurringTasks, findReadyDependentTasks } from '@/common/org/orgTaskRules';
import type { OrgTask } from '@/types/orgTasks';

function makeTask(overrides: Partial<OrgTask>): OrgTask {
  return {
    id: 'task-1',
    title: 'Sample Task',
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

describe('orgTaskAutoDispatchRules', () => {
  describe('findReadyDependentTasks', () => {
    it('returns planned Task 2 when Task 1 completes and all dependencies are satisfied', () => {
      const t1 = makeTask({ id: 't1', status: 'completed' });
      const t2 = makeTask({ id: 't2', status: 'planned', dependsOnTaskIds: ['t1'] });
      const t3 = makeTask({ id: 't3', status: 'planned', dependsOnTaskIds: ['t1', 't_pending'] });
      const tPending = makeTask({ id: 't_pending', status: 'in_progress' });

      const ready = findReadyDependentTasks('t1', [t1, t2, t3, tPending]);
      expect(ready.map((t) => t.id)).toEqual(['t2']);
    });

    it('returns empty array if completedTaskId is not completed or empty', () => {
      const t1 = makeTask({ id: 't1', status: 'in_progress' });
      const t2 = makeTask({ id: 't2', status: 'planned', dependsOnTaskIds: ['t1'] });

      expect(findReadyDependentTasks('t1', [t1, t2])).toEqual([]);
      expect(findReadyDependentTasks('', [t1, t2])).toEqual([]);
    });
  });

  describe('findDueRecurringTasks', () => {
    it('returns recurring planned occurrences whose dueDate has arrived and dependencies are done', () => {
      const now = new Date(2026, 11, 7, 10, 0, 0, 0).getTime(); // 2026-12-07
      const dueRecurring = makeTask({
        id: 'rec-due',
        status: 'planned',
        recurrenceParentId: 'parent-1',
        dueDate: '2026-12-07',
      });
      const futureRecurring = makeTask({
        id: 'rec-future',
        status: 'planned',
        recurrenceParentId: 'parent-1',
        dueDate: '2026-12-14',
      });
      const nonRecurring = makeTask({
        id: 'manual-1',
        status: 'planned',
        dueDate: '2026-12-07',
      });
      const blockedRecurring = makeTask({
        id: 'rec-blocked',
        status: 'planned',
        recurrenceParentId: 'parent-2',
        dueDate: '2026-12-07',
        dependsOnTaskIds: ['dep-incomplete'],
      });
      const depIncomplete = makeTask({ id: 'dep-incomplete', status: 'in_progress' });

      const due = findDueRecurringTasks(
        [dueRecurring, futureRecurring, nonRecurring, blockedRecurring, depIncomplete],
        now
      );
      expect(due.map((t) => t.id)).toEqual(['rec-due']);
    });
  });
});
