/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { OrgTaskService } from '@process/services/org/orgTaskService';
import { createInMemoryTestDb } from '../pipeline/testDbHelper';

describe('OrgTaskService', () => {
  let service: OrgTaskService;

  beforeEach(() => {
    const driver = createInMemoryTestDb();
    service = new OrgTaskService(driver);
  });

  it('rejects creating a task without a title', async () => {
    await expect(service.createTask({ title: '   ' })).rejects.toThrow('Task title is required.');
  });

  it('creates, completes, reopens, and records append-only events', async () => {
    const created = await service.createTask({
      title: 'Prepare weekly video',
      priority: 'high',
      dueDate: '2026-12-05',
      ownerMemberId: 'emp-1',
      ownerName: 'Alex',
    });
    expect(created.status).toBe('planned');

    const completed = await service.updateTask({ id: created.id, status: 'completed' });
    expect(completed.status).toBe('completed');
    expect(completed.completedAt).not.toBeNull();

    const reopened = await service.updateTask({ id: created.id, status: 'in_progress' });
    expect(reopened.status).toBe('in_progress');
    expect(reopened.completedAt).toBeNull();

    const events = await service.getTaskEvents(created.id);
    expect(events.map((e) => e.type)).toContain('reopened');
    expect(events.map((e) => e.type)).toContain('completed');
  });

  it('rejects circular dependencies', async () => {
    const a = await service.createTask({ title: 'Task A' });
    const b = await service.createTask({ title: 'Task B', dependsOnTaskIds: [a.id] });
    await expect(service.updateTask({ id: a.id, dependsOnTaskIds: [b.id] })).rejects.toThrow(
      'Circular task dependency detected.'
    );
  });

  it('paginates more than 50 tasks accurately', async () => {
    for (let i = 0; i < 65; i++) {
      await service.createTask({ title: `Task ${i}` });
    }
    const page1 = await service.listTasks({ limit: 50, offset: 0 });
    expect(page1.total).toBe(65);
    expect(page1.tasks.length).toBe(50);
    expect(page1.hasMore).toBe(true);

    const page2 = await service.listTasks({ limit: 50, offset: 50 });
    expect(page2.tasks.length).toBe(15);
    expect(page2.hasMore).toBe(false);
  });

  it('reconciles backend team_tasks and resolves slot IDs to permanent employee IDs', async () => {
    const synced = await service.syncBackendTasks({
      backendTeamId: 'team-1',
      projectId: 'proj-1',
      assignmentSlots: {
        'emp-alice': 'slot-1',
        'emp-bob': 'slot-2',
      },
      memberNamesById: {
        'emp-alice': 'Alice',
        'emp-bob': 'Bob',
      },
      tasks: [
        {
          id: 'bt-1',
          team_id: 'team-1',
          subject: 'Draft script',
          status: 'in_progress',
          owner: 'slot-1',
          blocked_by: [],
          blocks: [],
          created_at: 1000,
          updated_at: 2000,
        },
        {
          id: 'bt-2',
          team_id: 'team-1',
          subject: 'Legacy completed task',
          status: 'completed',
          owner: 'slot-2',
          blocked_by: [],
          blocks: [],
          created_at: 1000,
          updated_at: 2000,
        },
      ],
    });

    expect(synced.length).toBe(2);
    expect(synced[0].ownerMemberId).toBe('emp-alice');
    expect(synced[0].ownerName).toBe('Alice');
    expect(synced[1].ownerMemberId).toBe('emp-bob');
    expect(synced[1].completionHistoryKnown).toBe(false);
    expect(synced[1].completedAt).toBeNull();
  });

  it('creates goals and milestones', async () => {
    const goal = await service.createGoal({ name: 'Ship Command Center', outcome: 'Full visibility' });
    const ms = await service.createMilestone({ goalId: goal.id, title: 'Phase 1 complete' });
    await service.updateMilestone({ id: ms.id, completed: true });

    const goals = await service.listGoals();
    expect(goals.length).toBe(1);
    expect(goals[0].milestones?.[0].completed).toBe(true);
  });

  it('spawns the next occurrence when a recurring task is completed', async () => {
    const task = await service.createTask({
      title: 'Weekly standup prep',
      dueDate: '2026-12-01',
      recurrence: { type: 'weekly', interval: 1 },
    });
    await service.updateTask({ id: task.id, status: 'completed' });

    const all = await service.listTasks({ limit: 20 });
    expect(all.total).toBe(2);
    const next = all.tasks.find((t) => t.id !== task.id);
    expect(next?.status).toBe('planned');
    expect(next?.dueDate).toBe('2026-12-08');
    expect(next?.recurrenceParentId).toBe(task.id);
  });

  it('does not overwrite user-completed Organization status when backend still reports in_progress', async () => {
    const [synced] = await service.syncBackendTasks({
      backendTeamId: 'team-sync',
      tasks: [
        {
          id: 'bt-keep',
          team_id: 'team-sync',
          subject: 'Build feature',
          status: 'in_progress',
          blocked_by: [],
          blocks: [],
          created_at: 1000,
          updated_at: 2000,
        },
      ],
    });

    await service.updateTask({ id: synced.id, status: 'completed' });

    const [resynced] = await service.syncBackendTasks({
      backendTeamId: 'team-sync',
      tasks: [
        {
          id: 'bt-keep',
          team_id: 'team-sync',
          subject: 'Build feature',
          status: 'in_progress',
          blocked_by: [],
          blocks: [],
          created_at: 1000,
          updated_at: 2500,
        },
      ],
    });

    expect(resynced.status).toBe('completed');
  });

  it('returns all tasks when limit is -1', async () => {
    for (let i = 0; i < 65; i++) {
      await service.createTask({ title: `Unbounded ${i}` });
    }
    const all = await service.listTasks({ limit: -1 });
    expect(all.tasks.length).toBe(65);
    expect(all.hasMore).toBe(false);
  });

  it('adopts an unlinked dispatched OrgTask by correlation marker without prefix collisions', async () => {
    const t1 = await service.createTask({
      title: 'Prepare report',
      projectId: 'proj-1',
      backendTeamId: 'team-1',
      status: 'in_progress',
    });
    const t2 = await service.createTask({
      title: 'Prepare report for client',
      projectId: 'proj-1',
      backendTeamId: 'team-1',
      status: 'in_progress',
    });

    const synced = await service.syncBackendTasks({
      backendTeamId: 'team-1',
      projectId: 'proj-1',
      tasks: [
        {
          id: 'bt-new-2',
          team_id: 'team-1',
          subject: 'Prepare report for client',
          description: `Details\n\n[org-task:${t2.id}]`,
          status: 'completed',
          blocked_by: [],
          blocks: [],
          created_at: 1000,
          updated_at: 2000,
        },
      ],
    });

    expect(synced.length).toBe(1);
    expect(synced[0].id).toBe(t2.id);
    expect(synced[0].backendTaskId).toBe('bt-new-2');
    expect((await service.getTask(t1.id))?.backendTaskId).toBeNull();
  });

  it('leaves ambiguous unlinked tasks unlinked when no correlation marker exists', async () => {
    const a = await service.createTask({ title: 'Duplicate title', projectId: 'proj-2', backendTeamId: 'team-2' });
    const b = await service.createTask({ title: 'Duplicate title', projectId: 'proj-2', backendTeamId: 'team-2' });

    const [created] = await service.syncBackendTasks({
      backendTeamId: 'team-2',
      projectId: 'proj-2',
      tasks: [
        {
          id: 'bt-ambig',
          team_id: 'team-2',
          subject: 'Duplicate title',
          status: 'in_progress',
          blocked_by: [],
          blocks: [],
          created_at: 1000,
          updated_at: 2000,
        },
      ],
    });

    expect(created.id).not.toBe(a.id);
    expect(created.id).not.toBe(b.id);
  });

  it('does not link a single same-title task without a correlation marker', async () => {
    const original = await service.createTask({ title: 'Report', projectId: 'proj-3', backendTeamId: 'team-3' });
    const [imported] = await service.syncBackendTasks({
      backendTeamId: 'team-3',
      projectId: 'proj-3',
      tasks: [
        {
          id: 'native-3',
          team_id: 'team-3',
          subject: 'Report',
          status: 'pending',
          blocked_by: [],
          blocks: [],
          created_at: 1000,
          updated_at: 2000,
        },
      ],
    });
    expect(imported.id).not.toBe(original.id);
    expect((await service.getTask(original.id))?.backendTaskId).toBeNull();
  });

  it('does not adopt a marker belonging to a different backend team', async () => {
    const original = await service.createTask({ title: 'Report', projectId: 'proj-4', backendTeamId: 'team-4' });
    const [imported] = await service.syncBackendTasks({
      backendTeamId: 'team-other',
      projectId: 'proj-4',
      tasks: [
        {
          id: 'native-other',
          team_id: 'team-other',
          subject: 'Report',
          description: `[org-task:${original.id}]`,
          status: 'pending',
          blocked_by: [],
          blocks: [],
          created_at: 1000,
          updated_at: 2000,
        },
      ],
    });
    expect(imported.id).not.toBe(original.id);
    expect((await service.getTask(original.id))?.backendTaskId).toBeNull();
  });

  it('spawns next weekly occurrence without carrying over old conversationId or backendTeamId', async () => {
    const first = await service.createTask({
      title: 'Weekly YouTube Video',
      projectId: 'proj-yt',
      departmentId: 'dept-media',
      conversationId: 'conv-old-1',
      backendTeamId: 'team-old-1',
      dueDate: '2026-12-07',
      recurrence: { type: 'weekly', interval: 1, daysOfWeek: [1] },
    });

    await service.updateTask({ id: first.id, status: 'completed' });
    const all = await service.listTasks({ limit: -1 });
    const nextOccurrence = all.tasks.find((t) => t.recurrenceParentId === first.id);

    expect(nextOccurrence).toBeDefined();
    expect(nextOccurrence?.status).toBe('planned');
    expect(nextOccurrence?.dueDate).toBe('2026-12-14');
    expect(nextOccurrence?.conversationId).toBeNull();
    expect(nextOccurrence?.backendTeamId).toBeNull();
  });
});
