/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export type AppMode = 'workplace' | 'organization';
export type OrgScope = AppMode;

/**
 * Per-project approval policy (Codex-style), three levels:
 * - 'read_only' : file reads are free; every file edit and shell command asks.
 * - 'auto_edit' : in-folder file edits are free; shell commands ask. (default)
 * - 'full_auto' : in-folder shell is free; outside/destructive/system actions still ask.
 */
export type OrgApprovalPolicy = 'read_only' | 'auto_edit' | 'full_auto';

/**
 * Execution engine (CLI agent backend) used to run a member or project head as a real
 * coding agent. Chosen from the agent backends already available in Settings:
 * - 'settings'  : use the model configured in Settings (legacy default behavior).
 * - 'codex'     : OpenAI Codex CLI (ACP).
 * - 'claude'    : Claude Code (ACP).
 * - 'aionrs'    : built-in aionrs agent engine.
 */
export type OrgExecutionEngine = 'settings' | 'codex' | 'claude' | 'aionrs';

export type OrgNodeStatus =
  | 'working'
  | 'department_standby'
  | 'queued_next'
  | 'recently_finished'
  | 'idle'
  | 'dormant'
  | 'error';

export type OrgAgentRole =
  | 'ceo'
  | 'chief_of_staff'
  | 'department_head'
  | 'project_manager'
  | 'team_lead'
  | 'hr_coordinator'
  | 'specialist';

export interface OrgAgentModelConfig {
  providerId?: string;
  modelId: string;
  modelName?: string;
}

export type OrgMemberCliOverride = {
  assistantId?: string;
  backend?: string;
  model?: string;
  providerId?: string;
  modelName?: string;
  thoughtLevel?: string;
  sessionMode?: string;
};

export type OrgTeamCliOverrides = {
  leaderAssistantId?: string;
  leaderBackend?: string;
  leaderModel?: string;
  leaderProviderId?: string;
  leaderSessionMode?: string;
  byMemberId?: Record<string, OrgMemberCliOverride>;
  byMemberName?: Record<string, OrgMemberCliOverride>;
};

export interface OrgAgentMember {
  id: string;
  canonicalAgentId: string;
  name: string;
  role: OrgAgentRole | string;
  title?: string;
  icon?: string;
  assistant_backend?: string;
  assignedTeamIds: string[];
  /** Optional supervisor within the same team. Specialists default to the team lead. */
  reportsToMemberId?: string;
  lastActiveAt: number | null;
  status: OrgNodeStatus;
  busyInDepartmentId?: string | null;
  busyInDepartmentName?: string | null;
  /** Persistent local disk directory bound to this entity (if any). */
  workspacePath?: string | null;
  /** Specific AI model assigned to this agent */
  model?: OrgAgentModelConfig;
  /** Custom system prompt or instructions for this role */
  systemPrompt?: string;
  /** Professional skills and capabilities of this agent */
  skills?: string[];
  /** Backend slot ID in the backend team */
  backendSlotId?: string;
  /** Durable link to a real assistant in the global catalog. When set, delegation
   * runs this exact assistant (its instructions, model, and skills) instead of a
   * generic synthetic profile. Distinct from `id`/`canonicalAgentId` (teammate
   * identity) and `backendSlotId` (per-chat runtime slot identity). */
  linkedAssistantId?: string;
  /** Explicit CLI and model shared across this employee's assignments. */
  permanentCli?: OrgMemberCliOverride;
  /** Execution engine (CLI agent backend) used to run this member. Defaults to 'settings'. */
  executionEngine?: OrgExecutionEngine;
  /** Preferred permission / session mode for this teammate (e.g. 'default', 'auto_edit', 'yolo'). */
  sessionMode?: string;
  /** Department ID this member was hired into (for scope tracking). */
  departmentId?: string | null;
  /**
   * Provenance record for a hire copied from another teammate: which source member
   * and rule version the copy was taken from. The source's later edits never flow
   * back through this field — it is a record, not a link.
   */
  hiredFrom?: {
    memberId: string;
    name: string;
    teamId: string | null;
    ruleVersion: number | null;
    copiedAt: number;
  };
}

export interface OrgTeamNode {
  id: string;
  departmentId: string;
  /** Optional parent team ID for nested sub-teams (null/undefined = level 1 under department). */
  parentTeamId?: string | null;
  name: string;
  teamLeadAgent: OrgAgentMember;
  hrCoordinatorAgent?: OrgAgentMember | null;
  specialistMembers: OrgAgentMember[];
  /** Flat team membership (includes leads, HR and specialists). */
  members?: OrgAgentMember[];
  /** Nested child sub-teams (up to MAX_TEAM_DEPTH levels deep). */
  subTeams?: OrgTeamNode[];
  linkedProjectId?: string;
  linkedProjectName?: string;
  lastActiveAt: number | null;
  status: OrgNodeStatus;
  description?: string;
  /** Persistent local disk directory bound to this team. */
  workspacePath?: string | null;
  /** Additional folders available to the team in the same organization session. */
  workspacePaths?: string[];
  /** Underlying AionCore backend team ID (if backed by a real team) */
  backendTeamId?: string;
  /** Canonical GitHub/Git repository URL when this team is backed by a repository. */
  repoUrl?: string;
  /** Authorized local working checkout path for repository-backed teams. */
  checkoutPath?: string;
}

export interface OrgDepartmentNode {
  cliDefaults?: OrgTeamCliOverrides;
  id: string;
  name: string;
  icon?: string;
  color?: string;
  order?: number;
  parentDepartmentId: string | null;
  departmentCeoAgent: OrgAgentMember;
  /** Default project manager for this department (pmAgentId === pmAgent.id). */
  pmAgent?: OrgAgentMember;
  pmAgentId?: string;
  teams: OrgTeamNode[];
  subDepartmentIds?: string[];
  linkedProjects: Array<{ id: string; name: string; path?: string }>;
  cronSchedule?: { id: string; schedule: string; taskDirective: string; enabled: boolean };
  lastActiveAt: number | null;
  status: OrgNodeStatus;
  description?: string;
  /** Persistent local disk directory bound to this department. */
  workspacePath?: string | null;
  /** Former department folders kept for existing projects after an assignment-only change. */
  retainedWorkspacePaths?: string[];
  /** Underlying AionCore backend team ID when this department is opened in Parallel Team Mode. */
  backendTeamId?: string;
  createdAt?: number;
  updatedAt?: number;
}

export interface RootCEO {
  id: string;
  name: string;
  parentId: null;
  ceoAgent: OrgAgentMember;
  chiefOfStaffAgent?: OrgAgentMember;
  lastActiveAt: number | null;
  status: OrgNodeStatus;
  /** Persistent local disk directory bound to the root organization. */
  workspacePath?: string | null;
}

export interface OrgHierarchy {
  rootCeo: RootCEO;
  departments: OrgDepartmentNode[];
  lastUpdated: number;
}

export interface OrgProject {
  cliDefaults?: OrgTeamCliOverrides;
  id: string;
  name: string;
  departmentId: string;
  teamIds: string[];
  /** IDs of agents from the global member pool assigned to this project. */
  memberIds?: string[];
  /** Origin of each project membership. `memberIds` is derived from these sources. */
  memberSources?: Record<string, { direct?: boolean; teamIds?: string[] }>;
  goal?: string;
  description?: string;
  context?: {
    repos?: string[];
    skills?: string[];
    notes?: string;
    workspacePaths?: string[];
    /** Persisted per-project approval policy (mirrors OrgProject.approvalPolicy). */
    approvalPolicy?: OrgApprovalPolicy;
    /** Persisted per-project allowlist (mirrors OrgProject.allowlist). */
    allowlist?: string[];
    /** Persisted membership provenance (mirrors OrgProject.memberSources). */
    memberSources?: Record<string, { direct?: boolean; teamIds?: string[] }>;
  };
  /** All project folders available to the project agent. workspacePath remains the primary folder for legacy clients. */
  workspacePaths?: string[];
  status: 'active' | 'dormant' | 'done';
  path?: string;
  /** Persistent local disk directory bound to this project (canonical folder path). */
  workspacePath?: string | null;
  /** Underlying AionCore backend team ID (if backed by a real team) */
  backendTeamId?: string;
  leadAssistantId?: string;
  model?: OrgAgentModelConfig;
  /** App mode: 'workplace' or 'organization' - isolates data between modes */
  mode?: 'workplace' | 'organization';
  /** Per-project approval policy (Codex-style). Defaults to 'auto_edit'. */
  approvalPolicy?: OrgApprovalPolicy;
  /** Extra absolute folders (already validated within master root) the agent may additionally use. */
  allowlist?: string[];
  createdAt?: number;
  updatedAt?: number;
}

export interface OrgStorageBundle {
  hierarchy: OrgHierarchy;
  projects: OrgProject[];
  members: OrgAgentMember[];
  teams: OrgTeamNode[];
  cronJobs: OrgCronJob[];
  conversations?: OrgConversation[];
  activeScope?: OrgScope;
}

import type { ToolMessage } from '@/common/chat/normalizeToolCall';

export interface OrgCreatedEntityRef {
  type: 'department' | 'team' | 'project' | 'member';
  id: string;
  name: string;
  departmentId?: string;
}

export interface OrgConversationMessage {
  cliSwitch?: { from: string; to: string };
  /** Durable main-process delivery key for a submitted user turn. */
  mainRunKey?: string;
  /** Model chosen for this user turn on a pinned assistant. */
  assistantModel?: OrgAgentModelConfig;
  assistantThoughtLevel?: string;
  files?: import('@/common/types/chatFile').ChatFileRef[];
  id: string;
  sender: string;
  role: string;
  content: string;
  timestamp: number;
  createdEntities?: OrgCreatedEntityRef[];
  /** Captured tool calls and file-edit diffs rendered in the Antigravity/Claude activity view. */
  toolMessages?: ToolMessage[];
  /** Execution duration in milliseconds for the assistant turn. */
  durationMs?: number;
  /** Token usage reported or estimated for this assistant turn. */
  tokenUsage?: import('@/common/config/storage').TokenUsageData;
  /** Marks a /compact summary message as the anchor for subsequent fresh backend sessions. */
  isCompactionSummary?: boolean;
}

export interface OrgConversation {
  /** Native team runtime dedicated to this chat; messages remain in AionCore. */
  backendTeamId?: string;
  /** Permanent employee ID to runtime slot ID for this assignment. */
  assignmentSlots?: Record<string, string>;
  id: string;
  title: string;
  /** Chat belongs to exactly one project. */
  projectId?: string;
  /** Optional department for department-head threads. */
  departmentId?: string;
  /** Soft work-context link for Root CEO threads; never reclassifies the chat as a project chat. */
  linkedDepartmentId?: string;
  /** Soft work-context link to the project the CEO run is currently handling. */
  linkedProjectId?: string;
  /** Optional team that handled the chat. */
  teamId?: string;
  /** Optional agent that handled the chat. */
  agentId?: string;
  /** Underlying backend conversation ID for conversational continuity across turns. */
  backendConversationId?: string;
  /** Optional assistant/CLI override for this thread; falls back to the agent default. */
  assistantId?: string;
  /** Model selected for this thread’s pinned assistant. */
  assistantModel?: OrgAgentModelConfig;
  assistantThoughtLevel?: string;
  type: 'ceo_directive' | 'dept_handoff' | 'team_execution' | 'agent_direct';
  sourceNodeId: string;
  targetNodeId: string;
  targetAgentId?: string;
  targetRole?: OrgAgentRole | string;
  targetAgentName?: string;
  targetAgentModel?: OrgAgentModelConfig;
  timestamp: number;
  summary?: string;
  /** Latest turn token usage / context occupancy for this thread. */
  tokenUsage?: import('@/common/config/storage').TokenUsageData;
  /** Per-turn token usage map keyed by assistant message id. */
  turnsTokenUsage?: Record<string, import('@/common/config/storage').TokenUsageData>;
  /** Cumulative token usage across recorded turns in this thread. */
  cumulativeTokenUsage?: import('@/common/config/storage').TokenUsageData;
  /** Last reported model context window size in tokens. */
  contextLimit?: number;
  /** Cumulative estimated input tokens saved via warm-session context deduplication. */
  tokensSaved?: number;
  messages: OrgConversationMessage[];
  /** App mode: 'workplace' or 'organization' - isolates data between modes */
  mode?: 'workplace' | 'organization';
  createdAt?: number;
  updatedAt?: number;
}

export type OrgMissedRunPolicy = 'run-once-on-resume' | 'skip';

/**
 * Phase 2: Durable team-scoped data model types
 * Stable team identity, contracts, and run/dispatch tracking
 */

/** Persistent team record with stable team_id. */
export interface OrgTeam {
  id: string;
  name: string;
  departmentId: string;
  folder: string;
  headAgentId: string | null;
  memberIds: string[];
  createdAt: number;
  updatedAt: number;
}

/** Phase 7: Repository-backed team with attach-or-open semantics.
 * One persistent team per repository (URL only).
 * Branch/subpath not part of identity - tracked per-repo.
 * Checkout path is the designated authorized workspace for execution.
 * Roster/head/folder/checkout preserved on reattach.
 */
export interface OrgRepoTeam extends OrgTeam {
  repoUrl: string;
  branch: string; // stored but not part of identity
  subpath: string | null; // stored but not part of identity
  checkoutPath: string;
  lastSyncSha: string | null;
  lastSyncAt: number | null;
}

/** Team contract defining capabilities and terms. */
export interface OrgContract {
  id: string;
  teamId: string;
  capabilities: string[];
  terms: string;
  version: number;
  createdAt: number;
  updatedAt: number;
}

/** Task routing and execution tracking record. */
export type OrgRoutedRunStatus = 'pending' | 'running' | 'completed' | 'failed' | 'paused' | 'waiting';

export interface OrgRoutedRun {
  id: string;
  taskId: string;
  teamId: string;
  fromNodeId: string | null;
  toNodeId: string;
  status: OrgRoutedRunStatus;
  startedAt: number | null;
  endedAt: number | null;
  error: string | null;
  createdAt: number;
  updatedAt: number;
}

/** Individual dispatch record for a routed run. */
export type OrgRunDispatchStatus = 'queued' | 'started' | 'completed' | 'failed' | 'cancelled';

export interface OrgRunDispatch {
  id: string;
  runId: string;
  agentId: string;
  status: OrgRunDispatchStatus;
  dispatchedAt: number;
  startedAt: number | null;
  completedAt: number | null;
  error: string | null;
}

/**
 * Phase 3: Durable task/run tracking + cancellation + folder boundary
 * State machine, concurrency limits, cancellation, folder boundary enforcement
 */

/** Durable task run state machine. */
export type OrgTaskRunState = 'queued' | 'running' | 'blocked' | 'failed' | 'cancelled' | 'completed';

/** Concurrency slot assignment for team-level parallelism control. */
export interface OrgTaskConcurrencySlot {
  teamId: string;
  slot: number;
  taskId: string;
  assignedAt: number;
  releasedAt: number | null;
}

/** Task cancellation request. */
export interface OrgTaskCancellation {
  id: string;
  taskId: string;
  requestedBy: string;
  requestedAt: number;
  reason: string | null;
  processedAt: number | null;
}

/** Team folder boundary configuration. */
export interface OrgFolderBoundary {
  teamId: string;
  rootPath: string;
  allowSubfolders: boolean;
  createdAt: number;
  updatedAt: number;
}

/** Team concurrency configuration. */
export interface OrgTeamConcurrency {
  teamId: string;
  maxConcurrent: number;
  activeSlots: number;
  updatedAt: number;
}

/**
 * Phase 6/8: Team permanence + standalone Organization Projects migration
 * Teams as permanent home for folder/head/teammates/chats
 */

/** Project migration tracking. */
export type OrgProjectMigrationStatus = 'pending' | 'migrated' | 'verified' | 'failed';

export interface OrgProjectMigration {
  id: string;
  projectId: string;
  teamId: string | null;
  status: OrgProjectMigrationStatus;
  migratedAt: number | null;
  verifiedAt: number | null;
  error: string | null;
  migratedConversations: number;
  migratedDirectives: number;
}

/** Explicit reviewed decision for a conflicting/ambiguous project folder situation. */
export type OrgFolderReviewChoice = {
  /** Keep the project's own authorized folder as the team root (default behavior). */
  useProjectFolder?: boolean;
  /** Accept the team's existing boundary root as destination, without changing grants. */
  acceptExistingTeamRoot?: boolean;
};

/** Explicit project-to-team migration mapping. */
export interface OrgProjectMigrationMapping {
  id: string;
  projectId: string;
  teamId: string;
  preserveFolder: boolean;
  preserveChats: boolean;
  preserveTasks: boolean;
  preserveBackendLinks: boolean;
  createdAt: number;
  /** Source record id in project scope (durable traceability). */
  sourceRecordId?: string;
  /** Target record id in team scope (durable traceability). */
  targetRecordId?: string;
  /** Which record type this mapping row describes. */
  recordKind?: 'conversation' | 'directive' | 'folder';
}

/** Team-scoped conversation (team becomes chat home). */
export interface OrgTeamConversation {
  id: string;
  teamId: string;
  title: string;
  backendConversationId?: string;
  createdAt: number;
  updatedAt: number;
}

/** Team-scoped directive. */
export interface OrgTeamDirective {
  id: string;
  teamId: string;
  content: string;
  backendConversationId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface OrgCronJob {
  id: string;
  departmentId: string;
  projectId?: string;
  teamId?: string;
  backendJobId?: string;
  freshSession?: boolean;
  name: string;
  cronExpression: string;
  taskDirective: string;
  enabled: boolean;
  lastRunAt?: number;
  nextRunAt?: number;
  /** What to do when a run was missed while the app was closed. Default: run once on resume. */
  missedRunPolicy?: OrgMissedRunPolicy;
}

/**
 * Organization Directory ("org knowledge map").
 * A single authoritative document describing which department owns which folders,
 * which projects/members live there, and who to contact for a given topic. It is
 * generated from the live org graph, persisted as ORG_DIRECTORY.md, and injected
 * into agent prompts so work is routed instead of rediscovered by folder scans.
 */
export interface OrgDirectoryMemberEntry {
  id: string;
  name: string;
  role: string;
  title?: string;
  skills?: string[];
  workspacePath?: string | null;
  knowledgeRepos?: string[];
}

export interface OrgDirectoryTeamEntry {
  id: string;
  name: string;
  parentTeamId?: string | null;
  workspacePath?: string | null;
  workspacePaths?: string[];
  lead?: OrgDirectoryMemberEntry;
  members: OrgDirectoryMemberEntry[];
  subTeams?: OrgDirectoryTeamEntry[];
  description?: string;
}

export interface OrgDirectoryProjectEntry {
  id: string;
  name: string;
  workspacePath?: string | null;
  goal?: string;
  description?: string;
  memberIds?: string[];
  backendTeamId?: string;
  knowledgeRepos?: string[];
}

export interface OrgDirectoryDepartmentEntry {
  id: string;
  name: string;
  description?: string;
  workspacePath?: string | null;
  head?: OrgDirectoryMemberEntry;
  projectManager?: OrgDirectoryMemberEntry;
  teams: OrgDirectoryTeamEntry[];
  projects: OrgDirectoryProjectEntry[];
  members: OrgDirectoryMemberEntry[];
}

export interface OrgDirectoryDoc {
  rootWorkspace?: string | null;
  rootCeo?: OrgDirectoryMemberEntry;
  chiefOfStaff?: OrgDirectoryMemberEntry;
  departments: OrgDirectoryDepartmentEntry[];
  sharedMembers: OrgDirectoryMemberEntry[];
  generatedAt: number;
}

export interface OrgDirectoryOwnerMatch {
  departmentId: string;
  departmentName: string;
  score: number;
  workspacePaths: string[];
  projectIds: string[];
  projectNames: string[];
  contactName?: string;
  contactRole?: string;
  contactId?: string;
  reasons: string[];
}

export interface OrgDelegationPayload {
  directiveId: string;
  fromNodeId: string;
  toNodeId: string;
  directive: string;
  projectId?: string;
  depth: number;
  priority?: 'low' | 'normal' | 'high' | 'urgent';
  contextSummary?: string;
}

export const MAX_DELEGATION_DEPTH = 6;
export const MAX_TEAM_DEPTH = 5;

export * from './orgTasks';

/** Read-only recovery for a renderer reloading during a desktop directive. */
export type OrgTurnSnapshot =
  | {
      status: 'running';
      seq: number;
      tools: import('@/common/adapter/ipcBridge').IResponseMessage[];
      thought: string;
      content: string;
      tokenUsage?: OrgConversationMessage['tokenUsage'];
      contextLimit?: number;
    }
  | {
      status: 'completed';
      summary: string;
      conversationId?: string;
      completedAt: number;
      tokenUsage?: OrgConversationMessage['tokenUsage'];
      contextLimit?: number;
    };
