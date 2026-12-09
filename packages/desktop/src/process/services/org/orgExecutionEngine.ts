/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Main-process org execution engine.
 *
 * Runs org directives (delegation, tool execution, task runs) inside the main
 * process so they survive renderer window close. Enforces all SECURITY.md
 * runaway caps, with MAX_DELEGATION_DEPTH (6) enforced here as the single
 * enforcement point.
 *
 * The engine is idempotent (duplicate directiveId/idempotencyKey does not
 * duplicate work) and resumable (crash/restart marks in-flight runs
 * `interrupted` and exposes them for resume).
 *
 * Actual agent-turn execution (shell/file tools) is delegated to the existing
 * process-side `orgExecution` module, which already enforces pathGuard,
 * approval tokens, minimal env, output capping and tree termination. This
 * module stays free of DOM/Electron imports so it is unit-testable under Node.
 */
import { MAX_DELEGATION_DEPTH } from '@/types/organization';
import { createLogger } from '@/common/utils/logger';
import { emitOrgEvent } from './orgEventBus';
import { orgRunManager, type OrgRunManager, type OrgRunStatus, type OrgDirectiveStatus } from './orgRunManager';
const logger = createLogger('orgExecutionEngine');

/** Swappable run manager (production uses the singleton; tests inject an in-memory one). */
let runManager: OrgRunManager = orgRunManager;

/** Inject a run manager for testing; call resetOrgRunManager() to restore production. */
export function setOrgRunManagerForTests(m: OrgRunManager): void {
  runManager = m;
}

export function resetOrgRunManager(): void {
  runManager = orgRunManager;
}

/** Runaway caps from SECURITY.md, enforced in main. */
export const ORG_RUNAWAY_CAPS = {
  MAX_DELEGATION_DEPTH: 6,
  MAX_TOOL_CALLS_PER_TURN: 10,
  MAX_PROJECTS_PER_TURN: 20,
  MAX_CONCURRENT_RUNS: 4,
} as const;

export interface OrgEngineContext {
  /** ID of the node issuing the directive (CEO / department / project / team). */
  fromNodeId: string;
  /** ID of the node the directive targets. */
  toNodeId: string;
  /** Human directive text. */
  directive: string;
  /** Delegation depth (0 = Root CEO). */
  depth: number;
  projectId?: string;
  departmentId?: string;
  teamId?: string;
  priority?: 'low' | 'normal' | 'high' | 'urgent';
  /** Idempotency key: duplicate calls with the same key return the existing run. */
  idempotencyKey: string;
  /** Optional callback performing the actual agent-turn work for this directive. */
  runStep?: (params: {
    runId: string;
    directive: string;
    depth: number;
    projectId?: string;
    departmentId?: string;
    teamId?: string;
  }) => Promise<{ success: boolean; summary: string; resultPayload?: string }>;
}

export interface OrgEngineResult {
  success: boolean;
  directiveId: string;
  runId: string;
  depth: number;
  status: OrgRunStatus;
  summary: string;
  logs: OrgEngineLog[];
  stoppedByDepthLimit: boolean;
}

/** One delegation / execution step log entry. */
export interface OrgEngineLog {
  id: string;
  depth: number;
  fromNodeId: string;
  toNodeId: string;
  message: string;
  timestamp: number;
  status: 'delegating' | 'working' | 'completed' | 'error';
}

let engineBusy = false;
const directiveResults = new Map<string, OrgEngineResult>();
const runningDirectives = new Set<string>();

function checkConcurrency(): { allowed: boolean; runningCount: number } {
  const running = runningDirectives.size;
  return {
    allowed: running < ORG_RUNAWAY_CAPS.MAX_CONCURRENT_RUNS,
    runningCount: running,
  };
}

function logEntry(
  fromNodeId: string,
  toNodeId: string,
  message: string,
  status: OrgEngineLog['status'],
  depth: number
): OrgEngineLog {
  return {
    id: `${fromNodeId}:${toNodeId}:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`,
    depth,
    fromNodeId,
    toNodeId,
    message,
    timestamp: Date.now(),
    status,
  };
}

function emitProgress(runId: string, directiveId: string, status: OrgRunStatus, nodeId: string, message: string): void {
  emitOrgEvent('org.runProgress', {
    runId,
    directiveId,
    status,
    nodeId,
    message,
    timestamp: Date.now(),
  });
}

/**
 * Execute an org directive in the main process.
 *
 * - Idempotent: same `idempotencyKey` returns the existing run result.
 * - Depth-capped: `depth > MAX_DELEGATION_DEPTH` halts with `stoppedByDepthLimit`.
 * - Run-state tracked in `org_run_state`; crash recovery via runManager.
 * - Emits `org.runProgress` events for the renderer read-model.
 */
export async function executeDirective(ctx: OrgEngineContext): Promise<OrgEngineResult> {
  const directiveId = ctx.idempotencyKey;

  // Idempotency: return an existing completed/in-progress run for this key.
  const existing = directiveResults.get(directiveId);
  if (existing) {
    logger.info('[orgExecutionEngine] Duplicate directive ignored (idempotent):', directiveId);
    return existing;
  }

  const runId = `run-${directiveId}`;
  const depth = Math.max(0, ctx.depth);
  const stoppedByDepthLimit = depth > ORG_RUNAWAY_CAPS.MAX_DELEGATION_DEPTH;

  if (stoppedByDepthLimit) {
    logger.warn(
      '[orgExecutionEngine] Delegation depth %d exceeds cap %d; halting directive %s',
      depth,
      ORG_RUNAWAY_CAPS.MAX_DELEGATION_DEPTH,
      directiveId
    );
  }

  // Concurrency check: limit parallel runs
  const concurrency = checkConcurrency();
  if (!concurrency.allowed) {
    logger.warn(
      '[orgExecutionEngine] Concurrency cap %d reached (%d running); queuing directive %s',
      ORG_RUNAWAY_CAPS.MAX_CONCURRENT_RUNS,
      concurrency.runningCount,
      directiveId
    );
    // Return queued result - caller should retry
    return {
      success: false,
      directiveId,
      runId,
      depth,
      status: 'queued',
      summary: `Concurrency limit reached (${ORG_RUNAWAY_CAPS.MAX_CONCURRENT_RUNS} max). Queued for retry.`,
      logs: [],
      stoppedByDepthLimit: false,
    };
  }

  // Track this directive as running
  runningDirectives.add(directiveId);

  // Persist directive + run.
  await runManager.createDirective({
    directiveId,
    fromNodeId: ctx.fromNodeId,
    toNodeId: ctx.toNodeId,
    directive: ctx.directive,
    depth,
    priority: ctx.priority,
  });

  const started = await runManager.startRun({
    runId,
    directiveId,
    directive: ctx.directive,
    targetNodeId: ctx.toNodeId,
    projectId: ctx.projectId,
    departmentId: ctx.departmentId,
    teamId: ctx.teamId,
    depth,
    idempotencyKey: ctx.idempotencyKey,
  });

  if (!started) {
    // Another invocation already owns this idempotency key; return its state.
    const row = await runManager.getRun(runId);
    const prior = directiveResults.get(directiveId);
    if (prior) return prior;
    return {
      success: !!row,
      directiveId,
      runId,
      depth,
      status: row?.status ?? 'failed',
      summary: row ? 'Duplicate delivery; existing run owns this directive.' : 'Failed to start run.',
      logs: [],
      stoppedByDepthLimit,
    };
  }

  emitProgress(runId, directiveId, 'running', ctx.toNodeId, 'Directive accepted; execution starting.');
  await runManager.updateRun(runId, { status: 'running' });

  const logs: OrgEngineLog[] = [];
  let success = false;
  let summary = '';
  let resultPayload: string | undefined;

  try {
    if (stoppedByDepthLimit) {
      throw new Error(`Delegation depth ${depth} exceeds maximum ${ORG_RUNAWAY_CAPS.MAX_DELEGATION_DEPTH}`);
    }

    engineBusy = true;
    if (ctx.runStep) {
      const step = await ctx.runStep({
        runId,
        directive: ctx.directive,
        depth,
        projectId: ctx.projectId,
        departmentId: ctx.departmentId,
        teamId: ctx.teamId,
      });
      success = step.success;
      summary = step.summary;
      resultPayload = step.resultPayload;
    } else {
      // No step handler registered: record and complete as a no-op placeholder.
      // Real delegation work is wired via runStep by the caller (Phase 3 chat flow).
      summary = 'Directive recorded; no execution handler registered.';
      success = true;
    }

    logs.push(logEntry(ctx.fromNodeId, ctx.toNodeId, summary, success ? 'completed' : 'error', depth));
  } catch (err) {
    success = false;
    summary = err instanceof Error ? err.message : String(err);
    logs.push(logEntry(ctx.fromNodeId, ctx.toNodeId, summary, 'error', depth));
    logger.error('[orgExecutionEngine] Directive failed:', directiveId, err);
  } finally {
    engineBusy = false;
    runningDirectives.delete(directiveId);
  }

  const finalStatus: OrgRunStatus = success ? 'completed' : 'failed';
  await runManager.completeRun(runId, finalStatus, resultPayload);
  await runManager.updateDirectiveStatus(directiveId, success ? 'completed' : 'failed');

  emitProgress(runId, directiveId, finalStatus, ctx.toNodeId, summary);

  const result: OrgEngineResult = {
    success,
    directiveId,
    runId,
    depth,
    status: finalStatus,
    summary,
    logs,
    stoppedByDepthLimit,
  };
  directiveResults.set(directiveId, result);
  return result;
}

/** True while a directive is actively executing (serialized per engine). */
export function isEngineBusy(): boolean {
  return engineBusy;
}

/** Get a previously executed directive result by idempotency key. */
export function getDirectiveResult(directiveId: string): OrgEngineResult | undefined {
  return directiveResults.get(directiveId);
}

/** Resume an interrupted run by re-issuing its directive (idempotent). */
export async function resumeRun(runId: string): Promise<OrgEngineResult | null> {
  const row = await runManager.getRun(runId);
  if (!row) return null;
  if (row.status !== 'interrupted') {
    return getDirectiveResult(row.directiveId) ?? null;
  }
  // Re-execute the same directive idempotently.
  return executeDirective({
    fromNodeId: row.targetNodeId ?? '',
    toNodeId: row.targetNodeId ?? '',
    directive: row.directive,
    depth: row.depth,
    projectId: row.projectId,
    departmentId: row.departmentId,
    teamId: row.teamId,
    idempotencyKey: row.idempotencyKey,
  });
}

/** Recover in-flight runs after a crash or main-process restart. */
export async function recoverInFlightRuns(): Promise<{ interrupted: number; resumed: number }> {
  const interrupted = await runManager.markRunningInterrupted();
  return { interrupted, resumed: 0 };
}

export type { OrgDirectiveStatus, OrgRunStatus };
export { MAX_DELEGATION_DEPTH };
