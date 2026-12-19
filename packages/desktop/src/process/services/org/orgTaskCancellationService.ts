/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Phase 3: Task Cancellation Service
 * Manages task cancellation requests using the org_task_cancellations table
 */

import { createLogger } from '@/common/utils/logger';
import type { ISqliteDriver } from '../database/drivers/ISqliteDriver';
import { OrgTaskConcurrencyService } from './orgTaskConcurrencyService';
import { dependentIds, lineageChildIds } from './orgTaskTree';

const logger = createLogger('orgTaskCancellationService');

export type CancellationRequest = {
  id: string;
  taskId: string;
  requestedBy: string;
  reason: string | null;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  requestedAt: number;
  processedAt: number | null;
  result: string | null;
};

export type CancellationStatus = 'pending' | 'processing' | 'completed' | 'failed';

export class OrgTaskCancellationService {
  private db: ISqliteDriver;
  private concurrencyService: OrgTaskConcurrencyService;

  constructor(db: ISqliteDriver) {
    this.db = db;
    this.concurrencyService = new OrgTaskConcurrencyService(db);
  }

  /**
   * Request cancellation for a task.
   *
   * Returns the open request when one is already pending or being processed,
   * so a repeat cancellation never piles up a duplicate pending row.
   */
  requestCancellation(taskId: string, requestedBy: string, reason?: string): CancellationRequest {
    const now = Date.now();
    const id = `cancel-${taskId}-${now}`;

    // A task keeps at most one open request: the insert is guarded atomically
    // so concurrent callers cannot both open one.
    const inserted = this.db
      .prepare(`
      INSERT INTO org_task_cancellations (id, task_id, requested_by, reason, status, requested_at)
      SELECT ?, ?, ?, ?, 'pending', ?
      WHERE NOT EXISTS (
        SELECT 1 FROM org_task_cancellations WHERE task_id = ? AND status IN ('pending', 'processing')
      )
    `)
      .run(id, taskId, requestedBy, reason ?? null, now, taskId);

    // Update task status to reflect cancellation request
    this.db
      .prepare(`
      UPDATE org_tasks SET status = 'blocked', blocker_reason = ?, updated_at = ?
      WHERE id = ? AND status NOT IN ('completed', 'cancelled')
    `)
      .run(reason ?? 'Cancellation requested', now, taskId);

    if (inserted.changes === 0) {
      const open = this.db
        .prepare(`
        SELECT * FROM org_task_cancellations
        WHERE task_id = ? AND status IN ('pending', 'processing')
        ORDER BY requested_at DESC LIMIT 1
      `)
        .get(taskId) as CancellationRequest | undefined;
      if (open) return open;
    }

    logger.info(`[OrgTaskCancellationService] Cancellation requested for task ${taskId} by ${requestedBy}`);
    return {
      id,
      taskId,
      requestedBy,
      reason: reason ?? null,
      status: 'pending',
      requestedAt: now,
      processedAt: null,
      result: null,
    };
  }

  /**
   * Get cancellation request for a task
   */
  getCancellationRequest(taskId: string): CancellationRequest | null {
    const row = this.db
      .prepare(`
      SELECT * FROM org_task_cancellations WHERE task_id = ? ORDER BY requested_at DESC LIMIT 1
    `)
      .get(taskId) as CancellationRequest | undefined;

    return row ?? null;
  }

  /**
   * Get all cancellation requests for a task
   */
  getCancellationHistory(taskId: string): CancellationRequest[] {
    return this.db
      .prepare(`
      SELECT * FROM org_task_cancellations WHERE task_id = ? ORDER BY requested_at DESC
    `)
      .all(taskId) as CancellationRequest[];
  }

  /**
   * Mark cancellation as processing
   */
  markProcessing(taskId: string): boolean {
    const now = Date.now();
    const result = this.db
      .prepare(`
      UPDATE org_task_cancellations
      SET status = 'processing', processed_at = ?
      WHERE task_id = ? AND status = 'pending'
    `)
      .run(now, taskId);

    return result.changes > 0;
  }

  /**
   * Complete cancellation (success or failure)
   */
  completeCancellation(taskId: string, success: boolean, result?: string): boolean {
    const now = Date.now();
    const status = success ? 'completed' : 'failed';

    const result_ = this.db
      .prepare(`
      UPDATE org_task_cancellations
      SET status = ?, processed_at = ?, result = ?
      WHERE task_id = ? AND status IN ('pending', 'processing')
    `)
      .run(status, now, result ?? (success ? 'Cancelled successfully' : 'Cancellation failed'), taskId);

    if (success) {
      this.db
        .prepare(`
        UPDATE org_tasks SET status = 'cancelled', cancel_reason = ?, updated_at = ?
        WHERE id = ?
      `)
        .run(result ?? 'Cancelled by user', now, taskId);
    }

    return result_.changes > 0;
  }

  /**
   * Check if a task has a pending cancellation request
   */
  hasPendingCancellation(taskId: string): boolean {
    const row = this.db
      .prepare(`
      SELECT 1 FROM org_task_cancellations WHERE task_id = ? AND status IN ('pending', 'processing') LIMIT 1
    `)
      .get(taskId);
    return !!row;
  }

  /**
   * The tasks {@link cancelTaskTree} would cancel, in walk order, without
   * writing anything: the root and every active task hanging off it, found the
   * same way. A task that already reached a terminal state is not included, but
   * the walk passes through it so that active work beneath a completed
   * intermediary is still reached.
   */
  activeTreeIds(taskId: string): string[] {
    const active: string[] = [];
    const settled = new Set<string>();
    const pending = [taskId];

    while (pending.length > 0) {
      const tid = pending.shift() as string;
      if (settled.has(tid)) continue;
      settled.add(tid);

      const row = this.db.prepare('SELECT status, run_state FROM org_tasks WHERE id = ?').get(tid) as
        | { status: string; run_state: string }
        | undefined;
      if (!row) continue;
      // A completed task keeps its outcome, but the work hanging off it still
      // belongs to the tree being stopped, so the walk continues through it: a
      // descendant that became runnable because the intermediary finished is
      // exactly the work this cancellation has to stop.
      const completed = row.status === 'completed' || row.run_state === 'completed';
      // A task that is already cancelled is not reported or written again, but its
      // own dependents are still doomed by it.
      const alreadyCancelled = row.status === 'cancelled' || row.run_state === 'cancelled';
      if (!completed && !alreadyCancelled) active.push(tid);

      pending.push(...this.dependentIds(tid));
    }

    return active;
  }

  /**
   * Cancel a task and every task that hangs off it, transitively: the tasks
   * that depend on it and the tasks its dispatches commissioned.
   *
   * `dependsOnTaskIds` is a JSON array, so the children are found by matching
   * whole elements: a task depending on `task-10` is not a child of `task-1`.
   * Tasks that already reached a terminal state are left alone — cancelling a
   * completed task would deny work that happened — yet the walk passes through
   * them so that active work beneath a completed intermediary is still stopped.
   * Every candidate is read back before it is reported, so the returned ids are
   * the ones storage actually holds as cancelled.
   *
   * `skip` names active tasks this call must not cancel — a descendant whose
   * executor stop could not be confirmed stays live with its cancellation
   * request open and its slot held, instead of being booked cancelled while it
   * is still running. The root is never skippable.
   */
  cancelTaskTree(taskId: string, requestedBy: string, reason?: string, skip?: ReadonlySet<string>): string[] {
    const cancelledTasks: string[] = [];

    for (const tid of this.activeTreeIds(taskId)) {
      if (tid !== taskId && skip?.has(tid)) continue;

      this.requestCancellation(tid, requestedBy, reason);
      this.completeCancellation(tid, true, reason);
      this.markRunCancelled(tid);
      this.releaseTaskSlot(tid);

      const verified = this.db.prepare('SELECT status FROM org_tasks WHERE id = ?').get(tid) as
        | { status: string }
        | undefined;
      if (verified?.status === 'cancelled') cancelledTasks.push(tid);
    }

    logger.info(`[OrgTaskCancellationService] Cancelled task tree: ${cancelledTasks.join(', ') || '(none)'}`);
    return cancelledTasks;
  }

  /**
   * Tasks the walk descends into: the tasks that declared `taskId` a
   * prerequisite, and the tasks this one's own dispatch commissioned. The
   * second edge is the durable parent link written at dispatch time, so work
   * that was spawned by the cancelled task is stopped even when the spawned
   * task never declared a dependency on it.
   */
  private dependentIds(taskId: string): string[] {
    return [...dependentIds(this.db, taskId), ...lineageChildIds(this.db, taskId)];
  }

  /** Keep the run state machine's column in step with the cancelled status. */
  private markRunCancelled(taskId: string): void {
    const now = Date.now();
    this.db
      .prepare(`
      UPDATE org_tasks SET run_state = 'cancelled', run_ended_at = ?, updated_at = ?
      WHERE id = ? AND run_state NOT IN ('cancelled', 'completed')
    `)
      .run(now, now, taskId);
  }

  /** Hand back the concurrency slot a cancelled task was holding. */
  private releaseTaskSlot(taskId: string): void {
    const task = this.db.prepare('SELECT team_id, concurrency_slot FROM org_tasks WHERE id = ?').get(taskId) as
      | { team_id: string | null; concurrency_slot: number | null }
      | undefined;
    if (!task?.team_id || task.concurrency_slot == null) return;
    this.concurrencyService.releaseSlot(task.team_id, taskId);
  }

  /**
   * Get pending cancellations for a team (for monitoring)
   */
  getPendingCancellationsForTeam(teamId: string): CancellationRequest[] {
    return this.db
      .prepare(`
      SELECT c.* FROM org_task_cancellations c
      JOIN org_tasks t ON c.task_id = t.id
      WHERE t.team_id = ? AND c.status IN ('pending', 'processing')
      ORDER BY c.requested_at DESC
    `)
      .all(teamId) as CancellationRequest[];
  }
}
