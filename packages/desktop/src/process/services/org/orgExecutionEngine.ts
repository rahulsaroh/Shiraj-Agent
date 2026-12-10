/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Tracks and runs main-process Organization directives with a supplied
 * agent-turn executor. The desktop chat cutover still needs that executor.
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
  MAX_DELEGATION_DEPTH,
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
    signal: AbortSignal;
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

const directiveResults = new Map<string, OrgEngineResult>();
type RunCancellation = { controller: AbortController; finalizing: boolean };
const runningDirectives = new Map<string, { execution: Promise<OrgEngineResult>; cancellation: RunCancellation }>();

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
  const runId = `run-${directiveId}`;

  // Idempotency: return an existing completed/in-progress run for this key.
  const existing = directiveResults.get(directiveId);
  if (existing) {
    logger.info('[orgExecutionEngine] Duplicate directive ignored (idempotent):', directiveId);
    return existing;
  }
  const pending = runningDirectives.get(runId);
  if (pending) {
    return pending.execution;
  }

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

  const cancellation = { controller: new AbortController(), finalizing: false };
  const execution = executeNewDirective(ctx, runId, depth, stoppedByDepthLimit, cancellation);
  runningDirectives.set(runId, { execution, cancellation });
  try {
    return await execution;
  } finally {
    runningDirectives.delete(runId);
  }
}

async function executeNewDirective(
  ctx: OrgEngineContext,
  runId: string,
  depth: number,
  stoppedByDepthLimit: boolean,
  cancellation: RunCancellation
): Promise<OrgEngineResult> {
  const directiveId = ctx.idempotencyKey;
  const prior = await runManager.getRun(runId);
  if (prior && (prior.status !== 'interrupted' || !ctx.runStep)) {
    return {
      success: prior.status === 'completed',
      directiveId,
      runId,
      depth,
      status: prior.status,
      summary:
        prior.status === 'interrupted'
          ? 'No Organization directive executor is registered. The run remains interrupted.'
          : 'Existing directive state restored.',
      logs: [],
      stoppedByDepthLimit,
    };
  }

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
  const { signal } = cancellation.controller;
  let success = false;
  let summary = '';
  let resultPayload: string | undefined;

  try {
    signal.throwIfAborted();
    if (stoppedByDepthLimit) {
      throw new Error(`Delegation depth ${depth} exceeds maximum ${ORG_RUNAWAY_CAPS.MAX_DELEGATION_DEPTH}`);
    }

    if (!ctx.runStep) {
      throw new Error('No Organization directive executor is registered.');
    }
    const step = await ctx.runStep({
      runId,
      signal,
      directive: ctx.directive,
      depth,
      projectId: ctx.projectId,
      departmentId: ctx.departmentId,
      teamId: ctx.teamId,
    });
    signal.throwIfAborted();
    success = step.success;
    summary = step.summary;
    resultPayload = step.resultPayload;

    logs.push(logEntry(ctx.fromNodeId, ctx.toNodeId, summary, success ? 'completed' : 'error', depth));
  } catch (err) {
    success = false;
    summary = signal.aborted ? 'Organization run cancelled.' : err instanceof Error ? err.message : String(err);
    logs.push(logEntry(ctx.fromNodeId, ctx.toNodeId, summary, 'error', depth));
    if (!signal.aborted) logger.error('[orgExecutionEngine] Directive failed:', directiveId, err);
  }

  cancellation.finalizing = true;
  const finalStatus = signal.aborted ? 'cancelled' : success ? 'completed' : 'failed';
  await runManager.completeRun(runId, finalStatus, resultPayload);
  await runManager.updateDirectiveStatus(directiveId, finalStatus);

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

/** Request cooperative cancellation while a main-process directive is active. */
export function cancelRun(runId: string): boolean {
  const running = runningDirectives.get(runId);
  if (!running || running.cancellation.finalizing) return false;
  running.cancellation.controller.abort();
  return true;
}

/** True while at least one directive is active. */
export function isEngineBusy(): boolean {
  return runningDirectives.size > 0;
}

/** Get a previously executed directive result by idempotency key. */
export function getDirectiveResult(directiveId: string): OrgEngineResult | undefined {
  return directiveResults.get(directiveId);
}

/** Resume an interrupted run by re-issuing its directive (idempotent). */
export async function resumeRun(runId: string, runStep?: OrgEngineContext['runStep']): Promise<OrgEngineResult | null> {
  const row = await runManager.getRun(runId);
  if (!row) return null;
  if (row.status !== 'interrupted') {
    return getDirectiveResult(row.directiveId) ?? null;
  }
  const directive = await runManager.getDirective(row.directiveId);
  if (!directive) return null;

  return executeDirective({
    fromNodeId: directive.fromNodeId,
    toNodeId: directive.toNodeId,
    directive: directive.directive,
    depth: row.depth,
    projectId: row.projectId,
    departmentId: row.departmentId,
    teamId: row.teamId,
    idempotencyKey: row.idempotencyKey,
    runStep,
  });
}

/** Recover in-flight runs after a crash or main-process restart. */
export async function recoverInFlightRuns(): Promise<{ interrupted: number; resumed: number }> {
  const interrupted = await runManager.markRunningInterrupted();
  return { interrupted, resumed: 0 };
}

export type { OrgDirectiveStatus, OrgRunStatus };
export { MAX_DELEGATION_DEPTH };
