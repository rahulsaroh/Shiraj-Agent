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

import type { ChatFileRef } from '@/common/types/chatFile';
import { isBareAssistant, mergeAssistantPersona } from '@/common/team/assistantRuntimeResolver';
import { FOLDER_BOUND_CONVERSATION_ERROR, orgFolderBoundaryService } from './orgFolderBoundaryService';
import { reserveVerification, CONFINED_BACKEND_ID } from './confined/verification';
import { confinedRun, openRunSocket } from './confined/pipeClient';
import { computeAionrsUsageDelta, readAionrsSessionUsage } from '@process/backend';
import { setTimeout as delay } from 'node:timers/promises';
import { buildCreateConversationBody } from '@/common/adapter/apiModelMapper';
import type { TokenUsageData, TProviderWithModel } from '@/common/config/storage';
import type { OrgAgentModelConfig, OrgConversation, OrgProject } from '@/types/organization';
import { createLogger } from '@/common/utils/logger';
import { emitOrgEvent } from './orgEventBus';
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
  probeCoreConversation,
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
  buildDynamicKnowledgeCatalogHint,
  matchKnowledgeReposFromDirective,
} from '../knowledgeRepo/knowledgeRepoRouting';
import {
  answerPermissionFrame,
  cancelCoreTurn,
  OrgTurnFrameTracker,
  parsePermissionFrame,
} from './orgPermissionBroker';
import { resolveEffectiveScope } from './orgScope';
import {
  assertRunTokenBudget,
  extractTokenUsageFromFrame,
  filterUnchangedContextBlocks,
  recordTurnUsageFromFrame,
} from './orgTokenBudget';
import { buildOrgSessionMcpServer } from './orgSessionMcp';
import { orgStorageService, readAutoApproveMode } from './orgStorageService';
import { resolveOrgTarget, type OrgResolvedTarget } from './orgTargetResolver';
import { orgRunManager } from './orgRunManager';
import { mainTokenOptimizer } from '@process/backend/tokenOptimization';

export {
  OrgTurnFrameTracker,
  resolveOrgDirectivePermission,
  _resetOrgDirectivePermissionsForTests,
} from './orgPermissionBroker';

const logger = createLogger('orgExecutionService');

export { readAutoApproveMode, setOrgBackendPortProviderForTests };

export const DEFAULT_ORG_AGENT_TIMEOUT_SECONDS = 300;

/**
 * Parse a persisted `aionui:org-agent-timeout-seconds` setting value.
 * Honors `0` ("Set to 0 to disable") instead of treating it as unset.
 */
export function parseOrgAgentTimeoutSeconds(raw: unknown): number {
  if (raw === null || raw === undefined) return DEFAULT_ORG_AGENT_TIMEOUT_SECONDS;
  let candidate: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return DEFAULT_ORG_AGENT_TIMEOUT_SECONDS;
    try {
      candidate = JSON.parse(trimmed);
    } catch {
      candidate = Number(trimmed);
    }
  }
  const parsed = typeof candidate === 'number' ? candidate : Number(candidate);
  if (Number.isFinite(parsed) && parsed >= 0) {
    return Math.min(3600, Math.round(parsed));
  }
  return DEFAULT_ORG_AGENT_TIMEOUT_SECONDS;
}

/**
 * Compute inactivity watchdog limit in milliseconds, or `null` when disabled (`0`).
 * Pre-content turns are guaranteed at least 120s without truncating larger configured limits.
 */
export function computeOrgInactivityLimitMs(timeoutSeconds: number, sawContent: boolean): number | null {
  if (!Number.isFinite(timeoutSeconds) || timeoutSeconds <= 0) return null;
  const floorMs = sawContent ? 45_000 : 120_000;
  return Math.max(timeoutSeconds * 1000, floorMs);
}

async function readAgentTimeoutSeconds(): Promise<number> {
  try {
    const raw = await orgStorageService.loadData('aionui:org-agent-timeout-seconds');
    return parseOrgAgentTimeoutSeconds(raw);
  } catch {
    return DEFAULT_ORG_AGENT_TIMEOUT_SECONDS;
  }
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

/** Recovered/resumed runs only carry the backend conversation id, so re-read the
 * thread's pinned CLI from durable org storage instead of dropping the override. */
async function lookupPinnedConversation(backendConversationId?: string): Promise<OrgConversation | undefined> {
  if (!backendConversationId) return undefined;
  const bundle = await orgStorageService.getFullBundle().catch((): null => null);
  return bundle?.conversations?.find((c: OrgConversation) => c.backendConversationId === backendConversationId);
}

/**
 * Resolve assistant + model from the backend catalogs, mirroring the former
 * renderer engine fallback order: linked assistant → ACP-preferred / aionrs
 * preferred; explicit member model (never substituted when unavailable, the
 * caller fails the run) → linked assistant model → Root CEO model → first
 * enabled provider model.
 */
/** Resolve saved Organization settings for a newly dispatched direct conversation. */
function resolveSavedRuntime(target: OrgResolvedTarget):
  | {
      assistantId?: string;
      model?: string;
      providerId?: string;
      modelName?: string;
      thoughtLevel?: string;
    }
  | undefined {
  const { agent, project, department, targetType } = target;
  const defaults = project ? project.cliDefaults : department?.cliDefaults;
  if (defaults) {
    const isLeader = project
      ? targetType === 'project_head' ||
        Boolean(project.leadAssistantId && [agent.id, agent.canonicalAgentId].includes(project.leadAssistantId))
      : agent.id === department?.departmentCeoAgent.id;
    const matched = isLeader
      ? { assistantId: defaults.leaderAssistantId, model: defaults.leaderModel }
      : (defaults.byMemberId?.[agent.id] ?? defaults.byMemberName?.[agent.name.trim().toLowerCase()]);
    if (matched?.assistantId) return matched;
  }
  if (agent.permanentCli?.assistantId) {
    return {
      assistantId: agent.permanentCli.assistantId,
      model: agent.permanentCli.model,
      providerId: agent.permanentCli.providerId,
      modelName: agent.permanentCli.modelName,
      thoughtLevel: agent.permanentCli.thoughtLevel,
    };
  }
  return undefined;
}

async function resolveAssistantAndModel(
  target: OrgResolvedTarget,
  assistantIdOverride?: string,
  assistantModel?: OrgAgentModelConfig
): Promise<{
  assistantId: string;
  isAcp: boolean;
  runtimeModelId?: string;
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
  let pinnedAssistant: AssistantSummary | undefined;
  if (assistantIdOverride) {
    pinnedAssistant = enabled.find((a) => a.id === assistantIdOverride);
    if (!pinnedAssistant) {
      throw new Error(`Selected CLI assistant is unavailable: ${assistantIdOverride}`);
    }
  }
  const linkedId = pinnedAssistant ? undefined : agent.linkedAssistantId || agent.canonicalAgentId;
  const personaAssistant =
    enabled.find((a) => a.id === (agent.linkedAssistantId || agent.canonicalAgentId)) ??
    assistants.find((a) => a.id === (agent.linkedAssistantId || agent.canonicalAgentId));
  const requestedBackend = (agent.assistant_backend || '').trim().toLowerCase();
  let isAcp = requestedBackend === 'acp';
  let assistantId = '';
  let resolvedAssistant = pinnedAssistant ?? enabled.find((a) => a.id === linkedId);
  if (!resolvedAssistant && requestedBackend && requestedBackend !== 'acp' && requestedBackend !== 'aionrs') {
    resolvedAssistant = enabled.find(
      (a) =>
        (typeof a.agent?.acp_backend === 'string' && a.agent.acp_backend.toLowerCase() === requestedBackend) ||
        (typeof a.agent?.type === 'string' && a.agent.type.toLowerCase() === requestedBackend) ||
        a.id.toLowerCase().includes(requestedBackend)
    );
  }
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

  // Decouple persona from execution runtime so built-in rules & skills survive CLI switches.
  const effectivePersonaSource =
    personaAssistant && !isBareAssistant(personaAssistant) ? personaAssistant : resolvedAssistant;
  const baseSkills = Array.isArray(effectivePersonaSource?.enabled_skills)
    ? effectivePersonaSource.enabled_skills.map((s) => (typeof s === 'string' ? s : s.id || '')).filter(Boolean)
    : [];
  const runtimeSkills = Array.isArray(resolvedAssistant?.enabled_skills)
    ? resolvedAssistant.enabled_skills.map((s) => (typeof s === 'string' ? s : s.id || '')).filter(Boolean)
    : [];
  const memberSkillIds = Array.isArray(agent.skills)
    ? agent.skills.map((s) => (typeof s === 'string' ? s.trim() : '')).filter(Boolean)
    : [];
  const mergedPersona = mergeAssistantPersona({
    baseSkills: Array.from(new Set([...baseSkills, ...runtimeSkills])),
    baseSystemPrompt: effectivePersonaSource?.rules?.content || resolvedAssistant?.rules?.content || '',
    memberSkills: memberSkillIds,
    memberSystemPrompt: agent.systemPrompt || '',
  });
  const skillIds = mergedPersona.skillIds;

  if (isAcp) {
    // CLI model IDs belong to the assistant runtime and need no API provider entry.
    return {
      assistantId,
      isAcp,
      runtimeModelId: (pinnedAssistant ? assistantModel : agent.model)?.modelId?.trim() || undefined,
      systemPrompt: mergedPersona.systemPrompt,
      skillIds,
    };
  }

  let providers: ProviderSummary[] = [];
  try {
    providers = (await backendJson<ProviderSummary[]>('/api/providers')) ?? [];
  } catch {
    providers = [];
  }

  if (pinnedAssistant) {
    const configuredModels = pinnedAssistant.models ?? [];
    const eligibleProviders = configuredModels.length
      ? providers.map((provider) => ({
          ...provider,
          models: provider.models?.filter((model) => configuredModels.includes(model)),
        }))
      : providers;
    const selectedModel = assistantModel ? matchProvider(eligibleProviders, assistantModel) : undefined;
    if (assistantModel && !selectedModel) {
      throw new Error(`Model "${assistantModel.modelId}" is unavailable for the selected assistant.`);
    }
    const firstProvider = eligibleProviders.find((provider) => provider.enabled !== false && provider.models?.length);
    const firstModel = firstProvider?.models?.[0];
    const model =
      selectedModel ??
      (agent.model ? matchProvider(eligibleProviders, agent.model) : undefined) ??
      (firstProvider && firstModel
        ? { id: firstProvider.id, use_model: firstModel, provider_id: firstProvider.id }
        : undefined);
    return {
      assistantId,
      isAcp,
      systemPrompt: mergedPersona.systemPrompt,
      skillIds,
      model,
    };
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

  return {
    assistantId,
    isAcp,
    systemPrompt: mergedPersona.systemPrompt,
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

function getMemberIdentityKeys(agent: { id: string; canonicalAgentId?: string; linkedAssistantId?: string }): string[] {
  const keys = [`org:${agent.id}`];
  if (agent.canonicalAgentId && agent.canonicalAgentId !== agent.id) {
    keys.push(`org:${agent.canonicalAgentId}`);
  }
  if (
    agent.linkedAssistantId &&
    agent.linkedAssistantId !== agent.id &&
    agent.linkedAssistantId !== agent.canonicalAgentId
  ) {
    keys.push(`org:${agent.linkedAssistantId}`);
  }
  return Array.from(new Set(keys));
}

async function buildKnowledgeBlock(
  target: OrgResolvedTarget,
  conversationId?: string,
  directive?: string
): Promise<{ block: string; lockedRepoIds: string[] }> {
  try {
    const memberKeys = getMemberIdentityKeys(target.agent);
    const memberKey = memberKeys[0];
    const memberAssigns = memberKeys
      .map((key) => knowledgeRepoService.getAssignment(key))
      .filter((a): a is NonNullable<typeof a> => Boolean(a));
    const memberRepoIds = memberAssigns.flatMap((a) => a.repoIds || []);
    const memberHint = memberAssigns.find((a) => a.whenToUseHint)?.whenToUseHint;
    const projectAssign = target.projectId
      ? knowledgeRepoService.getAssignment(`project:${target.projectId}`)
      : undefined;
    const allRepos = knowledgeRepoService.listRepos();
    const matchedRepos = directive ? matchKnowledgeReposFromDirective(directive, allRepos) : [];
    const repoIds = Array.from(
      new Set([
        ...memberRepoIds,
        ...(projectAssign?.repoIds || []),
        ...(target.project?.context?.repos || []),
        ...matchedRepos.map((repo) => repo.id),
      ])
    ).filter(Boolean);

    const blocks: string[] = [];
    if (repoIds.length > 0) {
      const result = await knowledgeRepoService.buildEffectiveInstructions({
        memberKey,
        conversationId,
        memberName: target.agent.name,
        repoIds,
        whenToUseHint: memberHint || projectAssign?.whenToUseHint,
      });
      knowledgeRepoService.setAgentTaskRunning(repoIds, true);
      if (result.instructions) {
        blocks.push(result.instructions);
      }
    }

    const catalogHint = buildDynamicKnowledgeCatalogHint(allRepos, new Set(repoIds));
    if (catalogHint) {
      blocks.push(catalogHint);
    }

    return { block: blocks.join('\n\n'), lockedRepoIds: repoIds };
  } catch {
    return { block: '', lockedRepoIds: [] };
  }
}

function releaseKnowledgeLocks(target: OrgResolvedTarget, extraRepoIds: string[] = []): void {
  try {
    const memberRepoIds = getMemberIdentityKeys(target.agent).flatMap(
      (key) => knowledgeRepoService.getAssignment(key)?.repoIds || []
    );
    const projectAssign = target.projectId
      ? knowledgeRepoService.getAssignment(`project:${target.projectId}`)
      : undefined;
    const repoIds = Array.from(
      new Set([
        ...memberRepoIds,
        ...(projectAssign?.repoIds || []),
        ...(target.project?.context?.repos || []),
        ...extraRepoIds,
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
  /** Explicit worker identity; set only by bounded worker spawns. */
  workerProfile?: 'coordinator' | 'worker';
  projectId?: string;
  departmentId?: string;
  teamId?: string;
  folderPath?: string;
  targetType?: OrgResolvedTarget['targetType'];
  targetId?: string;
  agentId?: string;
  backendConversationId?: string;
  /** Thread-level assistant/CLI override; wins over the agent default when set. */
  assistantId?: string;
  assistantModel?: OrgAgentModelConfig;
  assistantThoughtLevel?: string;
  files?: ChatFileRef[];
  systemPrompt?: string;
  sessionContext?: string;
  historyFallback?: string;
  fromNodeId?: string;
  toNodeId?: string;
}

type ExecuteCoreTurnParams = {
  conversationId: string;
  prompt: string;
  files?: ChatFileRef[];
  runId: string;
  projectId?: string;
  agentName: string;
  signal: AbortSignal;
  onDispatching?: () => Promise<void>;
  onDispatchRejected?: () => Promise<void>;
  onAcknowledged?: (turnId: string) => Promise<void>;
};

async function reconcileTimedOutTurn(
  conversationId: string,
  turnId: string | undefined
): Promise<{ state: 'finished'; turnId?: string; summary: string } | { state: 'not_finished' }> {
  if (!turnId) return { state: 'not_finished' };
  try {
    const conversation = await readCoreConversation(conversationId);
    if (!conversation || conversation.id !== conversationId) return { state: 'not_finished' };
    const runtimeState = (conversation as { runtime?: { state?: unknown } }).runtime?.state;
    const isIdle = conversation.isProcessing === false || runtimeState === 'idle';
    if (conversation.isProcessing === true || (conversation.status !== 'finished' && !isIdle)) {
      return { state: 'not_finished' };
    }
    const matching = (conversation.messages ?? []).filter((frame) => liveCoreTurnId(frame) === turnId);
    if (matching.some((frame) => frame.status === 'error' || frame.type === 'error')) {
      return { state: 'not_finished' };
    }
    const answers = matching
      .filter(
        (frame) =>
          frame.position === 'left' &&
          (frame.status === 'finish' || frame.type === 'finish') &&
          (frame.type === 'text' || frame.type === 'content' || frame.type === 'finish')
      )
      .map((frame) => frameText(frame))
      .filter((text) => text.trim().length > 0);
    if (answers.length === 0) return { state: 'not_finished' };
    return { state: 'finished', turnId, summary: answers.join('\n\n').trim() };
  } catch {
    return { state: 'not_finished' };
  }
}

function liveCoreTurnId(frame: Record<string, unknown>): string | undefined {
  // The send acknowledgement uses AionCore's turn ID. Codex also sends
  // backend_turn_id, which identifies its native turn and can differ.
  if (typeof frame.turn_id === 'string' && frame.turn_id) return frame.turn_id;
  if (typeof frame.turnId === 'string' && frame.turnId) return frame.turnId;
  const runtime = frame.runtime as { turn_id?: unknown; turnId?: unknown } | undefined;
  if (typeof runtime?.turn_id === 'string' && runtime.turn_id) return runtime.turn_id;
  if (typeof runtime?.turnId === 'string' && runtime.turnId) return runtime.turnId;
  return frameTurnId(frame);
}

/**
 * Send one directive to an AionCore conversation and stream the reply to
 * completion in the main process. Permission frames are brokered (auto-approve
 * policy or `org.approvalRequested` event + typed decision), tool frames are
 * counted against the runaway cap, and an inactivity watchdog cancels stale
 * turns — all without any renderer window.
 */
export async function executeCoreTurn(params: ExecuteCoreTurnParams): Promise<{
  summary: string;
  turnId: string | undefined;
  tokenUsage?: TokenUsageData;
  contextLimit?: number;
}> {
  const {
    conversationId,
    prompt,
    files,
    runId,
    projectId,
    agentName,
    signal,
    onDispatching,
    onDispatchRejected,
    onAcknowledged,
  } = params;
  const tracker = new OrgTurnFrameTracker();
  let activity: 'waitingForModel' | 'responding' | 'tool' | 'approval' | undefined;
  const reportActivity = (phase: NonNullable<typeof activity>, toolFrame?: Record<string, unknown>) => {
    if (activity === phase && !toolFrame) return;
    activity = phase;
    emitOrgEvent('org.directiveActivity', { runId, phase, toolFrame });
  };
  const autoApproveMode = await readAutoApproveMode();
  const timeoutSeconds = await readAgentTimeoutSeconds();
  let lastActivity = Date.now();
  let sawContent = false;
  let waitingForPermission = false;
  let finished = false;
  let reconcilingTimeout = false;
  let runError: string | undefined;
  let turnId: string | undefined;
  let latestTokenUsage: TokenUsageData | undefined;
  let latestContextLimit: number | undefined;
  let sawStreamUsage = false;
  let watchdogTicks = 0;
  const baselineSessionUsage = await readAionrsSessionUsage(conversationId).catch((): null => null);
  const fragments = new Map<string, string>();
  let permissionChain: Promise<void> = Promise.resolve();
  let accepted = false;
  let pendingFrames: Array<{ channel?: string; frame: Record<string, unknown> }> | undefined;
  let handleFrame!: (frame: Record<string, unknown>) => void;
  let handleTurnCompleted!: (frame: Record<string, unknown>) => void;
  const listenerLifetime = new AbortController();

  const active = confinedRun.getStore();
  const socket = active
    ? openRunSocket(active)
    : new WebSocket(orgBackendUrl('/ws').replace('http://', 'ws://').replace('https://', 'wss://'));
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
      if (!accepted || finished) return;
      watchdogTicks += 1;
      if (!sawStreamUsage && watchdogTicks % 2 === 0) {
        void readAionrsSessionUsage(conversationId)
          .then((snapshot) => {
            if (finished || sawStreamUsage || !snapshot?.usage) return;
            const delta = computeAionrsUsageDelta(snapshot.usage, baselineSessionUsage?.usage);
            if (!delta || delta.total_tokens <= 0) return;
            if (latestTokenUsage && latestTokenUsage.total_tokens === delta.total_tokens) return;
            latestTokenUsage = delta;
            lastActivity = Date.now();
            emitOrgEvent('org.directiveActivity', {
              runId,
              phase: 'usage',
              tokenUsage: delta,
              ...(latestContextLimit !== undefined ? { contextLimit: latestContextLimit } : {}),
            });
          })
          .catch(() => {});
      }
      if (waitingForPermission || reconcilingTimeout) return;
      const limitMs = computeOrgInactivityLimitMs(timeoutSeconds, sawContent);
      if (limitMs === null) return;
      if (Date.now() - lastActivity > limitMs) {
        reconcilingTimeout = true;
        void reconcileTimedOutTurn(conversationId, turnId)
          .then((recovered) => {
            if (finished) return;
            if (recovered.state === 'finished') {
              logger.info(
                `[orgExecution] watchdog recovered already-finished turn ${recovered.turnId ?? turnId ?? 'unknown'} for ${conversationId} via REST reconciliation`
              );
              fragments.clear();
              fragments.set('reconciled-final', recovered.summary);
              finish();
              return;
            }
            runError = `Organization agent inactivity timeout after ${Math.round(limitMs / 1000)}s`;
            finished = true;
            void cancelCoreTurn(conversationId, turnId);
            settle();
          })
          .finally(() => {
            reconcilingTimeout = false;
          });
      }
    }, 1000);
    const finish = () => {
      finished = true;
      clearInterval(watchdog);
      settle();
    };
    listenerLifetime.signal.addEventListener('abort', finish, { once: true });
    socket.addEventListener('message', (event: { data: unknown }) => {
      let raw: Record<string, unknown>;
      try {
        raw = JSON.parse(String(event.data)) as Record<string, unknown>;
      } catch {
        return;
      }
      // Stream frames arrive enveloped as { name/event: 'message.stream', data: frame };
      // `turn.completed` signals terminal turn state independently of `message.stream`.
      let frame: Record<string, unknown> = raw;
      const channel = (raw.name ?? raw.event) as string | undefined;
      if (channel !== undefined) {
        if (channel !== 'message.stream' && channel !== 'turn.completed') return;
        frame = (raw.data ?? raw.payload) as Record<string, unknown>;
        if (!frame || typeof frame !== 'object') return;
      }
      const frameConversationId =
        frame.conversation_id ??
        frame.conversationId ??
        (channel === 'turn.completed' ? (frame.session_id ?? frame.sessionId) : undefined);
      if (frameConversationId !== conversationId) return;
      if (channel !== 'turn.completed' && frame.position === 'right') return;
      if (accepted) {
        if (channel === 'turn.completed') handleTurnCompleted(frame);
        else handleFrame(frame);
      } else {
        pendingFrames?.push({ channel, frame });
      }
    });
    handleTurnCompleted = (frame) => {
      if (finished) return;
      const completedTurnId = liveCoreTurnId(frame);
      if (!turnId || completedTurnId !== turnId) return;
      const status = typeof frame.status === 'string' ? frame.status.toLowerCase() : '';
      if (status === 'pending' || status === 'running') return;
      lastActivity = Date.now();
      if (status === 'error' || status === 'failed' || frame.state === 'error') {
        const errorText =
          (typeof frame.error === 'string' && frame.error.trim()) ||
          (typeof frame.detail === 'string' && frame.detail.trim()) ||
          frameText(frame) ||
          'Organization backend reported a failed turn';
        runError = runError ?? errorText;
        finish();
        return;
      }
      const existingSummary = [...fragments.values()].join('\n\n').trim();
      if (!existingSummary) {
        const lastMessage = (frame.last_message ?? frame.lastMessage) as Record<string, unknown> | undefined;
        if (lastMessage && typeof lastMessage === 'object') {
          const lastText = frameText(lastMessage).trim();
          if (lastText) {
            const msgId = typeof lastMessage.id === 'string' && lastMessage.id ? lastMessage.id : 'turn-completed';
            fragments.set(msgId, lastText);
          }
        }
      }
      finish();
    };
    handleFrame = (frame) => {
      if (finished) return;
      const incomingTurnId = liveCoreTurnId(frame);
      if (turnId && incomingTurnId && incomingTurnId !== turnId) return;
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
              projectId,
              agentName,
              signal,
              autoApproveMode,
              markWaiting: (waiting) => {
                waitingForPermission = waiting;
                if (waiting) {
                  reportActivity('approval');
                } else {
                  lastActivity = Date.now();
                  if (activity === 'approval') {
                    reportActivity('waitingForModel');
                  }
                }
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
      if (frame.type === 'tool_group' || frame.type === 'acp_tool_call' || frame.type === 'tool_call') {
        reportActivity('tool', frame);
      }
      if (frame.type === 'thought' || frame.type === 'thinking') {
        const thought = frame.data as
          | { status?: string; subject?: string; description?: string; content?: string }
          | undefined;
        const thoughtText =
          [thought?.subject, thought?.description, thought?.content]
            .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
            .join(': ') || frameText(frame);
        if (thought?.status !== 'done') {
          activity = 'waitingForModel';
          emitOrgEvent('org.directiveActivity', {
            runId,
            phase: 'thought',
            text: thoughtText || undefined,
          });
        }
      }
      if (frame.type === 'content' || frame.type === 'text') {
        const text = frameText(frame);
        if (text) {
          activity = 'responding';
          emitOrgEvent('org.directiveActivity', {
            runId,
            phase: 'responding',
            text,
            replace: Boolean(frame.replace),
          });
          const id = typeof frame.msg_id === 'string' ? frame.msg_id : '';
          const previous = frame.replace ? '' : (fragments.get(id) ?? '');
          fragments.set(id, previous + text);
          sawContent = true;
        }
        if (frame.status === 'finish' && !turnId) turnId = incomingTurnId;
      }
      if (frame.type === 'acp_context_usage') {
        const extracted = extractTokenUsageFromFrame(frame);
        if (extracted) {
          sawStreamUsage = true;
          const mergedUsage: TokenUsageData = {
            ...extracted.usage,
            ...(!extracted.usage.breakdown && latestTokenUsage?.breakdown
              ? { breakdown: latestTokenUsage.breakdown }
              : {}),
            ...(!extracted.usage.cost && latestTokenUsage?.cost ? { cost: latestTokenUsage.cost } : {}),
          };
          latestTokenUsage = mergedUsage;
          if (extracted.contextLimit !== undefined) latestContextLimit = extracted.contextLimit;
          emitOrgEvent('org.directiveActivity', {
            runId,
            phase: 'usage',
            tokenUsage: mergedUsage,
            ...(latestContextLimit !== undefined ? { contextLimit: latestContextLimit } : {}),
          });
        }
        return;
      }
      if (frame.type === 'finish') {
        if (!turnId) turnId = incomingTurnId;
        // The turn is the only thing that knows what it spent, so its counters
        // are recorded here, attributed to the run that asked for the work.
        void recordTurnUsageFromFrame(runId, turnId ?? null, frame);
        const extracted = extractTokenUsageFromFrame(frame);
        if (extracted) {
          sawStreamUsage = true;
          const mergedUsage: TokenUsageData = {
            ...extracted.usage,
            ...(!extracted.usage.breakdown && latestTokenUsage?.breakdown
              ? { breakdown: latestTokenUsage.breakdown }
              : {}),
            ...(!extracted.usage.cost && latestTokenUsage?.cost ? { cost: latestTokenUsage.cost } : {}),
            ...(extracted.usage.context_tokens === undefined && latestTokenUsage?.context_tokens !== undefined
              ? { context_tokens: latestTokenUsage.context_tokens }
              : {}),
          };
          latestTokenUsage = mergedUsage;
          if (extracted.contextLimit !== undefined) latestContextLimit = extracted.contextLimit;
          emitOrgEvent('org.directiveActivity', {
            runId,
            phase: 'usage',
            tokenUsage: mergedUsage,
            ...(latestContextLimit !== undefined ? { contextLimit: latestContextLimit } : {}),
          });
        }
        finish();
      }
    };
    socket.addEventListener('error', () => {
      runError = runError ?? 'Organization backend stream disconnected';
      finish();
    });
    socket.addEventListener('close', settle);
    signal.addEventListener(
      'abort',
      () => {
        if (accepted && !finished) void cancelCoreTurn(conversationId, turnId);
        settle();
      },
      { once: true, signal: listenerLifetime.signal }
    );
  });

  try {
    reportActivity('waitingForModel');
    const dispatchPath = `/api/conversations/${encodeURIComponent(conversationId)}/messages`;
    const dispatchOptions = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: prompt,
        ...(files?.length ? { files } : {}),
      }),
    };
    const busyDeadline = Date.now() + 5 * 60_000;
    let dispatched: Response;
    for (;;) {
      signal.throwIfAborted();
      if (runError || finished) throw new Error(runError ?? 'Organization backend stream disconnected');
      await onDispatching?.();
      signal.throwIfAborted();
      pendingFrames = [];
      dispatched = await backendFetch(dispatchPath, dispatchOptions);
      if (dispatched.ok) break;
      pendingFrames = undefined;
      const body = await dispatched.text().catch(() => '');
      // This rejection means the backend did not accept the new message.
      // Only this conflict is safe to retry without reconciliation.
      const isBusy = dispatched.status === 409 && /already (?:running|processing)/i.test(body);
      if (!isBusy) throw new Error(`Organization backend message dispatch failed (${dispatched.status}): ${body}`);
      await onDispatchRejected?.();
      if (Date.now() >= busyDeadline) {
        throw new Error('The previous Organization turn is still running. This message was not sent.');
      }
      await delay(1000, undefined, { signal });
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
    accepted = true;
    lastActivity = Date.now();
    if (signal.aborted && !finished) void cancelCoreTurn(conversationId, turnId);
    for (const pending of pendingFrames ?? []) {
      if (pending.channel === 'turn.completed') handleTurnCompleted(pending.frame);
      else handleFrame(pending.frame);
    }
    pendingFrames = undefined;
    await framePromise;
    await permissionChain.catch((): void => undefined);
    if (!sawStreamUsage) {
      const finalSnapshot = await readAionrsSessionUsage(conversationId).catch((): null => null);
      const delta = finalSnapshot?.usage
        ? computeAionrsUsageDelta(finalSnapshot.usage, baselineSessionUsage?.usage)
        : null;
      if (delta && delta.total_tokens > 0) {
        latestTokenUsage = delta;
        if (delta.breakdown) {
          void recordTurnUsageFromFrame(runId, turnId ?? null, { data: { usage: delta.breakdown } });
        }
        emitOrgEvent('org.directiveActivity', {
          runId,
          phase: 'usage',
          tokenUsage: delta,
          ...(latestContextLimit !== undefined ? { contextLimit: latestContextLimit } : {}),
        });
      }
    }
  } finally {
    listenerLifetime.abort();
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
  return {
    summary,
    turnId,
    ...(latestTokenUsage ? { tokenUsage: latestTokenUsage } : {}),
    ...(latestContextLimit !== undefined ? { contextLimit: latestContextLimit } : {}),
  };
}

async function createCoreConversation(params: {
  name: string;
  assistantId: string;
  isAcp: boolean;
  runtimeModelId?: string;
  thoughtLevel?: string;
  model?: ResolvedModel;
  skillIds: string[];
  workspace: string;
  sessionMcpServers: unknown[];
  runId: string;
  projectId?: string;
  orgConversationId?: string;
}): Promise<string> {
  const runtimeModelId = params.runtimeModelId ?? (params.isAcp ? params.model?.use_model : undefined);
  const extra: Record<string, unknown> = {
    workspace: params.workspace,
    custom_workspace: true,
    selected_session_mcp_servers: params.sessionMcpServers,
    mode: 'organization',
    org_run_id: params.runId,
    ...(params.projectId ? { org_project_id: params.projectId } : {}),
    ...(params.orgConversationId ? { orgConversationId: params.orgConversationId } : {}),
    ...(runtimeModelId ? { current_model_id: runtimeModelId } : {}),
  };
  const body = buildCreateConversationBody({
    name: params.name,
    mode: 'organization',
    assistant: {
      id: params.assistantId,
      ...(params.runtimeModelId || params.thoughtLevel
        ? { conversation_overrides: { model: params.runtimeModelId, thought_level: params.thoughtLevel } }
        : {}),
    },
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
  if (prior?.confined && prior.stage !== 'prepared') {
    throw new Error('Interrupted confined turn cannot be reconciled against the shared backend');
  }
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

  const teamId = resolved.teamId ?? params.teamId;
  let workspacePath = resolved.workspacePath;
  if (teamId) {
    const boundary = await orgFolderBoundaryService.getBoundary(teamId);
    if (!boundary) throw new Error(`Team "${teamId}" has no persisted folder boundary.`);
    workspacePath = params.folderPath ?? workspacePath ?? boundary.rootPath;
    const folderValidation = await orgFolderBoundaryService.validatePath(teamId, workspacePath);
    if (!folderValidation.valid) {
      throw new Error(folderValidation.reason ?? `Folder is outside team "${teamId}" boundary.`);
    }
  }
  if (!workspacePath) throw new Error('Organization execution has no authorized workspace folder.');
  // Fail closed before any backend contact: an unconfined backend must never
  // receive team work, because its native tools ignore the team folder.
  if (teamId) {
    const binding = await orgFolderBoundaryService.getBoundary(teamId);
    if (!binding || !reserveVerification(teamId, params.runId, binding.rootPath)) {
      await orgFolderBoundaryService.assertBackendConfinement(teamId, CONFINED_BACKEND_ID);
    }
  }
  const workspace = await resolveEffectiveScope(workspacePath);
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
  // Same gate, same place: a run that has spent its recorded token budget is
  // refused here, before the backend is contacted.
  assertRunTokenBudget(await orgStorageService.getDriver(), params.runId);

  if (teamId) {
    const { withTeamBackend } = await import('./confined/teamBackend');
    return withTeamBackend(
      {
        teamId,
        runId: params.runId,
        role: resolved.mcpRole,
        agentId: resolved.agent.id,
        deptId: resolved.deptId,
        projectId: resolved.projectId,
        depth: params.depth,
        approvalPolicy: resolved.approvalPolicy,
        workerProfile: params.workerProfile,
      },
      workspace,
      dispatch
    );
  }
  return dispatch();

  async function dispatch() {
    // Resume receives the directive without its per-chat overrides. Prefer the
    // original checkpoint over mutable project defaults or a newer chat choice.
    const saved =
      prior?.pinnedRuntime ??
      (params.assistantId
        ? params
        : await lookupPinnedConversation(prior?.conversationId ?? params.backendConversationId));
    const defaults = resolveSavedRuntime(resolved);
    const pin = saved?.assistantId
      ? {
          assistantId: saved.assistantId,
          assistantModel: saved.assistantModel,
          assistantThoughtLevel: saved.assistantThoughtLevel,
        }
      : defaults?.assistantId
        ? {
            assistantId: defaults.assistantId,
            assistantModel:
              defaults.model && defaults.model !== 'default'
                ? {
                    modelId: defaults.model,
                    ...(defaults.providerId ? { providerId: defaults.providerId } : {}),
                    ...(defaults.modelName ? { modelName: defaults.modelName } : {}),
                  }
                : undefined,
            assistantThoughtLevel: defaults.thoughtLevel,
          }
        : undefined;
    const resolvedAssistant = await resolveAssistantAndModel(resolved, pin?.assistantId, pin?.assistantModel);
    if (prior && prior.assistantId !== resolvedAssistant.assistantId) {
      throw new Error('Cannot resume an Organization run with a different assistant.');
    }
    if (teamId && resolvedAssistant.isAcp) {
      throw new Error(FOLDER_BOUND_CONVERSATION_ERROR);
    }
    const targetSignature = {
      ...(pin
        ? { pinnedRuntime: pin }
        : resolvedAssistant.runtimeModelId
          ? {
              pinnedRuntime: {
                assistantId: resolvedAssistant.assistantId,
                assistantModel: { modelId: resolvedAssistant.runtimeModelId },
              },
            }
          : {}),
      ...(teamId ? { confined: true } : {}),
      targetType: resolved.targetType,
      targetId: resolved.agent.id,
      workspace,
      assistantId: resolvedAssistant.assistantId,
    };

    let conversationId = teamId ? undefined : (reconciledConversationId ?? params.backendConversationId);
    let createdNewConversation = false;
    if (
      !teamId &&
      !reconciledConversationId &&
      prior?.conversationId &&
      prior.workspace === workspace &&
      prior.assistantId === resolvedAssistant.assistantId
    ) {
      conversationId = prior.conversationId;
    }
    if (conversationId && !prior) {
      // Reused backend conversation: drop it ONLY when the backend definitively says it is gone.
      // 'unknown' (timeout, 5xx, port not ready) keeps the session so history is not lost.
      const probe = await probeCoreConversation(conversationId);
      if (probe === 'missing') {
        logger.warn(
          `[orgExecution] backend conversation ${conversationId} is gone; starting a new one (history fallback will be used)`
        );
        conversationId = undefined;
      }
    }

    const finishTurn = async (result: {
      conversationId: string;
      turnId?: string;
      summary: string;
      tokenUsage?: TokenUsageData;
      contextLimit?: number;
      tokensSaved?: number;
    }): Promise<{
      success: boolean;
      summary: string;
      resultPayload: DispatchCheckpoint & {
        tokenUsage?: TokenUsageData;
        contextLimit?: number;
        tokensSaved?: number;
      };
    }> => {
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
      return {
        success: true,
        summary: result.summary,
        resultPayload: {
          ...checkpoint,
          ...(result.tokenUsage ? { tokenUsage: result.tokenUsage } : {}),
          ...(result.contextLimit !== undefined ? { contextLimit: result.contextLimit } : {}),
          ...(result.tokensSaved && result.tokensSaved > 0 ? { tokensSaved: result.tokensSaved } : {}),
        },
      };
    };

    let lockedRepoIds: string[] = [];
    try {
      if (!conversationId) {
        const mcpServer = await buildOrgSessionMcpServer({
          role: resolved.mcpRole,
          agentId: resolved.agent.id,
          deptId: resolved.deptId,
          teamId,
          projectId: resolved.projectId,
          deptWorkspacePath: workspacePath,
          approvalPolicy: resolved.approvalPolicy,
          runId: params.runId,
          depth: params.depth,
          workerProfile: params.workerProfile,
        });
        conversationId = await createCoreConversation({
          name: `Org: ${resolved.agent.name}`,
          assistantId: resolvedAssistant.assistantId,
          isAcp: resolvedAssistant.isAcp,
          runtimeModelId: resolvedAssistant.runtimeModelId,
          thoughtLevel: resolvedAssistant.isAcp ? pin?.assistantThoughtLevel : undefined,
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

      // Build context blocks AFTER conversationId is created so handbook and
      // knowledge services record their per-conversation hashes on turn 1 and
      // skip duplicate full-block injection on turn 2+.
      const directoryBlock = await buildDirectoryBlock(resolved);
      const knowledgeResult = await buildKnowledgeBlock(resolved, conversationId, params.directive);
      const knowledgeBlock = knowledgeResult.block;
      lockedRepoIds = knowledgeResult.lockedRepoIds;
      const handbookBlock = (
        await handbookService
          .getInjectedBlock({
            memberKey: `org:${resolved.agent.id}`,
            conversationId,
            model: resolvedAssistant.model?.use_model,
          })
          .catch((): null => null)
      )?.promptBlock;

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
      const rawDelegationBlock =
        (params.depth ?? 0) === 0
          ? 'For a request with multiple independent project subtasks, break it into small deliverables and use list_org to find eligible existing teammates. Call assign_parallel_tasks with two or three distinct teammates and give each a self-contained task. Keep concurrent edits in separate files or areas, and sequence dependent work. Review every result and integrate and verify the work before replying. If eligible teammates are unavailable or the request is simple, handle it through the usual workflow.'
          : '';
      const optSettings = mainTokenOptimizer.getSettings();
      const deduped =
        optSettings.enabled && optSettings.duplicateDetectionEnabled
          ? filterUnchangedContextBlocks({
              conversationId,
              createdNewConversation,
              blocks: {
                directory: directoryBlock,
                sessionContext: params.sessionContext,
                delegation: rawDelegationBlock,
              },
            })
          : {
              directory: directoryBlock?.trim() ?? '',
              sessionContext: params.sessionContext?.trim() ?? '',
              delegation: rawDelegationBlock?.trim() ?? '',
              tokensSaved: 0,
            };
      if (deduped.tokensSaved > 0) {
        const rawChars =
          (directoryBlock?.length ?? 0) + (params.sessionContext?.length ?? 0) + (rawDelegationBlock?.length ?? 0);
        const keptChars = deduped.directory.length + deduped.sessionContext.length + deduped.delegation.length;
        mainTokenOptimizer.emitEvent({
          scope: 'organization',
          strategy: 'context_dedup',
          conversationId,
          runId: params.runId,
          originalChars: rawChars,
          optimizedChars: keptChars,
          estimatedTokensSaved: deduped.tokensSaved,
          detail: 'Skipped unchanged org session context blocks',
        });
      }
      const historyBlock =
        createdNewConversation && params.historyFallback?.trim()
          ? `[Earlier messages from this chat. The backend session was restarted, so this transcript is your only memory of the conversation. Treat the "${resolved.agent.name}:" lines as YOUR OWN previous replies. Resolve short user replies such as "yes", "1", "flip 2", "continue" against what you last offered here before asking the user to clarify.]\n${params.historyFallback.trim()}`
          : '';
      const prompt = [
        systemPrefix,
        historyBlock,
        deduped.directory,
        handbookBlock,
        knowledgeBlock,
        deduped.delegation,
        deduped.sessionContext,
        params.directive,
      ]
        .filter((part) => typeof part === 'string' && part.trim())
        .join('\n\n');

      const publishWork = (status: 'queued_next' | 'working' | 'idle' | 'error') =>
        emitOrgEvent('org.networkWork', {
          runId: params.runId,
          entityId: resolved.agent.id,
          departmentId: resolved.deptId,
          projectId: resolved.projectId,
          teamId: resolved.teamId,
          status,
        });
      publishWork('queued_next');
      let completed = false;
      try {
        const result = await executeCoreTurn({
          conversationId,
          prompt,
          files: params.files,
          runId: params.runId,
          projectId: resolved.projectId ?? params.projectId,
          agentName: resolved.agent.name,
          signal: params.signal,
          onDispatching: () => saveCheckpoint(params.runId, { ...prepared, stage: 'dispatching' }),
          onDispatchRejected: () => saveCheckpoint(params.runId, prepared),
          onAcknowledged: async (turnId) => {
            await saveCheckpoint(params.runId, { ...prepared, stage: 'acknowledged', turnId });
            publishWork('working');
          },
        });
        const resultPayload = await finishTurn({
          conversationId,
          turnId: result.turnId,
          summary: result.summary,
          tokenUsage: result.tokenUsage,
          contextLimit: result.contextLimit,
          tokensSaved: deduped.tokensSaved,
        });
        completed = true;
        return resultPayload;
      } finally {
        publishWork(completed || params.signal.aborted ? 'idle' : 'error');
      }
    } finally {
      releaseKnowledgeLocks(resolved, lockedRepoIds);
    }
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
  if (checkpoint.confined) return false;
  if (checkpoint.stage === 'acknowledged') {
    return Boolean(await reconcileAcknowledgedTurn(checkpoint).catch((): undefined => undefined));
  }
  const reconciliation = await reconcileDispatchingTurn(checkpoint, run.directive ?? '').catch(
    (): DispatchReconciliation => ({ kind: 'unresolvable' })
  );
  return reconciliation.kind !== 'unresolvable';
}
