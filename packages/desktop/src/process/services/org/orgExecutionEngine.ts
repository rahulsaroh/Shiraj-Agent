/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Tracks and runs main-process Organization directives with a supplied
 * agent-turn executor. The desktop chat cutover still needs that executor.
 */
import {
  chatFileRefPath,
  isChatFileRef,
  uploadFileRef,
  localFileRef,
  projectFileRef,
  type ChatFileRef,
} from '@/common/types/chatFile';
import type { TokenUsageData } from '@/common/config/storage';
import { MAX_DELEGATION_DEPTH, type OrgAgentModelConfig } from '@/types/organization';
import { createLogger } from '@/common/utils/logger';
import { emitOrgEvent } from './orgEventBus';
import { orgRunManager, type OrgRunManager, type OrgRunStatus, type OrgDirectiveStatus } from './orgRunManager';
import { orgTaskCancellationService, orgTaskStateMachine } from './orgTaskExecutionService';
const logger = createLogger('orgExecutionEngine');

/** Keep source tags through IPC and resume. Older directives stored paths only. */
export function parseOrgAttachments(value: unknown): ChatFileRef[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const files: ChatFileRef[] = [];
  for (const item of value as unknown[]) {
    if (!item || typeof item !== 'object') continue;
    const ref = 'kind' in item ? item : { ...item, kind: 'upload' };
    if (!isChatFileRef(ref)) continue;
    const path = chatFileRefPath(ref);
    if (!path || path.length > 4096) continue;
    if (ref.kind === 'project') {
      if (!ref.pe_id || ref.pe_id.length > 4096) continue;
      files.push(projectFileRef(ref.pe_id, path));
    } else {
      files.push(ref.kind === 'local' ? localFileRef(path) : uploadFileRef(path));
    }
    if (files.length === 20) break;
  }
  return files;
}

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
  folderPath?: string;
  priority?: 'low' | 'normal' | 'high' | 'urgent';
  /** R2: explicit execution target (CEO / department head / project head / team lead / member). */
  targetType?: 'ceo' | 'department_head' | 'project_head' | 'team_lead' | 'member';
  targetId?: string;
  /** Parent directive id when this directive was delegated by another run. */
  parentDirectiveId?: string;
  /** Explicit worker identity; set only by bounded worker spawns, denies redelegation. */
  workerProfile?: 'coordinator' | 'worker';
  /** Existing AionCore conversation to continue (history preserved by the backend). */
  backendConversationId?: string;
  /** Thread-level assistant/CLI override; wins over the agent default when set. */
  assistantId?: string;
  assistantModel?: OrgAgentModelConfig;
  assistantThoughtLevel?: string;
  /** Attachment file refs forwarded to the backend message (paths only, renderer never reads them). */
  files?: ChatFileRef[];
  /** Extra system prompt for a newly created backend conversation. */
  systemPrompt?: string;
  /** Session-scoped context block deduplicated on warm conversations. */
  sessionContext?: string;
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
    folderPath?: string;
    targetType?: OrgEngineContext['targetType'];
    targetId?: string;
    backendConversationId?: string;
    assistantId?: string;
    assistantModel?: OrgAgentModelConfig;
    assistantThoughtLevel?: string;
    files?: OrgEngineContext['files'];
    systemPrompt?: string;
    sessionContext?: string;
    historyFallback?: string;
    fromNodeId?: string;
    toNodeId?: string;
    workerProfile?: OrgEngineContext['workerProfile'];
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
  /** Token usage reported for this turn, when available. */
  tokenUsage?: TokenUsageData;
  /** Context window size reported for this turn, when available. */
  contextLimit?: number;
  /** Estimated input tokens saved by skipping unchanged session context blocks. */
  tokensSaved?: number;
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

function directiveIdentityFields(ctx: Partial<OrgEngineContext>): unknown[] {
  return [
    ctx.fromNodeId,
    ctx.toNodeId,
    ctx.directive,
    Math.max(0, ctx.depth ?? 0),
    ctx.departmentId,
    ctx.projectId,
    ctx.teamId,
    ctx.targetType,
    ctx.targetId,
    ctx.backendConversationId,
    ctx.assistantId,
    ctx.files?.map(chatFileRefPath),
    ctx.systemPrompt,
    ...(ctx.assistantModel ? [ctx.assistantModel] : []),
    ...(ctx.assistantThoughtLevel ? [{ thoughtLevel: ctx.assistantThoughtLevel }] : []),
  ];
}

function directiveIdentity(ctx: OrgEngineContext): string {
  return JSON.stringify(directiveIdentityFields(ctx));
}

function assertSameDirective(existing: string, incoming: string): void {
  if (existing !== incoming) throw new Error('Organization directive key is already bound to different work');
}

/**
 * A persisted run and an incoming replay describe the same work when every field
 * both sides state agrees. A field the replay leaves unstated cannot contradict
 * what was stored — recorders do not persist every field the live context
 * carried — so only a stated disagreement refuses the replay.
 */
function assertSamePersistedWork(persisted: Partial<OrgEngineContext>, incoming: OrgEngineContext): void {
  const stored = directiveIdentityFields(persisted);
  const replay = directiveIdentityFields(incoming);
  for (const [index, storedField] of stored.entries()) {
    const replayField = replay[index];
    if (storedField == null || replayField == null) continue;
    if (JSON.stringify(storedField) !== JSON.stringify(replayField)) {
      throw new Error('Organization directive key is already bound to different work');
    }
  }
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
    assertSamePersistedWork(
      {
        fromNodeId: directive.fromNodeId,
        toNodeId: directive.toNodeId,
        directive: directive.directive,
        depth: prior.depth,
        departmentId: prior.departmentId,
        projectId: prior.projectId,
        teamId: prior.teamId,
        // The stored execution target is part of what the key is bound to.
        targetType: directive.targetType as OrgEngineContext['targetType'],
        targetId: directive.targetId,
      },
      ctx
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
    parentDirectiveId: ctx.parentDirectiveId,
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

  // Task state machine gates team-scoped runs only: transitionToRunning validates the
  // folder boundary and acquires the team concurrency slot. The terminal transitions
  // below release that same slot, so nothing is released here.
  if (ctx.teamId) {
    const transition = await orgTaskStateMachine
      .transitionToRunning(runId, ctx.teamId, ctx.folderPath)
      .catch((error: unknown) => ({ success: false, error: error instanceof Error ? error.message : String(error) }));
    if (!transition.success) {
      const summary = transition.error ?? 'Task could not start.';
      await runManager.completeRun(runId, 'failed', { error: summary });
      await runManager.updateDirectiveStatus(directiveId, 'failed');
      emitProgress(runId, directiveId, 'failed', ctx.toNodeId, summary);
      const blocked: OrgEngineResult = {
        success: false,
        directiveId,
        runId,
        depth,
        status: 'failed',
        summary,
        logs: [logEntry(ctx.fromNodeId, ctx.toNodeId, summary, 'error', depth)],
        stoppedByDepthLimit,
      };
      directiveResults.set(directiveId, { identity: directiveIdentity(ctx), result: blocked });
      return blocked;
    }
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
      folderPath: ctx.folderPath,
      targetType: ctx.targetType,
      targetId: ctx.targetId,
      backendConversationId: ctx.backendConversationId,
      assistantId: ctx.assistantId,
      assistantModel: ctx.assistantModel,
      assistantThoughtLevel: ctx.assistantThoughtLevel,
      files: ctx.files,
      systemPrompt: ctx.systemPrompt,
      sessionContext: ctx.sessionContext,
      historyFallback: ctx.historyFallback,
      fromNodeId: ctx.fromNodeId,
      toNodeId: ctx.toNodeId,
      workerProfile: ctx.workerProfile,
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

  // Mirror the run's terminal state into the task state machine, which releases the
  // concurrency slot acquired by transitionToRunning. Team-scoped only, matching the gate above.
  if (ctx.teamId) {
    if (finalStatus === 'completed') await orgTaskStateMachine.transitionToCompleted(runId, ctx.teamId);
    else if (finalStatus === 'cancelled') await orgTaskStateMachine.transitionToCancelled(runId, ctx.teamId);
    else await orgTaskStateMachine.transitionToFailed(runId, ctx.teamId, summary);
  }

  emitProgress(runId, directiveId, finalStatus, ctx.toNodeId, summary);

  const payloadRecord =
    resultPayload && typeof resultPayload === 'object' ? (resultPayload as Record<string, unknown>) : undefined;
  const result: OrgEngineResult = {
    success,
    directiveId,
    runId,
    depth,
    status: finalStatus,
    summary,
    logs,
    stoppedByDepthLimit,
    conversationId: typeof payloadRecord?.conversationId === 'string' ? payloadRecord.conversationId : undefined,
    ...(payloadRecord?.tokenUsage && typeof payloadRecord.tokenUsage === 'object'
      ? { tokenUsage: payloadRecord.tokenUsage as TokenUsageData }
      : {}),
    ...(typeof payloadRecord?.contextLimit === 'number' ? { contextLimit: payloadRecord.contextLimit } : {}),
    ...(typeof payloadRecord?.tokensSaved === 'number' && payloadRecord.tokensSaved > 0
      ? { tokensSaved: payloadRecord.tokensSaved }
      : {}),
  };
  directiveResults.set(directiveId, { identity: directiveIdentity(ctx), result });
  return result;
}

/** Request cooperative cancellation while a main-process directive is active. */
export function cancelRun(runId: string): boolean {
  const running = runningDirectives.get(runId);
  if (!running || running.cancellation.finalizing) return false;

  // Request cancellation through the org cancellation service (tracks reason, metadata)
  void orgTaskCancellationService.requestCancellation(runId, 'user', 'user_requested');

  running.cancellation.controller.abort();
  return true;
}

/** How long a requested task stop waits for the executor to leave the run. */
export const TASK_RUN_STOP_TIMEOUT_MS = 30_000;

/**
 * Stop the run that is executing a task and report whether the executor actually
 * left it. A task's directive run is keyed `run-${taskId}`, and that run's
 * promise settling is the acknowledgement nothing is still executing for the
 * task — a database write cannot prove that, so a run that has not unwound
 * reports `unconfirmed` and keeps its concurrency slot.
 */
export async function stopTaskRun(
  taskId: string,
  timeoutMs: number = TASK_RUN_STOP_TIMEOUT_MS
): Promise<'exited' | 'unconfirmed'> {
  const runId = `run-${taskId}`;
  const running = runningDirectives.get(runId);
  if (!running) return 'exited';

  cancelRun(runId);

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      running.execution.then(
        () => 'exited' as const,
        () => 'exited' as const
      ),
      new Promise<'unconfirmed'>((resolve) => {
        timer = setTimeout(() => resolve('unconfirmed'), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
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
      resumedFiles = parseOrgAttachments(parsed);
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
    // Bounded worker spawns persist a parent directive; the same identity
    // applies on resume so redelegation stays denied for workers.
    workerProfile: directive.parentDirectiveId ? 'worker' : undefined,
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
