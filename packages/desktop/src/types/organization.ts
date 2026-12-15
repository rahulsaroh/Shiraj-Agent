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
  /** Execution engine (CLI agent backend) used to run this member. Defaults to 'settings'. */
  executionEngine?: OrgExecutionEngine;
  /** Department ID this member was hired into (for scope tracking). */
  departmentId?: string | null;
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
}

export interface OrgDepartmentNode {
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
  messages: OrgConversationMessage[];
  /** App mode: 'workplace' or 'organization' - isolates data between modes */
  mode?: 'workplace' | 'organization';
  createdAt?: number;
  updatedAt?: number;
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
