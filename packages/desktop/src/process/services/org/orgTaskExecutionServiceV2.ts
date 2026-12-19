/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Phase 3: Integrated Task Execution Service (SQLite-backed)
 * Wires concurrency, cancellation, folder boundary, and state machine into real execution path
 */

import type { ISqliteDriver } from '../database/drivers/ISqliteDriver';
import type { OrgRoutingContract } from '@/common/types/routing/routingContract';
import type { OrgTaskStatus } from '@/types/orgTasks';
import { OrgTaskConcurrencyService } from './orgTaskConcurrencyService';
import { OrgTaskCancellationService } from './orgTaskCancellationService';
import { backendEnforcesFolderBoundary, OrgFolderBoundaryService } from './orgFolderBoundaryService';
import { stopTaskRun, TASK_RUN_STOP_TIMEOUT_MS } from './orgExecutionEngine';
import { resolveAttemptTurn } from './orgTimeoutRuntime';
import { cancelCoreTurn } from './orgPermissionBroker';
import { verifyTurnTerminated } from './orgDispatchReconciliation';
import { OrgTaskStateMachine } from './orgTaskStateMachine';
import { createLogger } from '@/common/utils/logger';

const logger = createLogger('orgTaskExecutionServiceV2');

export type ExecutionContext = {
  taskId: string;
  teamId: string;
  folderPath?: string;
  routingContract?: OrgRoutingContract;
  actorId?: string;
};

export type ExecutionResult = {
  success: boolean;
  state?: 'queued' | 'running' | 'blocked' | 'failed' | 'cancelled' | 'completed';
  concurrencySlot?: number;
  error?: string;
};

export class OrgTaskExecutionServiceV2 {
  private db: ISqliteDriver;
  private concurrencyService: OrgTaskConcurrencyService;
  private cancellationService: OrgTaskCancellationService;
  private folderBoundaryService: OrgFolderBoundaryService;
  private stateMachine: OrgTaskStateMachine;

  constructor(db: ISqliteDriver) {
    this.db = db;
    this.concurrencyService = new OrgTaskConcurrencyService(db);
    this.cancellationService = new OrgTaskCancellationService(db);
    this.folderBoundaryService = new OrgFolderBoundaryService(db);
    this.stateMachine = new OrgTaskStateMachine(db);
  }

  /**
   * Validate and prepare a task for execution
   * Checks: folder boundary, concurrency, cancellation, routing contract
   */
  async prepareExecution(context: ExecutionContext): Promise<ExecutionResult> {
    const { taskId, teamId, folderPath } = context;

    // 1. Every team task must resolve to a persisted authorized folder, even
    // when the caller omits folderPath. Validate before acquiring a slot.
    const boundary = await this.folderBoundaryService.getBoundary(teamId);
    const executionFolder = folderPath ?? boundary?.rootPath;
    if (!executionFolder) {
      return {
        success: false,
        state: 'blocked',
        error: `No folder boundary is configured for team ${teamId}.`,
      };
    }
    const boundaryCheck = await this.folderBoundaryService.validatePath(teamId, executionFolder);
    if (!boundaryCheck.valid) {
      logger.warn(
        `[OrgTaskExecutionServiceV2] Folder boundary check failed for task ${taskId}: ${boundaryCheck.reason}`
      );
      return { success: false, state: 'blocked', error: boundaryCheck.reason };
    }

    // 2. Check for pending cancellation
    if (this.cancellationService.hasPendingCancellation(taskId)) {
      logger.warn(`[OrgTaskExecutionServiceV2] Task ${taskId} has pending cancellation`);
      return { success: false, state: 'cancelled', error: 'Task has pending cancellation request' };
    }

    // 3. Check concurrency: the team's slots and the task tree's own budget, so a
    // single tree cannot fill every slot of the teams it spans.
    if (!this.concurrencyService.hasAvailableSlot(teamId)) {
      logger.warn(`[OrgTaskExecutionServiceV2] No concurrency slots available for team ${teamId}`);
      return { success: false, state: 'queued', error: 'No concurrency slots available' };
    }
    if (!this.concurrencyService.hasTreeCapacity(taskId)) {
      const limit = this.concurrencyService.getTreeMaxConcurrency();
      logger.warn(
        `[OrgTaskExecutionServiceV2] Task tree of ${taskId} is at its concurrency limit (${limit}); ${this.concurrencyService.countRunningInTree(taskId)} running`
      );
      return {
        success: false,
        state: 'queued',
        error: `Task tree is at its concurrency limit (${limit} running)`,
      };
    }

    // 4. Acquire concurrency slot
    const slot = this.concurrencyService.acquireSlot(teamId, taskId);
    if (slot === null) {
      return { success: false, state: 'queued', error: 'Failed to acquire concurrency slot' };
    }

    // 5. Update task with folder_path and team_id if provided
    const updates: Partial<{
      folder_path: string;
      team_id: string;
      concurrency_slot: number;
      updated_at: number;
    }> = {
      concurrency_slot: slot,
      updated_at: Date.now(),
    };

    updates.folder_path = executionFolder;
    if (teamId) {
      updates.team_id = teamId;
    }

    this.db
      .prepare(`
      UPDATE org_tasks SET
        folder_path = COALESCE(?, folder_path),
        team_id = COALESCE(?, team_id),
        concurrency_slot = ?,
        updated_at = ?
      WHERE id = ?
    `)
      .run(updates.folder_path ?? null, updates.team_id ?? null, updates.concurrency_slot, updates.updated_at, taskId);

    // 6. Transition state machine to running
    const transition = this.stateMachine.transition(taskId, 'running', context.actorId);
    if (!transition.success) {
      // Release slot on failure
      this.concurrencyService.releaseSlot(teamId, taskId);
      return { success: false, error: transition.error };
    }

    logger.info(`[OrgTaskExecutionServiceV2] Task ${taskId} prepared for execution (slot ${slot})`);
    return { success: true, state: 'running', concurrencySlot: slot };
  }

  /**
   * Complete task execution successfully
   */
  async completeExecution(taskId: string, teamId: string, actorId?: string): Promise<ExecutionResult> {
    // Release concurrency slot
    this.concurrencyService.releaseSlot(teamId, taskId);

    // Transition to completed
    const transition = this.stateMachine.transition(taskId, 'completed', actorId);
    if (!transition.success) {
      return { success: false, error: transition.error };
    }

    logger.info(`[OrgTaskExecutionServiceV2] Task ${taskId} completed`);
    return { success: true, state: 'completed' };
  }

  /**
   * Fail task execution
   */
  async failExecution(taskId: string, teamId: string, error: string, actorId?: string): Promise<ExecutionResult> {
    // Release concurrency slot
    this.concurrencyService.releaseSlot(teamId, taskId);

    // Transition to failed
    const transition = this.stateMachine.transition(taskId, 'failed', actorId, error);
    if (!transition.success) {
      return { success: false, error: transition.error };
    }

    logger.info(`[OrgTaskExecutionServiceV2] Task ${taskId} failed: ${error}`);
    return { success: true, state: 'failed' };
  }

  /** Backend conversation a task's work ran in, when it dispatched a turn. */
  private taskConversationId(taskId: string): string | null {
    const row = this.db.prepare('SELECT conversation_id FROM org_tasks WHERE id = ?').get(taskId) as
      | { conversation_id: string | null }
      | undefined;
    return row?.conversation_id ?? null;
  }

  /**
   * Cancel task execution
   */
  async cancelExecution(
    taskId: string,
    teamId: string,
    reason: string,
    actorId?: string,
    stopTimeoutMs?: number
  ): Promise<ExecutionResult> {
    // A task that dispatched a turn is stopped for real: abort the in-process
    // run, ask the backend to cancel the turn, and then require backend evidence
    // that it stopped. The abort alone proves nothing — the core turn can
    // outlive it and the cancel call is fire-and-forget — so anything short of
    // confirmed termination leaves the task running with its concurrency slot.
    // The turn is named because a live attempt's conversation is in its run
    // checkpoint, and a cancellation that does not name the turn is ignored.
    const { conversationId, turnId } = await resolveAttemptTurn(taskId, this.taskConversationId(taskId));
    let terminated = (await stopTaskRun(taskId, stopTimeoutMs)) === 'exited';
    if (conversationId) {
      await cancelCoreTurn(conversationId, turnId ?? undefined);
      terminated =
        (await verifyTurnTerminated(conversationId, stopTimeoutMs ?? TASK_RUN_STOP_TIMEOUT_MS)) === 'terminated';
    }
    if (!terminated) {
      this.cancellationService.requestCancellation(taskId, actorId ?? 'system', reason);
      logger.warn(`[OrgTaskExecutionServiceV2] Stop of task ${taskId} is not confirmed; keeping its slot`);
      return {
        success: false,
        state: 'running',
        error:
          'Turn stop could not be confirmed; the task keeps its concurrency slot and its cancellation request stays open',
      };
    }

    // A descendant with a live executor run is stopped the same way the root
    // was: abort the run, ask the backend to cancel its turn, and require the
    // same evidence. Marking it cancelled in storage while its executor is
    // still running would hand back its slot on a lie, so a descendant whose
    // stop is not confirmed stays live with its own cancellation request open
    // and is left out of the tree cancel below.
    const heldBack = new Set<string>();
    for (const descendantId of this.cancellationService.activeTreeIds(taskId)) {
      if (descendantId === taskId) continue;
      const descendantTurn = await resolveAttemptTurn(descendantId, this.taskConversationId(descendantId));
      let descendantTerminated = (await stopTaskRun(descendantId, stopTimeoutMs)) === 'exited';
      if (descendantTurn.conversationId) {
        await cancelCoreTurn(descendantTurn.conversationId, descendantTurn.turnId ?? undefined);
        descendantTerminated =
          (await verifyTurnTerminated(descendantTurn.conversationId, stopTimeoutMs ?? TASK_RUN_STOP_TIMEOUT_MS)) ===
          'terminated';
      }
      if (!descendantTerminated) {
        this.cancellationService.requestCancellation(descendantId, actorId ?? 'system', reason);
        heldBack.add(descendantId);
        logger.warn(
          `[OrgTaskExecutionServiceV2] Stop of descendant task ${descendantId} is not confirmed; keeping its slot`
        );
      }
    }

    // Cancelling a task cancels the work that can no longer start because of it:
    // the tree walk passes through terminal tasks to stop active work beneath
    // them, and the ids it returns are the ones storage holds as cancelled.
    const cancelled = this.cancellationService.cancelTaskTree(taskId, actorId ?? 'system', reason, heldBack);
    // The call succeeded when the walk settled at least one task: a repeat
    // cancellation of an already cancelled root still cancels its descendants.
    if (cancelled.length === 0) {
      return { success: false, error: 'Task is not in a state that can be cancelled' };
    }

    logger.info(`[OrgTaskExecutionServiceV2] Task ${taskId} cancelled: ${reason}`);
    return { success: true, state: 'cancelled' };
  }

  /**
   * Block task execution (e.g., waiting for review)
   */
  async blockExecution(taskId: string, teamId: string, reason: string, actorId?: string): Promise<ExecutionResult> {
    // Release concurrency slot when blocked
    this.concurrencyService.releaseSlot(teamId, taskId);

    // Transition to blocked
    const transition = this.stateMachine.transition(taskId, 'blocked', actorId, reason);
    if (!transition.success) {
      return { success: false, error: transition.error };
    }

    logger.info(`[OrgTaskExecutionServiceV2] Task ${taskId} blocked: ${reason}`);
    return { success: true, state: 'blocked' };
  }

  /**
   * Unblock and re-queue task
   */
  async unblockExecution(taskId: string, teamId: string, actorId?: string): Promise<ExecutionResult> {
    // Check concurrency before unblocking
    if (!this.concurrencyService.hasAvailableSlot(teamId)) {
      return { success: false, state: 'blocked', error: 'No concurrency slots available to unblock' };
    }

    // Transition to queued
    const transition = this.stateMachine.transition(taskId, 'queued', actorId);
    if (!transition.success) {
      return { success: false, error: transition.error };
    }

    logger.info(`[OrgTaskExecutionServiceV2] Task ${taskId} unblocked and re-queued`);
    return { success: true, state: 'queued' };
  }

  /**
   * Get execution status for a task
   */
  getExecutionStatus(taskId: string): {
    state: 'queued' | 'running' | 'blocked' | 'failed' | 'cancelled' | 'completed' | null;
    concurrencySlot: number | null;
    folderPath: string | null;
    teamId: string | null;
    cancellationPending: boolean;
  } {
    const task = this.db
      .prepare(`
      SELECT run_state, concurrency_slot, folder_path, team_id, status
      FROM org_tasks WHERE id = ?
    `)
      .get(taskId) as
      | {
          run_state: string | null;
          concurrency_slot: number | null;
          folder_path: string | null;
          team_id: string | null;
          status: OrgTaskStatus;
        }
      | undefined;

    if (!task) {
      return { state: null, concurrencySlot: null, folderPath: null, teamId: null, cancellationPending: false };
    }

    const cancellationPending = this.cancellationService.hasPendingCancellation(taskId);

    return {
      state:
        (task.run_state as 'queued' | 'running' | 'blocked' | 'failed' | 'cancelled' | 'completed') ??
        this.stateMachine.getState(taskId),
      concurrencySlot: task.concurrency_slot,
      folderPath: task.folder_path,
      teamId: task.team_id,
      cancellationPending,
    };
  }

  /**
   * Check if a backend can enforce folder boundaries
   * Returns the boundary status for UI display
   */
  async getBackendBoundaryStatus(
    teamId: string,
    backendId: string
  ): Promise<{
    canEnforce: boolean;
    reason?: string;
    boundaries: { path: string; allowed: boolean }[];
  }> {
    const boundary = await this.folderBoundaryService.getBoundary(teamId);
    return {
      canEnforce: backendEnforcesFolderBoundary(backendId),
      reason: boundary
        ? `Backend "${backendId}" does not provide a verified team-folder sandbox.`
        : 'No folder boundary is configured for this team.',
      boundaries: boundary ? [{ path: boundary.rootPath, allowed: true }] : [],
    };
  }

  /**
   * Set folder boundary for a team (admin operation)
   */
  async setTeamFolderBoundary(teamId: string, path: string, allowed: boolean): Promise<void> {
    if (allowed) {
      await this.folderBoundaryService.setBoundary(teamId, path);
    } else {
      const current = await this.folderBoundaryService.getBoundary(teamId);
      if (current?.rootPath === path) await this.folderBoundaryService.removeBoundary(teamId);
    }
  }

  /**
   * Set max concurrency for a team (admin operation)
   */
  setTeamMaxConcurrency(teamId: string, maxConcurrency: number): void {
    this.concurrencyService.setMaxConcurrency(teamId, maxConcurrency);
    this.concurrencyService.initializeSlots(teamId, maxConcurrency);
  }

  /**
   * Get concurrency status for a team
   */
  getTeamConcurrencyStatus(teamId: string) {
    return this.concurrencyService.getStatus(teamId);
  }

  /**
   * Get cancellation history for a task
   */
  getCancellationHistory(taskId: string) {
    return this.cancellationService.getCancellationHistory(taskId);
  }
}

// Export singleton factory
let executionServiceInstance: OrgTaskExecutionServiceV2 | null = null;

export function getOrgTaskExecutionServiceV2(db: ISqliteDriver): OrgTaskExecutionServiceV2 {
  if (!executionServiceInstance) {
    executionServiceInstance = new OrgTaskExecutionServiceV2(db);
  }
  return executionServiceInstance;
}
