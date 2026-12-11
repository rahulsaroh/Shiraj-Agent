/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Main-process Organization directive execution (Phase R2).
 *
 * This is the sole execution owner for Organization agent turns: target
 * resolution (CEO / department head / project head / team lead / member),
 * assistant + provider/model resolution, prompt context (directory,
 * handbook, knowledge), conversation create/reuse with the org session MCP
 * server attached, message dispatch with attachments, ACP permission
 * brokering, budget checks, runaway tool-call limits, and durable dispatch
 * checkpoints (`prepared → dispatching → acknowledged → finished`) that make
 * crash recovery exactly-once.
 *
 * The renderer sends typed directive params and renders `org.runProgress` /
 * `org.approvalRequested` events; it executes nothing.
 */

import { buildCreateConversationBody } from '@/common/adapter/apiModelMapper';
import type { TProviderWithModel } from '@/common/config/storage';
import type { OrgProject } from '@/types/organization';
import { createLogger } from '@/common/utils/logger';
import {
  orgBackendFetch as backendFetch,
  orgBackendJson as backendJson,
  orgBackendUrl,
  setOrgBackendPortProviderForTests,
} from './orgBackendClient';
import { enforceModelCallBudget } from './orgBudgetGuard';
import {
  frameText,
  frameTurnId,
  readCoreConversation,
  reconcileAcknowledgedTurn,
  reconcileDispatchingTurn,
  type DispatchCheckpoint,
  type DispatchReconciliation,
} from './orgDispatchReconciliation';
import { ORG_RUNAWAY_CAPS } from './orgExecutionEngine';
import { handbookService } from '../memberHandbook/handbookService';
import { knowledgeRepoService } from '../knowledgeRepo/knowledgeRepoService';
import {
  answerPermissionFrame,
  cancelCoreTurn,
  OrgTurnFrameTracker,
  parsePermissionFrame,
} from './orgPermissionBroker';
import { resolveEffectiveScope } from './orgScope';
import { buildOrgSessionMcpServer } from './orgSessionMcp';
import { orgStorageService } from './orgStorageService';
import { resolveOrgTarget, type OrgResolvedTarget } from './orgTargetResolver';
import { orgRunManager } from './orgRunManager';

export {
  OrgTurnFrameTracker,
  resolveOrgDirectivePermission,
  _resetOrgDirectivePermissionsForTests,
} from './orgPermissionBroker';

const logger = createLogger('orgExecutionService');

export { setOrgBackendPortProviderForTests };

async function readAutoApproveMode(): Promise<'all' | 'read_only' | 'none'> {
  try {
    const raw = await orgStorageService.loadData('aionui:org-auto-approve-permissions');
    if (raw === 'all' || raw === 'read_only') return raw;
  } catch {
    // Settings are best-effort; default is manual approval.
  }
  return 'none';
}

async function readAgentTimeoutSeconds(): Promise<number> {
  try {
    const raw = await orgStorageService.loadData('aionui:org-agent-timeout-seconds');
    const parsed = typeof raw === 'number' ? raw : Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  } catch {
    // fall through to default
  }
  return 45;
}

type AssistantSummary = {
  id: string;
  name?: string;
  enabled?: boolean;
  source?: string;
  models?: string[];
  enabled_skills?: Array<string | { id?: string }>;
  rules?: { content?: string };
  agent?: { type?: string; acp_backend?: unknown };
};

type ProviderSummary = { id: string; enabled?: boolean; models?: string[] };

type ResolvedModel = { id: string; use_model: string; provider_id: string };

function matchProvider(
  providers: ProviderSummary[],
  opts: { providerId?: string; modelId?: string }
): ResolvedModel | undefined {
  const enabled = providers.filter((p) => p.enabled !== false);
  if (opts.providerId && opts.modelId) {
    const byId = enabled.find((p) => p.id === opts.providerId);
    if (byId && byId.models?.includes(opts.modelId)) {
      return { id: byId.id, use_model: opts.modelId, provider_id: byId.id };
    }
  }
  if (opts.modelId) {
    const byModel = enabled.find((p) => p.models?.includes(opts.modelId as string));
    if (byModel) return { id: byModel.id, use_model: opts.modelId, provider_id: byModel.id };
  }
  return undefined;
}

/**
 * Resolve assistant + model from the backend catalogs, mirroring the former
 * renderer engine fallback order: linked assistant → ACP-preferred / aionrs
 * preferred; explicit member model (never substituted when unavailable, the
 * caller fails the run) → linked assistant model → Root CEO model → first
 * enabled provider model.
 */
async function resolveAssistantAndModel(target: OrgResolvedTarget): Promise<{
  assistantId: string;
  isAcp: boolean;
  systemPrompt: string;
  skillIds: string[];
  model?: ResolvedModel;
}> {
  const agent = target.agent;
  let assistants: AssistantSummary[] = [];
  try {
    assistants = (await backendJson<AssistantSummary[]>('/api/assistants')) ?? [];
  } catch {
    assistants = [];
  }
  const enabled = assistants.filter((a) => a.enabled !== false);
  const linkedId = agent.linkedAssistantId || agent.canonicalAgentId;
  let isAcp = agent.assistant_backend === 'acp';
  let assistantId = '';
  let resolvedAssistant: AssistantSummary | undefined;
  if (linkedId) resolvedAssistant = enabled.find((a) => a.id === linkedId);
  if (resolvedAssistant) {
    assistantId = resolvedAssistant.id;
    isAcp = resolvedAssistant.agent?.type === 'acp' || Boolean(resolvedAssistant.agent?.acp_backend);
  } else if (isAcp) {
    const preferred =
      enabled.find(
        (a) =>
          a.agent?.type === 'acp' &&
          (a.id.includes('claude') || (typeof a.name === 'string' && a.name.toLowerCase().includes('claude')))
      ) ?? enabled.find((a) => a.agent?.type === 'acp');
    if (preferred) assistantId = preferred.id;
    else isAcp = false;
  }
  if (!assistantId) {
    isAcp = false;
    const preferred =
      enabled.find((a) => a.source === 'generated' && a.agent?.type === 'aionrs') ??
      enabled.find((a) => a.agent?.type === 'aionrs') ??
      enabled.find((a) => a.id.includes('aionrs')) ??
      enabled.find((a) => a.id === 'bare:632f31d2' || a.id === 'aionui-assistant');
    assistantId = preferred?.id ?? 'bare:632f31d2';
    resolvedAssistant = preferred;
  }

  const skillIds = Array.isArray(resolvedAssistant?.enabled_skills)
    ? resolvedAssistant.enabled_skills.map((s) => (typeof s === 'string' ? s : s.id || '')).filter(Boolean)
    : [];

  let providers: ProviderSummary[] = [];
  try {
    providers = (await backendJson<ProviderSummary[]>('/api/providers')) ?? [];
  } catch {
    providers = [];
  }

  const explicit = agent.model?.modelId?.trim()
    ? matchProvider(providers, { providerId: agent.model.providerId, modelId: agent.model.modelId.trim() })
    : undefined;
  if (agent.model?.modelId?.trim() && !explicit) {
    throw new Error(
      `Model "${agent.model.modelId}" is unavailable or its provider is disabled. Please configure your API key or active model under Settings -> Model.`
    );
  }

  let model = explicit;
  if (!model && target.projectModel?.modelId?.trim()) {
    model = matchProvider(providers, {
      providerId: target.projectModel.providerId,
      modelId: target.projectModel.modelId.trim(),
    });
  }
  if (!model && resolvedAssistant?.models?.length) {
    model = matchProvider(providers, { modelId: resolvedAssistant.models[0] });
  }
  if (!model) {
    // Root CEO fallback + first enabled provider model (renderer parity).
    const bundle = await orgStorageService.getFullBundle().catch((): null => null);
    const ceoModel = bundle?.hierarchy?.rootCeo?.ceoAgent?.model;
    if (ceoModel?.modelId) {
      model = matchProvider(providers, { providerId: ceoModel.providerId, modelId: ceoModel.modelId });
    }
  }
  if (!model) {
    const first = providers.find((p) => p.enabled !== false && p.models && p.models.length > 0);
    if (first?.models?.[0]) model = { id: first.id, use_model: first.models[0], provider_id: first.id };
  }

  // ACP assistants can only use their own CLI models; an API model would be
  // rejected by the CLI, so switch to an API (aionrs) assistant (renderer parity).
  if (isAcp && model) {
    const cliModels = resolvedAssistant?.models ?? [];
    if (cliModels.length > 0 && !cliModels.includes(model.use_model)) {
      const apiAssistant =
        enabled.find((a) => a.source === 'generated' && a.agent?.type === 'aionrs') ??
        enabled.find((a) => a.agent?.type === 'aionrs') ??
        enabled.find((a) => a.id === 'bare:632f31d2' || a.id.includes('aionrs'));
      assistantId = apiAssistant?.id ?? 'bare:632f31d2';
      isAcp = false;
    }
  }

  return {
    assistantId,
    isAcp,
    systemPrompt: resolvedAssistant?.rules?.content || agent.systemPrompt || '',
    skillIds,
    model,
  };
}

/** Compact org directory block built from the SQLite bundle (main-owned context). */
async function buildDirectoryBlock(target: OrgResolvedTarget): Promise<string> {
  const bundle = await orgStorageService.getFullBundle().catch((): null => null);
  if (!bundle?.hierarchy) return '';
  const lines: string[] = ['# Organization Directory'];
  for (const dept of bundle.hierarchy.departments) {
    lines.push(`- Department ${dept.name} (${dept.id})${dept.workspacePath ? ` — folder: ${dept.workspacePath}` : ''}`);
    for (const sheet of bundle.projects.filter(
      (p: OrgProject) => p.departmentId === dept.id && p.status === 'active'
    )) {
      lines.push(
        `  - Project ${sheet.name} (${sheet.id})${sheet.workspacePath ? ` — folder: ${sheet.workspacePath}` : ''}`
      );
    }
  }
  lines.push(`You are ${target.agent.name} (${target.agent.role}). Use org tools when structural changes are needed.`);
  return lines.join('\n');
}

async function buildKnowledgeBlock(target: OrgResolvedTarget, conversationId?: string): Promise<string> {
  try {
    const memberKey = `org:${target.agent.id}`;
    const memberAssign = knowledgeRepoService.getAssignment(memberKey);
    const projectAssign = target.projectId
      ? knowledgeRepoService.getAssignment(`project:${target.projectId}`)
      : undefined;
    const repoIds = Array.from(
      new Set([
        ...(memberAssign?.repoIds || []),
        ...(projectAssign?.repoIds || []),
        ...(target.project?.context?.repos || []),
      ])
    ).filter(Boolean);
    if (repoIds.length === 0) return '';
    const result = await knowledgeRepoService.buildEffectiveInstructions({
      memberKey,
      conversationId,
      memberName: target.agent.name,
      repoIds,
      whenToUseHint: memberAssign?.whenToUseHint || projectAssign?.whenToUseHint,
    });
    knowledgeRepoService.setAgentTaskRunning(repoIds, true);
    return result.instructions || '';
  } catch {
    return '';
  }
}

function releaseKnowledgeLocks(target: OrgResolvedTarget): void {
  try {
    const memberAssign = knowledgeRepoService.getAssignment(`org:${target.agent.id}`);
    const projectAssign = target.projectId
      ? knowledgeRepoService.getAssignment(`project:${target.projectId}`)
      : undefined;
    const repoIds = Array.from(
      new Set([
        ...(memberAssign?.repoIds || []),
        ...(projectAssign?.repoIds || []),
        ...(target.project?.context?.repos || []),
      ])
    ).filter(Boolean);
    if (repoIds.length) knowledgeRepoService.setAgentTaskRunning(repoIds, false);
  } catch {
    // best-effort
  }
}

async function saveCheckpoint(runId: string, checkpoint: DispatchCheckpoint, resultPayload?: unknown): Promise<void> {
  const ok = await orgRunManager.updateRun(runId, {
    status: 'running',
    resultPayload: JSON.stringify(resultPayload ?? checkpoint),
  });
  if (!ok) throw new Error('Could not save the Organization dispatch checkpoint');
}

function parseCheckpoint(run: { resultPayload?: unknown } | null): DispatchCheckpoint | undefined {
  let payload = run?.resultPayload as DispatchCheckpoint | string | undefined;
  if (typeof payload === 'string') {
    try {
      payload = JSON.parse(payload) as DispatchCheckpoint;
    } catch {
      return undefined;
    }
  }
  return payload &&
    typeof payload === 'object' &&
    typeof payload.stage === 'string' &&
    typeof payload.conversationId === 'string'
    ? payload
    : undefined;
}

export interface OrgDirectiveStepParams {
  runId: string;
  signal: AbortSignal;
  directive: string;
  depth: number;
  projectId?: string;
  departmentId?: string;
  teamId?: string;
  targetType?: OrgResolvedTarget['targetType'];
  targetId?: string;
  agentId?: string;
  backendConversationId?: string;
  files?: Array<{ path: string; name?: string }>;
  systemPrompt?: string;
  fromNodeId?: string;
  toNodeId?: string;
}

type ExecuteCoreTurnParams = {
  conversationId: string;
  prompt: string;
  files?: Array<{ path: string; name?: string }>;
  runId: string;
  agentName: string;
  signal: AbortSignal;
  onDispatching?: () => Promise<void>;
  onAcknowledged?: (turnId: string) => Promise<void>;
};

/**
 * Send one directive to an AionCore conversation and stream the reply to
 * completion in the main process. Permission frames are brokered (auto-approve
 * policy or `org.approvalRequested` event + typed decision), tool frames are
 * counted against the runaway cap, and an inactivity watchdog cancels stale
 * turns — all without any renderer window.
 */
async function executeCoreTurn(
  params: ExecuteCoreTurnParams
): Promise<{ summary: string; turnId: string | undefined }> {
  const { conversationId, prompt, files, runId, agentName, signal, onDispatching, onAcknowledged } = params;
  const tracker = new OrgTurnFrameTracker();
  const autoApproveMode = await readAutoApproveMode();
  const timeoutSeconds = await readAgentTimeoutSeconds();
  let lastActivity = Date.now();
  let sawContent = false;
  let waitingForPermission = false;
  let finished = false;
  let runError: string | undefined;
  let turnId: string | undefined;
  const fragments = new Map<string, string>();
  let permissionChain: Promise<void> = Promise.resolve();

  const socket = new WebSocket(orgBackendUrl('/ws').replace('http://', 'ws://').replace('https://', 'wss://'));
  const socketReady = new Promise<void>((resolve, reject) => {
    socket.addEventListener('open', () => resolve(), { once: true });
    socket.addEventListener('error', () => reject(new Error('Organization backend stream connection failed')), {
      once: true,
    });
  });
  await socketReady;
  signal.throwIfAborted();

  const framePromise = new Promise<void>((resolvePromise) => {
    let settled = false;
    const settle = () => {
      if (!settled) {
        settled = true;
        resolvePromise();
      }
    };
    const watchdog = setInterval(() => {
      if (finished || waitingForPermission) return;
      const limitMs = Math.max(sawContent ? timeoutSeconds * 1000 : 120_000, 45_000);
      if (Date.now() - lastActivity > limitMs) {
        runError = `Organization agent inactivity timeout after ${Math.round(limitMs / 1000)}s`;
        finished = true;
        void cancelCoreTurn(conversationId, turnId);
        settle();
      }
    }, 1000);
    const finish = () => {
      finished = true;
      clearInterval(watchdog);
      settle();
    };
    socket.addEventListener('message', (event: MessageEvent) => {
      let raw: Record<string, unknown>;
      try {
        raw = JSON.parse(String(event.data)) as Record<string, unknown>;
      } catch {
        return;
      }
      // Stream frames arrive enveloped as { name/event: 'message.stream', data: frame };
      // tolerate bare frames as well.
      let frame: Record<string, unknown> = raw;
      const channel = (raw.name ?? raw.event) as string | undefined;
      if (channel !== undefined) {
        if (channel !== 'message.stream') return;
        frame = (raw.data ?? raw.payload) as Record<string, unknown>;
        if (!frame || typeof frame !== 'object') return;
      }
      if (frame.conversation_id !== conversationId && frame.conversationId !== conversationId) return;
      if (frame.position === 'right') return;
      lastActivity = Date.now();

      if (frame.type === 'error' || frame.status === 'error') {
        runError =
          runError ?? `Organization backend reported an error${frameText(frame) ? `: ${frameText(frame)}` : ''}`;
        finish();
        return;
      }
      if (frame.type === 'tips') {
        const tip = frame.data as { type?: string; content?: string } | undefined;
        if (tip?.type === 'error') {
          runError = runError ?? tip.content ?? 'Unknown inference error';
          finish();
        }
        return;
      }
      if (frame.type === 'permission' || frame.type === 'acp_permission' || frame.type === 'ask') {
        const info = parsePermissionFrame(frame);
        if (!info) {
          runError =
            runError ?? 'Agent requested input or permission that cannot be answered during Organization execution.';
          finish();
          return;
        }
        permissionChain = permissionChain
          .then(() =>
            answerPermissionFrame({
              conversationId,
              info,
              runId,
              agentName,
              signal,
              autoApproveMode,
              markWaiting: (waiting) => {
                waitingForPermission = waiting;
                if (!waiting) lastActivity = Date.now();
              },
            })
          )
          .catch((err: unknown) => {
            runError = runError ?? (err instanceof Error ? err.message : String(err));
            finish();
          });
        return;
      }
      if (tracker.note(frame)) {
        runError =
          runError ??
          `Tool call limit exceeded: more than ${ORG_RUNAWAY_CAPS.MAX_TOOL_CALLS_PER_TURN} tool calls in one Organization turn`;
        finished = true;
        void cancelCoreTurn(conversationId, turnId);
        settle();
        return;
      }
      if (frame.type === 'content' || frame.type === 'text') {
        const text = frameText(frame);
        if (text) {
          const id = typeof frame.msg_id === 'string' ? frame.msg_id : '';
          const previous = frame.replace ? '' : (fragments.get(id) ?? '');
          fragments.set(id, previous + text);
          sawContent = true;
        }
        if (frame.status === 'finish' && !turnId) turnId = frameTurnId(frame);
      }
      if (frame.type === 'finish') {
        if (!turnId) turnId = frameTurnId(frame);
        finish();
      }
    });
    socket.addEventListener('error', () => {
      runError = runError ?? 'Organization backend stream disconnected';
      finish();
    });
    socket.addEventListener('close', settle);
    signal.addEventListener(
      'abort',
      () => {
        void cancelCoreTurn(conversationId, turnId);
        settle();
      },
      { once: true }
    );
  });

  try {
    await onDispatching?.();
    const dispatched = await backendFetch(`/api/conversations/${encodeURIComponent(conversationId)}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: prompt,
        ...(files?.length ? { files } : {}),
      }),
    });
    if (!dispatched.ok) {
      const body = await dispatched.text().catch(() => '');
      throw new Error(`Organization backend message dispatch failed (${dispatched.status}): ${body}`);
    }
    const dispatchedJson = (await dispatched.json().catch(() => ({}))) as {
      turn_id?: unknown;
      turnId?: unknown;
      data?: { turn_id?: unknown; turnId?: unknown };
    };
    const ack = dispatchedJson.data ?? dispatchedJson;
    turnId =
      (typeof ack.turn_id === 'string' ? ack.turn_id : undefined) ??
      (typeof ack.turnId === 'string' ? ack.turnId : undefined) ??
      turnId;
    if (turnId) await onAcknowledged?.(turnId);
    await framePromise;
    await permissionChain.catch((): void => undefined);
  } finally {
    try {
      socket.close();
    } catch {
      // already closed
    }
  }
  signal.throwIfAborted();
  if (runError) throw new Error(runError);
  const summary = [...fragments.values()].join('\n\n').trim();
  if (!summary) throw new Error('Organization backend returned an empty response');
  return { summary, turnId };
}

async function createCoreConversation(params: {
  name: string;
  assistantId: string;
  isAcp: boolean;
  model?: ResolvedModel;
  skillIds: string[];
  workspace: string;
  sessionMcpServers: unknown[];
  runId: string;
  projectId?: string;
  orgConversationId?: string;
}): Promise<string> {
  const extra: Record<string, unknown> = {
    workspace: params.workspace,
    custom_workspace: true,
    selected_session_mcp_servers: params.sessionMcpServers,
    mode: 'organization',
    org_run_id: params.runId,
    ...(params.projectId ? { org_project_id: params.projectId } : {}),
    ...(params.orgConversationId ? { orgConversationId: params.orgConversationId } : {}),
    ...(params.isAcp && params.model ? { current_model_id: params.model.use_model } : {}),
  };
  const body = buildCreateConversationBody({
    name: params.name,
    mode: 'organization',
    assistant: { id: params.assistantId },
    extra,
    ...(!params.isAcp && params.model
      ? {
          model: {
            id: params.model.id,
            use_model: params.model.use_model,
            name: '',
            platform: '',
            base_url: '',
            api_key: '',
          } as TProviderWithModel,
        }
      : {}),
  });
  if (params.skillIds.length) body.preset_enabled_skills = params.skillIds;
  const created = await backendJson<{ id?: string; conversation_id?: string } & Record<string, unknown>>(
    '/api/conversations',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      retryPost: false,
    }
  );
  const conversationId =
    (typeof created.id === 'string' ? created.id : undefined) ??
    (typeof created.conversation_id === 'string' ? created.conversation_id : undefined);
  if (!conversationId) throw new Error('Organization backend did not return a conversation id');
  return conversationId;
}

/**
 * Execute one Organization directive turn in the main process for any target
 * type. Durable checkpoints make crash recovery exactly-once: a recorded
 * finished/acknowledged turn is replayed or reconciled from backend evidence,
 * never re-dispatched blindly.
 */
export async function runOrgDirectiveStep(params: OrgDirectiveStepParams): Promise<{
  success: boolean;
  summary: string;
  resultPayload?: unknown;
}> {
  // Exactly-once replay first: a recorded finished/acknowledged/dispatching
  // checkpoint is reconciled from persisted + backend evidence before any
  // target resolution, so recovery never depends on current org data and
  // never re-dispatches work that may already have reached the backend.
  const prior = parseCheckpoint(await orgRunManager.getRun(params.runId));
  if (prior?.stage === 'finished' && prior.summary) {
    return { success: true, summary: prior.summary, resultPayload: prior };
  }
  let reconciledConversationId: string | undefined;
  if (prior?.stage === 'acknowledged') {
    const reconciled = await reconcileAcknowledgedTurn(prior).catch((): undefined => undefined);
    if (!reconciled) {
      throw new Error(
        'Organization run was dispatched but its terminal backend response is unavailable; refusing to dispatch duplicate work.'
      );
    }
    return {
      success: true,
      summary: reconciled.summary,
      resultPayload: { ...prior, stage: 'finished', turnId: reconciled.turnId, summary: reconciled.summary },
    };
  }
  if (prior?.stage === 'dispatching') {
    const reconciliation = await reconcileDispatchingTurn(prior, params.directive).catch(
      (): DispatchReconciliation => ({ kind: 'unresolvable' })
    );
    if (reconciliation.kind === 'finished') {
      return {
        success: true,
        summary: reconciliation.summary,
        resultPayload: { ...prior, stage: 'finished', turnId: reconciliation.turnId, summary: reconciliation.summary },
      };
    }
    if (reconciliation.kind === 'unresolvable') {
      throw new Error(
        'Organization run may have reached the backend before termination and cannot be reconciled from persisted evidence; refusing to dispatch duplicate work.'
      );
    }
    reconciledConversationId = reconciliation.conversationId;
  }

  const resolved = await resolveOrgTarget({
    targetType: params.targetType,
    targetId: params.targetId,
    agentId: params.agentId,
    projectId: params.projectId,
    departmentId: params.departmentId,
    teamId: params.teamId,
    fromNodeId: params.fromNodeId,
    toNodeId: params.toNodeId,
  }).catch((err: unknown) => {
    // Preserve the historical fail-closed wording for unbound project work.
    if (params.targetType === 'project_head' || params.projectId) {
      throw new Error(
        `Organization directive execution requires a scoped Organization project: ${err instanceof Error ? err.message : String(err)}`
      );
    }
    throw err;
  });

  const workspace = await resolveEffectiveScope(resolved.workspacePath);
  const budget = enforceModelCallBudget({
    runId: params.runId,
    agentRole: resolved.mcpRole,
    departmentId: resolved.deptId,
    teamId: resolved.teamId,
    departmentTeamIds: resolved.department ? resolved.department.teams.map((t) => t.id) : undefined,
  });
  if (!budget.allowed) {
    throw new Error(budget.reason ?? 'Organization budget limit reached; directive paused before the model call.');
  }

  const resolvedAssistant = await resolveAssistantAndModel(resolved);
  const targetSignature = {
    targetType: resolved.targetType,
    targetId: resolved.agent.id,
    workspace,
    assistantId: resolvedAssistant.assistantId,
  };

  let conversationId = reconciledConversationId ?? params.backendConversationId;
  let createdNewConversation = false;
  if (
    !reconciledConversationId &&
    prior?.conversationId &&
    prior.workspace === workspace &&
    prior.assistantId === resolvedAssistant.assistantId
  ) {
    conversationId = prior.conversationId;
  }
  if (conversationId && !prior) {
    // Reused backend conversation: verify it still exists, else recreate below.
    const existing = await readCoreConversation(conversationId);
    if (!existing) conversationId = undefined;
  }

  const directoryBlock = await buildDirectoryBlock(resolved);
  const knowledgeBlock = await buildKnowledgeBlock(resolved, conversationId);
  const handbookBlock = (
    await handbookService
      .getInjectedBlock({
        memberKey: `org:${resolved.agent.id}`,
        conversationId,
        model: resolvedAssistant.model?.use_model,
      })
      .catch((): null => null)
  )?.promptBlock;

  const finishTurn = async (result: {
    conversationId: string;
    turnId?: string;
    summary: string;
  }): Promise<{ success: boolean; summary: string; resultPayload: DispatchCheckpoint }> => {
    const checkpoint: DispatchCheckpoint = {
      stage: 'finished',
      conversationId: result.conversationId,
      workspace,
      assistantId: resolvedAssistant.assistantId,
      turnId: result.turnId,
      summary: result.summary,
      ...targetSignature,
    };
    await saveCheckpoint(params.runId, checkpoint);
    return { success: true, summary: result.summary, resultPayload: checkpoint };
  };

  try {
    if (!conversationId) {
      const mcpServer = await buildOrgSessionMcpServer({
        role: resolved.mcpRole,
        agentId: resolved.agent.id,
        deptId: resolved.deptId,
        teamId: resolved.teamId,
        projectId: resolved.projectId,
        deptWorkspacePath: resolved.workspacePath,
        approvalPolicy: resolved.approvalPolicy,
        runId: params.runId,
        depth: params.depth,
      });
      conversationId = await createCoreConversation({
        name: `Org: ${resolved.agent.name}`,
        assistantId: resolvedAssistant.assistantId,
        isAcp: resolvedAssistant.isAcp,
        model: resolvedAssistant.model,
        skillIds: resolvedAssistant.skillIds,
        workspace,
        sessionMcpServers: [mcpServer],
        runId: params.runId,
        projectId: resolved.projectId,
        orgConversationId: params.backendConversationId,
      });
      createdNewConversation = true;
    }

    const prepared: DispatchCheckpoint = {
      stage: 'prepared',
      conversationId,
      workspace,
      assistantId: resolvedAssistant.assistantId,
      ...targetSignature,
    };
    await saveCheckpoint(params.runId, prepared);

    const systemPrefix =
      createdNewConversation && resolvedAssistant.systemPrompt ? `${resolvedAssistant.systemPrompt}\n\n` : '';
    const prompt = [systemPrefix, directoryBlock, handbookBlock, knowledgeBlock, params.directive]
      .filter((part) => typeof part === 'string' && part.trim())
      .join('\n\n');

    const result = await executeCoreTurn({
      conversationId,
      prompt,
      files: params.files,
      runId: params.runId,
      agentName: resolved.agent.name,
      signal: params.signal,
      onDispatching: () => saveCheckpoint(params.runId, { ...prepared, stage: 'dispatching' }),
      onAcknowledged: (turnId) => saveCheckpoint(params.runId, { ...prepared, stage: 'acknowledged', turnId }),
    });
    return await finishTurn({ conversationId, turnId: result.turnId, summary: result.summary });
  } finally {
    releaseKnowledgeLocks(resolved);
  }
}

/**
 * Whether an interrupted run can be resumed exactly-once: finished and
 * prepared runs always can; acknowledged/dispatching runs only when backend
 * evidence (or a provably-unsent dispatch) reconciles them.
 */
export async function canResumeOrgDirective(runId: string): Promise<boolean> {
  const run = await orgRunManager.getRun(runId);
  if (run?.status !== 'interrupted') return false;
  const checkpoint = parseCheckpoint(run);
  if (!checkpoint) return false;
  if (checkpoint.stage === 'prepared' || checkpoint.stage === 'finished') return true;
  if (checkpoint.stage === 'acknowledged') {
    return Boolean(await reconcileAcknowledgedTurn(checkpoint).catch((): undefined => undefined));
  }
  const reconciliation = await reconcileDispatchingTurn(checkpoint, run.directive ?? '').catch(
    (): DispatchReconciliation => ({ kind: 'unresolvable' })
  );
  return reconciliation.kind !== 'unresolvable';
}
