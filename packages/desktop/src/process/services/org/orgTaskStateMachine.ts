/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Phase 3: Task State Machine
 * Manages task state transitions (Queued/Running/Blocked/Failed/Cancelled/Completed)
 */

import { createLogger } from '@/common/utils/logger';
import type { ISqliteDriver } from '../database/drivers/ISqliteDriver';
import type { OrgTaskStatus } from '@/types/orgTasks';

const logger = createLogger('orgTaskStateMachine');

export type TaskState = 'queued' | 'running' | 'blocked' | 'failed' | 'cancelled' | 'completed';

export type StateTransition = {
  from: TaskState;
  to: TaskState;
  allowed: boolean;
  reason?: string;
};

export type TransitionResult = {
  success: boolean;
  newState?: TaskState;
  error?: string;
};

const STATE_TRANSITIONS: Record<TaskState, TaskState[]> = {
  queued: ['running', 'cancelled', 'blocked'],
  running: ['completed', 'failed', 'blocked', 'cancelled'],
  blocked: ['queued', 'running', 'cancelled', 'failed'],
  failed: ['queued', 'cancelled'],
  cancelled: [], // Terminal state
  completed: ['queued'], // Can be reopened
};

const STATUS_TO_STATE: Record<OrgTaskStatus, TaskState> = {
  planned: 'queued',
  in_progress: 'running',
  ready_for_review: 'running', // Still running, awaiting review
  completed: 'completed',
  blocked: 'blocked',
  cancelled: 'cancelled',
};

const STATE_TO_STATUS: Record<TaskState, OrgTaskStatus> = {
  queued: 'planned',
  running: 'in_progress',
  blocked: 'blocked',
  failed: 'blocked', // failed maps to blocked with error
  cancelled: 'cancelled',
  completed: 'completed',
};

export class OrgTaskStateMachine {
  private db: ISqliteDriver;

  constructor(db: ISqliteDriver) {
    this.db = db;
  }

  /**
   * Get the current state of a task
   */
  getState(taskId: string): TaskState | null {
    const row = this.db.prepare('SELECT status, run_state, run_error FROM org_tasks WHERE id = ?').get(taskId) as
      | {
          status: OrgTaskStatus;
          run_state: string | null;
          run_error: string | null;
        }
      | undefined;

    if (!row) return null;

    // Use run_state if available, otherwise map from status
    if (row.run_state) {
      return row.run_state as TaskState;
    }

    return STATUS_TO_STATE[row.status] ?? 'queued';
  }

  /**
   * Check if a transition is allowed
   */
  canTransition(from: TaskState, to: TaskState): StateTransition {
    const allowed = STATE_TRANSITIONS[from]?.includes(to) ?? false;
    return {
      from,
      to,
      allowed,
      reason: allowed ? undefined : `Invalid transition from ${from} to ${to}`,
    };
  }

  /**
   * Transition a task to a new state
   */
  transition(taskId: string, to: TaskState, actorId?: string, error?: string): TransitionResult {
    const currentState = this.getState(taskId);

    if (!currentState) {
      return { success: false, error: 'Task not found' };
    }

    const transition = this.canTransition(currentState, to);

    if (!transition.allowed) {
      return { success: false, error: transition.reason };
    }

    const now = Date.now();
    const newStatus = STATE_TO_STATUS[to];

    // Build update query
    let query = 'UPDATE org_tasks SET status = ?, run_state = ?, updated_at = ?';
    const params: (string | number | null)[] = [newStatus, to, now];

    // Add state-specific fields
    switch (to) {
      case 'running':
        // The attempt clock the assignment deadline is measured against: nothing
        // else may reset it while the attempt is live.
        query += ', started_at = ?, run_started_at = ?, run_ended_at = NULL';
        params.push(now, now);
        break;
      case 'completed':
        query += ', completed_at = ?, review_requested_at = ?, run_ended_at = ?';
        params.push(now, now, now);
        break;
      case 'failed':
        query += ', run_error = ?, run_ended_at = ?';
        params.push(error ?? 'Task failed', now);
        break;
      case 'cancelled':
        query += ', cancel_reason = ?, run_ended_at = ?';
        params.push(error ?? 'Cancelled', now);
        break;
    }

    query += ' WHERE id = ?';
    params.push(taskId);

    const result = this.db.prepare(query).run(...params);

    if (result.changes === 0) {
      return { success: false, error: 'Task not found or no change' };
    }

    logger.info(
      `[OrgTaskStateMachine] Task ${taskId}: ${currentState} -> ${to} (${newStatus}) by ${actorId ?? 'system'}`
    );
    return { success: true, newState: to };
  }

  /**
   * Start a task (queued -> running)
   */
  start(taskId: string, actorId?: string): TransitionResult {
    return this.transition(taskId, 'running', actorId);
  }

  /**
   * Complete a task (running -> completed)
   */
  complete(taskId: string, actorId?: string): TransitionResult {
    return this.transition(taskId, 'completed', actorId);
  }

  /**
   * Fail a task (running -> failed)
   */
  fail(taskId: string, error: string, actorId?: string): TransitionResult {
    return this.transition(taskId, 'failed', actorId, error);
  }

  /**
   * Block a task (running/queued -> blocked)
   */
  block(taskId: string, reason: string, actorId?: string): TransitionResult {
    const result = this.transition(taskId, 'blocked', actorId, reason);
    if (result.success) {
      this.db
        .prepare('UPDATE org_tasks SET blocker_reason = ?, updated_at = ? WHERE id = ?')
        .run(reason, Date.now(), taskId);
    }
    return result;
  }

  /**
   * Unblock a task (blocked -> queued)
   */
  unblock(taskId: string, actorId?: string): TransitionResult {
    return this.transition(taskId, 'queued', actorId);
  }

  /**
   * Cancel a task (any non-terminal -> cancelled)
   */
  cancel(taskId: string, reason: string, actorId?: string): TransitionResult {
    const currentState = this.getState(taskId);
    if (currentState === 'cancelled' || currentState === 'completed') {
      return { success: false, error: `Cannot cancel task in ${currentState} state` };
    }
    return this.transition(taskId, 'cancelled', actorId, reason);
  }

  /**
   * Reopen a task (completed -> queued)
   */
  reopen(taskId: string, actorId?: string): TransitionResult {
    return this.transition(taskId, 'queued', actorId);
  }

  /**
   * Get valid next states for a task
   */
  getValidNextStates(taskId: string): TaskState[] {
    const currentState = this.getState(taskId);
    if (!currentState) return [];
    return STATE_TRANSITIONS[currentState] ?? [];
  }

  /**
   * Get state history (if event logging is enabled)
   */
  getStateHistory(taskId: string): { state: TaskState; timestamp: number; actorId?: string }[] {
    // For now, return current state with created/updated timestamps
    // In future, this could query an event log table
    const task = this.db
      .prepare('SELECT created_at, updated_at, started_at, completed_at, run_state FROM org_tasks WHERE id = ?')
      .get(taskId) as
      | {
          created_at: number;
          updated_at: number;
          started_at: number | null;
          completed_at: number | null;
          run_state: string | null;
        }
      | undefined;

    if (!task) return [];

    const history: { state: TaskState; timestamp: number; actorId?: string }[] = [
      { state: 'queued', timestamp: task.created_at },
    ];

    if (task.started_at) {
      history.push({ state: 'running', timestamp: task.started_at });
    }
    if (task.completed_at) {
      history.push({ state: 'completed', timestamp: task.completed_at });
    }
    if (task.run_state && task.run_state !== 'completed') {
      // If run_state differs from derived state, add it
      const currentState = this.getState(taskId);
      if (currentState && currentState !== 'completed') {
        history.push({ state: currentState, timestamp: task.updated_at });
      }
    }

    return history;
  }

  /**
   * Validate that a task can be assigned to a team (has available concurrency, folder boundary OK)
   */
  validateAssignment(
    taskId: string,
    teamId: string,
    folderPath?: string,
    concurrencyService?: { hasAvailableSlot: (teamId: string) => boolean },
    folderBoundaryService?: { checkPath: (teamId: string, folderPath: string) => { allowed: boolean; reason?: string } }
  ): { valid: boolean; errors: string[] } {
    const errors: string[] = [];

    const task = this.db.prepare('SELECT id, status, run_state FROM org_tasks WHERE id = ?').get(taskId) as
      | { id: string; status: string; run_state: string | null }
      | undefined;
    if (!task) {
      errors.push('Task not found');
      return { valid: false, errors };
    }

    // Check if task is in a valid state for assignment
    const state = this.getState(taskId);
    if (state === 'running' || state === 'completed' || state === 'cancelled') {
      errors.push(`Task is in ${state} state, cannot be reassigned`);
    }

    // Check concurrency if service provided
    if (concurrencyService && !concurrencyService.hasAvailableSlot(teamId)) {
      errors.push(`Team ${teamId} has no available concurrency slots`);
    }

    // Check folder boundary if service and path provided
    if (folderBoundaryService && folderPath) {
      const check = folderBoundaryService.checkPath(teamId, folderPath);
      if (!check.allowed) {
        errors.push(`Folder boundary check failed: ${check.reason}`);
      }
    }

    return { valid: errors.length === 0, errors };
  }
}
