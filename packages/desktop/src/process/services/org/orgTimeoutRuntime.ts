/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Phase 3: production driver for assignment timeouts.
 *
 * `OrgTaskTimeoutService` decides what a timed-out attempt deserves; this module
 * is what proves the facts it decides on first. The attempt is stopped for real
 * (in-process run unwound, then the backend turn cancelled) and the backend is
 * asked whether the turn actually ended — an abort or a status column proves
 * nothing. Retries are only offered to attempts with no durable trace of a side
 * effect. Anything inconclusive stays with the attempt: it keeps its slot and is
 * left for an operator.
 */

import fs from 'node:fs';
import { createLogger } from '@/common/utils/logger';
import type { ISqliteDriver } from '../database/drivers/ISqliteDriver';
import { getAuditLogPath, readAuditLog } from './orgAuditLog';
import { cancelCoreTurn } from './orgPermissionBroker';
import { verifyTurnTerminated } from './orgDispatchReconciliation';
import { stopTaskRun, TASK_RUN_STOP_TIMEOUT_MS } from './orgExecutionEngine';
import { orgRunManager } from './orgRunManager';
import { getMasterRoot } from './orgScope';
import { orgStorageService } from './orgStorageService';
import { scanFolderCompact, type CompactFolderNode } from './scanFolder';
import {
  DEFAULT_ASSIGNMENT_TIMEOUT_MS,
  OrgTaskTimeoutService,
  type AttemptTermination,
  type TimedOutAssignment,
  type TimeoutHandlingResult,
} from './orgTaskTimeoutService';

const logger = createLogger('orgTimeoutRuntime');

/** Operator override (seconds) for the wall-clock assignment deadline. */
export const ASSIGNMENT_TIMEOUT_KEY = 'aionui:org-assignment-timeout-seconds';
/** Filesystem timestamps round to the second; treat anything this close as the attempt's. */
const SIDE_EFFECT_CLOCK_SLACK_MS = 2_000;

/** The assignment deadline in force, from the operator override or the 30-minute default. */
export function readAssignmentTimeoutMs(db: ISqliteDriver): number {
  const row = db.prepare('SELECT value FROM org_state WHERE key = ?').get(ASSIGNMENT_TIMEOUT_KEY) as
    | { value: string }
    | undefined;
  const seconds = Number(row?.value);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : DEFAULT_ASSIGNMENT_TIMEOUT_MS;
}

export type AttemptTurn = { conversationId: string | null; turnId: string | null };

/**
 * Conversation and turn of a task's live attempt. The task row only gains a
 * conversation once the run has finished, so a live attempt is looked up in its
 * run's durable checkpoint instead — that checkpoint is what survives a restart
 * mid-attempt. The turn id matters as much as the conversation: a real AionCore
 * ignores a cancellation that does not name the turn (see
 * `phase3-cancellation-probe.integration.test.ts`), so a stop request without it
 * leaves the turn running and no stop can ever be confirmed.
 */
export async function resolveAttemptTurn(taskId: string, knownConversationId?: string | null): Promise<AttemptTurn> {
  const run = await orgRunManager.getRun(`run-${taskId}`).catch((): null => null);
  let payload: unknown = run?.resultPayload;
  if (typeof payload === 'string') {
    try {
      payload = JSON.parse(payload);
    } catch {
      payload = undefined;
    }
  }
  const checkpoint = payload as { conversationId?: unknown; turnId?: unknown } | undefined;
  const fromCheckpoint =
    typeof checkpoint?.conversationId === 'string' && checkpoint.conversationId ? checkpoint.conversationId : null;
  const turnId = typeof checkpoint?.turnId === 'string' && checkpoint.turnId ? checkpoint.turnId : null;
  return { conversationId: knownConversationId ?? fromCheckpoint, turnId };
}

/**
 * Stop the attempt and report what could be proven about its executor. Both the
 * in-process run and the backend turn have to be gone for `confirmed`: a run that
 * did not unwind may still be executing code, and a backend that cannot be
 * reached is not evidence that its turn ended.
 */
export async function confirmTimedOutAttemptStopped(assignment: TimedOutAssignment): Promise<AttemptTermination> {
  const { conversationId, turnId } = await resolveAttemptTurn(assignment.taskId, assignment.conversationId);
  const unwound = (await stopTaskRun(assignment.taskId)) === 'exited';
  if (!conversationId) {
    // Nothing was ever dispatched for the attempt, so the in-process run is the
    // only executor there could be.
    return unwound ? 'confirmed' : 'unconfirmed';
  }
  await cancelCoreTurn(conversationId, turnId ?? undefined);
  const evidence = await verifyTurnTerminated(conversationId, TASK_RUN_STOP_TIMEOUT_MS);
  if (unwound && evidence === 'terminated') return 'confirmed';
  logger.warn(
    `[orgTimeoutRuntime] Stop of task ${assignment.taskId} is unproven (run unwound: ${unwound}, backend: ${evidence}) — its slot is retained`
  );
  return 'unconfirmed';
}

function newestModified(node: CompactFolderNode | undefined): number | null {
  if (!node) return null;
  let newest = node.lastModified ?? null;
  for (const child of node.children ?? []) {
    const childNewest = newestModified(child);
    if (childNewest !== null && (newest === null || childNewest > newest)) newest = childNewest;
  }
  return newest;
}

/**
 * Whether the attempt left durable traces that make a redo unsafe: its audit
 * ledger recorded a command or a file change, or its folder changed since the
 * attempt started. Every inconclusive answer (no project, no folder, unreadable
 * ledger, truncated scan) counts as a possible side effect, so the automatic
 * retry is withheld.
 */
export async function attemptMayHaveSideEffects(
  assignment: TimedOutAssignment,
  masterRoot: string | null
): Promise<boolean> {
  if (!masterRoot || !assignment.projectId || !assignment.folderPath) return true;
  const since = assignment.runStartedAt - SIDE_EFFECT_CLOCK_SLACK_MS;

  const auditPath = getAuditLogPath(masterRoot, assignment.projectId);
  const entries = readAuditLog(masterRoot, assignment.projectId);
  if (entries.length === 0 && fs.existsSync(auditPath)) return true;
  if (entries.some((entry) => (entry.kind === 'command' || entry.kind === 'file_change') && entry.timestamp >= since)) {
    return true;
  }

  const scan = await scanFolderCompact(assignment.folderPath, {
    allowedScope: assignment.folderPath,
    depth: 3,
    maxEntries: 500,
  });
  if (!scan.success || scan.truncated) return true;
  const newest = newestModified(scan.tree);
  return newest !== null && newest >= since;
}

/**
 * One pass of the production deadline: stop and verify each timed-out attempt
 * before the timeout service is allowed to requeue, park or release it.
 */
export async function runOrgAssignmentTimeoutSweep(now: number = Date.now()): Promise<TimeoutHandlingResult[]> {
  const db = await orgStorageService.getDriver();
  const service = new OrgTaskTimeoutService(db, { timeoutMs: readAssignmentTimeoutMs(db) });
  const timedOut = service.findTimedOutAssignments(now);
  if (timedOut.length === 0) return [];

  const masterRoot = await getMasterRoot().catch((): null => null);
  const results: TimeoutHandlingResult[] = [];
  for (const assignment of timedOut) {
    const termination = await confirmTimedOutAttemptStopped(assignment);
    results.push(
      service.handleTimedOutAssignment(assignment.taskId, {
        now,
        termination,
        // Nothing is scanned while the attempt may still be writing.
        sideEffectsPossible:
          termination === 'confirmed' ? await attemptMayHaveSideEffects(assignment, masterRoot) : true,
      })
    );
  }
  logger.info(
    `[orgTimeoutRuntime] ${results.length} timed-out assignment(s): ${results.map((r) => `${r.taskId}=${r.outcome}`).join(', ')}`
  );
  return results;
}
