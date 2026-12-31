/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * IPC Bridge → HTTP/WS adapter.
 *
 * This file replaces the original IPC bridge calls with HTTP REST and WebSocket
 * calls routed to aioncore. Electron-native operations (window controls,
 * native dialogs, auto-update, devtools, zoom, CDP, deep links) remain as IPC.
 */

import type { IConfirmation } from '@/common/chat/chatLib';
import type { AcpSlashCommandApiItem } from '@/common/chat/slash/types';
import { bridge } from '@/common/platform/bridge';
import { buildListTasksPath } from './teamTaskPath';
import type { OpenDialogOptions } from 'electron';
import type {
  ICssTheme,
  IMcpServer,
  IProvider,
  ISessionMcpServer,
  TChatConversation,
  TConversationRuntimeSummary,
  TProviderWithModel,
} from '../config/storage';
import type {
  Assistant,
  AssistantDetail,
  CreateAssistantRequest,
  ImportAssistantsRequest,
  ImportAssistantsResult,
  SetAssistantStateRequest,
  UpdateAssistantRequest,
} from '../types/agent/assistantTypes';
import type {
  EnsureConversationRuntimeResponse,
  GetConfigOptionsResponse,
  SetConfigOptionRequest,
  SetConfigOptionResponse,
} from '../types/platform/acpTypes';
import type {
  CreateProviderRequest,
  FetchModelsAnonymousRequest,
  FetchModelsResponse,
  ProviderHealthCheckRequest,
  ProviderHealthCheckResponse,
  UpdateProviderRequest,
} from '../types/provider/providerApi';
import type {
  ITeamAgentRemovedEvent,
  ITeamAgentRenamedEvent,
  ITeamAgentRuntimeStatusEvent,
  ITeamAgentSpawnedEvent,
  ITeamAgentStatusEvent,
  ITeamActivityPage,
  ITeamChildTurnEvent,
  ITeamCreatedEvent,
  ITeamListChangedEvent,
  ITeamMailboxChangedEvent,
  ITeamMailboxMessage,
  ITeamRemovedEvent,
  ITeamRenamedEvent,
  ITeamRunAck,
  ITeamRunEvent,
  ITeamRunStateResponse,
  ITeamSessionChangedEvent,
  ITeamSessionStatusChangedEvent,
  ITeamSlotWorkChangedEvent,
  ITeamTaskChangedEvent,
  ITeamTaskItem,
  ICancelTeamChildTurnParams,
  ICancelTeamRunParams,
  IInterruptTeamAgentParams,
  IPauseTeamSlotParams,
  ISendTeamAgentMessageParams,
  ISendTeamMessageParams,
  ITeamTeammateMessageEvent,
  ITeamInterruptAgentResponse,
  TTeam,
  TeamAssistant,
  TeamContextResetResponse,
} from '../types/team/teamTypes';
import type {
  AutoUpdateReadyResult,
  AutoUpdateStatus,
  InstallerLastFailureMarker,
  UpdateCheckRequest,
  UpdateCheckResult,
  UpdateDownloadCancelRequest,
  UpdateDownloadProgressEvent,
  UpdateDownloadRequest,
  UpdateDownloadResult,
} from '../update/updateTypes';
import type { AgentMetadata } from '@/renderer/utils/model/agentTypes';
import type { Theme } from '@/common/theme/types';
import type { AttachFolderRequest, ProjectDetailDto, ProjectEntryDto } from '@/common/types/project';
import type { ChatFileRef, ContentEncoding } from '@/common/types/chatFile';
import type { OrgRoutingContract } from '@/common/types/routing/routingContract';
import type { ProtocolDetectionRequest, ProtocolDetectionResponse } from '../utils/protocolDetector';
import {
  buildCreateConversationBody,
  fromApiConversation,
  fromApiPaginatedConversations,
  toApiModelOptional,
} from './apiModelMapper';
import type { ApiProviderWithModel } from './apiModelMapper';
import {
  BackendHttpError,
  httpDelete,
  httpGet,
  httpPatch,
  httpPost,
  httpPut,
  httpRequest,
  stubProvider,
  withResponseMap,
  wsEmitter,
  wsMappedEmitter,
} from './httpBridge';
import { fromApiSearchResult, type ApiMessageSearchItem } from './searchMapper';
import { fromApiSidebar, fromApiSidebarItems } from './sidebarMapper';
import type { IAddTeamAssistantParams, ICreateTeamParams } from './teamMapper';
import {
  fromBackendAssistant,
  fromBackendTeam,
  fromBackendTeamList,
  fromBackendTeamOptional,
  toBackendAssistant,
  resolveTeamProviderModel,
} from './teamMapper';
import {
  absoluteToRelativePath,
  fromBackendSkillFileNodes,
  fromBackendWorkspaceFlatFiles,
  fromBackendWorkspaceList,
  resolveWebSkillFile,
  resolveWebSkillRoot,
  type RawSkillFileNode,
  type RawWorkspaceFlatFile,
} from './workspaceMapper';

const httpGetClientSetting = <T>(key: string) => ({
  provider: () => {},
  invoke: (async () => {
    const data = await httpRequest<Record<string, T | undefined>>(
      'GET',
      `/api/settings/client?keys=${encodeURIComponent(key)}`
    );
    return data?.[key];
  }) as () => Promise<T | undefined>,
});

// ---------------------------------------------------------------------------
// Shell — routed to POST /api/shell/*
// ---------------------------------------------------------------------------
export const shell = {
  openFile: httpPost<void, string>('/api/shell/open-file', (file_path) => ({ file_path })),
  showItemInFolder: httpPost<void, string>('/api/shell/show-item-in-folder', (file_path) => ({ file_path })),
  openExternal: httpPost<void, string>('/api/shell/open-external', (url) => ({ url })),
  checkToolInstalled: httpPost<boolean, { tool: string }>('/api/shell/check-tool-installed'),
  openFolderWith: httpPost<void, { folder_path: string; tool: 'vscode' | 'terminal' | 'explorer' }>(
    '/api/shell/open-folder-with'
  ),
};

// ---------------------------------------------------------------------------
// Assistants — routed to /api/assistants/*
// ---------------------------------------------------------------------------

export const assistants = {
  list: httpGet<Assistant[], void>('/api/assistants'),
  get: httpGet<AssistantDetail, { id: string; locale?: string }>(
    ({ id, locale }) =>
      `/api/assistants/${encodeURIComponent(id)}${locale ? `?locale=${encodeURIComponent(locale)}` : ''}`
  ),
  create: httpPost<Assistant, CreateAssistantRequest>('/api/assistants'),
  update: httpPut<Assistant, UpdateAssistantRequest>((p) => `/api/assistants/${p.id}`),
  delete: httpDelete<void, { id: string }>((p) => `/api/assistants/${p.id}`),
  setState: httpPatch<Assistant, SetAssistantStateRequest>(
    (p) => `/api/assistants/${p.id}/state`,
    (p) => {
      const { id: _id, ...body } = p;
      return body;
    }
  ),
  import: httpPost<ImportAssistantsResult, ImportAssistantsRequest>('/api/assistants/import'),
};

// ---------------------------------------------------------------------------
// Cross-session mentions — the `@@` picker's data source.
// ---------------------------------------------------------------------------

/** A conversation the user referenced with `@@`. Id only, deliberately: the
 *  name is mutable (an agent can rename a conversation), so a client-supplied
 *  name may already be stale. The backend resolves it from the id. */
export type SessionRef = { id: string };

export type SessionMentionTarget = {
  id: string;
  name: string;
  /** Project name, for the picker's secondary line. Absent when unbound. */
  project?: string;
  modified_at: number;
};

export type SessionMentionableParams = {
  /** Excluded from the results — you cannot `@@` the conversation you are in. */
  current_conversation_id: string;
  q?: string;
  project_id?: string;
  limit?: number;
  cursor?: string;
  /** Narrow to one conversation, to ask "is this id still mentionable?" and to
   *  read back its CURRENT name. Used when mentioning a conversation off an
   *  earlier message, where the chip's name may be stale and the target may have
   *  become ineligible since. */
  id?: string;
};

export type SessionMessageRateLimitedPayload = {
  /** REQUIRED for filtering: the event bus fans out to every connection, so
   *  dropping this would show one user's conversation names to everyone. */
  user_id: string;
  from_conversation_id: string;
  from_name: string;
  to_conversation_id: string;
  to_name: string;
  window_count: number;
  gate: 'outbound' | 'pair';
};

export const sessionMessage = {
  rateLimited: wsEmitter<SessionMessageRateLimitedPayload>('sessionMessage.rateLimited'),
};

export const sessionMention = {
  list: httpGet<{ items: SessionMentionTarget[]; next_cursor?: string }, SessionMentionableParams>((p) => {
    const params = new URLSearchParams({ current_conversation_id: p.current_conversation_id });
    if (p.q) params.set('q', p.q);
    if (p.project_id) params.set('project_id', p.project_id);
    if (p.limit) params.set('limit', String(p.limit));
    if (p.cursor) params.set('cursor', p.cursor);
    if (p.id) params.set('id', p.id);
    return `/api/session-messages/mentionable?${params.toString()}`;
  }),
};

// ---------------------------------------------------------------------------
// Auth — identity of the current client
// ---------------------------------------------------------------------------

export const auth = {
  /**
   * Which user id the backend attributes THIS client's requests to.
   *
   * Deliberately not `GET /api/auth/user`: the auth router builds its own
   * `AuthState` whose identity mode is only ever `AionPro` or `UserSession`, so
   * in local identity mode that endpoint answers 401 while every ordinary route
   * is happily serving an injected default user. `/api/system/current-user`
   * sits behind the ORDINARY auth middleware, so it reports the same identity
   * the rest of the API scopes data by — in every identity mode.
   *
   * Desktop needs this at all because `AuthContext` keeps `user` null there.
   */
  currentUser: httpGet<{ id: string; username: string }>('/api/system/current-user'),
};

// ---------------------------------------------------------------------------
// Conversation — REST + WS
// ---------------------------------------------------------------------------

export const conversation = {
  create: withResponseMap(
    httpPost<TChatConversation, ICreateConversationParams>('/api/conversations', (p) => buildCreateConversationBody(p)),
    fromApiConversation
  ),
  createWithConversation: withResponseMap(
    httpPost<TChatConversation, { conversation: TChatConversation }>('/api/conversations/clone', (p) => {
      const isAionrs = p.conversation.type === 'aionrs';
      const { model: _rawModel, ...rest } = p.conversation as TChatConversation & {
        model?: TProviderWithModel;
      };
      const clonedConversation: Record<string, unknown> = { ...rest };
      if (isAionrs) {
        const model = toApiModelOptional(_rawModel);
        if (model) clonedConversation.model = model;
      }
      return {
        conversation: clonedConversation,
      };
    }),
    fromApiConversation
  ),
  get: withResponseMap(
    httpGet<TChatConversation, { id: string }>((p) => `/api/conversations/${p.id}`, { silentStatuses: [404] }),
    fromApiConversation
  ),
  getAssociateConversation: withResponseMap(
    httpGet<TChatConversation[], { conversation_id: string }>(
      (p) => `/api/conversations/${p.conversation_id}/associated`
    ),
    (list) => list.map(fromApiConversation)
  ),
  listByCronJob: withResponseMap(
    httpGet<TChatConversation[], { cron_job_id: string }>((p) => `/api/cron/jobs/${p.cron_job_id}/conversations`),
    (list) => list.map(fromApiConversation)
  ),
  remove: httpDelete<boolean, { id: string }>((p) => `/api/conversations/${p.id}`),
  // `name_source` qualifies a `name` change: 'user' = explicit rename (backend
  // locks the name against agent-generated titles; also the default when absent),
  // 'auto' = frontend-derived default title (stays agent-overwritable).
  update: httpPatch<
    boolean,
    {
      id: string;
      updates: Omit<Partial<TChatConversation>, 'model'> & {
        model?: Pick<TProviderWithModel, 'id' | 'use_model'>;
        name_source?: 'user' | 'auto';
      };
      merge_extra?: boolean;
    }
  >(
    (p) => `/api/conversations/${p.id}`,
    (p) => {
      const { model: rawModel, ...rest } = p.updates;
      const model = toApiModelOptional(rawModel);
      return {
        ...rest,
        ...(model ? { model } : {}),
        merge_extra: p.merge_extra,
      };
    }
  ),
  reset: httpPost<void, IResetConversationParams>((p) => `/api/conversations/${p.id}/reset`),
  /**
   * Fork the conversation at a message (inclusive) into a new conversation.
   * The backend session materializes on the fork's first open — callers should
   * follow up with `ensureRuntime` on the returned id to surface failures
   * eagerly. Error reasons carry stable `FORK_*` prefixes for i18n mapping.
   */
  fork: withResponseMap(
    httpPost<TChatConversation, { conversation_id: string; message_id: string }>(
      (p) => `/api/conversations/${p.conversation_id}/fork`,
      (p) => ({ message_id: p.message_id })
    ),
    fromApiConversation
  ),
  ensureRuntime: httpPost<EnsureConversationRuntimeResponse, { conversation_id: string }>(
    (p) => `/api/conversations/${p.conversation_id}/runtime/ensure`,
    () => undefined
  ),
  /**
   * Restart the conversation's agent runtime: tears down the cached CLI agent
   * process (cancelling any active turn) and respawns it, resuming the session
   * when possible. Chat history is preserved. Used after external CLI config
   * changes (e.g. a ccswitch channel switch) that a running process cannot
   * pick up on its own.
   */
  restartRuntime: httpPost<EnsureConversationRuntimeResponse, { conversation_id: string }>(
    (p) => `/api/conversations/${p.conversation_id}/runtime/restart`,
    () => undefined
  ),
  activeLease: httpPost<void, { conversation_id: string }>(
    (p) => `/api/conversations/${p.conversation_id}/active-lease`,
    () => undefined
  ),
  stop: httpPost<{ runtime: TConversationRuntimeSummary }, { conversation_id: string; turn_id: string }>(
    (p) => `/api/conversations/${p.conversation_id}/cancel`,
    (p) => ({ turn_id: p.turn_id })
  ),
  killTerminal: httpPost<void, { conversation_id: string; terminal_id: string }>(
    (p) => `/api/conversations/${p.conversation_id}/terminals/${encodeURIComponent(p.terminal_id)}/kill`,
    () => undefined
  ),
  activeCount: httpGet<{ count: number }>('/api/conversations/active-count'),
  sendMessage: httpPost<ISendMessageResult, ISendMessageParams>(
    (p) => `/api/conversations/${p.conversation_id}/messages`,
    (p) => ({
      content: p.input,
      files: p.files,
      // `@@` session references. Omitting this silently breaks the feature end
      // to end: the backend's send-boundary resolver would always see an empty
      // list and neither side would report an error.
      sessions: p.sessions,
      loading_id: p.loading_id,
      inject_skills: p.inject_skills,
    })
  ),
  getSlashCommands: httpGet<AcpSlashCommandApiItem[], { conversation_id: string }>(
    (p) => `/api/conversations/${p.conversation_id}/slash-commands`
  ),
  // Latest context-usage snapshot (ACP UsageUpdate shape: tokens in context /
  // window size / cumulative cost, with per-turn counters under _meta).
  // Null until the agent reports usage.
  getUsage: httpGet<
    {
      used: number;
      size: number;
      cost?: { amount: number; currency: string };
      _meta?: Record<string, unknown>;
    } | null,
    { conversation_id: string }
  >((p) => `/api/conversations/${p.conversation_id}/usage`),
  getProviderQuota: httpGet<
    ReadonlyArray<{ windowMinutes: number; remainingPercent: number }>,
    { conversation_id: string }
  >((p) => `/api/conversations/${encodeURIComponent(p.conversation_id)}/provider-quota`),
  askSideQuestion: httpPost<ConversationSideQuestionResult, { conversation_id: string; question: string }>(
    (p) => `/api/conversations/${p.conversation_id}/side-question`,
    (p) => ({ question: p.question })
  ),
  confirmMessage: httpPost<void, IConfirmMessageParams>(
    (p) => `/api/conversations/${p.conversation_id}/confirmations/${encodeURIComponent(p.call_id)}/confirm`,
    (p) => ({ msg_id: p.msg_id, data: p.confirm_key })
  ),
  // Dedicated answer channel for the structured question card (AskUserQuestion)
  // — question answers must not ride the permission confirm endpoint
  // (2026-08-05 ruling). Send either answers[] or decline:true, never both.
  answerAsk: httpPost<void, IAnswerAskParams>(
    (p) => `/api/conversations/${p.conversation_id}/asks/${encodeURIComponent(p.request_id)}/answer`,
    (p) => (p.decline ? { decline: true } : { answers: p.answers ?? [] })
  ),
  listArtifacts: httpGet<IConversationArtifact[], { conversation_id: string }>(
    (p) => `/api/conversations/${p.conversation_id}/artifacts`
  ),
  updateArtifact: httpPatch<
    IConversationArtifact,
    { conversation_id: string; artifact_id: string; status: IConversationArtifactStatus }
  >(
    (p) => `/api/conversations/${p.conversation_id}/artifacts/${p.artifact_id}`,
    (p) => ({ status: p.status })
  ),
  responseStream: wsEmitter<IResponseMessage>('message.stream'),
  userCreated: wsEmitter<{
    conversation_id: string;
    msg_id: string;
    /** Present when the send request carried a client-generated id, letting
     * callers correlate this row with the outgoing send without matching on
     * text/time. Not the canonical id — `msg_id` (the server-assigned id) is
     * what the message list keys on. */
    client_msg_id?: string;
    content: string;
    position: 'right';
    /** 'pending' for a message delivered mid-turn that the agent hasn't
     * consumed yet (see `message.statusChanged`); 'finish' otherwise. */
    status: 'finish' | 'pending';
    hidden: boolean;
    created_at: number;
  }>('message.userCreated'),
  /** Fired when the agent actually consumes a mid-turn-delivered message
   * (claude command_lifecycle Started; codex synthetic receipt). Flips the
   * message row from 'pending' to 'finish'; correlate by `msg_id`, never by
   * text/time. */
  statusChanged: wsEmitter<{
    user_id: string;
    conversation_id: string;
    msg_id: string;
    status: 'finish' | 'pending' | 'error';
  }>('message.statusChanged'),
  artifactStream: wsEmitter<IConversationArtifact>('conversation.artifact'),
  turnCompleted: wsMappedEmitter<IConversationTurnCompletedEvent>('turn.completed', (raw) => {
    const r = raw as Record<string, unknown>;
    const rawLast = (r.last_message ?? r.lastMessage) as Record<string, unknown> | undefined;
    const last_message: IConversationTurnCompletedEvent['last_message'] = rawLast
      ? {
          id: rawLast.id as string | undefined,
          type: rawLast.type as string | undefined,
          content: rawLast.content ?? null,
          status: rawLast.status as string | null | undefined,
          created_at: (rawLast.created_at ?? rawLast.createdAt ?? Date.now()) as number,
        }
      : {
          content: null,
          created_at: Date.now(),
        };
    const rawRuntime = (r.runtime ?? {}) as Record<string, unknown>;
    const runtime: IConversationTurnCompletedEvent['runtime'] = {
      state: (rawRuntime.state ?? 'idle') as IConversationTurnCompletedEvent['runtime']['state'],
      can_send_message: (rawRuntime.can_send_message ?? rawRuntime.canSendMessage ?? true) as boolean,
      has_task: (rawRuntime.has_task ?? rawRuntime.hasTask ?? false) as boolean,
      task_status: (rawRuntime.task_status ??
        rawRuntime.taskStatus) as IConversationTurnCompletedEvent['runtime']['task_status'],
      is_processing: (rawRuntime.is_processing ?? rawRuntime.isProcessing ?? false) as boolean,
      pending_confirmations: (rawRuntime.pending_confirmations ?? rawRuntime.pendingConfirmations ?? 0) as number,
      turn_id: (rawRuntime.turn_id ?? rawRuntime.turnId ?? null) as string | null,
      supports_midturn_delivery: (rawRuntime.supports_midturn_delivery ??
        rawRuntime.supportsMidturnDelivery ??
        false) as boolean,
    };
    const rawModel = (r.model ?? {}) as Record<string, unknown>;
    const model: IConversationTurnCompletedEvent['model'] = {
      platform: (rawModel.platform ?? '') as string,
      name: (rawModel.name ?? '') as string,
      use_model: (rawModel.use_model ?? rawModel.useModel ?? '') as string,
    };
    return {
      session_id: (r.session_id ?? r.sessionId ?? r.conversation_id ?? '') as string,
      turn_id: (r.turn_id ?? r.turnId ?? runtime.turn_id ?? '') as string,
      status: (r.status ?? 'finished') as IConversationTurnCompletedEvent['status'],
      state: (r.state ??
        (r.status === 'finished' ? 'ai_waiting_input' : 'unknown')) as IConversationTurnCompletedEvent['state'],
      detail: (r.detail ?? '') as string,
      can_send_message: (r.can_send_message ?? r.canSendMessage ?? r.status === 'finished') as boolean,
      runtime,
      workspace: (r.workspace ?? '') as string,
      model,
      last_message,
    };
  }),
  listChanged: wsEmitter<IConversationListChangedEvent>('conversation.listChanged'),
  // Uses httpRequest directly (instead of httpGet + withResponseMap) because the
  // response mapper needs `workspace` from params to build fullPath/relativePath,
  // and withResponseMap's map function does not receive the original params.
  getWorkspace: {
    provider: () => {},
    invoke: (async (p: { conversation_id: string; workspace: string; path: string; search?: string }) => {
      const rel = absoluteToRelativePath(p.path, p.workspace);
      const url = `/api/conversations/${p.conversation_id}/workspace?path=${encodeURIComponent(rel)}${p.search ? `&search=${encodeURIComponent(p.search)}` : ''}`;
      const raw = await httpRequest<Array<{ name: string; type: string }>>('GET', url);
      return fromBackendWorkspaceList(raw, p.workspace, rel);
    }) as (p: { conversation_id: string; workspace: string; path: string; search?: string }) => Promise<IDirOrFile[]>,
  },
  confirmation: {
    confirm: httpPost<
      void,
      { conversation_id: string; msg_id: string; data: unknown; call_id: string; always_allow?: boolean }
    >(
      (p) => `/api/conversations/${p.conversation_id}/confirmations/${encodeURIComponent(p.call_id)}/confirm`,
      (p) => ({ msg_id: p.msg_id, data: p.data, always_allow: p.always_allow ?? false })
    ),
    list: httpGet<IConfirmation<unknown>[], { conversation_id: string }>(
      (p) => `/api/conversations/${p.conversation_id}/confirmations`
    ),
    remove: wsEmitter<{ conversation_id: string; id: string }>('confirmation.remove'),
  },
  approval: {
    check: httpGet<{ approved: boolean }, { conversation_id: string; action: string; command_type?: string }>(
      (p) =>
        `/api/conversations/${p.conversation_id}/approvals/check?action=${encodeURIComponent(p.action)}${p.command_type ? `&command_type=${encodeURIComponent(p.command_type)}` : ''}`
    ),
  },
};

export const runtime = {
  statusChanged: wsEmitter<IRuntimeStatusEvent>('runtime.statusChanged'),
};

// ---------------------------------------------------------------------------
// Project Explorer control plane — routed to /api/projects/* (HTTP; the data
// plane is the WS fs/* monitor). See explorer-stage3 HTTP contract.
// ---------------------------------------------------------------------------

export const project = {
  /** GET /api/projects/{id} → full project detail incl. all pe roots (entries). */
  get: httpGet<ProjectDetailDto, { project_id: string }>((p) => `/api/projects/${encodeURIComponent(p.project_id)}`),
  /**
   * POST /api/projects/{id}/folders → attach a folder, returns the single new (or,
   * for a subdir, the existing focused) entry. 409 `project_explorer_duplicate` /
   * `project_explorer_overlap` surface via BackendHttpError.code.
   */
  /**
   * POST /api/projects/{id}/resolve-ref → the strongest identity for a file.
   *
   * The explorer and a chat link describe the same file differently (`project` vs
   * `local`), so anything keyed on the ref — tab identity, change subscriptions —
   * would otherwise treat one file as two. This resolves a local path that lives
   * under one of the project's roots into its project form.
   *
   * Always answers with a usable ref: `project` and `upload` come back untouched,
   * and a path outside every root — or one that does not exist — is echoed back
   * rather than raising, so a caller mid-way through opening a missing file still
   * has something to render with. `upgraded` says whether it changed.
   *
   * The comparison stays server-side because case folding is a compile-time
   * platform decision; comparing path strings here would miss matches on macOS and
   * merge distinct files on Linux.
   */
  resolveRef: httpPost<{ file: ChatFileRef; upgraded: boolean }, { project_id: string; file: ChatFileRef }>(
    (p) => `/api/projects/${encodeURIComponent(p.project_id)}/resolve-ref`,
    (p) => ({ file: p.file })
  ),
  attachFolder: httpPost<ProjectEntryDto, { project_id: string } & AttachFolderRequest>(
    (p) => `/api/projects/${encodeURIComponent(p.project_id)}/folders`,
    (p) => (p.display_name ? { uri: p.uri, display_name: p.display_name } : { uri: p.uri })
  ),
  /** DELETE /api/projects/{id}/folders/{pe_id} → 204. Workspace entry is immutable (backend rejects). */
  removeFolder: httpDelete<void, { project_id: string; pe_id: string }>(
    (p) => `/api/projects/${encodeURIComponent(p.project_id)}/folders/${encodeURIComponent(p.pe_id)}`
  ),
};

// ---------------------------------------------------------------------------
// CDP status / config types (used by application, stays IPC)
// ---------------------------------------------------------------------------

export interface ICdpStatus {
  enabled: boolean;
  port: number | null;
  startupEnabled: boolean;
  configEnabled: boolean;
  isDevMode: boolean;
}

export interface ICdpConfig {
  enabled?: boolean;
  port?: number;
}

export type RuntimeStatusScopeKind = 'conversation' | 'mcp' | 'custom_agent';
export type RuntimeResourceKind = 'node' | 'acp_tool';
export type RuntimeStatusPhase = 'waiting_for_lock' | 'downloading' | 'extracting' | 'validating' | 'ready' | 'failed';
export type RuntimeFailureKind =
  | 'timeout'
  | 'download_failed'
  | 'http_status'
  | 'checksum_mismatch'
  | 'validation_failed'
  | 'unsupported_platform'
  | 'bundled_resource_missing'
  | 'bundled_resource_invalid'
  | 'activation_io_failed'
  | 'unknown';

export interface IRuntimeStatusScope {
  kind: RuntimeStatusScopeKind;
  id: string;
}

export interface IRuntimeStatusEvent {
  resource: RuntimeResourceKind;
  resource_id?: string;
  scope: IRuntimeStatusScope;
  phase: RuntimeStatusPhase;
  failure_kind?: RuntimeFailureKind;
  message?: string;
  status_code?: number;
}

export interface IStartOnBootStatus {
  supported: boolean;
  enabled: boolean;
  isPackaged: boolean;
  platform: string;
}

/** Hardware acceleration / GPU recovery status — see process/utils/gpuRecovery */
export type IGpuOverride = 'force-on' | 'force-off';

export interface IGpuStatus {
  /** User-set override; null means follow auto-recovery */
  userOverride: IGpuOverride | null;
  /** Whether auto-recovery has disabled hardware acceleration after repeated crashes */
  autoDisabled: boolean;
  crashCount: number;
  lastCrashAt: number | null;
}

export interface IAppRestartResult {
  restarted: boolean;
  manualRestartRequired: boolean;
  reason?: 'dev-mode';
}

export type IRendererLogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface IRendererLogEntry {
  level: IRendererLogLevel;
  tag: string;
  message: string;
  data?: unknown;
}

// ---------------------------------------------------------------------------
// Application — stays IPC (Electron-native)
// ---------------------------------------------------------------------------

export const application = {
  antigravityQuota: bridge.buildProvider<
    Array<{ family: string; windowMinutes: number; remainingPercent: number }>,
    void
  >('application.antigravity-quota'),
  restart: bridge.buildProvider<IAppRestartResult, void>('restart-app'),
  openDevTools: bridge.buildProvider<boolean, void>('open-dev-tools'),
  isDevToolsOpened: bridge.buildProvider<boolean, void>('is-dev-tools-opened'),
  systemInfo: withResponseMap(
    httpGet<
      { cache_dir: string; work_dir: string; log_dir: string; platform: string; arch: string; data_dir?: string },
      void
    >('/api/system/info'),
    (raw) => ({
      dataDir: raw.data_dir,
      cacheDir: raw.cache_dir,
      workDir: raw.work_dir,
      logDir: raw.log_dir,
      platform: raw.platform,
      arch: raw.arch,
    })
  ),
  getPath: bridge.buildProvider<string, { name: 'desktop' | 'home' | 'downloads' }>('app.get-path'),
  // Electron-local: copies cache dir + persists to ProcessEnv, paired with restart.
  // The backend reads AIONUI_*_DIR env vars on boot, so it does not own this config.
  updateSystemInfo: bridge.buildProvider<
    void,
    { dataDir?: string; cacheDir?: string; workDir?: string; logDir?: string }
  >('update-system-info'),
  backupData: bridge.buildProvider<{ success: boolean; backupPath?: string; msg?: string }, { targetDir?: string }>(
    'application.backup-data'
  ),
  restoreData: bridge.buildProvider<{ success: boolean; msg?: string; restoredPath?: string }, { backupPath?: string }>(
    'application.restore-data'
  ),
  getBackupStatus: bridge.buildProvider<
    { backupDir?: string; autoBackup: boolean; autoBackupInterval: number; lastBackupTime?: number },
    void
  >('application.get-backup-status'),
  setAutoBackup: bridge.buildProvider<void, { enabled: boolean; interval?: number }>('application.set-auto-backup'),
  getZoomFactor: bridge.buildProvider<number, void>('app.get-zoom-factor'),
  setZoomFactor: bridge.buildProvider<number, { factor: number }>('app.set-zoom-factor'),
  getCdpStatus: bridge.buildProvider<IBridgeResponse<ICdpStatus>, void>('app.get-cdp-status'),
  updateCdpConfig: bridge.buildProvider<IBridgeResponse<ICdpConfig>, Partial<ICdpConfig>>('app.update-cdp-config'),
  /**
   * 清空应用内浏览器的登录态与缓存（cookie / localStorage / 缓存）。
   * 登录态是全局共享的，所以这是唯一的"退出所有网站登录"入口。
   *
   * Clear the in-app browser's sign-in state and cache (cookies / localStorage /
   * caches). Sign-in state is globally shared, so this is the only way to sign out
   * of every site the agent or user logged into.
   */
  clearBrowserData: bridge.buildProvider<IBridgeResponse<void>, void>('app.clear-browser-data'),
  /**
   * 渲染进程把侧边浏览器 webview 的 webContents id 报给主进程，用于把单目标 CDP 通道
   * 附加到它。
   *
   * 为什么必须由渲染进程报：webview 的句柄只存在于渲染进程（webviewRef），主进程无法
   * 凭空知道哪个 webContents 是「侧边浏览器」。主进程会校验 getType() === 'webview'，
   * 所以即使这个通道被误用也无法拿主窗口去附加。
   *
   * The renderer reports the in-app browser webview's webContents id so the single-target
   * CDP bridge can attach to it. It must come from the renderer because the webview handle
   * only exists there (webviewRef); main cannot otherwise tell which WebContents is the
   * in-app browser. Main validates getType() === 'webview', so even a misused call cannot
   * attach to the main window.
   */
  reportBrowserWebContentsId: bridge.buildProvider<IBridgeResponse<void>, { webContentsId: number }>(
    'app.report-browser-webcontents-id'
  ),
  getStartOnBootStatus: bridge.buildProvider<IBridgeResponse<IStartOnBootStatus>, void>('app.get-start-on-boot-status'),
  setStartOnBoot: bridge.buildProvider<IBridgeResponse<IStartOnBootStatus>, { enabled: boolean }>(
    'app.set-start-on-boot'
  ),
  getGpuStatus: bridge.buildProvider<IBridgeResponse<IGpuStatus>, void>('app.get-gpu-status'),
  setGpuOverride: bridge.buildProvider<IBridgeResponse<IGpuStatus>, { override: IGpuOverride | null }>(
    'app.set-gpu-override'
  ),
  writeRendererLog: bridge.buildProvider<void, IRendererLogEntry>('app.write-renderer-log'),
  logStream: bridge.buildEmitter<{ level: 'log' | 'warn' | 'error'; tag: string; message: string; data?: unknown }>(
    'app.log-stream'
  ),
  devToolsStateChanged: bridge.buildEmitter<{ isOpen: boolean }>('app.devtools-state-changed'),
};

// ---------------------------------------------------------------------------
// Update — stays IPC (Electron-native auto-updater)
// ---------------------------------------------------------------------------

export const update = {
  open: bridge.buildEmitter<{ source?: 'menu' | 'about' | 'tray' }>('update.open'),
  check: bridge.buildProvider<IBridgeResponse<UpdateCheckResult>, UpdateCheckRequest>('update.check'),
  consumeInstallerLastFailure: bridge.buildProvider<IBridgeResponse<InstallerLastFailureMarker | null>, void>(
    'update.installer-last-failure.consume'
  ),
  download: bridge.buildProvider<IBridgeResponse<UpdateDownloadResult>, UpdateDownloadRequest>('update.download'),
  cancelDownload: bridge.buildProvider<IBridgeResponse, UpdateDownloadCancelRequest>('update.download.cancel'),
  downloadProgress: bridge.buildEmitter<UpdateDownloadProgressEvent>('update.download.progress'),
};

export const autoUpdate = {
  check: bridge.buildProvider<
    IBridgeResponse<{ updateInfo?: { version: string; releaseDate?: string; releaseNotes?: string } }>,
    { includePrerelease?: boolean }
  >('auto-update.check'),
  restoreDownloaded: bridge.buildProvider<IBridgeResponse<AutoUpdateReadyResult>, void>(
    'auto-update.restore-downloaded'
  ),
  download: bridge.buildProvider<IBridgeResponse, void>('auto-update.download'),
  cancelDownload: bridge.buildProvider<IBridgeResponse, void>('auto-update.download.cancel'),
  quitAndInstall: bridge.buildProvider<void, void>('auto-update.quit-and-install'),
  status: bridge.buildEmitter<AutoUpdateStatus>('auto-update.status'),
};

// ---------------------------------------------------------------------------
// Dialog — native IPC picker on Electron, server-side picker on WebUI
// ---------------------------------------------------------------------------

export type ShowOpenOptions =
  | { defaultPath?: string; properties?: OpenDialogOptions['properties']; filters?: OpenDialogOptions['filters'] }
  | undefined;

export type ShowOpenHandler = (options: ShowOpenOptions) => Promise<string[] | undefined>;

/**
 * `show-open` is an Electron-only IPC channel: on WebUI the bridge speaks over a
 * WebSocket whose server side has no provider for it, so an invoke would hang
 * forever with no rejection — every directory/file picker silently does nothing.
 *
 * The renderer registers a server-side picker here during startup. Electron is
 * unaffected: `window.electronAPI` is present there, so the native dialog wins.
 */
let webShowOpenHandler: ShowOpenHandler | null = null;

export const registerWebShowOpenHandler = (handler: ShowOpenHandler | null): void => {
  webShowOpenHandler = handler;
};

const nativeShowOpen = bridge.buildProvider<string[] | undefined, ShowOpenOptions>('show-open');

/** Detect Electron at call time because this adapter is shared by Electron and WebUI renderers. */
const isElectronRenderer = (): boolean =>
  typeof window !== 'undefined' && Boolean((window as { electronAPI?: unknown }).electronAPI);

export const dialog = {
  showOpen: {
    provider: nativeShowOpen.provider,
    invoke: ((options?: ShowOpenOptions) => {
      if (!isElectronRenderer() && webShowOpenHandler) {
        return webShowOpenHandler(options);
      }
      return nativeShowOpen.invoke(options);
    }) as typeof nativeShowOpen.invoke,
  },
};

// ---------------------------------------------------------------------------
// File System — routed to /api/fs/* and /api/skills/*
// ---------------------------------------------------------------------------

export type SkillFileNode = {
  name: string;
  relativePath: string;
  type: 'directory' | 'file';
  children?: SkillFileNode[];
};

// Keep both transports available: Electron owns dedicated skill-file IPC channels,
// while WebUI must use the backend's workspace-scoped filesystem endpoints.
const webListSkillFiles = httpPost<RawSkillFileNode[], { dir: string; root: string }>('/api/fs/dir');
const webReadSkillFile = httpPost<string | null, { path: string; workspace: string }>('/api/fs/read');
const nativeListSkillFiles = bridge.buildProvider<SkillFileNode[], { skill_location: string }>('skills.files.list');
const nativeReadSkillFile = bridge.buildProvider<string, { skill_location: string; relative_path: string }>(
  'skills.files.read'
);
const nativeTransferWorkspaceFiles = bridge.buildProvider<
  { success: boolean; movedCount: number; error?: string },
  { sourcePath: string; targetPath: string; operation?: 'move' | 'copy' }
>('fs.transferWorkspaceFiles');

/** Raw metadata as the backend serializes it (snake_case). */
type RawFileMetadata = {
  name: string;
  path: string;
  size: number;
  type: string;
  last_modified: number;
  is_directory?: boolean;
};

/** Map backend snake_case metadata to the camelCase {@link IFileMetadata}. */
function fromBackendFileMetadata(raw: RawFileMetadata): IFileMetadata {
  return {
    name: raw.name,
    path: raw.path,
    size: raw.size,
    type: raw.type,
    lastModified: raw.last_modified,
    isDirectory: raw.is_directory,
  };
}

export const fs = {
  getFilesByDir: httpPost<Array<IDirOrFile>, { dir: string; root: string }>('/api/fs/dir'),
  // Reveal a project-scoped entry in the OS file manager (Finder/Explorer).
  // The backend resolves the pe-ref to an absolute path (resolve_reference) and
  // calls shell.showItemInFolder — the front end never builds the absolute path
  // (avoids the Windows verbatim `\\?\` pitfall). Electron-only at the call site.
  reveal: httpPost<void, { pe_id: string; relative_path: string }>('/api/fs/reveal'),
  // Copy a project-scoped entry's absolute device path to the OS clipboard, for
  // the Explorer "copy absolute path" action. Mirrors reveal: the backend resolves
  // the path AND writes the clipboard itself, returning void — the front end never
  // receives the absolute path. Electron desktop-only (a remote WebUI must not use
  // it). Errors come back as codes only, never a message containing a path.
  copyAbsolutePath: httpPost<void, { pe_id: string; relative_path: string }>('/api/fs/copy-absolute-path'),
  // Open a file in the OS default application, addressed by ChatFileRef so it
  // works for all three ref kinds (project / local / upload). The backend
  // resolves the ref and shells out; the front end never receives an absolute
  // path — errors come back as codes only (FILE_NOT_FOUND / REVEAL_FAILED /
  // INTERNAL_ERROR), never a message containing a path. This is the escape hatch
  // for tabs that cannot be previewed (oversized, unsupported), including
  // explorer-opened files that deliberately carry no file_path.
  openSystem: httpPost<void, { file: ChatFileRef }>('/api/fs/open-system'),
  listWorkspaceFiles: withResponseMap(
    httpPost<Array<RawWorkspaceFlatFile>, { root: string }>('/api/fs/list'),
    fromBackendWorkspaceFlatFiles
  ),
  getImageBase64: httpPost<string | null, { path: string; workspace?: string }>('/api/fs/image-base64'),
  fetchRemoteImage: httpPost<string, { url: string }>('/api/fs/fetch-remote-image'),
  readFile: httpPost<string | null, { path: string; workspace?: string }>('/api/fs/read'),
  writeFile: httpPost<boolean, { path: string; data: string; workspace?: string }>('/api/fs/write'),
  getFileMetadata: httpPost<IFileMetadata, { path: string; workspace?: string }>('/api/fs/metadata'),
  // ── ChatFileRef content endpoints (PR-2: preview I/O by ref identity) ──────
  // Read a file addressed by ChatFileRef; `encoding` selects text (utf8) vs image
  // data URL (dataurl) vs raw base64. Backend: POST /api/fs/content → String.
  readContent: httpPost<string, { file: ChatFileRef; encoding: ContentEncoding }>('/api/fs/content'),
  // Write a file addressed by ChatFileRef. Optimistic concurrency: when `ifMatch`
  // (last-known mtime ms) is set it travels as the `If-Match` header, and a stale
  // value yields 409 Conflict (surfaced as BackendHttpError.status). PUT /api/fs/content.
  writeContent: httpPut<boolean, { file: ChatFileRef; data: string; ifMatch?: number }>(
    '/api/fs/content',
    ({ file, data }) => ({ file, data }),
    ({ ifMatch }) => (ifMatch != null ? { 'If-Match': String(ifMatch) } : undefined)
  ),
  // Metadata for a ChatFileRef-addressed file; backend snake_case is mapped to the
  // camelCase IFileMetadata the preview layer reads. POST /api/fs/content/metadata.
  getContentMetadata: withResponseMap(
    httpPost<RawFileMetadata, { file: ChatFileRef }>('/api/fs/content/metadata'),
    fromBackendFileMetadata
  ),
  // Import OS files into a project entry's directory (A-paste). `target` is the
  // drop-target pe + relative dir ('' = its root). Name conflicts are reported in
  // `failed_files` (not overwritten); directories are rejected there this round.
  copyFilesToProject: httpPost<
    { copied_files: string[]; failed_files: Array<{ path: string; reason: string }> },
    { file_paths: string[]; target: { pe_id: string; relative_path: string }; source_root?: string }
  >('/api/fs/copy'),
  readBuiltinRule: httpPost<string, { file_name: string }>('/api/skills/builtin-rule'),
  readBuiltinSkill: httpPost<string, { file_name: string }>('/api/skills/builtin-skill'),
  readAssistantRule: httpPost<string, { assistant_id: string; locale?: string }>('/api/skills/assistant-rule/read'),
  writeAssistantRule: httpPost<boolean, { assistant_id: string; content: string; locale?: string }>(
    '/api/skills/assistant-rule/write'
  ),
  deleteAssistantRule: httpDelete<boolean, { assistant_id: string }>(
    (p) => `/api/skills/assistant-rule/${p.assistant_id}`
  ),
  listAvailableSkills: httpGet<
    Array<{
      name: string;
      description: string;
      location: string;
      relative_location?: string;
      is_auto_inject: boolean;
      is_custom: boolean;
      source: 'builtin' | 'custom' | 'cron' | 'extension';
    }>,
    void
  >('/api/skills'),
  materializeSkillsForAgent: httpPost<
    { skills: Array<{ name: string; source_path: string }> },
    { conversation_id: string; skills: string[] }
  >('/api/skills/materialize-for-agent'),
  readSkillInfo: httpPost<{ name: string; description: string }, { skill_path: string }>('/api/skills/info'),
  importSkill: httpPost<
    {
      skill_name: string;
      skill_names?: string[];
      failed?: Array<{
        source_name: string;
        code: string;
        error_path?: string;
        actual_bytes?: number;
        limit_bytes?: number;
        line?: number;
        column?: number;
      }>;
    },
    { skill_path: string }
  >('/api/skills/import'),
  scanForSkills: httpPost<Array<{ name: string; description: string; path: string }>, { folder_path: string }>(
    '/api/skills/scan'
  ),
  detectCommonSkillPaths: httpGet<Array<{ name: string; path: string }>, void>('/api/skills/detect-paths'),
  detectAndCountExternalSkills: httpGet<
    Array<{
      name: string;
      path: string;
      source: string;
      skills: Array<{ name: string; description: string; path: string }>;
    }>,
    void
  >('/api/skills/detect-external'),
  importSkills: httpPost<
    {
      skill_name: string;
      skill_names?: string[];
      failed?: Array<{
        source_name: string;
        code: string;
        error_path?: string;
        actual_bytes?: number;
        limit_bytes?: number;
        line?: number;
        column?: number;
      }>;
    },
    { skill_path: string }
  >('/api/skills/import'),
  listSkillImportHistory: httpGet<
    Array<{
      id: string;
      operation_id: string;
      source_label: string;
      source_path?: string;
      source_name: string;
      skill_id?: string;
      skill_name?: string;
      status: string;
      error_code?: string;
      error_path?: string;
      actual_bytes?: number;
      limit_bytes?: number;
      line?: number;
      column?: number;
      created_at: number;
    }>,
    void
  >('/api/skills/import-history'),
  getSkillImportLimits: httpGet<{ max_file_bytes: number; max_total_bytes: number }, void>('/api/skills/import-limits'),
  deleteSkill: httpDelete<void, { skill_name: string }>((p) => `/api/skills/${p.skill_name}`),
  getSkillPaths: httpGet<{ user_skills_dir: string; builtin_skills_dir: string }, void>('/api/skills/paths'),
  getCustomExternalPaths: httpGet<Array<{ name: string; path: string }>, void>('/api/skills/external-paths'),
  addCustomExternalPath: httpPost<void, { name: string; path: string }>('/api/skills/external-paths'),
  removeCustomExternalPath: httpDelete<void, { path: string }>(
    (p) => `/api/skills/external-paths?path=${encodeURIComponent(p.path)}`
  ),
  enableSkillsMarket: httpPost<void, void>('/api/skills/market/enable'),
  disableSkillsMarket: httpPost<void, void>('/api/skills/market/disable'),
  listSkillFiles: {
    provider: nativeListSkillFiles.provider,
    invoke: async ({ skill_location }: { skill_location: string }) => {
      if (isElectronRenderer()) return nativeListSkillFiles.invoke({ skill_location });

      // The generic WebUI directory endpoint returns backend-shaped nodes, so
      // normalize them to the same contract consumed from native IPC.
      const root = resolveWebSkillRoot(skill_location);
      const nodes = await webListSkillFiles.invoke({ dir: root, root });
      return fromBackendSkillFileNodes(nodes);
    },
  },
  readSkillFile: {
    provider: nativeReadSkillFile.provider,
    invoke: async ({ skill_location, relative_path }: { skill_location: string; relative_path: string }) => {
      if (isElectronRenderer()) return nativeReadSkillFile.invoke({ skill_location, relative_path });
      const content = await webReadSkillFile.invoke(resolveWebSkillFile(skill_location, relative_path));
      if (content === null) throw new Error('Skill file could not be read');
      return content;
    },
  },
  transferWorkspaceFiles: {
    provider: nativeTransferWorkspaceFiles.provider,
    invoke: async (params: { sourcePath: string; targetPath: string; operation?: 'move' | 'copy' }) => {
      if (isElectronRenderer()) return nativeTransferWorkspaceFiles.invoke(params);
      return { success: true, movedCount: 0 };
    },
  },
};

// ---------------------------------------------------------------------------
// File Watch — routed to /api/fs/watch/*
// ---------------------------------------------------------------------------

// Note for whoever next compares a watch event's path against a local one: the
// workspace Office watch removed here carried the repo's only macOS
// `/private/var` → `/var` (and `/private/tmp` → `/tmp`) normalizer. macOS reports
// watch events under the `/private` symlink while a workspace path usually is not,
// so a naive string comparison silently never matches on that platform. The fold
// survives as `normalizeWatchPath` in `renderer/utils/workspace/workspace.ts` —
// use it on both sides of the comparison.

// File streaming updates (real-time content push when agent writes)
export const fileStream = {
  contentUpdate: wsEmitter<{
    file_path: string;
    content: string;
    workspace: string;
    relative_path: string;
    operation: 'write' | 'delete';
  }>('fileStream.contentUpdate'),
};

// ---------------------------------------------------------------------------
// Google Auth — stubbed (Electron-native OAuth flow)
// ---------------------------------------------------------------------------

export const googleAuth = {
  status: stubProvider<IBridgeResponse<{ account: string }>, { proxy?: string }>('googleAuth.status', {
    success: false,
    msg: 'Google Auth not available in backend mode',
  }),
  /** Trigger Google OAuth sign-in flow (opens browser). */
  login: httpPost<{ success: boolean; account?: string; error?: string }, { proxy?: string }>('/api/google/auth/login'),
  /** Sign out of Google account. */
  logout: httpPost<{ success: boolean }, void>('/api/google/auth/logout'),
};

// ---------------------------------------------------------------------------
// Google subscription status (Google OAuth provider path, used by aionrs)
// ---------------------------------------------------------------------------

export const google = {
  subscriptionStatus: httpGet<
    { isSubscriber: boolean; tier?: string; lastChecked: number; message?: string },
    { proxy?: string }
  >('/api/google/subscription-status'),
};

// ---------------------------------------------------------------------------
// Bedrock connection test
// ---------------------------------------------------------------------------

export const bedrock = {
  testConnection: httpPost<
    { msg?: string },
    {
      bedrock_config: {
        auth_method: 'accessKey' | 'profile';
        region: string;
        access_key_id?: string;
        secret_access_key?: string;
        profile?: string;
      };
    }
  >('/api/bedrock/test-connection'),
};

// ---------------------------------------------------------------------------
// Mode (Provider management) — routed to /api/providers/*
// ---------------------------------------------------------------------------

export const mode = {
  listProviders: httpGet<IProvider[], void>('/api/providers'),
  createProvider: httpPost<IProvider, CreateProviderRequest>('/api/providers'),
  updateProvider: httpPut<IProvider, { id: string } & UpdateProviderRequest>(
    (p) => `/api/providers/${p.id}`,
    (p) => {
      const { id: _id, ...body } = p;
      return body;
    }
  ),
  deleteProvider: httpDelete<void, { id: string }>((p) => `/api/providers/${p.id}`),
  fetchProviderModels: httpPost<FetchModelsResponse, { id: string; try_fix?: boolean }>(
    (p) => `/api/providers/${p.id}/models`,
    (p) => ({ try_fix: p.try_fix })
  ),
  /**
   * Pre-create form preview — anonymous fetch-models (T1b).
   * Takes credentials in the body, no provider row required. Used by
   * AddPlatformModal / EditModeModal / ApiKeyEditorModal while the
   * dropdown is still being populated.
   */
  fetchModelList: httpPost<FetchModelsResponse, FetchModelsAnonymousRequest>('/api/providers/fetch-models'),
  detectProtocol: httpPost<ProtocolDetectionResponse, ProtocolDetectionRequest>('/api/providers/detect-protocol'),
};

// ---------------------------------------------------------------------------
// ACP Conversation — routed to /api/agents/* + conversation routes
// ---------------------------------------------------------------------------

export const acpConversation = {
  sendMessage: conversation.sendMessage,
  responseStream: conversation.responseStream,
  /** Management view used by Agent settings. */
  getManagedAgents: httpGet<import('@/renderer/utils/model/agentTypes').ManagedAgent[], void>('/api/agents/management'),
  getAgentOverrides: httpGet<
    { command_override?: string; env_override: { name: string; value: string }[] },
    { id: string }
  >((p) => `/api/agents/${encodeURIComponent(p.id)}/overrides`),
  setAgentOverrides: httpPut<
    import('@/renderer/utils/model/agentTypes').ManagedAgent,
    { id: string; command_override?: string | null; env_override?: { name: string; value: string }[] }
  >(
    (p) => `/api/agents/${encodeURIComponent(p.id)}/overrides`,
    (p) => ({ command_override: p.command_override, env_override: p.env_override })
  ),
  refreshCustomAgents: httpPost<void, void>('/api/agents/refresh'),
  testCustomAgent: httpPost<
    { step: 'success' } | { step: 'fail_cli'; error: string } | { step: 'fail_acp'; error: string },
    { command: string; acp_args?: string[]; env?: Record<string, string>; runtime_scope_id?: string }
  >('/api/agents/custom/try-connect'),
  createCustomAgent: httpPost<
    AgentMetadata,
    {
      name: string;
      command: string;
      icon?: string;
      args?: string[];
      env?: Array<{ name: string; value: string; description?: string }>;
      advanced?: {
        yolo_id?: string;
        native_skills_dirs?: string[];
        behavior_policy?: { supports_side_question?: boolean };
        description?: string;
      };
    }
  >('/api/agents/custom'),
  updateCustomAgent: httpPut<
    AgentMetadata,
    {
      id: string;
      name: string;
      command: string;
      icon?: string;
      args?: string[];
      env?: Array<{ name: string; value: string; description?: string }>;
      advanced?: {
        yolo_id?: string;
        native_skills_dirs?: string[];
        behavior_policy?: { supports_side_question?: boolean };
        description?: string;
      };
    }
  >(
    (p) => `/api/agents/custom/${p.id}`,
    (p) => {
      const { id: _id, ...rest } = p;
      return rest;
    }
  ),
  deleteCustomAgent: httpDelete<{ deleted: boolean }, { id: string }>((p) => `/api/agents/custom/${p.id}`),
  setAgentEnabled: httpPatch<AgentMetadata, { id: string; enabled: boolean }>(
    (p) => `/api/agents/${p.id}/enabled`,
    (p) => ({ enabled: p.enabled })
  ),
  checkManagedAgentHealthById: httpPost<import('@/renderer/utils/model/agentTypes').ManagedAgent, { id: string }>(
    (p) => `/api/agents/${p.id}/health-check`,
    () => undefined
  ),
  checkProviderHealth: httpPost<ProviderHealthCheckResponse, ProviderHealthCheckRequest>(
    '/api/agents/provider-health-check'
  ),
  setConfigOption: httpPut<SetConfigOptionResponse, { conversation_id: string; option_id: string; value: string }>(
    (p) => `/api/conversations/${p.conversation_id}/config-options/${encodeURIComponent(p.option_id)}`,
    (p): SetConfigOptionRequest => ({ value: p.value })
  ),
};

// ---------------------------------------------------------------------------
// MCP Service — routed to /api/mcp/*
// ---------------------------------------------------------------------------

export const mcpService = {
  listServers: httpGet<IMcpServer[], void>('/api/mcp/servers'),
  createServer: httpPost<
    IMcpServer,
    Pick<IMcpServer, 'name' | 'description' | 'transport' | 'original_json' | 'builtin'>
  >('/api/mcp/servers'),
  importServers: httpPost<
    IMcpServer[],
    { servers: Array<Pick<IMcpServer, 'name' | 'description' | 'transport' | 'original_json' | 'builtin'>> }
  >('/api/mcp/servers/import'),
  updateServer: httpPut<
    IMcpServer,
    {
      id: string;
      data: Partial<Pick<IMcpServer, 'name' | 'description' | 'transport' | 'original_json' | 'builtin'>>;
    }
  >(
    (p) => `/api/mcp/servers/${p.id}`,
    (p) => p.data
  ),
  deleteServer: httpDelete<void, { id: string }>((p) => `/api/mcp/servers/${p.id}`),
  toggleServer: httpPost<IMcpServer, { id: string }>(
    (p) => `/api/mcp/servers/${p.id}/toggle`,
    () => undefined
  ),
  batchImportServers: httpPost<
    IMcpServer[],
    { servers: Array<Partial<IMcpServer> & Pick<IMcpServer, 'name' | 'transport'>> }
  >('/api/mcp/servers/import'),
  getAgentMcpConfigs: httpGet<
    Array<{
      source: string;
      servers: Array<
        IMcpServer & {
          importable: boolean;
          import_skip_reason?: string;
        }
      >;
    }>,
    void
  >('/api/mcp/agent-configs'),
  testMcpConnection: httpPost<
    {
      success: boolean;
      tools?: Array<{
        name: string;
        description?: string;
        input_schema?: unknown;
        _meta?: Record<string, unknown>;
      }>;
      error?: string;
      code?: string;
      details?: unknown;
      needsAuth?: boolean;
      needs_auth?: boolean;
      authMethod?: 'oauth' | 'basic';
      auth_method?: 'oauth' | 'basic';
      wwwAuthenticate?: string;
      www_authenticate?: string;
    },
    IMcpServer & { runtime_scope_id?: string }
  >('/api/mcp/test-connection'),
  checkOAuthStatus: httpPost<{ authenticated: boolean }, { server_url: string }>('/api/mcp/oauth/check-status'),
  loginMcpOAuth: httpPost<{ success: boolean; error?: string }, { server_url: string }>('/api/mcp/oauth/login'),
  logoutMcpOAuth: httpPost<void, { server_url: string }>('/api/mcp/oauth/logout'),
  getAuthenticatedServers: httpGet<string[], void>('/api/mcp/oauth/authenticated'),
};

export const openclawConversation = {
  sendMessage: conversation.sendMessage,
  responseStream: conversation.responseStream,
  getRuntime: httpGet<
    {
      conversation_id: string;
      runtime: {
        workspace?: string;
        backend?: string;
        agent_name?: string;
        cli_path?: string;
        model?: string;
        session_key?: string | null;
        is_connected?: boolean;
        has_active_session?: boolean;
        identity_hash?: string | null;
      };
      expected?: {
        expected_workspace?: string;
        expected_backend?: string;
        expected_agent_name?: string;
        expected_cli_path?: string;
        expected_model?: string;
        expected_identity_hash?: string | null;
        switched_at?: number;
      };
    },
    { conversation_id: string }
  >((p) => `/api/conversations/${p.conversation_id}/openclaw/runtime`),
};

// ---------------------------------------------------------------------------
// Remote Agent — routed to /api/remote-agents/*
// ---------------------------------------------------------------------------

export const remoteAgent = {
  list: httpGet<import('@/common/types/agent/remoteAgentTypes').RemoteAgentConfig[], void>('/api/remote-agents'),
  get: httpGet<import('@/common/types/agent/remoteAgentTypes').RemoteAgentConfig | null, { id: string }>(
    (p) => `/api/remote-agents/${p.id}`
  ),
  create: httpPost<
    import('@/common/types/agent/remoteAgentTypes').RemoteAgentConfig,
    import('@/common/types/agent/remoteAgentTypes').RemoteAgentInput
  >('/api/remote-agents'),
  update: httpPut<
    boolean,
    { id: string; updates: Partial<import('@/common/types/agent/remoteAgentTypes').RemoteAgentInput> }
  >(
    (p) => `/api/remote-agents/${p.id}`,
    (p) => p.updates
  ),
  delete: httpDelete<boolean, { id: string }>((p) => `/api/remote-agents/${p.id}`),
  testConnection: httpPost<
    { success: boolean; error?: string },
    { url: string; auth_type: string; auth_token?: string; allow_insecure?: boolean }
  >('/api/remote-agents/test-connection'),
  handshake: httpPost<{ status: 'ok' | 'pending_approval' | 'error'; error?: string }, { id: string }>(
    (p) => `/api/remote-agents/${p.id}/handshake`
  ),
};

// ---------------------------------------------------------------------------
// Database — routed to conversation/message endpoints
// ---------------------------------------------------------------------------

export type PaginatedResult<T> = {
  items: T[];
  total: number;
  has_more: boolean;
};

export type MessageCursorPage<T> = {
  items: T[];
  oldest_cursor: string | null;
  newest_cursor: string | null;
  has_more_before: boolean;
  has_more_after: boolean;
};

export type GetConversationMessagesParams = {
  conversation_id: string;
  limit?: number;
  before?: string;
  after?: string;
  anchor_message_id?: string;
  content_mode?: 'compact' | 'full';
};

export const database = {
  getConversationMessages: httpGet<
    MessageCursorPage<import('@/common/chat/chatLib').TMessage>,
    GetConversationMessagesParams
  >((p) => {
    const params = new URLSearchParams();
    if (p.limit !== undefined) params.set('limit', String(p.limit));
    if (p.before) params.set('before', p.before);
    if (p.after) params.set('after', p.after);
    if (p.anchor_message_id) params.set('anchor_message_id', p.anchor_message_id);
    if (p.content_mode) params.set('content_mode', p.content_mode);
    const qs = params.toString();
    return `/api/conversations/${p.conversation_id}/messages${qs ? `?${qs}` : ''}`;
  }),
  getConversationMessage: httpGet<
    import('@/common/chat/chatLib').TMessage,
    { conversation_id: string; message_id: string }
  >((p) => `/api/conversations/${p.conversation_id}/messages/${encodeURIComponent(p.message_id)}`),
  /**
   * Newest message of one type, or null. Serves the plan bar: `upsert_message`
   * does not refresh `created_at`, so a plan row stays anchored at the start of
   * its turn and a busy turn buries it outside the paginated load.
   */
  getLatestConversationMessageOfType: httpGet<
    import('@/common/chat/chatLib').TMessage | null,
    { conversation_id: string; type: string }
  >((p) => `/api/conversations/${p.conversation_id}/messages/latest?type=${encodeURIComponent(p.type)}`),
  getUserConversations: withResponseMap(
    httpGet<PaginatedResult<import('@/common/config/storage').TChatConversation>, { cursor?: string; limit?: number }>(
      (p) => {
        const params = new URLSearchParams();
        if (p.cursor) params.set('cursor', p.cursor);
        if (p.limit) params.set('limit', String(p.limit));
        const qs = params.toString();
        return `/api/conversations${qs ? `?${qs}` : ''}`;
      }
    ),
    fromApiPaginatedConversations
  ),
  searchConversationMessages: withResponseMap(
    httpGet<PaginatedResult<ApiMessageSearchItem>, { keyword: string; page?: number; page_size?: number }>(
      (p) =>
        `/api/messages/search?keyword=${encodeURIComponent(p.keyword)}&page=${p.page ?? 1}&page_size=${p.page_size ?? 50}`
    ),
    fromApiSearchResult
  ),
};

// Preview panel
export const preview = {
  open: bridge.buildEmitter<{
    content: string;
    content_type: import('../types/office/preview').PreviewContentType;
    metadata?: {
      title?: string;
      file_name?: string;
    };
  }>('preview.open'),
};

// ---------------------------------------------------------------------------
// Document conversion
// ---------------------------------------------------------------------------

export const document = {
  convert: httpPost<
    import('../types/office/conversion').DocumentConversionResponse,
    import('../types/office/conversion').DocumentConversionRequest
  >('/api/document/convert'),
};

// ---------------------------------------------------------------------------
// Office Previews — routed to /api/*-preview/*
// ---------------------------------------------------------------------------

// Office watch bridges. start/stop additively carry a `file` (ChatFileRef) the
// backend prefers over `file_path` (resolves pe→path server-side, keeps the same
// watch session key for stop). `file_path` is still sent (required by the DTO;
// '' when only a ref is available) and used as the legacy fallback.
type OfficeStartParams = { file_path?: string; workspace?: string; file?: ChatFileRef };
type OfficeStopParams = { file_path?: string; file?: ChatFileRef };
const officeStartBody = (p: OfficeStartParams) => ({
  file_path: p.file_path ?? '',
  workspace: p.workspace,
  file: p.file,
});
const officeStopBody = (p: OfficeStopParams) => ({ file_path: p.file_path ?? '', file: p.file });

export const pptPreview = {
  start: httpPost<{ url: string; error?: string }, OfficeStartParams>('/api/ppt-preview/start', officeStartBody),
  stop: httpPost<void, OfficeStopParams>('/api/ppt-preview/stop', officeStopBody),
  status: wsEmitter<{ state: 'starting' | 'installing' | 'ready' | 'error'; message?: string }>('ppt-preview.status'),
};

export const wordPreview = {
  start: httpPost<{ url: string; error?: string }, OfficeStartParams>('/api/word-preview/start', officeStartBody),
  stop: httpPost<void, OfficeStopParams>('/api/word-preview/stop', officeStopBody),
  status: wsEmitter<{ state: 'starting' | 'installing' | 'ready' | 'error'; message?: string }>('word-preview.status'),
};

export const excelPreview = {
  start: httpPost<{ url: string; error?: string }, OfficeStartParams>('/api/excel-preview/start', officeStartBody),
  stop: httpPost<void, OfficeStopParams>('/api/excel-preview/stop', officeStopBody),
  status: wsEmitter<{ state: 'starting' | 'installing' | 'ready' | 'error'; message?: string }>('excel-preview.status'),
};

// ---------------------------------------------------------------------------
// Deep Link — stays IPC (Electron protocol handler)
// ---------------------------------------------------------------------------

export const deepLink = {
  received: bridge.buildEmitter<{
    action: string;
    params: Record<string, string>;
  }>('deep-link.received'),
};

// ---------------------------------------------------------------------------
// Window Controls — stays IPC (Electron-native)
// ---------------------------------------------------------------------------

export const windowControls = {
  minimize: bridge.buildProvider<void, void>('window-controls:minimize'),
  maximize: bridge.buildProvider<void, void>('window-controls:maximize'),
  unmaximize: bridge.buildProvider<void, void>('window-controls:unmaximize'),
  close: bridge.buildProvider<void, void>('window-controls:close'),
  isMaximized: bridge.buildProvider<boolean, void>('window-controls:is-maximized'),
  maximizedChanged: bridge.buildEmitter<{ is_maximized: boolean }>('window-controls:maximized-changed'),
};

// ---------------------------------------------------------------------------
// Theme — stays IPC (main process owns the resolved-theme cache)
// ---------------------------------------------------------------------------

export const theme = {
  // main → all renderers: the resolved active theme changed
  changed: bridge.buildEmitter<Theme>('theme:changed'),
  // renderer → main: publish a newly resolved theme (main caches + re-emits `changed`)
  setActive: bridge.buildProvider<void, Theme>('theme:set-active'),
  // any window → main: pull the currently cached resolved theme on load (null if none yet)
  requestCurrent: bridge.buildProvider<Theme | null, void>('theme:request-current'),
};

// ---------------------------------------------------------------------------
// System Settings — routed to /api/settings/* unless they need Electron-native side effects.
// ---------------------------------------------------------------------------

export const systemSettings = {
  getCloseToTray: bridge.buildProvider<boolean, void>('system-settings:get-close-to-tray'),
  setCloseToTray: bridge.buildProvider<void, { enabled: boolean }>('system-settings:set-close-to-tray'),
  getOrgBackgroundExecution: bridge.buildProvider<boolean, void>('system-settings:get-org-background-execution'),
  setOrgBackgroundExecution: bridge.buildProvider<void, { enabled: boolean }>(
    'system-settings:set-org-background-execution'
  ),
  getNotificationEnabled: httpGetClientSetting<boolean>('notificationEnabled'),
  setNotificationEnabled: httpPut<void, { enabled: boolean }>('/api/settings/client', (p) => ({
    notificationEnabled: p.enabled,
  })),
  getCronNotificationEnabled: httpGetClientSetting<boolean>('cronNotificationEnabled'),
  setCronNotificationEnabled: httpPut<void, { enabled: boolean }>('/api/settings/client', (p) => ({
    cronNotificationEnabled: p.enabled,
  })),
  getKeepAwake: httpGetClientSetting<boolean>('keepAwake'),
  setKeepAwake: httpPut<void, { enabled: boolean }>('/api/settings/client', (p) => ({ keepAwake: p.enabled })),
  changeLanguage: httpPatch<void, { language: string }>('/api/settings', (p) => ({ language: p.language })),
  // Cross-session messaging master switch. NOTE the channel differs from the
  // sibling switches above: this one is a TYPED COLUMN on `system_settings`
  // (migration 040), so it goes through `/api/settings`, not the
  // `/api/settings/client` KV. `changeLanguage` right above is the precedent.
  getCrossSessionMessageEnabled: httpGet<{ cross_session_message_enabled: boolean }, void>('/api/settings'),
  setCrossSessionMessageEnabled: httpPatch<void, { enabled: boolean }>('/api/settings', (p) => ({
    cross_session_message_enabled: p.enabled,
  })),
  languageChanged: wsEmitter<{ language: string }>('system-settings:language-changed'),
  getSaveUploadToWorkspace: httpGetClientSetting<boolean>('saveUploadToWorkspace'),
  setSaveUploadToWorkspace: httpPut<void, { enabled: boolean }>('/api/settings/client', (p) => ({
    saveUploadToWorkspace: p.enabled,
  })),
  getPetEnabled: bridge.buildProvider<boolean, void>('system-settings:get-pet-enabled'),
  setPetEnabled: bridge.buildProvider<void, { enabled: boolean }>('system-settings:set-pet-enabled'),
  getPetSize: bridge.buildProvider<number, void>('system-settings:get-pet-size'),
  setPetSize: bridge.buildProvider<void, { size: number }>('system-settings:set-pet-size'),
  getPetDnd: bridge.buildProvider<boolean, void>('system-settings:get-pet-dnd'),
  setPetDnd: bridge.buildProvider<void, { dnd: boolean }>('system-settings:set-pet-dnd'),
  getPetConfirmEnabled: bridge.buildProvider<boolean, void>('system-settings:get-pet-confirm-enabled'),
  setPetConfirmEnabled: bridge.buildProvider<void, { enabled: boolean }>('system-settings:set-pet-confirm-enabled'),
  ensureNodeRuntime: httpPost<{ ready: boolean }, { scope: IRuntimeStatusScope }>('/api/system/ensure-node-runtime'),
  ensureManagedAcpTool: httpPost<{ ready: boolean }, { scope: IRuntimeStatusScope; tool_id: string }>(
    '/api/system/ensure-managed-acp-tool'
  ),
};

// ---------------------------------------------------------------------------
// Centralized Token Optimization (Workplace + Organization)
// ---------------------------------------------------------------------------

export const tokenOptimization = {
  getSettings: bridge.buildProvider<import('../costs/optimization').TokenOptimizationSettings, void>(
    'token-optimization:get-settings'
  ),
  setSettings: bridge.buildProvider<
    import('../costs/optimization').TokenOptimizationSettings,
    Partial<import('../costs/optimization').TokenOptimizationSettings>
  >('token-optimization:set-settings'),
  getRtkStatus: bridge.buildProvider<import('../costs/optimization').RtkStatus, { forceRefresh?: boolean } | void>(
    'token-optimization:get-rtk-status'
  ),
  getRecentEvents: bridge.buildProvider<import('../costs/optimization').TokenOptimizationEvent[], void>(
    'token-optimization:get-recent-events'
  ),
  clearEvents: bridge.buildProvider<void, void>('token-optimization:clear-events'),
  eventRecorded: bridge.buildEmitter<import('../costs/optimization').TokenOptimizationEvent>(
    'token-optimization:event-recorded'
  ),
};

// ---------------------------------------------------------------------------
// Notification — stays IPC (Electron-native Notification API)
// ---------------------------------------------------------------------------

export type INotificationOptions = {
  title: string;
  body: string;
  icon?: string;
  conversation_id?: string;
  run_id?: string;
  route?: string;
};

export type INotificationClickPayload = {
  conversation_id?: string;
  run_id?: string;
  route?: string;
};

export const notification = {
  show: bridge.buildProvider<void, INotificationOptions>('notification.show'),
  clicked: bridge.buildEmitter<INotificationClickPayload>('notification.clicked'),
};

// ---------------------------------------------------------------------------
// Task management — stubbed (internal process management)
// ---------------------------------------------------------------------------

export const task = {
  stopAll: stubProvider<{ success: boolean; count: number }, void>('task.stopAll', { success: true, count: 0 }),
  getRunningCount: stubProvider<{ success: boolean; count: number }, void>('task.getRunningCount', {
    success: true,
    count: 0,
  }),
};

// ---------------------------------------------------------------------------
// WebUI — mix: start/stop/getStatus/statusChanged stay IPC (Electron-only
// lifecycle owned by the main process, can't run in backend); credential
// operations route to backend /api/webui/* under local-mode.
// ---------------------------------------------------------------------------

export interface IWebUIStatus {
  running: boolean;
  port: number;
  allowRemote: boolean;
  localUrl: string;
  networkUrl?: string;
  lanIP?: string;
  adminUsername: string;
  initialPassword?: string;
}

export interface IWebUIStartResult {
  port: number;
  allowRemote: boolean;
  localUrl: string;
  networkUrl?: string;
  lanIP?: string;
  initialPassword?: string;
}

export const webui = {
  getStatus: bridge.buildProvider<IWebUIStatus, void>('webui.get-status'),
  start: bridge.buildProvider<IWebUIStartResult, { port?: number; allowRemote?: boolean; bindAddress?: string }>(
    'webui.start'
  ),
  stop: bridge.buildProvider<void, void>('webui.stop'),
  statusChanged: bridge.buildEmitter<{
    running: boolean;
    port?: number;
    localUrl?: string;
    networkUrl?: string;
    lanIP?: string;
    initialPassword?: string;
  }>('webui.status-changed'),
  changePassword: httpPost<void, { newPassword: string }>('/api/webui/change-password', (p) => ({
    new_password: p.newPassword,
  })),
  changeUsername: httpPost<{ username: string }, { newUsername: string }>('/api/webui/change-username', (p) => ({
    new_username: p.newUsername,
  })),
  resetPassword: httpPost<{ new_password: string }, void>('/api/webui/reset-password'),
  generateQRToken: httpPost<{ token: string; expires_at_ms: number }, void>('/api/webui/generate-qr-token'),
};

// ---------------------------------------------------------------------------
// Tailscale — Electron-only lifecycle for VPN integration
// ---------------------------------------------------------------------------

export interface ITailscaleStatus {
  installed: boolean;
  running: boolean;
  authenticated: boolean;
  tailscaleIP?: string;
  machineName?: string;
  dnsName?: string;
  exitNode?: string;
  error?: string;
}

export interface ITailscaleHttpsServeStatus {
  installed: boolean;
  running: boolean;
  authenticated: boolean;
  serving: boolean;
  dnsName?: string;
  localPort?: number;
  httpsBaseUrl?: string;
  mobilePwaUrl?: string;
  companionApiBaseUrl?: string;
  sttStreamUrl?: string;
  error?: string;
  actionHint?: string;
}

export interface ITailscalePeer {
  ip: string;
  name: string;
  online: boolean;
}

export const tailscale = {
  getStatus: bridge.buildProvider<ITailscaleStatus, void>('tailscale.get-status'),
  start: bridge.buildProvider<boolean, void>('tailscale.start'),
  stop: bridge.buildProvider<boolean, void>('tailscale.stop'),
  openAuth: bridge.buildProvider<void, void>('tailscale.open-auth'),
  downloadInstaller: bridge.buildProvider<string | null, void>('tailscale.download-installer'),
  runInstaller: bridge.buildProvider<boolean, { path?: string } | void>('tailscale.run-installer'),
  checkInstalled: bridge.buildProvider<boolean, void>('tailscale.check-installed'),
  getPeers: bridge.buildProvider<ITailscalePeer[], void>('tailscale.get-peers'),
  getHttpsServeStatus: bridge.buildProvider<ITailscaleHttpsServeStatus, void>('tailscale.get-https-serve-status'),
  enableHttpsServe: bridge.buildProvider<ITailscaleHttpsServeStatus, { localPort: number }>(
    'tailscale.enable-https-serve'
  ),
  disableHttpsServe: bridge.buildProvider<ITailscaleHttpsServeStatus, void>('tailscale.disable-https-serve'),
};

// ---------------------------------------------------------------------------
// Cron — routed to /api/cron/*
// ---------------------------------------------------------------------------

export const cron = {
  listJobs: httpGet<ICronJob[], void>('/api/cron/jobs'),
  listJobsByConversation: httpGet<ICronJob[], { conversation_id: string }>(
    (p) => `/api/cron/jobs?conversation_id=${encodeURIComponent(p.conversation_id)}`
  ),
  getJob: httpGet<ICronJob | null, { job_id: string }>((p) => `/api/cron/jobs/${p.job_id}`),
  addJob: httpPost<ICronJob, ICreateCronJobParams>('/api/cron/jobs'),
  updateJob: httpPut<ICronJob, { job_id: string; updates: ICronJobUpdateParams }>(
    (p) => `/api/cron/jobs/${p.job_id}`,
    (p) => ({
      name: p.updates.name,
      description: p.updates.description,
      enabled: p.updates.enabled,
      schedule: p.updates.schedule,
      message: p.updates.target?.payload.text,
      execution_mode: p.updates.target?.execution_mode,
      agent_config: p.updates.metadata?.agent_config,
      conversation_title: p.updates.metadata?.conversation_title,
      max_retries: p.updates.state?.max_retries,
      queue_enabled: p.updates.state?.queue_enabled,
    })
  ),
  removeJob: httpDelete<void, { job_id: string }>((p) => `/api/cron/jobs/${p.job_id}`),
  runNow: httpPost<{ conversation_id: string }, { job_id: string }>((p) => `/api/cron/jobs/${p.job_id}/run`),
  saveSkill: httpPost<void, { job_id: string; content: string }>(
    (p) => `/api/cron/jobs/${p.job_id}/skill`,
    (p) => ({ content: p.content })
  ),
  hasSkill: withResponseMap(
    httpGet<{ has_skill: boolean }, { job_id: string }>((p) => `/api/cron/jobs/${p.job_id}/skill`),
    (data) => Boolean(data?.has_skill)
  ),
  deleteSkill: httpDelete<void, { job_id: string }>((p) => `/api/cron/jobs/${p.job_id}/skill`),
  onJobCreated: wsEmitter<ICronJob>('cron.job-created'),
  onJobUpdated: wsEmitter<ICronJob>('cron.job-updated'),
  onJobRemoved: wsEmitter<{ job_id: string }>('cron.job-removed'),
  onJobExecuted: wsEmitter<{ job_id: string; status: 'ok' | 'error' | 'skipped' | 'missed'; error?: string }>(
    'cron.job-executed'
  ),
};

// ---------------------------------------------------------------------------
// Cron types (re-exported for consumers)
// ---------------------------------------------------------------------------

export type ICronSchedule =
  | { kind: 'at'; atMs: number; description: string }
  | { kind: 'every'; everyMs: number; description: string }
  | { kind: 'cron'; expr: string; tz?: string; description: string };

export interface ICronJob {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  schedule: ICronSchedule;
  target: {
    payload: { kind: 'message'; text: string };
    execution_mode?: 'existing' | 'new_conversation';
  };
  metadata: {
    conversation_id: string;
    conversation_title?: string;
    agent_type: string;
    created_by: 'user' | 'agent';
    created_at: number;
    updated_at: number;
    agent_config?: ICronAgentConfigRead;
  };
  state: {
    next_run_at_ms?: number;
    last_run_at_ms?: number;
    last_status?: 'ok' | 'error' | 'skipped' | 'missed';
    last_error?: string;
    run_count: number;
    retry_count: number;
    max_retries: number;
    queue_enabled: boolean;
  };
}

export interface ICronAgentConfigRead {
  name: string;
  cli_path?: string;
  is_preset?: boolean;
  assistant_id?: string;
  /** @deprecated Legacy assistant identity kept for read compatibility only. */
  custom_agent_id?: string;
  mode?: string;
  model_id?: string;
  model?: ICronProviderModel;
  config_options?: Record<string, string>;
  workspace?: string;
}

export interface ICronProviderModel {
  provider_id: string;
  model: string;
  use_model?: string;
}

export interface ICronAgentConfigWrite {
  name: string;
  assistant_id?: string;
  mode?: string;
  model_id?: string;
  model?: ICronProviderModel;
  config_options?: Record<string, string>;
  workspace?: string;
}

export interface ICreateCronJobParams {
  name: string;
  description?: string;
  schedule: ICronSchedule;
  prompt?: string;
  message?: string;
  conversation_id: string;
  conversation_title?: string;
  created_by: 'user' | 'agent';
  execution_mode?: 'existing' | 'new_conversation';
  queue_enabled?: boolean;
  agent_config?: ICronAgentConfigWrite;
}

export interface ICronJobUpdateParams {
  name?: string;
  description?: string;
  enabled?: boolean;
  schedule?: ICronSchedule;
  target?: {
    payload?: { kind: 'message'; text: string };
    execution_mode?: 'existing' | 'new_conversation';
  };
  metadata?: {
    conversation_title?: string;
    agent_config?: ICronAgentConfigWrite;
  };
  state?: {
    max_retries?: number;
    queue_enabled?: boolean;
  };
}

// ---------------------------------------------------------------------------
// Shared types (re-exported for consumers)
// ---------------------------------------------------------------------------

interface ISendMessageParams {
  input: string;
  conversation_id: string;
  /** Source-tagged file refs; the backend resolves each to an absolute path and
   *  injects it into the message. See {@link ChatFileRef}. */
  files?: ChatFileRef[];
  loading_id?: string;
  inject_skills?: string[];
  /** Conversations the user referenced with `@@`. Ids only — the backend
   *  resolves the (mutable) name from the id. */
  sessions?: SessionRef[];
}

// Server-assigned identifier for the newly created user message. Clients must
// use this as the canonical msg_id when rendering an optimistic bubble so the
// local state aligns with DB rows and WebSocket stream events.
export interface ISendMessageResult {
  msg_id: string;
  turn_id: string;
  runtime: TConversationRuntimeSummary;
}

export interface IAnswerAskParams {
  conversation_id: string;
  request_id: string;
  answers?: Array<{ question: string; labels: string[] }>;
  decline?: boolean;
}

export interface IConfirmMessageParams {
  confirm_key: string;
  msg_id: string;
  conversation_id: string;
  call_id: string;
}

export interface ICreateConversationParams {
  type?: 'acp' | 'aionrs';
  id?: string;
  name?: string;
  model?: TProviderWithModel;
  assistant?: {
    id: string;
    locale?: string;
    conversation_overrides?: {
      model?: string;
      permission?: string;
      skill_ids?: string[];
      disabled_builtin_skill_ids?: string[];
      mcp_ids?: string[];
    };
  };
  extra: {
    workspace?: string;
    custom_workspace?: boolean;
    default_files?: string[];
    cli_path?: string;
    gateway?: {
      host?: string;
      port?: number;
      token?: string;
      password?: string;
      use_external_gateway?: boolean;
      cli_path?: string;
    };
    web_search_engine?: 'google' | 'default';
    context?: string;
    context_file_name?: string;
    /** Transient: preset opt-in skills. Consumed by backend create handler
     *  and stripped before persistence. */
    preset_enabled_skills?: string[];
    /** Transient: auto-inject skills the user opted out of on the Guid page.
     *  Consumed by backend create handler and stripped before persistence. */
    exclude_auto_inject_skills?: string[];
    selected_mcp_server_ids?: string[];
    selected_session_mcp_servers?: ISessionMcpServer[];
    codex_model?: string;
    thought_level?: string;
    cached_config_options?: import('../types/platform/acpTypes').AcpSessionConfigOption[];
    pending_config_options?: Record<string, string>;
    runtime_validation?: {
      expected_workspace?: string;
      expected_backend?: string;
      expected_agent_name?: string;
      expected_cli_path?: string;
      expected_model?: string;
      expected_identity_hash?: string | null;
      switched_at?: number;
    };
    /** Legacy marker for pre-provider-probe health-check conversations. */
    is_health_check?: boolean;
    remote_agent_id?: string;
    extra_skill_paths?: string[];
    team_id?: string;
    mode?: 'workplace' | 'organization';
    orgConversationId?: string;
  };
  mode?: 'workplace' | 'organization';
}

interface IResetConversationParams {
  id?: string;
}

export interface IDirOrFile {
  name: string;
  fullPath: string;
  relativePath: string;
  isDir: boolean;
  isFile: boolean;
  children?: Array<IDirOrFile>;
}

export interface IFileMetadata {
  name: string;
  path: string;
  size: number;
  type: string;
  lastModified: number;
  isDirectory?: boolean;
}

export type IWorkspaceFlatFile = {
  name: string;
  fullPath: string;
  relativePath: string;
};

export interface IResponseMessage {
  type: string;
  data: unknown;
  msg_id: string;
  turn_id?: string;
  conversation_id: string;
  created_at?: number;
  /** Backend turn anchor (codex Turn.id) for fork gating; mirrors the
   *  persisted messages.backend_turn_id so live frames gate like history. */
  backend_turn_id?: string;
  hidden?: boolean;
  position?: 'left' | 'right' | 'center' | 'pop';
  status?: 'finish' | 'pending' | 'error' | 'work';
  /** Replace accumulated text for the same msg_id instead of appending. */
  replace?: boolean;
}

export type IConversationArtifactKind = 'cron_trigger' | 'skill_suggest';
export type IConversationArtifactStatus = 'active' | 'pending' | 'dismissed' | 'saved';

export interface IConversationArtifactBase<
  Kind extends IConversationArtifactKind,
  Payload extends Record<string, unknown>,
> {
  id: string;
  conversation_id: string;
  cron_job_id?: string;
  kind: Kind;
  status: IConversationArtifactStatus;
  payload: Payload;
  created_at: number;
  updated_at: number;
}

export type ICronTriggerArtifact = IConversationArtifactBase<
  'cron_trigger',
  {
    cron_job_id: string;
    cron_job_name: string;
    triggered_at: number;
  }
>;

export type ISkillSuggestArtifact = IConversationArtifactBase<
  'skill_suggest',
  {
    cron_job_id: string;
    name: string;
    description: string;
    skillContent?: string;
    skill_content?: string;
  }
>;

export type IConversationArtifact = ICronTriggerArtifact | ISkillSuggestArtifact;

export interface IConversationTurnCompletedEvent {
  session_id: string;
  turn_id: string;
  status: 'pending' | 'running' | 'finished';
  state:
    | 'ai_generating'
    | 'ai_waiting_input'
    | 'ai_waiting_confirmation'
    | 'initializing'
    | 'stopped'
    | 'error'
    | 'unknown';
  detail: string;
  can_send_message: boolean;
  runtime: {
    state: 'idle' | 'starting' | 'running' | 'cancelling' | 'waiting_confirmation';
    can_send_message: boolean;
    has_task: boolean;
    task_status?: 'pending' | 'running' | 'finished';
    is_processing: boolean;
    pending_confirmations: number;
    turn_id: string | null;
    /** Whether a message sent right now reaches the agent without waiting for
     * the current turn to end. The ONLY capability bit the frontend may gate
     * mid-turn UI on. */
    supports_midturn_delivery: boolean;
  };
  workspace: string;
  model: {
    platform: string;
    name: string;
    use_model: string;
  };
  last_message: {
    id?: string;
    type?: string;
    content: unknown;
    status?: string | null;
    created_at: number;
  };
}

export interface IConversationListChangedEvent {
  conversation_id: string;
  action: 'created' | 'updated' | 'deleted';
  source?: string;
}

export type ConversationSideQuestionResult =
  | { status: 'ok'; answer: string }
  | { status: 'noAnswer' }
  | { status: 'unsupported' }
  | { status: 'invalid'; reason: 'emptyQuestion' }
  | { status: 'toolsRequired' };

interface IBridgeResponse<D = {}> {
  success: boolean;
  data?: D;
  msg?: string;
}

// ---------------------------------------------------------------------------
// Extensions API
// ---------------------------------------------------------------------------

export interface IExtensionInfo {
  name: string;
  display_name: string;
  version: string;
  description?: string;
  source: string;
  enabled: boolean;
}

export interface IExtensionPermissionSummary {
  name: string;
  description: string;
  level: 'safe' | 'moderate' | 'dangerous';
  granted: boolean;
}

export interface IExtensionSettingsTab {
  id: string;
  label: string;
  icon?: string;
  url: string;
  position?: { relativeTo: string; placement: 'before' | 'after' };
  order: number;
  extensionName: string;
}

export interface IExtensionWebuiContribution {
  extensionName: string;
  apiRoutes: Array<{ path: string; auth: boolean }>;
  staticAssets: Array<{ urlPrefix: string; directory: string }>;
}

export type AgentActivityState = 'idle' | 'writing' | 'researching' | 'executing' | 'syncing' | 'error';

export interface IExtensionAgentActivityEvent {
  conversationId: string;
  at: number;
  kind: 'status' | 'tool' | 'message';
  text: string;
}

export interface IExtensionAgentActivityItem {
  id: string;
  backend: string;
  agentName: string;
  state: AgentActivityState;
  runtimeStatus: 'pending' | 'running' | 'finished' | 'unknown';
  conversations: number;
  activeConversations: number;
  lastActiveAt: number;
  lastStatus?: string;
  currentTask?: string;
  recentEvents: IExtensionAgentActivityEvent[];
}

export interface IExtensionAgentActivitySnapshot {
  generatedAt: number;
  totalConversations: number;
  runningConversations: number;
  agents: IExtensionAgentActivityItem[];
}

export const extensions = {
  getThemes: httpGet<ICssTheme[], void>('/api/extensions/themes'),
  getLoadedExtensions: httpGet<IExtensionInfo[], void>('/api/extensions'),
  getAssistants: httpGet<Record<string, unknown>[], void>('/api/extensions/assistants'),
  getAgents: httpGet<Record<string, unknown>[], void>('/api/extensions/agents'),
  getAcpAdapters: httpGet<Record<string, unknown>[], void>('/api/extensions/acp-adapters'),
  getMcpServers: httpGet<Record<string, unknown>[], void>('/api/extensions/mcp-servers'),
  getSkills: httpGet<Array<{ name: string; description: string; location: string }>, void>('/api/extensions/skills'),
  getSettingsTabs: httpGet<IExtensionSettingsTab[], void>('/api/extensions/settings-tabs'),
  getWebuiContributions: httpGet<IExtensionWebuiContribution[], void>('/api/extensions/webui'),
  getAgentActivitySnapshot: httpGet<IExtensionAgentActivitySnapshot, void>('/api/extensions/agent-activity'),
  getExtI18nForLocale: httpPost<Record<string, unknown>, { locale: string }>('/api/extensions/i18n'),
  enableExtension: httpPost<void, { name: string }>('/api/extensions/enable'),
  disableExtension: httpPost<void, { name: string; reason?: string }>('/api/extensions/disable'),
  getPermissions: httpPost<IExtensionPermissionSummary[], { name: string }>('/api/extensions/permissions'),
  getRiskLevel: httpPost<string, { name: string }>('/api/extensions/risk-level'),
  stateChanged: wsEmitter<{ name: string; enabled: boolean; reason?: string }>('extensions.state-changed'),
};

// ---------------------------------------------------------------------------
// Channel API — routed to /api/channel/*
// ---------------------------------------------------------------------------

import type {
  IChannelAssistantBindingWrite,
  IChannelDefaultModelSetting,
  IChannelPairingRequest,
  IChannelPlatformSettings,
  IChannelPluginStatus,
  IChannelSession,
  IChannelUser,
} from '@/common/types/channel/channel';

type RawPluginStatus = Record<string, unknown>;
type RawPairing = Record<string, unknown>;
type RawUser = Record<string, unknown>;
type RawSession = Record<string, unknown>;

function toPluginStatus(raw: RawPluginStatus): IChannelPluginStatus {
  return {
    id: (raw.plugin_id ?? raw.id) as string,
    type: (raw.type ?? raw.plugin_type) as string,
    name: raw.name as string,
    enabled: raw.enabled as boolean,
    connected: (raw.connected ?? false) as boolean,
    status: raw.status as string | undefined,
    last_connected: raw.last_connected as number | undefined,
    activeUsers: (raw.active_users ?? 0) as number,
    botUsername: raw.bot_username as string | undefined,
    hasToken: (raw.has_token ?? false) as boolean,
    isExtension: raw.is_extension as boolean | undefined,
    extensionMeta: raw.extension_meta as IChannelPluginStatus['extensionMeta'],
  };
}

function toPairing(raw: RawPairing): IChannelPairingRequest {
  return {
    code: raw.code as string,
    platformUserId: raw.platform_user_id as string,
    platformType: raw.platform_type as string,
    display_name: raw.display_name as string | undefined,
    requestedAt: raw.requested_at as number,
    expiresAt: raw.expires_at as number,
  };
}

function toChannelUser(raw: RawUser): IChannelUser {
  return {
    id: raw.id as string,
    platformUserId: raw.platform_user_id as string,
    platformType: raw.platform_type as string,
    display_name: raw.display_name as string | undefined,
    authorizedAt: raw.authorized_at as number,
    lastActive: raw.last_active as number | undefined,
    session_id: raw.session_id as string | undefined,
  };
}

function toChannelSession(raw: RawSession): IChannelSession {
  return {
    id: raw.id as string,
    user_id: raw.user_id as string,
    agent_type: raw.agent_type as string,
    conversation_id: raw.conversation_id as string | undefined,
    workspace: raw.workspace as string | undefined,
    chatId: raw.chat_id as string | undefined,
    created_at: raw.created_at as number,
    lastActivity: raw.last_activity as number,
  };
}

export const channel = {
  getPluginStatus: withResponseMap(httpGet<RawPluginStatus[], void>('/api/channel/plugins'), (raw) =>
    raw.map(toPluginStatus)
  ),
  enablePlugin: httpPost<void, { plugin_id: string; config: Record<string, unknown> }>('/api/channel/plugins/enable'),
  disablePlugin: httpPost<void, { plugin_id: string }>('/api/channel/plugins/disable'),
  testPlugin: httpPost<
    { success: boolean; bot_username?: string; error?: string },
    { plugin_id: string; token: string; extra_config?: { app_id?: string; app_secret?: string } }
  >('/api/channel/plugins/test'),
  getPendingPairings: withResponseMap(httpGet<RawPairing[], void>('/api/channel/pairings'), (raw) =>
    raw.map(toPairing)
  ),
  approvePairing: httpPost<void, { code: string }>('/api/channel/pairings/approve'),
  rejectPairing: httpPost<void, { code: string }>('/api/channel/pairings/reject'),
  getAuthorizedUsers: withResponseMap(httpGet<RawUser[], void>('/api/channel/users'), (raw) => raw.map(toChannelUser)),
  revokeUser: httpPost<void, { user_id: string }>('/api/channel/users/revoke'),
  getActiveSessions: withResponseMap(httpGet<RawSession[], void>('/api/channel/sessions'), (raw) =>
    raw.map(toChannelSession)
  ),
  getPlatformSettings: httpGet<IChannelPlatformSettings, { platform: string }>(
    (p) => `/api/channel/settings/${encodeURIComponent(p.platform)}`
  ),
  setAssistantSetting: httpPut<void, { platform: string; assistant: IChannelAssistantBindingWrite }>(
    (p) => `/api/channel/settings/${encodeURIComponent(p.platform)}/assistant`,
    (p) => p.assistant
  ),
  setDefaultModelSetting: httpPut<void, { platform: string; default_model: IChannelDefaultModelSetting }>(
    (p) => `/api/channel/settings/${encodeURIComponent(p.platform)}/default-model`,
    (p) => p.default_model
  ),
  syncChannelSettings: httpPost<void, { platform: string }>('/api/channel/settings/sync'),
  pairingRequested: wsMappedEmitter<IChannelPairingRequest>('channel.pairing-requested', (raw) =>
    toPairing(raw as RawPairing)
  ),
  pluginStatusChanged: wsMappedEmitter<{ plugin_id: string; status: IChannelPluginStatus }>(
    'channel.plugin-status-changed',
    (raw) => {
      const r = raw as Record<string, unknown>;
      return {
        plugin_id: r.plugin_id as string,
        status: toPluginStatus(r.status as RawPluginStatus),
      };
    }
  ),
  userAuthorized: wsMappedEmitter<IChannelUser>('channel.user-authorized', (raw) => toChannelUser(raw as RawUser)),
};

// ---------------------------------------------------------------------------
// Agent Hub API — routed to /api/hub/*
// ---------------------------------------------------------------------------

import type { HubExtensionStatus, IHubAgentItem } from '@/common/types/agent/hub';
export const hub = {
  getExtensionList: httpGet<IHubAgentItem[], void>('/api/hub/extensions'),
  install: httpPost<void, { name: string }>('/api/hub/install'),
  uninstall: httpPost<void, { name: string }>('/api/hub/uninstall'),
  retryInstall: httpPost<void, { name: string }>('/api/hub/retry-install'),
  checkUpdates: httpPost<{ name: string }[], void>('/api/hub/check-updates'),
  update: httpPost<void, { name: string }>('/api/hub/update'),
  onStateChanged: wsEmitter<{ name: string; status: HubExtensionStatus; error?: string }>('hub.state-changed'),
};

// ---------------------------------------------------------------------------
// Team Mode API — routed to /api/teams/*
// ---------------------------------------------------------------------------

export type { IAddTeamAssistantParams, ICreateTeamParams } from './teamMapper';

export type IRealtimeReconnectedEvent = {
  timestamp: number;
};

export const realtime = {
  reconnected: wsEmitter<IRealtimeReconnectedEvent>('realtime.reconnected'),
};

const createBackendTeam = withResponseMap(
  httpPost<TTeam, ICreateTeamParams>('/api/teams', (p) => ({
    name: p.name,
    agents: p.agents.map(toBackendAssistant),
    ...(p.workspace ? { workspace: p.workspace } : {}),
    ...(p.parentId ? { parent_id: p.parentId } : {}),
    ...(p.departmentRole ? { department_role: p.departmentRole } : {}),
    ...(p.description ? { description: p.description } : {}),
    ...(p.mode ? { mode: p.mode } : {}),
  })),
  fromBackendTeam
);

type TeamMetadata = Pick<TTeam, 'mode' | 'parentId' | 'departmentRole' | 'description'>;
type UpdateTeamBridgeParams = {
  id: string;
  name?: string;
  workspace?: string;
  leader_assistant_id?: string;
  parent_id?: string | null;
  department_role?: string;
  description?: string;
  sub_team_ids?: string[];
  mode?: 'workplace' | 'organization';
};
const changeMemberClisBridge = bridge.buildProvider<
  void,
  { id: string; changes: import('@/common/team/teamAdmin').TeamCliChange[] }
>('team.change-member-clis');
const getTeamMetadataBridge = bridge.buildProvider<Record<string, TeamMetadata>, { ids: string[] }>(
  'team.get-metadata'
);
const updateTeamBridge = bridge.buildProvider<void, UpdateTeamBridgeParams>('team.update-team');
const pendingTeamOwnership = new Set<Promise<TTeam>>();

async function mergeTeamMetadata(teams: TTeam[]): Promise<TTeam[]> {
  if (!teams.length || typeof window === 'undefined') return teams;
  const metadata = await team.getMetadata
    .invoke({ ids: teams.map(({ id }) => id) })
    .catch(() => ({}) as Record<string, TeamMetadata>);
  return teams.map((value) => ({ ...value, ...metadata[value.id] }));
}

export const team = {
  changeMemberClis: {
    ...changeMemberClisBridge,
    invoke: async (params: {
      id: string;
      changes: import('@/common/team/teamAdmin').TeamCliChange[];
    }): Promise<void> => {
      if (typeof window !== 'undefined' && !window.electronAPI) {
        await orgWebUiRequest<{ success: boolean }>('/team-change-member-clis', {
          method: 'POST',
          body: JSON.stringify(params),
        });
        return;
      }
      return changeMemberClisBridge.invoke(params);
    },
  },
  getMetadata: {
    ...getTeamMetadataBridge,
    invoke: async ({ ids }: { ids: string[] }): Promise<Record<string, TeamMetadata>> => {
      if (typeof window !== 'undefined' && !window.electronAPI) {
        const res = await orgWebUiRequest<{ metadata?: Record<string, TeamMetadata> }>('/team-metadata', {
          method: 'POST',
          body: JSON.stringify({ ids }),
        });
        return res?.metadata ?? {};
      }
      return getTeamMetadataBridge.invoke({ ids });
    },
  },
  create: {
    ...createBackendTeam,
    invoke: (params: ICreateTeamParams): Promise<TTeam> => {
      const creation = async () => {
        const created = await createBackendTeam.invoke(params);
        if (!params.mode && !params.parentId && !params.departmentRole && !params.description) return created;
        try {
          await team.updateTeam.invoke({
            id: created.id,
            mode: params.mode,
            parent_id: params.parentId,
            department_role: params.departmentRole,
            description: params.description,
          });
        } catch (error) {
          await team.remove
            .invoke({ id: created.id })
            .catch((cleanupError) =>
              console.error('[team.create] Failed to clean up team after metadata error:', cleanupError)
            );
          throw error;
        }
        return {
          ...created,
          mode: params.mode ?? created.mode,
          parentId: params.parentId ?? created.parentId,
          description: params.description ?? created.description,
          departmentRole: params.departmentRole ?? created.departmentRole,
        };
      };
      const operation = creation().finally(() => pendingTeamOwnership.delete(operation));
      pendingTeamOwnership.add(operation);
      return operation;
    },
  },
  list: {
    provider: () => {},
    invoke: async ({ user_id }: { user_id: string }): Promise<TTeam[]> => {
      await Promise.allSettled(pendingTeamOwnership);
      const raw = await httpRequest<TTeam[]>('GET', '/api/teams?user_id=' + encodeURIComponent(user_id));
      return mergeTeamMetadata(fromBackendTeamList(raw));
    },
  },
  get: {
    provider: () => {},
    invoke: async ({ id }: { id: string }): Promise<TTeam | null> => {
      try {
        await Promise.allSettled(pendingTeamOwnership);
        const raw = await httpRequest<TTeam | null>('GET', '/api/teams/' + encodeURIComponent(id), undefined, {
          silentStatuses: [404],
        });
        const value = fromBackendTeamOptional(raw);
        if (!value) return null;
        return (await mergeTeamMetadata([value]))[0];
      } catch (error) {
        if (error instanceof BackendHttpError && error.status === 404) return null;
        throw error;
      }
    },
  },
  remove: httpDelete<void, { id: string }>((p) => `/api/teams/${p.id}`),
  addAgent: withResponseMap(
    httpPost<TeamAssistant, IAddTeamAssistantParams>(
      (p) => `/api/teams/${p.team_id}/agents`,
      (p) => ({ assistant: toBackendAssistant(p.assistant) })
    ),
    fromBackendAssistant
  ),
  removeAgent: httpDelete<void, { team_id: string; slot_id: string }>(
    (p) => `/api/teams/${p.team_id}/agents/${p.slot_id}`
  ),
  stop: httpDelete<void, { team_id: string }>((p) => `/api/teams/${p.team_id}/session`),
  ensureSession: {
    provider: () => {},
    invoke: async ({ team_id }: { team_id: string }): Promise<void> => {
      const rawTeam = await httpRequest<TTeam>('GET', `/api/teams/${team_id}`);
      const members = rawTeam.assistants.filter((assistant) => assistant.assistant_backend === 'aionrs');
      if (members.length) {
        const providers = await httpRequest<IProvider[]>('GET', '/api/providers');
        for (const member of members) {
          try {
            const memberConversation = await httpRequest<{ model?: ApiProviderWithModel }>(
              'GET',
              `/api/conversations/${member.conversation_id}`
            );
            const model = resolveTeamProviderModel(memberConversation.model, providers);
            if (model) {
              await httpRequest('PATCH', `/api/conversations/${member.conversation_id}`, { model });
            }
          } catch (error) {
            // Roster edits can delete a conversation between the snapshot and either request.
            if (!error || typeof error !== 'object' || !('status' in error) || error.status !== 404) throw error;
            const current = await httpRequest<TTeam>('GET', `/api/teams/${team_id}`);
            if (current.assistants.some((slot) => slot.conversation_id === member.conversation_id)) throw error;
          }
        }
      }
      await httpRequest<void>('POST', `/api/teams/${team_id}/session`, { team_id });
    },
  },
  getConfigOptions: httpGet<GetConfigOptionsResponse, { team_id: string; conversation_id: string }>(
    (p) => `/api/teams/${p.team_id}/conversations/${encodeURIComponent(p.conversation_id)}/config-options`
  ),
  setConfigOption: httpPut<
    SetConfigOptionResponse,
    { team_id: string; conversation_id: string; option_id: string; value: string }
  >(
    (p) =>
      `/api/teams/${p.team_id}/conversations/${encodeURIComponent(p.conversation_id)}/config-options/${encodeURIComponent(p.option_id)}`,
    (p): SetConfigOptionRequest => ({ value: p.value })
  ),
  activeLease: httpPost<void, { team_id: string }>(
    (p) => `/api/teams/${p.team_id}/active-lease`,
    () => undefined
  ),
  renameAgent: httpPatch<void, { team_id: string; slot_id: string; new_name: string }>(
    (p) => `/api/teams/${p.team_id}/agents/${p.slot_id}/name`,
    (p) => ({ name: p.new_name })
  ),
  updateAgentModel: httpPatch<void, { team_id: string; slot_id: string; model_id: string }>(
    (p) => `/api/teams/${p.team_id}/agents/${p.slot_id}/model`,
    (p) => ({ model_id: p.model_id })
  ),
  renameTeam: httpPatch<void, { id: string; name: string }>(
    (p) => `/api/teams/${p.id}/name`,
    (p) => ({ name: p.name })
  ),
  updateTeam: {
    ...updateTeamBridge,
    invoke: async (params: UpdateTeamBridgeParams): Promise<void> => {
      if (typeof window !== 'undefined' && !window.electronAPI) {
        await orgWebUiRequest<{ success: boolean }>('/team-update', {
          method: 'POST',
          body: JSON.stringify(params),
        });
        return;
      }
      return updateTeamBridge.invoke(params);
    },
  },
  setSessionMode: httpPost<void, { team_id: string; session_mode: string }>(
    (p) => `/api/teams/${p.team_id}/session-mode`,
    (p) => ({ mode: p.session_mode })
  ),
  getRunState: httpGet<ITeamRunStateResponse, { team_id: string }>((p) => `/api/teams/${p.team_id}/run-state`),
  listMailbox: httpGet<ITeamMailboxMessage[], { team_id: string; limit?: number }>(
    (p) => `/api/teams/${p.team_id}/mailbox?limit=${p.limit ?? 500}`
  ),
  listTasks: httpGet<ITeamTaskItem[], { team_id: string; limit?: number; ids?: string[] }>((p) =>
    buildListTasksPath(p)
  ),
  listActivity: httpGet<
    ITeamActivityPage,
    {
      team_id: string;
      limit?: number;
      cursor_ts?: number;
      cursor_id?: string;
      direction?: 'desc' | 'asc';
      kind?: 'all' | 'message' | 'task';
    }
  >((p) => {
    const q = new URLSearchParams();
    if (p.limit != null) q.set('limit', String(p.limit));
    if (p.cursor_ts != null) q.set('cursor_ts', String(p.cursor_ts));
    if (p.cursor_id != null) q.set('cursor_id', p.cursor_id);
    if (p.direction) q.set('direction', p.direction);
    if (p.kind) q.set('kind', p.kind);
    return `/api/teams/${p.team_id}/activity?${q.toString()}`;
  }),
  sendMessage: httpPost<ITeamRunAck, ISendTeamMessageParams>(
    (p) => `/api/teams/${p.team_id}/messages`,
    (p) => ({
      content: p.input,
      files: p.files,
    })
  ),
  sendMessageToAgent: httpPost<ITeamRunAck, ISendTeamAgentMessageParams>(
    (p) => `/api/teams/${p.team_id}/agents/${p.slot_id}/messages`,
    (p) => ({
      content: p.input,
      files: p.files,
    })
  ),
  interruptAgent: httpPost<ITeamInterruptAgentResponse, IInterruptTeamAgentParams>(
    (p) => `/api/teams/${p.team_id}/agents/${p.slot_id}/interrupt`,
    (p) => ({
      message: p.input,
      files: p.files,
      reason: p.reason,
      queued_policy: p.queued_policy ?? 'retain',
    })
  ),
  attachAgent: httpPost<void, { team_id: string; slot_id: string }>(
    (p) => `/api/teams/${p.team_id}/agents/${p.slot_id}/attach`
  ),
  /**
   * Force-restart a team member's agent runtime (kill the cached CLI process
   * and rebuild it via the team attach chain, preserving the resume anchor).
   * Synchronous: resolves once the member is Ready again. Returns HTTP 409
   * with code TEAM_MEMBER_BUSY while the member is mid-reply.
   */
  restartAgentRuntime: httpPost<void, { team_id: string; slot_id: string }>(
    (p) => `/api/teams/${p.team_id}/agents/${p.slot_id}/runtime/restart`
  ),
  resetAgentContext: httpPost<TeamContextResetResponse, { team_id: string; slot_id: string }>(
    (p) => `/api/teams/${p.team_id}/agents/${p.slot_id}/context/reset`
  ),
  cancelRun: httpPost<void, ICancelTeamRunParams>(
    (p) => `/api/teams/${p.team_id}/runs/${p.team_run_id}/cancel`,
    (p) => ({
      target_slot_id: p.target_slot_id,
      reason: p.reason,
    })
  ),
  cancelChildTurn: httpPost<void, ICancelTeamChildTurnParams>(
    (p) => `/api/teams/${p.team_id}/runs/${p.team_run_id}/agents/${p.slot_id}/cancel`,
    (p) => ({
      reason: p.reason,
    })
  ),
  pauseSlotWork: httpPost<void, IPauseTeamSlotParams>(
    (p) => `/api/teams/${p.team_id}/runs/${p.team_run_id}/agents/${p.slot_id}/pause`,
    (p) => ({
      reason: p.reason,
    })
  ),
  agentStatusChanged: wsEmitter<ITeamAgentStatusEvent>('team.agentStatusChanged'),
  agentSpawned: wsEmitter<ITeamAgentSpawnedEvent>('team.agentSpawned'),
  agentRemoved: wsEmitter<ITeamAgentRemovedEvent>('team.agentRemoved'),
  agentRenamed: wsEmitter<ITeamAgentRenamedEvent>('team.agentRenamed'),
  agentRuntimeStatusChanged: wsEmitter<ITeamAgentRuntimeStatusEvent>('team.agentRuntimeStatusChanged'),
  listChanged: wsEmitter<ITeamListChangedEvent>('team.listChanged'),
  created: wsEmitter<ITeamCreatedEvent>('team.created'),
  removed: wsEmitter<ITeamRemovedEvent>('team.removed'),
  renamed: wsEmitter<ITeamRenamedEvent>('team.renamed'),
  teammateMessage: wsEmitter<ITeamTeammateMessageEvent>('team.teammateMessage'),
  sessionStatusChanged: wsEmitter<ITeamSessionStatusChangedEvent>('team.sessionStatusChanged'),
  taskChanged: wsEmitter<ITeamTaskChangedEvent>('team.taskChanged'),
  mailboxChanged: wsEmitter<ITeamMailboxChangedEvent>('team.mailboxChanged'),
  sessionChanged: wsEmitter<ITeamSessionChangedEvent>('team.sessionChanged'),
  runAccepted: wsEmitter<ITeamRunEvent>('team.runAccepted'),
  runStarted: wsEmitter<ITeamRunEvent>('team.runStarted'),
  runUpdated: wsEmitter<ITeamRunEvent>('team.runUpdated'),
  runCompleted: wsEmitter<ITeamRunEvent>('team.runCompleted'),
  runCancelled: wsEmitter<ITeamRunEvent>('team.runCancelled'),
  runFailed: wsEmitter<ITeamRunEvent>('team.runFailed'),
  childTurnStarted: wsEmitter<ITeamChildTurnEvent>('team.childTurnStarted'),
  childTurnCompleted: wsEmitter<ITeamChildTurnEvent>('team.childTurnCompleted'),
  childTurnCancelled: wsEmitter<ITeamChildTurnEvent>('team.childTurnCancelled'),
  slotWorkChanged: wsEmitter<ITeamSlotWorkChangedEvent>('team.slotWorkChanged'),
};

export const sidebar = {
  // First screen: pinned → project area (real projects + dir pseudo-groups) → chats.
  // `win` is a repeated query param (one per group to widen); `limit` caps items per group.
  get: withResponseMap(
    httpGet<import('@/common/types/sidebar').SidebarResponse, { limit?: number; win?: string[]; archived?: boolean }>(
      (p) => {
        const params = new URLSearchParams();
        if (p.limit) params.set('limit', String(p.limit));
        for (const w of p.win ?? []) params.append('win', w);
        // Flip the read to the archive slice. The archived page reuses this same
        // grouped read model — only the backend `archived_at` predicate changes.
        if (p.archived) params.set('archived', 'true');
        const qs = params.toString();
        return `/api/sidebar${qs ? `?${qs}` : ''}`;
      }
    ),
    fromApiSidebar
  ),
  // One more window of a single group (the "+10" paging). `scope` is the group token,
  // `cursor` the keyset cursor from the previous page. `archived` pages the archive
  // slice (mirrors `get`) — the archived management page pages its groups this way.
  items: withResponseMap(
    httpGet<
      import('@/common/types/sidebar').SidebarItemsResponse,
      { scope: string; cursor?: string; limit?: number; archived?: boolean }
    >((p) => {
      const params = new URLSearchParams();
      params.set('scope', p.scope);
      if (p.cursor) params.set('cursor', p.cursor);
      if (p.limit) params.set('limit', String(p.limit));
      if (p.archived) params.set('archived', 'true');
      return `/api/sidebar/items?${params.toString()}`;
    }),
    fromApiSidebarItems
  ),
  // Remove a project and everything classified into its group (teams + standalone
  // conversations), BR-19 "所见即所删". With `dry_run` nothing is deleted and the
  // response reports the counts that *would* be removed (used for the confirm
  // dialog). A missing / non-standard project maps to 404.
  removeProject: httpDelete<
    import('@/common/types/sidebar').RemoveProjectResult,
    { project_id: string; dry_run?: boolean }
  >((p) => `/api/sidebar/project/${encodeURIComponent(p.project_id)}${p.dry_run ? '?dry_run=true' : ''}`),
  // Archive a conversation/team (moves its slice out of the active sidebar and
  // unpins it). Team members cascade with the team. Both take no body; a missing
  // or foreign id maps to 404.
  archive: httpPost<void, { item_type: import('@/common/types/sidebar').OrderItemType; item_id: string }>(
    (p) => `/api/sidebar/${p.item_type}/${encodeURIComponent(p.item_id)}/archive`,
    () => undefined
  ),
  // Restore an archived conversation/team to the active sidebar.
  unarchive: httpPost<void, { item_type: import('@/common/types/sidebar').OrderItemType; item_id: string }>(
    (p) => `/api/sidebar/${p.item_type}/${encodeURIComponent(p.item_id)}/unarchive`,
    () => undefined
  ),
  // Empty the archive: hard-delete every archived team (members cascade) and every
  // independent archived conversation. Returns the removed counts.
  deleteArchived: httpDelete<import('@/common/types/sidebar').ArchiveDeleteResult>('/api/sidebar/archived'),
  // Permanently delete a single archived unit (a conversation row or a team, whose
  // members cascade). The id is validated against the archived slice — an active,
  // foreign, or team-member id maps to 404.
  deleteArchivedItem: httpDelete<void, { item_type: import('@/common/types/sidebar').OrderItemType; item_id: string }>(
    (p) => `/api/sidebar/archived/${p.item_type}/${encodeURIComponent(p.item_id)}`
  ),
  // Archive an entire standard project in one request: every unit classified into
  // its group (teams cascade to members, path-merged unbound conversations
  // included) moves to the archive slice and is unpinned. Dir pseudo-groups have
  // no project_id and instead loop `archive` over their items. Missing /
  // non-standard project maps to 404.
  archiveProject: httpPost<void, { project_id: string }>(
    (p) => `/api/sidebar/project/${encodeURIComponent(p.project_id)}/archive`,
    () => undefined
  ),
  // Restore an entire archived standard project in one request.
  unarchiveProject: httpPost<void, { project_id: string }>(
    (p) => `/api/sidebar/project/${encodeURIComponent(p.project_id)}/unarchive`,
    () => undefined
  ),
  // Hard-delete every archived unit of a standard project (teams cascade). The
  // project record is kept. Returns the removed counts. Missing / non-standard
  // project maps to 404.
  deleteArchivedProject: httpDelete<import('@/common/types/sidebar').ArchiveDeleteResult, { project_id: string }>(
    (p) => `/api/sidebar/archived/project/${encodeURIComponent(p.project_id)}`
  ),
};

// ---------------------------------------------------------------------------
// Teamwork Multi-Agent Orchestration — routed via Electron IPC
// ---------------------------------------------------------------------------

export const teamwork = {
  initiate: async (params: import('../types/teamwork').InitiateTeamworkRequest) => {
    if (typeof window !== 'undefined' && window.electronAPI?.teamworkInitiate) {
      return window.electronAPI.teamworkInitiate(params);
    }
    return { success: false, error: 'Teamwork is only supported in desktop mode' };
  },
  submitInterview: async (params: import('../types/teamwork').SubmitInterviewRequest) => {
    if (typeof window !== 'undefined' && window.electronAPI?.teamworkSubmitInterview) {
      return window.electronAPI.teamworkSubmitInterview(params);
    }
    return { success: false, error: 'Teamwork is only supported in desktop mode' };
  },
  confirmPlan: async (params: import('../types/teamwork').ConfirmPlanRequest) => {
    if (typeof window !== 'undefined' && window.electronAPI?.teamworkConfirmPlan) {
      return window.electronAPI.teamworkConfirmPlan(params);
    }
    return { success: false, error: 'Teamwork is only supported in desktop mode' };
  },
  abort: async (params: import('../types/teamwork').AbortTeamworkRequest) => {
    if (typeof window !== 'undefined' && window.electronAPI?.teamworkAbort) {
      return window.electronAPI.teamworkAbort(params);
    }
    return { success: false, error: 'Teamwork is only supported in desktop mode' };
  },
  getState: async (params: import('../types/teamwork').GetTeamworkStateRequest) => {
    if (typeof window !== 'undefined' && window.electronAPI?.teamworkGetState) {
      return window.electronAPI.teamworkGetState(params);
    }
    return { success: false, error: 'Teamwork is only supported in desktop mode' };
  },
  onStatusUpdate: (callback: (state: import('../types/teamwork').TeamworkSessionState) => void) => {
    if (typeof window !== 'undefined' && window.electronAPI?.onTeamworkStatusUpdate) {
      return window.electronAPI.onTeamworkStatusUpdate(callback);
    }
    return () => {};
  },
};

export const teamScoping = {
  initiate: async (params: import('../types/teamwork').InitiateTeamScopingParams) => {
    if (typeof window !== 'undefined' && window.electronAPI?.teamInitiateScoping) {
      return window.electronAPI.teamInitiateScoping(params);
    }
    return { success: false, error: 'Team scoping is only supported in desktop mode' };
  },
  submitInterviewAnswers: async (params: import('../types/teamwork').SubmitTeamInterviewAnswersParams) => {
    if (typeof window !== 'undefined' && window.electronAPI?.teamSubmitInterviewAnswers) {
      return window.electronAPI.teamSubmitInterviewAnswers(params);
    }
    return { success: false, error: 'Team scoping is only supported in desktop mode' };
  },
  approvePlan: async (params: import('../types/teamwork').ApproveTeamPlanParams) => {
    if (typeof window !== 'undefined' && window.electronAPI?.teamApprovePlan) {
      return window.electronAPI.teamApprovePlan(params);
    }
    return { success: false, error: 'Team scoping is only supported in desktop mode' };
  },
  rejectPlan: async (params: import('../types/teamwork').RejectTeamPlanParams) => {
    if (typeof window !== 'undefined' && window.electronAPI?.teamRejectPlan) {
      return window.electronAPI.teamRejectPlan(params);
    }
    return { success: false, error: 'Team scoping is only supported in desktop mode' };
  },
  cancel: async (params: import('../types/teamwork').CancelTeamScopingParams) => {
    if (typeof window !== 'undefined' && window.electronAPI?.teamCancelScoping) {
      return window.electronAPI.teamCancelScoping(params);
    }
    return { success: false, error: 'Team scoping is only supported in desktop mode' };
  },
  getState: async (params: import('../types/teamwork').GetTeamScopingStateParams) => {
    if (typeof window !== 'undefined' && window.electronAPI?.teamGetScopingState) {
      return window.electronAPI.teamGetScopingState(params);
    }
    return { success: false, error: 'Team scoping is only supported in desktop mode' };
  },
  onStatusChanged: (callback: (event: import('../types/teamwork').ITeamScopingStatusChangedEvent) => void) => {
    if (typeof window !== 'undefined' && window.electronAPI?.onTeamScopingStatusChanged) {
      return window.electronAPI.onTeamScopingStatusChanged(callback);
    }
    return () => {};
  },
};

export const knowledgeRepo = {
  list: async () => {
    if (typeof window !== 'undefined' && window.electronAPI?.knowledgeRepoList) {
      return window.electronAPI.knowledgeRepoList();
    }
    return [];
  },
  get: async (id: string) => {
    if (typeof window !== 'undefined' && window.electronAPI?.knowledgeRepoGet) {
      return window.electronAPI.knowledgeRepoGet(id);
    }
    return undefined;
  },
  add: async (params: {
    name: string;
    gitUrl: string;
    ref?: string;
    subpath?: string;
    authToken?: string;
    workspacePath?: string;
  }) => {
    if (typeof window !== 'undefined' && window.electronAPI?.knowledgeRepoAdd) {
      return window.electronAPI.knowledgeRepoAdd(params);
    }
    throw new Error('Knowledge repos are only supported in desktop mode');
  },
  update: async (id: string) => {
    if (typeof window !== 'undefined' && window.electronAPI?.knowledgeRepoUpdate) {
      return window.electronAPI.knowledgeRepoUpdate(id);
    }
    throw new Error('Knowledge repos are only supported in desktop mode');
  },
  syncRepo: async (id: string) => {
    if (typeof window !== 'undefined' && window.electronAPI?.knowledgeRepoSyncRepo) {
      return window.electronAPI.knowledgeRepoSyncRepo(id);
    }
    throw new Error('Knowledge repos are only supported in desktop mode');
  },
  syncWorkspace: async (params: { workspacePath: string; teammateKey?: string }) => {
    if (typeof window !== 'undefined' && window.electronAPI?.knowledgeRepoSyncWorkspace) {
      return window.electronAPI.knowledgeRepoSyncWorkspace(params);
    }
    return [];
  },
  syncTeammate: async (params: { memberKey: string; workspacePath?: string }) => {
    if (typeof window !== 'undefined' && window.electronAPI?.knowledgeRepoSyncTeammate) {
      return window.electronAPI.knowledgeRepoSyncTeammate(params);
    }
    return [];
  },
  getCacheDir: async (): Promise<string> => {
    if (typeof window !== 'undefined' && window.electronAPI?.knowledgeRepoGetCacheDir) {
      return window.electronAPI.knowledgeRepoGetCacheDir();
    }
    return '';
  },
  setCacheDir: async (dir: string): Promise<string> => {
    if (typeof window !== 'undefined' && window.electronAPI?.knowledgeRepoSetCacheDir) {
      return window.electronAPI.knowledgeRepoSetCacheDir(dir);
    }
    throw new Error('Knowledge repos are only supported in desktop mode');
  },
  openFolder: async (): Promise<boolean> => {
    if (typeof window !== 'undefined' && window.electronAPI?.knowledgeRepoOpenFolder) {
      return window.electronAPI.knowledgeRepoOpenFolder();
    }
    return false;
  },
  isCloudSyncPath: async (
    targetPath?: string
  ): Promise<import('@/common/utils/cloudSyncDetector').CloudSyncDetection> => {
    if (typeof window !== 'undefined' && window.electronAPI?.knowledgeRepoIsCloudSyncPath) {
      return window.electronAPI.knowledgeRepoIsCloudSyncPath(targetPath);
    }
    const { detectCloudSyncPath } = await import('@/common/utils/cloudSyncDetector');
    return detectCloudSyncPath(targetPath || '');
  },
  rollback: async (id: string) => {
    if (typeof window !== 'undefined' && window.electronAPI?.knowledgeRepoRollback) {
      return window.electronAPI.knowledgeRepoRollback(id);
    }
    throw new Error('Knowledge repos are only supported in desktop mode');
  },
  pin: async (params: { id: string; pin: boolean }) => {
    if (typeof window !== 'undefined' && window.electronAPI?.knowledgeRepoPin) {
      return window.electronAPI.knowledgeRepoPin(params);
    }
    throw new Error('Knowledge repos are only supported in desktop mode');
  },
  setTrust: async (params: { id: string; trustStatus: import('../types/knowledgeRepo').KnowledgeRepoTrustStatus }) => {
    if (typeof window !== 'undefined' && window.electronAPI?.knowledgeRepoSetTrust) {
      return window.electronAPI.knowledgeRepoSetTrust(params);
    }
    throw new Error('Knowledge repos are only supported in desktop mode');
  },
  remove: async (params: string | { id: string; workspacePath?: string }) => {
    if (typeof window !== 'undefined' && window.electronAPI?.knowledgeRepoRemove) {
      return window.electronAPI.knowledgeRepoRemove(params);
    }
    throw new Error('Knowledge repos are only supported in desktop mode');
  },
  buildInstructions: async (params: {
    memberName: string;
    rolePrompt?: string;
    repoIds: string[];
    whenToUseHint?: string;
    tokenBudget?: number;
    conversationId?: string;
    memberKey?: string;
    forceFullPlaybook?: boolean;
  }) => {
    if (typeof window !== 'undefined' && window.electronAPI?.knowledgeRepoBuildInstructions) {
      return window.electronAPI.knowledgeRepoBuildInstructions(params);
    }
    return {
      instructions: '',
      estimatedTokens: 0,
      budgetExceeded: false,
      budgetLimitTokens: 8000,
      conflicts: [],
    };
  },
  buildTeamCapabilityCards: async (
    members: Array<{
      slot_id: string;
      assistant_name: string;
      knowledgeRepoIds?: string[];
      whenToUseHint?: string;
    }>
  ) => {
    if (typeof window !== 'undefined' && window.electronAPI?.knowledgeRepoBuildTeamCapabilityCards) {
      return window.electronAPI.knowledgeRepoBuildTeamCapabilityCards(members);
    }
    return [];
  },
  setTaskRunning: async (params: { repoIds: string[]; isRunning: boolean }) => {
    if (typeof window !== 'undefined' && window.electronAPI?.knowledgeRepoSetTaskRunning) {
      return window.electronAPI.knowledgeRepoSetTaskRunning(params);
    }
  },
  runSetup: async (params: { repoId: string; projectId?: string; command: string }) => {
    if (typeof window !== 'undefined' && window.electronAPI?.knowledgeRepoRunSetup) {
      return window.electronAPI.knowledgeRepoRunSetup(params);
    }
    throw new Error('Knowledge repos are only supported in desktop mode');
  },
  checkEnvironment: async (repoId: string) => {
    if (typeof window !== 'undefined' && window.electronAPI?.knowledgeRepoCheckEnvironment) {
      return window.electronAPI.knowledgeRepoCheckEnvironment(repoId);
    }
    return [];
  },
  provisionWorkingCopy: async (params: { repoId: string; projectId: string }) => {
    if (typeof window !== 'undefined' && window.electronAPI?.knowledgeRepoProvisionWorkingCopy) {
      return window.electronAPI.knowledgeRepoProvisionWorkingCopy(params);
    }
    throw new Error('Knowledge repos are only supported in desktop mode');
  },
  setEnvVars: async (params: { id: string; envVars: Record<string, string> }) => {
    if (typeof window !== 'undefined' && window.electronAPI?.knowledgeRepoSetEnvVars) {
      return window.electronAPI.knowledgeRepoSetEnvVars(params);
    }
    throw new Error('Knowledge repos are only supported in desktop mode');
  },
  getAssignment: async (
    memberKey: string
  ): Promise<import('../types/knowledgeRepo').KnowledgeAssignment | undefined> => {
    if (typeof window !== 'undefined' && window.electronAPI?.knowledgeRepoGetAssignment) {
      return window.electronAPI.knowledgeRepoGetAssignment(memberKey);
    }
    return undefined;
  },
  setAssignment: async (params: {
    memberKey: string;
    assignment: import('../types/knowledgeRepo').KnowledgeAssignment;
    workspacePath?: string;
  }): Promise<void> => {
    if (typeof window !== 'undefined' && window.electronAPI?.knowledgeRepoSetAssignment) {
      return window.electronAPI.knowledgeRepoSetAssignment(params);
    }
  },
  listAssignments: async (): Promise<Record<string, import('../types/knowledgeRepo').KnowledgeAssignment>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.knowledgeRepoListAssignments) {
      return window.electronAPI.knowledgeRepoListAssignments();
    }
    return {};
  },
  onProgress: (callback: (data: import('../types/knowledgeRepo').KnowledgeRepoProgress) => void) => {
    if (
      typeof window !== 'undefined' &&
      (window as unknown as { electronAPI?: { onKnowledgeRepoProgress?: (cb: (d: unknown) => void) => () => void } })
        .electronAPI?.onKnowledgeRepoProgress
    ) {
      return (
        window as unknown as { electronAPI: { onKnowledgeRepoProgress: (cb: (d: unknown) => void) => () => void } }
      ).electronAPI.onKnowledgeRepoProgress((data) => {
        callback(data as import('../types/knowledgeRepo').KnowledgeRepoProgress);
      });
    }
    return () => {};
  },
};

/** Safe access to the org main-process execution APIs exposed by the preload.
 *
 * Typed through a local interface so the renderer does not depend on the exact
 * shape of the global `ElectronBridgeAPI` augmentation.
 */
type OrgDirectiveResult = {
  runId: string;
  directiveId: string;
  success: boolean;
  summary: string;
  logs: Array<{ fromNodeId: string; toNodeId: string; message: string }>;
  conversationId?: string;
  tokenUsage?: import('../config/storage').TokenUsageData;
  contextLimit?: number;
  tokensSaved?: number;
};

type OrgElectronApi = {
  orgReadTurn?: (runId: string) => Promise<import('@/types/organization').OrgTurnSnapshot | null>;
  orgSetWorkingState?: (params: { conversationId: string; working: boolean }) => Promise<boolean>;
  orgGetActiveWorking?: () => Promise<{ conversationIds: string[]; runIds: string[] }>;
  orgRunDirective?: (params: {
    fromNodeId: string;
    toNodeId: string;
    directive: string;
    depth: number;
    projectId?: string;
    departmentId?: string;
    teamId?: string;
    targetType?: 'ceo' | 'department_head' | 'project_head' | 'team_lead' | 'member';
    targetId?: string;
    backendConversationId?: string;
    assistantId?: string;
    assistantModel?: { modelId: string; providerId?: string };
    assistantThoughtLevel?: string;
    files?: ChatFileRef[];
    systemPrompt?: string;
    sessionContext?: string;
    historyFallback?: string;
    priority?: 'low' | 'normal' | 'high' | 'urgent';
    idempotencyKey: string;
  }) => Promise<{ ok: boolean; data?: OrgDirectiveResult; error?: string }>;
  orgExecuteStateTool?: (params: {
    tool: string;
    args: Record<string, unknown>;
    agentId?: string;
    deptId?: string;
    projectId?: string;
  }) => Promise<{ ok: boolean; data?: unknown; error?: string }>;
  orgDecideDirectivePermission?: (params: {
    requestId: string;
    allowed: boolean;
    optionId?: string;
    channel?: string;
  }) => Promise<{ ok: boolean }>;
  orgTriggerReadyDependentTasks?: (params: {
    completedTaskId: string;
  }) => Promise<{ ok: boolean; data?: string[]; error?: string }>;
  orgResumeRun?: (params: { runId: string }) => Promise<{ ok: boolean; data?: OrgDirectiveResult; error?: string }>;
  orgRecoverRuns?: () => Promise<{ ok: boolean; data?: { interrupted: number; resumed: number }; error?: string }>;
  orgGetRunState?: (params?: { runId?: string }) => Promise<{ ok: boolean; data?: unknown; error?: string }>;
  orgExportLocalStorage?: (params: { bundle: unknown }) => Promise<{ ok: boolean; error?: string }>;
  onOrgEvent?: (callback: (event: unknown) => void) => () => void;
};

function getOrgElectronApi(): OrgElectronApi | null {
  if (typeof window === 'undefined' || !window.electronAPI) return null;
  return window.electronAPI as unknown as OrgElectronApi;
}

function isWebUiOrgBrowserMode(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof document !== 'undefined' &&
    typeof fetch === 'function' &&
    !window.electronAPI
  );
}

async function orgWebUiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    ...(init?.headers as Record<string, string> | undefined),
  };
  if (init?.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const response = await fetch(`/api/org-remote/webui${path}`, {
    ...init,
    credentials: 'include',
    headers,
  });
  if (!response.ok) {
    let message = `Organization WebUI request failed (${response.status})`;
    try {
      const errBody = (await response.json()) as { message?: string; error?: string };
      if (errBody?.message) message = errBody.message;
      else if (errBody?.error) message = errBody.error;
    } catch {
      // Ignore JSON parse error on non-JSON responses
    }
    throw new Error(message);
  }
  return (await response.json()) as T;
}

export const org = {
  departmentFolder: async (
    params: import('../types/platform/electron').OrgDepartmentFolderRequest
  ): Promise<import('../types/platform/electron').OrgDepartmentFolderResult> => {
    if (typeof window === 'undefined') return { success: false };
    if (window.electronAPI?.orgDepartmentFolder) {
      return window.electronAPI.orgDepartmentFolder(params);
    }
    if (isWebUiOrgBrowserMode()) {
      try {
        return await orgWebUiRequest<import('../types/platform/electron').OrgDepartmentFolderResult>(
          '/department-folder',
          {
            method: 'POST',
            body: JSON.stringify(params),
          }
        );
      } catch (err) {
        return {
          success: false,
          error: err instanceof Error ? err.message : 'Failed to update department folder.',
        };
      }
    }
    return { success: false };
  },

  pickMasterRoot: async (
    defaultPath?: string
  ): Promise<{ success: boolean; masterRoot?: string; error?: string; cancelled?: boolean }> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgPickMasterRoot) {
      return window.electronAPI.orgPickMasterRoot(defaultPath ? { defaultPath } : undefined);
    }
    return {
      success: false,
      error: 'pickMasterRoot is only supported in desktop mode (fail closed)',
    };
  },
  setMasterRoot: async (masterRoot: string): Promise<{ success: boolean; error?: string; masterRoot?: string }> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgSetMasterRoot) {
      return window.electronAPI.orgSetMasterRoot({ masterRoot });
    }
    return {
      success: false,
      error: 'setMasterRoot is only supported in desktop mode (fail closed)',
    };
  },
  getMasterRoot: async (): Promise<string | null> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgGetMasterRoot) {
      return window.electronAPI.orgGetMasterRoot();
    }
    if (isWebUiOrgBrowserMode()) {
      try {
        const res = await orgWebUiRequest<{ masterRoot: string | null }>('/master-root');
        return res.masterRoot ?? null;
      } catch {
        return null;
      }
    }
    return null;
  },
  grantWorkspaceFolder: async (folderPath: string): Promise<{ valid: boolean; resolved?: string; error?: string }> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgGrantWorkspaceFolder) {
      return window.electronAPI.orgGrantWorkspaceFolder({ folderPath });
    }
    if (!folderPath || !folderPath.trim()) {
      return { valid: false, error: 'Folder path cannot be empty.' };
    }
    return { valid: true, resolved: folderPath.trim() };
  },
  assertWithinScope: async (targetPath: string, allowedRoot?: string) => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgAssertWithinScope) {
      return window.electronAPI.orgAssertWithinScope({ targetPath, allowedRoot });
    }
    if (!targetPath) return { allowed: false, reason: 'empty target path', resolved: targetPath };
    if (isWebUiOrgBrowserMode()) {
      try {
        return await orgWebUiRequest<{ allowed: boolean; reason?: string; resolved: string }>('/assert-within-scope', {
          method: 'POST',
          body: JSON.stringify({ targetPath, allowedRoot }),
        });
      } catch {
        // Fall through to fail closed when host verification is unavailable.
      }
    }
    // Renderer fallback has no filesystem/realpath access, so scope cannot be
    // verified properly (no symlink resolution, no canonicalization). Fail closed.
    return {
      allowed: false,
      reason:
        'Path scope check unavailable in this environment; refusing to allow access without native verification (fail closed)',
      resolved: targetPath,
    };
  },
  discoverProjects: async (folderPath: string, allowedRoot?: string) => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgDiscoverProjects) {
      return window.electronAPI.orgDiscoverProjects({ folderPath, allowedRoot });
    }
    return [];
  },
  saveData: async (
    key: string,
    value: string,
    options?: { deletedIds?: string[]; replaceAll?: boolean }
  ): Promise<boolean> => {
    const payload = {
      key,
      value,
      ...(options?.deletedIds?.length ? { deletedIds: options.deletedIds } : {}),
      ...(options?.replaceAll ? { replaceAll: true } : {}),
    };
    if (typeof window !== 'undefined' && window.electronAPI?.orgSaveData) {
      return window.electronAPI.orgSaveData(payload);
    }
    if (isWebUiOrgBrowserMode()) {
      try {
        const res = await orgWebUiRequest<{ success: boolean }>('/data', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        return Boolean(res.success);
      } catch {
        return false;
      }
    }
    return false;
  },
  loadData: async (key: string): Promise<string | null> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgLoadData) {
      return window.electronAPI.orgLoadData({ key });
    }
    if (isWebUiOrgBrowserMode()) {
      try {
        const res = await orgWebUiRequest<{ value: string | null }>(`/data?key=${encodeURIComponent(key)}`);
        return res.value ?? null;
      } catch {
        return null;
      }
    }
    return null;
  },
  getFullBundle: async (): Promise<unknown> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgGetFullBundle) {
      return window.electronAPI.orgGetFullBundle();
    }
    if (isWebUiOrgBrowserMode()) {
      try {
        const res = await orgWebUiRequest<{ bundle: unknown }>('/bundle');
        return res.bundle ?? null;
      } catch {
        return null;
      }
    }
    return null;
  },
  saveFullBundle: async (bundle: unknown): Promise<boolean> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgSaveFullBundle) {
      return window.electronAPI.orgSaveFullBundle(bundle);
    }
    if (isWebUiOrgBrowserMode()) {
      try {
        const res = await orgWebUiRequest<{ success: boolean }>('/bundle', {
          method: 'POST',
          body: JSON.stringify({ bundle }),
        });
        return Boolean(res.success);
      } catch {
        return false;
      }
    }
    return false;
  },
  getMembers: async (): Promise<unknown[]> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgGetMembers) {
      return window.electronAPI.orgGetMembers();
    }
    if (isWebUiOrgBrowserMode()) {
      try {
        const res = await orgWebUiRequest<{ members: unknown[] }>('/members');
        return Array.isArray(res.members) ? res.members : [];
      } catch {
        return [];
      }
    }
    return [];
  },
  saveMembers: async (members: unknown[]): Promise<boolean> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgSaveMembers) {
      return window.electronAPI.orgSaveMembers(members);
    }
    if (isWebUiOrgBrowserMode()) {
      try {
        const res = await orgWebUiRequest<{ success: boolean }>('/members', {
          method: 'POST',
          body: JSON.stringify({ members }),
        });
        return Boolean(res.success);
      } catch {
        return false;
      }
    }
    return false;
  },
  getProjects: async (params?: { mode?: 'workplace' | 'organization' }): Promise<unknown[]> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgGetProjects) {
      return window.electronAPI.orgGetProjects(params);
    }
    if (isWebUiOrgBrowserMode()) {
      try {
        const query = params?.mode ? `?mode=${encodeURIComponent(params.mode)}` : '';
        const res = await orgWebUiRequest<{ projects: unknown[] }>(`/projects${query}`);
        return Array.isArray(res.projects) ? res.projects : [];
      } catch {
        return [];
      }
    }
    return [];
  },
  saveProjects: async (params: {
    projects: unknown[];
    mode?: 'workplace' | 'organization';
    deletedProjectId?: string;
  }): Promise<boolean> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgSaveProjects) {
      return window.electronAPI.orgSaveProjects(params);
    }
    if (isWebUiOrgBrowserMode()) {
      try {
        const res = await orgWebUiRequest<{ success: boolean }>('/projects', {
          method: 'POST',
          body: JSON.stringify(params),
        });
        return Boolean(res.success);
      } catch {
        return false;
      }
    }
    return false;
  },
  scanFolder: async (
    targetDir: string,
    allowedWorkspace: string,
    options?: { depth?: number; maxEntries?: number }
  ): Promise<{
    entries: Array<{ name: string; relativePath: string; isDirectory: boolean; size?: number }>;
    truncated?: boolean;
  }> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgScanFolder) {
      return window.electronAPI.orgScanFolder({ targetDir, allowedWorkspace, options }) as Promise<{
        entries: Array<{ name: string; relativePath: string; isDirectory: boolean; size?: number }>;
        truncated?: boolean;
      }>;
    }
    throw new Error('scanFolder is only supported in desktop mode');
  },
  analyzeDepartmentFolder: async (params: {
    departmentId: string;
    options?: { depth?: number; maxEntries?: number };
  }): Promise<{
    success: boolean;
    departmentId: string;
    departmentName: string;
    folderPath: string;
    proposals: Array<{
      name: string;
      folder: string;
      description: string;
      projects: Array<{
        name: string;
        folder: string;
        description: string;
        typeHint?: string;
        recommendedMembers: string[];
      }>;
      recommendedMembers: string[];
    }>;
    error?: string;
  }> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgAnalyzeDepartmentFolder) {
      return window.electronAPI.orgAnalyzeDepartmentFolder(params) as Promise<{
        success: boolean;
        departmentId: string;
        departmentName: string;
        folderPath: string;
        proposals: Array<{
          name: string;
          folder: string;
          description: string;
          projects: Array<{
            name: string;
            folder: string;
            description: string;
            typeHint?: string;
            recommendedMembers: string[];
          }>;
          recommendedMembers: string[];
        }>;
        error?: string;
      }>;
    }
    throw new Error('analyzeDepartmentFolder is only supported in desktop mode');
  },
  teamMigrationPreview: async (params: {
    projectId: string;
    teamId: string;
  }): Promise<{
    conversationsToMigrate: number;
    directivesToMigrate: number;
    folderConflict: string | null;
    projectFolderPath: string | null;
    existingTeamRootPath: string | null;
  }> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgTeamMigrationPreview) {
      return window.electronAPI.orgTeamMigrationPreview(params) as Promise<{
        conversationsToMigrate: number;
        directivesToMigrate: number;
        folderConflict: string | null;
        projectFolderPath: string | null;
        existingTeamRootPath: string | null;
      }>;
    }
    throw new Error('teamMigrationPreview is only supported in desktop mode');
  },
  teamMigrationMigrate: async (params: {
    projectId: string;
    teamId: string;
    options?: {
      preserveFolder?: boolean;
      preserveChats?: boolean;
      preserveTasks?: boolean;
      preserveBackendLinks?: boolean;
      folderReview?: { useProjectFolder?: boolean; acceptExistingTeamRoot?: boolean };
    };
  }): Promise<{
    success: boolean;
    migrationId: string;
    error?: string;
    migratedConversations?: number;
    migratedDirectives?: number;
  }> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgTeamMigrationMigrate) {
      return window.electronAPI.orgTeamMigrationMigrate(params) as Promise<{
        success: boolean;
        migrationId: string;
        error?: string;
        migratedConversations?: number;
        migratedDirectives?: number;
      }>;
    }
    throw new Error('teamMigrationMigrate is only supported in desktop mode');
  },
  teamMigrationVerify: async (params: { migrationId: string }): Promise<{ verified: boolean; issues: string[] }> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgTeamMigrationVerify) {
      return window.electronAPI.orgTeamMigrationVerify(params) as Promise<{ verified: boolean; issues: string[] }>;
    }
    throw new Error('teamMigrationVerify is only supported in desktop mode');
  },
  teamMigrationList: async (): Promise<
    Array<{
      id: string;
      projectId: string;
      teamId: string;
      status: string;
      createdAt: number;
      migratedConversations?: number;
      migratedDirectives?: number;
    }>
  > => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgTeamMigrationList) {
      return window.electronAPI.orgTeamMigrationList() as Promise<
        Array<{
          id: string;
          projectId: string;
          teamId: string;
          status: string;
          createdAt: number;
          migratedConversations?: number;
          migratedDirectives?: number;
        }>
      >;
    }
    throw new Error('teamMigrationList is only supported in desktop mode');
  },
  readFile: async (
    targetFilePath: string,
    allowedWorkspace: string,
    maxBytes?: number,
    options?: { approvalToken?: string }
  ): Promise<{
    content: string;
    size: number;
    truncated: boolean;
    needsApproval?: boolean;
    targetFilePath?: string;
    reason?: string;
  }> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgReadFile) {
      return window.electronAPI.orgReadFile({ targetFilePath, allowedWorkspace, maxBytes, options }) as Promise<{
        content: string;
        size: number;
        truncated: boolean;
        needsApproval?: boolean;
        targetFilePath?: string;
        reason?: string;
      }>;
    }
    throw new Error('readFile is only supported in desktop mode');
  },
  writeFile: async (targetFilePath: string, content: string, allowedWorkspace: string): Promise<boolean> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgWriteFile) {
      return window.electronAPI.orgWriteFile({ targetFilePath, content, allowedWorkspace });
    }
    throw new Error('writeFile is only supported in desktop mode');
  },
  listDir: async (targetDir: string, allowedWorkspace: string): Promise<unknown[]> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgListDir) {
      return window.electronAPI.orgListDir({ targetDir, allowedWorkspace }) as Promise<unknown[]>;
    }
    return [];
  },
  runShell: async (
    command: string,
    cwd: string,
    allowedWorkspace: string,
    options?: { timeoutMs?: number; requiresApproval?: boolean; approvalToken?: string }
  ): Promise<{
    exitCode: number;
    stdout: string;
    stderr: string;
    timedOut: boolean;
    needsApproval?: boolean;
    command?: string;
    reason?: string;
  }> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgRunShell) {
      return window.electronAPI.orgRunShell({ command, cwd, allowedWorkspace, options }) as Promise<{
        exitCode: number;
        stdout: string;
        stderr: string;
        timedOut: boolean;
        needsApproval?: boolean;
        command?: string;
        reason?: string;
      }>;
    }
    throw new Error('runShell is only supported in desktop mode');
  },
  approveCommand: async (
    command: string,
    cwd: string
  ): Promise<{ token: string; command: string; cwd: string; expiresInMs: number }> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgApproveCommand) {
      return window.electronAPI.orgApproveCommand({ command, cwd });
    }
    throw new Error('approveCommand is only supported in desktop mode');
  },
  approveFileRead: async (
    targetFilePath: string
  ): Promise<{ token: string; targetFilePath: string; expiresInMs: number }> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgApproveFileRead) {
      return window.electronAPI.orgApproveFileRead({ targetFilePath });
    }
    throw new Error('approveFileRead is only supported in desktop mode');
  },
  checkRiskyCommand: async (command: string): Promise<{ isRisky: boolean; reason?: string }> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgCheckRiskyCommand) {
      return window.electronAPI.orgCheckRiskyCommand({ command });
    }
    return { isRisky: false };
  },
  getSessionMcpServer: async (params?: {
    agentId?: string;
    role?: 'ceo' | 'department_head' | 'team_lead' | 'project_head';
    deptId?: string;
    teamId?: string;
    projectId?: string;
    deptWorkspacePath?: string;
    approvalPolicy?: string;
  }): Promise<ISessionMcpServer | null> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgGetSessionMcpServer) {
      return window.electronAPI.orgGetSessionMcpServer(params) as Promise<ISessionMcpServer | null>;
    }
    return null;
  },
  executeTool: async (params: {
    tool: string;
    args: Record<string, unknown>;
    role?: string;
    deptId?: string;
    projectId?: string;
    deptWorkspacePath?: string;
  }): Promise<{ success: boolean; result?: unknown; error?: string }> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgExecuteTool) {
      return window.electronAPI.orgExecuteTool(params);
    }
    if (isWebUiOrgBrowserMode()) {
      try {
        return await orgWebUiRequest<{ success: boolean; result?: unknown; error?: string }>('/execute-tool', {
          method: 'POST',
          body: JSON.stringify(params),
        });
      } catch (err) {
        return {
          success: false,
          error: err instanceof Error ? err.message : 'Failed to execute organization tool in WebUI.',
        };
      }
    }
    return { success: false, error: 'orgExecuteTool is only supported in desktop mode' };
  },
  onExecuteToolCall: (
    callback: (payload: { callId: string; tool: string; args: Record<string, unknown>; meta: unknown }) => void
  ): (() => void) => {
    if (typeof window !== 'undefined' && window.electronAPI?.onOrgExecuteToolCall) {
      return window.electronAPI.onOrgExecuteToolCall(callback);
    }
    return () => {};
  },
  sendToolResponse: (payload: { callId: string; success: boolean; result?: unknown; error?: string }): void => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgSendToolResponse) {
      window.electronAPI.orgSendToolResponse(payload);
    }
  },
  onLiveStep: (callback: (payload: { step: string; tool?: string; args?: unknown }) => void): (() => void) => {
    if (typeof window !== 'undefined' && window.electronAPI?.onOrgLiveStep) {
      return window.electronAPI.onOrgLiveStep(callback);
    }
    return () => {};
  },
  readTurn: async (runId: string) => getOrgElectronApi()?.orgReadTurn?.(runId) ?? null,

  /** Broadcast an Org conversation's live working status across all open Electron windows. */
  setWorkingState: async (conversationId: string, working: boolean): Promise<boolean> =>
    (await getOrgElectronApi()?.orgSetWorkingState?.({ conversationId, working })) ?? false,

  /** Query currently working Org conversation IDs and active directive run IDs from main process. */
  getActiveWorking: async (): Promise<{ conversationIds: string[]; runIds: string[] }> =>
    (await getOrgElectronApi()?.orgGetActiveWorking?.()) ?? { conversationIds: [], runIds: [] },

  /** Typed main-process org events (run progress, ask_user, approvals, proposals). */
  onOrgEvent: (
    callback: (event: { type: string; payload?: Record<string, unknown>; seq?: number }) => void
  ): (() => void) => {
    const unsubscribe = getOrgElectronApi()?.onOrgEvent?.((raw) => {
      let decoded: unknown = raw;
      if (typeof raw === 'string') {
        try {
          decoded = JSON.parse(raw);
        } catch {
          return;
        }
      }
      const event = decoded as { type?: string; payload?: Record<string, unknown>; seq?: number };
      if (event && typeof event.type === 'string') {
        callback({ type: event.type, payload: event.payload ?? {}, seq: event.seq });
      }
    });
    return unsubscribe ?? (() => {});
  },

  onApprovalRequest: (
    callback: (payload: {
      requestId: string;
      expiresAt?: number;
      kind: 'shell' | 'file_write' | 'file_read';
      projectId: string;
      reason: string;
      command?: string;
      cwd?: string;
      filePath?: string;
    }) => void
  ): (() => void) => {
    if (typeof window !== 'undefined' && window.electronAPI?.onOrgApprovalRequest) {
      return window.electronAPI.onOrgApprovalRequest(callback);
    }
    // WebUI/mobile mode: approval requests arrive as bridge emitter events
    // relayed by the main process to WebSocket clients.
    return bridge.on('org:approval-request', callback as (...args: unknown[]) => void);
  },

  sendApprovalDecision: (params: { requestId: string; decision: 'allow' | 'allow_always' | 'deny' }): void => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgApprovalDecision) {
      window.electronAPI.orgApprovalDecision(params);
      return;
    }
    bridge.emit('org:approval-decision', params);
  },

  createCheckpoint: (params: { projectId: string; projectFolder: string }) =>
    typeof window !== 'undefined' && window.electronAPI?.orgCreateCheckpoint
      ? window.electronAPI.orgCreateCheckpoint(params)
      : Promise.resolve({ success: false, error: 'not available' } as const),

  undoCheckpoint: (params: { projectId: string; projectFolder: string }) =>
    typeof window !== 'undefined' && window.electronAPI?.orgUndoCheckpoint
      ? window.electronAPI.orgUndoCheckpoint(params)
      : Promise.resolve({ success: false, error: 'not available' }),

  listCheckpoints: (params: { projectId: string; projectFolder: string }) =>
    typeof window !== 'undefined' && window.electronAPI?.orgListCheckpoints
      ? window.electronAPI.orgListCheckpoints(params)
      : Promise.resolve([]),

  clearCheckpoints: (params: { projectId: string; projectFolder: string }) =>
    typeof window !== 'undefined' && window.electronAPI?.orgClearCheckpoints
      ? window.electronAPI.orgClearCheckpoints(params)
      : Promise.resolve(0),

  // Main-process execution commands
  runDirective: async (
    params: Parameters<NonNullable<OrgElectronApi['orgRunDirective']>>[0]
  ): Promise<OrgDirectiveResult> => {
    const api = getOrgElectronApi();
    if (!api?.orgRunDirective) throw new Error('runDirective is only supported in desktop mode');
    const reply = await api.orgRunDirective(params);
    if (!reply.data) throw new Error(reply.error ?? 'Organization execution did not return a result');
    return reply.data;
  },

  resumeDirective: async (runId: string): Promise<OrgDirectiveResult> => {
    const reply = await getOrgElectronApi()?.orgResumeRun?.({ runId });
    if (!reply?.data) throw new Error(reply?.error ?? 'Organization recovery did not return a result');
    return reply.data;
  },

  /** Answer a main-process brokered ACP permission request (`org.approvalRequested`). */
  decideDirectivePermission: async (params: {
    requestId: string;
    allowed: boolean;
    optionId?: string;
    channel?: string;
  }): Promise<{ ok: boolean }> => {
    const reply = await getOrgElectronApi()?.orgDecideDirectivePermission?.(params);
    return reply ?? { ok: false };
  },

  /** Ask main to dispatch tasks made ready by a just-completed task. */
  triggerReadyDependentTasks: async (completedTaskId: string): Promise<string[]> => {
    const reply = await getOrgElectronApi()?.orgTriggerReadyDependentTasks?.({ completedTaskId });
    return reply?.data ?? [];
  },

  /** Execute an org-state tool in main (proposal approval, task dispatch UI actions). */
  executeStateTool: async (
    tool: string,
    args: Record<string, unknown>,
    meta?: { agentId?: string; deptId?: string; projectId?: string }
  ): Promise<unknown> => {
    const reply = await getOrgElectronApi()?.orgExecuteStateTool?.({ tool, args, ...meta });
    if (!reply) throw new Error('Org state tools are only supported in desktop mode');
    if (!reply.ok) throw new Error(reply.error ?? 'Organization tool execution failed');
    return reply.data;
  },

  approve: async (params: {
    requestId: string;
    decision: 'allow' | 'allow_always' | 'deny';
    alwaysAllow?: boolean;
  }): Promise<void> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgApprove) {
      return window.electronAPI.orgApprove(params);
    }
    throw new Error('approve is only supported in desktop mode');
  },

  cancel: async (params: { runId: string }): Promise<void> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgCancel) {
      return window.electronAPI.orgCancel(params);
    }
    throw new Error('cancel is only supported in desktop mode');
  },

  resume: async (params: { runId: string }): Promise<void> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgResume) {
      return window.electronAPI.orgResume(params);
    }
    throw new Error('resume is only supported in desktop mode');
  },

  onRunProgress: (
    callback: (event: {
      type: 'progress' | 'completed' | 'failed' | 'cancelled';
      runId: string;
      progress?: number;
      message?: string;
      error?: string;
    }) => void
  ) => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgOnRunProgress) {
      return window.electronAPI.orgOnRunProgress(callback);
    }
    return () => {};
  },

  onApprovalRequested: (
    callback: (event: {
      requestId: string;
      runId: string;
      tool: string;
      params: Record<string, unknown>;
      message: string;
    }) => void
  ) => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgOnApprovalRequested) {
      return window.electronAPI.orgOnApprovalRequested(callback);
    }
    return () => {};
  },

  killCommand: (params: { commandId: string }) =>
    typeof window !== 'undefined' && window.electronAPI?.orgKillCommand
      ? window.electronAPI.orgKillCommand(params)
      : Promise.resolve({ success: false, error: 'not available' }),

  listRunningCommands: (params?: { projectId?: string }) =>
    typeof window !== 'undefined' && window.electronAPI?.orgListRunningCommands
      ? window.electronAPI.orgListRunningCommands(params)
      : Promise.resolve([]),

  getRunningCommand: (params: { commandId: string }) =>
    typeof window !== 'undefined' && window.electronAPI?.orgGetRunningCommand
      ? window.electronAPI.orgGetRunningCommand(params)
      : Promise.resolve(undefined),

  mapAutoApprove: (params: { level: 'none' | 'read_only' | 'auto_edit' | 'full_auto' }) =>
    typeof window !== 'undefined' && window.electronAPI?.orgMapAutoApprove
      ? window.electronAPI.orgMapAutoApprove(params)
      : Promise.resolve('auto_edit'),

  getDirectoryPath: (): Promise<string | null> =>
    typeof window !== 'undefined' && window.electronAPI?.orgGetDirectoryPath
      ? window.electronAPI.orgGetDirectoryPath()
      : Promise.resolve(null),

  readDirectory: (): Promise<{ content: string; path: string } | null> =>
    typeof window !== 'undefined' && window.electronAPI?.orgReadDirectory
      ? window.electronAPI.orgReadDirectory()
      : Promise.resolve(null),

  writeDirectory: (params: { content: string }): Promise<{ success: boolean; path?: string; error?: string }> =>
    typeof window !== 'undefined' && window.electronAPI?.orgWriteDirectory
      ? window.electronAPI.orgWriteDirectory(params)
      : Promise.resolve({ success: false, error: 'Organization directory is only supported in desktop mode' }),

  generateFinalReport: (params: {
    memberId: string;
    memberName: string;
    role: string;
    projectId: string;
    projectName: string;
    projectFolder: string;
    taskDescription: string;
    startedAt: number;
    toolExecutions: Array<{
      tool: string;
      args: Record<string, unknown>;
      success: boolean;
      error?: string;
      durationMs?: number;
      timestamp: number;
    }>;
  }) =>
    typeof window !== 'undefined' && window.electronAPI?.orgGenerateFinalReport
      ? window.electronAPI.orgGenerateFinalReport(params)
      : Promise.resolve({ report: null, markdown: '' }),

  exportLocalStorage: async (params: { bundle: unknown }): Promise<{ ok: boolean; error?: string }> => {
    const api = getOrgElectronApi();
    if (api?.orgExportLocalStorage) return api.orgExportLocalStorage(params);
    return { ok: false, error: 'org.exportLocalStorage is only supported in desktop mode' };
  },

  telegram: {
    getConfig: () =>
      typeof window !== 'undefined' && window.electronAPI?.orgTelegramGetConfig
        ? window.electronAPI.orgTelegramGetConfig()
        : Promise.resolve(null),
    testToken: (token: string) =>
      typeof window !== 'undefined' && window.electronAPI?.orgTelegramTestToken
        ? window.electronAPI.orgTelegramTestToken({ token })
        : Promise.resolve({ success: false, error: 'Organization Telegram is only supported in desktop mode' }),
    saveConfig: (params: {
      botToken?: string;
      enabled?: boolean;
      autoRunTasks?: boolean;
      defaultTarget?: import('@/common/types/orgTelegram').OrgTelegramTarget;
    }) =>
      typeof window !== 'undefined' && window.electronAPI?.orgTelegramSaveConfig
        ? window.electronAPI.orgTelegramSaveConfig(params)
        : Promise.resolve(null),
    approvePairing: (code: string) =>
      typeof window !== 'undefined' && window.electronAPI?.orgTelegramApprovePairing
        ? window.electronAPI.orgTelegramApprovePairing({ code })
        : Promise.resolve(null),
    rejectPairing: (code: string) =>
      typeof window !== 'undefined' && window.electronAPI?.orgTelegramRejectPairing
        ? window.electronAPI.orgTelegramRejectPairing({ code })
        : Promise.resolve(null),
    revokeUser: (chatId: string) =>
      typeof window !== 'undefined' && window.electronAPI?.orgTelegramRevokeUser
        ? window.electronAPI.orgTelegramRevokeUser({ chatId })
        : Promise.resolve(null),
    sendTurnResult: (result: import('@/common/types/orgTelegram').OrgTelegramTurnResult) => {
      if (typeof window !== 'undefined' && window.electronAPI?.orgTelegramSendTurnResult) {
        window.electronAPI.orgTelegramSendTurnResult(result);
      }
    },
    onTurnRequest: (callback: (req: import('@/common/types/orgTelegram').OrgTelegramTurnRequest) => void) => {
      if (typeof window !== 'undefined' && window.electronAPI?.onOrgTelegramTurnRequest) {
        return window.electronAPI.onOrgTelegramTurnRequest(callback);
      }
      return () => {};
    },
    onStateChanged: (callback: (snapshot: import('@/common/types/orgTelegram').OrgTelegramConfigSnapshot) => void) => {
      if (typeof window !== 'undefined' && window.electronAPI?.onOrgTelegramStateChanged) {
        return window.electronAPI.onOrgTelegramStateChanged(callback);
      }
      return () => {};
    },
  },
  getRunState: async (params?: { runId?: string }): Promise<{ ok: boolean; data?: unknown; error?: string }> => {
    const api = getOrgElectronApi();
    if (api?.orgGetRunState) {
      return api.orgGetRunState(params);
    }
    return { ok: false, error: 'org.getRunState is only supported in desktop mode' };
  },
};

export const orgTasks = {
  list: async (
    filter?: import('@/types/orgTasks').OrgTaskFilter
  ): Promise<import('@/types/orgTasks').OrgTaskListResult> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgTasksList) {
      return window.electronAPI.orgTasksList(filter) as Promise<import('@/types/orgTasks').OrgTaskListResult>;
    }
    if (isWebUiOrgBrowserMode()) {
      return orgWebUiRequest<import('@/types/orgTasks').OrgTaskListResult>('/tasks/list', {
        method: 'POST',
        body: JSON.stringify(filter ?? {}),
      });
    }
    throw new Error('orgTasks.list is only supported in desktop mode');
  },
  get: async (id: string): Promise<import('@/types/orgTasks').OrgTask | null> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgTasksGet) {
      return window.electronAPI.orgTasksGet(id) as Promise<import('@/types/orgTasks').OrgTask | null>;
    }
    if (isWebUiOrgBrowserMode()) {
      const res = await orgWebUiRequest<{ task: import('@/types/orgTasks').OrgTask | null }>('/tasks/get', {
        method: 'POST',
        body: JSON.stringify({ id }),
      });
      return res.task ?? null;
    }
    throw new Error('orgTasks.get is only supported in desktop mode');
  },
  getEvents: async (taskId: string): Promise<import('@/types/orgTasks').OrgTaskEvent[]> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgTasksGetEvents) {
      return window.electronAPI.orgTasksGetEvents(taskId) as Promise<import('@/types/orgTasks').OrgTaskEvent[]>;
    }
    if (isWebUiOrgBrowserMode()) {
      const res = await orgWebUiRequest<{ events: import('@/types/orgTasks').OrgTaskEvent[] }>('/tasks/events', {
        method: 'POST',
        body: JSON.stringify({ taskId }),
      });
      return res.events ?? [];
    }
    throw new Error('orgTasks.getEvents is only supported in desktop mode');
  },
  create: async (input: Record<string, unknown>): Promise<import('@/types/orgTasks').OrgTask> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgTasksCreate) {
      return window.electronAPI.orgTasksCreate(input) as Promise<import('@/types/orgTasks').OrgTask>;
    }
    if (isWebUiOrgBrowserMode()) {
      return orgWebUiRequest<import('@/types/orgTasks').OrgTask>('/tasks/create', {
        method: 'POST',
        body: JSON.stringify(input),
      });
    }
    throw new Error('orgTasks.create is only supported in desktop mode');
  },
  update: async (input: Record<string, unknown>): Promise<import('@/types/orgTasks').OrgTask> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgTasksUpdate) {
      return window.electronAPI.orgTasksUpdate(input) as Promise<import('@/types/orgTasks').OrgTask>;
    }
    if (isWebUiOrgBrowserMode()) {
      return orgWebUiRequest<import('@/types/orgTasks').OrgTask>('/tasks/update', {
        method: 'POST',
        body: JSON.stringify(input),
      });
    }
    throw new Error('orgTasks.update is only supported in desktop mode');
  },
  remove: async (id: string): Promise<boolean> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgTasksDelete) {
      return window.electronAPI.orgTasksDelete(id);
    }
    if (isWebUiOrgBrowserMode()) {
      const res = await orgWebUiRequest<{ success: boolean }>('/tasks/delete', {
        method: 'POST',
        body: JSON.stringify({ id }),
      });
      return Boolean(res.success);
    }
    throw new Error('orgTasks.remove is only supported in desktop mode');
  },
  syncBackend: async (input: {
    backendTeamId: string;
    tasks: import('@/common/types/team/teamTypes').ITeamTaskItem[];
    departmentId?: string | null;
    projectId?: string | null;
    teamId?: string | null;
    conversationId?: string | null;
    assignmentSlots?: Record<string, string>;
    memberNamesById?: Record<string, string>;
  }): Promise<import('@/types/orgTasks').OrgTask[]> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgTasksSyncBackend) {
      return window.electronAPI.orgTasksSyncBackend(input) as Promise<import('@/types/orgTasks').OrgTask[]>;
    }
    if (isWebUiOrgBrowserMode()) {
      const res = await orgWebUiRequest<{ tasks: import('@/types/orgTasks').OrgTask[] }>('/tasks/sync-backend', {
        method: 'POST',
        body: JSON.stringify(input),
      });
      return res.tasks ?? [];
    }
    throw new Error('orgTasks.syncBackend is only supported in desktop mode');
  },
  validateDeliverables: async (params: {
    deliverables: import('@/types/orgTasks').OrgTaskDeliverable[];
    allowedWorkspaces?: string[];
  }): Promise<import('@/types/orgTasks').OrgTaskDeliverable[]> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgTasksValidateDeliverables) {
      return window.electronAPI.orgTasksValidateDeliverables(params) as Promise<
        import('@/types/orgTasks').OrgTaskDeliverable[]
      >;
    }
    return params.deliverables;
  },
  getReport: async (params: {
    period: import('@/types/orgTasks').OrgReportPeriod;
    customStart?: number;
    customEnd?: number;
    departmentId?: string;
    projectId?: string;
    teamId?: string;
    departmentNames?: Record<string, string>;
    projectNames?: Record<string, string>;
    memberNames?: Record<string, string>;
  }): Promise<import('@/types/orgTasks').OrgDashboardReport> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgTasksGetReport) {
      return window.electronAPI.orgTasksGetReport(params) as Promise<import('@/types/orgTasks').OrgDashboardReport>;
    }
    if (isWebUiOrgBrowserMode()) {
      return orgWebUiRequest<import('@/types/orgTasks').OrgDashboardReport>('/tasks/report', {
        method: 'POST',
        body: JSON.stringify(params),
      });
    }
    throw new Error('orgTasks.getReport is only supported in desktop mode');
  },
  listGoals: async (): Promise<import('@/types/orgTasks').OrgGoal[]> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgGoalsList) {
      return window.electronAPI.orgGoalsList() as Promise<import('@/types/orgTasks').OrgGoal[]>;
    }
    if (isWebUiOrgBrowserMode()) {
      const res = await orgWebUiRequest<{ goals: import('@/types/orgTasks').OrgGoal[] }>('/goals');
      return res.goals ?? [];
    }
    throw new Error('orgTasks.listGoals is only supported in desktop mode');
  },
  createGoal: async (input: Record<string, unknown>): Promise<import('@/types/orgTasks').OrgGoal> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgGoalsCreate) {
      return window.electronAPI.orgGoalsCreate(input) as Promise<import('@/types/orgTasks').OrgGoal>;
    }
    if (isWebUiOrgBrowserMode()) {
      return orgWebUiRequest<import('@/types/orgTasks').OrgGoal>('/goals/create', {
        method: 'POST',
        body: JSON.stringify(input),
      });
    }
    throw new Error('orgTasks.createGoal is only supported in desktop mode');
  },
  updateGoal: async (input: Record<string, unknown>): Promise<import('@/types/orgTasks').OrgGoal> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgGoalsUpdate) {
      return window.electronAPI.orgGoalsUpdate(input) as Promise<import('@/types/orgTasks').OrgGoal>;
    }
    if (isWebUiOrgBrowserMode()) {
      return orgWebUiRequest<import('@/types/orgTasks').OrgGoal>('/goals/update', {
        method: 'POST',
        body: JSON.stringify(input),
      });
    }
    throw new Error('orgTasks.updateGoal is only supported in desktop mode');
  },
  deleteGoal: async (id: string): Promise<boolean> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgGoalsDelete) {
      return window.electronAPI.orgGoalsDelete(id);
    }
    if (isWebUiOrgBrowserMode()) {
      const res = await orgWebUiRequest<{ success: boolean }>('/goals/delete', {
        method: 'POST',
        body: JSON.stringify({ id }),
      });
      return Boolean(res.success);
    }
    throw new Error('orgTasks.deleteGoal is only supported in desktop mode');
  },
  createMilestone: async (input: Record<string, unknown>): Promise<import('@/types/orgTasks').OrgMilestone> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgMilestonesCreate) {
      return window.electronAPI.orgMilestonesCreate(input) as Promise<import('@/types/orgTasks').OrgMilestone>;
    }
    if (isWebUiOrgBrowserMode()) {
      return orgWebUiRequest<import('@/types/orgTasks').OrgMilestone>('/milestones/create', {
        method: 'POST',
        body: JSON.stringify(input),
      });
    }
    throw new Error('orgTasks.createMilestone is only supported in desktop mode');
  },
  updateMilestone: async (input: Record<string, unknown>): Promise<import('@/types/orgTasks').OrgMilestone> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgMilestonesUpdate) {
      return window.electronAPI.orgMilestonesUpdate(input) as Promise<import('@/types/orgTasks').OrgMilestone>;
    }
    if (isWebUiOrgBrowserMode()) {
      return orgWebUiRequest<import('@/types/orgTasks').OrgMilestone>('/milestones/update', {
        method: 'POST',
        body: JSON.stringify(input),
      });
    }
    throw new Error('orgTasks.updateMilestone is only supported in desktop mode');
  },
  deleteMilestone: async (id: string): Promise<boolean> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgMilestonesDelete) {
      return window.electronAPI.orgMilestonesDelete(id);
    }
    if (isWebUiOrgBrowserMode()) {
      const res = await orgWebUiRequest<{ success: boolean }>('/milestones/delete', {
        method: 'POST',
        body: JSON.stringify({ id }),
      });
      return Boolean(res.success);
    }
    throw new Error('orgTasks.deleteMilestone is only supported in desktop mode');
  },

  // Task Execution (Phase 3)
  executePrepare: async (params: {
    taskId: string;
    teamId: string;
    folderPath?: string;
    routingContract?: OrgRoutingContract;
    actorId?: string;
  }): Promise<{
    success: boolean;
    state?: 'queued' | 'running' | 'blocked' | 'failed' | 'cancelled' | 'completed';
    concurrencySlot?: number;
    error?: string;
  }> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgTasksExecutePrepare) {
      return window.electronAPI.orgTasksExecutePrepare(params) as Promise<{
        success: boolean;
        state?: 'queued' | 'running' | 'blocked' | 'failed' | 'cancelled' | 'completed';
        concurrencySlot?: number;
        error?: string;
      }>;
    }
    throw new Error('orgTasks.executePrepare is only supported in desktop mode');
  },

  executeComplete: async (params: {
    taskId: string;
    teamId: string;
    actorId?: string;
  }): Promise<{
    success: boolean;
    state?: 'queued' | 'running' | 'blocked' | 'failed' | 'cancelled' | 'completed';
    error?: string;
  }> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgTasksExecuteComplete) {
      return window.electronAPI.orgTasksExecuteComplete(params) as Promise<{
        success: boolean;
        state?: 'queued' | 'running' | 'blocked' | 'failed' | 'cancelled' | 'completed';
        error?: string;
      }>;
    }
    throw new Error('orgTasks.executeComplete is only supported in desktop mode');
  },

  executeFail: async (params: {
    taskId: string;
    teamId: string;
    error: string;
    actorId?: string;
  }): Promise<{
    success: boolean;
    state?: 'queued' | 'running' | 'blocked' | 'failed' | 'cancelled' | 'completed';
    error?: string;
  }> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgTasksExecuteFail) {
      return window.electronAPI.orgTasksExecuteFail(params) as Promise<{
        success: boolean;
        state?: 'queued' | 'running' | 'blocked' | 'failed' | 'cancelled' | 'completed';
        error?: string;
      }>;
    }
    throw new Error('orgTasks.executeFail is only supported in desktop mode');
  },

  executeCancel: async (params: {
    taskId: string;
    teamId: string;
    reason: string;
    actorId?: string;
  }): Promise<{
    success: boolean;
    state?: 'queued' | 'running' | 'blocked' | 'failed' | 'cancelled' | 'completed';
    error?: string;
  }> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgTasksExecuteCancel) {
      return window.electronAPI.orgTasksExecuteCancel(params) as Promise<{
        success: boolean;
        state?: 'queued' | 'running' | 'blocked' | 'failed' | 'cancelled' | 'completed';
        error?: string;
      }>;
    }
    throw new Error('orgTasks.executeCancel is only supported in desktop mode');
  },

  executeBlock: async (params: {
    taskId: string;
    teamId: string;
    reason: string;
    actorId?: string;
  }): Promise<{
    success: boolean;
    state?: 'queued' | 'running' | 'blocked' | 'failed' | 'cancelled' | 'completed';
    error?: string;
  }> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgTasksExecuteBlock) {
      return window.electronAPI.orgTasksExecuteBlock(params) as Promise<{
        success: boolean;
        state?: 'queued' | 'running' | 'blocked' | 'failed' | 'cancelled' | 'completed';
        error?: string;
      }>;
    }
    throw new Error('orgTasks.executeBlock is only supported in desktop mode');
  },

  executeUnblock: async (params: {
    taskId: string;
    teamId: string;
    actorId?: string;
  }): Promise<{
    success: boolean;
    state?: 'queued' | 'running' | 'blocked' | 'failed' | 'cancelled' | 'completed';
    error?: string;
  }> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgTasksExecuteUnblock) {
      return window.electronAPI.orgTasksExecuteUnblock(params) as Promise<{
        success: boolean;
        state?: 'queued' | 'running' | 'blocked' | 'failed' | 'cancelled' | 'completed';
        error?: string;
      }>;
    }
    throw new Error('orgTasks.executeUnblock is only supported in desktop mode');
  },

  executeStatus: async (
    taskId: string
  ): Promise<{
    state: 'queued' | 'running' | 'blocked' | 'failed' | 'cancelled' | 'completed' | null;
    concurrencySlot: number | null;
    folderPath: string | null;
    teamId: string | null;
    cancellationPending: boolean;
  }> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgTasksExecuteStatus) {
      return window.electronAPI.orgTasksExecuteStatus(taskId) as Promise<{
        state: 'queued' | 'running' | 'blocked' | 'failed' | 'cancelled' | 'completed' | null;
        concurrencySlot: number | null;
        folderPath: string | null;
        teamId: string | null;
        cancellationPending: boolean;
      }>;
    }
    throw new Error('orgTasks.executeStatus is only supported in desktop mode');
  },

  executeBoundaryStatus: async (params: {
    teamId: string;
    backendId: string;
  }): Promise<{
    canEnforce: boolean;
    reason?: string;
    boundaries: { path: string; allowed: boolean }[];
  }> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgTasksExecuteBoundaryStatus) {
      return window.electronAPI.orgTasksExecuteBoundaryStatus(params) as Promise<{
        canEnforce: boolean;
        reason?: string;
        boundaries: { path: string; allowed: boolean }[];
      }>;
    }
    throw new Error('orgTasks.executeBoundaryStatus is only supported in desktop mode');
  },

  executeSetBoundary: async (params: {
    teamId: string;
    path: string;
    allowed: boolean;
  }): Promise<{ success: boolean }> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgTasksExecuteSetBoundary) {
      return window.electronAPI.orgTasksExecuteSetBoundary(params) as Promise<{ success: boolean }>;
    }
    throw new Error('orgTasks.executeSetBoundary is only supported in desktop mode');
  },

  executeSetConcurrency: async (params: { teamId: string; maxConcurrency: number }): Promise<{ success: boolean }> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgTasksExecuteSetConcurrency) {
      return window.electronAPI.orgTasksExecuteSetConcurrency(params) as Promise<{ success: boolean }>;
    }
    throw new Error('orgTasks.executeSetConcurrency is only supported in desktop mode');
  },

  executeConcurrencyStatus: async (
    teamId: string
  ): Promise<{
    teamId: string;
    maxConcurrency: number;
    activeCount: number;
    availableSlots: number[];
    occupiedSlots: { slotNumber: number; taskId: string; acquiredAt: number }[];
  }> => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgTasksExecuteConcurrencyStatus) {
      return window.electronAPI.orgTasksExecuteConcurrencyStatus(teamId) as Promise<{
        teamId: string;
        maxConcurrency: number;
        activeCount: number;
        availableSlots: number[];
        occupiedSlots: { slotNumber: number; taskId: string; acquiredAt: number }[];
      }>;
    }
    throw new Error('orgTasks.executeConcurrencyStatus is only supported in desktop mode');
  },

  executeCancellationHistory: async (
    taskId: string
  ): Promise<
    Array<{
      id: string;
      taskId: string;
      requestedBy: string;
      reason: string | null;
      status: 'pending' | 'processing' | 'completed' | 'failed';
      requestedAt: number;
      processedAt: number | null;
      result: string | null;
    }>
  > => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgTasksExecuteCancellationHistory) {
      return window.electronAPI.orgTasksExecuteCancellationHistory(taskId) as Promise<
        Array<{
          id: string;
          taskId: string;
          requestedBy: string;
          reason: string | null;
          status: 'pending' | 'processing' | 'completed' | 'failed';
          requestedAt: number;
          processedAt: number | null;
          result: string | null;
        }>
      >;
    }
    throw new Error('orgTasks.executeCancellationHistory is only supported in desktop mode');
  },
};

export const memberHandbook = {
  getHandbookDir: async (): Promise<string> => {
    if (typeof window !== 'undefined' && window.electronAPI?.memberHandbookGetHandbookDir) {
      return window.electronAPI.memberHandbookGetHandbookDir();
    }
    return '';
  },
  setHandbookDir: async (dir: string): Promise<boolean> => {
    if (typeof window !== 'undefined' && window.electronAPI?.memberHandbookSetHandbookDir) {
      return window.electronAPI.memberHandbookSetHandbookDir(dir);
    }
    return false;
  },
  openFolder: async (): Promise<boolean> => {
    if (typeof window !== 'undefined' && window.electronAPI?.memberHandbookOpenFolder) {
      return window.electronAPI.memberHandbookOpenFolder();
    }
    return false;
  },
  create: async (
    options: import('../types/team/handbookTypes').HandbookCreateOptions
  ): Promise<import('../types/team/handbookTypes').HandbookDetail> => {
    if (typeof window !== 'undefined' && window.electronAPI?.memberHandbookCreate) {
      return window.electronAPI.memberHandbookCreate(options);
    }
    throw new Error('memberHandbookCreate is only supported in desktop mode');
  },
  read: async (
    memberKey: string,
    model?: string
  ): Promise<import('../types/team/handbookTypes').HandbookDetail | null> => {
    if (typeof window !== 'undefined' && window.electronAPI?.memberHandbookRead) {
      return window.electronAPI.memberHandbookRead(memberKey, model);
    }
    return null;
  },
  update: async (params: { memberKey: string; content: string }): Promise<{ success: boolean; fileHash: string }> => {
    if (typeof window !== 'undefined' && window.electronAPI?.memberHandbookUpdate) {
      return window.electronAPI.memberHandbookUpdate(params);
    }
    throw new Error('memberHandbookUpdate is only supported in desktop mode');
  },
  rename: async (params: {
    memberKey: string;
    newMemberName: string;
  }): Promise<{ success: boolean; newFileName: string; newFilePath: string }> => {
    if (typeof window !== 'undefined' && window.electronAPI?.memberHandbookRename) {
      return window.electronAPI.memberHandbookRename(params);
    }
    throw new Error('memberHandbookRename is only supported in desktop mode');
  },
  delete: async (params: { memberKey: string; archive?: boolean }): Promise<{ success: boolean }> => {
    if (typeof window !== 'undefined' && window.electronAPI?.memberHandbookDelete) {
      return window.electronAPI.memberHandbookDelete(params);
    }
    return { success: false };
  },
  list: async (): Promise<import('../types/team/handbookTypes').HandbookDetail[]> => {
    if (typeof window !== 'undefined' && window.electronAPI?.memberHandbookList) {
      return window.electronAPI.memberHandbookList();
    }
    return [];
  },
  getStatus: async (params: {
    memberKey: string;
    memberName?: string;
  }): Promise<import('../types/team/handbookTypes').HandbookStatus> => {
    if (typeof window !== 'undefined' && window.electronAPI?.memberHandbookGetStatus) {
      return window.electronAPI.memberHandbookGetStatus(params);
    }
    return {
      memberKey: params.memberKey,
      memberName: params.memberName || 'teammate',
      exists: false,
      status: 'not_created',
      reason: 'Handbook API unavailable',
    };
  },
  revert: async (params: {
    memberKey: string;
    historyId: string;
  }): Promise<import('../types/team/handbookTypes').HandbookDetail> => {
    if (typeof window !== 'undefined' && window.electronAPI?.memberHandbookRevert) {
      return window.electronAPI.memberHandbookRevert(params);
    }
    throw new Error('memberHandbookRevert is only supported in desktop mode');
  },
  listHistory: async (memberKey: string): Promise<import('../types/team/handbookTypes').HandbookHistoryItem[]> => {
    if (typeof window !== 'undefined' && window.electronAPI?.memberHandbookListHistory) {
      return window.electronAPI.memberHandbookListHistory(memberKey);
    }
    return [];
  },
  setKnowledgeSection: async (params: {
    memberKey: string;
    repos: import('../types/team/handbookTypes').HandbookAssignedRepo[];
    digest?: string;
  }): Promise<{ success: boolean }> => {
    if (typeof window !== 'undefined' && window.electronAPI?.memberHandbookSetKnowledgeSection) {
      return window.electronAPI.memberHandbookSetKnowledgeSection(params);
    }
    return { success: false };
  },
  getInjectedBlock: async (params: {
    memberKey: string;
    conversationId?: string;
    isFirstMessage?: boolean;
    model?: string;
  }): Promise<import('../types/team/handbookTypes').HandbookInjectionResult | null> => {
    if (typeof window !== 'undefined' && window.electronAPI?.memberHandbookGetInjectedBlock) {
      return window.electronAPI.memberHandbookGetInjectedBlock(params);
    }
    return null;
  },
};

const ECO_UNAVAILABLE = { success: false as const, error: 'Ecosystem IPC bridge unavailable' };

export const ecosystem = {
  getOverview: async (
    dateKey?: string
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoOverviewSnapshot>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemGetOverview) {
      return window.electronAPI.ecosystemGetOverview(dateKey);
    }
    return ECO_UNAVAILABLE;
  },
  listHabits: async (
    includeInactive?: boolean
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoHabit[]>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemListHabits) {
      return window.electronAPI.ecosystemListHabits(includeInactive);
    }
    return { success: true, data: [] };
  },
  upsertHabit: async (
    input: Omit<import('../ecosystem/types').EcoHabit, 'createdAt' | 'updatedAt'> & {
      createdAt?: number;
      updatedAt?: number;
    }
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoHabit>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemUpsertHabit) {
      return window.electronAPI.ecosystemUpsertHabit(input);
    }
    return ECO_UNAVAILABLE;
  },
  deleteHabit: async (id: string): Promise<import('../ecosystem/types').EcoIpcResult<boolean>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemDeleteHabit) {
      return window.electronAPI.ecosystemDeleteHabit(id);
    }
    return ECO_UNAVAILABLE;
  },
  listHabitLogs: async (filter?: {
    habitId?: string;
    fromDate?: string;
    toDate?: string;
  }): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoHabitLog[]>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemListHabitLogs) {
      return window.electronAPI.ecosystemListHabitLogs(filter);
    }
    return { success: true, data: [] };
  },
  upsertHabitLog: async (
    input: Omit<import('../ecosystem/types').EcoHabitLog, 'id' | 'syncId' | 'updatedAt'> & {
      id?: string;
      syncId?: string;
      updatedAt?: number;
    }
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoHabitLog>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemUpsertHabitLog) {
      return window.electronAPI.ecosystemUpsertHabitLog(input);
    }
    return ECO_UNAVAILABLE;
  },
  getHealthDailyLog: async (
    dateKey: string
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoHealthDailyLog | null>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemGetHealthDailyLog) {
      return window.electronAPI.ecosystemGetHealthDailyLog(dateKey);
    }
    return { success: true, data: null };
  },
  listHealthDailyLogs: async (params?: {
    fromDate?: string;
    toDate?: string;
  }): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoHealthDailyLog[]>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemListHealthDailyLogs) {
      return window.electronAPI.ecosystemListHealthDailyLogs(params);
    }
    return { success: true, data: [] };
  },
  upsertHealthDailyLog: async (
    input: Partial<import('../ecosystem/types').EcoHealthDailyLog> & { dateKey: string }
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoHealthDailyLog>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemUpsertHealthDailyLog) {
      return window.electronAPI.ecosystemUpsertHealthDailyLog(input);
    }
    return ECO_UNAVAILABLE;
  },
  listWorkouts: async (params?: {
    fromDate?: string;
    toDate?: string;
    limit?: number;
  }): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoWorkout[]>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemListWorkouts) {
      return window.electronAPI.ecosystemListWorkouts(params);
    }
    return { success: true, data: [] };
  },
  upsertWorkout: async (
    input: Omit<import('../ecosystem/types').EcoWorkout, 'id' | 'updatedAt'> & { id?: string; updatedAt?: number }
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoWorkout>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemUpsertWorkout) {
      return window.electronAPI.ecosystemUpsertWorkout(input);
    }
    return ECO_UNAVAILABLE;
  },
  getStepsDaily: async (
    dateKey: string
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoStepsDaily | null>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemGetStepsDaily) {
      return window.electronAPI.ecosystemGetStepsDaily(dateKey);
    }
    return { success: true, data: null };
  },
  listStepsDaily: async (params?: {
    fromDate?: string;
    toDate?: string;
  }): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoStepsDaily[]>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemListStepsDaily) {
      return window.electronAPI.ecosystemListStepsDaily(params);
    }
    return { success: true, data: [] };
  },
  upsertStepsDaily: async (
    input: Omit<import('../ecosystem/types').EcoStepsDaily, 'syncId' | 'updatedAt'> & {
      syncId?: string;
      updatedAt?: number;
    }
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoStepsDaily>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemUpsertStepsDaily) {
      return window.electronAPI.ecosystemUpsertStepsDaily(input);
    }
    return ECO_UNAVAILABLE;
  },
  listSocialChannels: async (): Promise<
    import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoSocialChannel[]>
  > => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemListSocialChannels) {
      return window.electronAPI.ecosystemListSocialChannels();
    }
    return { success: true, data: [] };
  },
  upsertSocialChannel: async (
    input: Omit<import('../ecosystem/types').EcoSocialChannel, 'createdAt' | 'updatedAt'> & {
      createdAt?: number;
      updatedAt?: number;
    }
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoSocialChannel>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemUpsertSocialChannel) {
      return window.electronAPI.ecosystemUpsertSocialChannel(input);
    }
    return ECO_UNAVAILABLE;
  },
  listSocialMetrics: async (params?: {
    channelId?: string;
    windowDays?: number;
  }): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoSocialMetricSnapshot[]>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemListSocialMetrics) {
      return window.electronAPI.ecosystemListSocialMetrics(params);
    }
    return { success: true, data: [] };
  },
  upsertSocialMetric: async (
    input: Omit<import('../ecosystem/types').EcoSocialMetricSnapshot, 'id' | 'recordedAt'> & {
      id?: string;
      recordedAt?: number;
    }
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoSocialMetricSnapshot>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemUpsertSocialMetric) {
      return window.electronAPI.ecosystemUpsertSocialMetric(input);
    }
    return ECO_UNAVAILABLE;
  },
  listContentItems: async (
    stage?: import('../ecosystem/types').EcoContentStage
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoContentItem[]>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemListContentItems) {
      return window.electronAPI.ecosystemListContentItems(stage);
    }
    return { success: true, data: [] };
  },
  upsertContentItem: async (
    input: Omit<import('../ecosystem/types').EcoContentItem, 'updatedAt'> & { updatedAt?: number }
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoContentItem>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemUpsertContentItem) {
      return window.electronAPI.ecosystemUpsertContentItem(input);
    }
    return ECO_UNAVAILABLE;
  },
  listAppProducts: async (): Promise<
    import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoAppProduct[]>
  > => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemListAppProducts) {
      return window.electronAPI.ecosystemListAppProducts();
    }
    return { success: true, data: [] };
  },
  upsertAppProduct: async (
    input: Omit<import('../ecosystem/types').EcoAppProduct, 'id' | 'updatedAt'> & { id?: string; updatedAt?: number }
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoAppProduct>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemUpsertAppProduct) {
      return window.electronAPI.ecosystemUpsertAppProduct(input);
    }
    return ECO_UNAVAILABLE;
  },
  deleteAppProduct: async (appIdOrId: string): Promise<import('../ecosystem/types').EcoIpcResult<boolean>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemDeleteAppProduct) {
      return window.electronAPI.ecosystemDeleteAppProduct(appIdOrId);
    }
    return ECO_UNAVAILABLE;
  },
  listAppMetrics: async (
    productId: string
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoAppMetricSnapshot[]>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemListAppMetrics) {
      return window.electronAPI.ecosystemListAppMetrics(productId);
    }
    return { success: true, data: [] };
  },
  upsertAppMetric: async (
    input: Omit<import('../ecosystem/types').EcoAppMetricSnapshot, 'id' | 'recordedAt'> & {
      id?: string;
      recordedAt?: number;
    }
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoAppMetricSnapshot>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemUpsertAppMetric) {
      return window.electronAPI.ecosystemUpsertAppMetric(input);
    }
    return ECO_UNAVAILABLE;
  },
  listAppLaunchChecks: async (
    productId: string
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoAppLaunchCheck[]>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemListAppLaunchChecks) {
      return window.electronAPI.ecosystemListAppLaunchChecks(productId);
    }
    return { success: true, data: [] };
  },
  upsertAppLaunchCheck: async (
    input: Omit<import('../ecosystem/types').EcoAppLaunchCheck, 'id' | 'updatedAt'> & {
      id?: string;
      updatedAt?: number;
    }
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoAppLaunchCheck>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemUpsertAppLaunchCheck) {
      return window.electronAPI.ecosystemUpsertAppLaunchCheck(input);
    }
    return ECO_UNAVAILABLE;
  },
  listFreelanceContacts: async (): Promise<
    import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoFreelanceContact[]>
  > => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemListFreelanceContacts) {
      return window.electronAPI.ecosystemListFreelanceContacts();
    }
    return { success: true, data: [] };
  },
  upsertFreelanceContact: async (
    input: Omit<import('../ecosystem/types').EcoFreelanceContact, 'id' | 'createdAt' | 'updatedAt'> & {
      id?: string;
      createdAt?: number;
      updatedAt?: number;
    }
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoFreelanceContact>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemUpsertFreelanceContact) {
      return window.electronAPI.ecosystemUpsertFreelanceContact(input);
    }
    return ECO_UNAVAILABLE;
  },
  listFreelanceLeads: async (
    stage?: import('../ecosystem/types').EcoFreelanceLeadStage
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoFreelanceLead[]>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemListFreelanceLeads) {
      return window.electronAPI.ecosystemListFreelanceLeads(stage);
    }
    return { success: true, data: [] };
  },
  upsertFreelanceLead: async (
    input: Omit<import('../ecosystem/types').EcoFreelanceLead, 'id' | 'updatedAt'> & {
      id?: string;
      updatedAt?: number;
    }
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoFreelanceLead>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemUpsertFreelanceLead) {
      return window.electronAPI.ecosystemUpsertFreelanceLead(input);
    }
    return ECO_UNAVAILABLE;
  },
  listFreelanceProposals: async (
    leadId?: string
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoFreelanceProposal[]>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemListFreelanceProposals) {
      return window.electronAPI.ecosystemListFreelanceProposals(leadId);
    }
    return { success: true, data: [] };
  },
  upsertFreelanceProposal: async (
    input: Omit<import('../ecosystem/types').EcoFreelanceProposal, 'id' | 'updatedAt'> & {
      id?: string;
      updatedAt?: number;
    }
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoFreelanceProposal>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemUpsertFreelanceProposal) {
      return window.electronAPI.ecosystemUpsertFreelanceProposal(input);
    }
    return ECO_UNAVAILABLE;
  },
  listRoiEntries: async (): Promise<
    import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoRoiEntry[]>
  > => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemListRoiEntries) {
      return window.electronAPI.ecosystemListRoiEntries();
    }
    return { success: true, data: [] };
  },
  addRoiEntry: async (
    input: Omit<import('../ecosystem/types').EcoRoiEntry, 'id' | 'createdAt'> & { id?: string; createdAt?: number }
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoRoiEntry>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemAddRoiEntry) {
      return window.electronAPI.ecosystemAddRoiEntry(input);
    }
    return ECO_UNAVAILABLE;
  },
  getBudgets: async (): Promise<
    import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').OrgCostBudget[]>
  > => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemGetBudgets) {
      return window.electronAPI.ecosystemGetBudgets();
    }
    return { success: true, data: [] };
  },
  upsertBudget: async (
    input: Omit<import('../ecosystem/types').OrgCostBudget, 'id' | 'createdAt' | 'updatedAt'> & {
      id?: string;
      createdAt?: number;
      updatedAt?: number;
    }
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').OrgCostBudget>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemUpsertBudget) {
      return window.electronAPI.ecosystemUpsertBudget(input);
    }
    return ECO_UNAVAILABLE;
  },
  getDailySpendUsd: async (): Promise<import('../ecosystem/types').EcoIpcResult<number>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemGetDailySpendUsd) {
      return window.electronAPI.ecosystemGetDailySpendUsd();
    }
    return { success: true, data: 0 };
  },
  listSheetBindings: async (): Promise<
    import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoSheetSyncBinding[]>
  > => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemListSheetBindings) {
      return window.electronAPI.ecosystemListSheetBindings();
    }
    return { success: true, data: [] };
  },
  upsertSheetBinding: async (
    input: Omit<import('../ecosystem/types').EcoSheetSyncBinding, 'id' | 'createdAt' | 'updatedAt'> & {
      id?: string;
      createdAt?: number;
      updatedAt?: number;
    }
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoSheetSyncBinding>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemUpsertSheetBinding) {
      return window.electronAPI.ecosystemUpsertSheetBinding(input);
    }
    return ECO_UNAVAILABLE;
  },
  deleteSheetBinding: async (id: string): Promise<import('../ecosystem/types').EcoIpcResult<boolean>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemDeleteSheetBinding) {
      return window.electronAPI.ecosystemDeleteSheetBinding(id);
    }
    return ECO_UNAVAILABLE;
  },
  listCompanionDevices: async (
    includeRevoked?: boolean
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoCompanionDevice[]>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemListCompanionDevices) {
      return window.electronAPI.ecosystemListCompanionDevices(includeRevoked);
    }
    return { success: true, data: [] };
  },
  upsertCompanionDevice: async (
    input: Omit<import('../ecosystem/types').EcoCompanionDevice, 'id' | 'createdAt' | 'updatedAt'> & {
      id?: string;
      createdAt?: number;
      updatedAt?: number;
    }
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoCompanionDevice>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemUpsertCompanionDevice) {
      return window.electronAPI.ecosystemUpsertCompanionDevice(input);
    }
    return ECO_UNAVAILABLE;
  },
  revokeCompanionDevice: async (deviceId: string): Promise<import('../ecosystem/types').EcoIpcResult<boolean>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemRevokeCompanionDevice) {
      return window.electronAPI.ecosystemRevokeCompanionDevice(deviceId);
    }
    return ECO_UNAVAILABLE;
  },
  listCompanionEvents: async (
    limit?: number
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoCompanionEvent[]>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemListCompanionEvents) {
      return window.electronAPI.ecosystemListCompanionEvents(limit);
    }
    return { success: true, data: [] };
  },
  listConnectorStates: async (): Promise<
    import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').ConnectorStatusSummary[]>
  > => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemListConnectorStates) {
      return window.electronAPI.ecosystemListConnectorStates();
    }
    return { success: true, data: [] };
  },
  listJobQueue: async (params?: {
    status?: import('../ecosystem/types').OrgJobQueueStatus;
    limit?: number;
  }): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').OrgJobQueueItem[]>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemListJobQueue) {
      return window.electronAPI.ecosystemListJobQueue(params);
    }
    return { success: true, data: [] };
  },
  runJobNow: async (params: {
    jobId?: string;
    sourceId?: string;
    name: string;
    directive: string;
    departmentId?: string | null;
    projectId?: string | null;
    teamId?: string | null;
  }): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').OrgJobQueueItem>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemRunJobNow) {
      return window.electronAPI.ecosystemRunJobNow(params);
    }
    return ECO_UNAVAILABLE;
  },
  getPauseAll: async (): Promise<import('../ecosystem/types').EcoIpcResult<boolean>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemGetPauseAll) {
      return window.electronAPI.ecosystemGetPauseAll();
    }
    return { success: true, data: false };
  },
  setPauseAll: async (paused: boolean): Promise<import('../ecosystem/types').EcoIpcResult<boolean>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemSetPauseAll) {
      return window.electronAPI.ecosystemSetPauseAll(paused);
    }
    return ECO_UNAVAILABLE;
  },
  getMorningBriefing: async (params?: {
    dateKey?: string;
    kind?: 'morning' | 'night';
  }): Promise<
    import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').MorningBriefingSnapshot | null>
  > => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemGetMorningBriefing) {
      return window.electronAPI.ecosystemGetMorningBriefing(params);
    }
    return { success: true, data: null };
  },
  refreshMorningBriefing: async (params?: {
    dateKey?: string;
    kind?: 'morning' | 'night';
    energyPct?: number | null;
  }): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').MorningBriefingSnapshot>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemRefreshMorningBriefing) {
      return window.electronAPI.ecosystemRefreshMorningBriefing(params);
    }
    return ECO_UNAVAILABLE;
  },
  buildMorningBriefing: async (params?: {
    dateKey?: string;
    kind?: 'morning' | 'night';
    energyPct?: number | null;
  }): Promise<import('../ecosystem/types').EcoIpcResult<Record<string, unknown>>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemBuildMorningBriefing) {
      return window.electronAPI.ecosystemBuildMorningBriefing(params);
    }
    return ECO_UNAVAILABLE;
  },
  setMorningEnergy: async (params: {
    energyPercent: number;
    dateKey?: string;
  }): Promise<import('../ecosystem/types').EcoIpcResult<Record<string, unknown>>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemSetMorningEnergy) {
      return window.electronAPI.ecosystemSetMorningEnergy(params);
    }
    return ECO_UNAVAILABLE;
  },
  closeTheDay: async (
    input?: Record<string, unknown>
  ): Promise<import('../ecosystem/types').EcoIpcResult<Record<string, unknown>>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemCloseTheDay) {
      return window.electronAPI.ecosystemCloseTheDay(input);
    }
    return ECO_UNAVAILABLE;
  },
  listMountainHabits: async (
    referenceDateKey?: string
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem').MountainClimbHabitStatus[]>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemListMountainHabits) {
      return window.electronAPI.ecosystemListMountainHabits(referenceDateKey);
    }
    return { success: true, data: [] };
  },
  logHabitCompletion: async (
    input: Record<string, unknown>
  ): Promise<import('../ecosystem/types').EcoIpcResult<Record<string, unknown>>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemLogHabitCompletion) {
      return window.electronAPI.ecosystemLogHabitCompletion(input);
    }
    return ECO_UNAVAILABLE;
  },
  recordDailyCheckin: async (
    input: Record<string, unknown>
  ): Promise<import('../ecosystem/types').EcoIpcResult<Record<string, unknown>>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemRecordDailyCheckin) {
      return window.electronAPI.ecosystemRecordDailyCheckin(input);
    }
    return ECO_UNAVAILABLE;
  },
  getLifeHealthDashboard: async (
    referenceDateKey?: string
  ): Promise<import('../ecosystem/types').EcoIpcResult<Record<string, unknown>>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemGetLifeHealthDashboard) {
      return window.electronAPI.ecosystemGetLifeHealthDashboard(referenceDateKey);
    }
    return ECO_UNAVAILABLE;
  },
  getWeeklyMentorLetter: async (
    referenceDateKey?: string
  ): Promise<import('../ecosystem/types').EcoIpcResult<Record<string, unknown>>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemGetWeeklyMentorLetter) {
      return window.electronAPI.ecosystemGetWeeklyMentorLetter(referenceDateKey);
    }
    return ECO_UNAVAILABLE;
  },
  getSocialGrowthSummary: async (
    params?: Record<string, unknown>
  ): Promise<import('../ecosystem/types').EcoIpcResult<Record<string, unknown>>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemGetSocialGrowthSummary) {
      return window.electronAPI.ecosystemGetSocialGrowthSummary(params);
    }
    return ECO_UNAVAILABLE;
  },
  setChannelAutonomyPolicy: async (params: {
    channelId: string;
    policy: import('../ecosystem/types').AutonomyPolicy;
    verifiedAccount?: boolean;
  }): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/types').EcoSocialChannel>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemSetChannelAutonomyPolicy) {
      return window.electronAPI.ecosystemSetChannelAutonomyPolicy(params);
    }
    return ECO_UNAVAILABLE;
  },
  syncLifeMetricsFiles: async (): Promise<
    import('../ecosystem/types').EcoIpcResult<{
      scannedDirs: number;
      filesFound: number;
      channelsSynced: number;
      snapshotsUpserted: number;
      contentItemsUpserted: number;
      healthDaysSynced: number;
      workoutsUpserted: number;
      skipped: number;
      errors: Array<{ filePath: string; error: string }>;
      syncedAt: number;
    }>
  > => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemSyncLifeMetricsFiles) {
      return window.electronAPI.ecosystemSyncLifeMetricsFiles();
    }
    return ECO_UNAVAILABLE;
  },
  getAppDevSummaries: async (
    productId?: string
  ): Promise<import('../ecosystem/types').EcoIpcResult<Record<string, unknown>[]>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemGetAppDevSummaries) {
      return window.electronAPI.ecosystemGetAppDevSummaries(productId);
    }
    return { success: true, data: [] };
  },
  recordLaunchCheck: async (
    input: Record<string, unknown>
  ): Promise<import('../ecosystem/types').EcoIpcResult<Record<string, unknown>>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemRecordLaunchCheck) {
      return window.electronAPI.ecosystemRecordLaunchCheck(input);
    }
    return ECO_UNAVAILABLE;
  },
  readLocalGitRepoSummary: async (params: {
    repoPath: string;
    limit?: number;
  }): Promise<import('../ecosystem/types').EcoIpcResult<Record<string, unknown>>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemReadLocalGitRepoSummary) {
      return window.electronAPI.ecosystemReadLocalGitRepoSummary(params);
    }
    return ECO_UNAVAILABLE;
  },
  getRoiAnalytics: async (
    params?: Record<string, unknown>
  ): Promise<import('../ecosystem/types').EcoIpcResult<Record<string, unknown>>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemGetRoiAnalytics) {
      return window.electronAPI.ecosystemGetRoiAnalytics(params);
    }
    return ECO_UNAVAILABLE;
  },
  getFreelancePipelineSummary: async (): Promise<
    import('../ecosystem/types').EcoIpcResult<Record<string, unknown>>
  > => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemGetFreelancePipelineSummary) {
      return window.electronAPI.ecosystemGetFreelancePipelineSummary();
    }
    return ECO_UNAVAILABLE;
  },
  draftFreelanceProposal: async (
    input: Record<string, unknown>
  ): Promise<import('../ecosystem/types').EcoIpcResult<Record<string, unknown>>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemDraftFreelanceProposal) {
      return window.electronAPI.ecosystemDraftFreelanceProposal(input);
    }
    return ECO_UNAVAILABLE;
  },
  markProposalCopied: async (
    proposalId: string
  ): Promise<import('../ecosystem/types').EcoIpcResult<Record<string, unknown>>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemMarkProposalCopied) {
      return window.electronAPI.ecosystemMarkProposalCopied(proposalId);
    }
    return ECO_UNAVAILABLE;
  },
  markProposalSubmittedByHuman: async (params: {
    proposalId: string;
    confirmedByHuman: boolean;
  }): Promise<import('../ecosystem/types').EcoIpcResult<Record<string, unknown>>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemMarkProposalSubmittedByHuman) {
      return window.electronAPI.ecosystemMarkProposalSubmittedByHuman(params);
    }
    return ECO_UNAVAILABLE;
  },
  listConnectorStatuses: async (): Promise<import('../ecosystem/types').EcoIpcResult<Record<string, unknown>>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemListConnectorStatuses) {
      return window.electronAPI.ecosystemListConnectorStatuses();
    }
    return ECO_UNAVAILABLE;
  },
  syncGoogleSheetBinding: async (
    bindingId: string
  ): Promise<import('../ecosystem/types').EcoIpcResult<Record<string, unknown>>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemSyncGoogleSheetBinding) {
      return window.electronAPI.ecosystemSyncGoogleSheetBinding(bindingId);
    }
    return ECO_UNAVAILABLE;
  },
  previewSheetRows: async (
    spreadsheetId: string,
    range?: string
  ): Promise<import('../ecosystem/types').EcoIpcResult<Record<string, unknown>>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemPreviewSheetRows) {
      return window.electronAPI.ecosystemPreviewSheetRows({ spreadsheetId, range });
    }
    return ECO_UNAVAILABLE;
  },
  createSheetTemplate: async (
    templateKind: 'workouts_v2' | 'habits_v1' | 'daily_activity_v1' | 'mobile_tasks_v1',
    folderId?: string | null
  ): Promise<import('../ecosystem/types').EcoIpcResult<Record<string, unknown>>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemCreateSheetTemplate) {
      return window.electronAPI.ecosystemCreateSheetTemplate({ templateKind, folderId });
    }
    return ECO_UNAVAILABLE;
  },
  getTailscaleHttpsStatus: async (): Promise<import('../ecosystem/types').EcoIpcResult<Record<string, unknown>>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemGetTailscaleHttpsStatus) {
      return window.electronAPI.ecosystemGetTailscaleHttpsStatus();
    }
    return ECO_UNAVAILABLE;
  },
  enableTailscaleHttps: async (
    localPort?: number
  ): Promise<import('../ecosystem/types').EcoIpcResult<Record<string, unknown>>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemEnableTailscaleHttps) {
      return window.electronAPI.ecosystemEnableTailscaleHttps(localPort);
    }
    return ECO_UNAVAILABLE;
  },
  disableTailscaleHttps: async (): Promise<import('../ecosystem/types').EcoIpcResult<Record<string, unknown>>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemDisableTailscaleHttps) {
      return window.electronAPI.ecosystemDisableTailscaleHttps();
    }
    return ECO_UNAVAILABLE;
  },
  createQrPairingCode: async (
    scopes?: string[]
  ): Promise<import('../ecosystem/types').EcoIpcResult<Record<string, unknown>>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemCreateQrPairingCode) {
      return window.electronAPI.ecosystemCreateQrPairingCode({ scopes });
    }
    return ECO_UNAVAILABLE;
  },
  getLiveSubsystemHealth: async (): Promise<import('../ecosystem/types').EcoIpcResult<Record<string, unknown>>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemGetLiveSubsystemHealth) {
      return window.electronAPI.ecosystemGetLiveSubsystemHealth();
    }
    return ECO_UNAVAILABLE;
  },
  listCostLedgerEntries: async (
    limit?: number
  ): Promise<import('../ecosystem/types').EcoIpcResult<Array<Record<string, unknown>>>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemListCostLedgerEntries) {
      return window.electronAPI.ecosystemListCostLedgerEntries(limit);
    }
    return { success: true, data: [] };
  },
  listCostRuns: async (
    limit?: number
  ): Promise<import('../ecosystem/types').EcoIpcResult<Array<Record<string, unknown>>>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemListCostRuns) {
      return window.electronAPI.ecosystemListCostRuns(limit);
    }
    return { success: true, data: [] };
  },
  listOrgTasks: async (params?: {
    horizon?: 'today' | 'week' | 'month' | 'year_2027' | 'all';
    limit?: number;
  }): Promise<import('../ecosystem/types').EcoIpcResult<Array<Record<string, unknown>>>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemListOrgTasks) {
      return window.electronAPI.ecosystemListOrgTasks(params);
    }
    return { success: true, data: [] };
  },
  getEntityNameMaps: async (): Promise<
    import('../ecosystem/types').EcoIpcResult<{
      departments: Record<string, string>;
      goals: Record<string, string>;
    }>
  > => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemGetEntityNameMaps) {
      return window.electronAPI.ecosystemGetEntityNameMaps();
    }
    return { success: true, data: { departments: {}, goals: {} } };
  },
  getOnboardingState: async (
    legacyHint?: import('../ecosystem/onboardingTypes').LegacyOnboardingHint | null
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/onboardingTypes').OnboardingSnapshot>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemGetOnboardingState) {
      return window.electronAPI.ecosystemGetOnboardingState(legacyHint);
    }
    return ECO_UNAVAILABLE;
  },
  saveOnboardingState: async (
    patch: import('../ecosystem/onboardingTypes').OnboardingStatePatch
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/onboardingTypes').OnboardingSnapshot>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemSaveOnboardingState) {
      return window.electronAPI.ecosystemSaveOnboardingState(patch);
    }
    return ECO_UNAVAILABLE;
  },
  resetOnboardingState: async (
    options?: import('../ecosystem/onboardingTypes').OnboardingResetOptions
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../ecosystem/onboardingTypes').OnboardingSnapshot>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemResetOnboardingState) {
      return window.electronAPI.ecosystemResetOnboardingState(options);
    }
    return ECO_UNAVAILABLE;
  },
  saveConnectorCredential: async (
    input: import('../ecosystem/onboardingTypes').SaveConnectorCredentialInput
  ): Promise<
    import('../ecosystem/types').EcoIpcResult<import('../ecosystem/onboardingTypes').ConnectorCredentialSummary>
  > => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemSaveConnectorCredential) {
      return window.electronAPI.ecosystemSaveConnectorCredential(input);
    }
    return ECO_UNAVAILABLE;
  },
  deleteConnectorCredential: async (id: string): Promise<import('../ecosystem/types').EcoIpcResult<boolean>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemDeleteConnectorCredential) {
      return window.electronAPI.ecosystemDeleteConnectorCredential(id);
    }
    return ECO_UNAVAILABLE;
  },
  connectGoogleWorkspace: async (
    input: import('../ecosystem/onboardingTypes').ConnectGoogleWorkspaceInput
  ): Promise<
    import('../ecosystem/types').EcoIpcResult<import('../ecosystem/onboardingTypes').ConnectGoogleWorkspaceResult>
  > => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemConnectGoogleWorkspace) {
      return window.electronAPI.ecosystemConnectGoogleWorkspace(input);
    }
    return ECO_UNAVAILABLE;
  },
  getDailyPersonalDigest: async (
    dateKey?: string
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../triage/types').EcoDailyPersonalDigest | null>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemGetDailyPersonalDigest) {
      return window.electronAPI.ecosystemGetDailyPersonalDigest(dateKey);
    }
    return ECO_UNAVAILABLE;
  },
  refreshDailyPersonalDigest: async (
    dateKey?: string
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../triage/types').EcoDailyPersonalDigest>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemRefreshDailyPersonalDigest) {
      return window.electronAPI.ecosystemRefreshDailyPersonalDigest(dateKey);
    }
    return ECO_UNAVAILABLE;
  },
  listConnectedAccounts: async (filter?: {
    domain?: import('../triage/types').PersonalAccountDomain;
    channel?: import('../triage/types').PersonalAccountChannel;
    enabledOnly?: boolean;
  }): Promise<import('../ecosystem/types').EcoIpcResult<import('../triage/types').EcoConnectedAccount[]>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemListConnectedAccounts) {
      return window.electronAPI.ecosystemListConnectedAccounts(filter);
    }
    return ECO_UNAVAILABLE;
  },
  listInboxEvents: async (filter?: {
    accountId?: string;
    channel?: import('../triage/types').TriageChannel;
    dateKey?: string;
    category?: import('../triage/types').TriageCategory;
    unreadOnly?: boolean;
    limit?: number;
  }): Promise<import('../ecosystem/types').EcoIpcResult<import('../triage/types').EcoInboxEvent[]>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemListInboxEvents) {
      return window.electronAPI.ecosystemListInboxEvents(filter);
    }
    return ECO_UNAVAILABLE;
  },
  recordInboxFeedback: async (
    eventId: string,
    category: Exclude<import('../triage/types').TriageCategory, 'pending'>
  ): Promise<import('../ecosystem/types').EcoIpcResult<boolean>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemRecordInboxFeedback) {
      return window.electronAPI.ecosystemRecordInboxFeedback({ eventId, category });
    }
    return ECO_UNAVAILABLE;
  },
  syncConnectedAccount: async (
    accountId: string
  ): Promise<
    import('../ecosystem/types').EcoIpcResult<{
      accountId: string;
      ingestedCount: number;
      dedupedCount: number;
      sourceStatus: string;
      lastError: string | null;
    }>
  > => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemSyncConnectedAccount) {
      return window.electronAPI.ecosystemSyncConnectedAccount(accountId);
    }
    return ECO_UNAVAILABLE;
  },
  setConnectedAccountEnabled: async (
    accountId: string,
    enabled: boolean
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../triage/types').EcoConnectedAccount | null>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemSetConnectedAccountEnabled) {
      return window.electronAPI.ecosystemSetConnectedAccountEnabled({ accountId, enabled });
    }
    return ECO_UNAVAILABLE;
  },
  removeConnectedAccount: async (
    accountId: string
  ): Promise<import('../ecosystem/types').EcoIpcResult<{ removed: boolean }>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemRemoveConnectedAccount) {
      return window.electronAPI.ecosystemRemoveConnectedAccount(accountId);
    }
    return ECO_UNAVAILABLE;
  },
  connectImapAccount: async (
    input: import('../triage/types').ConnectImapAccountInput
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../triage/types').EcoConnectedAccount>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemConnectImapAccount) {
      return window.electronAPI.ecosystemConnectImapAccount(input);
    }
    return ECO_UNAVAILABLE;
  },
  connectOutlookAccount: async (
    input?: import('../triage/types').ConnectOutlookAccountInput
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../triage/types').EcoConnectedAccount>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemConnectOutlookAccount) {
      return window.electronAPI.ecosystemConnectOutlookAccount(input);
    }
    return ECO_UNAVAILABLE;
  },
  connectFacebookPageAccount: async (
    input: import('../triage/types').ConnectFacebookPageInput
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../triage/types').EcoConnectedAccount>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemConnectFacebookPageAccount) {
      return window.electronAPI.ecosystemConnectFacebookPageAccount(input);
    }
    return ECO_UNAVAILABLE;
  },
  connectInstagramAccount: async (
    input: import('../triage/types').ConnectInstagramAccountInput
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../triage/types').EcoConnectedAccount>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemConnectInstagramAccount) {
      return window.electronAPI.ecosystemConnectInstagramAccount(input);
    }
    return ECO_UNAVAILABLE;
  },
  connectHealthAccount: async (
    input: import('../triage/types').ConnectHealthAccountInput
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../triage/types').EcoConnectedAccount>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.ecosystemConnectHealthAccount) {
      return window.electronAPI.ecosystemConnectHealthAccount(input);
    }
    return ECO_UNAVAILABLE;
  },
};

export const costs = {
  querySummary: async (
    query?: import('../costs/types').CostSummaryQuery
  ): Promise<import('../ecosystem/types').EcoIpcResult<import('../costs/types').CostSummaryResult>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.costQuerySummary) {
      return window.electronAPI.costQuerySummary(query);
    }
    return ECO_UNAVAILABLE;
  },
  recordUsage: async (payload: {
    entry: import('../costs/types').UsageLedgerEntry;
    run?: Partial<import('../costs/types').RunRecord>;
  }): Promise<import('../ecosystem/types').EcoIpcResult<import('../costs/types').UsageLedgerEntry>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.costRecordUsage) {
      return window.electronAPI.costRecordUsage(payload);
    }
    return ECO_UNAVAILABLE;
  },
};

const TRIAGE_UNAVAILABLE = { success: false as const, error: 'Triage IPC bridge unavailable' };

export const triage = {
  listOutbox: async (
    filter?: import('../triage/ipcContract').TriageListOutboxFilter
  ): Promise<
    import('../triage/ipcContract').TriageIpcResult<import('../triage/ipcContract').TriageApprovalQueueItem[]>
  > => {
    if (typeof window !== 'undefined' && window.electronAPI?.triageListOutbox) {
      return window.electronAPI.triageListOutbox(filter);
    }
    return { success: true, data: [] };
  },
  draftReply: async (
    req: import('../triage/ipcContract').TriageDraftRequest
  ): Promise<import('../triage/ipcContract').TriageIpcResult<Record<string, unknown>>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.triageDraftReply) {
      return window.electronAPI.triageDraftReply(req);
    }
    return TRIAGE_UNAVAILABLE;
  },
  approveOutbox: async (
    req: import('../triage/ipcContract').TriageApproveRequest
  ): Promise<import('../triage/ipcContract').TriageIpcResult<Record<string, unknown>>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.triageApproveOutbox) {
      return window.electronAPI.triageApproveOutbox(req);
    }
    return TRIAGE_UNAVAILABLE;
  },
  editAndApproveOutbox: async (
    req: import('../triage/ipcContract').TriageEditAndApproveRequest
  ): Promise<import('../triage/ipcContract').TriageIpcResult<Record<string, unknown>>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.triageEditAndApproveOutbox) {
      return window.electronAPI.triageEditAndApproveOutbox(req);
    }
    return TRIAGE_UNAVAILABLE;
  },
  rejectOutbox: async (
    req: import('../triage/ipcContract').TriageRejectRequest
  ): Promise<import('../triage/ipcContract').TriageIpcResult<Record<string, unknown>>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.triageRejectOutbox) {
      return window.electronAPI.triageRejectOutbox(req);
    }
    return TRIAGE_UNAVAILABLE;
  },
  cancelOutboxInGrace: async (
    outboxId: string
  ): Promise<import('../triage/ipcContract').TriageIpcResult<Record<string, unknown>>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.triageCancelOutboxInGrace) {
      return window.electronAPI.triageCancelOutboxInGrace(outboxId);
    }
    return TRIAGE_UNAVAILABLE;
  },
  dispatchOutbox: async (
    outboxId: string
  ): Promise<import('../triage/ipcContract').TriageIpcResult<import('../triage/ipcContract').TriageDispatchResult>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.triageDispatchOutbox) {
      return window.electronAPI.triageDispatchOutbox(outboxId);
    }
    return TRIAGE_UNAVAILABLE;
  },
  getKillSwitchState: async (): Promise<
    import('../triage/ipcContract').TriageIpcResult<import('../triage/ipcContract').TriageKillSwitchSnapshot>
  > => {
    if (typeof window !== 'undefined' && window.electronAPI?.triageGetKillSwitchState) {
      return window.electronAPI.triageGetKillSwitchState();
    }
    return TRIAGE_UNAVAILABLE;
  },
  setAutoReplyKillSwitch: async (
    input: import('../triage/ipcContract').TriageSetAutoReplyKillSwitchInput
  ): Promise<
    import('../triage/ipcContract').TriageIpcResult<import('../triage/ipcContract').TriageKillSwitchSnapshot>
  > => {
    if (typeof window !== 'undefined' && window.electronAPI?.triageSetAutoReplyKillSwitch) {
      return window.electronAPI.triageSetAutoReplyKillSwitch(input);
    }
    return TRIAGE_UNAVAILABLE;
  },
  setAccountAutonomy: async (
    input: import('../triage/ipcContract').TriageSetAccountAutonomyInput
  ): Promise<
    import('../triage/ipcContract').TriageIpcResult<import('../triage/ipcContract').TriageKillSwitchSnapshot>
  > => {
    if (typeof window !== 'undefined' && window.electronAPI?.triageSetAccountAutonomy) {
      return window.electronAPI.triageSetAccountAutonomy(input);
    }
    return TRIAGE_UNAVAILABLE;
  },
  listPolicyRules: async (
    filter?: import('../triage/ipcContract').TriagePolicyRuleFilter
  ): Promise<import('../triage/ipcContract').TriageIpcResult<import('../triage/types').TriagePolicyRule[]>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.triageListPolicyRules) {
      return window.electronAPI.triageListPolicyRules(filter);
    }
    return { success: true, data: [] };
  },
  upsertPolicyRule: async (
    input: import('../triage/ipcContract').TriageUpsertPolicyRuleInput
  ): Promise<import('../triage/ipcContract').TriageIpcResult<import('../triage/types').TriagePolicyRule>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.triageUpsertPolicyRule) {
      return window.electronAPI.triageUpsertPolicyRule(input);
    }
    return TRIAGE_UNAVAILABLE;
  },
  listAuditLog: async (
    filter?: import('../triage/ipcContract').TriageListAuditFilter
  ): Promise<import('../triage/ipcContract').TriageIpcResult<import('../triage/types').TriageAuditRecord[]>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.triageListAuditLog) {
      return window.electronAPI.triageListAuditLog(filter);
    }
    return { success: true, data: [] };
  },
  createBrowserApproval: async (
    req: import('../triage/ipcContract').TriageCreateBrowserApprovalRequest
  ): Promise<
    import('../triage/ipcContract').TriageIpcResult<import('../triage/ipcContract').TriageCreateBrowserApprovalResult>
  > => {
    if (typeof window !== 'undefined' && window.electronAPI?.triageCreateBrowserApproval) {
      return window.electronAPI.triageCreateBrowserApproval(req);
    }
    return TRIAGE_UNAVAILABLE;
  },
  onOutboxChanged: (
    callback: (payload: import('../triage/ipcContract').TriageOutboxChangedPayload) => void
  ): (() => void) => {
    if (typeof window !== 'undefined' && window.electronAPI?.onTriageOutboxChanged) {
      return window.electronAPI.onTriageOutboxChanged(callback);
    }
    return () => {};
  },
};

const ORG_CARD_WINDOW_UNAVAILABLE = {
  success: false as const,
  error: 'Pop-out card windows are only available in the AionUi Desktop app.',
};

export const orgCardWindow = {
  open: async (
    input: import('../lifeos/orgCardWindowTypes').OpenOrgCardWindowInput
  ): Promise<
    import('../lifeos/orgCardWindowTypes').OrgCardWindowIpcResult<
      import('../lifeos/orgCardWindowTypes').OrgCardWindowInfo
    >
  > => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgCardWindowOpen) {
      return window.electronAPI.orgCardWindowOpen(input);
    }
    return ORG_CARD_WINDOW_UNAVAILABLE;
  },
  action: async (
    cardKey: string,
    action: import('../lifeos/orgCardWindowTypes').OrgCardWindowAction
  ): Promise<
    import('../lifeos/orgCardWindowTypes').OrgCardWindowIpcResult<
      import('../lifeos/orgCardWindowTypes').OrgCardWindowInfo | null
    >
  > => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgCardWindowAction) {
      return window.electronAPI.orgCardWindowAction({ cardKey, action });
    }
    return ORG_CARD_WINDOW_UNAVAILABLE;
  },
  list: async (): Promise<
    import('../lifeos/orgCardWindowTypes').OrgCardWindowIpcResult<
      import('../lifeos/orgCardWindowTypes').OrgCardWindowInfo[]
    >
  > => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgCardWindowList) {
      return window.electronAPI.orgCardWindowList();
    }
    return { success: true, data: [] };
  },
  get: async (
    cardKey: string
  ): Promise<
    import('../lifeos/orgCardWindowTypes').OrgCardWindowIpcResult<
      import('../lifeos/orgCardWindowTypes').OrgCardWindowInfo | null
    >
  > => {
    if (typeof window !== 'undefined' && window.electronAPI?.orgCardWindowGet) {
      return window.electronAPI.orgCardWindowGet(cardKey);
    }
    return { success: true, data: null };
  },
  onStateChanged: (
    callback: (payload: import('../lifeos/orgCardWindowTypes').OrgCardWindowStateEvent) => void
  ): (() => void) => {
    if (typeof window !== 'undefined' && window.electronAPI?.onOrgCardWindowStateChanged) {
      return window.electronAPI.onOrgCardWindowStateChanged(callback);
    }
    return () => {};
  },
  onDockNavigate: (
    callback: (payload: import('../lifeos/orgCardWindowTypes').OrgCardWindowDockNavigatePayload) => void
  ): (() => void) => {
    if (typeof window !== 'undefined' && window.electronAPI?.onOrgCardWindowDockNavigate) {
      return window.electronAPI.onOrgCardWindowDockNavigate(callback);
    }
    return () => {};
  },
};

const EMAIL_ROUTING_FALLBACK_URL = 'http://127.0.0.1:18421';

export const emailRouting = {
  getState: async (params?: {
    refresh?: boolean;
  }): Promise<
    import('../emailRouting/types').EmailRoutingIpcResult<import('../emailRouting/types').EmailRoutingState>
  > => {
    if (typeof window !== 'undefined' && window.electronAPI?.emailRoutingGetState) {
      return window.electronAPI.emailRoutingGetState(params);
    }
    try {
      const res = await fetch(`${EMAIL_ROUTING_FALLBACK_URL}/api/state${params?.refresh ? '?refresh=1' : ''}`);
      if (res.ok) {
        const data = await res.json();
        return {
          success: true,
          data: {
            mailcraft_connected: Boolean(data.mailcraft_connected),
            mailcraft_error: data.mailcraft_error ?? null,
            accounts: Array.isArray(data.accounts) ? data.accounts : [],
            configured_accounts: Array.isArray(data.configured_accounts)
              ? data.configured_accounts
              : ['rahulsaroh007@gmail.com', 'rahulsaroh@yahoo.com'],
            emails: Array.isArray(data.emails) ? data.emails : [],
            rules: Array.isArray(data.rules) ? data.rules : [],
          },
        };
      }
    } catch {}
    return {
      success: false,
      error: 'Restart Shiraj Agent once to activate the native Email Routing bridge (or run Open-Routing-Card.cmd).',
    };
  },
  saveRule: async (
    input: import('../emailRouting/types').SaveEmailRoutingRuleInput
  ): Promise<
    import('../emailRouting/types').EmailRoutingIpcResult<import('../emailRouting/types').EmailRoutingRule>
  > => {
    if (typeof window !== 'undefined' && window.electronAPI?.emailRoutingSaveRule) {
      return window.electronAPI.emailRoutingSaveRule(input);
    }
    try {
      const res = await fetch(`${EMAIL_ROUTING_FALLBACK_URL}/api/rules`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      const data = await res.json();
      if (res.ok && data.rule) return { success: true, data: data.rule };
      return { success: false, error: data.error || 'Failed to save rule.' };
    } catch {}
    return { success: false, error: 'Restart Shiraj Agent once to activate the native Email Routing bridge.' };
  },
  deleteRule: async (
    ruleId: string
  ): Promise<import('../emailRouting/types').EmailRoutingIpcResult<{ deleted: string }>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.emailRoutingDeleteRule) {
      return window.electronAPI.emailRoutingDeleteRule(ruleId);
    }
    try {
      const res = await fetch(`${EMAIL_ROUTING_FALLBACK_URL}/api/rules/${encodeURIComponent(ruleId)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (res.ok) return { success: true, data: { deleted: ruleId } };
      return { success: false, error: data.error || 'Failed to delete rule.' };
    } catch {}
    return { success: false, error: 'Restart Shiraj Agent once to activate the native Email Routing bridge.' };
  },
  launchMailCraft: async (): Promise<import('../emailRouting/types').EmailRoutingIpcResult<{ launched: boolean }>> => {
    if (typeof window !== 'undefined' && window.electronAPI?.emailRoutingLaunchMailCraft) {
      return window.electronAPI.emailRoutingLaunchMailCraft();
    }
    return { success: false, error: 'Restart Shiraj Agent once to launch MailCraft directly from the app.' };
  },
};
