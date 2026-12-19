/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Phase 3: Assignment Timeout & Safe Retry Service
 *
 * The working plan gives every assignment 30 minutes of run time and exactly
 * one automatic retry, but only for work that is safe to redo. When the
 * timed-out attempt may already have changed files or caused an external side
 * effect, the automatic retry is withheld: the assignment is parked in
 * `blocked` with an operator-facing `blocker_reason`, and the retry stays a
 * deliberate action (`retryAssignment`).
 *
 * Every handled timeout is recorded in `org_task_cancellations` (status
 * `completed`, result `timeout`). That record doubles as the durable attempt
 * counter, so the one-retry budget survives restarts.
 */

import { randomUUID } from 'node:crypto';
import { createLogger } from '@/common/utils/logger';
import type { ISqliteDriver } from '../database/drivers/ISqliteDriver';
import { OrgTaskConcurrencyService } from './orgTaskConcurrencyService';

const logger = createLogger('orgTaskTimeoutService');

export const DEFAULT_ASSIGNMENT_TIMEOUT_MS = 30 * 60 * 1000;
export const MAX_AUTOMATIC_RETRIES = 1;

/** A running assignment whose attempt has exceeded the timeout window. */
export type TimedOutAssignment = {
  taskId: string;
  teamId: string | null;
  conversationId: string | null;
  /** Where the attempt was allowed to work, for side-effect evidence. */
  folderPath: string | null;
  /** Project whose ledger records the attempt's commands and file changes. */
  projectId: string | null;
  runStartedAt: number;
  status: string;
};

export type TimeoutOutcome = 'requeued' | 'blocked_for_retry' | 'blocked_unconfirmed' | 'stale' | 'not_found';

/**
 * What is known about the timed-out attempt's executor, from the caller that
 * can see the real run and the backend. `no_live_turn` (the default) means
 * nothing was executing for the assignment — a dead attempt after a restart.
 * `unconfirmed` means the work may still be running: the deadline has passed but
 * the attempt has not ended, so nothing may be requeued or released.
 */
export type AttemptTermination = 'confirmed' | 'no_live_turn' | 'unconfirmed';

export type TimeoutHandlingResult = {
  taskId: string;
  outcome: TimeoutOutcome;
  /** Number of timed-out attempts recorded for the assignment so far. */
  attempt: number;
  slotReleased: boolean;
  reason?: string;
};

type TaskRow = {
  id: string;
  team_id: string | null;
  conversation_id: string | null;
  status: string;
  run_state: string;
  run_started_at: number | null;
  concurrency_slot: number | null;
};

export class OrgTaskTimeoutService {
  private db: ISqliteDriver;
  private concurrency: OrgTaskConcurrencyService;
  private timeoutMs: number;

  constructor(db: ISqliteDriver, options: { timeoutMs?: number } = {}) {
    this.db = db;
    this.concurrency = new OrgTaskConcurrencyService(db);
    this.timeoutMs = options.timeoutMs ?? DEFAULT_ASSIGNMENT_TIMEOUT_MS;
  }

  getTimeoutMs(): number {
    return this.timeoutMs;
  }

  /** Running assignments started at or before `now - timeoutMs`. */
  findTimedOutAssignments(now: number = Date.now()): TimedOutAssignment[] {
    const cutoff = now - this.timeoutMs;
    const rows = this.db
      .prepare(`
      SELECT id, team_id, conversation_id, folder_path, project_id, run_started_at, status
      FROM org_tasks
      WHERE run_state = 'running' AND run_started_at IS NOT NULL AND run_started_at <= ?
      ORDER BY run_started_at ASC
    `)
      .all(cutoff) as Array<{
      id: string;
      team_id: string | null;
      conversation_id: string | null;
      folder_path: string | null;
      project_id: string | null;
      run_started_at: number;
      status: string;
    }>;

    return rows.map((row) => ({
      taskId: row.id,
      teamId: row.team_id,
      conversationId: row.conversation_id,
      folderPath: row.folder_path,
      projectId: row.project_id,
      runStartedAt: row.run_started_at,
      status: row.status,
    }));
  }

  /**
   * Handle every timed-out assignment. `sideEffectsPossible` classifies an
   * attempt; the default assumes side effects are possible (conservative), so
   * automatic retries only happen when the caller can vouch for the attempt.
   */
  sweepTimedOutAssignments(
    options: { now?: number; sideEffectsPossible?: (assignment: TimedOutAssignment) => boolean } = {}
  ): TimeoutHandlingResult[] {
    const now = options.now ?? Date.now();
    const classify = options.sideEffectsPossible ?? (() => true);
    return this.findTimedOutAssignments(now).map((assignment) =>
      this.handleTimedOutAssignment(assignment.taskId, {
        sideEffectsPossible: classify(assignment),
        now,
      })
    );
  }

  /**
   * Handle one timed-out assignment: release its slot, then either requeue it
   * automatically (safe to redo and the retry budget allows it) or park it in
   * `blocked` for a deliberate retry.
   */
  handleTimedOutAssignment(
    taskId: string,
    options: { sideEffectsPossible?: boolean; now?: number; termination?: AttemptTermination } = {}
  ): TimeoutHandlingResult {
    const now = options.now ?? Date.now();
    const sideEffectsPossible = options.sideEffectsPossible ?? true;
    const termination = options.termination ?? 'no_live_turn';
    const row = this.getTaskRow(taskId);
    if (!row) {
      return { taskId, outcome: 'not_found', attempt: 0, slotReleased: false };
    }

    const priorAttempts = this.getTimedOutAttemptCount(taskId);
    if (row.run_state !== 'running' || row.run_started_at === null || now - row.run_started_at < this.timeoutMs) {
      return { taskId, outcome: 'stale', attempt: priorAttempts, slotReleased: false };
    }

    // The deadline passed but the attempt has not been proven stopped: it is
    // still running, so its slot is not handed back, it is not requeued, and no
    // retry is spent on it. The marker is written once; a later sweep that finds
    // the same state repeats no evidence and no writes.
    if (termination === 'unconfirmed') {
      const reason = `Assignment exceeded ${Math.round(this.timeoutMs / 60000)} minutes and its turn is not confirmed stopped — keep working or stop it directly; no retry is issued while it may still run`;
      const marker = this.db
        .prepare(`
        UPDATE org_tasks SET run_error = 'turn_stop_unconfirmed', blocker_reason = ?, updated_at = ?
        WHERE id = ? AND run_state = 'running' AND (run_error IS NULL OR run_error <> 'turn_stop_unconfirmed')
      `)
        .run(reason, now, taskId);
      if (marker.changes > 0) {
        this.recordTimeoutEvidence(taskId, now, 'timeout_unconfirmed', 'timeout-sweeper', reason);
        logger.warn(`[OrgTaskTimeoutService] Assignment ${taskId} timed out with an unconfirmed turn; slot retained`);
      }
      return { taskId, outcome: 'blocked_unconfirmed', attempt: priorAttempts, slotReleased: false, reason };
    }

    const attempt = priorAttempts + 1;
    const minutes = Math.round(this.timeoutMs / 60000);
    const mayAutoRetry = !sideEffectsPossible && priorAttempts < MAX_AUTOMATIC_RETRIES;
    const runError = `timed_out_after_${minutes}m`;
    const reason = mayAutoRetry
      ? `Assignment timed out after ${minutes} minutes; safely retryable, requeued automatically`
      : sideEffectsPossible
        ? `Assignment timed out after ${minutes} minutes; the attempt may have changed files — deliberate retry required`
        : `Assignment timed out after ${minutes} minutes; automatic retry budget (${MAX_AUTOMATIC_RETRIES}) already used`;

    const update = mayAutoRetry
      ? this.db
          .prepare(`
          UPDATE org_tasks
          SET run_state = 'queued', run_started_at = NULL, run_ended_at = ?, run_error = ?,
              concurrency_slot = NULL, status = 'planned', blocker_reason = NULL, updated_at = ?
          WHERE id = ? AND run_state = 'running'
        `)
          .run(now, runError, now, taskId)
      : this.db
          .prepare(`
          UPDATE org_tasks
          SET run_state = 'blocked', run_ended_at = ?, run_error = ?,
              concurrency_slot = NULL, status = 'blocked', blocker_reason = ?, updated_at = ?
          WHERE id = ? AND run_state = 'running'
        `)
          .run(now, runError, reason, now, taskId);

    if (update.changes === 0) {
      // Someone else finished the assignment between the read and the write.
      return { taskId, outcome: 'stale', attempt: priorAttempts, slotReleased: false };
    }

    const slotReleased = this.releaseAssignmentSlot(row);
    this.recordTimeoutEvidence(taskId, now, 'timeout', 'timeout-sweeper', reason);

    const outcome: TimeoutOutcome = mayAutoRetry ? 'requeued' : 'blocked_for_retry';
    logger.info(`[OrgTaskTimeoutService] Assignment ${taskId} timed out: ${outcome} (attempt ${attempt})`);
    return { taskId, outcome, attempt, slotReleased, reason };
  }

  /**
   * Deliberate retry for an assignment parked by the timeout handler (or a
   * failed run). Operator-initiated retries are not capped, but every one is
   * recorded so the history stays complete.
   */
  retryAssignment(taskId: string, options: { actorId?: string; now?: number } = {}): TimeoutHandlingResult {
    const now = options.now ?? Date.now();
    const row = this.getTaskRow(taskId);
    if (!row) {
      return { taskId, outcome: 'not_found', attempt: 0, slotReleased: false };
    }

    const priorAttempts = this.getTimedOutAttemptCount(taskId);
    if (row.run_state === 'running' || row.run_state === 'queued') {
      return { taskId, outcome: 'stale', attempt: priorAttempts, slotReleased: false };
    }
    if (row.run_state !== 'blocked' && row.run_state !== 'failed') {
      return { taskId, outcome: 'stale', attempt: priorAttempts, slotReleased: false };
    }

    const actor = options.actorId ?? 'operator';
    const update = this.db
      .prepare(`
      UPDATE org_tasks
      SET run_state = 'queued', run_started_at = NULL, run_ended_at = NULL, run_error = NULL,
          concurrency_slot = NULL, status = 'planned', blocker_reason = NULL, updated_at = ?
      WHERE id = ? AND run_state IN ('blocked', 'failed')
    `)
      .run(now, taskId);

    if (update.changes === 0) {
      return { taskId, outcome: 'stale', attempt: priorAttempts, slotReleased: false };
    }

    const slotReleased = this.releaseAssignmentSlot(row);
    this.recordTimeoutEvidence(taskId, now, 'timeout_retry', actor, 'Deliberate retry of a timed-out assignment');
    logger.info(`[OrgTaskTimeoutService] Assignment ${taskId} deliberately requeued by ${actor}`);
    return { taskId, outcome: 'requeued', attempt: priorAttempts, slotReleased };
  }

  /** Timed-out attempts recorded for the assignment (the retry budget's counter). */
  getTimedOutAttemptCount(taskId: string): number {
    const row = this.db
      .prepare(`SELECT COUNT(*) AS count FROM org_task_cancellations WHERE task_id = ? AND result = 'timeout'`)
      .get(taskId) as { count: number } | undefined;
    return row?.count ?? 0;
  }

  private getTaskRow(taskId: string): TaskRow | undefined {
    return this.db
      .prepare(`
      SELECT id, team_id, conversation_id, status, run_state, run_started_at, concurrency_slot
      FROM org_tasks
      WHERE id = ?
    `)
      .get(taskId) as TaskRow | undefined;
  }

  private releaseAssignmentSlot(row: TaskRow): boolean {
    if (!row.team_id) return false;
    let released = this.concurrency.releaseSlot(row.team_id, row.id);
    if (!released && row.concurrency_slot !== null) {
      released = this.concurrency.forceReleaseSlot(row.team_id, row.concurrency_slot);
    }
    return released;
  }

  private recordTimeoutEvidence(
    taskId: string,
    now: number,
    result: 'timeout' | 'timeout_retry' | 'timeout_unconfirmed',
    requestedBy: string,
    reason: string
  ): void {
    this.db
      .prepare(`
      INSERT INTO org_task_cancellations (id, task_id, requested_by, requested_at, reason, processed_at, status, result)
      VALUES (?, ?, ?, ?, ?, ?, 'completed', ?)
    `)
      .run(`timeout-${randomUUID()}`, taskId, requestedBy, now, reason, now, result);
  }
}
