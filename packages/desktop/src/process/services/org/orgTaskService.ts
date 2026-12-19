/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import { getDataPath } from '@process/utils';
import type {
  OrgDashboardReport,
  OrgGoal,
  OrgGoalStatus,
  OrgMilestone,
  OrgReportPeriod,
  OrgTask,
  OrgTaskActorKind,
  OrgTaskDeliverable,
  OrgTaskEvent,
  OrgTaskEventType,
  OrgTaskFilter,
  OrgTaskListResult,
  OrgTaskPriority,
  OrgTaskRecurrence,
  OrgTaskStatus,
} from '@/types/orgTasks';
import type { OrgRoutingContract } from '@/common/types/routing/routingContract';
import type { ITeamTaskItem } from '@/common/types/team/teamTypes';
import {
  PRIORITY_WEIGHT,
  computeDashboardReport,
  computeNextDueDate,
  isDueTodayLocal,
  isDueUpcomingLocal,
  isTaskOverdue,
  mapBackendStatusToOrgStatus,
  parseDueAtLocal,
  reconcileSyncedStatus,
  wouldCreateDependencyCycle,
} from '@/common/org/orgTaskRules';

export type CreateOrgTaskInput = {
  id?: string;
  title: string;
  description?: string;
  departmentId?: string | null;
  projectId?: string | null;
  goalId?: string | null;
  milestoneId?: string | null;
  teamId?: string | null;
  ownerMemberId?: string | null;
  ownerName?: string | null;
  conversationId?: string | null;
  backendTeamId?: string | null;
  backendTaskId?: string | null;
  backendSlotId?: string | null;
  backendStatus?: string | null;
  priority?: OrgTaskPriority;
  status?: OrgTaskStatus;
  blockerReason?: string | null;
  dueDate?: string | null;
  recurrence?: OrgTaskRecurrence | null;
  recurrenceParentId?: string | null;
  scheduledStartAt?: number | null;
  scheduledForToday?: boolean;
  dependsOnTaskIds?: string[];
  deliverables?: OrgTaskDeliverable[];
  acceptanceCriteria?: string | null;
  actorId?: string | null;
  actorName?: string | null;
  actorKind?: OrgTaskActorKind;
  routingContract?: OrgRoutingContract;
};

export type UpdateOrgTaskInput = {
  id: string;
  title?: string;
  description?: string;
  departmentId?: string | null;
  projectId?: string | null;
  goalId?: string | null;
  milestoneId?: string | null;
  teamId?: string | null;
  ownerMemberId?: string | null;
  ownerName?: string | null;
  conversationId?: string | null;
  backendTeamId?: string | null;
  backendTaskId?: string | null;
  backendSlotId?: string | null;
  backendStatus?: string | null;
  priority?: OrgTaskPriority;
  status?: OrgTaskStatus;
  blockerReason?: string | null;
  cancelReason?: string | null;
  dueDate?: string | null;
  recurrence?: OrgTaskRecurrence | null;
  scheduledStartAt?: number | null;
  scheduledForToday?: boolean;
  dependsOnTaskIds?: string[];
  deliverables?: OrgTaskDeliverable[];
  acceptanceCriteria?: string | null;
  actorId?: string | null;
  actorName?: string | null;
  actorKind?: OrgTaskActorKind;
  routingContract?: OrgRoutingContract | null;
};

export type SyncBackendTasksInput = {
  backendTeamId: string;
  tasks: ITeamTaskItem[];
  departmentId?: string | null;
  projectId?: string | null;
  teamId?: string | null;
  conversationId?: string | null;
  /** Mapping from permanent OrgAgentMember.id -> backend runtime slot_id */
  assignmentSlots?: Record<string, string>;
  memberNamesById?: Record<string, string>;
};

export type CreateOrgGoalInput = {
  id?: string;
  name: string;
  description?: string;
  outcome?: string;
  targetDate?: string | null;
  departmentId?: string | null;
  ownerMemberId?: string | null;
  status?: OrgGoalStatus;
  linkedProjectIds?: string[];
  linkedTaskIds?: string[];
};

export type UpdateOrgGoalInput = {
  id: string;
  name?: string;
  description?: string;
  outcome?: string;
  targetDate?: string | null;
  departmentId?: string | null;
  ownerMemberId?: string | null;
  status?: OrgGoalStatus;
  linkedProjectIds?: string[];
  linkedTaskIds?: string[];
};

export type CreateOrgMilestoneInput = {
  id?: string;
  goalId: string;
  title: string;
  description?: string;
  targetDate?: string | null;
  orderIndex?: number;
  linkedProjectIds?: string[];
  linkedTaskIds?: string[];
};

export type UpdateOrgMilestoneInput = {
  id: string;
  title?: string;
  description?: string;
  targetDate?: string | null;
  completed?: boolean;
  orderIndex?: number;
  linkedProjectIds?: string[];
  linkedTaskIds?: string[];
};

type TaskRow = {
  id: string;
  title: string;
  description: string | null;
  department_id: string | null;
  project_id: string | null;
  goal_id: string | null;
  milestone_id: string | null;
  team_id: string | null;
  owner_member_id: string | null;
  owner_name: string | null;
  conversation_id: string | null;
  backend_team_id: string | null;
  backend_task_id: string | null;
  backend_slot_id: string | null;
  backend_status: string | null;
  priority: string;
  status: string;
  blocker_reason: string | null;
  cancel_reason: string | null;
  due_date: string | null;
  due_at: number | null;
  recurrence: string | null;
  recurrence_parent_id: string | null;
  scheduled_start_at: number | null;
  scheduled_for_today: number;
  depends_on_task_ids: string;
  deliverables: string;
  acceptance_criteria: string | null;
  created_at: number;
  updated_at: number;
  started_at: number | null;
  review_requested_at: number | null;
  completed_at: number | null;
  completion_history_known: number;
  created_by: string | null;
  updated_by: string | null;
  routing_contract: string | null;
};

type EventRow = {
  id: string;
  task_id: string;
  type: string;
  actor_id: string | null;
  actor_name: string | null;
  actor_kind: string;
  from_status: string | null;
  to_status: string | null;
  payload: string | null;
  timestamp: number;
};

type GoalRow = {
  id: string;
  name: string;
  description: string | null;
  outcome: string | null;
  target_date: string | null;
  department_id: string | null;
  owner_member_id: string | null;
  status: string;
  linked_project_ids: string;
  linked_task_ids: string;
  created_at: number;
  updated_at: number;
};

type MilestoneRow = {
  id: string;
  goal_id: string;
  title: string;
  description: string | null;
  target_date: string | null;
  completed: number;
  completed_at: number | null;
  order_index: number;
  linked_project_ids: string;
  linked_task_ids: string;
  created_at: number;
  updated_at: number;
};

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function genId(prefix: string): string {
  return `${prefix}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
}

function rowToTask(r: TaskRow): OrgTask {
  return {
    id: r.id,
    title: r.title,
    description: r.description ?? undefined,
    departmentId: r.department_id,
    projectId: r.project_id,
    goalId: r.goal_id,
    milestoneId: r.milestone_id,
    teamId: r.team_id,
    ownerMemberId: r.owner_member_id,
    ownerName: r.owner_name,
    conversationId: r.conversation_id,
    backendTeamId: r.backend_team_id,
    backendTaskId: r.backend_task_id,
    backendSlotId: r.backend_slot_id,
    backendStatus: r.backend_status,
    priority: (r.priority as OrgTaskPriority) || 'normal',
    status: (r.status as OrgTaskStatus) || 'planned',
    blockerReason: r.blocker_reason,
    cancelReason: r.cancel_reason,
    dueDate: r.due_date,
    dueAt: r.due_at,
    recurrence: safeJsonParse<OrgTaskRecurrence | null>(r.recurrence, null),
    recurrenceParentId: r.recurrence_parent_id,
    scheduledStartAt: r.scheduled_start_at,
    scheduledForToday: Boolean(r.scheduled_for_today),
    dependsOnTaskIds: safeJsonParse<string[]>(r.depends_on_task_ids, []),
    deliverables: safeJsonParse<OrgTaskDeliverable[]>(r.deliverables, []),
    acceptanceCriteria: r.acceptance_criteria,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    startedAt: r.started_at,
    reviewRequestedAt: r.review_requested_at,
    completedAt: r.completed_at,
    completionHistoryKnown: Boolean(r.completion_history_known),
    createdBy: r.created_by,
    updatedBy: r.updated_by,
    routingContract: safeJsonParse<OrgRoutingContract | undefined>(r.routing_contract, undefined),
  };
}

function rowToEvent(r: EventRow): OrgTaskEvent {
  return {
    id: r.id,
    taskId: r.task_id,
    type: r.type as OrgTaskEventType,
    actorId: r.actor_id,
    actorName: r.actor_name,
    actorKind: (r.actor_kind as OrgTaskActorKind) || 'user',
    fromStatus: (r.from_status as OrgTaskStatus) ?? null,
    toStatus: (r.to_status as OrgTaskStatus) ?? null,
    payload: safeJsonParse<Record<string, unknown> | undefined>(r.payload, undefined),
    timestamp: r.timestamp,
  };
}

function rowToGoal(r: GoalRow): OrgGoal {
  return {
    id: r.id,
    name: r.name,
    description: r.description ?? undefined,
    outcome: r.outcome ?? undefined,
    targetDate: r.target_date,
    departmentId: r.department_id,
    ownerMemberId: r.owner_member_id,
    status: (r.status as OrgGoalStatus) || 'active',
    linkedProjectIds: safeJsonParse<string[]>(r.linked_project_ids, []),
    linkedTaskIds: safeJsonParse<string[]>(r.linked_task_ids, []),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function rowToMilestone(r: MilestoneRow): OrgMilestone {
  return {
    id: r.id,
    goalId: r.goal_id,
    title: r.title,
    description: r.description ?? undefined,
    targetDate: r.target_date,
    completed: Boolean(r.completed),
    completedAt: r.completed_at,
    orderIndex: r.order_index,
    linkedProjectIds: safeJsonParse<string[]>(r.linked_project_ids, []),
    linkedTaskIds: safeJsonParse<string[]>(r.linked_task_ids, []),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export class OrgTaskService {
  private static instance: OrgTaskService | null = null;
  private driver: ISqliteDriver | null = null;

  public constructor(driver?: ISqliteDriver) {
    if (driver) {
      this.driver = driver;
    }
  }

  public static getInstance(): OrgTaskService {
    if (!OrgTaskService.instance) {
      OrgTaskService.instance = new OrgTaskService();
    }
    return OrgTaskService.instance;
  }

  public static setInstance(instance: OrgTaskService | null): void {
    OrgTaskService.instance = instance;
  }

  private async getDriver(): Promise<ISqliteDriver> {
    if (this.driver) return this.driver;
    const { BetterSqlite3Driver } = await import('@process/services/database/drivers/BetterSqlite3Driver');
    const dbPath = path.join(getDataPath(), 'aionui.db');
    this.driver = new BetterSqlite3Driver(dbPath);
    const { initSchema } = await import('@process/services/database/schema');
    initSchema(this.driver);
    return this.driver;
  }

  private insertEvent(
    db: ISqliteDriver,
    params: {
      taskId: string;
      type: OrgTaskEventType;
      actorId?: string | null;
      actorName?: string | null;
      actorKind?: OrgTaskActorKind;
      fromStatus?: OrgTaskStatus | null;
      toStatus?: OrgTaskStatus | null;
      payload?: Record<string, unknown>;
      timestamp?: number;
    }
  ): OrgTaskEvent {
    const evt: OrgTaskEvent = {
      id: genId('evt'),
      taskId: params.taskId,
      type: params.type,
      actorId: params.actorId ?? null,
      actorName: params.actorName ?? null,
      actorKind: params.actorKind ?? 'user',
      fromStatus: params.fromStatus ?? null,
      toStatus: params.toStatus ?? null,
      payload: params.payload,
      timestamp: params.timestamp ?? Date.now(),
    };
    db.prepare(
      `INSERT INTO org_task_events (id, task_id, type, actor_id, actor_name, actor_kind, from_status, to_status, payload, timestamp)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      evt.id,
      evt.taskId,
      evt.type,
      evt.actorId,
      evt.actorName,
      evt.actorKind,
      evt.fromStatus,
      evt.toStatus,
      evt.payload ? JSON.stringify(evt.payload) : null,
      evt.timestamp
    );
    return evt;
  }

  public async getTask(id: string): Promise<OrgTask | null> {
    const db = await this.getDriver();
    const row = db.prepare('SELECT * FROM org_tasks WHERE id = ?').get(id) as TaskRow | undefined;
    return row ? rowToTask(row) : null;
  }

  public async getTaskEvents(taskId: string): Promise<OrgTaskEvent[]> {
    const db = await this.getDriver();
    const rows = db
      .prepare('SELECT * FROM org_task_events WHERE task_id = ? ORDER BY timestamp DESC')
      .all(taskId) as EventRow[];
    return rows.map(rowToEvent);
  }

  public async listTasks(filter: OrgTaskFilter = {}): Promise<OrgTaskListResult> {
    const db = await this.getDriver();
    const allRows = db.prepare('SELECT * FROM org_tasks').all() as TaskRow[];
    const now = Date.now();
    let tasks = allRows.map(rowToTask);

    if (filter.search?.trim()) {
      const q = filter.search.trim().toLowerCase();
      tasks = tasks.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          (t.description && t.description.toLowerCase().includes(q)) ||
          (t.ownerName && t.ownerName.toLowerCase().includes(q))
      );
    }

    if (filter.departmentId) tasks = tasks.filter((t) => t.departmentId === filter.departmentId);
    if (filter.projectId) tasks = tasks.filter((t) => t.projectId === filter.projectId);
    if (filter.goalId) tasks = tasks.filter((t) => t.goalId === filter.goalId);
    if (filter.teamId) tasks = tasks.filter((t) => t.teamId === filter.teamId);
    if (filter.ownerMemberId) tasks = tasks.filter((t) => t.ownerMemberId === filter.ownerMemberId);
    if (filter.statuses && filter.statuses.length > 0) {
      const set = new Set(filter.statuses);
      tasks = tasks.filter((t) => set.has(t.status));
    }
    if (filter.priorities && filter.priorities.length > 0) {
      const set = new Set(filter.priorities);
      tasks = tasks.filter((t) => set.has(t.priority));
    }
    if (filter.dueBefore != null) {
      tasks = tasks.filter((t) => t.dueAt != null && t.dueAt <= filter.dueBefore!);
    }
    if (filter.dueAfter != null) {
      tasks = tasks.filter((t) => t.dueAt != null && t.dueAt >= filter.dueAfter!);
    }

    if (filter.preset && filter.preset !== 'all') {
      switch (filter.preset) {
        case 'today':
          tasks = tasks.filter((t) => isDueTodayLocal(t, now) || isTaskOverdue(t, now));
          break;
        case 'upcoming':
          tasks = tasks.filter((t) => isDueUpcomingLocal(t, now));
          break;
        case 'overdue':
          tasks = tasks.filter((t) => isTaskOverdue(t, now));
          break;
        case 'blocked':
          tasks = tasks.filter((t) => t.status === 'blocked');
          break;
        case 'needs_review':
          tasks = tasks.filter((t) => t.status === 'ready_for_review');
          break;
      }
    }

    const sortBy = filter.sortBy ?? 'recent_activity';
    const sortDir = filter.sortDir ?? 'desc';
    const dir = sortDir === 'asc' ? 1 : -1;

    tasks.sort((a, b) => {
      if (sortBy === 'priority') {
        const diff = PRIORITY_WEIGHT[a.priority] - PRIORITY_WEIGHT[b.priority];
        if (diff !== 0) return diff * dir;
        return b.updatedAt - a.updatedAt;
      }
      if (sortBy === 'due_date') {
        if (a.dueAt == null && b.dueAt == null) return b.updatedAt - a.updatedAt;
        if (a.dueAt == null) return 1;
        if (b.dueAt == null) return -1;
        return (a.dueAt - b.dueAt) * dir;
      }
      return (a.updatedAt - b.updatedAt) * dir;
    });

    const total = tasks.length;
    const offset = Math.max(0, filter.offset ?? 0);
    const unbounded = filter.limit === -1;
    const limit = unbounded ? total : filter.limit != null && filter.limit > 0 ? filter.limit : 100;
    const sliced = unbounded ? tasks.slice(offset) : tasks.slice(offset, offset + limit);

    return {
      tasks: sliced,
      total,
      hasMore: offset + sliced.length < total,
    };
  }

  public async createTask(input: CreateOrgTaskInput): Promise<OrgTask> {
    const title = input.title?.trim();
    if (!title) {
      throw new Error('Task title is required.');
    }

    const db = await this.getDriver();
    const now = Date.now();
    const id = input.id?.trim() || genId('task');
    const status: OrgTaskStatus = input.status ?? 'planned';
    const priority: OrgTaskPriority = input.priority ?? 'normal';
    const dueAt = parseDueAtLocal(input.dueDate);
    const dependsOn = Array.isArray(input.dependsOnTaskIds) ? input.dependsOnTaskIds : [];

    if (dependsOn.length > 0) {
      const existing = (
        db.prepare('SELECT id, depends_on_task_ids FROM org_tasks').all() as Array<{
          id: string;
          depends_on_task_ids: string;
        }>
      ).map((r) => ({ id: r.id, dependsOnTaskIds: safeJsonParse<string[]>(r.depends_on_task_ids, []) }));
      if (wouldCreateDependencyCycle(id, dependsOn, existing)) {
        throw new Error('Circular task dependency detected.');
      }
    }

    const startedAt = status === 'in_progress' ? now : null;
    const reviewRequestedAt = status === 'ready_for_review' ? now : null;
    const completedAt = status === 'completed' ? now : null;

    db.prepare(
      `INSERT INTO org_tasks (
        id, title, description, department_id, project_id, goal_id, milestone_id, team_id,
        owner_member_id, owner_name, conversation_id, backend_team_id, backend_task_id, backend_slot_id,
        priority, status, blocker_reason, cancel_reason, due_date, due_at, recurrence, recurrence_parent_id,
        scheduled_start_at, scheduled_for_today, depends_on_task_ids, deliverables, acceptance_criteria,
        created_at, updated_at, started_at, review_requested_at, completed_at, completion_history_known,
        created_by, updated_by, routing_contract
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      title,
      input.description ?? null,
      input.departmentId ?? null,
      input.projectId ?? null,
      input.goalId ?? null,
      input.milestoneId ?? null,
      input.teamId ?? null,
      input.ownerMemberId ?? null,
      input.ownerName ?? null,
      input.conversationId ?? null,
      input.backendTeamId ?? null,
      input.backendTaskId ?? null,
      input.backendSlotId ?? null,
      priority,
      status,
      input.blockerReason ?? null,
      null,
      input.dueDate ?? null,
      dueAt,
      input.recurrence && input.recurrence.type !== 'none' ? JSON.stringify(input.recurrence) : null,
      input.recurrenceParentId ?? null,
      input.scheduledStartAt ?? null,
      input.scheduledForToday ? 1 : 0,
      JSON.stringify(dependsOn),
      JSON.stringify(input.deliverables ?? []),
      input.acceptanceCriteria ?? null,
      now,
      now,
      startedAt,
      reviewRequestedAt,
      completedAt,
      1,
      input.actorId ?? null,
      input.actorId ?? null,
      input.routingContract ? JSON.stringify(input.routingContract) : null
    );

    this.insertEvent(db, {
      taskId: id,
      type: 'created',
      actorId: input.actorId,
      actorName: input.actorName,
      actorKind: input.actorKind ?? 'user',
      toStatus: status,
      timestamp: now,
    });

    if (input.ownerMemberId) {
      this.insertEvent(db, {
        taskId: id,
        type: 'assigned',
        actorId: input.actorId,
        actorName: input.actorName,
        actorKind: input.actorKind ?? 'user',
        payload: { ownerMemberId: input.ownerMemberId, ownerName: input.ownerName },
        timestamp: now,
      });
    }

    return (await this.getTask(id))!;
  }

  public async updateTask(input: UpdateOrgTaskInput): Promise<OrgTask> {
    const db = await this.getDriver();
    const existing = await this.getTask(input.id);
    if (!existing) {
      throw new Error(`Task "${input.id}" not found.`);
    }

    const now = Date.now();
    const nextDependsOn = input.dependsOnTaskIds ?? existing.dependsOnTaskIds;
    if (input.dependsOnTaskIds) {
      const allTasks = (
        db.prepare('SELECT id, depends_on_task_ids FROM org_tasks').all() as Array<{
          id: string;
          depends_on_task_ids: string;
        }>
      ).map((r) => ({ id: r.id, dependsOnTaskIds: safeJsonParse<string[]>(r.depends_on_task_ids, []) }));
      if (wouldCreateDependencyCycle(existing.id, nextDependsOn, allTasks)) {
        throw new Error('Circular task dependency detected.');
      }
    }

    const nextRoutingContract = input.routingContract === undefined ? existing.routingContract : input.routingContract;
    const nextStatus = input.status ?? existing.status;
    const statusChanged = nextStatus !== existing.status;
    const nextDueDate = input.dueDate !== undefined ? input.dueDate : existing.dueDate;
    const nextDueAt = input.dueDate !== undefined ? parseDueAtLocal(input.dueDate) : existing.dueAt;
    const nextRecurrence = input.recurrence !== undefined ? input.recurrence : existing.recurrence;

    let startedAt = existing.startedAt ?? null;
    let reviewRequestedAt = existing.reviewRequestedAt ?? null;
    let completedAt = existing.completedAt ?? null;
    let completionHistoryKnown = existing.completionHistoryKnown;

    if (statusChanged) {
      if (nextStatus === 'in_progress' && !startedAt) startedAt = now;
      if (nextStatus === 'ready_for_review') reviewRequestedAt = now;
      if (nextStatus === 'completed') {
        completedAt = now;
        completionHistoryKnown = true;
      } else if (existing.status === 'completed' && (nextStatus === 'planned' || nextStatus === 'in_progress')) {
        // Reopened: clear active completedAt for current period count, retain history in org_task_events
        completedAt = null;
      }
    }

    db.prepare(
      `UPDATE org_tasks SET
        title = ?, description = ?, department_id = ?, project_id = ?, goal_id = ?, milestone_id = ?, team_id = ?,
        owner_member_id = ?, owner_name = ?, conversation_id = ?, backend_team_id = ?, backend_task_id = ?, backend_slot_id = ?, backend_status = ?,
        priority = ?, status = ?, blocker_reason = ?, cancel_reason = ?, due_date = ?, due_at = ?, recurrence = ?,
        scheduled_start_at = ?, scheduled_for_today = ?, depends_on_task_ids = ?, deliverables = ?, acceptance_criteria = ?,
        updated_at = ?, started_at = ?, review_requested_at = ?, completed_at = ?, completion_history_known = ?, updated_by = ?,
        routing_contract = ?
      WHERE id = ?`
    ).run(
      input.title !== undefined ? input.title.trim() || existing.title : existing.title,
      input.description !== undefined ? input.description : (existing.description ?? null),
      input.departmentId !== undefined ? input.departmentId : (existing.departmentId ?? null),
      input.projectId !== undefined ? input.projectId : (existing.projectId ?? null),
      input.goalId !== undefined ? input.goalId : (existing.goalId ?? null),
      input.milestoneId !== undefined ? input.milestoneId : (existing.milestoneId ?? null),
      input.teamId !== undefined ? input.teamId : (existing.teamId ?? null),
      input.ownerMemberId !== undefined ? input.ownerMemberId : (existing.ownerMemberId ?? null),
      input.ownerName !== undefined ? input.ownerName : (existing.ownerName ?? null),
      input.conversationId !== undefined ? input.conversationId : (existing.conversationId ?? null),
      input.backendTeamId !== undefined ? input.backendTeamId : (existing.backendTeamId ?? null),
      input.backendTaskId !== undefined ? input.backendTaskId : (existing.backendTaskId ?? null),
      input.backendSlotId !== undefined ? input.backendSlotId : (existing.backendSlotId ?? null),
      input.backendStatus !== undefined ? input.backendStatus : (existing.backendStatus ?? null),
      input.priority ?? existing.priority,
      nextStatus,
      input.blockerReason !== undefined ? input.blockerReason : (existing.blockerReason ?? null),
      input.cancelReason !== undefined ? input.cancelReason : (existing.cancelReason ?? null),
      nextDueDate ?? null,
      nextDueAt ?? null,
      nextRecurrence && nextRecurrence.type !== 'none' ? JSON.stringify(nextRecurrence) : null,
      input.scheduledStartAt !== undefined ? input.scheduledStartAt : (existing.scheduledStartAt ?? null),
      input.scheduledForToday !== undefined ? (input.scheduledForToday ? 1 : 0) : existing.scheduledForToday ? 1 : 0,
      JSON.stringify(nextDependsOn),
      JSON.stringify(input.deliverables ?? existing.deliverables),
      input.acceptanceCriteria !== undefined ? input.acceptanceCriteria : (existing.acceptanceCriteria ?? null),
      now,
      startedAt,
      reviewRequestedAt,
      completedAt,
      completionHistoryKnown ? 1 : 0,
      input.actorId ?? existing.updatedBy ?? null,
      nextRoutingContract ? JSON.stringify(nextRoutingContract) : null,
      existing.id
    );

    const actor = {
      actorId: input.actorId,
      actorName: input.actorName,
      actorKind: input.actorKind ?? 'user',
      timestamp: now,
    };

    if (statusChanged) {
      let evtType: OrgTaskEventType = 'updated';
      if (existing.status === 'completed' && (nextStatus === 'planned' || nextStatus === 'in_progress')) {
        evtType = 'reopened';
      } else if (existing.status === 'blocked' && nextStatus !== 'blocked') {
        evtType = 'unblocked';
      } else if (nextStatus === 'in_progress') {
        evtType = existing.status === 'ready_for_review' ? 'changes_requested' : 'started';
      } else if (nextStatus === 'blocked') {
        evtType = 'blocked';
      } else if (nextStatus === 'ready_for_review') {
        evtType = 'review_requested';
      } else if (nextStatus === 'completed') {
        evtType = existing.status === 'ready_for_review' ? 'accepted' : 'completed';
      } else if (nextStatus === 'cancelled') {
        evtType = 'cancelled';
      }
      this.insertEvent(db, {
        taskId: existing.id,
        type: evtType,
        fromStatus: existing.status,
        toStatus: nextStatus,
        payload:
          nextStatus === 'blocked' && input.blockerReason
            ? { blockerReason: input.blockerReason }
            : nextStatus === 'cancelled' && input.cancelReason
              ? { cancelReason: input.cancelReason }
              : undefined,
        ...actor,
      });
    }

    if (input.ownerMemberId !== undefined && input.ownerMemberId !== existing.ownerMemberId) {
      this.insertEvent(db, {
        taskId: existing.id,
        type: 'owner_changed',
        payload: {
          fromOwnerId: existing.ownerMemberId,
          toOwnerId: input.ownerMemberId,
          toOwnerName: input.ownerName,
        },
        ...actor,
      });
    }

    if (input.priority !== undefined && input.priority !== existing.priority) {
      this.insertEvent(db, {
        taskId: existing.id,
        type: 'priority_changed',
        payload: { from: existing.priority, to: input.priority },
        ...actor,
      });
    }

    if (input.dueDate !== undefined && input.dueDate !== existing.dueDate) {
      this.insertEvent(db, {
        taskId: existing.id,
        type: 'due_date_changed',
        payload: { from: existing.dueDate, to: input.dueDate },
        ...actor,
      });
    }

    // Spawn next occurrence when a recurring task is completed.
    // Omit conversationId / backendTeamId so the new occurrence starts a fresh session with zero cached context.
    if (statusChanged && nextStatus === 'completed' && nextRecurrence && nextRecurrence.type !== 'none') {
      const nextOccurrenceDue = computeNextDueDate(nextDueDate, nextRecurrence, now);
      if (nextOccurrenceDue) {
        await this.createTask({
          title: existing.title,
          description: existing.description,
          departmentId: existing.departmentId,
          projectId: existing.projectId,
          goalId: existing.goalId,
          milestoneId: existing.milestoneId,
          teamId: existing.teamId,
          ownerMemberId: existing.ownerMemberId,
          ownerName: existing.ownerName,
          conversationId: null,
          backendTeamId: null,
          priority: existing.priority,
          status: 'planned',
          dueDate: nextOccurrenceDue,
          recurrence: nextRecurrence,
          recurrenceParentId: existing.recurrenceParentId || existing.id,
          acceptanceCriteria: existing.acceptanceCriteria,
          actorId: 'system:recurrence',
          actorName: 'Recurrence Scheduler',
          actorKind: 'system',
        });
      }
    }

    return (await this.getTask(existing.id))!;
  }

  public async deleteTask(id: string): Promise<boolean> {
    const db = await this.getDriver();
    const res = db.prepare('DELETE FROM org_tasks WHERE id = ?').run(id);
    return res.changes > 0;
  }

  /**
   * Reconciles AionCore `team_tasks` records into authoritative `org_tasks`.
   * Preserves OrgTask-specific metadata (priority, dueDate, goalId, deliverables)
   * and avoids inventing historical completion timestamps for pre-existing completed tasks.
   */
  public async syncBackendTasks(input: SyncBackendTasksInput): Promise<OrgTask[]> {
    const db = await this.getDriver();
    const slotToMemberId = new Map<string, string>();
    if (input.assignmentSlots) {
      for (const [memberId, slotId] of Object.entries(input.assignmentSlots)) {
        slotToMemberId.set(slotId, memberId);
      }
    }

    const synced: OrgTask[] = [];
    const correlationRe = /\[org-task:([a-zA-Z0-9_-]+)\]/;
    for (const bt of input.tasks) {
      let existingRow = db
        .prepare('SELECT * FROM org_tasks WHERE backend_team_id = ? AND backend_task_id = ?')
        .get(input.backendTeamId, bt.id) as TaskRow | undefined;

      // 1. Prefer deterministic correlation marker `[org-task:<id>]` in description or subject
      if (!existingRow) {
        const markerMatch = correlationRe.exec(bt.description || '') || correlationRe.exec(bt.subject || '');
        if (markerMatch) {
          existingRow = db
            .prepare(`SELECT * FROM org_tasks WHERE id = ? AND backend_task_id IS NULL
              AND (backend_team_id = ? OR (backend_team_id IS NULL AND project_id IS NOT NULL AND project_id = ?))`)
            .get(markerMatch[1], input.backendTeamId, input.projectId ?? null) as TaskRow | undefined;
        }
      }

      const mappedStatus = mapBackendStatusToOrgStatus(bt.status);
      const resolvedMemberId = bt.owner ? (slotToMemberId.get(bt.owner) ?? null) : null;
      const resolvedOwnerName = (resolvedMemberId && input.memberNamesById?.[resolvedMemberId]) || bt.owner || null;

      if (!existingRow) {
        const now = Date.now();
        const id = genId('task');
        // If already completed in backend before we ever tracked it, mark completion history unknown
        const isAlreadyCompleted = mappedStatus === 'completed';
        const completionKnown = !isAlreadyCompleted;
        const completedAt: number | null = null;

        db.prepare(
          `INSERT INTO org_tasks (
            id, title, description, department_id, project_id, team_id,
            owner_member_id, owner_name, conversation_id, backend_team_id, backend_task_id, backend_slot_id, backend_status,
            priority, status, depends_on_task_ids, deliverables,
            created_at, updated_at, started_at, completed_at, completion_history_known, created_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          id,
          bt.subject || 'Untitled task',
          bt.description ?? null,
          input.departmentId ?? null,
          input.projectId ?? null,
          input.teamId ?? null,
          resolvedMemberId,
          resolvedOwnerName,
          input.conversationId ?? null,
          input.backendTeamId,
          bt.id,
          bt.owner ?? null,
          bt.status ?? null,
          'normal',
          mappedStatus,
          '[]',
          '[]',
          bt.created_at || now,
          bt.updated_at || now,
          mappedStatus === 'in_progress' ? bt.updated_at || now : null,
          completedAt,
          completionKnown ? 1 : 0,
          'system:backend-sync'
        );

        this.insertEvent(db, {
          taskId: id,
          type: 'created',
          actorId: 'system:backend-sync',
          actorName: 'Team Sync',
          actorKind: 'system',
          toStatus: mappedStatus,
          payload: { backendTeamId: input.backendTeamId, backendTaskId: bt.id },
          timestamp: bt.created_at || now,
        });

        synced.push((await this.getTask(id))!);
      } else {
        const existing = rowToTask(existingRow);
        const nextStatus = reconcileSyncedStatus({
          orgStatus: existing.status,
          lastBackendStatus: existing.backendStatus,
          nextBackendStatus: bt.status,
          hasAcceptanceCriteria: Boolean(existing.acceptanceCriteria),
        });
        const updated = await this.updateTask({
          id: existing.id,
          title: bt.subject || existing.title,
          description: bt.description !== undefined ? bt.description : existing.description,
          status: nextStatus,
          ownerMemberId: resolvedMemberId ?? existing.ownerMemberId,
          ownerName: resolvedOwnerName ?? existing.ownerName,
          backendTeamId: existing.backendTeamId ?? input.backendTeamId,
          backendTaskId: existing.backendTaskId ?? bt.id,
          backendSlotId: bt.owner ?? existing.backendSlotId,
          backendStatus: bt.status ?? null,
          actorId: 'system:backend-sync',
          actorName: 'Team Sync',
          actorKind: 'system',
        });
        synced.push(updated);
      }
    }
    return synced;
  }

  public async validateDeliverables(
    deliverables: OrgTaskDeliverable[],
    allowedWorkspaces: string[] = []
  ): Promise<OrgTaskDeliverable[]> {
    const normalizedRoots = allowedWorkspaces.filter(Boolean).map((r) => path.resolve(r).toLowerCase());

    return deliverables.map((d) => {
      if ((d.type === 'file' || d.type === 'folder') && d.path) {
        const resolved = path.resolve(d.path);
        const withinScope =
          normalizedRoots.length === 0 ||
          normalizedRoots.some(
            (root) => resolved.toLowerCase() === root || resolved.toLowerCase().startsWith(root + path.sep)
          );
        if (!withinScope) {
          return {
            ...d,
            validated: true,
            exists: false,
            validationError: 'Path is outside permitted organization workspaces.',
          };
        }
        try {
          const stat = fs.statSync(resolved);
          const matchesType = d.type === 'folder' ? stat.isDirectory() : stat.isFile();
          return {
            ...d,
            validated: true,
            exists: matchesType,
            validationError: matchesType ? undefined : `Expected a ${d.type} at path.`,
          };
        } catch {
          return {
            ...d,
            validated: true,
            exists: false,
            validationError: 'File or folder does not exist on disk.',
          };
        }
      }
      return { ...d, validated: true, exists: true };
    });
  }

  public async getDashboardReport(params: {
    period: OrgReportPeriod;
    customStart?: number;
    customEnd?: number;
    departmentId?: string;
    projectId?: string;
    teamId?: string;
    departmentNames?: Record<string, string>;
    projectNames?: Record<string, string>;
    memberNames?: Record<string, string>;
  }): Promise<OrgDashboardReport> {
    const { tasks } = await this.listTasks({
      departmentId: params.departmentId,
      projectId: params.projectId,
      teamId: params.teamId,
      limit: -1,
    });
    return computeDashboardReport(tasks, {
      period: params.period,
      customStart: params.customStart,
      customEnd: params.customEnd,
      departmentNames: params.departmentNames,
      projectNames: params.projectNames,
      memberNames: params.memberNames,
    });
  }

  // ---- Goals & Milestones ----

  public async listGoals(): Promise<OrgGoal[]> {
    const db = await this.getDriver();
    const goalRows = db.prepare('SELECT * FROM org_goals ORDER BY updated_at DESC').all() as GoalRow[];
    const milestoneRows = db
      .prepare('SELECT * FROM org_milestones ORDER BY order_index ASC, created_at ASC')
      .all() as MilestoneRow[];
    const milestonesByGoal = new Map<string, OrgMilestone[]>();
    for (const mr of milestoneRows) {
      const m = rowToMilestone(mr);
      const list = milestonesByGoal.get(m.goalId) || [];
      list.push(m);
      milestonesByGoal.set(m.goalId, list);
    }
    return goalRows.map((gr) => Object.assign(rowToGoal(gr), { milestones: milestonesByGoal.get(gr.id) || [] }));
  }

  public async createGoal(input: CreateOrgGoalInput): Promise<OrgGoal> {
    const name = input.name?.trim();
    if (!name) throw new Error('Goal name is required.');
    const db = await this.getDriver();
    const now = Date.now();
    const id = input.id?.trim() || genId('goal');
    db.prepare(
      `INSERT INTO org_goals (
        id, name, description, outcome, target_date, department_id, owner_member_id,
        status, linked_project_ids, linked_task_ids, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      name,
      input.description ?? null,
      input.outcome ?? null,
      input.targetDate ?? null,
      input.departmentId ?? null,
      input.ownerMemberId ?? null,
      input.status ?? 'active',
      JSON.stringify(input.linkedProjectIds ?? []),
      JSON.stringify(input.linkedTaskIds ?? []),
      now,
      now
    );
    const goals = await this.listGoals();
    return goals.find((g) => g.id === id)!;
  }

  public async updateGoal(input: UpdateOrgGoalInput): Promise<OrgGoal> {
    const db = await this.getDriver();
    const row = db.prepare('SELECT * FROM org_goals WHERE id = ?').get(input.id) as GoalRow | undefined;
    if (!row) throw new Error(`Goal "${input.id}" not found.`);
    const existing = rowToGoal(row);
    const now = Date.now();
    db.prepare(
      `UPDATE org_goals SET
        name = ?, description = ?, outcome = ?, target_date = ?, department_id = ?,
        owner_member_id = ?, status = ?, linked_project_ids = ?, linked_task_ids = ?, updated_at = ?
      WHERE id = ?`
    ).run(
      input.name !== undefined ? input.name.trim() || existing.name : existing.name,
      input.description !== undefined ? input.description : (existing.description ?? null),
      input.outcome !== undefined ? input.outcome : (existing.outcome ?? null),
      input.targetDate !== undefined ? input.targetDate : (existing.targetDate ?? null),
      input.departmentId !== undefined ? input.departmentId : (existing.departmentId ?? null),
      input.ownerMemberId !== undefined ? input.ownerMemberId : (existing.ownerMemberId ?? null),
      input.status ?? existing.status,
      JSON.stringify(input.linkedProjectIds ?? existing.linkedProjectIds),
      JSON.stringify(input.linkedTaskIds ?? existing.linkedTaskIds),
      now,
      existing.id
    );
    const goals = await this.listGoals();
    return goals.find((g) => g.id === existing.id)!;
  }

  public async deleteGoal(id: string): Promise<boolean> {
    const db = await this.getDriver();
    const res = db.prepare('DELETE FROM org_goals WHERE id = ?').run(id);
    return res.changes > 0;
  }

  public async createMilestone(input: CreateOrgMilestoneInput): Promise<OrgMilestone> {
    const title = input.title?.trim();
    if (!title) throw new Error('Milestone title is required.');
    const db = await this.getDriver();
    const now = Date.now();
    const id = input.id?.trim() || genId('ms');
    db.prepare(
      `INSERT INTO org_milestones (
        id, goal_id, title, description, target_date, completed, completed_at,
        order_index, linked_project_ids, linked_task_ids, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      input.goalId,
      title,
      input.description ?? null,
      input.targetDate ?? null,
      0,
      null,
      input.orderIndex ?? 0,
      JSON.stringify(input.linkedProjectIds ?? []),
      JSON.stringify(input.linkedTaskIds ?? []),
      now,
      now
    );
    const row = db.prepare('SELECT * FROM org_milestones WHERE id = ?').get(id) as MilestoneRow;
    return rowToMilestone(row);
  }

  public async updateMilestone(input: UpdateOrgMilestoneInput): Promise<OrgMilestone> {
    const db = await this.getDriver();
    const row = db.prepare('SELECT * FROM org_milestones WHERE id = ?').get(input.id) as MilestoneRow | undefined;
    if (!row) throw new Error(`Milestone "${input.id}" not found.`);
    const existing = rowToMilestone(row);
    const now = Date.now();
    const completed = input.completed !== undefined ? input.completed : existing.completed;
    const completedAt: number | null =
      completed && !existing.completed ? now : !completed ? null : (existing.completedAt ?? null);

    db.prepare(
      `UPDATE org_milestones SET
        title = ?, description = ?, target_date = ?, completed = ?, completed_at = ?,
        order_index = ?, linked_project_ids = ?, linked_task_ids = ?, updated_at = ?
      WHERE id = ?`
    ).run(
      input.title !== undefined ? input.title.trim() || existing.title : existing.title,
      input.description !== undefined ? input.description : (existing.description ?? null),
      input.targetDate !== undefined ? input.targetDate : (existing.targetDate ?? null),
      completed ? 1 : 0,
      completedAt,
      input.orderIndex ?? existing.orderIndex,
      JSON.stringify(input.linkedProjectIds ?? existing.linkedProjectIds),
      JSON.stringify(input.linkedTaskIds ?? existing.linkedTaskIds),
      now,
      existing.id
    );
    const updated = db.prepare('SELECT * FROM org_milestones WHERE id = ?').get(existing.id) as MilestoneRow;
    return rowToMilestone(updated);
  }

  public async deleteMilestone(id: string): Promise<boolean> {
    const db = await this.getDriver();
    const res = db.prepare('DELETE FROM org_milestones WHERE id = ?').run(id);
    return res.changes > 0;
  }
}

export const orgTaskService = OrgTaskService.getInstance();
