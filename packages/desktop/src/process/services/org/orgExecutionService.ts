/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Main-process ACP execution service for org directives.
 * Provides the `runStep` implementation for orgExecutionEngine.
 */

import { createLogger } from '@/common/utils/logger';
import { enforceModelCallBudget } from './orgBudgetGuard';
import { resolveEffectiveScope } from './orgScope';
import { orgStorageService } from './orgStorageService';
import { orgRunManager } from './orgRunManager';

const logger = createLogger('orgExecutionService');

function getBackendPort(): number | undefined {
  return (globalThis as typeof globalThis & { __backendPort?: number }).__backendPort;
}

function getBaseUrl(): string | null {
  const port = getBackendPort();
  if (!port) return null;
  return `http://127.0.0.1:${port}`;
}

type CoreFrame = {
  conversation_id?: string;
  type?: string;
  data?: unknown;
  status?: string;
  position?: string;
  msg_id?: string;
  replace?: boolean;
};

type CoreEnvelope<T> = { data?: T };

async function httpPost<T>(path: string, body: unknown, signal: AbortSignal): Promise<T> {
  const base = getBaseUrl();
  if (!base) throw new Error('AionCore is not running');
  const response = await fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) throw new Error('AionCore request failed (' + response.status + ')');
  return response.json() as Promise<T>;
}

function frameText(data: unknown): string {
  if (typeof data === 'string') return data;
  if (!data || typeof data !== 'object') return '';
  const { content, text } = data as { content?: unknown; text?: unknown };
  if (typeof content === 'string') return content;
  return typeof text === 'string' ? text : '';
}

async function readCore<T>(path: string): Promise<T | undefined> {
  const base = getBaseUrl();
  if (!base) return;
  const response = await fetch(base + path, { signal: AbortSignal.timeout(5000) });
  if (!response.ok) return;
  const envelope = (await response.json()) as CoreEnvelope<T>;
  return envelope.data;
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

type PreparedTurn = {
  stage: 'prepared' | 'dispatching' | 'acknowledged' | 'finished';
  conversationId: string;
  workspace: string;
  assistantId: string;
};

function readFinishedTurn(value: unknown): { conversationId: string; summary: string } | undefined {
  if (!value || typeof value !== 'object') return;
  const { stage, conversationId, summary } = value as Record<string, unknown>;
  if (stage === 'finished' && typeof conversationId === 'string' && conversationId && typeof summary === 'string') {
    return { conversationId, summary };
  }
}

function readPreparedTurn(value: unknown): PreparedTurn | undefined {
  if (!value || typeof value !== 'object') return;
  const record = value as Partial<PreparedTurn>;
  if (
    record.stage === 'prepared' &&
    typeof record.conversationId === 'string' &&
    record.conversationId &&
    typeof record.workspace === 'string' &&
    typeof record.assistantId === 'string'
  )
    return record as PreparedTurn;
}

async function reconcileAcknowledgedTurn(
  value: unknown
): Promise<{ conversationId: string; summary: string } | undefined> {
  if (!value || typeof value !== 'object') return;
  const { stage, conversationId, turnId } = value as Record<string, unknown>;
  if (
    stage !== 'acknowledged' ||
    typeof conversationId !== 'string' ||
    !conversationId ||
    typeof turnId !== 'string' ||
    !turnId
  )
    return;
  const route = '/api/conversations/' + encodeURIComponent(conversationId);
  const conversation = await readCore<{ id?: string; status?: string; runtime?: { is_processing?: boolean } }>(route);
  if (
    conversation?.id !== conversationId ||
    conversation.status !== 'finished' ||
    conversation.runtime?.is_processing !== false
  )
    return;
  type PersistedMessage = {
    backend_turn_id?: string;
    position?: string;
    status?: string;
    type?: string;
    content?: unknown;
  };
  const messages = await readCore<{ items?: PersistedMessage[]; has_more_before?: boolean; has_more_after?: boolean }>(
    route + '/messages?limit=100&content_mode=full'
  );
  if (messages?.has_more_before !== false || messages.has_more_after !== false || !Array.isArray(messages.items))
    return;
  const turn = messages.items.filter((message) => message.backend_turn_id === turnId);
  if (turn.some((message) => message.status === 'error' || message.type === 'error')) return;
  const answers = turn
    .filter(
      (message) =>
        message.position === 'left' &&
        message.status === 'finish' &&
        (message.type === 'text' || message.type === 'content')
    )
    .map((message) => frameText(message.content))
    .filter(Boolean);
  if (answers.length) return { conversationId, summary: answers.join('\n\n') };
}

/** Determines whether an interrupted turn can be sent or its result restored. */
export async function canResumeOrgDirective(runId: string): Promise<boolean> {
  const run = await orgRunManager.getRun(runId);
  if (run?.status !== 'interrupted') return false;
  if (readPreparedTurn(run.resultPayload) || readFinishedTurn(run.resultPayload)) return true;
  return Boolean(await reconcileAcknowledgedTurn(run.resultPayload).catch((): undefined => undefined));
}

async function executeCoreTurn(
  conversationId: string,
  directive: string,
  signal: AbortSignal,
  beforeDispatch: () => Promise<void>,
  recordAcknowledgement: (turnId: string) => Promise<void>
): Promise<{ summary: string; turnId: string }> {
  signal.throwIfAborted();
  const port = getBackendPort();
  if (!port) throw new Error('AionCore is not running');
  const socket = new WebSocket('ws://127.0.0.1:' + port + '/ws');
  const opened = deferred<void>();
  const finished = deferred<string>();
  void finished.promise.catch(() => {});
  const fragments = new Map<string, string>();
  const fail = (error: unknown) => {
    opened.reject(error);
    finished.reject(error);
  };
  const abort = () => fail(signal.reason);
  signal.addEventListener('abort', abort, { once: true });
  socket.addEventListener('open', () => opened.resolve(), { once: true });
  socket.addEventListener('error', () => fail(new Error('AionCore stream connection failed')));
  socket.addEventListener('close', () => fail(new Error('AionCore stream closed before the turn finished')));
  socket.addEventListener('message', (event: MessageEvent<unknown>) => {
    if (typeof event.data !== 'string') return;
    let eventData: { name?: string; event?: string; data?: CoreFrame; payload?: CoreFrame } | null;
    try {
      eventData = JSON.parse(event.data) as typeof eventData;
    } catch {
      return;
    }
    if ((eventData?.name ?? eventData?.event) !== 'message.stream') return;
    const frame = eventData?.data ?? eventData?.payload;
    if (!frame || frame.conversation_id !== conversationId || frame.position === 'right') return;
    if (frame.type === 'error' || frame.status === 'error') {
      fail(new Error('AionCore reported an error during the Organization turn'));
    } else if (frame.type === 'permission' || frame.type === 'acp_permission' || frame.type === 'ask') {
      fail(new Error('Organization turn requires an interactive approval'));
    } else if (frame.type === 'finish') {
      finished.resolve([...fragments.values()].join('\n\n'));
    } else if (frame.type === 'content' || frame.type === 'text') {
      const id = frame.msg_id ?? '';
      const previous = frame.replace ? '' : (fragments.get(id) ?? '');
      fragments.set(id, previous + frameText(frame.data));
    }
  });

  const route = '/api/conversations/' + encodeURIComponent(conversationId);
  let turnId: string | undefined;
  try {
    await opened.promise;
    await beforeDispatch();
    signal.throwIfAborted();
    const response = await httpPost<CoreEnvelope<{ turn_id?: string }>>(
      route + '/messages',
      { content: directive },
      signal
    );
    turnId = response.data?.turn_id;
    if (!turnId) throw new Error('AionCore did not acknowledge the Organization turn');
    await recordAcknowledgement(turnId);
    return { summary: await finished.promise, turnId };
  } catch (error) {
    if (turnId) {
      await httpPost(route + '/cancel', { turn_id: turnId }, AbortSignal.timeout(5_000)).catch(() => {});
    }
    throw error;
  } finally {
    signal.removeEventListener('abort', abort);
    socket.close();
  }
}

/**
 * Main runStep implementation for orgExecutionEngine.
 * Creates/reuses a conversation, sends the directive, waits for completion.
 */
export async function runOrgDirectiveStep(params: {
  runId: string;
  signal: AbortSignal;
  directive: string;
  depth: number;
  projectId?: string;
  departmentId?: string;
  teamId?: string;
}): Promise<{ success: boolean; summary: string; resultPayload?: unknown }> {
  const { runId, directive, depth, projectId, departmentId, teamId } = params;
  const signal = AbortSignal.any([params.signal, AbortSignal.timeout(5 * 60 * 1000)]);
  signal.throwIfAborted();
  // A recovered run may already have reached Core. Its send endpoint does not
  // accept a durable delivery key, so replay would risk duplicating tool effects.
  const run = await orgRunManager.getRun(runId);
  const finished = run?.recovered
    ? (readFinishedTurn(run.resultPayload) ?? (await reconcileAcknowledgedTurn(run.resultPayload)))
    : undefined;
  if (finished) return { success: true, summary: finished.summary, resultPayload: finished };
  const prepared = run?.recovered ? readPreparedTurn(run.resultPayload) : undefined;
  if (run?.recovered && !prepared) {
    throw new Error('An interrupted Organization turn requires backend reconciliation before it can be replayed');
  }
  const project = (await orgStorageService.getProjects('organization')).find((candidate) => candidate.id === projectId);
  if (
    !project?.workspacePath ||
    !project.leadAssistantId ||
    (departmentId && departmentId !== project.departmentId) ||
    (teamId && !project.teamIds.includes(teamId))
  ) {
    throw new Error('Main-process execution requires a scoped Organization project and its linked lead assistant');
  }
  const workspace = await resolveEffectiveScope(project.workspacePath);
  const budget = enforceModelCallBudget({
    runId,
    agentRole: 'project_head',
    departmentId: project.departmentId,
    departmentTeamIds: project.teamIds,
    teamId,
  });
  if (!budget.allowed) throw new Error(budget.reason ?? 'Organization budget limit reached');
  signal.throwIfAborted();

  logger.info('[orgExecutionService] runStep start', { runId, depth });

  if (prepared && (prepared.workspace !== workspace || prepared.assistantId !== project.leadAssistantId)) {
    throw new Error('The prepared Organization turn no longer matches the project assignment');
  }
  const created = prepared
    ? undefined
    : await httpPost<CoreEnvelope<{ id?: string }>>(
        '/api/conversations',
        {
          name: 'Organization run: ' + runId,
          assistant: { id: project.leadAssistantId },
          extra: {
            ...(project.model?.modelId ? { current_model_id: project.model.modelId } : {}),
            workspace,
            custom_workspace: true,
            org_run_id: runId,
            org_project_id: project.id,
          },
        },
        signal
      );
  const conversationId = prepared?.conversationId ?? created?.data?.id;
  if (!conversationId) throw new Error('AionCore did not create the Organization conversation');

  const checkpoint: PreparedTurn = {
    stage: 'prepared',
    conversationId,
    workspace,
    assistantId: project.leadAssistantId,
  };
  const save = async (stage: PreparedTurn['stage'], turnId?: string, summary?: string) => {
    if (
      !(await orgRunManager.updateRun(runId, {
        resultPayload: JSON.stringify({ ...checkpoint, stage, turnId, summary }),
      }))
    ) {
      throw new Error('Could not save the Organization dispatch checkpoint');
    }
  };
  if (!prepared) await save('prepared');
  const { summary, turnId } = await executeCoreTurn(
    conversationId,
    directive,
    signal,
    () => save('dispatching'),
    (turnId) => save('acknowledged', turnId)
  );
  await save('finished', turnId, summary);
  return { success: true, summary, resultPayload: { conversationId, summary } };
}
