/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { OrgRoutingContract } from '@/common/types/routing/routingContract';

export type OrgTaskStatus = 'planned' | 'in_progress' | 'ready_for_review' | 'completed' | 'blocked' | 'cancelled';

export type OrgTaskPriority = 'low' | 'normal' | 'high' | 'urgent';

export type OrgTaskRecurrenceType = 'none' | 'daily' | 'weekly' | 'monthly' | 'fixed_days';

export type OrgTaskRecurrence = {
  type: OrgTaskRecurrenceType;
  /** Repeat every N days/weeks/months (default 1). */
  interval?: number;
  /** Weekday numbers (0 = Sun .. 6 = Sat) for weekly or fixed-days schedules. */
  daysOfWeek?: number[];
  /** Day of month (1..31) for monthly schedules. */
  dayOfMonth?: number;
  /** Optional end date (YYYY-MM-DD) after which no new occurrence is created. */
  endDate?: string | null;
};

export type OrgTaskDeliverableType = 'file' | 'folder' | 'chat' | 'url' | 'other';

export type OrgTaskDeliverable = {
  id: string;
  type: OrgTaskDeliverableType;
  label: string;
  path?: string;
  conversationId?: string;
  url?: string;
  validated?: boolean;
  exists?: boolean;
  validationError?: string;
};

export type OrgTask = {
  id: string;
  title: string;
  description?: string;
  departmentId?: string | null;
  projectId?: string | null;
  goalId?: string | null;
  milestoneId?: string | null;
  teamId?: string | null;
  /** Permanent OrgAgentMember.id — kept distinct from per-chat runtime slot IDs. */
  ownerMemberId?: string | null;
  ownerName?: string | null;
  conversationId?: string | null;
  backendTeamId?: string | null;
  backendTaskId?: string | null;
  backendSlotId?: string | null;
  backendStatus?: string | null;
  priority: OrgTaskPriority;
  status: OrgTaskStatus;
  blockerReason?: string | null;
  cancelReason?: string | null;
  /** YYYY-MM-DD for date-only deadlines, or full ISO datetime for timed deadlines. */
  dueDate?: string | null;
  /** Epoch ms representing the effective deadline in local time. */
  dueAt?: number | null;
  recurrence?: OrgTaskRecurrence | null;
  recurrenceParentId?: string | null;
  scheduledStartAt?: number | null;
  scheduledForToday?: boolean;
  dependsOnTaskIds: string[];
  deliverables: OrgTaskDeliverable[];
  acceptanceCriteria?: string | null;
  createdAt: number;
  updatedAt: number;
  startedAt?: number | null;
  reviewRequestedAt?: number | null;
  /** Latest accepted completion timestamp. Null when unknown for legacy records. */
  completedAt?: number | null;
  /** False when migrated from legacy records without a proven completion timestamp. */
  completionHistoryKnown: boolean;
  createdBy?: string | null;
  updatedBy?: string | null;
  /** Routing contract for direct team or department-led routing. */
  routingContract?: OrgRoutingContract;
};

export type OrgTaskEventType =
  | 'created'
  | 'assigned'
  | 'started'
  | 'blocked'
  | 'unblocked'
  | 'review_requested'
  | 'accepted'
  | 'changes_requested'
  | 'completed'
  | 'cancelled'
  | 'reopened'
  | 'due_date_changed'
  | 'priority_changed'
  | 'owner_changed'
  | 'updated';

export type OrgTaskActorKind = 'user' | 'agent' | 'system';

export type OrgTaskEvent = {
  id: string;
  taskId: string;
  type: OrgTaskEventType;
  actorId?: string | null;
  actorName?: string | null;
  actorKind: OrgTaskActorKind;
  fromStatus?: OrgTaskStatus | null;
  toStatus?: OrgTaskStatus | null;
  payload?: Record<string, unknown>;
  timestamp: number;
};

export type OrgGoalStatus = 'active' | 'at_risk' | 'completed' | 'archived';

export type OrgMilestone = {
  id: string;
  goalId: string;
  title: string;
  description?: string;
  targetDate?: string | null;
  completed: boolean;
  completedAt?: number | null;
  orderIndex: number;
  linkedProjectIds: string[];
  linkedTaskIds: string[];
  createdAt: number;
  updatedAt: number;
};

export type OrgGoal = {
  id: string;
  name: string;
  description?: string;
  outcome?: string;
  targetDate?: string | null;
  departmentId?: string | null;
  ownerMemberId?: string | null;
  status: OrgGoalStatus;
  linkedProjectIds: string[];
  linkedTaskIds: string[];
  milestones?: OrgMilestone[];
  createdAt: number;
  updatedAt: number;
};

export type OrgTaskViewPreset = 'all' | 'today' | 'upcoming' | 'overdue' | 'blocked' | 'needs_review';

export type OrgTaskSortBy = 'priority' | 'due_date' | 'recent_activity';

export type OrgTaskFilter = {
  search?: string;
  preset?: OrgTaskViewPreset;
  statuses?: OrgTaskStatus[];
  priorities?: OrgTaskPriority[];
  departmentId?: string;
  projectId?: string;
  goalId?: string;
  teamId?: string;
  ownerMemberId?: string;
  dueBefore?: number;
  dueAfter?: number;
  sortBy?: OrgTaskSortBy;
  sortDir?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
};

export type OrgTaskListResult = {
  tasks: OrgTask[];
  total: number;
  hasMore: boolean;
};

export type OrgReportPeriod = 'today' | 'week' | 'month' | 'custom';

export type OrgReportTrendPoint = {
  key: string;
  label: string;
  completedCount: number;
  createdCount: number;
  taskIds: string[];
};

export type OrgReportStatusSlice = {
  status: OrgTaskStatus;
  count: number;
  taskIds: string[];
};

export type OrgReportBreakdownRow = {
  id: string;
  name: string;
  completedCount: number;
  inProgressCount: number;
  blockedCount: number;
  overdueCount: number;
  taskIds: string[];
};

export type OrgDashboardReport = {
  period: OrgReportPeriod;
  rangeStart: number;
  rangeEnd: number;
  completedInPeriod: number;
  completedTaskIds: string[];
  createdInPeriod: number;
  createdTaskIds: string[];
  currentlyInProgress: number;
  currentlyBlocked: number;
  currentlyOverdue: number;
  needsReviewCount: number;
  unknownCompletionHistoryCount: number;
  trend: OrgReportTrendPoint[];
  statusDistribution: OrgReportStatusSlice[];
  byDepartment: OrgReportBreakdownRow[];
  byProject: OrgReportBreakdownRow[];
  byEmployee: OrgReportBreakdownRow[];
};

export type OrgCommandCenterTab =
  | 'dashboard'
  | 'tasks'
  | 'goals'
  | 'projects'
  | 'teams'
  | 'access'
  | 'canvas'
  | 'routing'
  | 'rd';
