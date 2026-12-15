/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Tracks and runs main-process Organization directives with a supplied
 * agent-turn executor. The desktop chat cutover still needs that executor.
 */
import { MAX_DELEGATION_DEPTH, type OrgAgentModelConfig } from '@/types/organization';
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
  /** R2: explicit execution target (CEO / department head / project head / team lead / member). */
  targetType?: 'ceo' | 'department_head' | 'project_head' | 'team_lead' | 'member';
  targetId?: string;
  /** Existing AionCore conversation to continue (history preserved by the backend). */
  backendConversationId?: string;
  /** Thread-level assistant/CLI override; wins over the agent default when set. */
  assistantId?: string;
  assistantModel?: OrgAgentModelConfig;
  assistantThoughtLevel?: string;
  /** Attachment file refs forwarded to the backend message (paths only, renderer never reads them). */
  files?: Array<{ path: string; name?: string }>;
  /** Extra system prompt for a newly created backend conversation. */
  systemPrompt?: string;
  historyFallback?: string /** Idempotency key: duplicate calls with the same key return the existing run. */;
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
    targetType?: OrgEngineContext['targetType'];
    targetId?: string;
    backendConversationId?: string;
    assistantId?: string;
    assistantModel?: OrgAgentModelConfig;
    assistantThoughtLevel?: string;
    files?: OrgEngineContext['files'];
    systemPrompt?: string;
    historyFallback?: string;
    fromNodeId?: string;
    toNodeId?: string;
  }) => Promise<{ success: boolean; summary: string; resultPayload?: unknown }>;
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
  /** Backend conversation used by the step, when the step reports one. */
  conversationId?: string;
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

const directiveResults = new Map<string, { identity: string; result: OrgEngineResult }>();
type RunCancellation = { controller: AbortController; finalizing: boolean };
const runningDirectives = new Map<
  string,
  { identity: string; execution: Promise<OrgEngineResult>; cancellation: RunCancellation }
>();

function directiveIdentity(ctx: OrgEngineContext): string {
  return JSON.stringify([
    ctx.fromNodeId,
    ctx.toNodeId,
    ctx.directive,
    Math.max(0, ctx.depth),
    ctx.departmentId,
    ctx.projectId,
    ctx.teamId,
    ctx.targetType,
    ctx.targetId,
    ctx.backendConversationId,
    ctx.assistantId,
    ctx.files?.map((f) => f.path),
    ctx.systemPrompt,
    ...(ctx.assistantModel ? [ctx.assistantModel] : []),
    ...(ctx.assistantThoughtLevel ? [{ thoughtLevel: ctx.assistantThoughtLevel }] : []),
  ]);
}

function assertSameDirective(existing: string, incoming: string): void {
  if (existing !== incoming) throw new Error('Organization directive key is already bound to different work');
}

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
  const identity = directiveIdentity(ctx);

  // Idempotency: return an existing completed/in-progress run for this key.
  const existing = directiveResults.get(directiveId);
  if (existing) {
    assertSameDirective(existing.identity, identity);
    logger.info('[orgExecutionEngine] Duplicate directive ignored (idempotent):', directiveId);
    return existing.result;
  }
  const pending = runningDirectives.get(runId);
  if (pending) {
    assertSameDirective(pending.identity, identity);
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
  runningDirectives.set(runId, { identity, execution, cancellation });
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
  if (prior) {
    const directive = await runManager.getDirective(prior.directiveId);
    if (!directive) throw new Error('Organization run has no persisted directive');
    assertSameDirective(
      directiveIdentity({
        fromNodeId: directive.fromNodeId,
        toNodeId: directive.toNodeId,
        directive: directive.directive,
        depth: prior.depth,
        departmentId: prior.departmentId,
        projectId: prior.projectId,
        teamId: prior.teamId,
        idempotencyKey: prior.idempotencyKey,
      }),
      directiveIdentity(ctx)
    );
  }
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
    targetType: ctx.targetType,
    targetId: ctx.targetId,
    backendConversationId: ctx.backendConversationId,
    filesJson: ctx.files ? JSON.stringify(ctx.files) : undefined,
    systemPrompt: ctx.systemPrompt,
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
    const prior = directiveResults.get(directiveId)?.result;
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
  let resultPayload: unknown = undefined;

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
      targetType: ctx.targetType,
      targetId: ctx.targetId,
      backendConversationId: ctx.backendConversationId,
      assistantId: ctx.assistantId,
      assistantModel: ctx.assistantModel,
      assistantThoughtLevel: ctx.assistantThoughtLevel,
      files: ctx.files,
      systemPrompt: ctx.systemPrompt,
      historyFallback: ctx.historyFallback,
      fromNodeId: ctx.fromNodeId,
      toNodeId: ctx.toNodeId,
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
    conversationId:
      resultPayload &&
      typeof resultPayload === 'object' &&
      typeof (resultPayload as { conversationId?: unknown }).conversationId === 'string'
        ? (resultPayload as { conversationId: string }).conversationId
        : undefined,
  };
  directiveResults.set(directiveId, { identity: directiveIdentity(ctx), result });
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
  return directiveResults.get(directiveId)?.result;
}

/** Resume an interrupted run by re-issuing its directive (idempotent). */
export async function resumeRun(runId: string, runStep?: OrgEngineContext['runStep']): Promise<OrgEngineResult | null> {
  const row = await runManager.getRun(runId);
  if (!row) return null;
  if (row.status !== 'interrupted') {
    const cached = getDirectiveResult(row.directiveId);
    if (cached) return cached;
    const payload = row.resultPayload as { summary?: unknown } | undefined;
    return {
      success: row.status === 'completed',
      directiveId: row.directiveId,
      runId,
      depth: row.depth,
      status: row.status,
      summary: typeof payload?.summary === 'string' ? payload.summary : `Organization run is ${row.status}.`,
      logs: [],
      stoppedByDepthLimit: row.depth > MAX_DELEGATION_DEPTH,
    };
  }
  const directive = await runManager.getDirective(row.directiveId);
  if (!directive) return null;

  let resumedFiles: OrgEngineContext['files'];
  if (directive.filesJson) {
    try {
      const parsed: unknown = JSON.parse(directive.filesJson);
      if (Array.isArray(parsed)) {
        resumedFiles = parsed.filter(
          (f): f is { path: string; name?: string } =>
            Boolean(f) && typeof f === 'object' && typeof (f as { path?: unknown }).path === 'string'
        );
      }
    } catch {
      resumedFiles = undefined;
    }
  }

  return executeDirective({
    fromNodeId: directive.fromNodeId,
    toNodeId: directive.toNodeId,
    directive: directive.directive,
    depth: row.depth,
    projectId: row.projectId,
    departmentId: row.departmentId,
    teamId: row.teamId,
    targetType: directive.targetType as OrgEngineContext['targetType'],
    targetId: directive.targetId,
    backendConversationId: directive.backendConversationId,
    files: resumedFiles,
    systemPrompt: directive.systemPrompt,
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
