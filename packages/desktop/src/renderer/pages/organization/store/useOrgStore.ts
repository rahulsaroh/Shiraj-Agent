/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { reportOrganizationError } from '@/renderer/components/chat/chatError';
import { useEffect, useCallback, useSyncExternalStore } from 'react';
import {
  MAX_TEAM_DEPTH,
  type OrgHierarchy,
  type OrgDepartmentNode,
  type OrgTeamNode,
  type OrgAgentMember,
  type OrgNodeStatus,
  type OrgProject,
  type OrgConversation,
  type OrgCronJob,
  type OrgScope,
  type OrgStorageBundle,
} from '@/types/organization';
import type { OrgCommandCenterTab } from '@/types/orgTasks';
import {
  createDefaultOrgHierarchy,
  createDefaultOrgProjects,
  createDefaultOrgConversations,
  createDefaultOrgCronJobs,
  applyOrgTemplate,
} from '../utils/defaultOrgSeed';
import {
  applyMergeDepartments,
  applyProjectMutation,
  applyProjectRemoval,
  applyTransferProject,
  applyTransferTeam,
  addProjectMemberSource,
  findTeamInHierarchy,
  findTeamInList,
  flattenTeams,
  insertSubTeamInTree,
  mapTeamsRecursive,
  normalizeOrgProject,
  reconcileProjectsWithHierarchy,
  removeProjectMemberSource,
  removeTeamFromTree,
  syncHierarchyProjectReferences,
  updateDepartmentInHierarchy,
  updateTeamInHierarchy,
} from '../utils/orgCoherence';
import { migrateOrgStorageV2, reconcileConversationsWithProjects, ORG_STORAGE_VERSION } from '../utils/orgMigration';
import { ipcBridge } from '@/common';
import type { TChatConversation } from '@/common/config/storage';
import { memberHandbook } from '@/common/adapter/ipcBridge';
import { assignedProjectTeam, hasProjectTeam, isRootCeoConversation, resolveOrgChatTarget } from '../utils/openOrgChat';
import { rebaseDepartmentPath, requestDepartmentFolder, validateOrgFolder } from '../utils/orgPathUtils';
import type { OrgChatTarget } from '../utils/agentTurn';
import i18next from 'i18next';
import { computeNextCronRunAt } from '@/common/org/orgCronRules';
import { getDockedConversationIds } from '../ecosystem/store/useDockedOrgChatStore';
import {
  getPinnedPrimaryPane,
  getSplitPanes,
  registerOrgRightPaneDetacher,
} from '@/renderer/pages/conversation/splitViewStore';
import {
  applyOrgTeamCliChanges,
  applyOrgTeamModels,
  attachRepoTeamHeadToBackendTeam,
  createProjectBackendTeam,
  createTeamChatBackend,
  type OrgTeamCliOverrides,
  syncDepartmentRoster,
  syncProjectRoster,
} from './orgBackendTeam';

const STORAGE_KEYS = {
  SCOPE: 'aionui:active-scope',
  HIERARCHY: 'aionui:org-hierarchy',
  PROJECTS: 'aionui:org-projects',
  MEMBERS: 'aionui:org-members',
  CONVERSATIONS: 'aionui:org-conversations',
  SELECTED_CONVERSATION: 'aionui:org-selected-conversation',
  OPEN_CONVERSATIONS_PREFIX: 'aionui:org-open-conversations',
  CRON_JOBS: 'aionui:org-cron-jobs',
  VERSION: 'aionui:org-storage-version',
  APPROVED_LINEUPS: 'aionui:org-approved-lineups',
  DEPARTMENT_MOVE: 'aionui:org-department-move',
  AGENT_TIMEOUT_SECONDS: 'aionui:org-agent-timeout-seconds',
  AUTO_APPROVE_PERMISSIONS: 'aionui:org-auto-approve-permissions',
  AUTO_RESUME_ON_ERROR: 'aionui:org-auto-resume-on-error',
};

let orgMutationQueue: Promise<unknown> = Promise.resolve();
const pendingTeamChats = new Map<string, Promise<void>>();

function enqueueOrgMutation<T>(mutation: () => Promise<T>): Promise<T> {
  const next = orgMutationQueue.then(mutation, mutation);
  orgMutationQueue = next.catch(() => {});
  return next;
}

function loadStored<T>(key: string, fallback: () => T): T {
  try {
    if (typeof localStorage === 'undefined') return fallback();
    const raw = localStorage.getItem(key);
    if (!raw) return fallback();
    return JSON.parse(raw) as T;
  } catch (e) {
    console.warn(`[useOrgStore] Failed to load key "${key}" from localStorage:`, e);
    return fallback();
  }
}

type SaveOrgDataOptions = {
  deletedIds?: string[];
  replaceAll?: boolean;
};

const pendingSavePromises = new Set<Promise<boolean>>();

async function saveStoredWithRetryOnce<T>(
  key: string,
  value: T,
  isRetry = false,
  options?: SaveOrgDataOptions
): Promise<boolean> {
  try {
    const serialized = JSON.stringify(value);
    // Phase R2 read model: SQLite (main) is the source of truth. Renderer
    // localStorage is a legacy import source only and is never written.
    const savePromise = options
      ? ipcBridge.org?.saveData?.(key, serialized, options)
      : ipcBridge.org?.saveData?.(key, serialized);
    if (savePromise) {
      const ok = await savePromise;
      if (ok === false) {
        if (!isRetry) {
          console.warn(`[useOrgStore] ipc saveData returned false for key "${key}", retrying once...`);
          return await saveStoredWithRetry(key, value, true, options);
        }
        console.warn(`[useOrgStore] Persistence warning: ipc saveData failed for key "${key}" after retry`);
        return false;
      }
    }
    return true;
  } catch (err) {
    if (!isRetry) {
      console.warn(`[useOrgStore] Failed to save key "${key}", retrying once:`, err);
      return await saveStoredWithRetry(key, value, true, options);
    }
    console.warn(`[useOrgStore] Persistence error: failed to save key "${key}":`, err);
    return false;
  }
}

async function saveStoredWithRetry<T>(
  key: string,
  value: T,
  isRetry = false,
  options?: SaveOrgDataOptions
): Promise<boolean> {
  const promise = saveStoredWithRetryOnce(key, value, isRetry, options);
  pendingSavePromises.add(promise);
  try {
    return await promise;
  } finally {
    pendingSavePromises.delete(promise);
  }
}

/** Wait for in-flight renderer saves so a durable refresh never reads stale SQLite state. */
async function drainPendingSaves(): Promise<void> {
  while (pendingSavePromises.size > 0) {
    await Promise.allSettled(pendingSavePromises);
  }
}

function saveStored<T>(key: string, value: T): void {
  void saveStoredWithRetry(key, value);
}

/**
 * True when running inside a dedicated Organization pop-out card window (`?popout=1`).
 * Pop-out windows are isolated card surfaces and must NEVER overwrite the main window's
 * persisted active scope, selected chat, or side-by-side pane layout.
 */
function isPopoutWindowContext(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    let raw = window.location?.search || '';
    if (!raw && window.location?.hash) {
      const qIdx = window.location.hash.indexOf('?');
      if (qIdx >= 0) raw = window.location.hash.slice(qIdx);
    }
    if (!raw) return false;
    const flag = new URLSearchParams(raw).get('popout');
    return flag === '1' || flag === 'true';
  } catch {
    return false;
  }
}

/**
 * Persists the open pane layout to the durable store and the legacy localStorage
 * record, mirroring how the active-scope selection is saved, so a reload can
 * restore the layout even while the legacy import path is still in use.
 */
function saveOpenConversations(scope: OrgScope, ids: string[]): void {
  if (isPopoutWindowContext()) return;
  const key = openConversationsKey(scope);
  saveStored(key, ids);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(key, JSON.stringify(ids));
    } catch {
      // Non-fatal: the durable save above is the source of truth.
    }
  }
}

/**
 * Persists the selected conversation to both the durable store and localStorage
 * so synchronous reload restore never reads a stale id and resurrects a closed pane.
 */
function saveSelectedConversation(id: string | null): void {
  if (isPopoutWindowContext()) return;
  saveStored(STORAGE_KEYS.SELECTED_CONVERSATION, id);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_KEYS.SELECTED_CONVERSATION, JSON.stringify(id));
    } catch {
      // Non-fatal: the durable save above is the source of truth.
    }
  }
}

/** Storage key for one scope's saved pane layout (layouts are per scope). */
function openConversationsKey(scope: OrgScope): string {
  return `${STORAGE_KEYS.OPEN_CONVERSATIONS_PREFIX}:${scope}`;
}

/**
 * Reads the saved pane layout for one scope. Returns null when the scope has no
 * saved layout (never persisted); an empty list means the user explicitly
 * closed every pane and must stay closed.
 */
function readStoredOpenConversations(scope: OrgScope): string[] | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(openConversationsKey(scope));
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    const ids: string[] = [];
    if (Array.isArray(parsed)) {
      for (const id of parsed) {
        if (typeof id === 'string' && !ids.includes(id)) ids.push(id);
      }
    }
    return ids;
  } catch {
    return null;
  }
}

/**
 * Reconciles a saved pane layout with the conversations actually available for
 * the scope: drops dead ids, dedupes, caps at 3 panes, and keeps the selected
 * chat among the visible panes.
 */
function reconcileOpenConversationIds(
  openIds: string[],
  scopeConversations: OrgConversation[],
  selectedId: string | null
): { openIds: string[]; selectedId: string | null } {
  const next: string[] = [];
  for (const id of openIds) {
    if (scopeConversations.some((chat) => chat.id === id) && !next.includes(id) && next.length < 3) next.push(id);
  }
  const selectedAlive = selectedId !== null && scopeConversations.some((chat) => chat.id === selectedId);
  if (selectedAlive && !next.includes(selectedId)) {
    if (next.length >= 3) {
      next[next.length - 1] = selectedId;
    } else {
      next.push(selectedId);
    }
  }
  if (next.length > 0) {
    const resolvedSelected = selectedAlive ? selectedId : next[next.length - 1];
    return { openIds: next, selectedId: resolvedSelected };
  }
  return { openIds: [], selectedId: null };
}

let conversationSaveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingConversationsToSave: OrgConversation[] | null = null;
const pendingDeletedConversationIds = new Set<string>();
let pendingReplaceAllConversations = false;

export async function flushPendingConversations(): Promise<boolean> {
  if (conversationSaveTimer) {
    clearTimeout(conversationSaveTimer);
    conversationSaveTimer = null;
  }
  if (pendingConversationsToSave) {
    const convs = pendingConversationsToSave;
    const deletedIds = Array.from(pendingDeletedConversationIds);
    const replaceAll = pendingReplaceAllConversations;
    pendingConversationsToSave = null;
    pendingDeletedConversationIds.clear();
    pendingReplaceAllConversations = false;
    const options: SaveOrgDataOptions | undefined =
      deletedIds.length > 0 || replaceAll
        ? { ...(deletedIds.length > 0 ? { deletedIds } : {}), ...(replaceAll ? { replaceAll: true } : {}) }
        : undefined;
    return saveStoredWithRetry(STORAGE_KEYS.CONVERSATIONS, convs, false, options);
  }
  return true;
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', flushPendingConversations);
  window.addEventListener('unload', flushPendingConversations);
}

let projectsByScope: Record<OrgScope, OrgProject[]> = {
  workplace: [],
  organization: [],
};

let conversationsByScope: Record<OrgScope, OrgConversation[]> = {
  workplace: [],
  organization: [],
};

let lastActiveConversationByScope: Record<OrgScope, string | null> = {
  workplace: null,
  organization: null,
};

const deletedProjectIds = new Set<string>();
const deletedConversationIds = new Set<string>();

function mergeProjects(local: OrgProject[], remote: OrgProject[]): { merged: OrgProject[]; hasChanges: boolean } {
  const map = new Map<string, OrgProject>();
  for (const p of local) {
    map.set(p.id, p);
  }
  let hasChanges = false;
  for (const r of remote) {
    if (deletedProjectIds.has(r.id)) continue;
    const existing = map.get(r.id);
    if (!existing) {
      map.set(r.id, r);
      hasChanges = true;
    } else {
      const remoteTime = r.updatedAt ?? 0;
      const localTime = existing.updatedAt ?? 0;
      if (remoteTime > localTime) {
        // Preserve local teamIds if remote has empty array
        const teamIds = r.teamIds?.length ? r.teamIds : existing.teamIds;
        map.set(r.id, { ...existing, ...r, teamIds });
        hasChanges = true;
      }
    }
  }
  return { merged: Array.from(map.values()), hasChanges };
}

function getConversationRecency(conv: OrgConversation): number {
  const lastMsgTs = conv.messages?.length ? (conv.messages[conv.messages.length - 1]?.timestamp ?? 0) : 0;
  return Math.max(conv.updatedAt ?? 0, conv.timestamp ?? 0, lastMsgTs);
}

function mergeConversations(
  local: OrgConversation[],
  remote: OrgConversation[]
): { merged: OrgConversation[]; hasChanges: boolean } {
  const map = new Map<string, OrgConversation>();
  for (const c of local) {
    if (deletedConversationIds.has(c.id)) continue;
    map.set(c.id, c);
  }
  let hasChanges = false;
  for (const r of remote) {
    if (deletedConversationIds.has(r.id)) continue;
    const existing = map.get(r.id);
    if (!existing) {
      map.set(r.id, r);
      hasChanges = true;
    } else {
      const remoteTime = getConversationRecency(r);
      const localTime = getConversationRecency(existing);
      const remoteMsgCount = r.messages?.length ?? 0;
      const localMsgCount = existing.messages?.length ?? 0;
      if (
        remoteMsgCount > localMsgCount ||
        (remoteTime > localTime && (remoteMsgCount >= localMsgCount || (r.updatedAt ?? 0) > localTime))
      ) {
        map.set(r.id, { ...existing, ...r });
        hasChanges = true;
      }
    }
  }
  return { merged: Array.from(map.values()), hasChanges };
}

function mergeDepartments(
  localDepts: OrgDepartmentNode[],
  remoteDepts: OrgDepartmentNode[]
): { merged: OrgDepartmentNode[]; hasChanges: boolean } {
  if (remoteDepts.length === 0) {
    return { merged: localDepts, hasChanges: false };
  }
  if (localDepts.length === 0) {
    return { merged: remoteDepts, hasChanges: true };
  }
  const map = new Map<string, OrgDepartmentNode>();
  for (const d of localDepts) {
    map.set(d.id, d);
  }
  let hasChanges = false;
  for (const rd of remoteDepts) {
    const existing = map.get(rd.id);
    if (!existing) {
      map.set(rd.id, rd);
      hasChanges = true;
    } else {
      const remoteTime = rd.updatedAt ?? rd.lastActiveAt ?? 0;
      const localTime = existing.updatedAt ?? existing.lastActiveAt ?? 0;
      if (remoteTime > localTime) {
        // Preserve teams if remote has fewer
        const teams = rd.teams?.length ? rd.teams : existing.teams;
        map.set(rd.id, { ...existing, ...rd, teams });
        hasChanges = true;
      }
    }
  }
  return { merged: Array.from(map.values()), hasChanges };
}

/**
 * Legacy organization records predate mode-scoped storage. Treat them as
 * Organization data so existing projects and their chat history remain
 * accessible after upgrading.
 */
function belongsToScope(item: { mode?: OrgScope }, scope: OrgScope): boolean {
  return item.mode === scope || (scope === 'organization' && item.mode === undefined);
}

export type ApprovedLineupRecord = {
  id: string;
  proposalId?: string;
  projectId?: string;
  usedAt?: number;
  lineup: unknown;
  approvedAt: number;
};

export type OrgQueuedTask = {
  id: string;
  departmentId: string;
  projectId?: string;
  teamId?: string;
  taskDirective: string;
  cronJobId?: string;
  orgTaskId?: string;
  freshSession?: boolean;
  createdAt: number;
};

/** Org/Workplace agent permission mode. `'all'` is the persisted legacy alias for `'yolo'`. */
export type AutoApprovePermissionsMode = 'plan' | 'off' | 'read_only' | 'yolo' | 'all';

type OrgStoreState = {
  activeScope: OrgScope;
  hierarchy: OrgHierarchy;
  projects: OrgProject[];
  organizationProjects: OrgProject[];
  members: OrgAgentMember[];
  conversations: OrgConversation[];
  organizationConversations: OrgConversation[];
  cronJobs: OrgCronJob[];
  approvedLineups: ApprovedLineupRecord[];
  autoApprovePermissions: AutoApprovePermissionsMode;
  orgAgentTimeoutSeconds: number;
  autoResumeOnError: boolean;
  nodeStatuses: Record<string, OrgNodeStatus>;
  hoveredCanonicalAgentId: string | null;
  selectedCanonicalAgentId: string | null;
  // Contextual drill-down selection (Sidebar <-> Canvas synchronization)
  selectedDepartmentId: string | null;
  selectedTeamId: string | null;
  selectedProjectId: string | null;
  focusedNodeId: string | null;
  orgViewMode: 'life' | 'home' | 'chat' | 'canvas' | 'split' | 'command_center';
  commandCenterTab: OrgCommandCenterTab;
  activeFilter: 'all' | 'active' | 'dormant' | 'shared';
  selectedConversationId: string | null;
  openConversationIds: string[];
  workingConversationIds: string[];
  openChatError: string | null;
  orgTaskQueue: OrgQueuedTask[];
  isProcessingOrgTaskQueue: boolean;
  /** True once initial async SQLite hydration has settled for this renderer window. */
  isHydrated: boolean;
};

function sanitizeHierarchyTransientStatuses(h: OrgHierarchy): OrgHierarchy {
  const sanitize = (status?: OrgNodeStatus): OrgNodeStatus | undefined => {
    if (status === 'working' || status === 'queued_next' || status === 'recently_finished') {
      return 'idle';
    }
    return status;
  };

  return {
    ...h,
    rootCeo: {
      ...h.rootCeo,
      status: sanitize(h.rootCeo.status),
      ceoAgent: {
        ...h.rootCeo.ceoAgent,
        status: sanitize(h.rootCeo.ceoAgent.status),
      },
    },
    departments: h.departments.map((dept) => ({
      ...dept,
      status: sanitize(dept.status),
      departmentCeoAgent: {
        ...dept.departmentCeoAgent,
        status: sanitize(dept.departmentCeoAgent.status),
      },
      teams: dept.teams.map((team) => ({
        ...team,
        status: sanitize(team.status),
        teamLeadAgent: {
          ...team.teamLeadAgent,
          status: sanitize(team.teamLeadAgent.status),
        },
        specialistMembers: team.specialistMembers.map((spec) => ({
          ...spec,
          status: sanitize(spec.status),
        })),
      })),
    })),
  };
}

function reconcileMembersWithHierarchy(
  hierarchy: OrgHierarchy,
  projects: OrgProject[],
  members: OrgAgentMember[]
): { hierarchy: OrgHierarchy; members: OrgAgentMember[]; modified: boolean } {
  let modified = false;
  const normalizeName = (name: string): string => (/^aion(\s*|-)?cli$/i.test(name.trim()) ? 'Shiraj CLI' : name);

  const updatedMembers = members.map((m) => {
    const renamed = normalizeName(m.name);
    if (renamed !== m.name) {
      modified = true;
      return { ...m, name: renamed };
    }
    return { ...m };
  });
  const nextDepartments = hierarchy.departments.map((dept) => {
    let deptModified = false;
    const nextTeams = mapTeamsRecursive(dept.teams, (team) => {
      let teamModified = false;
      let teamLeadAgent = team.teamLeadAgent;
      if (teamLeadAgent) {
        const renamed = normalizeName(teamLeadAgent.name);
        if (renamed !== teamLeadAgent.name) {
          teamLeadAgent = { ...teamLeadAgent, name: renamed };
          teamModified = true;
          modified = true;
        }
      }
      const currentSpecs = (team.specialistMembers || []).map((s) => {
        const renamed = normalizeName(s.name);
        if (renamed !== s.name) {
          teamModified = true;
          modified = true;
          return Object.assign(s, { name: renamed });
        }
        return s;
      });

      for (const m of updatedMembers) {
        const isAssignedToThisTeam = m.assignedTeamIds?.includes(team.id);
        const isAssignedViaProject = projects.some(
          (p) =>
            (p.teamIds?.includes(team.id) || (!p.teamIds?.length && p.departmentId === dept.id)) &&
            p.memberIds?.includes(m.id)
        );
        const isAssignedViaDept =
          !m.assignedTeamIds?.length && m.departmentId === dept.id && dept.teams[0]?.id === team.id;

        if (isAssignedToThisTeam || isAssignedViaProject || isAssignedViaDept) {
          const already = currentSpecs.some((s) => s.id === m.id || s.canonicalAgentId === m.canonicalAgentId);
          if (!already) {
            currentSpecs.push({
              ...m,
              assignedTeamIds: Array.from(new Set([...(m.assignedTeamIds || []), team.id])),
            });
            teamModified = true;
          }
          if (!m.assignedTeamIds?.includes(team.id)) {
            m.assignedTeamIds = Array.from(new Set([...(m.assignedTeamIds || []), team.id]));
            modified = true;
          }
        }
      }

      if (teamModified) {
        deptModified = true;
        return {
          ...team,
          teamLeadAgent,
          specialistMembers: currentSpecs,
          ...(team.members ? { members: currentSpecs } : {}),
        };
      }
      return team;
    });

    if (deptModified) {
      modified = true;
      return {
        ...dept,
        teams: nextTeams,
      };
    }
    return dept;
  });

  return {
    hierarchy: modified ? { ...hierarchy, departments: nextDepartments, lastUpdated: Date.now() } : hierarchy,
    members: updatedMembers,
    modified,
  };
}

function createInitialState(): OrgStoreState {
  const storedVersion = loadStored(STORAGE_KEYS.VERSION, () => 0);
  const useDefaults = storedVersion === 0;
  if (storedVersion > 0 && storedVersion < ORG_STORAGE_VERSION) {
    try {
      const backup = {
        version: storedVersion,
        hierarchy: localStorage.getItem(STORAGE_KEYS.HIERARCHY),
        projects: localStorage.getItem(STORAGE_KEYS.PROJECTS),
        conversations: localStorage.getItem(STORAGE_KEYS.CONVERSATIONS),
        cronJobs: localStorage.getItem(STORAGE_KEYS.CRON_JOBS),
        ts: Date.now(),
      };
      localStorage.setItem('aionui:org-backup-' + backup.ts, JSON.stringify(backup));
    } catch {}
  }
  let rawHierarchy = useDefaults
    ? createDefaultOrgHierarchy()
    : loadStored(STORAGE_KEYS.HIERARCHY, createDefaultOrgHierarchy);
  if (!rawHierarchy || !rawHierarchy.rootCeo) {
    rawHierarchy = createDefaultOrgHierarchy();
  }
  let rawProjects = useDefaults
    ? createDefaultOrgProjects()
    : loadStored(STORAGE_KEYS.PROJECTS, createDefaultOrgProjects);
  if (!rawProjects) {
    rawProjects = createDefaultOrgProjects();
  }
  let rawConversations = useDefaults
    ? createDefaultOrgConversations()
    : loadStored(STORAGE_KEYS.CONVERSATIONS, createDefaultOrgConversations);
  if (!rawConversations) {
    rawConversations = createDefaultOrgConversations();
  }
  // Prune dead empty conversations on initialization
  rawConversations = rawConversations.filter(
    (c) => Array.isArray(c.messages) && (c.backendTeamId || c.messages.length > 0)
  );
  const migration = migrateOrgStorageV2(rawHierarchy, rawProjects, rawConversations, storedVersion);
  const popoutBoot = isPopoutWindowContext();
  if (!popoutBoot && (useDefaults || migration.migrated)) {
    try {
      localStorage.setItem(STORAGE_KEYS.VERSION, String(ORG_STORAGE_VERSION));
      localStorage.setItem(STORAGE_KEYS.HIERARCHY, JSON.stringify(rawHierarchy));
      localStorage.setItem(STORAGE_KEYS.PROJECTS, JSON.stringify(rawProjects));
      localStorage.setItem(STORAGE_KEYS.CONVERSATIONS, JSON.stringify(rawConversations));
      localStorage.setItem(STORAGE_KEYS.CRON_JOBS, JSON.stringify([]));
    } catch {}
  }
  const reconciled = reconcileProjectsWithHierarchy(migration.hierarchy, migration.projects);
  let migratedConversations = migration.conversations;
  if (reconciled.rewrittenTeamIds.size > 0) {
    migratedConversations = migratedConversations.map((c) =>
      c.teamId && reconciled.rewrittenTeamIds.has(c.teamId)
        ? { ...c, teamId: reconciled.rewrittenTeamIds.get(c.teamId)! }
        : c
    );
  }
  const conversationReconciled = reconcileConversationsWithProjects(
    reconciled.hierarchy,
    reconciled.projects,
    migratedConversations
  );

  const initialScope =
    (typeof localStorage !== 'undefined' && (localStorage.getItem(STORAGE_KEYS.SCOPE) as OrgScope)) || 'workplace';
  const allProjects = conversationReconciled.projects;
  const allConversations = conversationReconciled.conversations;
  if (!popoutBoot && allProjects.length !== rawProjects.length) {
    try {
      localStorage.setItem(STORAGE_KEYS.PROJECTS, JSON.stringify(allProjects));
    } catch {}
  }
  if (!popoutBoot && conversationReconciled.migratedCount > 0) {
    try {
      localStorage.setItem(STORAGE_KEYS.CONVERSATIONS, JSON.stringify(allConversations));
    } catch {}
  }

  projectsByScope = {
    workplace: allProjects.filter((p) => p.mode === 'workplace'),
    organization: allProjects.filter((p) => belongsToScope(p, 'organization')),
  };

  conversationsByScope = {
    workplace: allConversations.filter((c) => c.mode === 'workplace'),
    organization: allConversations.filter((c) => belongsToScope(c, 'organization')),
  };

  const storedSelected = loadStored<string | null>(STORAGE_KEYS.SELECTED_CONVERSATION, () => null);
  lastActiveConversationByScope = {
    workplace: null,
    organization: null,
  };
  lastActiveConversationByScope[initialScope] = storedSelected;

  const currentScopeProjects = projectsByScope[initialScope] || [];
  const currentScopeConversations = conversationsByScope[initialScope] || [];
  const selectedConversationId = currentScopeConversations.some((c) => c.id === storedSelected)
    ? storedSelected
    : (currentScopeConversations[0]?.id ?? null);

  // Restore this scope's persisted pane layout. When the scope's conversations
  // are not loaded yet, keep the saved ids verbatim so the async hydration can
  // validate them once the real conversations arrive; an explicitly emptied
  // layout (user closed every pane) stays closed.
  const storedOpenConversationIds = readStoredOpenConversations(initialScope);
  let restoredSelectedConversationId = selectedConversationId;
  let restoredOpenConversationIds: string[];
  if (storedOpenConversationIds === null) {
    restoredOpenConversationIds = selectedConversationId ? [selectedConversationId] : [];
  } else if (storedOpenConversationIds.length === 0) {
    restoredOpenConversationIds = [];
    restoredSelectedConversationId = null;
  } else if (currentScopeConversations.length === 0) {
    restoredOpenConversationIds = storedOpenConversationIds;
    restoredSelectedConversationId = storedOpenConversationIds.includes(storedSelected ?? '')
      ? storedSelected
      : storedOpenConversationIds[storedOpenConversationIds.length - 1];
  } else {
    const restoredLayout = reconcileOpenConversationIds(
      storedOpenConversationIds,
      currentScopeConversations,
      restoredSelectedConversationId
    );
    restoredOpenConversationIds = restoredLayout.openIds;
    restoredSelectedConversationId = restoredLayout.selectedId;
  }

  const rawMembers = loadStored<OrgAgentMember[]>(STORAGE_KEYS.MEMBERS, (): OrgAgentMember[] => []);
  const memberReconciled = reconcileMembersWithHierarchy(reconciled.hierarchy, allProjects, rawMembers);
  if (!popoutBoot && memberReconciled.modified) {
    try {
      localStorage.setItem(STORAGE_KEYS.HIERARCHY, JSON.stringify(memberReconciled.hierarchy));
      localStorage.setItem(STORAGE_KEYS.MEMBERS, JSON.stringify(memberReconciled.members));
    } catch {}
  }

  return {
    activeScope: initialScope,
    hierarchy: sanitizeHierarchyTransientStatuses(memberReconciled.hierarchy),
    projects: currentScopeProjects,
    organizationProjects: projectsByScope.organization,
    members: memberReconciled.members,
    conversations: currentScopeConversations,
    organizationConversations: conversationsByScope.organization,
    cronJobs: loadStored(STORAGE_KEYS.CRON_JOBS, createDefaultOrgCronJobs),
    approvedLineups: loadStored<ApprovedLineupRecord[]>(STORAGE_KEYS.APPROVED_LINEUPS, () => []),
    orgAgentTimeoutSeconds: (() => {
      const stored = loadStored<unknown>(STORAGE_KEYS.AGENT_TIMEOUT_SECONDS, () => 300);
      return typeof stored === 'number' && Number.isFinite(stored)
        ? Math.max(0, Math.min(3600, Math.round(stored)))
        : 300;
    })(),
    autoApprovePermissions: (() => {
      const loaded = loadStored<unknown>(STORAGE_KEYS.AUTO_APPROVE_PERMISSIONS, () => 'off');
      if (loaded === true || loaded === 'all' || loaded === 'yolo') return 'yolo';
      if (loaded === 'plan' || loaded === 'read_only') return loaded;
      return 'off';
    })(),
    autoResumeOnError: loadStored<boolean>(STORAGE_KEYS.AUTO_RESUME_ON_ERROR, () => false) === true,

    nodeStatuses: {},
    hoveredCanonicalAgentId: null,
    selectedCanonicalAgentId: null,
    selectedDepartmentId: null,
    selectedTeamId: null,
    selectedProjectId: null,
    focusedNodeId: initialScope === 'organization' ? 'root-ceo' : null,
    orgViewMode: 'chat',
    commandCenterTab: 'tasks',
    activeFilter: 'all',
    selectedConversationId: restoredSelectedConversationId,
    openConversationIds: restoredOpenConversationIds,
    workingConversationIds: [],
    openChatError: null,
    orgTaskQueue: [],
    isProcessingOrgTaskQueue: false,
    isHydrated: false,
  };
}

const hasLegacyOrgStorage = loadStored(STORAGE_KEYS.VERSION, () => 0) > 0;
let globalState: OrgStoreState = createInitialState();

const listeners = new Set<() => void>();

function subscribeToOrgStore(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Persist only the active scope's conversations while retaining conversations
 * from the other scope in the shared storage record.
 */
function saveScopedConversations(
  conversations: OrgConversation[],
  scope = globalState.activeScope,
  includeLegacy = true,
  options?: SaveOrgDataOptions
): void {
  conversationsByScope[scope] = conversations;
  const scopedConversations = conversations
    .filter((conversation) => belongsToScope(conversation, scope))
    .map((conversation) => Object.assign(conversation, { mode: conversation.mode ?? scope }));
  const scopedConversationIds = new Set(scopedConversations.map((conversation) => conversation.id));
  const retainedConversations = (
    includeLegacy ? loadStored<OrgConversation[]>(STORAGE_KEYS.CONVERSATIONS, () => []) : []
  ).filter((conversation) => !belongsToScope(conversation, scope) && !scopedConversationIds.has(conversation.id));
  const otherScope = scope === 'workplace' ? 'organization' : 'workplace';
  const otherScopeCache = conversationsByScope[otherScope].filter((chat) => !scopedConversationIds.has(chat.id));
  const { merged: preservedConversations } = mergeConversations(retainedConversations, otherScopeCache);
  const combined = [...scopedConversations, ...preservedConversations];
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_KEYS.CONVERSATIONS, JSON.stringify(combined));
    } catch {}
  }

  if (options?.deletedIds?.length) {
    for (const id of options.deletedIds) pendingDeletedConversationIds.add(id);
  }
  if (options?.replaceAll) {
    pendingReplaceAllConversations = true;
    pendingDeletedConversationIds.clear();
  }

  pendingConversationsToSave = combined;
  if (conversationSaveTimer) {
    clearTimeout(conversationSaveTimer);
  }
  conversationSaveTimer = setTimeout(() => {
    void flushPendingConversations();
  }, 300);
}

function saveScopedProjects(projects: OrgProject[], scope = globalState.activeScope): Promise<boolean> {
  projectsByScope[scope] = projects;
  const scopedProjects = projects
    .filter((project) => belongsToScope(project, scope))
    .map((project) => Object.assign(project, { mode: project.mode ?? scope }));
  const scopedProjectIds = new Set(scopedProjects.map((project) => project.id));
  const retainedProjects = loadStored<OrgProject[]>(STORAGE_KEYS.PROJECTS, () => []).filter(
    (project) => !belongsToScope(project, scope) && !scopedProjectIds.has(project.id)
  );

  const combined = [...scopedProjects, ...retainedProjects];
  saveStored(STORAGE_KEYS.PROJECTS, combined);
  return ipcBridge.org.saveProjects({ projects: scopedProjects, mode: scope }).catch((err) => {
    console.warn('[useOrgStore] Failed to persist projects:', err);
    return false;
  });
}

const CHAT_RETENTION_KEY = 'aionui:org-chat-retention-days';
const DAY_MS = 86_400_000;

/** Zero keeps history indefinitely. */
export function getOrgChatRetentionDays(): number {
  const days = loadStored(CHAT_RETENTION_KEY, () => 0);
  return Number.isSafeInteger(days) && days > 0 ? days : 0;
}

/** Store the local preference without changing any chat until cleanup runs. */
export function setOrgChatRetentionDays(days: number): void {
  if (!Number.isSafeInteger(days) || days < 0) return;
  localStorage.setItem(CHAT_RETENTION_KEY, JSON.stringify(days));
}

/** Keep running chats and chats with activity inside the retention window. */
export function retainOrgChats(
  chats: OrgConversation[],
  days: number,
  workingIds: readonly string[],
  now = Date.now()
): OrgConversation[] {
  if (days <= 0) return chats;
  const cutoff = now - days * DAY_MS;
  const working = new Set(workingIds);
  return chats.filter(
    (chat) =>
      working.has(chat.id) ||
      !Number.isFinite(chat.timestamp) ||
      chat.timestamp >= cutoff ||
      chat.messages?.some((message) => message.timestamp >= cutoff)
  );
}

function pruneExpiredOrgChats(): void {
  if (isPopoutWindowContext()) return;
  const days = getOrgChatRetentionDays();
  if (!days) return;
  const { activeScope, selectedConversationId, workingConversationIds } = globalState;
  const now = Date.now();
  const protectedWorkingIds = [...workingConversationIds, ...getDockedConversationIds()];
  const prevOrg = conversationsByScope.organization;
  const prevWorkplace = conversationsByScope.workplace;
  const organization = retainOrgChats(prevOrg, days, protectedWorkingIds, now);
  const workplace = retainOrgChats(prevWorkplace, days, protectedWorkingIds, now);
  if (organization.length === prevOrg.length && workplace.length === prevWorkplace.length) return;
  const retainedIds = new Set([...organization, ...workplace].map((c) => c.id));
  const removedIds = [...prevOrg, ...prevWorkplace].filter((c) => !retainedIds.has(c.id)).map((c) => c.id);
  for (const id of removedIds) deletedConversationIds.add(id);
  conversationsByScope = { organization, workplace };
  const conversations = conversationsByScope[activeScope];
  const selection = conversations.some((chat) => chat.id === selectedConversationId) ? selectedConversationId : null;
  globalState = { ...globalState, conversations, selectedConversationId: selection };
  if (selection !== selectedConversationId) saveSelectedConversation(selection);
  saveScopedConversations(conversations, activeScope, false, { deletedIds: removedIds });
  notify();
}

function notify() {
  globalState = {
    ...globalState,
    organizationProjects: projectsByScope.organization,
    organizationConversations: conversationsByScope.organization,
  };
  listeners.forEach((listener) => listener());
}

let unsubscribeOrgEvent: (() => void) | null = null;
let orgRetentionTimer: ReturnType<typeof setInterval> | null = null;
let activeOrgStoreConsumers = 0;

function mapRunStatusToNodeStatus(status: string): OrgNodeStatus {
  switch (status) {
    case 'running':
      return 'working';
    case 'completed':
      return 'recently_finished';
    case 'failed':
      return 'error';
    case 'cancelled':
      return 'idle';
    case 'interrupted':
      return 'idle';
    default:
      return 'idle';
  }
}

/**
 * Apply a main-process org event to the renderer read-model state.
 * Pure reducer: returns a new state reference only when something changed.
 */
function applyOrgEvent(state: OrgStoreState, event: { type: string; payload: unknown }): OrgStoreState {
  switch (event.type) {
    case 'org.runProgress': {
      const p = event.payload as { nodeId?: string; status?: string } | undefined;
      if (!p?.nodeId) return state;
      const nextStatus = mapRunStatusToNodeStatus(p.status ?? 'idle');
      if (state.nodeStatuses[p.nodeId] === nextStatus) return state;
      return {
        ...state,
        nodeStatuses: { ...state.nodeStatuses, [p.nodeId]: nextStatus },
      };
    }
    default:
      return state;
  }
}

let refreshRunning = false;
let refreshQueued = false;

/**
 * Refresh the renderer read model from SQLite after a main-process mutation
 * (`org.stateChanged`). Main is the source of truth for org structure; the
 * renderer re-reads the durable bundle instead of executing anything itself.
 * In-flight renderer saves are drained first so the refresh cannot clobber
 * an optimistic local update with a stale bundle.
 */
async function refreshFromPersistentStore(): Promise<void> {
  if (refreshRunning) {
    refreshQueued = true;
    return;
  }
  refreshRunning = true;
  try {
    do {
      refreshQueued = false;
      await drainPendingSaves();
      const durable = (await ipcBridge.org.getFullBundle()) as OrgStorageBundle | null;
      if (!durable?.hierarchy) continue;
      const active = globalState.activeScope;
      projectsByScope.organization = durable.projects.filter((project) => belongsToScope(project, 'organization'));
      projectsByScope.workplace = durable.projects.filter((project) => belongsToScope(project, 'workplace'));
      if (durable.conversations) {
        const durableOrg = durable.conversations.filter((chat) => belongsToScope(chat, 'organization'));
        const durableWorkplace = durable.conversations.filter((chat) => belongsToScope(chat, 'workplace'));
        // Merge local and durable conversations while protecting open, selected,
        // working, and docked card chats so a background refresh from another window
        // can never drop active panes or yank a docked Root CEO card back to a previous chat.
        const protectedIds = new Set<string>(
          [
            ...globalState.openConversationIds,
            globalState.selectedConversationId,
            ...globalState.workingConversationIds,
            ...getDockedConversationIds(),
          ].filter((id): id is string => Boolean(id))
        );
        const reconcileScope = (durableList: OrgConversation[], localList: OrgConversation[]) => {
          const { merged } = mergeConversations(localList, durableList);
          const mergedIds = new Set(merged.map((chat) => chat.id));
          const missingProtected = localList.filter(
            (chat) => protectedIds.has(chat.id) && !mergedIds.has(chat.id) && !deletedConversationIds.has(chat.id)
          );
          return missingProtected.length > 0 ? [...merged, ...missingProtected] : merged;
        };
        conversationsByScope.organization = reconcileScope(durableOrg, conversationsByScope.organization);
        conversationsByScope.workplace = reconcileScope(durableWorkplace, conversationsByScope.workplace);
      }
      const chats = conversationsByScope[active] ?? globalState.conversations;
      const current = globalState.selectedConversationId;
      const filteredOpen = globalState.openConversationIds.filter((id) => chats.some((chat) => chat.id === id));
      const selectedConversationId =
        filteredOpen.length > 0
          ? current && filteredOpen.includes(current)
            ? current
            : filteredOpen[filteredOpen.length - 1]
          : chats.some((chat) => chat.id === current)
            ? current
            : (chats[0]?.id ?? null);
      const sanitizedHierarchy = sanitizeHierarchyTransientStatuses(durable.hierarchy);
      if (!isPopoutWindowContext() && typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem(STORAGE_KEYS.HIERARCHY, JSON.stringify(sanitizedHierarchy));
        } catch {}
      }
      const refreshedProjects = projectsByScope[active] ?? globalState.projects;
      const selectedProjectId =
        globalState.selectedProjectId && refreshedProjects.some((p) => p.id === globalState.selectedProjectId)
          ? globalState.selectedProjectId
          : null;
      const selectedDepartmentId =
        globalState.selectedDepartmentId &&
        sanitizedHierarchy.departments.some((d) => d.id === globalState.selectedDepartmentId)
          ? globalState.selectedDepartmentId
          : null;
      globalState = {
        ...globalState,
        hierarchy: sanitizedHierarchy,
        members: durable.members ?? globalState.members,
        cronJobs: durable.cronJobs ?? globalState.cronJobs,
        projects: refreshedProjects,
        organizationProjects: projectsByScope.organization,
        conversations: chats,
        organizationConversations: conversationsByScope.organization,
        selectedConversationId,
        selectedProjectId,
        selectedDepartmentId,
        openConversationIds:
          filteredOpen.length > 0 ? filteredOpen : selectedConversationId ? [selectedConversationId] : [],
      };
      notify();
    } while (refreshQueued);
  } catch {
    // Read-model refresh is best-effort; the next stateChanged/hydration re-syncs.
  } finally {
    refreshRunning = false;
  }
}

let convRefreshRunning = false;
let convRefreshQueued = false;

/**
 * Lightweight cross-window conversation sync triggered by `org.conversationsChanged`.
 * Merges updates from other windows (e.g., pop-out cards or main window) while respecting
 * explicit deletions and never dropping locally working or docked conversations.
 */
async function refreshConversationsFromPersistentStore(options?: {
  deletedIds?: string[];
  replaceAll?: boolean;
}): Promise<void> {
  if (options?.replaceAll) {
    deletedConversationIds.clear();
  }
  if (options?.deletedIds?.length) {
    for (const id of options.deletedIds) deletedConversationIds.add(id);
  }
  if (convRefreshRunning) {
    convRefreshQueued = true;
    return;
  }
  convRefreshRunning = true;
  try {
    do {
      convRefreshQueued = false;
      await drainPendingSaves();
      const raw = await ipcBridge.org.loadData?.(STORAGE_KEYS.CONVERSATIONS);
      if (!raw) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        continue;
      }
      if (!Array.isArray(parsed)) continue;
      const remoteAll = parsed as OrgConversation[];
      const remoteOrg = remoteAll.filter((chat) => belongsToScope(chat, 'organization'));
      const remoteWorkplace = remoteAll.filter((chat) => belongsToScope(chat, 'workplace'));

      if (options?.replaceAll) {
        conversationsByScope.organization = remoteOrg;
        conversationsByScope.workplace = remoteWorkplace;
      } else {
        const protectedIds = new Set<string>(
          [
            ...globalState.openConversationIds,
            globalState.selectedConversationId,
            ...globalState.workingConversationIds,
            ...getDockedConversationIds(),
          ].filter((id): id is string => Boolean(id))
        );
        const reconcile = (localList: OrgConversation[], remoteList: OrgConversation[]) => {
          const { merged } = mergeConversations(localList, remoteList);
          const mergedIds = new Set(merged.map((chat) => chat.id));
          const missingProtected = localList.filter(
            (chat) => protectedIds.has(chat.id) && !mergedIds.has(chat.id) && !deletedConversationIds.has(chat.id)
          );
          return missingProtected.length > 0 ? [...merged, ...missingProtected] : merged;
        };
        conversationsByScope.organization = reconcile(conversationsByScope.organization, remoteOrg);
        conversationsByScope.workplace = reconcile(conversationsByScope.workplace, remoteWorkplace);
      }

      const active = globalState.activeScope;
      const activeChats = conversationsByScope[active];
      const filteredOpen = globalState.openConversationIds.filter((id) => activeChats.some((c) => c.id === id));
      const selectedConversationId =
        globalState.selectedConversationId && activeChats.some((c) => c.id === globalState.selectedConversationId)
          ? globalState.selectedConversationId
          : (filteredOpen[filteredOpen.length - 1] ?? activeChats[0]?.id ?? null);

      globalState = {
        ...globalState,
        conversations: activeChats,
        organizationConversations: conversationsByScope.organization,
        openConversationIds: filteredOpen,
        selectedConversationId,
      };
      notify();
    } while (convRefreshQueued);
  } catch {
    // Best-effort cross-window sync; next event or hydration will reconcile.
  } finally {
    convRefreshRunning = false;
  }
}

function persistHierarchyAndProjects(next: Pick<OrgStoreState, 'hierarchy' | 'projects'>, mode: OrgScope) {
  saveStored(STORAGE_KEYS.HIERARCHY, next.hierarchy);
  void saveScopedProjects(next.projects, mode);
}

/**
 * Re-validates stored department and project workspace paths against their
 * allowed parent roots. Any path outside its boundary is flagged with status 'error'
 * or 'dormant'.
 */
export async function revalidateStoredPaths(
  hierarchy: OrgHierarchy,
  projects: OrgProject[]
): Promise<{ hierarchy: OrgHierarchy; projects: OrgProject[]; changed: boolean }> {
  const masterRoot = hierarchy.rootCeo.workspacePath;
  let changed = false;

  // A completed filesystem move can precede saving the new bindings. Keep those
  // bindings intact until its saved operation is replayed.
  const pendingMove = await readDepartmentMove();
  const pendingDepartments = new Set(pendingMove?.departmentIds);
  for (const dept of hierarchy.departments) {
    if (pendingDepartments.has(dept.id)) continue;
    if (dept.workspacePath) {
      const check = await validateOrgFolder(dept.workspacePath, masterRoot || dept.workspacePath, 'department');
      if (!check.valid) {
        dept.status = 'error';
        dept.departmentCeoAgent.status = 'error';
        changed = true;
      } else if (check.resolvedPath && check.resolvedPath !== dept.workspacePath) {
        dept.workspacePath = check.resolvedPath;
        dept.departmentCeoAgent.workspacePath = check.resolvedPath;
        changed = true;
      }
    }
    for (const team of dept.teams) {
      const requestedPaths = team.workspacePaths?.length
        ? team.workspacePaths
        : team.workspacePath
          ? [team.workspacePath]
          : [];
      const validPaths: string[] = [];
      for (const folderPath of requestedPaths) {
        let check = await validateOrgFolder(folderPath, dept.workspacePath || masterRoot || folderPath, 'team');
        for (const root of [masterRoot, ...(dept.retainedWorkspacePaths || []), folderPath]) {
          if (check.valid) break;
          if (!root) continue;
          check = await validateOrgFolder(folderPath, root, 'team');
        }
        if (!check.valid) {
          changed = true;
        } else if (check.resolvedPath) {
          validPaths.push(check.resolvedPath);
          if (check.resolvedPath !== folderPath) changed = true;
        }
      }
      if (validPaths.length > 0 || requestedPaths.length > 0) {
        team.workspacePaths = validPaths;
        team.workspacePath = validPaths[0] || null;
      }
    }
  }

  for (const proj of projects) {
    if (pendingDepartments.has(proj.departmentId)) continue;
    const requestedPaths = proj.workspacePaths?.length
      ? proj.workspacePaths
      : proj.workspacePath || proj.path
        ? [proj.workspacePath || proj.path || '']
        : [];
    if (requestedPaths.length > 0) {
      const dept = hierarchy.departments.find((d) => d.id === proj.departmentId);
      const parentRoot = dept?.workspacePath || masterRoot;
      const validPaths: string[] = [];
      for (const folderPath of requestedPaths) {
        let check = parentRoot
          ? await validateOrgFolder(folderPath, parentRoot, 'project')
          : await validateOrgFolder(folderPath, folderPath, 'project');
        for (const root of [...(dept?.retainedWorkspacePaths || []), folderPath]) {
          if (check.valid) break;
          if (!root) continue;
          check = await validateOrgFolder(folderPath, root, 'project');
        }
        if (!check.valid) {
          proj.status = 'dormant';
          changed = true;
        } else if (check.resolvedPath) {
          validPaths.push(check.resolvedPath);
          if (check.resolvedPath !== folderPath) changed = true;
        }
      }
      proj.workspacePaths = validPaths;
      proj.workspacePath = validPaths[0] || null;
      proj.path = validPaths[0] || undefined;
    }
  }

  return { hierarchy, projects, changed };
}

export const INACTIVITY_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes of inactivity

const nodeActivityTimestamps = new Map<string, number>();
const nodeResetTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function resolveRelatedOrgIds(nodeId: string, hierarchy: OrgHierarchy): Set<string> {
  let canonicalId: string | null = null;
  const idsToUpdate = new Set<string>([nodeId]);

  // Check Root CEO
  if (
    hierarchy.rootCeo.id === nodeId ||
    hierarchy.rootCeo.ceoAgent.id === nodeId ||
    hierarchy.rootCeo.ceoAgent.canonicalAgentId === nodeId
  ) {
    idsToUpdate.add(hierarchy.rootCeo.id);
    idsToUpdate.add(hierarchy.rootCeo.ceoAgent.id);
    if (hierarchy.rootCeo.ceoAgent.canonicalAgentId) {
      idsToUpdate.add(hierarchy.rootCeo.ceoAgent.canonicalAgentId);
    }
  }

  // Check Department CEOs & Teams & Members
  hierarchy.departments.forEach((dept) => {
    if (dept.id === nodeId || dept.departmentCeoAgent.id === nodeId) {
      idsToUpdate.add(dept.id);
      idsToUpdate.add(dept.departmentCeoAgent.id);
    }
    dept.teams.forEach((team) => {
      if (team.id === nodeId || team.teamLeadAgent.id === nodeId) {
        idsToUpdate.add(team.id);
        idsToUpdate.add(team.teamLeadAgent.id);
      }
      team.specialistMembers.forEach((spec) => {
        if (spec.id === nodeId) {
          idsToUpdate.add(spec.id);
        } else if (spec.canonicalAgentId === nodeId && !spec.backendSlotId) {
          idsToUpdate.add(spec.id);
          if (spec.canonicalAgentId) {
            canonicalId = spec.canonicalAgentId;
            idsToUpdate.add(spec.canonicalAgentId);
          }
        }
      });
    });
  });

  // If canonicalId was found, update all instances of that member in all teams that don't have separate slots
  if (canonicalId) {
    hierarchy.departments.forEach((dept) => {
      dept.teams.forEach((team) => {
        team.specialistMembers.forEach((spec) => {
          if (spec.canonicalAgentId === canonicalId && !spec.backendSlotId) {
            idsToUpdate.add(spec.id);
          }
        });
      });
    });
  }

  return idsToUpdate;
}

function scheduleNodeInactivityCheck(targetId: string) {
  if (nodeResetTimers.has(targetId)) {
    clearTimeout(nodeResetTimers.get(targetId)!);
    nodeResetTimers.delete(targetId);
  }

  const timer = setTimeout(
    () => {
      const lastActivity = nodeActivityTimestamps.get(targetId) || 0;
      const elapsed = Date.now() - lastActivity;

      if (elapsed >= INACTIVITY_TIMEOUT_MS) {
        nodeResetTimers.delete(targetId);
        if (globalState.nodeStatuses[targetId] === 'working') {
          globalState = {
            ...globalState,
            nodeStatuses: {
              ...globalState.nodeStatuses,
              [targetId]: 'idle',
            },
          };
          notify();
        }
      } else {
        // Re-schedule for remaining time
        scheduleNodeInactivityCheck(targetId);
      }
    },
    Math.max(1000, INACTIVITY_TIMEOUT_MS - (Date.now() - (nodeActivityTimestamps.get(targetId) || 0)))
  );

  nodeResetTimers.set(targetId, timer);
}

export function touchNodeActivity(nodeId: string): void {
  const ids = resolveRelatedOrgIds(nodeId, globalState.hierarchy);
  const now = Date.now();
  ids.forEach((id) => {
    nodeActivityTimestamps.set(id, now);
    if (globalState.nodeStatuses[id] === 'working') {
      scheduleNodeInactivityCheck(id);
    }
  });
}

export function getNodeLastActivity(nodeId: string): number | undefined {
  return nodeActivityTimestamps.get(nodeId);
}

// Subscribe to IPC cron job execution events
try {
  ipcBridge.cron?.onJobExecuted?.on?.((event) => {
    const job = globalState.cronJobs.find((c) => c.id === event.job_id || c.backendJobId === event.job_id);
    if (!job) return;

    const dept = globalState.hierarchy.departments.find((d) => d.id === job.departmentId);
    const affectedIds = new Set<string>();
    affectedIds.add(globalState.hierarchy.rootCeo.id);
    affectedIds.add(globalState.hierarchy.rootCeo.ceoAgent.id);

    if (dept) {
      affectedIds.add(dept.id);
      affectedIds.add(dept.departmentCeoAgent.id);
      if (dept.teams.length > 0) {
        affectedIds.add(dept.teams[0].id);
        affectedIds.add(dept.teams[0].teamLeadAgent.id);
        if (dept.teams[0].specialistMembers.length > 0) {
          affectedIds.add(dept.teams[0].specialistMembers[0].id);
        }
      }
    }

    if (event.status === 'ok') {
      const nextStatuses = { ...globalState.nodeStatuses };
      affectedIds.forEach((id) => {
        nextStatuses[id] = 'recently_finished';
      });
      globalState = { ...globalState, nodeStatuses: nextStatuses };
      notify();

      setTimeout(() => {
        let changed = false;
        const resetStatuses = { ...globalState.nodeStatuses };
        affectedIds.forEach((id) => {
          if (resetStatuses[id] === 'recently_finished') {
            resetStatuses[id] = 'idle';
            changed = true;
          }
        });
        if (changed) {
          globalState = { ...globalState, nodeStatuses: resetStatuses };
          notify();
        }
      }, 2000);
    } else if (event.status === 'error') {
      const nextStatuses = { ...globalState.nodeStatuses };
      affectedIds.forEach((id) => {
        nextStatuses[id] = 'error';
      });
      globalState = { ...globalState, nodeStatuses: nextStatuses };
      notify();
    }
  });
} catch (err) {
  console.warn('[useOrgStore] Cron execution subscription warning:', err);
}

export function setOrgNodeStatus(nodeId: string, status: OrgNodeStatus, durationMs = 30000): void {
  const idsToUpdate = resolveRelatedOrgIds(nodeId, globalState.hierarchy);

  const nextStatuses = { ...globalState.nodeStatuses };
  idsToUpdate.forEach((id) => {
    nextStatuses[id] = status;
  });

  globalState = {
    ...globalState,
    nodeStatuses: nextStatuses,
  };
  notify();

  // Auto-transition 'recently_finished' -> 'idle' after durationMs
  if (status === 'recently_finished') {
    idsToUpdate.forEach((id) => {
      if (nodeResetTimers.has(id)) {
        clearTimeout(nodeResetTimers.get(id)!);
        nodeResetTimers.delete(id);
      }
    });

    const timer = setTimeout(() => {
      let needsReset = false;
      const resetStatuses = { ...globalState.nodeStatuses };
      idsToUpdate.forEach((id) => {
        if (resetStatuses[id] === 'recently_finished') {
          resetStatuses[id] = 'idle';
          needsReset = true;
        }
      });
      if (needsReset) {
        globalState = {
          ...globalState,
          nodeStatuses: resetStatuses,
        };
        notify();
      }
    }, durationMs);

    idsToUpdate.forEach((id) => {
      nodeResetTimers.set(id, timer);
    });
  } else if (status === 'working') {
    const now = Date.now();
    idsToUpdate.forEach((id) => {
      nodeActivityTimestamps.set(id, now);
      scheduleNodeInactivityCheck(id);
    });
  } else {
    // Status is idle/error/dormant/etc. Cancel any pending inactivity reset timer
    idsToUpdate.forEach((id) => {
      if (nodeResetTimers.has(id)) {
        clearTimeout(nodeResetTimers.get(id)!);
        nodeResetTimers.delete(id);
      }
    });
  }
}

/**
 * When Organization side-by-side multi-chat (`openConversationIds.length > 1`)
 * is currently active on `/organization` and the user starts a new chat that
 * navigates the primary route away (or resets selection to null), detach the
 * right-side Organization pane(s) so the caller can promote them into
 * `SplitViewLayout` and keep them open beside the new left-side chat.
 */
export function detachOrgSideBySideRightPanes(
  pathname: string,
  acceptPane?: (pane: { scope: 'organization'; conversationId: string; name?: string }) => boolean
): Array<{ scope: 'organization'; conversationId: string; name?: string }> {
  if (pathname !== '/organization') return [];
  if (globalState.orgViewMode !== 'chat' && globalState.orgViewMode !== 'split') return [];
  const orgChats = globalState.organizationConversations ?? globalState.conversations ?? [];
  const validOpenIds = globalState.openConversationIds.filter((id) => orgChats.some((chat) => chat.id === id));
  if (validOpenIds.length <= 1) return [];

  const [leftId, ...rightIds] = validOpenIds;
  const promoted: Array<{ scope: 'organization'; conversationId: string; name?: string }> = [];
  const remainingRightIds: string[] = [];

  for (const conversationId of rightIds) {
    const chat = orgChats.find((item) => item.id === conversationId);
    const candidate = {
      scope: 'organization' as const,
      conversationId,
      name: chat?.targetAgentName || chat?.title,
    };
    if (!acceptPane || acceptPane(candidate)) {
      promoted.push(candidate);
    } else {
      remainingRightIds.push(conversationId);
    }
  }

  if (promoted.length === 0) return [];

  const nextOpenIds = [leftId, ...remainingRightIds];
  const nextSelectedId = nextOpenIds.includes(globalState.selectedConversationId ?? '')
    ? globalState.selectedConversationId
    : leftId;
  globalState = {
    ...globalState,
    openConversationIds: nextOpenIds,
    selectedConversationId: nextSelectedId,
  };
  saveSelectedConversation(nextSelectedId);
  saveOpenConversations(globalState.activeScope, nextOpenIds);
  notify();
  return promoted;
}

registerOrgRightPaneDetacher(detachOrgSideBySideRightPanes);

export function addOrgConversationImperative(conv: OrgConversation): void {
  deletedConversationIds.delete(conv.id);
  const scope: OrgScope =
    conv.mode ??
    (conversationsByScope.organization.some((c) => c.id === conv.id)
      ? 'organization'
      : conversationsByScope.workplace.some((c) => c.id === conv.id)
        ? 'workplace'
        : globalState.activeScope);
  const isActiveScope = scope === globalState.activeScope;
  const existingConversations = isActiveScope ? globalState.conversations : (conversationsByScope[scope] ?? []);
  const selectedId = isActiveScope ? globalState.selectedConversationId : lastActiveConversationByScope[scope];
  const openIds = isActiveScope ? globalState.openConversationIds : [];
  const splitPaneIds = getSplitPanes().map((pane) => pane.conversationId);
  const pinnedPrimaryId = getPinnedPrimaryPane()?.conversationId;
  const protectedIds = new Set<string>(
    [
      ...openIds,
      ...splitPaneIds,
      pinnedPrimaryId,
      selectedId,
      ...globalState.workingConversationIds,
      ...getDockedConversationIds(),
    ].filter((id): id is string => Boolean(id))
  );
  const now = Date.now();
  const conversation: OrgConversation = {
    ...conv,
    mode: scope,
    ...(conv.createdAt !== undefined ? { createdAt: conv.createdAt } : {}),
    updatedAt: Math.max(conv.updatedAt ?? 0, now),
  };
  const nextConversations = [
    conversation,
    ...existingConversations.filter(
      (c) => c.id !== conversation.id && (c.backendTeamId || c.messages.length > 0 || protectedIds.has(c.id))
    ),
  ];
  if (isActiveScope) globalState = { ...globalState, conversations: nextConversations };
  saveScopedConversations(nextConversations, scope);
  if (isActiveScope || scope === 'organization') notify();
}

export function clearOrgConversationCacheImperative(departmentId?: string): void {
  const nextConversations = globalState.conversations.map((c) => {
    const belongsToDept =
      !departmentId ||
      c.departmentId === departmentId ||
      c.targetNodeId === departmentId ||
      c.targetAgentId === departmentId;
    if (belongsToDept && c.backendConversationId) {
      return { ...c, backendConversationId: undefined };
    }
    return c;
  });
  if (
    nextConversations.some((c, i) => c.backendConversationId !== globalState.conversations[i]?.backendConversationId)
  ) {
    globalState = { ...globalState, conversations: nextConversations };
    notify();
  }
}

export function updateOrgCronJobImperative(jobId: string, patch: Partial<OrgCronJob>): void {
  const target = globalState.cronJobs.find((c) => c.id === jobId);
  if (!target) return;
  const merged = { ...target, ...patch };
  if (
    patch.cronExpression !== undefined ||
    (patch.enabled === true && (typeof merged.nextRunAt !== 'number' || !Number.isFinite(merged.nextRunAt)))
  ) {
    merged.nextRunAt = merged.enabled ? computeNextCronRunAt(merged.cronExpression) : undefined;
  }
  const nextCron = globalState.cronJobs.map((c) => (c.id === jobId ? merged : c));
  globalState = { ...globalState, cronJobs: nextCron };
  saveStored(STORAGE_KEYS.CRON_JOBS, nextCron);
  notify();

  const remoteId = target.backendJobId || jobId;
  void ipcBridge.cron.updateJob
    ?.invoke?.({
      job_id: remoteId,
      updates: patch,
    })
    ?.catch((err) => {
      console.warn('[useOrgStore] Sync update cron job failed:', err);
    });
}

export async function runOrgCronJobImperative(jobId: string): Promise<void> {
  const job = globalState.cronJobs.find((c) => c.id === jobId);
  if (!job) return;

  const dept = globalState.hierarchy.departments.find((d) => d.id === job.departmentId);
  if (!dept) {
    console.warn('[useOrgStore] runOrgCronJob: department not found', job.departmentId);
    return;
  }

  const proj = job.projectId ? globalState.projects.find((p) => p.id === job.projectId) : undefined;
  const orgTeam = job.teamId ? findTeamInList(dept.teams, job.teamId)?.team : undefined;

  const affectedIds = new Set<string>();
  affectedIds.add(globalState.hierarchy.rootCeo.id);
  affectedIds.add(globalState.hierarchy.rootCeo.ceoAgent.id);
  affectedIds.add(dept.id);
  affectedIds.add(dept.departmentCeoAgent.id);
  if (proj) affectedIds.add(proj.id);

  const targetTeam = orgTeam ?? (dept.teams.length > 0 ? dept.teams[0] : undefined);
  if (targetTeam) {
    affectedIds.add(targetTeam.id);
    affectedIds.add(targetTeam.teamLeadAgent.id);
    if (targetTeam.specialistMembers.length > 0) {
      affectedIds.add(targetTeam.specialistMembers[0].id);
    }
  }

  // Transition to 'working' and touch activity
  affectedIds.forEach((id) => {
    setOrgNodeStatus(id, 'working');
    touchNodeActivity(id);
  });

  // Fresh start: clear backend conversation cache so the next execution
  // begins a brand-new ACP conversation with zero cached context/tokens.
  clearOrgConversationCacheImperative(dept.id);

  // Also trigger the backend cron run via IPC (best-effort, non-fatal).
  void ipcBridge.cron.runNow?.invoke({ job_id: job.backendJobId || job.id }).catch(() => {});

  const runNowMs = Date.now();
  try {
    const sourceBackendTeamId = proj?.backendTeamId || orgTeam?.backendTeamId;
    if (sourceBackendTeamId && job.freshSession !== false) {
      await ipcBridge.team.sendMessage.invoke({
        team_id: sourceBackendTeamId,
        input: job.taskDirective,
      });
    } else {
      const result = await ipcBridge.org.runDirective({
        fromNodeId: globalState.hierarchy.rootCeo.ceoAgent.id,
        toNodeId: proj ? proj.id : dept.id,
        directive: job.taskDirective,
        depth: 0,
        projectId: proj?.id,
        departmentId: dept.id,
        teamId: orgTeam?.id,
        targetType: proj ? 'project_head' : 'department_head',
        targetId: proj?.id || dept.id,
        idempotencyKey: `cron-manual:${job.id}:${runNowMs}`,
      });
      if (!result.success) {
        affectedIds.forEach((id) => setOrgNodeStatus(id, 'error'));
        return;
      }
    }

    updateOrgCronJobImperative(job.id, {
      lastRunAt: runNowMs,
      nextRunAt: job.enabled ? computeNextCronRunAt(job.cronExpression, runNowMs + 1000) : job.nextRunAt,
    });
  } catch (err) {
    console.warn('[useOrgStore] runOrgCronJob execution notice:', err);
    affectedIds.forEach((id) => setOrgNodeStatus(id, 'error'));
    return;
  }

  // Transition to recently_finished, which auto-fades to idle after 30000ms
  affectedIds.forEach((id) => {
    setOrgNodeStatus(id, 'recently_finished');
  });
}

/**
 * Dispatch a queued OrgTask through the main process (Phase R2): task status
 * transitions stay in SQLite, execution happens in main, dependents are
 * triggered by main on completion.
 */
async function dispatchOrgTaskViaMain(orgTaskId: string): Promise<void> {
  try {
    const task = await ipcBridge.orgTasks.get(orgTaskId);
    if (!task || task.status !== 'planned') return;
    const base = task.description?.trim() ? `${task.title}\n\n${task.description.trim()}` : task.title;
    const marker = `[org-task:${task.id}]`;
    const directive = base.includes(marker) ? base : `${base}\n\n${marker}`;
    await ipcBridge.orgTasks.update({
      id: task.id,
      status: 'in_progress',
      actorId: 'system:auto-runner',
      actorName: 'Org Scheduler',
      actorKind: 'system',
    });
    const dispatchRes = (await ipcBridge.org.executeStateTool('assign_task', {
      project_id: task.projectId ?? undefined,
      member_id: task.ownerMemberId ?? undefined,
      text: directive,
      skip_org_task: true,
    })) as { dispatched?: boolean; error?: string } | null;
    if (!dispatchRes?.dispatched) {
      await ipcBridge.orgTasks.update({
        id: task.id,
        status: 'blocked',
        blockerReason: dispatchRes?.error || 'Automated task dispatch failed.',
        actorId: 'system:auto-runner',
        actorName: 'Org Scheduler',
        actorKind: 'system',
      });
      return;
    }
    const nextStatus = task.acceptanceCriteria ? 'ready_for_review' : 'completed';
    await ipcBridge.orgTasks.update({
      id: task.id,
      status: nextStatus,
      actorId: 'system:auto-runner',
      actorName: 'Org Scheduler',
      actorKind: 'system',
    });
    if (nextStatus === 'completed') {
      void ipcBridge.org.triggerReadyDependentTasks(task.id);
    }
  } catch (err) {
    console.warn('[useOrgStore] Failed to dispatch org task via main:', orgTaskId, err);
  }
}

export async function processOrgTaskQueueImperative(): Promise<void> {
  if (globalState.isProcessingOrgTaskQueue) return;
  if (globalState.orgTaskQueue.length === 0) return;

  globalState = { ...globalState, isProcessingOrgTaskQueue: true };
  notify();

  try {
    while (globalState.orgTaskQueue.length > 0) {
      const next = globalState.orgTaskQueue[0];
      if (next.freshSession !== false) {
        clearOrgConversationCacheImperative(next.departmentId || undefined);
      }

      if (next.cronJobId) {
        await runOrgCronJobImperative(next.cronJobId);
      } else if (next.orgTaskId) {
        await dispatchOrgTaskViaMain(next.orgTaskId);
      }

      globalState = {
        ...globalState,
        orgTaskQueue: globalState.orgTaskQueue.slice(1),
      };
      notify();
    }
  } finally {
    globalState = { ...globalState, isProcessingOrgTaskQueue: false };
    notify();
  }
}

export function enqueueOrgTaskImperative(task: OrgQueuedTask): void {
  globalState = { ...globalState, orgTaskQueue: [...globalState.orgTaskQueue, task] };
  notify();
  void processOrgTaskQueueImperative();
}

export function updateMemberBackendSlotId(memberId: string, slotId: string): void {
  let changed = false;

  const nextDepartments = globalState.hierarchy.departments.map((dept) => {
    let deptChanged = false;
    let deptCeo = dept.departmentCeoAgent;
    if (deptCeo && (deptCeo.id === memberId || deptCeo.canonicalAgentId === memberId)) {
      deptCeo = { ...deptCeo, backendSlotId: slotId };
      deptChanged = true;
    }

    const nextTeams = mapTeamsRecursive(dept.teams, (team) => {
      let teamChanged = false;
      let lead = team.teamLeadAgent;
      let hr = team.hrCoordinatorAgent;
      if (lead && (lead.id === memberId || lead.canonicalAgentId === memberId)) {
        lead = { ...lead, backendSlotId: slotId };
        teamChanged = true;
      }
      if (hr && (hr.id === memberId || hr.canonicalAgentId === memberId)) {
        hr = { ...hr, backendSlotId: slotId };
        teamChanged = true;
      }

      const nextSpecs = team.specialistMembers.map((spec) => {
        if (spec.id === memberId || spec.canonicalAgentId === memberId) {
          teamChanged = true;
          return { ...spec, backendSlotId: slotId };
        }
        return spec;
      });

      if (teamChanged) {
        deptChanged = true;
        return {
          ...team,
          teamLeadAgent: lead,
          hrCoordinatorAgent: hr,
          specialistMembers: nextSpecs,
          members: team.members?.map((m) =>
            m.id === memberId || m.canonicalAgentId === memberId ? { ...m, backendSlotId: slotId } : m
          ),
        };
      }
      return team;
    });

    if (deptChanged) {
      changed = true;
      return {
        ...dept,
        departmentCeoAgent: deptCeo,
        teams: nextTeams,
      };
    }
    return dept;
  });

  let nextRootCeo = globalState.hierarchy.rootCeo;
  if (nextRootCeo.ceoAgent.id === memberId || nextRootCeo.ceoAgent.canonicalAgentId === memberId) {
    nextRootCeo = {
      ...nextRootCeo,
      ceoAgent: { ...nextRootCeo.ceoAgent, backendSlotId: slotId },
    };
    changed = true;
  }

  const nextMembers = (globalState.members || []).map((m) => {
    if (m.id === memberId || m.canonicalAgentId === memberId) {
      changed = true;
      return Object.assign(m, { backendSlotId: slotId });
    }
    return m;
  });

  if (changed) {
    const nextHierarchy: OrgHierarchy = {
      ...globalState.hierarchy,
      departments: nextDepartments,
      rootCeo: nextRootCeo,
      lastUpdated: Date.now(),
    };
    globalState = {
      ...globalState,
      hierarchy: nextHierarchy,
      members: nextMembers,
    };
    saveStored(STORAGE_KEYS.HIERARCHY, nextHierarchy);
    saveStored(STORAGE_KEYS.MEMBERS, nextMembers);
    notify();
  }
}

export function addTeamMember(teamId: string, member: OrgAgentMember): void {
  let modified = false;
  const nextDepartments = globalState.hierarchy.departments.map((department) => ({
    ...department,
    teams: mapTeamsRecursive(department.teams, (team) => {
      if (team.id === teamId || team.backendTeamId === teamId) {
        const alreadyExists = (team.specialistMembers || []).some(
          (m) =>
            m.id === member.id ||
            (member.backendSlotId && m.backendSlotId === member.backendSlotId) ||
            (!member.backendSlotId && member.canonicalAgentId && m.canonicalAgentId === member.canonicalAgentId)
        );
        if (alreadyExists) {
          return team;
        }
        modified = true;
        const nextSpecs = [...(team.specialistMembers || []), member];
        return {
          ...team,
          specialistMembers: nextSpecs,
          ...(team.members ? { members: [...team.members, member] } : {}),
        };
      }
      return team;
    }),
  }));

  if (modified) {
    const nextHierarchy = {
      ...globalState.hierarchy,
      lastUpdated: Date.now(),
      departments: nextDepartments,
    };
    const nextProjects = globalState.projects.map((project) =>
      project.teamIds?.includes(teamId) ? addProjectMemberSource(project, member.id, teamId) : project
    );
    globalState = { ...globalState, hierarchy: nextHierarchy, projects: nextProjects };
    persistHierarchyAndProjects({ hierarchy: nextHierarchy, projects: nextProjects }, globalState.activeScope);
    void memberHandbook
      .create({
        memberKey: `org:${member.id}`,
        memberName: member.name,
        role: member.role,
        seedPrompt: member.systemPrompt,
        model: member.model?.modelId,
      })
      .catch((err) => {
        console.warn('[useOrgStore] Failed to create handbook for org member:', member.name, err);
      });
    notify();
  }
}

export function removeTeamMember(teamId: string, slotOrMemberId: string): boolean {
  let removedMemberId: string | undefined;
  let modified = false;
  const nextDepartments = globalState.hierarchy.departments.map((department) => ({
    ...department,
    teams: mapTeamsRecursive(department.teams, (team) => {
      if (team.id === teamId || team.backendTeamId === teamId) {
        const remainingSpecs = (team.specialistMembers || []).filter((m) => {
          const match =
            m.id === slotOrMemberId || m.backendSlotId === slotOrMemberId || m.canonicalAgentId === slotOrMemberId;
          if (match) removedMemberId = m.id;
          return !match;
        });
        if (remainingSpecs.length !== (team.specialistMembers || []).length) {
          modified = true;
        }
        const remainingMembers = team.members?.filter((m) => {
          const match =
            m.id === slotOrMemberId || m.backendSlotId === slotOrMemberId || m.canonicalAgentId === slotOrMemberId;
          if (match) removedMemberId = m.id;
          return !match;
        });
        return {
          ...team,
          specialistMembers: remainingSpecs,
          ...(team.members ? { members: remainingMembers } : {}),
        };
      }
      return team;
    }),
  }));

  if (modified) {
    const nextHierarchy = {
      ...globalState.hierarchy,
      lastUpdated: Date.now(),
      departments: nextDepartments,
    };
    const nextProjects = removedMemberId
      ? globalState.projects.map((project) =>
          project.teamIds?.includes(teamId) ? removeProjectMemberSource(project, removedMemberId!, teamId) : project
        )
      : globalState.projects;
    globalState = { ...globalState, hierarchy: nextHierarchy, projects: nextProjects };
    persistHierarchyAndProjects({ hierarchy: nextHierarchy, projects: nextProjects }, globalState.activeScope);
    if (removedMemberId) {
      void memberHandbook.delete({ memberKey: `org:${removedMemberId}`, archive: true }).catch((err) => {
        console.warn('[useOrgStore] Failed to archive handbook for removed member:', removedMemberId, err);
      });
    }
    notify();
  }
  return modified;
}

let hydrationPromise: Promise<void> | null = null;

/**
 * Apply persisted renderer settings (agent inactivity timeout, auto-approve
 * mode, auto-resume) from SQLite. These keys are written via saveData but the
 * synchronous initial state can only read the legacy localStorage import
 * source, so hydration patches them from the durable store.
 */
async function applyPersistedSettings(): Promise<void> {
  const parseStored = (raw: string | null): unknown => {
    if (raw == null) return undefined;
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      return raw;
    }
  };
  const [timeoutRaw, autoApproveRaw, autoResumeRaw] = await Promise.all([
    ipcBridge.org.loadData(STORAGE_KEYS.AGENT_TIMEOUT_SECONDS),
    ipcBridge.org.loadData(STORAGE_KEYS.AUTO_APPROVE_PERMISSIONS),
    ipcBridge.org.loadData(STORAGE_KEYS.AUTO_RESUME_ON_ERROR),
  ]);
  const patch: Partial<OrgStoreState> = {};
  const timeout = parseStored(timeoutRaw);
  if (typeof timeout === 'number' && Number.isFinite(timeout)) {
    patch.orgAgentTimeoutSeconds = Math.max(0, Math.min(3600, Math.round(timeout)));
  }
  const autoApprove = parseStored(autoApproveRaw);
  if (autoApprove === true || autoApprove === 'all' || autoApprove === 'yolo') patch.autoApprovePermissions = 'yolo';
  else if (autoApprove === 'plan') patch.autoApprovePermissions = 'plan';
  else if (autoApprove === 'read_only') patch.autoApprovePermissions = 'read_only';
  else if (autoApprove === 'off' || autoApprove === false) patch.autoApprovePermissions = 'off';
  const autoResume = parseStored(autoResumeRaw);
  if (typeof autoResume === 'boolean') patch.autoResumeOnError = autoResume;
  if (Object.keys(patch).length > 0) {
    globalState = { ...globalState, ...patch };
    notify();
  }
}

async function syncFromPersistentStore(): Promise<void> {
  const popoutWindow = isPopoutWindowContext();
  try {
    if (!popoutWindow && hasLegacyOrgStorage && typeof ipcBridge.org.exportLocalStorage === 'function') {
      const beforeImport = globalState;
      const { hierarchy, members, cronJobs, activeScope } = globalState;
      const imported = await ipcBridge.org
        .exportLocalStorage({
          bundle: {
            hierarchy,
            members,
            cronJobs,
            activeScope,
            projects: [...projectsByScope.organization, ...projectsByScope.workplace],
            conversations: [...conversationsByScope.organization, ...conversationsByScope.workplace],
          },
        })
        .catch((error: unknown) => ({ ok: false, error }));
      if (!imported.ok) console.warn('[useOrgStore] Legacy SQLite import deferred:', imported.error);
      if (imported.ok) {
        const durable = (await ipcBridge.org.getFullBundle()) as OrgStorageBundle | null;
        if (durable && globalState === beforeImport) {
          for (const scope of ['organization', 'workplace'] as const) {
            projectsByScope[scope] = durable.projects.filter((project) => belongsToScope(project, scope));
            conversationsByScope[scope] = (durable.conversations ?? []).filter((chat) => belongsToScope(chat, scope));
          }
          const active = durable.activeScope ?? activeScope;
          const chats = conversationsByScope[active];
          const current = beforeImport.selectedConversationId;
          const selectedConversationId = chats.some((chat) => chat.id === current) ? current : (chats[0]?.id ?? null);
          // Restore the durable scope's own saved pane layout (per-scope keys);
          // an explicitly emptied layout stays closed.
          const storedLayout = readStoredOpenConversations(active);
          let nextOpenConversationIds: string[];
          let nextSelectedConversationId = selectedConversationId;
          if (storedLayout === null) {
            nextOpenConversationIds = selectedConversationId ? [selectedConversationId] : [];
          } else if (storedLayout.length === 0) {
            nextOpenConversationIds = [];
            nextSelectedConversationId = null;
          } else {
            const reconciled = reconcileOpenConversationIds(storedLayout, chats, selectedConversationId);
            nextOpenConversationIds = reconciled.openIds;
            nextSelectedConversationId = reconciled.selectedId;
          }
          globalState = {
            ...beforeImport,
            activeScope: active,
            hierarchy: sanitizeHierarchyTransientStatuses(durable.hierarchy),
            members: durable.members,
            cronJobs: durable.cronJobs,
            projects: projectsByScope[active],
            conversations: chats,
            selectedConversationId: nextSelectedConversationId,
            openConversationIds: nextOpenConversationIds,
          };
          if (typeof localStorage !== 'undefined') {
            try {
              localStorage.setItem(STORAGE_KEYS.HIERARCHY, JSON.stringify(globalState.hierarchy));
              localStorage.setItem(STORAGE_KEYS.SELECTED_CONVERSATION, JSON.stringify(nextSelectedConversationId));
            } catch {}
          }
          saveOpenConversations(active, nextOpenConversationIds);
          notify();
          await applyPersistedSettings();
          return;
        }
      }
    }
    const mode = globalState.activeScope;
    const [hierRaw, projRaw, orgProjRaw, convRaw] = await Promise.all([
      ipcBridge.org.loadData(STORAGE_KEYS.HIERARCHY),
      ipcBridge.org.getProjects({ mode }),
      mode !== 'organization'
        ? ipcBridge.org.getProjects({ mode: 'organization' }).catch((): null => null)
        : Promise.resolve(null),
      ipcBridge.org.loadData(STORAGE_KEYS.CONVERSATIONS),
    ]);
    let hierarchyChanged = false;
    let scopeChanged = false;
    let otherProjectsChanged = false;
    let otherConversationsChanged = false;
    let layoutChanged = false;
    const otherScope = mode === 'workplace' ? 'organization' : 'workplace';
    let nextHierarchy = globalState.hierarchy;
    let nextProjects = projectsByScope[mode];
    let nextConversations = conversationsByScope[mode];

    if (hierRaw) {
      try {
        const parsed = JSON.parse(hierRaw);
        if (parsed?.departments && Array.isArray(parsed.departments)) {
          const { merged, hasChanges } = mergeDepartments(globalState.hierarchy.departments, parsed.departments);
          const rootCeoChanged =
            Boolean(parsed.rootCeo) && JSON.stringify(parsed.rootCeo) !== JSON.stringify(globalState.hierarchy.rootCeo);
          if (hasChanges || rootCeoChanged) {
            nextHierarchy = {
              ...globalState.hierarchy,
              rootCeo: parsed.rootCeo || globalState.hierarchy.rootCeo,
              departments: hasChanges ? merged : globalState.hierarchy.departments,
              lastUpdated: Date.now(),
            };
            hierarchyChanged = true;
          }
        }
      } catch {}
    }
    if (projRaw && Array.isArray(projRaw)) {
      const backendScopedProjects = (projRaw as OrgProject[]).filter((project) => belongsToScope(project, mode));
      const { merged, hasChanges } = mergeProjects(nextProjects, backendScopedProjects);
      if (hasChanges) {
        nextProjects = merged;
        scopeChanged = true;
      }
    }
    if (mode !== 'organization' && orgProjRaw && Array.isArray(orgProjRaw)) {
      const backendOrgProjects = (orgProjRaw as OrgProject[]).filter((project) =>
        belongsToScope(project, 'organization')
      );
      const { merged, hasChanges } = mergeProjects(projectsByScope.organization, backendOrgProjects);
      if (hasChanges) {
        projectsByScope.organization = merged;
        otherProjectsChanged = true;
      }
    }
    if (convRaw) {
      try {
        const parsed = JSON.parse(convRaw);
        if (Array.isArray(parsed)) {
          const allBackendConversations = parsed as OrgConversation[];
          const backendScopedConvs = allBackendConversations.filter((conversation) =>
            belongsToScope(conversation, mode)
          );
          const { merged, hasChanges } = mergeConversations(nextConversations, backendScopedConvs);
          if (hasChanges) {
            nextConversations = merged;
            scopeChanged = true;
          }
          const other = mergeConversations(
            conversationsByScope[otherScope],
            allBackendConversations.filter((conversation) => belongsToScope(conversation, otherScope))
          );
          if (other.hasChanges) {
            conversationsByScope[otherScope] = other.merged;
            otherConversationsChanged = true;
          }
        }
      } catch {}
    }

    const combinedProjects = [...nextProjects, ...projectsByScope[otherScope]];
    const combinedProjectIds = new Set(combinedProjects.map((project) => project.id));
    const hasMissingProjectRefs =
      nextConversations.some((conv) => Boolean(conv.projectId && !combinedProjectIds.has(conv.projectId))) ||
      conversationsByScope[otherScope].some((conv) =>
        Boolean(conv.projectId && !combinedProjectIds.has(conv.projectId))
      );
    if (hasMissingProjectRefs) {
      const healedCurrent = reconcileConversationsWithProjects(nextHierarchy, combinedProjects, nextConversations);
      const healedOther = reconcileConversationsWithProjects(
        nextHierarchy,
        combinedProjects,
        conversationsByScope[otherScope]
      );
      if (healedCurrent.migratedCount > 0) {
        nextConversations = healedCurrent.conversations;
        scopeChanged = true;
      }
      if (healedOther.migratedCount > 0) {
        conversationsByScope[otherScope] = healedOther.conversations;
        otherConversationsChanged = true;
      }
      if (healedCurrent.migratedCount > 0 || healedOther.migratedCount > 0) {
        saveStored(STORAGE_KEYS.CONVERSATIONS, [...nextConversations, ...conversationsByScope[otherScope]]);
      }
    }

    projectsByScope[mode] = nextProjects;
    conversationsByScope[mode] = nextConversations;

    if (hierarchyChanged) globalState = { ...globalState, hierarchy: nextHierarchy };
    if (scopeChanged && globalState.activeScope === mode) {
      const currentSelection = globalState.selectedConversationId;
      const selectedConversationId = nextConversations.some((conversation) => conversation.id === currentSelection)
        ? currentSelection
        : (nextConversations[0]?.id ?? null);
      globalState = {
        ...globalState,
        projects: nextProjects,
        conversations: nextConversations,
        ...(popoutWindow ? {} : { selectedConversationId }),
      };
      if (!popoutWindow) {
        saveSelectedConversation(selectedConversationId);
      }
    }
    if (otherConversationsChanged && globalState.activeScope === otherScope) {
      globalState = { ...globalState, conversations: conversationsByScope[otherScope] };
    }
    if (otherProjectsChanged && globalState.activeScope === 'organization') {
      globalState = { ...globalState, projects: projectsByScope.organization };
    }
    // Validate the active scope's saved pane layout now that its conversations
    // are loaded; the restore keeps ids verbatim until this point so async
    // hydration cannot discard a layout before the conversations arrive.
    if (!popoutWindow && globalState.activeScope === mode) {
      const storedLayout = readStoredOpenConversations(mode);
      if (storedLayout !== null && storedLayout.length === 0) {
        // The user explicitly closed every pane in this scope: keep it closed.
        if (globalState.openConversationIds.length > 0 || globalState.selectedConversationId !== null) {
          globalState = { ...globalState, openConversationIds: [], selectedConversationId: null };
          saveSelectedConversation(null);
          layoutChanged = true;
        }
      } else if ((storedLayout && storedLayout.length > 0) || globalState.openConversationIds.length > 0) {
        const candidateOpenIds =
          storedLayout && storedLayout.length > 0 ? storedLayout : globalState.openConversationIds;
        const reconciled = reconcileOpenConversationIds(
          candidateOpenIds,
          conversationsByScope[mode],
          globalState.selectedConversationId
        );
        const openChanged = reconciled.openIds.join('|') !== globalState.openConversationIds.join('|');
        const selectedChanged = reconciled.selectedId !== globalState.selectedConversationId;
        if (openChanged || selectedChanged) {
          globalState = {
            ...globalState,
            ...(openChanged ? { openConversationIds: reconciled.openIds } : {}),
            ...(selectedChanged ? { selectedConversationId: reconciled.selectedId } : {}),
          };
          if (openChanged) saveOpenConversations(mode, reconciled.openIds);
          if (selectedChanged) saveSelectedConversation(reconciled.selectedId);
          layoutChanged = true;
        }
      }
    }
    if (hierarchyChanged || scopeChanged || otherProjectsChanged || otherConversationsChanged || layoutChanged) {
      notify();
    }
    await applyPersistedSettings();
    await syncActiveWorkingFromMain();
  } catch (err) {
    console.warn('[useOrgStore] Backend sync notice:', err);
  } finally {
    if (!globalState.isHydrated) {
      globalState = { ...globalState, isHydrated: true };
      notify();
    }
  }
}

function findConversationIdsForRun(runId: string, backendConversationId?: string): string[] {
  const matched = new Set<string>();
  const allConvs = [...conversationsByScope.organization, ...conversationsByScope.workplace];
  for (const conv of allConvs) {
    if (!conv?.id) continue;
    if (backendConversationId && conv.backendConversationId === backendConversationId) {
      matched.add(conv.id);
      continue;
    }
    if (
      runId &&
      Array.isArray(conv.messages) &&
      conv.messages.some((msg) => msg?.mainRunKey && `run-${msg.mainRunKey}` === runId)
    ) {
      matched.add(conv.id);
    }
  }
  return [...matched];
}

function applyRemoteWorkingDelta(addIds: readonly string[], removeIds: readonly string[] = []): boolean {
  const current = globalState.workingConversationIds;
  const nextSet = new Set(current);
  let changed = false;
  for (const id of addIds) {
    if (id && !nextSet.has(id)) {
      nextSet.add(id);
      changed = true;
    }
  }
  for (const id of removeIds) {
    if (id && nextSet.has(id)) {
      nextSet.delete(id);
      changed = true;
    }
  }
  if (!changed) return false;
  globalState = { ...globalState, workingConversationIds: [...nextSet] };
  notify();
  return true;
}

async function syncActiveWorkingFromMain(): Promise<void> {
  try {
    const orgApi = ipcBridge.org as {
      getActiveWorking?: () => Promise<{ conversationIds?: string[]; runIds?: string[] } | null>;
    };
    const active = await orgApi.getActiveWorking?.();
    if (!active) return;
    const toAdd = new Set<string>(
      Array.isArray(active.conversationIds)
        ? active.conversationIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
        : []
    );
    if (Array.isArray(active.runIds)) {
      for (const runId of active.runIds) {
        if (typeof runId !== 'string' || !runId) continue;
        for (const id of findConversationIdsForRun(runId)) toAdd.add(id);
      }
    }
    if (toAdd.size > 0) {
      applyRemoteWorkingDelta([...toAdd]);
    }
  } catch {
    // Non-fatal in tests or environments without Electron main working registry
  }
}

export function useYoloMode(): boolean {
  const readYoloMode = () => {
    const mode = getOrgStoreSnapshot().autoApprovePermissions;
    return mode === 'yolo' || mode === 'all';
  };
  return useSyncExternalStore(subscribeToOrgStore, readYoloMode, readYoloMode);
}

export function useOrgStore() {
  const state = useSyncExternalStore(subscribeToOrgStore, getOrgStoreSnapshot, getOrgStoreSnapshot);

  useEffect(() => {
    activeOrgStoreConsumers += 1;
    if (!hydrationPromise) {
      hydrationPromise = syncFromPersistentStore().then(pruneExpiredOrgChats);
    }
    if (!orgRetentionTimer) {
      orgRetentionTimer = setInterval(() => void hydrationPromise?.then(pruneExpiredOrgChats), 60_000);
    }
    // Subscribe once across all mounted useOrgStore() consumers so we don't leak
    // per-component ipcRenderer listeners or apply the same org event N times.
    if (!unsubscribeOrgEvent) {
      const orgApi = ipcBridge.org as {
        onOrgEvent?: (callback: (event: unknown) => void) => () => void;
      };
      unsubscribeOrgEvent =
        orgApi.onOrgEvent?.((rawEvent) => {
          const event = rawEvent as { type?: string; payload?: unknown } | undefined;
          if (!event?.type) return;
          if (event.type === 'org.stateChanged') {
            void refreshFromPersistentStore().then(syncActiveWorkingFromMain);
            return;
          }
          if (event.type === 'org.conversationsChanged') {
            const payload = event.payload as { deletedIds?: string[]; replaceAll?: boolean } | undefined;
            void refreshConversationsFromPersistentStore({
              deletedIds: Array.isArray(payload?.deletedIds) ? payload.deletedIds : undefined,
              replaceAll: payload?.replaceAll === true,
            });
            return;
          }
          if (event.type === 'org.workingStateChanged') {
            const payload = event.payload as
              | { conversationId?: string; working?: boolean; workingConversationIds?: string[] }
              | undefined;
            if (typeof payload?.conversationId === 'string' && typeof payload?.working === 'boolean') {
              if (payload.working) {
                applyRemoteWorkingDelta([payload.conversationId]);
                const known =
                  conversationsByScope.organization.some((c) => c.id === payload.conversationId) ||
                  conversationsByScope.workplace.some((c) => c.id === payload.conversationId);
                if (!known) {
                  void refreshConversationsFromPersistentStore();
                }
              } else {
                applyRemoteWorkingDelta([], [payload.conversationId]);
              }
            }
            return;
          }
          if (event.type === 'org.directiveActivity') {
            const payload = event.payload as { runId?: string; conversationId?: string } | undefined;
            const runId = typeof payload?.runId === 'string' ? payload.runId : '';
            const backendConvId = typeof payload?.conversationId === 'string' ? payload.conversationId : undefined;
            const matchedIds = findConversationIdsForRun(runId, backendConvId);
            if (matchedIds.length > 0) {
              applyRemoteWorkingDelta(matchedIds);
            }
            return;
          }
          if (event.type === 'org.directiveEnded') {
            const payload = event.payload as { runId?: string } | undefined;
            const runId = typeof payload?.runId === 'string' ? payload.runId : '';
            const matchedIds = findConversationIdsForRun(runId);
            if (matchedIds.length > 0) {
              applyRemoteWorkingDelta([], matchedIds);
            }
            return;
          }
          const next = applyOrgEvent(globalState, { type: event.type, payload: event.payload });
          if (next !== globalState) {
            globalState = next;
            notify();
          }
        }) ?? null;
    }
    return () => {
      activeOrgStoreConsumers = Math.max(0, activeOrgStoreConsumers - 1);
      if (activeOrgStoreConsumers === 0) {
        if (orgRetentionTimer) {
          clearInterval(orgRetentionTimer);
          orgRetentionTimer = null;
        }
        if (unsubscribeOrgEvent) {
          unsubscribeOrgEvent();
          unsubscribeOrgEvent = null;
        }
      }
    };
  }, []);

  const setActiveScope = useCallback((scope: OrgScope) => {
    const previousMode = globalState.activeScope;
    if (previousMode === scope) return;

    lastActiveConversationByScope[previousMode] = globalState.selectedConversationId;

    const restoredSelection = lastActiveConversationByScope[scope];
    const newScopeConversations = conversationsByScope[scope] || [];
    const validSelection = newScopeConversations.some((c) => c.id === restoredSelection)
      ? restoredSelection
      : (newScopeConversations[0]?.id ?? null);

    // Swap in the target scope's own saved pane layout; layouts are stored per
    // scope, so switching never overwrites the other scope's panes.
    const savedLayout = readStoredOpenConversations(scope);
    let nextOpenConversationIds: string[];
    let nextSelectedConversationId = validSelection;
    if (savedLayout === null) {
      nextOpenConversationIds = validSelection ? [validSelection] : [];
    } else if (savedLayout.length === 0) {
      nextOpenConversationIds = [];
      nextSelectedConversationId = null;
    } else if (newScopeConversations.length === 0) {
      nextOpenConversationIds = savedLayout;
      nextSelectedConversationId = savedLayout[savedLayout.length - 1];
    } else {
      const reconciled = reconcileOpenConversationIds(savedLayout, newScopeConversations, validSelection);
      nextOpenConversationIds = reconciled.openIds;
      nextSelectedConversationId = reconciled.selectedId;
    }

    globalState = {
      ...globalState,
      activeScope: scope,
      projects: projectsByScope[scope] || [],
      conversations: newScopeConversations,
      selectedConversationId: nextSelectedConversationId,
      openConversationIds: nextOpenConversationIds,
      selectedDepartmentId: null,
      selectedTeamId: null,
      selectedProjectId: null,
      focusedNodeId: scope === 'organization' ? 'root-ceo' : null,
    };

    if (!isPopoutWindowContext()) {
      try {
        localStorage.setItem(STORAGE_KEYS.SCOPE, scope);
        localStorage.setItem(STORAGE_KEYS.SELECTED_CONVERSATION, JSON.stringify(nextSelectedConversationId));
      } catch {}
    }

    notify();

    // If mode changed, refresh data from backend for the new mode and merge safely
    const reloadDataForMode = async () => {
      try {
        const [projRaw, convRaw] = await Promise.all([
          ipcBridge.org.getProjects({ mode: scope }),
          ipcBridge.org.loadData(STORAGE_KEYS.CONVERSATIONS),
        ]);
        let changed = false;
        let mergedProjects = projectsByScope[scope] || [];
        let mergedConversations = conversationsByScope[scope] || [];

        if (projRaw && Array.isArray(projRaw)) {
          const backendScopedProjects = (projRaw as OrgProject[]).filter((project) => belongsToScope(project, scope));
          const { merged, hasChanges } = mergeProjects(mergedProjects, backendScopedProjects);
          if (hasChanges) {
            mergedProjects = merged;
            changed = true;
          }
        }
        if (convRaw) {
          try {
            const parsed = JSON.parse(convRaw);
            if (Array.isArray(parsed)) {
              const backendScopedConvs = (parsed as OrgConversation[]).filter((conversation) =>
                belongsToScope(conversation, scope)
              );
              const { merged, hasChanges } = mergeConversations(mergedConversations, backendScopedConvs);
              if (hasChanges) {
                mergedConversations = merged;
                changed = true;
              }
            }
          } catch {}
        }

        if (changed) {
          projectsByScope[scope] = mergedProjects;
          conversationsByScope[scope] = mergedConversations;
          if (globalState.activeScope === scope) {
            // The scope's conversations just arrived: validate the saved pane
            // layout against them instead of discarding it while they load.
            const reconciled = reconcileOpenConversationIds(
              globalState.openConversationIds,
              mergedConversations,
              globalState.selectedConversationId
            );
            const openChanged = reconciled.openIds.join('|') !== globalState.openConversationIds.join('|');
            const selectedChanged = reconciled.selectedId !== globalState.selectedConversationId;
            globalState = {
              ...globalState,
              projects: mergedProjects,
              conversations: mergedConversations,
              ...(openChanged ? { openConversationIds: reconciled.openIds } : {}),
              ...(selectedChanged ? { selectedConversationId: reconciled.selectedId } : {}),
            };
            if (openChanged) saveOpenConversations(scope, reconciled.openIds);
            if (selectedChanged) saveSelectedConversation(reconciled.selectedId);
            notify();
          }
        }
      } catch (err) {
        console.warn('[useOrgStore] Failed to reload data for mode:', scope, err);
      }
    };
    void reloadDataForMode();
  }, []);

  const updateNodeStatus = useCallback((nodeId: string, status: OrgNodeStatus, durationMs?: number) => {
    setOrgNodeStatus(nodeId, status, durationMs);
  }, []);

  const setHoveredCanonicalAgentId = useCallback((agentId: string | null) => {
    if (globalState.hoveredCanonicalAgentId === agentId) return;
    globalState = { ...globalState, hoveredCanonicalAgentId: agentId };
    notify();
  }, []);

  const setSelectedCanonicalAgentId = useCallback((agentId: string | null) => {
    globalState = { ...globalState, selectedCanonicalAgentId: agentId };
    notify();
  }, []);

  const setSelectedDepartment = useCallback((departmentId: string | null) => {
    globalState = {
      ...globalState,
      selectedDepartmentId: departmentId,
      selectedTeamId: null,
      selectedProjectId: null,
      focusedNodeId: departmentId,
    };
    notify();
  }, []);

  const setSelectedTeam = useCallback((teamId: string | null) => {
    globalState = { ...globalState, selectedTeamId: teamId, selectedProjectId: null, focusedNodeId: teamId };
    notify();
  }, []);

  const setSelectedProject = useCallback((projectId: string | null) => {
    globalState = {
      ...globalState,
      selectedProjectId: projectId,
      focusedNodeId: projectId ? `project-${projectId}` : null,
    };
    notify();
  }, []);

  const clearOrgSelection = useCallback(() => {
    globalState = {
      ...globalState,
      selectedDepartmentId: null,
      selectedTeamId: null,
      selectedProjectId: null,
      focusedNodeId: null,
    };
    notify();
  }, []);

  const setFocusedNode = useCallback((nodeId: string | null) => {
    globalState = { ...globalState, focusedNodeId: nodeId };
    notify();
  }, []);

  const setOrgViewMode = useCallback((mode: 'life' | 'home' | 'chat' | 'canvas' | 'split' | 'command_center') => {
    globalState = { ...globalState, orgViewMode: mode };
    notify();
  }, []);

  const setCommandCenterTab = useCallback((tab: OrgCommandCenterTab) => {
    globalState = { ...globalState, commandCenterTab: tab };
    notify();
  }, []);

  const setAutoResumeOnError = useCallback((enabled: boolean) => {
    globalState = { ...globalState, autoResumeOnError: enabled };
    saveStored(STORAGE_KEYS.AUTO_RESUME_ON_ERROR, enabled);
    notify();
  }, []);

  const setSelectedConversationId = useCallback((id: string | null, paneConversationId?: string) => {
    const openIds = globalState.openConversationIds;
    let nextOpen = id ? [id] : [];
    if (paneConversationId) {
      if (!id || !openIds.includes(paneConversationId)) return;
      nextOpen = openIds.includes(id)
        ? openIds
        : openIds.map((openId) => (openId === paneConversationId ? id : openId));
    }
    if (globalState.selectedConversationId === id && nextOpen === openIds) return;
    globalState = {
      ...globalState,
      selectedConversationId: id,
      openConversationIds: nextOpen,
    };
    saveSelectedConversation(id);
    saveOpenConversations(globalState.activeScope, nextOpen);
    notify();
  }, []);

  const setConversationWorking = useCallback((conversationId: string, working: boolean) => {
    const current = globalState.workingConversationIds;
    const exists = current.includes(conversationId);
    if (working && exists) return;
    if (!working && !exists) return;
    const next = working ? [...current, conversationId] : current.filter((id) => id !== conversationId);
    globalState = { ...globalState, workingConversationIds: next };
    notify();
    const orgApi = ipcBridge.org as {
      setWorkingState?: (id: string, isWorking: boolean) => Promise<boolean>;
    };
    void orgApi.setWorkingState?.(conversationId, working)?.catch(() => {});
  }, []);

  const openConversationSideBySide = useCallback((conversationId: string) => {
    const current = globalState.openConversationIds.filter((id) =>
      globalState.conversations.some((chat) => chat.id === id)
    );
    const selected = globalState.selectedConversationId;
    const base = selected && !current.includes(selected) ? [selected] : current;
    // At most 3 chats side by side (same cap as the conversation split view).
    if (!base.includes(conversationId) && base.length >= 3) return;
    const next = base.includes(conversationId) ? base : [...base, conversationId];
    globalState = {
      ...globalState,
      openConversationIds: next,
      selectedConversationId: conversationId,
      orgViewMode: 'chat',
    };
    saveSelectedConversation(conversationId);
    saveOpenConversations(globalState.activeScope, next);
    notify();
  }, []);

  const closeOpenConversation = useCallback((conversationId: string) => {
    const next = globalState.openConversationIds.filter((id) => id !== conversationId);
    const nextSelected =
      globalState.selectedConversationId === conversationId
        ? (next[next.length - 1] ?? null)
        : globalState.selectedConversationId;
    globalState = {
      ...globalState,
      openConversationIds: next,
      selectedConversationId: nextSelected,
    };
    saveSelectedConversation(nextSelected);
    saveOpenConversations(globalState.activeScope, next);
    notify();
  }, []);

  const deleteOrgConversation = useCallback((conversationId: string) => {
    const inActiveScope = globalState.conversations.some((c) => c.id === conversationId);
    const targetScope: OrgScope =
      inActiveScope || globalState.activeScope === 'organization'
        ? globalState.activeScope
        : conversationsByScope.organization.some((c) => c.id === conversationId)
          ? 'organization'
          : globalState.activeScope;
    const sourceConversations =
      targetScope === globalState.activeScope ? globalState.conversations : conversationsByScope[targetScope];
    deletedConversationIds.add(conversationId);
    const nextConversations = sourceConversations.filter((c) => c.id !== conversationId);
    const nextWorking = globalState.workingConversationIds.filter((id) => id !== conversationId);

    if (targetScope === globalState.activeScope) {
      const nextOpen = globalState.openConversationIds.filter((id) => id !== conversationId);
      const nextSelected =
        globalState.selectedConversationId === conversationId
          ? (nextOpen[nextOpen.length - 1] ?? nextConversations[0]?.id ?? null)
          : globalState.selectedConversationId;
      globalState = {
        ...globalState,
        conversations: nextConversations,
        openConversationIds: nextOpen,
        workingConversationIds: nextWorking,
        selectedConversationId: nextSelected,
      };
      saveScopedConversations(nextConversations, targetScope, true, { deletedIds: [conversationId] });
      saveSelectedConversation(nextSelected);
      saveOpenConversations(targetScope, nextOpen);
    } else {
      conversationsByScope[targetScope] = nextConversations;
      if (lastActiveConversationByScope[targetScope] === conversationId) {
        lastActiveConversationByScope[targetScope] = nextConversations[0]?.id ?? null;
      }
      globalState = { ...globalState, workingConversationIds: nextWorking };
      saveScopedConversations(nextConversations, targetScope, true, { deletedIds: [conversationId] });
      const storedOpen = readStoredOpenConversations(targetScope);
      if (storedOpen?.includes(conversationId)) {
        saveOpenConversations(
          targetScope,
          storedOpen.filter((id) => id !== conversationId)
        );
      }
    }
    notify();
  }, []);

  const renameOrgConversation = useCallback((conversationId: string, title: string) => {
    const trimmed = title.trim();
    if (!trimmed) return;
    const inActiveScope = globalState.conversations.some((c) => c.id === conversationId);
    const targetScope: OrgScope =
      inActiveScope || globalState.activeScope === 'organization'
        ? globalState.activeScope
        : conversationsByScope.organization.some((c) => c.id === conversationId)
          ? 'organization'
          : globalState.activeScope;
    const sourceConversations =
      targetScope === globalState.activeScope ? globalState.conversations : conversationsByScope[targetScope];
    const nextConversations = sourceConversations.map((c) =>
      c.id === conversationId ? { ...c, title: trimmed, updatedAt: Date.now() } : c
    );
    if (targetScope === globalState.activeScope) {
      globalState = { ...globalState, conversations: nextConversations };
    } else {
      conversationsByScope[targetScope] = nextConversations;
    }
    saveScopedConversations(nextConversations, targetScope);
    notify();
  }, []);

  const resetToDefault = useCallback(() => {
    const defHierarchy = createDefaultOrgHierarchy();
    const defProjects = createDefaultOrgProjects();
    const defConversations = createDefaultOrgConversations().map((chat) =>
      Object.assign(chat, { mode: `organization` as const })
    );
    const defCron = createDefaultOrgCronJobs();
    const reconciled = reconcileProjectsWithHierarchy(defHierarchy, defProjects);

    globalState = {
      ...globalState,
      hierarchy: reconciled.hierarchy,
      ...(globalState.activeScope === 'organization'
        ? {
            projects: reconciled.projects,
            conversations: defConversations,
            selectedConversationId: null,
            openConversationIds: [],
          }
        : {}),
      cronJobs: defCron,
      nodeStatuses: {},
    };
    deletedConversationIds.clear();
    persistHierarchyAndProjects(reconciled, 'organization');
    saveScopedConversations(defConversations, 'organization', true, { replaceAll: true });
    if (globalState.activeScope === 'organization') saveOpenConversations('organization', []);
    saveStored(STORAGE_KEYS.CRON_JOBS, defCron);
    notify();
  }, []);

  const addDepartment = useCallback(async (dept: OrgDepartmentNode) => {
    return enqueueOrgMutation(async () => {
      let finalDept = dept;
      let masterRoot = globalState.hierarchy.rootCeo.workspacePath;
      if (!masterRoot) {
        try {
          masterRoot = (await ipcBridge.org.getMasterRoot()) || undefined;
        } catch {
          masterRoot = undefined;
        }
      }

      if (dept.workspacePath) {
        if (!masterRoot) {
          finalDept = {
            ...dept,
            workspacePath: undefined,
            status: 'error',
            departmentCeoAgent: { ...dept.departmentCeoAgent, workspacePath: undefined, status: 'error' },
          };
        } else {
          const check = await validateOrgFolder(dept.workspacePath, masterRoot, 'department');
          if (!check.valid) {
            finalDept = {
              ...dept,
              workspacePath: undefined,
              status: 'error',
              departmentCeoAgent: { ...dept.departmentCeoAgent, workspacePath: undefined, status: 'error' },
            };
          } else if (check.resolvedPath) {
            finalDept = {
              ...dept,
              workspacePath: check.resolvedPath,
              departmentCeoAgent: { ...dept.departmentCeoAgent, workspacePath: check.resolvedPath },
            };
          }
        }
      }
      const nextHierarchy = syncHierarchyProjectReferences(
        {
          ...globalState.hierarchy,
          departments: [
            ...globalState.hierarchy.departments,
            { ...finalDept, linkedProjects: finalDept.linkedProjects ?? [] },
          ],
          lastUpdated: Date.now(),
        },
        globalState.projects
      );
      globalState = { ...globalState, hierarchy: nextHierarchy };
      saveStored(STORAGE_KEYS.HIERARCHY, nextHierarchy);
      notify();
    });
  }, []);

  const removeDepartment = useCallback((departmentId: string): boolean => {
    const dept = globalState.hierarchy.departments.find((d) => d.id === departmentId);
    if (!dept) return false;
    const teamIds = new Set(dept.teams.map((team) => team.id));
    const projectIds = new Set(
      globalState.projects.filter((project) => project.departmentId === departmentId).map((p) => p.id)
    );
    const removedCronJobs = globalState.cronJobs.filter((job) => job.departmentId === departmentId);
    const nextHierarchy = {
      ...globalState.hierarchy,
      departments: globalState.hierarchy.departments.filter((d) => d.id !== departmentId),
      lastUpdated: Date.now(),
    };
    const nextProjects = globalState.projects.filter((project) => !projectIds.has(project.id));
    const departmentNodeIds = new Set([departmentId, dept.departmentCeoAgent.id]);
    const nextConversations = globalState.conversations.filter(
      (conversation) =>
        !projectIds.has(conversation.projectId ?? '') &&
        !teamIds.has(conversation.teamId ?? '') &&
        !departmentNodeIds.has(conversation.targetNodeId)
    );
    const nextCronJobs = globalState.cronJobs.filter((job) => job.departmentId !== departmentId);
    const nextSelection = nextConversations.some(
      (conversation) => conversation.id === globalState.selectedConversationId
    )
      ? globalState.selectedConversationId
      : (nextConversations[0]?.id ?? null);
    globalState = {
      ...globalState,
      hierarchy: nextHierarchy,
      projects: nextProjects,
      conversations: nextConversations,
      cronJobs: nextCronJobs,
      selectedConversationId: nextSelection,
      selectedDepartmentId: globalState.selectedDepartmentId === departmentId ? null : globalState.selectedDepartmentId,
      selectedTeamId:
        globalState.selectedTeamId && teamIds.has(globalState.selectedTeamId) ? null : globalState.selectedTeamId,
      selectedProjectId:
        globalState.selectedProjectId && projectIds.has(globalState.selectedProjectId)
          ? null
          : globalState.selectedProjectId,
    };
    saveStored(STORAGE_KEYS.HIERARCHY, nextHierarchy);
    persistHierarchyAndProjects({ hierarchy: nextHierarchy, projects: nextProjects }, globalState.activeScope);
    saveScopedConversations(nextConversations);
    saveStored(STORAGE_KEYS.CRON_JOBS, nextCronJobs);
    saveSelectedConversation(nextSelection);
    removedCronJobs.forEach((job) => {
      void ipcBridge.cron.removeJob.invoke({ job_id: job.id }).catch(() => {});
    });
    notify();
    return true;
  }, []);

  const removeOrgTeam = useCallback((teamId: string): boolean => {
    const found = findTeamInHierarchy(globalState.hierarchy, teamId);
    if (!found) return false;
    const removedTeamIds = new Set(flattenTeams([found.team]).map((t) => t.id));
    const nextHierarchy = {
      ...globalState.hierarchy,
      departments: globalState.hierarchy.departments.map((item) => ({
        ...item,
        teams: removeTeamFromTree(item.teams, teamId).teams,
      })),
      lastUpdated: Date.now(),
    };
    const nextProjects = globalState.projects.map((project) => {
      const withoutTeam = {
        ...project,
        teamIds: (project.teamIds ?? []).filter((id) => !removedTeamIds.has(id)),
      };
      const memberSources = withoutTeam.memberSources;
      if (!memberSources) return withoutTeam;
      let nextProject = withoutTeam;
      for (const removedId of removedTeamIds) {
        nextProject = Object.keys(nextProject.memberSources ?? {}).reduce(
          (next, memberId) => removeProjectMemberSource(next, memberId, removedId),
          nextProject
        );
      }
      return nextProject;
    });
    const nextConversations = globalState.conversations.filter(
      (conversation) => !conversation.teamId || !removedTeamIds.has(conversation.teamId)
    );
    const nextSelection = nextConversations.some(
      (conversation) => conversation.id === globalState.selectedConversationId
    )
      ? globalState.selectedConversationId
      : (nextConversations[0]?.id ?? null);
    const coherentHierarchy = syncHierarchyProjectReferences(nextHierarchy, nextProjects);
    globalState = {
      ...globalState,
      hierarchy: coherentHierarchy,
      projects: nextProjects,
      conversations: nextConversations,
      selectedConversationId: nextSelection,
      selectedTeamId:
        globalState.selectedTeamId && removedTeamIds.has(globalState.selectedTeamId)
          ? null
          : globalState.selectedTeamId,
      selectedProjectId:
        globalState.selectedProjectId && !nextProjects.some((project) => project.id === globalState.selectedProjectId)
          ? null
          : globalState.selectedProjectId,
    };
    persistHierarchyAndProjects({ hierarchy: coherentHierarchy, projects: nextProjects }, globalState.activeScope);
    saveScopedConversations(nextConversations);
    saveSelectedConversation(nextSelection);
    notify();
    return true;
  }, []);

  const archiveDepartment = useCallback(
    (departmentId: string): boolean => {
      return removeDepartment(departmentId);
    },
    [removeDepartment]
  );

  const updateDepartment = useCallback(async (departmentId: string, patch: Partial<OrgDepartmentNode>) => {
    return enqueueOrgMutation(async () => {
      let finalPatch = patch;
      let masterRoot = globalState.hierarchy.rootCeo.workspacePath;
      if (!masterRoot) {
        try {
          masterRoot = (await ipcBridge.org.getMasterRoot()) || undefined;
        } catch {
          masterRoot = undefined;
        }
      }

      if (patch.workspacePath) {
        if (!masterRoot) {
          finalPatch = { ...patch, workspacePath: undefined, status: 'error' };
        } else {
          const check = await validateOrgFolder(patch.workspacePath, masterRoot, 'department');
          if (!check.valid) {
            finalPatch = { ...patch, workspacePath: undefined, status: 'error' };
          } else if (check.resolvedPath) {
            finalPatch = { ...patch, workspacePath: check.resolvedPath };
          }
        }
      }
      if ('workspacePath' in finalPatch) {
        const department = globalState.hierarchy.departments.find((item) => item.id === departmentId);
        if (department) {
          finalPatch = {
            ...finalPatch,
            departmentCeoAgent: {
              ...(finalPatch.departmentCeoAgent ?? department.departmentCeoAgent),
              workspacePath: finalPatch.workspacePath ?? undefined,
            },
          };
        }
      }
      const nextHierarchy = syncHierarchyProjectReferences(
        updateDepartmentInHierarchy(globalState.hierarchy, departmentId, finalPatch),
        globalState.projects
      );
      globalState = { ...globalState, hierarchy: nextHierarchy };
      saveStored(STORAGE_KEYS.HIERARCHY, nextHierarchy);
      notify();
    });
  }, []);

  const addSubTeam = useCallback((departmentId: string, team: OrgTeamNode, parentTeamId?: string | null) => {
    const targetDept = globalState.hierarchy.departments.find((d) => d.id === departmentId);
    if (!targetDept) {
      console.warn(`[useOrgStore] Department "${departmentId}" not found.`);
      return { ok: false as const, error: `Department "${departmentId}" not found.` };
    }
    const resolvedParentId = parentTeamId ?? team.parentTeamId ?? null;
    if (resolvedParentId) {
      const parentFound = findTeamInList(targetDept.teams, resolvedParentId);
      if (!parentFound) {
        console.warn(`[useOrgStore] Parent team "${resolvedParentId}" not found in department "${departmentId}".`);
        return { ok: false as const, error: `Parent team "${resolvedParentId}" not found.` };
      }
      if (parentFound.depth >= MAX_TEAM_DEPTH) {
        console.warn(`[useOrgStore] Cannot create sub-team beyond max depth ${MAX_TEAM_DEPTH}.`);
        return { ok: false as const, error: `Maximum team nesting depth of ${MAX_TEAM_DEPTH} reached.` };
      }
      const siblingConflict = (parentFound.team.subTeams ?? []).some(
        (t) => t.name.trim().toLowerCase() === team.name.trim().toLowerCase()
      );
      if (siblingConflict) {
        console.warn(`[useOrgStore] Sub-team "${team.name}" already exists under "${parentFound.team.name}".`);
        return { ok: false as const, error: `Sub-team "${team.name}" already exists.` };
      }
    } else if (targetDept.teams.some((t) => t.name.trim().toLowerCase() === team.name.trim().toLowerCase())) {
      console.warn(`[useOrgStore] Team "${team.name}" already exists in department "${departmentId}".`);
      return { ok: false as const, error: `Team "${team.name}" already exists in department.` };
    }
    const normalizedTeam: OrgTeamNode = {
      ...team,
      departmentId,
      parentTeamId: resolvedParentId,
      subTeams: team.subTeams ?? [],
    };
    const nextHierarchy = syncHierarchyProjectReferences(
      {
        ...globalState.hierarchy,
        lastUpdated: Date.now(),
        departments: globalState.hierarchy.departments.map((d) =>
          d.id === departmentId
            ? {
                ...d,
                teams: resolvedParentId
                  ? insertSubTeamInTree(d.teams, resolvedParentId, normalizedTeam)
                  : [...d.teams, normalizedTeam],
                lastActiveAt: Date.now(),
              }
            : d
        ),
      },
      globalState.projects
    );
    globalState = { ...globalState, hierarchy: nextHierarchy };
    saveStored(STORAGE_KEYS.HIERARCHY, nextHierarchy);
    notify();
    return { ok: true as const };
  }, []);

  const updateTeamNode = useCallback((teamId: string, patch: Partial<OrgTeamNode>) => {
    const previousTeam = findTeamInHierarchy(globalState.hierarchy, teamId)?.team;
    const nextHierarchy = syncHierarchyProjectReferences(
      updateTeamInHierarchy(globalState.hierarchy, teamId, patch),
      globalState.projects
    );
    const pathsChanged =
      patch.workspacePaths !== undefined &&
      JSON.stringify(
        previousTeam?.workspacePaths ?? (previousTeam?.workspacePath ? [previousTeam.workspacePath] : [])
      ) !== JSON.stringify(patch.workspacePaths);
    const nextConversations = pathsChanged
      ? globalState.conversations.map((conversation) =>
          conversation.teamId === teamId ? { ...conversation, backendConversationId: undefined } : conversation
        )
      : globalState.conversations;
    globalState = { ...globalState, hierarchy: nextHierarchy, conversations: nextConversations };
    saveStored(STORAGE_KEYS.HIERARCHY, nextHierarchy);
    if (pathsChanged) saveScopedConversations(nextConversations);
    notify();
  }, []);

  const handleAddTeamMember = useCallback((teamId: string, member: OrgAgentMember) => {
    addTeamMember(teamId, member);
  }, []);

  const handleRemoveTeamMember = useCallback((teamId: string, slotOrMemberId: string) => {
    return removeTeamMember(teamId, slotOrMemberId);
  }, []);

  const updateRootCeo = useCallback((patch: Partial<OrgHierarchy['rootCeo']>) => {
    const nextHierarchy: OrgHierarchy = {
      ...globalState.hierarchy,
      lastUpdated: Date.now(),
      rootCeo: {
        ...globalState.hierarchy.rootCeo,
        ...patch,
      },
    };
    globalState = { ...globalState, hierarchy: nextHierarchy };
    saveStored(STORAGE_KEYS.HIERARCHY, nextHierarchy);
    notify();
  }, []);

  const updateAgentModel = useCallback((agentId: string, model: import('@/types/organization').OrgAgentModelConfig) => {
    const currentHierarchy = globalState.hierarchy;
    const isRootCeo =
      currentHierarchy.rootCeo.ceoAgent.id === agentId || agentId === 'root-ceo' || agentId === 'agent-root-ceo';

    const isChiefOfStaff = currentHierarchy.rootCeo.chiefOfStaffAgent?.id === agentId;
    const pool = [
      ...globalState.members,
      ...currentHierarchy.departments.flatMap((d) => assignmentMembers(undefined, d)),
    ];
    const matched = pool.find((m) => m.id === agentId);
    const key = matched ? employeeKey(matched) : agentId;
    const patch = (m: OrgAgentMember): OrgAgentMember =>
      m.id === agentId || employeeKey(m) === key
        ? {
            ...m,
            model,
            permanentCli: {
              ...m.permanentCli,
              assistantId: m.permanentCli?.assistantId ?? m.linkedAssistantId,
              backend: m.permanentCli?.backend ?? m.assistant_backend,
              model: model.modelId,
              ...(model.providerId ? { providerId: model.providerId } : {}),
              ...(model.modelName ? { modelName: model.modelName } : {}),
            },
          }
        : m;

    const patchHead = (m: OrgAgentMember): OrgAgentMember => ({
      ...m,
      model,
      ...(m.permanentCli?.assistantId || m.linkedAssistantId
        ? {
            permanentCli: {
              ...m.permanentCli,
              assistantId: m.permanentCli?.assistantId ?? m.linkedAssistantId,
              backend: m.permanentCli?.backend ?? m.assistant_backend,
              model: model.modelId,
              ...(model.providerId ? { providerId: model.providerId } : {}),
              ...(model.modelName ? { modelName: model.modelName } : {}),
            },
          }
        : {}),
    });

    const nextHierarchy: OrgHierarchy = {
      ...currentHierarchy,
      lastUpdated: Date.now(),
      rootCeo: {
        ...currentHierarchy.rootCeo,
        ceoAgent: isRootCeo ? patchHead(currentHierarchy.rootCeo.ceoAgent) : currentHierarchy.rootCeo.ceoAgent,
        chiefOfStaffAgent:
          isChiefOfStaff && currentHierarchy.rootCeo.chiefOfStaffAgent
            ? patchHead(currentHierarchy.rootCeo.chiefOfStaffAgent)
            : currentHierarchy.rootCeo.chiefOfStaffAgent,
      },
      departments: currentHierarchy.departments.map((dept) => ({
        ...dept,
        departmentCeoAgent: patch(dept.departmentCeoAgent),
        pmAgent: dept.pmAgent && patch(dept.pmAgent),
        teams: mapTeamsRecursive(dept.teams, (t) => ({
          ...t,
          teamLeadAgent: patch(t.teamLeadAgent),
          hrCoordinatorAgent: t.hrCoordinatorAgent && patch(t.hrCoordinatorAgent),
          specialistMembers: t.specialistMembers.map(patch),
          members: t.members?.map(patch),
        })),
      })),
    };
    const nextMembers = globalState.members.map(patch);

    const patchConversationModel = (list: OrgConversation[]) =>
      list.map((c) => (c.targetAgentId === agentId ? { ...c, targetAgentModel: model } : c));
    const nextConversations = patchConversationModel(globalState.conversations);
    const nextOrgConversations =
      globalState.activeScope === 'organization'
        ? nextConversations
        : patchConversationModel(conversationsByScope.organization);

    globalState = {
      ...globalState,
      hierarchy: nextHierarchy,
      members: nextMembers,
      conversations: nextConversations,
    };
    saveStored(STORAGE_KEYS.HIERARCHY, nextHierarchy);
    saveStored(STORAGE_KEYS.MEMBERS, nextMembers);
    saveScopedConversations(nextConversations);
    if (globalState.activeScope !== 'organization') {
      saveScopedConversations(nextOrgConversations, 'organization');
    }
    notify();
  }, []);

  const updateAgentRuntime = useCallback(
    (
      agentId: string,
      runtime: {
        assistantId?: string;
        backend?: string;
        model?: import('@/types/organization').OrgAgentModelConfig;
        thoughtLevel?: string;
        clear?: boolean;
      }
    ) => {
      const currentHierarchy = globalState.hierarchy;
      const isRootCeo =
        currentHierarchy.rootCeo.ceoAgent.id === agentId || agentId === 'root-ceo' || agentId === 'agent-root-ceo';
      const isChiefOfStaff = currentHierarchy.rootCeo.chiefOfStaffAgent?.id === agentId;
      const pool = [
        ...globalState.members,
        ...currentHierarchy.departments.flatMap((d) => assignmentMembers(undefined, d)),
      ];
      const matched = pool.find((m) => m.id === agentId);
      const key = matched ? employeeKey(matched) : agentId;

      const patchAgent = (m: OrgAgentMember): OrgAgentMember => {
        const sessionMode = m.permanentCli?.sessionMode;
        if (runtime.clear) {
          return {
            ...m,
            linkedAssistantId: undefined,
            assistant_backend: undefined,
            permanentCli: sessionMode ? { sessionMode } : undefined,
          };
        }
        const nextAssistantId = runtime.assistantId ?? m.permanentCli?.assistantId ?? m.linkedAssistantId;
        if (!nextAssistantId) return m;
        const sameCli = m.permanentCli?.assistantId === nextAssistantId;
        const nextBackend = runtime.backend ?? (sameCli ? m.permanentCli?.backend : undefined) ?? m.assistant_backend;
        const nextModelId =
          runtime.model !== undefined ? runtime.model?.modelId : sameCli ? m.permanentCli?.model : undefined;
        const nextProviderId =
          runtime.model !== undefined ? runtime.model?.providerId : sameCli ? m.permanentCli?.providerId : undefined;
        const nextModelName =
          runtime.model !== undefined ? runtime.model?.modelName : sameCli ? m.permanentCli?.modelName : undefined;
        const nextThoughtLevel =
          runtime.thoughtLevel !== undefined
            ? runtime.thoughtLevel
            : sameCli
              ? m.permanentCli?.thoughtLevel
              : undefined;
        const nextModel =
          nextBackend === 'aionrs' && runtime.model?.modelId && runtime.model?.providerId ? runtime.model : m.model;
        return {
          ...m,
          linkedAssistantId: nextAssistantId,
          ...(nextBackend ? { assistant_backend: nextBackend } : {}),
          ...(nextModel ? { model: nextModel } : {}),
          permanentCli: {
            ...(sessionMode ? { sessionMode } : {}),
            assistantId: nextAssistantId,
            ...(nextBackend ? { backend: nextBackend } : {}),
            ...(nextModelId ? { model: nextModelId } : {}),
            ...(nextProviderId ? { providerId: nextProviderId } : {}),
            ...(nextModelName ? { modelName: nextModelName } : {}),
            ...(nextThoughtLevel ? { thoughtLevel: nextThoughtLevel } : {}),
          },
        };
      };

      const patchIfMatch = (m: OrgAgentMember): OrgAgentMember =>
        m.id === agentId || employeeKey(m) === key ? patchAgent(m) : m;

      const nextHierarchy: OrgHierarchy = {
        ...currentHierarchy,
        lastUpdated: Date.now(),
        rootCeo: {
          ...currentHierarchy.rootCeo,
          ceoAgent: isRootCeo ? patchAgent(currentHierarchy.rootCeo.ceoAgent) : currentHierarchy.rootCeo.ceoAgent,
          chiefOfStaffAgent:
            isChiefOfStaff && currentHierarchy.rootCeo.chiefOfStaffAgent
              ? patchAgent(currentHierarchy.rootCeo.chiefOfStaffAgent)
              : currentHierarchy.rootCeo.chiefOfStaffAgent,
        },
        departments: currentHierarchy.departments.map((dept) => ({
          ...dept,
          departmentCeoAgent: patchIfMatch(dept.departmentCeoAgent),
          pmAgent: dept.pmAgent && patchIfMatch(dept.pmAgent),
          teams: mapTeamsRecursive(dept.teams, (t) => ({
            ...t,
            teamLeadAgent: patchIfMatch(t.teamLeadAgent),
            hrCoordinatorAgent: t.hrCoordinatorAgent && patchIfMatch(t.hrCoordinatorAgent),
            specialistMembers: t.specialistMembers.map(patchIfMatch),
            members: t.members?.map(patchIfMatch),
          })),
        })),
      };
      const nextMembers = globalState.members.map(patchIfMatch);

      globalState = {
        ...globalState,
        hierarchy: nextHierarchy,
        members: nextMembers,
      };
      saveStored(STORAGE_KEYS.HIERARCHY, nextHierarchy);
      saveStored(STORAGE_KEYS.MEMBERS, nextMembers);
      notify();
    },
    []
  );

  const updateTeamMember = useCallback((teamId: string, memberId: string, patch: Partial<OrgAgentMember>) => {
    const nextHierarchy = {
      ...globalState.hierarchy,
      lastUpdated: Date.now(),
      departments: globalState.hierarchy.departments.map((department) => ({
        ...department,
        teams: mapTeamsRecursive(department.teams, (team) => {
          if (team.id !== teamId) return team;
          const isLead = team.teamLeadAgent.id === memberId || team.teamLeadAgent.canonicalAgentId === memberId;
          const isHr =
            team.hrCoordinatorAgent &&
            (team.hrCoordinatorAgent.id === memberId || team.hrCoordinatorAgent.canonicalAgentId === memberId);
          return {
            ...team,
            teamLeadAgent: isLead ? { ...team.teamLeadAgent, ...patch, id: team.teamLeadAgent.id } : team.teamLeadAgent,
            hrCoordinatorAgent:
              isHr && team.hrCoordinatorAgent
                ? { ...team.hrCoordinatorAgent, ...patch, id: team.hrCoordinatorAgent.id }
                : team.hrCoordinatorAgent,
            specialistMembers: team.specialistMembers.map((member) =>
              member.id === memberId || member.canonicalAgentId === memberId
                ? { ...member, ...patch, id: member.id }
                : member
            ),
          };
        }),
      })),
    };
    const nextMembers = globalState.members.map((m) =>
      m.id === memberId || m.canonicalAgentId === memberId ? { ...m, ...patch, id: m.id } : m
    );
    globalState = { ...globalState, hierarchy: nextHierarchy, members: nextMembers };
    saveStored(STORAGE_KEYS.HIERARCHY, nextHierarchy);
    saveStored(STORAGE_KEYS.MEMBERS, nextMembers);
    if (patch.name) {
      void memberHandbook
        .rename({
          memberKey: `org:${memberId}`,
          newMemberName: patch.name,
        })
        .catch((err) => {
          console.warn('[useOrgStore] Failed to rename handbook for org member:', memberId, err);
        });
    }
    notify();
  }, []);

  const updateMember = useCallback((memberId: string, patch: Partial<OrgAgentMember>) => {
    const nextHierarchy = {
      ...globalState.hierarchy,
      lastUpdated: Date.now(),
      departments: globalState.hierarchy.departments.map((department) => ({
        ...department,
        teams: mapTeamsRecursive(department.teams, (team) => {
          const isLead = team.teamLeadAgent.id === memberId || team.teamLeadAgent.canonicalAgentId === memberId;
          const isHr =
            team.hrCoordinatorAgent &&
            (team.hrCoordinatorAgent.id === memberId || team.hrCoordinatorAgent.canonicalAgentId === memberId);
          const hasMember = team.specialistMembers.some((m) => m.id === memberId || m.canonicalAgentId === memberId);
          if (!isLead && !isHr && !hasMember) return team;
          return {
            ...team,
            teamLeadAgent: isLead ? { ...team.teamLeadAgent, ...patch, id: team.teamLeadAgent.id } : team.teamLeadAgent,
            hrCoordinatorAgent:
              isHr && team.hrCoordinatorAgent
                ? { ...team.hrCoordinatorAgent, ...patch, id: team.hrCoordinatorAgent.id }
                : team.hrCoordinatorAgent,
            specialistMembers: team.specialistMembers.map((member) =>
              member.id === memberId || member.canonicalAgentId === memberId
                ? { ...member, ...patch, id: member.id }
                : member
            ),
          };
        }),
      })),
    };
    const nextMembers = globalState.members.map((m) =>
      m.id === memberId || m.canonicalAgentId === memberId ? { ...m, ...patch, id: m.id } : m
    );
    globalState = { ...globalState, hierarchy: nextHierarchy, members: nextMembers };
    saveStored(STORAGE_KEYS.HIERARCHY, nextHierarchy);
    saveStored(STORAGE_KEYS.MEMBERS, nextMembers);
    if (patch.name) {
      void memberHandbook
        .rename({
          memberKey: `org:${memberId}`,
          newMemberName: patch.name,
        })
        .catch((err) => {
          console.warn('[useOrgStore] Failed to rename handbook for org member:', memberId, err);
        });
    }
    notify();
  }, []);

  const openTeamChat = useCallback(
    (
      teamId: string,
      createNew = false,
      paneConversationId?: string,
      openInSplit = false
    ): Promise<string | undefined> => {
      const pendingKey = paneConversationId ?? teamId;
      const pending = pendingTeamChats.get(pendingKey);
      if (pending) {
        return pending.then(() => {
          const chats =
            globalState.activeScope === 'organization'
              ? globalState.conversations
              : conversationsByScope.organization || [];
          return chats
            .filter((item) => item.teamId === teamId && !item.projectId && item.backendTeamId)
            .toSorted((a, b) => b.timestamp - a.timestamp)[0]?.id;
        });
      }
      let resolvedChatId: string | undefined;
      const operation = enqueueOrgMutation(async () => {
        const found = findTeamInHierarchy(globalState.hierarchy, teamId);
        const department = found?.department;
        const team = found?.team;
        const parentTeam = found?.parentTeam;
        if (!team || !department) throw new Error('Team no longer exists.');
        const getChats = () =>
          globalState.activeScope === 'organization'
            ? globalState.conversations
            : conversationsByScope.organization || [];
        const saveChat = (chat: OrgConversation) => {
          const chats = [chat, ...getChats().filter((item) => item.id !== chat.id)];
          conversationsByScope.organization = chats;
          if (globalState.activeScope === 'organization') globalState = { ...globalState, conversations: chats };
          saveScopedConversations(chats, 'organization');
        };
        const makeChat = (backendTeamId: string, title: string): OrgConversation => ({
          id: `team-chat-${backendTeamId}`,
          title,
          backendTeamId,
          teamId,
          departmentId: department.id,
          type: 'team_execution',
          sourceNodeId: teamId,
          targetNodeId: teamId,
          timestamp: Date.now(),
          messages: [],
          mode: 'organization',
        });
        let chat = getChats()
          .filter((item) => item.teamId === teamId && !item.projectId && item.backendTeamId)
          .toSorted((a, b) => b.timestamp - a.timestamp)[0];
        if (!chat && team.backendTeamId) {
          // Keep the original runtime reachable before starting another chat.
          chat = makeChat(team.backendTeamId, team.name);
          saveChat(chat);
          notify();
        }
        if (!chat || createNew) {
          const permanent = employeeSettings(
            undefined,
            assignmentMembers(undefined, department, team),
            team.teamLeadAgent,
            team.backendTeamId || chat?.backendTeamId
          );
          const backendTeamId = chat?.backendTeamId
            ? permanent
              ? await createTeamChatBackend(team.backendTeamId || chat.backendTeamId, team, permanent)
              : await createTeamChatBackend(team.backendTeamId || chat.backendTeamId, team)
            : await createProjectBackendTeam({
                name: team.name,
                workspacePath:
                  team.workspacePath ||
                  parentTeam?.workspacePath ||
                  department.workspacePath ||
                  globalState.hierarchy.rootCeo.workspacePath ||
                  '',
                preferredAssistantId: permanent?.leaderAssistantId,
                explicitModel: permanent?.leaderModel,
                preferredBackend: team.teamLeadAgent.assistant_backend || team.teamLeadAgent.executionEngine,
                preferredModel: team.teamLeadAgent.model,
                masterRoot: department.workspacePath || globalState.hierarchy.rootCeo.workspacePath,
              });
          chat = makeChat(backendTeamId, i18next.t('team.organization.newChat', { defaultValue: 'New chat' }));
          saveChat(chat);
          if (!team.backendTeamId) {
            globalState = {
              ...globalState,
              hierarchy: updateTeamInHierarchy(globalState.hierarchy, teamId, { backendTeamId }),
            };
            saveStored(STORAGE_KEYS.HIERARCHY, globalState.hierarchy);
          }
        }
        if (globalState.activeScope === 'organization' && openInSplit) {
          const valid = globalState.openConversationIds.filter((id) =>
            globalState.conversations.some((item) => item.id === id)
          );
          const selected = globalState.selectedConversationId;
          const base = selected && !valid.includes(selected) ? [selected] : valid;
          const nextOpen = base.includes(chat.id)
            ? base
            : base.length >= 3
              ? [...base.slice(0, 2), chat.id]
              : [...base, chat.id];
          globalState = {
            ...globalState,
            selectedConversationId: chat.id,
            openConversationIds: nextOpen,
            orgViewMode: 'chat',
          };
          saveSelectedConversation(chat.id);
          saveOpenConversations('organization', nextOpen);
        } else if (
          globalState.activeScope === 'organization' &&
          paneConversationId &&
          globalState.openConversationIds.includes(paneConversationId)
        ) {
          const openIds = globalState.openConversationIds;
          const nextOpen = openIds.includes(chat.id)
            ? openIds
            : openIds.map((openId) => (openId === paneConversationId ? chat.id : openId));
          globalState = {
            ...globalState,
            selectedConversationId: chat.id,
            openConversationIds: nextOpen,
            orgViewMode: globalState.orgViewMode === 'split' ? 'split' : 'chat',
          };
          saveSelectedConversation(chat.id);
          saveOpenConversations('organization', nextOpen);
        } else if (globalState.activeScope === 'organization') {
          globalState = {
            ...globalState,
            selectedDepartmentId: department.id,
            selectedTeamId: teamId,
            selectedProjectId: null,
            selectedConversationId: chat.id,
            openConversationIds: [chat.id],
            orgViewMode: 'chat',
            commandCenterTab: 'tasks',
          };
          saveSelectedConversation(chat.id);
          saveOpenConversations('organization', [chat.id]);
        }
        resolvedChatId = chat.id;
        notify();
      });
      pendingTeamChats.set(pendingKey, operation);
      void operation.finally(() => pendingTeamChats.delete(pendingKey)).catch(() => {});
      return operation.then(() => resolvedChatId);
    },
    [setSelectedConversationId]
  );

  // Saving a preset must leave the running team, conversation and pane selection untouched.
  const saveTeamCliDefaults = useCallback(
    (scope: 'project' | 'department', id: string, cliDefaults: OrgTeamCliOverrides) =>
      enqueueOrgMutation(async () => {
        const failure = new Error(i18next.t('common.saveFailed'));
        if (globalState.activeScope !== 'organization') throw failure;
        if (scope === 'project') {
          if (!globalState.projects.some((item) => item.id === id)) throw failure;
          const projects = globalState.projects.map((item) =>
            item.id === id ? { ...item, cliDefaults, updatedAt: Date.now() } : item
          );
          if (!(await ipcBridge.org.saveProjects({ projects, mode: 'organization' }))) throw failure;
          projectsByScope.organization = projects;
          if (globalState.activeScope === 'organization') globalState = { ...globalState, projects };
          saveStored(STORAGE_KEYS.PROJECTS, projects);
        } else {
          if (!globalState.hierarchy.departments.some((item) => item.id === id)) throw failure;
          const hierarchy = updateDepartmentInHierarchy(globalState.hierarchy, id, { cliDefaults });
          if (!(await saveStoredWithRetry(STORAGE_KEYS.HIERARCHY, hierarchy))) throw failure;
          globalState = { ...globalState, hierarchy };
        }
        const project = scope === 'project' ? globalState.projects.find((p) => p.id === id) : undefined;
        await rememberPreset(
          cliDefaults,
          project,
          globalState.hierarchy.departments.find((d) => d.id === (project?.departmentId ?? id))
        );
        notify();
      }),
    []
  );

  const openProjectTeamChat = useCallback(
    async (
      projectId: string,
      intent: boolean | 'switchCli' = false,
      cliOverrides?: OrgTeamCliOverrides,
      paneConversationId?: string,
      openInSplit = false
    ): Promise<string> => {
      const createNew = intent === true;
      const switchCli = intent === 'switchCli';
      const pendingKey = `project:${projectId}:${intent}`;
      const existingPending = pendingTeamChats.get(pendingKey);
      if (existingPending) {
        await existingPending;
        const orgProjects =
          globalState.activeScope === 'organization' ? globalState.projects : projectsByScope.organization || [];
        const proj = orgProjects.find((item) => item.id === projectId);
        return proj?.backendTeamId ?? '';
      }
      let resolvedBackendTeamId = '';
      const operation = enqueueOrgMutation(async () => {
        const orgProjects =
          globalState.activeScope === 'organization' ? globalState.projects : projectsByScope.organization || [];
        const project = orgProjects.find((item) => item.id === projectId);
        if (!project) throw new Error('Project is unavailable.');
        const localSettings: OrgTeamCliOverrides | undefined =
          cliOverrides ??
          project.cliDefaults ??
          (project.leadAssistantId ? { leaderAssistantId: project.leadAssistantId } : undefined);
        const department = globalState.hierarchy.departments.find((item) => item.id === project.departmentId);
        const getChats = () =>
          globalState.activeScope === 'organization'
            ? globalState.conversations
            : conversationsByScope.organization || [];
        const saveChat = (chat: OrgConversation) => {
          const chats = [chat, ...getChats().filter((item) => item.id !== chat.id)];
          conversationsByScope.organization = chats;
          if (globalState.activeScope === 'organization') globalState = { ...globalState, conversations: chats };
          saveScopedConversations(chats, 'organization');
        };
        const makeChat = (backendTeamId: string, title: string): OrgConversation => ({
          id: `project-team-chat-${backendTeamId}`,
          title,
          backendTeamId,
          projectId,
          departmentId: project.departmentId,
          type: 'team_execution',
          sourceNodeId: projectId,
          targetNodeId: projectId,
          timestamp: Date.now(),
          messages: [],
          mode: 'organization',
        });

        const allProjectChats = getChats()
          .filter((item) => item.projectId === projectId)
          .toSorted((a, b) => b.timestamp - a.timestamp);
        const activeExistingChat =
          (globalState.selectedConversationId &&
            allProjectChats.find((item) => item.id === globalState.selectedConversationId)) ||
          allProjectChats.find((item) => Boolean(item.backendTeamId)) ||
          allProjectChats[0];
        const assignedLead = assignedProjectTeam(project, department)?.teamLeadAgent;
        const candidateBackendTeamId =
          activeExistingChat?.backendTeamId ||
          project.backendTeamId ||
          allProjectChats.find((item) => Boolean(item.backendTeamId))?.backendTeamId;
        const roster = assignmentMembers(project, department);
        const settings = cliOverrides ?? employeeSettings(localSettings, roster, assignedLead, candidateBackendTeamId);
        let verifiedBackendTeamId: string | undefined;
        if (candidateBackendTeamId && !createNew) {
          let existingTeam: Awaited<ReturnType<typeof ipcBridge.team.get.invoke>> | undefined;
          try {
            existingTeam = await ipcBridge.team.get.invoke({ id: candidateBackendTeamId });
          } catch {
            console.warn(
              `[useOrgStore] Stale project backendTeamId '${candidateBackendTeamId}' for project '${projectId}'; recreating.`
            );
          }
          if (existingTeam?.id) {
            if (switchCli && settings) {
              // Propagate in-place CLI switch errors so we never silently fall through to creating a new chat.
              await applyOrgTeamCliChanges(existingTeam, settings);
              const refreshed = (await ipcBridge.team.get.invoke({ id: existingTeam.id })) ?? existingTeam;
              await applyOrgTeamModels(refreshed, settings).catch(() => {});
            }
            verifiedBackendTeamId = existingTeam.id;
          }
        }

        let chat =
          verifiedBackendTeamId && activeExistingChat?.backendTeamId === verifiedBackendTeamId
            ? activeExistingChat
            : undefined;
        if (!chat && verifiedBackendTeamId) {
          chat = activeExistingChat
            ? {
                ...activeExistingChat,
                backendTeamId: verifiedBackendTeamId,
                type: 'team_execution',
                timestamp: Date.now(),
              }
            : makeChat(verifiedBackendTeamId, project.name);
          saveChat(chat);
          notify();
        }
        if (!chat) {
          // Direct assignments are teammates, including the first member in the list.
          const projectHead = assignedLead ?? department?.departmentCeoAgent;
          const projectLeaderName =
            projectHead && projectHead.id !== department?.departmentCeoAgent?.id ? projectHead.name : project.name;
          let backendTeamId: string | undefined;
          // Only an explicit in-place CLI switch keeps the current runtime roster.
          if (candidateBackendTeamId && switchCli) {
            try {
              backendTeamId = await createTeamChatBackend(candidateBackendTeamId, undefined, settings);
            } catch (cloneErr) {
              console.warn(
                `[useOrgStore] Failed to clone project backendTeamId '${candidateBackendTeamId}' for project '${projectId}'; recreating.`,
                cloneErr
              );
            }
          }
          if (!backendTeamId) {
            backendTeamId = await createProjectBackendTeam({
              name: project.name,
              leaderName: projectLeaderName,
              workspacePath:
                project.workspacePath ||
                project.path ||
                department?.workspacePath ||
                globalState.hierarchy.rootCeo.workspacePath ||
                '',
              description: project.description,
              preferredAssistantId: settings?.leaderAssistantId || projectHead?.linkedAssistantId,
              preferredBackend:
                settings?.leaderBackend || projectHead?.assistant_backend || projectHead?.executionEngine,
              preferredModel: project.model || assignedLead?.model || projectHead?.model,
              explicitModel: settings?.leaderModel,
              sessionMode: settings?.leaderSessionMode,
              masterRoot: department?.workspacePath || globalState.hierarchy.rootCeo.workspacePath,
            });
          }
          const createdTeam = await ipcBridge.team.get.invoke({ id: backendTeamId });
          if (!createdTeam?.id) throw new Error('Project team is unavailable.');
          await syncProjectRoster(createdTeam, project, department, roster, settings);
          chat =
            !createNew && activeExistingChat
              ? {
                  ...activeExistingChat,
                  backendTeamId,
                  type: 'team_execution',
                  timestamp: Date.now(),
                }
              : makeChat(backendTeamId, project.name);
          saveChat(chat);
        }
        const backendTeamId = chat.backendTeamId;
        if (
          backendTeamId &&
          (cliOverrides ||
            (backendTeamId !== activeExistingChat?.backendTeamId && project.backendTeamId !== backendTeamId))
        ) {
          const currentOrgProjects =
            globalState.activeScope === 'organization' ? globalState.projects : projectsByScope.organization || [];
          const nextProjects = currentOrgProjects.map((item) =>
            item.id === projectId ? { ...item, backendTeamId, cliDefaults: settings } : item
          );
          projectsByScope.organization = nextProjects;
          if (globalState.activeScope === 'organization') {
            globalState = { ...globalState, projects: nextProjects };
          }
          saveStored(STORAGE_KEYS.PROJECTS, [...nextProjects, ...projectsByScope.workplace]);
          const saved = await ipcBridge.org.saveProjects({ projects: nextProjects, mode: 'organization' });
          if (saved === false) throw new Error(i18next.t('common.saveFailed'));
        }
        if (cliOverrides) await rememberPreset(cliOverrides, project, department);
        resolvedBackendTeamId = chat.backendTeamId || project.backendTeamId || '';
        if (globalState.activeScope === 'organization' && openInSplit) {
          const valid = globalState.openConversationIds.filter((id) =>
            globalState.conversations.some((item) => item.id === id)
          );
          const selected = globalState.selectedConversationId;
          const base = selected && !valid.includes(selected) ? [selected] : valid;
          const nextOpen = base.includes(chat.id)
            ? base
            : base.length >= 3
              ? [...base.slice(0, 2), chat.id]
              : [...base, chat.id];
          globalState = {
            ...globalState,
            selectedConversationId: chat.id,
            openConversationIds: nextOpen,
            orgViewMode: 'chat',
          };
          saveSelectedConversation(chat.id);
          saveOpenConversations('organization', nextOpen);
        } else if (
          globalState.activeScope === 'organization' &&
          paneConversationId &&
          globalState.openConversationIds.includes(paneConversationId)
        ) {
          const openIds = globalState.openConversationIds;
          const nextOpen = openIds.includes(chat.id)
            ? openIds
            : openIds.map((openId) => (openId === paneConversationId ? chat.id : openId));
          globalState = {
            ...globalState,
            selectedConversationId: chat.id,
            openConversationIds: nextOpen,
            orgViewMode: globalState.orgViewMode === 'split' ? 'split' : 'chat',
          };
          saveSelectedConversation(chat.id);
          saveOpenConversations('organization', nextOpen);
        } else if (globalState.activeScope === 'organization') {
          globalState = {
            ...globalState,
            selectedDepartmentId: project.departmentId,
            selectedProjectId: projectId,
            selectedTeamId: null,
            selectedConversationId: chat.id,
            openConversationIds: [chat.id],
            orgViewMode: 'chat',
          };
          saveSelectedConversation(chat.id);
          saveOpenConversations('organization', [chat.id]);
        }
        notify();
      });
      pendingTeamChats.set(pendingKey, operation);
      void operation.finally(() => pendingTeamChats.delete(pendingKey)).catch(() => {});
      await operation;
      return resolvedBackendTeamId;
    },
    [setSelectedConversationId]
  );

  const openDepartmentTeamChat = useCallback(
    async (
      departmentId: string,
      createNew = false,
      cliOverrides?: OrgTeamCliOverrides,
      paneConversationId?: string,
      openInSplit = false
    ): Promise<string> => {
      const pendingKey = `department:${departmentId}:${createNew ? 'new' : 'open'}`;
      const existingPending = pendingTeamChats.get(pendingKey);
      if (existingPending) {
        await existingPending;
        const dept = globalState.hierarchy.departments.find((item) => item.id === departmentId);
        return dept?.backendTeamId ?? '';
      }
      let resolvedBackendTeamId = '';
      const operation = enqueueOrgMutation(async () => {
        const department = globalState.hierarchy.departments.find((item) => item.id === departmentId);
        if (!department) throw new Error('Department is unavailable.');
        const settings =
          cliOverrides ??
          employeeSettings(
            department.cliDefaults,
            assignmentMembers(undefined, department),
            department.departmentCeoAgent,
            department.backendTeamId
          );
        const getChats = () =>
          globalState.activeScope === 'organization'
            ? globalState.conversations
            : conversationsByScope.organization || [];
        const saveChat = (chat: OrgConversation) => {
          const chats = [chat, ...getChats().filter((item) => item.id !== chat.id)];
          conversationsByScope.organization = chats;
          if (globalState.activeScope === 'organization') globalState = { ...globalState, conversations: chats };
          saveScopedConversations(chats, 'organization');
        };
        const makeChat = (backendTeamId: string, title: string): OrgConversation => ({
          id: `dept-team-chat-${backendTeamId}`,
          title,
          backendTeamId,
          departmentId,
          type: 'team_execution',
          sourceNodeId: departmentId,
          targetNodeId: departmentId,
          timestamp: Date.now(),
          messages: [],
          mode: 'organization',
        });

        const allDeptChats = getChats()
          .filter((item) => item.departmentId === departmentId && !item.projectId && !item.teamId)
          .toSorted((a, b) => b.timestamp - a.timestamp);
        const currentSelectedDeptChat =
          (globalState.selectedConversationId &&
            allDeptChats.find((item) => item.id === globalState.selectedConversationId)) ||
          allDeptChats.find((item) => Boolean(item.backendTeamId)) ||
          allDeptChats[0];
        const activeExistingChat =
          (!createNew || Boolean(cliOverrides) ? currentSelectedDeptChat : undefined) ||
          allDeptChats.find((item) => Boolean(item.backendTeamId));
        let chat = activeExistingChat?.backendTeamId ? activeExistingChat : undefined;
        if (!chat && department.backendTeamId) {
          chat = activeExistingChat
            ? {
                ...activeExistingChat,
                backendTeamId: department.backendTeamId,
                type: 'team_execution',
                timestamp: Date.now(),
              }
            : makeChat(department.backendTeamId, department.name);
          saveChat(chat);
          notify();
        }
        if (chat?.backendTeamId && !createNew && settings) {
          let existingDeptTeam: Awaited<ReturnType<typeof ipcBridge.team.get.invoke>> | undefined;
          try {
            existingDeptTeam = await ipcBridge.team.get.invoke({ id: chat.backendTeamId });
          } catch {
            // Stale backend team id; allow fallback below if needed.
          }
          if (existingDeptTeam?.id) {
            if (cliOverrides) {
              await applyOrgTeamCliChanges(existingDeptTeam, settings);
              const refreshed = (await ipcBridge.team.get.invoke({ id: existingDeptTeam.id })) ?? existingDeptTeam;
              await applyOrgTeamModels(refreshed, settings).catch(() => {});
            } else {
              try {
                await applyOrgTeamCliChanges(existingDeptTeam, settings);
                const refreshed = (await ipcBridge.team.get.invoke({ id: existingDeptTeam.id })) ?? existingDeptTeam;
                await applyOrgTeamModels(refreshed, settings).catch(() => {});
              } catch {
                // Best-effort sync on routine open without explicit CLI switch overrides.
              }
            }
          }
        }
        if (!chat || createNew) {
          const deptHead = department.departmentCeoAgent;
          const backendTeamId =
            chat?.backendTeamId && createNew && !settings
              ? await createTeamChatBackend(department.backendTeamId || chat.backendTeamId)
              : await createProjectBackendTeam({
                  name: department.name,
                  leaderName: deptHead?.name || `${department.name} Head`,
                  workspacePath: department.workspacePath || globalState.hierarchy.rootCeo.workspacePath || '',
                  description: department.description,
                  preferredAssistantId: settings?.leaderAssistantId || deptHead?.linkedAssistantId,
                  preferredBackend: settings?.leaderBackend || deptHead?.assistant_backend || deptHead?.executionEngine,
                  preferredModel: deptHead?.model,
                  explicitModel: settings?.leaderModel,
                  sessionMode: settings?.leaderSessionMode,
                  masterRoot: department.workspacePath || globalState.hierarchy.rootCeo.workspacePath,
                });
          try {
            const createdTeam = await ipcBridge.team.get.invoke({ id: backendTeamId });
            if (createdTeam?.id) {
              await syncDepartmentRoster(createdTeam, department, settings);
            }
          } catch (syncErr) {
            console.warn('[useOrgStore] Initial department roster sync warning:', syncErr);
          }
          chat =
            (!createNew || Boolean(cliOverrides)) && activeExistingChat
              ? {
                  ...activeExistingChat,
                  backendTeamId,
                  type: 'team_execution',
                  timestamp: Date.now(),
                }
              : makeChat(backendTeamId, department.name);
          saveChat(chat);
        }
        const backendTeamId = chat.backendTeamId;
        if (
          backendTeamId &&
          (cliOverrides ||
            (backendTeamId !== activeExistingChat?.backendTeamId && department.backendTeamId !== backendTeamId))
        ) {
          globalState = {
            ...globalState,
            hierarchy: updateDepartmentInHierarchy(globalState.hierarchy, departmentId, {
              backendTeamId,
              cliDefaults: settings,
            }),
          };
          if (!(await saveStoredWithRetry(STORAGE_KEYS.HIERARCHY, globalState.hierarchy))) {
            throw new Error(i18next.t('common.saveFailed'));
          }
        }
        if (cliOverrides) await rememberPreset(cliOverrides, undefined, department);
        resolvedBackendTeamId = chat.backendTeamId || department.backendTeamId || '';
        if (globalState.activeScope === 'organization' && openInSplit) {
          const valid = globalState.openConversationIds.filter((id) =>
            globalState.conversations.some((item) => item.id === id)
          );
          const selected = globalState.selectedConversationId;
          const base = selected && !valid.includes(selected) ? [selected] : valid;
          const nextOpen = base.includes(chat.id)
            ? base
            : base.length >= 3
              ? [...base.slice(0, 2), chat.id]
              : [...base, chat.id];
          globalState = {
            ...globalState,
            selectedConversationId: chat.id,
            openConversationIds: nextOpen,
            orgViewMode: 'chat',
          };
          saveSelectedConversation(chat.id);
          saveOpenConversations('organization', nextOpen);
        } else if (
          globalState.activeScope === 'organization' &&
          paneConversationId &&
          globalState.openConversationIds.includes(paneConversationId)
        ) {
          const openIds = globalState.openConversationIds;
          const nextOpen = openIds.includes(chat.id)
            ? openIds
            : openIds.map((openId) => (openId === paneConversationId ? chat.id : openId));
          globalState = {
            ...globalState,
            selectedConversationId: chat.id,
            openConversationIds: nextOpen,
            orgViewMode: globalState.orgViewMode === 'split' ? 'split' : 'chat',
          };
          saveSelectedConversation(chat.id);
          saveOpenConversations('organization', nextOpen);
        } else if (globalState.activeScope === 'organization') {
          globalState = {
            ...globalState,
            selectedDepartmentId: departmentId,
            selectedProjectId: null,
            selectedTeamId: null,
            selectedConversationId: chat.id,
            openConversationIds: [chat.id],
            orgViewMode: 'chat',
          };
          saveSelectedConversation(chat.id);
          saveOpenConversations('organization', [chat.id]);
        }
        notify();
      });
      pendingTeamChats.set(pendingKey, operation);
      void operation.finally(() => pendingTeamChats.delete(pendingKey)).catch(() => {});
      await operation;
      return resolvedBackendTeamId;
    },
    [setSelectedConversationId]
  );

  const consultRepoTeamInProject = useCallback(
    async (projectId: string, repoTeamId: string): Promise<{ backendTeamId: string; headName: string }> => {
      const located = findTeamInHierarchy(globalState.hierarchy, repoTeamId);
      if (!located?.team) {
        throw new Error('Repository team not found.');
      }
      const backendTeamId = await openProjectTeamChat(projectId);
      if (!backendTeamId) {
        throw new Error('Could not initialize parallel team mode for this project.');
      }
      await attachRepoTeamHeadToBackendTeam(backendTeamId, located.team);
      const headName =
        located.team.teamLeadAgent?.name && located.team.teamLeadAgent.name !== 'Team Lead'
          ? located.team.teamLeadAgent.name
          : `${located.team.name} Head`;
      return { backendTeamId, headName };
    },
    [openProjectTeamChat]
  );

  const recordTeamChatPrompt = useCallback((conversationId: string, input: string) => {
    const chats =
      globalState.activeScope === 'organization' ? globalState.conversations : conversationsByScope.organization || [];
    const chat = chats.find((item) => item.id === conversationId);
    if (!chat?.backendTeamId) return;
    const updated = {
      ...chat,
      title: chat.summary ? chat.title : input.trim().slice(0, 60),
      summary: input,
      timestamp: Date.now(),
    };
    const next = [updated, ...chats.filter((item) => item.id !== conversationId)];
    conversationsByScope.organization = next;
    if (globalState.activeScope === 'organization') globalState = { ...globalState, conversations: next };
    saveScopedConversations(next, 'organization');
    notify();
  }, []);

  const upsertOrgProject = useCallback(async (project: OrgProject) => {
    return enqueueOrgMutation(async () => {
      const targetScope: OrgScope = project.mode ?? globalState.activeScope;
      const sourceProjects =
        targetScope === globalState.activeScope ? globalState.projects : projectsByScope[targetScope] || [];
      const sourceConversations =
        targetScope === globalState.activeScope ? globalState.conversations : conversationsByScope[targetScope] || [];
      const previousProject = sourceProjects.find((item) => item.id === project.id);
      const now = Date.now();
      let finalProj: OrgProject = {
        ...project,
        mode: targetScope,
        createdAt: project.createdAt ?? previousProject?.createdAt ?? now,
        updatedAt: now,
      };
      let masterRoot = globalState.hierarchy.rootCeo.workspacePath;
      if (!masterRoot) {
        try {
          masterRoot = (await ipcBridge.org.getMasterRoot()) || undefined;
        } catch {
          masterRoot = undefined;
        }
      }
      const dept = globalState.hierarchy.departments.find((d) => d.id === project.departmentId);
      const parentRoot = dept?.workspacePath || masterRoot;

      const requestedPaths = project.workspacePaths?.length
        ? project.workspacePaths
        : project.context?.workspacePaths?.length
          ? project.context.workspacePaths
          : project.workspacePath || project.path
            ? [project.workspacePath || project.path || '']
            : [];
      if (requestedPaths.length > 0) {
        if (!parentRoot) {
          finalProj = {
            ...finalProj,
            workspacePath: undefined,
            workspacePaths: [],
            path: undefined,
            status: 'dormant',
          };
        } else {
          const validPaths: string[] = [];
          for (const folderPath of requestedPaths) {
            const check = await validateOrgFolder(folderPath, parentRoot, 'project');
            if (!check.valid || !check.resolvedPath) {
              finalProj = {
                ...finalProj,
                workspacePath: undefined,
                workspacePaths: [],
                path: undefined,
                status: 'dormant',
              };
              validPaths.length = 0;
              break;
            }
            validPaths.push(check.resolvedPath);
          }
          if (validPaths.length > 0) {
            finalProj = {
              ...finalProj,
              workspacePath: validPaths[0],
              workspacePaths: validPaths,
              path: validPaths[0],
              context: { ...project.context, workspacePaths: validPaths },
            };
          }
        }
      }
      const next = applyProjectMutation(globalState.hierarchy, sourceProjects, normalizeOrgProject(finalProj));
      const pathsChanged =
        previousProject !== undefined &&
        JSON.stringify(
          previousProject.workspacePaths ?? (previousProject.workspacePath ? [previousProject.workspacePath] : [])
        ) !== JSON.stringify(finalProj.workspacePaths ?? (finalProj.workspacePath ? [finalProj.workspacePath] : []));
      const nextConversations = pathsChanged
        ? sourceConversations.map((conversation) =>
            conversation.projectId === project.id ? { ...conversation, backendConversationId: undefined } : conversation
          )
        : sourceConversations;
      projectsByScope[targetScope] = next.projects;
      if (pathsChanged) conversationsByScope[targetScope] = nextConversations;
      globalState = {
        ...globalState,
        hierarchy: next.hierarchy,
        ...(targetScope === globalState.activeScope
          ? { projects: next.projects, conversations: nextConversations }
          : {}),
      };
      persistHierarchyAndProjects(next, targetScope);
      if (pathsChanged) saveScopedConversations(nextConversations, targetScope);
      notify();
    });
  }, []);

  const addOrgProject = useCallback(
    async (project: OrgProject) => {
      return upsertOrgProject(project);
    },
    [upsertOrgProject]
  );

  const deleteOrgProject = useCallback(
    (projectId: string) =>
      enqueueOrgMutation(async () => {
        const inActiveScope = globalState.projects.some((p) => p.id === projectId);
        const targetScope: OrgScope =
          inActiveScope || globalState.activeScope === 'organization'
            ? globalState.activeScope
            : projectsByScope.organization.some((p) => p.id === projectId)
              ? 'organization'
              : globalState.activeScope;
        try {
          if (!(await ipcBridge.org.saveProjects({ projects: [], mode: targetScope, deletedProjectId: projectId })))
            return false;
        } catch (error) {
          console.warn('[useOrgStore] Failed to delete project:', error);
          return false;
        }
        if (globalState.activeScope !== targetScope) {
          const next = applyProjectRemoval(globalState.hierarchy, projectsByScope[targetScope], projectId);
          deletedProjectIds.add(projectId);
          globalState = { ...globalState, hierarchy: next.hierarchy };
          saveStored(STORAGE_KEYS.HIERARCHY, next.hierarchy);
          saveScopedProjects(next.projects, targetScope);
          saveScopedConversations(
            conversationsByScope[targetScope].filter((chat) => chat.projectId !== projectId),
            targetScope
          );
          notify();
          return true;
        }
        deletedProjectIds.add(projectId);
        const next = applyProjectRemoval(globalState.hierarchy, globalState.projects, projectId);
        const nextConversations = globalState.conversations.filter(
          (conversation) => conversation.projectId !== projectId
        );
        const nextSelection = nextConversations.some(
          (conversation) => conversation.id === globalState.selectedConversationId
        )
          ? globalState.selectedConversationId
          : (nextConversations[0]?.id ?? null);
        projectsByScope[targetScope] = next.projects;
        conversationsByScope[targetScope] = nextConversations;
        globalState = {
          ...globalState,
          ...next,
          conversations: nextConversations,
          selectedConversationId: nextSelection,
          selectedProjectId: globalState.selectedProjectId === projectId ? null : globalState.selectedProjectId,
        };
        persistHierarchyAndProjects(next, targetScope);
        saveScopedConversations(nextConversations, targetScope);
        saveSelectedConversation(nextSelection);
        notify();
        return true;
      }),
    []
  );

  const upsertMember = useCallback((member: OrgAgentMember) => {
    const currentMembers = globalState.members || [];
    const exists = currentMembers.some((m) => m.id === member.id);
    const nextMembers = exists
      ? currentMembers.map((m) => (m.id === member.id ? member : m))
      : [...currentMembers, member];
    globalState = { ...globalState, members: nextMembers };
    saveStored(STORAGE_KEYS.MEMBERS, nextMembers);
    void ipcBridge.org.saveMembers(nextMembers).catch(() => {});
    notify();
  }, []);

  const deleteMember = useCallback((memberId: string) => {
    const currentMembers = globalState.members || [];
    const nextMembers = currentMembers.filter((m) => m.id !== memberId);
    const nextProjects = globalState.projects.map((p) => {
      if (!p.memberIds?.includes(memberId) && !p.memberSources?.[memberId]) return p;
      return removeProjectMemberSource(p, memberId, 'direct');
    });
    globalState = { ...globalState, members: nextMembers, projects: nextProjects };
    saveStored(STORAGE_KEYS.MEMBERS, nextMembers);
    persistHierarchyAndProjects({ hierarchy: globalState.hierarchy, projects: nextProjects }, globalState.activeScope);
    void ipcBridge.org.saveMembers(nextMembers).catch(() => {});
    void memberHandbook.delete({ memberKey: `org:${memberId}`, archive: true }).catch((err) => {
      console.warn('[useOrgStore] Failed to archive handbook for deleted member:', memberId, err);
    });
    notify();
  }, []);

  const reorderDepartments = useCallback((startIndex: number, endIndex: number) => {
    const list = [...globalState.hierarchy.departments];
    if (
      startIndex < 0 ||
      startIndex >= list.length ||
      endIndex < 0 ||
      endIndex >= list.length ||
      startIndex === endIndex
    )
      return;
    const [moved] = list.splice(startIndex, 1);
    list.splice(endIndex, 0, moved);
    const nextHierarchy = { ...globalState.hierarchy, departments: list, lastUpdated: Date.now() };
    globalState = { ...globalState, hierarchy: nextHierarchy };
    persistHierarchyAndProjects({ hierarchy: nextHierarchy, projects: globalState.projects }, globalState.activeScope);
    notify();
  }, []);

  const reorderProjects = useCallback((sourceProjectId: string, targetProjectId: string) => {
    if (sourceProjectId === targetProjectId) return;
    const inActiveScope = globalState.projects.some((p) => p.id === sourceProjectId);
    const targetScope: OrgScope =
      inActiveScope || globalState.activeScope === 'organization'
        ? globalState.activeScope
        : projectsByScope.organization.some((p) => p.id === sourceProjectId)
          ? 'organization'
          : globalState.activeScope;
    const currentProjects = [
      ...(targetScope === globalState.activeScope ? globalState.projects : projectsByScope[targetScope] || []),
    ];
    const sourceIdx = currentProjects.findIndex((p) => p.id === sourceProjectId);
    const targetIdx = currentProjects.findIndex((p) => p.id === targetProjectId);
    if (sourceIdx < 0 || targetIdx < 0) return;

    const [moved] = currentProjects.splice(sourceIdx, 1);
    const targetProject = currentProjects.find((p) => p.id === targetProjectId);
    if (targetProject && moved.departmentId !== targetProject.departmentId) {
      moved.departmentId = targetProject.departmentId;
    }
    const insertIdx = currentProjects.findIndex((p) => p.id === targetProjectId);
    currentProjects.splice(insertIdx >= 0 ? insertIdx : targetIdx, 0, moved);

    const nextHierarchy = syncHierarchyProjectReferences(globalState.hierarchy, currentProjects);
    projectsByScope[targetScope] = currentProjects;
    globalState = {
      ...globalState,
      hierarchy: nextHierarchy,
      ...(targetScope === globalState.activeScope ? { projects: currentProjects } : {}),
    };
    persistHierarchyAndProjects({ hierarchy: nextHierarchy, projects: currentProjects }, targetScope);
    notify();
  }, []);

  const assignMemberToProject = useCallback((projectId: string, memberId: string) => {
    const proj = globalState.projects.find((p) => p.id === projectId);
    if (!proj) return;
    const nextProj = addProjectMemberSource(proj, memberId, 'direct');
    if (nextProj === proj) return;
    const nextProjects = globalState.projects.map((p) => (p.id === projectId ? nextProj : p));
    globalState = { ...globalState, projects: nextProjects };
    persistHierarchyAndProjects({ hierarchy: globalState.hierarchy, projects: nextProjects }, globalState.activeScope);
    notify();
  }, []);

  const removeMemberFromProject = useCallback((projectId: string, memberId: string) => {
    const proj = globalState.projects.find((p) => p.id === projectId);
    if (!proj) return;
    const nextProj = removeProjectMemberSource(proj, memberId, 'direct');
    const nextProjects = globalState.projects.map((p) => (p.id === projectId ? nextProj : p));
    globalState = { ...globalState, projects: nextProjects };
    persistHierarchyAndProjects({ hierarchy: globalState.hierarchy, projects: nextProjects }, globalState.activeScope);
    notify();
  }, []);

  const removeMembersFromDepartmentProjects = useCallback((departmentId: string, memberIds: string[]) => {
    const memberIdSet = new Set(memberIds);
    let changed = false;
    const nextProjects = globalState.projects.map((project) => {
      if (project.departmentId !== departmentId) return project;
      const currentMemberIds = project.memberIds || [];
      if (!currentMemberIds.some((id) => memberIdSet.has(id))) return project;
      changed = true;
      return {
        ...project,
        memberIds: currentMemberIds.filter((id) => !memberIdSet.has(id)),
        updatedAt: Date.now(),
      };
    });
    if (!changed) return;
    globalState = { ...globalState, projects: nextProjects };
    persistHierarchyAndProjects({ hierarchy: globalState.hierarchy, projects: nextProjects }, globalState.activeScope);
    notify();
  }, []);

  const addOrgCronJob = useCallback((job: OrgCronJob) => {
    const normalizedJob: OrgCronJob = {
      ...job,
      freshSession: job.freshSession !== false,
      nextRunAt: job.enabled ? (job.nextRunAt ?? computeNextCronRunAt(job.cronExpression)) : undefined,
    };
    const nextCron = [...globalState.cronJobs.filter((c) => c.id !== normalizedJob.id), normalizedJob];
    globalState = { ...globalState, cronJobs: nextCron };
    saveStored(STORAGE_KEYS.CRON_JOBS, nextCron);
    notify();

    return ipcBridge.cron.addJob
      ?.invoke?.({
        name: `Org: ${normalizedJob.name}`,
        description: `Department: ${normalizedJob.departmentId}`,
        schedule: {
          kind: 'cron',
          expr: normalizedJob.cronExpression || '0 9 * * *',
          description: `Org: ${normalizedJob.name}`,
        },
        prompt: normalizedJob.taskDirective,
        conversation_id: '',
        conversation_title: `Org Scheduled: ${normalizedJob.name}`,
        created_by: 'user',
        execution_mode: 'new_conversation',
      })
      ?.then((created) => {
        if (created?.id && created.id !== normalizedJob.id) {
          updateOrgCronJobImperative(normalizedJob.id, { backendJobId: created.id });
        }
        return created;
      })
      ?.catch((err) => {
        console.warn('[useOrgStore] Sync add cron job failed:', err);
      });
  }, []);

  const removeOrgCronJob = useCallback((jobId: string) => {
    const target = globalState.cronJobs.find((c) => c.id === jobId);
    const nextCron = globalState.cronJobs.filter((c) => c.id !== jobId);
    globalState = { ...globalState, cronJobs: nextCron };
    saveStored(STORAGE_KEYS.CRON_JOBS, nextCron);
    notify();

    void ipcBridge.cron.removeJob?.invoke?.({ job_id: target?.backendJobId || jobId })?.catch((err) => {
      console.warn('[useOrgStore] Sync remove cron job failed:', err);
    });
  }, []);

  const toggleCronJob = useCallback((jobId: string) => {
    const target = globalState.cronJobs.find((c) => c.id === jobId);
    if (!target) return;
    const nextEnabled = !target.enabled;
    updateOrgCronJobImperative(jobId, {
      enabled: nextEnabled,
      nextRunAt: nextEnabled ? computeNextCronRunAt(target.cronExpression) : undefined,
    });
  }, []);

  const updateOrgCronJob = useCallback((jobId: string, patch: Partial<OrgCronJob>) => {
    updateOrgCronJobImperative(jobId, patch);
  }, []);

  const runOrgCronJob = useCallback(async (jobId: string) => {
    await runOrgCronJobImperative(jobId);
  }, []);

  // Fresh-start cache: clear backendConversationId for conversations tied to a
  // department so the next task begins a brand-new ACP conversation (zero
  // cached context/tokens between runs).
  const clearOrgConversationCache = useCallback((departmentId?: string) => {
    clearOrgConversationCacheImperative(departmentId);
  }, []);

  // Enqueue a task for sequential org execution. Each task runs to completion
  // before the next starts, with a fresh conversation (zero cached context) per task.
  const enqueueOrgTask = useCallback((task: OrgQueuedTask) => {
    enqueueOrgTaskImperative(task);
  }, []);

  const processOrgTaskQueue = useCallback(async () => {
    await processOrgTaskQueueImperative();
  }, []);

  const clearOpenChatError = useCallback(() => {
    globalState = { ...globalState, openChatError: null };
    notify();
  }, []);

  const openChat = useCallback(
    function openChat(
      target: OrgChatTarget,
      options?: { scope?: OrgScope; select?: boolean; paneConversationId?: string }
    ): { ok: boolean; conversationId?: string; error?: string } {
      const t = (key: string, opts?: Record<string, unknown>) =>
        (opts?.defaultValue as string) ||
        (i18next.isInitialized ? (i18next.t(key, opts as Record<string, string>) as string) : key) ||
        key;

      const targetScope: OrgScope = options?.scope ?? globalState.activeScope;
      const shouldSelect = options?.select ?? true;
      const isTargetActive = targetScope === globalState.activeScope;
      const scopedProjects = isTargetActive ? globalState.projects : projectsByScope[targetScope] || [];
      const scopedConversations = isTargetActive ? globalState.conversations : conversationsByScope[targetScope] || [];

      if (target.type === 'project_head' && targetScope === 'organization') {
        const project = scopedProjects.find((item) => item.id === target.id);
        if (project) {
          void openProjectTeamChat(project.id, Boolean(target.createNew), undefined, options?.paneConversationId).catch(
            (error: unknown) => {
              reportOrganizationError(String(error), () => openChat(target, options));
            }
          );
          const existingProjectChat = scopedConversations
            .filter((item) => item.projectId === project.id)
            .toSorted((a, b) => b.timestamp - a.timestamp)[0];
          return options ? { ok: true, conversationId: existingProjectChat?.id } : { ok: true };
        }
      }
      const result = resolveOrgChatTarget(
        target,
        globalState.hierarchy,
        scopedProjects,
        scopedConversations,
        targetScope,
        t,
        globalState.members
      );
      if ('error' in result) {
        reportOrganizationError(result.error, () => {
          if (globalState.activeScope === targetScope) openChat(target, options);
        });
        globalState = {
          ...globalState,
          openChatError: result.error,
          ...(isTargetActive && shouldSelect ? { selectedConversationId: null, orgViewMode: 'chat' as const } : {}),
        };
        notify();
        return { ok: false, error: result.error };
      }

      let nextHierarchy = result.mutatedHierarchy
        ? syncHierarchyProjectReferences(result.mutatedHierarchy, scopedProjects)
        : globalState.hierarchy;
      let nextProjects = scopedProjects;

      if (result.updatedProject) {
        const exists = nextProjects.some((p) => p.id === result.updatedProject!.id);
        nextProjects = exists
          ? nextProjects.map((p) => (p.id === result.updatedProject!.id ? result.updatedProject! : p))
          : [...nextProjects, result.updatedProject!];
        nextHierarchy = syncHierarchyProjectReferences(result.mutatedHierarchy || nextHierarchy, nextProjects);
      }

      const resolvedConv: OrgConversation = {
        ...result.conversation,
        mode: result.conversation.mode ?? targetScope,
        ...(result.conversation.createdAt !== undefined ? { createdAt: result.conversation.createdAt } : {}),
        ...(result.conversation.updatedAt !== undefined ? { updatedAt: result.conversation.updatedAt } : {}),
      };

      const existingIdx = scopedConversations.findIndex((c) => c.id === resolvedConv.id);
      const hasStructuralChange = Boolean(result.mutatedHierarchy || result.updatedProject);

      // Non-selecting lookups (e.g. DockedOrgChatPanel bootstrapping a 1:1 thread)
      // must NOT reorder conversations or rewrite shared storage when the thread
      // already exists — otherwise a pop-out window would unshift Root CEO to index 0
      // and could clobber the main window's active chat / side-by-side panes.
      if (!shouldSelect && existingIdx >= 0 && !hasStructuralChange) {
        return options ? { ok: true, conversationId: resolvedConv.id } : { ok: true };
      }

      let nextConversations: OrgConversation[];
      if (existingIdx >= 0) {
        nextConversations = [...scopedConversations];
        nextConversations[existingIdx] = {
          ...nextConversations[existingIdx],
          ...resolvedConv,
          messages: nextConversations[existingIdx].messages,
        };
        if (shouldSelect) {
          // move to front only when explicitly selected as the active conversation
          const [item] = nextConversations.splice(existingIdx, 1);
          nextConversations.unshift(item);
        }
      } else {
        nextConversations = shouldSelect
          ? [resolvedConv, ...scopedConversations]
          : [...scopedConversations, resolvedConv];
      }

      const nextState: Partial<OrgStoreState> = {
        hierarchy: nextHierarchy,
        openChatError: null,
      };

      if (isTargetActive) {
        nextState.projects = nextProjects;
        nextState.conversations = nextConversations;
      }
      if (targetScope === 'organization') {
        nextState.organizationProjects = nextProjects;
        nextState.organizationConversations = nextConversations;
      }

      if (isTargetActive && shouldSelect) {
        nextState.selectedConversationId = resolvedConv.id;
        nextState.orgViewMode = 'chat';
        nextState.commandCenterTab = 'tasks';

        if (target.type === 'department_head') {
          nextState.selectedDepartmentId = result.departmentId || target.id;
          nextState.selectedTeamId = null;
          nextState.selectedProjectId = null;
          nextState.focusedNodeId = result.departmentId || target.id;
        } else if (target.type === 'project_head') {
          nextState.selectedDepartmentId = result.departmentId || globalState.selectedDepartmentId;
          nextState.selectedTeamId = result.teamId || null;
          nextState.selectedProjectId = result.projectId || target.id;
          nextState.focusedNodeId = `project-${result.projectId || target.id}`;
        } else if (target.type === 'member') {
          nextState.selectedDepartmentId = result.departmentId || globalState.selectedDepartmentId;
          nextState.selectedTeamId = result.teamId || null;
          if (result.projectId) {
            nextState.selectedProjectId = result.projectId;
          }
          nextState.focusedNodeId = target.id;
        } else {
          nextState.selectedDepartmentId = null;
          nextState.selectedTeamId = null;
          nextState.selectedProjectId = null;
          nextState.focusedNodeId = 'root-ceo';
        }

        // Normal chat selection focuses the chosen conversation as the single active pane;
        // explicit side-by-side split uses openDirectReportPane / openConversationSideBySide,
        // and replacing a specific side-by-side pane (e.g. left pane on New chat) preserves other panes.
        const paneConversationId = options?.paneConversationId;
        const openIds = globalState.openConversationIds;
        const replaceInPlace = Boolean(paneConversationId && openIds.includes(paneConversationId));
        if (replaceInPlace && globalState.orgViewMode === 'split') {
          nextState.orgViewMode = 'split';
        }
        const nextOpen = replaceInPlace
          ? openIds.includes(resolvedConv.id)
            ? openIds
            : openIds.map((openId) => (openId === paneConversationId ? resolvedConv.id : openId))
          : [resolvedConv.id];
        nextState.openConversationIds = nextOpen;
        lastActiveConversationByScope[targetScope] = resolvedConv.id;
        saveSelectedConversation(resolvedConv.id);
        saveOpenConversations(targetScope, nextOpen);
      }

      projectsByScope[targetScope] = nextProjects;
      conversationsByScope[targetScope] = nextConversations;

      globalState = { ...globalState, ...(nextState as OrgStoreState) };
      persistHierarchyAndProjects({ hierarchy: nextHierarchy, projects: nextProjects }, targetScope);
      saveScopedConversations(nextConversations, targetScope);
      notify();
      return options ? { ok: true, conversationId: resolvedConv.id } : { ok: true };
    },
    [openProjectTeamChat]
  );

  /**
   * Opens a direct report (department head / team head) as an additional
   * side-by-side pane, keeping every chat that is already open available.
   * Displaying the pane never starts an agent session; a session only begins
   * when the user sends a message from the pane.
   */
  const openDirectReportPane = useCallback(function openDirectReportPane(target: OrgChatTarget): {
    ok: boolean;
    error?: string;
  } {
    const t = (key: string, opts?: Record<string, unknown>) =>
      (opts?.defaultValue as string) ||
      (i18next.isInitialized ? (i18next.t(key, opts as Record<string, string>) as string) : key) ||
      key;

    const result = resolveOrgChatTarget(
      target,
      globalState.hierarchy,
      globalState.projects,
      globalState.conversations,
      globalState.activeScope,
      t,
      globalState.members
    );
    if ('error' in result) {
      const scope = globalState.activeScope;
      reportOrganizationError(result.error, () => {
        if (globalState.activeScope === scope) openDirectReportPane(target);
      });
      globalState = { ...globalState, openChatError: result.error };
      notify();
      return { ok: false, error: result.error };
    }

    let nextHierarchy = result.mutatedHierarchy
      ? syncHierarchyProjectReferences(result.mutatedHierarchy, globalState.projects)
      : globalState.hierarchy;
    let nextProjects = globalState.projects;

    if (result.updatedProject) {
      const exists = nextProjects.some((p) => p.id === result.updatedProject!.id);
      nextProjects = exists
        ? nextProjects.map((p) => (p.id === result.updatedProject!.id ? result.updatedProject! : p))
        : [...nextProjects, result.updatedProject!];
      nextHierarchy = syncHierarchyProjectReferences(result.mutatedHierarchy || nextHierarchy, nextProjects);
    }

    const resolvedConv: OrgConversation = {
      ...result.conversation,
      mode: result.conversation.mode ?? globalState.activeScope,
      ...(result.conversation.createdAt !== undefined ? { createdAt: result.conversation.createdAt } : {}),
      ...(result.conversation.updatedAt !== undefined ? { updatedAt: result.conversation.updatedAt } : {}),
    };

    const existingIdx = globalState.conversations.findIndex((c) => c.id === resolvedConv.id);
    let nextConversations: OrgConversation[];
    if (existingIdx >= 0) {
      nextConversations = [...globalState.conversations];
      nextConversations[existingIdx] = {
        ...nextConversations[existingIdx],
        ...resolvedConv,
        messages: nextConversations[existingIdx].messages,
      };
      // move to front
      const [item] = nextConversations.splice(existingIdx, 1);
      nextConversations.unshift(item);
    } else {
      nextConversations = [resolvedConv, ...globalState.conversations];
    }

    // Keep active department/project panes open and append the direct report beside it;
    // when opening a department's teammate, drop any unrelated Root CEO chat that may
    // have lingered from an earlier view so teammates open cleanly side-by-side.
    const rootCeoId = nextHierarchy.rootCeo.ceoAgent?.id;
    const currentOpen = globalState.openConversationIds.filter((id) => {
      const chat = nextConversations.find((c) => c.id === id);
      if (!chat) return false;
      if (target.type === 'member' && result.departmentId && isRootCeoConversation(chat, rootCeoId)) {
        return false;
      }
      return true;
    });
    const selected = globalState.selectedConversationId;
    const selectedChatObj = selected ? nextConversations.find((c) => c.id === selected) : undefined;
    const keepSelected =
      selected &&
      selectedChatObj &&
      !(target.type === 'member' && result.departmentId && isRootCeoConversation(selectedChatObj, rootCeoId));
    const base = keepSelected && !currentOpen.includes(selected) ? [selected] : currentOpen;
    if (!base.includes(resolvedConv.id) && base.length >= 3) {
      return { ok: false };
    }
    const nextOpen = base.includes(resolvedConv.id) ? base : [...base, resolvedConv.id];

    projectsByScope[globalState.activeScope] = nextProjects;
    conversationsByScope[globalState.activeScope] = nextConversations;
    lastActiveConversationByScope[globalState.activeScope] = resolvedConv.id;

    globalState = {
      ...globalState,
      hierarchy: nextHierarchy,
      projects: nextProjects,
      conversations: nextConversations,
      openConversationIds: nextOpen,
      selectedConversationId: resolvedConv.id,
      orgViewMode: 'chat',
      openChatError: null,
    };
    saveSelectedConversation(resolvedConv.id);
    saveOpenConversations(globalState.activeScope, nextOpen);
    persistHierarchyAndProjects({ hierarchy: nextHierarchy, projects: nextProjects }, globalState.activeScope);
    saveScopedConversations(nextConversations);
    notify();
    return { ok: true };
  }, []);

  const recordApprovedLineup = useCallback((lineup: unknown, proposalId?: string, projectId?: string): string => {
    const id = `lineup-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const record: ApprovedLineupRecord = {
      id,
      proposalId,
      projectId,
      lineup,
      approvedAt: Date.now(),
    };
    const nextRecords = [record, ...(globalState.approvedLineups || [])].slice(0, 50);
    globalState = {
      ...globalState,
      approvedLineups: nextRecords,
    };
    saveStored(STORAGE_KEYS.APPROVED_LINEUPS, nextRecords);
    notify();
    return id;
  }, []);

  const setAutoApprovePermissions = useCallback((mode: boolean | AutoApprovePermissionsMode) => {
    const finalMode: AutoApprovePermissionsMode =
      typeof mode === 'boolean' ? (mode ? 'yolo' : 'off') : mode === 'all' ? 'yolo' : mode;
    globalState = {
      ...globalState,
      autoApprovePermissions: finalMode,
    };
    saveStored(STORAGE_KEYS.AUTO_APPROVE_PERMISSIONS, finalMode);
    notify();
  }, []);

  const setActiveFilter = useCallback((filter: 'all' | 'active' | 'dormant' | 'shared') => {
    if (globalState.activeFilter === filter) return;
    globalState = { ...globalState, activeFilter: filter };
    notify();
  }, []);

  return {
    ...state,
    setActiveFilter,
    commitOrganizationImport,
    recordApprovedLineup,
    setAutoApprovePermissions,
    setOrgAgentTimeoutSeconds: setOrgAgentTimeoutSecondsInStore,
    setActiveScope,
    updateNodeStatus,
    setHoveredCanonicalAgentId,
    setSelectedCanonicalAgentId,
    setSelectedDepartment,
    setSelectedTeam,
    setSelectedProject,
    setFocusedNode,
    clearOrgSelection,
    resetToDefault,
    addDepartment,
    removeDepartment,
    removeOrgTeam,
    archiveDepartment,
    updateDepartment,
    transferProject: transferProjectInStore,
    transferTeam: transferTeamInStore,
    mergeDepartments: mergeDepartmentsInStore,
    addSubTeam,
    updateTeamNode,
    addTeamMember: handleAddTeamMember,
    removeTeamMember: handleRemoveTeamMember,
    updateTeamMember,
    updateMember,
    updateRootCeo,
    updateAgentModel,
    updateAgentRuntime,
    addOrgConversation: addOrgConversationImperative,
    openTeamChat,
    saveTeamCliDefaults,
    openProjectTeamChat,
    openDepartmentTeamChat,
    consultRepoTeamInProject,
    refreshFromDurableStore: syncFromPersistentStore,
    refreshOrganizationData: refreshFromPersistentStore,
    recordTeamChatPrompt,
    addOrgProject,
    upsertOrgProject,
    deleteOrgProject,
    upsertMember,
    deleteMember,
    assignMemberToProject,
    removeMemberFromProject,
    removeMembersFromDepartmentProjects,
    addOrgCronJob,
    removeOrgCronJob,
    toggleCronJob,
    runOrgCronJob,
    updateOrgCronJob,
    clearOrgConversationCache,
    enqueueOrgTask,
    processOrgTaskQueue,
    touchNodeActivity,
    setOrgViewMode,
    setCommandCenterTab,
    setAutoResumeOnError,
    setSelectedConversationId,
    setConversationWorking,
    openConversationSideBySide,
    closeOpenConversation,
    deleteOrgConversation,
    renameOrgConversation,
    openChat,
    openDirectReportPane,
    clearOpenChatError,
    reorderDepartments,
    reorderProjects,
  };
}

export type OrganizationImportPayload = {
  newDepartment?: OrgDepartmentNode;
  addedTeams?: Array<{ departmentId: string; team: OrgTeamNode }>;
  addedProjects?: OrgProject[];
  addedConversations?: OrgConversation[];
  addedMembers?: OrgAgentMember[];
};

/** Resolve a chat's native runtime back to its owning Organization team. */
/** Read the saved slot mapping for an assignment. */
export function getAssignmentSlots(backendTeamId: string): Record<string, string> | undefined {
  return conversationsByScope.organization.find((chat) => chat.backendTeamId === backendTeamId)?.assignmentSlots;
}

/** Keep employee IDs linked to runtime slots independently of assistant profiles. */
export function saveAssignmentSlots(backendTeamId: string, assignmentSlots: Record<string, string>): void {
  const chats = conversationsByScope.organization;
  const current = chats.find((chat) => chat.backendTeamId === backendTeamId);
  if (!current || JSON.stringify(current.assignmentSlots) === JSON.stringify(assignmentSlots)) return;
  const next = chats.map((chat) =>
    chat === current ? Object.assign(chat, { assignmentSlots: { ...assignmentSlots } }) : chat
  );
  conversationsByScope.organization = next;
  if (globalState.activeScope === 'organization') globalState = { ...globalState, conversations: next };
  saveScopedConversations(next, 'organization');
  notify();
}

export function getOrganizationTeamIdForBackend(backendTeamId: string): string | undefined {
  const chats =
    globalState.activeScope === 'organization' ? globalState.conversations : conversationsByScope.organization || [];
  return chats.find((chat) => chat.backendTeamId === backendTeamId)?.teamId;
}

/** Read a chat by its Organization ID even while a different scope is visible. */
export function getOrganizationConversation(id: string): OrgConversation | undefined {
  const chats =
    globalState.activeScope === 'organization' ? globalState.conversations : conversationsByScope.organization || [];
  return chats.find((chat) => chat.id === id);
}

/** Returns native runtime IDs owned by Organization teams, projects, and chats. */
export function getOrganizationBackendTeamIds(): Set<string> {
  const ids = new Set<string>();
  for (const dept of globalState.hierarchy.departments) {
    for (const team of flattenTeams(dept.teams)) {
      if (team.backendTeamId) ids.add(team.backendTeamId);
    }
  }
  const orgProjects =
    globalState.activeScope === 'organization' ? globalState.projects : projectsByScope.organization || [];
  for (const proj of orgProjects) {
    if (proj.backendTeamId) ids.add(proj.backendTeamId);
  }
  const orgChats =
    globalState.activeScope === 'organization' ? globalState.conversations : conversationsByScope.organization || [];
  for (const chat of orgChats) {
    if (chat.backendTeamId) ids.add(chat.backendTeamId);
  }
  return ids;
}

/** Resolve legacy Organization conversations without a mode in the backend payload. */
export function isOrganizationBackendConversation(id: string): boolean {
  return conversationsByScope.organization.some((chat) => chat.backendConversationId === id);
}

/**
 * Imperatively select an Organization chat or team matching a backend conversation/team ID
 * so notification clicks land directly on the originating Organization chat.
 */
export function selectOrganizationTargetForBackend({
  conversationId,
  teamId,
}: {
  conversationId?: string;
  teamId?: string;
}): boolean {
  const orgChats =
    globalState.activeScope === 'organization' ? globalState.conversations : conversationsByScope.organization || [];
  const orgProjects =
    globalState.activeScope === 'organization' ? globalState.projects : projectsByScope.organization || [];

  const matchedChat =
    (conversationId
      ? orgChats.find((chat) => chat.backendConversationId === conversationId || chat.id === conversationId)
      : undefined) ??
    (teamId ? orgChats.find((chat) => chat.backendTeamId === teamId || chat.teamId === teamId) : undefined);

  const activateOrgScope = () => {
    const previousMode = globalState.activeScope;
    if (previousMode !== 'organization') {
      lastActiveConversationByScope[previousMode] = globalState.selectedConversationId;
    }
  };

  if (matchedChat) {
    activateOrgScope();
    const currentOpen =
      globalState.activeScope === 'organization'
        ? globalState.openConversationIds
        : (readStoredOpenConversations('organization') ?? []);
    const nextOpen = currentOpen.includes(matchedChat.id) ? currentOpen : [matchedChat.id];

    globalState = {
      ...globalState,
      activeScope: 'organization',
      projects: orgProjects,
      conversations: orgChats,
      selectedDepartmentId: matchedChat.departmentId ?? globalState.selectedDepartmentId,
      selectedProjectId: matchedChat.projectId ?? null,
      selectedTeamId: matchedChat.teamId ?? null,
      selectedConversationId: matchedChat.id,
      openConversationIds: nextOpen,
      orgViewMode: 'chat',
    };
    lastActiveConversationByScope.organization = matchedChat.id;
    saveSelectedConversation(matchedChat.id);
    saveOpenConversations('organization', nextOpen);
    notify();
    return true;
  }

  if (teamId) {
    const matchedProject = orgProjects.find((proj) => proj.backendTeamId === teamId);
    if (matchedProject) {
      activateOrgScope();
      globalState = {
        ...globalState,
        activeScope: 'organization',
        projects: orgProjects,
        conversations: orgChats,
        selectedDepartmentId: matchedProject.departmentId ?? globalState.selectedDepartmentId,
        selectedProjectId: matchedProject.id,
        selectedTeamId: null,
        selectedConversationId: null,
        openConversationIds: [],
        orgViewMode: 'chat',
      };
      notify();
      return true;
    }

    for (const dept of globalState.hierarchy.departments) {
      const matchedTeam = flattenTeams(dept.teams).find((team) => team.backendTeamId === teamId || team.id === teamId);
      if (matchedTeam) {
        activateOrgScope();
        globalState = {
          ...globalState,
          activeScope: 'organization',
          projects: orgProjects,
          conversations: orgChats,
          selectedDepartmentId: dept.id,
          selectedProjectId: null,
          selectedTeamId: matchedTeam.id,
          selectedConversationId: null,
          openConversationIds: [],
          orgViewMode: 'chat',
        };
        notify();
        return true;
      }
    }
  }

  return false;
}

/**
 * Atomically imports departments, teams, projects, members, and conversations
 * into the Organization namespace regardless of the currently active scope.
 */
export async function commitOrganizationImport(payload: OrganizationImportPayload): Promise<{
  hierarchy: OrgHierarchy;
  projects: OrgProject[];
}> {
  return enqueueOrgMutation(async () => {
    const now = Date.now();
    let nextHierarchy: OrgHierarchy = {
      ...globalState.hierarchy,
      departments: [...globalState.hierarchy.departments],
      lastUpdated: now,
    };

    if (payload.newDepartment) {
      const exists = nextHierarchy.departments.some((d) => d.id === payload.newDepartment!.id);
      if (!exists) {
        nextHierarchy.departments.push({
          ...payload.newDepartment,
          linkedProjects: payload.newDepartment.linkedProjects ?? [],
        });
      }
    }

    if (payload.addedTeams?.length) {
      for (const entry of payload.addedTeams) {
        nextHierarchy.departments = nextHierarchy.departments.map((dept) => {
          if (dept.id !== entry.departmentId) return dept;
          const alreadyExists = flattenTeams(dept.teams).some(
            (t) => t.id === entry.team.id || (entry.team.backendTeamId && t.backendTeamId === entry.team.backendTeamId)
          );
          if (alreadyExists) return dept;
          return {
            ...dept,
            teams: entry.team.parentTeamId
              ? insertSubTeamInTree(dept.teams, entry.team.parentTeamId, entry.team)
              : [...dept.teams, entry.team],
            lastActiveAt: now,
            updatedAt: now,
          };
        });
      }
    }

    const storedProjects = loadStored<OrgProject[]>(STORAGE_KEYS.PROJECTS, () => []);
    const existingOrgProjects =
      projectsByScope.organization.length > 0
        ? projectsByScope.organization
        : storedProjects.filter((p) => belongsToScope(p, 'organization'));

    let nextOrgProjects = [...existingOrgProjects];
    for (const rawProj of payload.addedProjects ?? []) {
      const normalized = normalizeOrgProject({
        ...rawProj,
        mode: 'organization',
        createdAt: rawProj.createdAt ?? now,
        updatedAt: now,
      });
      const idx = nextOrgProjects.findIndex((p) => p.id === normalized.id);
      if (idx === -1) {
        nextOrgProjects.push(normalized);
      } else {
        nextOrgProjects[idx] = { ...nextOrgProjects[idx], ...normalized };
      }
    }

    nextHierarchy = syncHierarchyProjectReferences(nextHierarchy, nextOrgProjects);

    const existingOrgConvs =
      conversationsByScope.organization.length > 0
        ? conversationsByScope.organization
        : loadStored<OrgConversation[]>(STORAGE_KEYS.CONVERSATIONS, () => []).filter((c) =>
            belongsToScope(c, 'organization')
          );

    const nextOrgConvs = [...existingOrgConvs];
    for (const rawConv of payload.addedConversations ?? []) {
      const conv: OrgConversation = {
        ...rawConv,
        mode: 'organization',
        createdAt: rawConv.createdAt ?? now,
        updatedAt: rawConv.updatedAt ?? now,
      };
      const idx = nextOrgConvs.findIndex((c) => c.id === conv.id);
      if (idx === -1) {
        nextOrgConvs.unshift(conv);
      } else {
        nextOrgConvs[idx] = conv;
      }
    }

    const nextMembers = [...(globalState.members || [])];
    for (const m of payload.addedMembers ?? []) {
      if (!nextMembers.some((existing) => existing.id === m.id)) {
        nextMembers.push(m);
      }
    }

    const retainedWorkplaceProjects = projectsByScope.workplace;
    const combinedProjects = [...nextOrgProjects, ...retainedWorkplaceProjects];
    const combinedConvs = [...nextOrgConvs, ...conversationsByScope.workplace];
    const persisted = await ipcBridge.org.saveFullBundle({
      hierarchy: nextHierarchy,
      projects: nextOrgProjects,
      members: nextMembers,
      conversations: combinedConvs,
      cronJobs: globalState.cronJobs,
    });
    if (!persisted) throw new Error('Could not persist the Organization import.');

    projectsByScope.organization = nextOrgProjects;
    conversationsByScope.organization = nextOrgConvs;
    // The backend transaction is authoritative. Refresh the local startup mirror.
    try {
      localStorage.setItem(STORAGE_KEYS.HIERARCHY, JSON.stringify(nextHierarchy));
      localStorage.setItem(STORAGE_KEYS.MEMBERS, JSON.stringify(nextMembers));
      localStorage.setItem(STORAGE_KEYS.PROJECTS, JSON.stringify(combinedProjects));
      localStorage.setItem(STORAGE_KEYS.CONVERSATIONS, JSON.stringify(combinedConvs));
    } catch (error) {
      console.warn('[useOrgStore] Could not update the Organization startup cache:', error);
    }

    globalState = {
      ...globalState,
      hierarchy: nextHierarchy,
      members: nextMembers,
      ...(globalState.activeScope === 'organization' ? { projects: nextOrgProjects, conversations: nextOrgConvs } : {}),
    };
    notify();

    return { hierarchy: nextHierarchy, projects: nextOrgProjects };
  });
}

/** Transfer a native Organization team or its linked project without recreating its runtime or files. */
export async function moveOrganizationTeamToWorkplace(backendTeamId: string, projectId?: string): Promise<void> {
  await enqueueOrgMutation(async () => {
    const orgProjects = projectsByScope.organization;
    const orgChats = conversationsByScope.organization;
    const movingProject = orgProjects.find(
      (project) => project.id === projectId && project.backendTeamId === backendTeamId
    );
    const teamIds = new Set(
      globalState.hierarchy.departments.flatMap((dept) =>
        dept.teams.filter((team) => team.backendTeamId === backendTeamId && !movingProject).map((team) => team.id)
      )
    );
    const movingChats = orgChats.filter(
      (chat) =>
        chat.backendTeamId === backendTeamId ||
        (chat.teamId && teamIds.has(chat.teamId)) ||
        (movingProject && chat.projectId === movingProject.id)
    );
    if (movingChats.some((chat) => !chat.backendTeamId && !chat.backendConversationId && chat.messages.length)) {
      throw new Error('This assignment contains Organization-only chat history that could not be transferred.');
    }
    const nativeIds = new Set([
      backendTeamId,
      ...movingChats.flatMap((chat) => (chat.backendTeamId ? [chat.backendTeamId] : [])),
    ]);
    const movingChatIds = new Set(movingChats.map((chat) => chat.id));
    const nextOrgChats = orgChats.filter((chat) => !movingChatIds.has(chat.id));
    const nextWorkplaceChats = [
      ...conversationsByScope.workplace.filter((chat) => !movingChatIds.has(chat.id)),
      ...movingChats.map((chat) => ({ ...chat, mode: 'workplace' as const })),
    ];
    const nextWorkplaceProjects = movingProject
      ? [
          ...projectsByScope.workplace.filter((project) => project.id !== movingProject.id),
          { ...movingProject, mode: 'workplace' as const },
        ]
      : projectsByScope.workplace;
    const nextOrgProjects = orgProjects
      .filter((project) => project.id !== movingProject?.id)
      .map((project) =>
        Object.assign(project, {
          teamIds: project.teamIds.filter((id) => !teamIds.has(id)),
          backendTeamId:
            project.backendTeamId && nativeIds.has(project.backendTeamId) ? undefined : project.backendTeamId,
        })
      );
    const nextHierarchy = syncHierarchyProjectReferences(
      {
        ...globalState.hierarchy,
        departments: globalState.hierarchy.departments.map((dept) => ({
          ...dept,
          teams: dept.teams.filter((team) => !teamIds.has(team.id)),
        })),
        lastUpdated: Date.now(),
      },
      nextOrgProjects
    );

    const revertedTeams: string[] = [];
    const revertedChats: { id: string; orgConversationId: string }[] = [];
    try {
      for (const id of nativeIds) {
        await ipcBridge.team.updateTeam.invoke({ id, mode: 'workplace' });
        revertedTeams.push(id);
      }
      for (const chat of movingChats) {
        if (!chat.backendConversationId || chat.backendTeamId) continue;
        const id = chat.backendConversationId;
        const updated = await ipcBridge.conversation.update.invoke({
          id,
          updates: { extra: { mode: 'workplace', orgConversationId: null } as Partial<TChatConversation['extra']> },
          merge_extra: true,
        });
        if (!updated) throw new Error('Could not move the linked conversation.');
        revertedChats.push({ id, orgConversationId: chat.id });
      }
      if (
        !(await ipcBridge.org.saveFullBundle({
          hierarchy: nextHierarchy,
          projects: [...nextOrgProjects, ...nextWorkplaceProjects],
          members: globalState.members,
          conversations: [...nextOrgChats, ...nextWorkplaceChats],
          cronJobs: globalState.cronJobs,
        }))
      )
        throw new Error('Could not persist the Workplace transfer.');
    } catch (error) {
      for (const id of revertedTeams.toReversed())
        await ipcBridge.team.updateTeam.invoke({ id, mode: 'organization' }).catch(console.error);
      for (const { id, orgConversationId } of revertedChats.toReversed())
        await ipcBridge.conversation.update
          .invoke({
            id,
            updates: { extra: { mode: 'organization', orgConversationId } as Partial<TChatConversation['extra']> },
            merge_extra: true,
          })
          .catch(console.error);
      throw error;
    }

    projectsByScope = { organization: nextOrgProjects, workplace: nextWorkplaceProjects };
    conversationsByScope = { organization: nextOrgChats, workplace: nextWorkplaceChats };
    globalState = {
      ...globalState,
      hierarchy: nextHierarchy,
      projects: projectsByScope[globalState.activeScope],
      conversations: conversationsByScope[globalState.activeScope],
      selectedTeamId: null,
      selectedProjectId: null,
      selectedConversationId: null,
    };
    try {
      localStorage.setItem(STORAGE_KEYS.HIERARCHY, JSON.stringify(nextHierarchy));
      localStorage.setItem(STORAGE_KEYS.PROJECTS, JSON.stringify([...nextOrgProjects, ...nextWorkplaceProjects]));
      localStorage.setItem(STORAGE_KEYS.CONVERSATIONS, JSON.stringify([...nextOrgChats, ...nextWorkplaceChats]));
    } catch (error) {
      console.warn('[useOrgStore] Could not refresh the Workplace transfer cache:', error);
    }
    notify();
  });
}
export function getOrgStoreSnapshot(): OrgStoreState {
  return globalState;
}

/** Capture Organization records affected by a reset, including chats outside the active pane. */
export function getOrganizationResetBackup() {
  return {
    version: 1,
    hierarchy: globalState.hierarchy,
    projects: projectsByScope.organization,
    conversations: conversationsByScope.organization,
    cronJobs: globalState.cronJobs,
  };
}

/**
 * Names and counts of the records `resetToDefault` will replace, so the reset
 * confirmation can identify exactly what will be deleted before it happens.
 */
export function getOrganizationResetSummary() {
  const departments = globalState.hierarchy.departments;
  return {
    departments: departments.map((dept) => dept.name),
    departmentCount: departments.length,
    projects: projectsByScope.organization.map((project) => project.name),
    conversations: conversationsByScope.organization.length,
    cronJobs: globalState.cronJobs.length,
  };
}

/** Applies an organization template idempotently and persists the result. */
export function applyOrgTemplateInStore(templateId: string) {
  const result = applyOrgTemplate({
    hierarchy: globalState.hierarchy,
    members: globalState.members ?? [],
    templateId,
    masterRoot: globalState.hierarchy.rootCeo.workspacePath,
  });
  globalState = { ...globalState, hierarchy: result.hierarchy, members: result.members };
  persistHierarchyAndProjects({ hierarchy: result.hierarchy, projects: globalState.projects }, globalState.activeScope);
  saveStored(STORAGE_KEYS.MEMBERS, result.members);
  notify();
  return result;
}

/** Read Organization projects when a transfer is initiated from Workplace. */
export function getOrganizationProject(projectId: string): OrgProject | undefined {
  return projectsByScope.organization.find((project) => project.id === projectId);
}

type DepartmentMove = {
  id: string;
  departmentId: string;
  departmentIds: string[];
  source: string;
  folder: string;
  completedRuntimeUpdates?: string[];
};

async function readDepartmentMove(): Promise<DepartmentMove | null> {
  const local = loadStored<DepartmentMove | null>(STORAGE_KEYS.DEPARTMENT_MOVE, () => null);
  if (local) return local;
  try {
    const saved = await ipcBridge.org.loadData(STORAGE_KEYS.DEPARTMENT_MOVE);
    return saved ? JSON.parse(saved) : null;
  } catch {
    return null;
  }
}

function departmentBranch(departmentId: string): Set<string> {
  const branch = new Set<string>([departmentId]);
  for (const departmentId of branch) {
    for (const item of globalState.hierarchy.departments) {
      if (item.parentDepartmentId === departmentId) branch.add(item.id);
    }
  }
  return branch;
}

/** Replay a saved move or propose a new one in the desktop. */
export function relocateDepartmentInStore(departmentId: string, folder: string, resume = false) {
  return enqueueOrgMutation(async () => {
    const previous = await readDepartmentMove();
    const department = globalState.hierarchy.departments.find(
      (item) => item.id === (resume ? previous?.departmentId : departmentId)
    );
    const requested = resume ? previous?.folder : folder.trim();
    if (!department || !requested || (resume && departmentId && departmentId !== department.id)) {
      return {
        success: false,
        error: resume ? 'No matching department move to resume.' : 'A department and destination are required.',
      };
    }
    if (previous && (previous.departmentId !== department.id || previous.folder !== requested)) {
      return { success: false, error: 'Another department move is pending. Resume that move first.' };
    }
    const source = previous?.source || department.workspacePath;
    if (!source) return { success: false, error: 'The department has no source folder.' };
    const move: DepartmentMove = previous || {
      id: crypto.randomUUID(),
      departmentId: department.id,
      departmentIds: [...departmentBranch(department.id)],
      source,
      folder: requested,
    };
    if (!(await saveStoredWithRetry(STORAGE_KEYS.DEPARTMENT_MOVE, move))) {
      return { success: false, error: 'Could not save the department move before starting.' };
    }
    const branch = new Set(move.departmentIds);
    const sharedFolders = [
      ...globalState.hierarchy.departments
        .filter((item) => !branch.has(item.id))
        .flatMap((item) => [
          item.workspacePath,
          ...(item.retainedWorkspacePaths || []),
          ...item.teams.flatMap((team) => [team.workspacePath, ...(team.workspacePaths || [])]),
        ]),
      ...globalState.projects
        .filter((project) => !branch.has(project.departmentId))
        .flatMap((project) => [project.workspacePath, project.path, ...(project.workspacePaths || [])]),
    ].filter((value): value is string => Boolean(value));
    const result = await requestDepartmentFolder(requested, source, sharedFolders, move.id);
    if (result.success === false) {
      if (result.cancelled) await saveStoredWithRetry(STORAGE_KEYS.DEPARTMENT_MOVE, null);
      return { ...result, resumable: !result.cancelled };
    }
    const { folder: destination, moved } = result;
    const orgProjects =
      globalState.activeScope === 'organization' ? globalState.projects : projectsByScope.organization || [];
    const orgChats =
      globalState.activeScope === 'organization' ? globalState.conversations : conversationsByScope.organization || [];

    function relocate<T extends string | null | undefined>(value: T): T | string {
      return value && moved ? rebaseDepartmentPath(value, source!, destination) : value;
    }
    const relocateAgent = (member: OrgAgentMember) => ({ ...member, workspacePath: relocate(member.workspacePath) });
    const projects = orgProjects.map((project) =>
      branch.has(project.departmentId) && moved
        ? Object.assign(project, {
            workspacePath: relocate(project.workspacePath),
            workspacePaths: project.workspacePaths?.map(relocate),
            context: project.context && {
              ...project.context,
              workspacePaths: project.context.workspacePaths?.map(relocate),
            },
            path: relocate(project.path),
          })
        : project
    );
    const departments = globalState.hierarchy.departments.map((item) => {
      if (!branch.has(item.id)) return item;
      const workspacePath = item.id === department.id ? destination : relocate(item.workspacePath);
      return {
        ...item,
        workspacePath,
        retainedWorkspacePaths: moved
          ? item.retainedWorkspacePaths?.map(relocate)
          : item.id === department.id
            ? [...new Set([...(item.retainedWorkspacePaths || []), source])]
            : item.retainedWorkspacePaths,
        departmentCeoAgent: { ...item.departmentCeoAgent, workspacePath },
        pmAgent: item.pmAgent && relocateAgent(item.pmAgent),
        teams: item.teams.map((team) => ({
          ...team,
          workspacePath: relocate(team.workspacePath),
          workspacePaths: team.workspacePaths?.map(relocate),
          teamLeadAgent: relocateAgent(team.teamLeadAgent),
          hrCoordinatorAgent: team.hrCoordinatorAgent && relocateAgent(team.hrCoordinatorAgent),
          members: team.members?.map(relocateAgent),
          specialistMembers: team.specialistMembers.map(relocateAgent),
        })),
      };
    });
    const hierarchy = syncHierarchyProjectReferences(
      { ...globalState.hierarchy, departments, lastUpdated: Date.now() },
      projects
    );
    const branchTeams = departments.filter((item) => branch.has(item.id)).flatMap((item) => item.teams);
    const branchProjects = projects.filter((project) => branch.has(project.departmentId));
    const assignedMemberIds = new Set([
      ...branchTeams.flatMap((team) =>
        [...team.specialistMembers, ...(team.members || []), team.teamLeadAgent].map((member) => member.id)
      ),
      ...branchProjects.flatMap((project) => project.memberIds || []),
    ]);
    const members = moved
      ? globalState.members.map((member) =>
          (member.departmentId && branch.has(member.departmentId)) || assignedMemberIds.has(member.id)
            ? relocateAgent(member)
            : member
        )
      : globalState.members;
    globalState = {
      ...globalState,
      hierarchy,
      members,
      ...(globalState.activeScope === 'organization' ? { projects } : {}),
    };
    notify();
    const saved = await Promise.all([
      saveStoredWithRetry(STORAGE_KEYS.HIERARCHY, hierarchy),
      moved ? saveScopedProjects(projects, 'organization') : true,
      moved ? saveStoredWithRetry(STORAGE_KEYS.MEMBERS, members) : true,
      moved && members.length ? ipcBridge.org.saveMembers(members) : true,
    ]);
    if (saved.includes(false)) {
      return {
        success: false,
        folder: destination,
        moved,
        resumable: true,
        error: 'Could not save all workspace bindings. Say resume to retry.',
      };
    }

    const runtimeUpdates = new Map<string, string>();
    const conversationUpdates = new Map<string, string>();
    if (moved) {
      const bindings = [...branchTeams, ...branchProjects];
      const departmentFolders = new Map(departments.map((item) => [item.id, item.workspacePath]));
      const destinations = new Map(
        bindings.map((binding) => [
          binding.id,
          binding.workspacePath ||
            binding.workspacePaths?.[0] ||
            ('path' in binding ? binding.path : undefined) ||
            departmentFolders.get(binding.departmentId),
        ])
      );
      for (const binding of bindings) {
        const workspace = destinations.get(binding.id);
        if (binding.backendTeamId && workspace) runtimeUpdates.set(binding.backendTeamId, workspace);
      }
      for (const chat of orgChats) {
        const workspace = chat.projectId
          ? destinations.get(chat.projectId)
          : chat.teamId
            ? destinations.get(chat.teamId)
            : departments.find((item) => item.id === chat.departmentId && branch.has(item.id))?.workspacePath;
        if (chat.backendTeamId && workspace) runtimeUpdates.set(chat.backendTeamId, workspace);
        else if (chat.backendConversationId && workspace)
          conversationUpdates.set(chat.backendConversationId, workspace);
      }
    }
    const complete = new Set(move.completedRuntimeUpdates);
    const updates = [
      ...[...runtimeUpdates].map(([id, workspace]) => ({
        key: `team:${id}`,
        run: () => ipcBridge.team.updateTeam.invoke({ id, workspace }),
      })),
      ...[...conversationUpdates].map(([id, workspace]) => ({
        key: `conversation:${id}`,
        run: () => ipcBridge.conversation.update.invoke({ id, updates: { extra: { workspace } }, merge_extra: true }),
      })),
    ].filter((update) => !complete.has(update.key));
    const results = await Promise.allSettled(
      updates.map(async (update) => {
        const saved = await update.run();
        if (saved === false) throw new Error('The runtime did not save the new workspace.');
        complete.add(update.key);
      })
    );
    const runtimeUpdateFailures = results.filter((update) => update.status === 'rejected').length;
    await saveStoredWithRetry(
      STORAGE_KEYS.DEPARTMENT_MOVE,
      runtimeUpdateFailures ? { ...move, completedRuntimeUpdates: [...complete] } : null
    );
    return {
      success: runtimeUpdateFailures === 0,
      folder: destination,
      moved,
      recoveryFolder: result.recoveryFolder,
      runtimeUpdateFailures,
      ...(runtimeUpdateFailures
        ? { resumable: true, error: 'Files moved. Say resume to retry the remaining runtime workspace updates.' }
        : {}),
    };
  });
}

export function setOrgStoreSnapshot(next: Partial<OrgStoreState>): void {
  globalState = { ...globalState, ...next };
  if (next.projects) {
    projectsByScope[globalState.activeScope] = next.projects;
  }
  if (next.conversations) {
    conversationsByScope[globalState.activeScope] = next.conversations;
    deletedConversationIds.clear();
    pendingDeletedConversationIds.clear();
    pendingReplaceAllConversations = false;
  }
  notify();
}

export function recordApprovedLineupInStore(lineup: unknown, proposalId?: string, projectId?: string): string {
  const id = `lineup-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const record: ApprovedLineupRecord = {
    id,
    proposalId,
    projectId,
    lineup,
    approvedAt: Date.now(),
  };
  const nextRecords = [record, ...(globalState.approvedLineups || [])].slice(0, 50);
  globalState = {
    ...globalState,
    approvedLineups: nextRecords,
  };
  saveStored(STORAGE_KEYS.APPROVED_LINEUPS, nextRecords);
  notify();
  return id;
}

export function updateApprovedLineupInStore(recordId: string, patch: Partial<ApprovedLineupRecord>): void {
  const existingRecords = globalState.approvedLineups || [];
  const nextRecords = existingRecords.map((r) => (r.id === recordId ? Object.assign(r, patch) : r));
  globalState = {
    ...globalState,
    approvedLineups: nextRecords,
  };
  saveStored(STORAGE_KEYS.APPROVED_LINEUPS, nextRecords);
  notify();
}

/** Sets the inactivity limit for newly started Organization agent runs. */
export function setOrgAgentTimeoutSecondsInStore(seconds: number): void {
  if (!Number.isFinite(seconds)) return;
  const normalized = Math.max(0, Math.min(3600, Math.round(seconds)));
  if (globalState.orgAgentTimeoutSeconds === normalized) return;
  globalState = { ...globalState, orgAgentTimeoutSeconds: normalized };
  saveStored(STORAGE_KEYS.AGENT_TIMEOUT_SECONDS, normalized);
  notify();
}

export function setAutoApprovePermissionsInStore(mode: boolean | AutoApprovePermissionsMode): void {
  const finalMode: AutoApprovePermissionsMode =
    typeof mode === 'boolean' ? (mode ? 'yolo' : 'off') : mode === 'all' ? 'yolo' : mode;
  globalState = {
    ...globalState,
    autoApprovePermissions: finalMode,
  };
  saveStored(STORAGE_KEYS.AUTO_APPROVE_PERMISSIONS, finalMode);
  notify();
}

export function resetOrgStoreForTesting(): void {
  activeOrgStoreConsumers = 0;
  if (orgRetentionTimer) {
    clearInterval(orgRetentionTimer);
    orgRetentionTimer = null;
  }
  if (unsubscribeOrgEvent) {
    unsubscribeOrgEvent();
    unsubscribeOrgEvent = null;
  }
  hydrationPromise = null;
  globalState = createInitialState();
  listeners.clear();
}

/** Transfer an existing project to another department and persist all affected store slices. */
export async function transferProjectInStore(projectId: string, targetDepartmentId: string) {
  return enqueueOrgMutation(async () => {
    const activeScope = globalState.activeScope;
    const result = applyTransferProject({
      hierarchy: globalState.hierarchy,
      projects: globalState.projects,
      conversations: globalState.conversations,
      cronJobs: globalState.cronJobs,
      projectId,
      targetDepartmentId,
    });
    if (result.ok === false) {
      return { success: false as const, error: result.error };
    }
    if (result.alreadyInDepartment) {
      return {
        success: true as const,
        alreadyInDepartment: true,
        project: result.project,
        sourceDepartmentId: result.sourceDepartmentId,
        targetDepartmentId,
      };
    }

    projectsByScope[activeScope] = result.projects;
    conversationsByScope[activeScope] = result.conversations;
    globalState = {
      ...globalState,
      hierarchy: result.hierarchy,
      projects: result.projects,
      conversations: result.conversations,
      cronJobs: result.cronJobs,
    };
    persistHierarchyAndProjects({ hierarchy: result.hierarchy, projects: result.projects }, activeScope);
    saveScopedConversations(result.conversations);
    saveStored(STORAGE_KEYS.CRON_JOBS, result.cronJobs);
    notify();

    return {
      success: true as const,
      alreadyInDepartment: false,
      project: result.project,
      sourceDepartmentId: result.sourceDepartmentId,
      targetDepartmentId,
    };
  });
}

/** Transfer an existing team and its members/chats to another department. */
export async function transferTeamInStore(
  teamId: string,
  targetDepartmentId: string,
  targetParentTeamId?: string | null
) {
  return enqueueOrgMutation(async () => {
    const activeScope = globalState.activeScope;
    const result = applyTransferTeam({
      hierarchy: globalState.hierarchy,
      projects: globalState.projects,
      members: globalState.members,
      conversations: globalState.conversations,
      cronJobs: globalState.cronJobs,
      teamId,
      targetDepartmentId,
      targetParentTeamId,
    });
    if (result.ok === false) {
      return { success: false as const, error: result.error };
    }
    if (result.alreadyInDepartment) {
      return {
        success: true as const,
        alreadyInDepartment: true,
        team: result.team,
        sourceDepartmentId: result.sourceDepartmentId,
        targetDepartmentId,
      };
    }

    conversationsByScope[activeScope] = result.conversations;
    globalState = {
      ...globalState,
      hierarchy: result.hierarchy,
      members: result.members,
      conversations: result.conversations,
      cronJobs: result.cronJobs,
    };
    persistHierarchyAndProjects({ hierarchy: result.hierarchy, projects: result.projects }, activeScope);
    saveStored(STORAGE_KEYS.MEMBERS, result.members);
    void ipcBridge.org.saveMembers(result.members).catch(() => {});
    saveScopedConversations(result.conversations);
    saveStored(STORAGE_KEYS.CRON_JOBS, result.cronJobs);
    notify();

    return {
      success: true as const,
      alreadyInDepartment: false,
      team: result.team,
      sourceDepartmentId: result.sourceDepartmentId,
      targetDepartmentId,
    };
  });
}

/** Consolidate sourceDepartmentId into targetDepartmentId, optionally relocating the merged department folder. */
export async function mergeDepartmentsInStore(
  sourceDepartmentId: string,
  targetDepartmentId: string,
  options?: { targetFolder?: string }
) {
  const mergeResult = await enqueueOrgMutation(async () => {
    const before = globalState;
    const activeScope = before.activeScope;
    const result = applyMergeDepartments({
      hierarchy: globalState.hierarchy,
      projects: globalState.projects,
      members: globalState.members,
      conversations: globalState.conversations,
      cronJobs: globalState.cronJobs,
      sourceDepartmentId,
      targetDepartmentId,
    });
    if (result.ok === false) {
      return { success: false as const, error: result.error };
    }

    projectsByScope[activeScope] = result.projects;
    conversationsByScope[activeScope] = result.conversations;
    globalState = {
      ...globalState,
      hierarchy: result.hierarchy,
      projects: result.projects,
      members: result.members,
      conversations: result.conversations,
      cronJobs: result.cronJobs,
      selectedDepartmentId:
        globalState.selectedDepartmentId === sourceDepartmentId ? targetDepartmentId : globalState.selectedDepartmentId,
    };
    persistHierarchyAndProjects({ hierarchy: result.hierarchy, projects: result.projects }, activeScope);
    saveStored(STORAGE_KEYS.MEMBERS, result.members);
    void ipcBridge.org.saveMembers(result.members).catch(() => {});
    saveScopedConversations(result.conversations);
    saveStored(STORAGE_KEYS.CRON_JOBS, result.cronJobs);
    notify();

    return {
      success: true as const,
      sourceDepartmentId,
      targetDepartmentId,
      targetDepartmentName: result.targetDepartment.name,
      targetWorkspacePath: result.targetDepartment.workspacePath,
      movedTeamsCount: result.movedTeamsCount,
      movedProjectsCount: result.movedProjectsCount,
      movedMembersCount: result.movedMembersCount,
      reparentedDepartmentsCount: result.reparentedDepartmentsCount,
      undo: () =>
        enqueueOrgMutation(async () => {
          const current = globalState;
          const unchanged = (['hierarchy', 'projects', 'members', 'conversations', 'cronJobs'] as const).every(
            (key) => current[key] === result[key]
          );
          if (options?.targetFolder?.trim() || current.activeScope !== activeScope || !unchanged) {
            return { success: false as const };
          }
          projectsByScope[activeScope] = before.projects;
          conversationsByScope[activeScope] = before.conversations;
          globalState = {
            ...current,
            hierarchy: before.hierarchy,
            projects: before.projects,
            members: before.members,
            conversations: before.conversations,
            cronJobs: before.cronJobs,
            selectedDepartmentId:
              current.selectedDepartmentId === targetDepartmentId && before.selectedDepartmentId === sourceDepartmentId
                ? sourceDepartmentId
                : current.selectedDepartmentId,
          };
          persistHierarchyAndProjects({ hierarchy: before.hierarchy, projects: before.projects }, activeScope);
          saveStored(STORAGE_KEYS.MEMBERS, before.members);
          void ipcBridge.org.saveMembers(before.members).catch(() => {});
          saveScopedConversations(before.conversations);
          saveStored(STORAGE_KEYS.CRON_JOBS, before.cronJobs);
          notify();
          return { success: true as const };
        }),
    };
  });

  if (!mergeResult.success) return mergeResult;

  const requestedFolder = options?.targetFolder?.trim();
  const currentFolder = mergeResult.targetWorkspacePath?.trim();
  if (requestedFolder && requestedFolder.toLowerCase() !== currentFolder?.toLowerCase()) {
    const relocateResult = await relocateDepartmentInStore(targetDepartmentId, requestedFolder);
    return {
      ...mergeResult,
      relocation: relocateResult,
    };
  }

  return mergeResult;
}

type MemberChoice = import('@/types/organization').OrgMemberCliOverride;
type RuntimeSlot = import('@/common/types/team/teamTypes').TeamAssistant;
const employeeKey = (m: OrgAgentMember) => m.canonicalAgentId || m.id;
const rosterName = (name: string) => name.trim().toLowerCase();

function assignmentMembers(project?: OrgProject, department?: OrgDepartmentNode, team?: OrgTeamNode) {
  const teams = team ? [team] : flattenTeams(department?.teams ?? []);
  const collect = (t: OrgTeamNode) => [
    t.teamLeadAgent,
    ...(t.hrCoordinatorAgent ? [t.hrCoordinatorAgent] : []),
    ...t.specialistMembers,
    ...(t.members ?? []),
  ];
  const selected = teams.filter((t) => !project || project.teamIds?.includes(t.id)).flatMap(collect);
  if (project) {
    const ids = new Set(project.memberIds);
    selected.push(
      ...[
        ...globalState.hierarchy.departments.flatMap((d) => flattenTeams(d.teams).flatMap(collect)),
        ...globalState.members,
      ].filter((m) => ids.has(m.id) || ids.has(m.canonicalAgentId))
    );
  } else if (department && !team)
    selected.push(department.departmentCeoAgent, ...(department.pmAgent ? [department.pmAgent] : []));
  return [...new Map(selected.map((m) => [m.id, m])).values()];
}

function uniqueEmployee(roster: OrgAgentMember[], match: (member: OrgAgentMember) => boolean) {
  const matches = new Map(roster.filter(match).map((m) => [employeeKey(m), m]));
  return matches.size === 1 ? [...matches.values()][0] : undefined;
}

// Preserve local permission modes. Only the assistant and model follow the employee.
function employeeSettings(
  settings: OrgTeamCliOverrides | undefined,
  roster: OrgAgentMember[],
  leader?: OrgAgentMember,
  sourceId?: string
) {
  const bindings = sourceId ? getAssignmentSlots(sourceId) : undefined;
  const next = { ...settings, byMemberId: { ...settings?.byMemberId }, byMemberName: { ...settings?.byMemberName } };
  let changed = false;
  for (const member of roster) {
    const choice = member.permanentCli;
    if (!choice) continue;
    changed = true;
    for (const key of [member.id, member.canonicalAgentId, bindings?.[member.id], member.backendSlotId]) {
      if (key) next.byMemberId[key] = { ...next.byMemberId[key], ...choice };
    }
    const name = rosterName(member.name);
    if (uniqueEmployee(roster, (m) => rosterName(m.name) === name))
      next.byMemberName[name] = { ...next.byMemberName[name], ...choice };
  }
  if (leader?.permanentCli) {
    changed = true;
    next.leaderAssistantId = leader.permanentCli.assistantId;
    next.leaderBackend = leader.permanentCli.backend;
    next.leaderModel = leader.permanentCli.model;
  }
  return changed ? next : settings;
}

async function persistEmployees(changes: Map<string, MemberChoice>) {
  if (!changes.size) return;
  const patch = (m: OrgAgentMember) => {
    const choice = changes.get(m.id) ?? changes.get(employeeKey(m));
    if (!choice) return m;
    const { assistantId, backend, model } = choice;
    return {
      ...m,
      permanentCli: { assistantId, backend, model },
      linkedAssistantId: assistantId,
      assistant_backend: backend,
      model: model
        ? {
            modelId: model,
            ...(backend === 'aionrs' && m.linkedAssistantId === assistantId && m.model?.providerId
              ? { providerId: m.model.providerId }
              : {}),
          }
        : undefined,
    };
  };
  const members = globalState.members.map(patch);
  const hierarchy = {
    ...globalState.hierarchy,
    lastUpdated: Date.now(),
    departments: globalState.hierarchy.departments.map((d) => ({
      ...d,
      departmentCeoAgent: patch(d.departmentCeoAgent),
      pmAgent: d.pmAgent && patch(d.pmAgent),
      teams: mapTeamsRecursive(d.teams, (t) => ({
        ...t,
        teamLeadAgent: patch(t.teamLeadAgent),
        hrCoordinatorAgent: t.hrCoordinatorAgent && patch(t.hrCoordinatorAgent),
        specialistMembers: t.specialistMembers.map(patch),
        members: t.members?.map(patch),
      })),
    })),
  };
  globalState = { ...globalState, members, hierarchy };
  notify();
  for (const [key, value] of [
    [STORAGE_KEYS.MEMBERS, members],
    [STORAGE_KEYS.HIERARCHY, hierarchy],
  ] as const) {
    if (!(await saveStoredWithRetry(key, value))) throw new Error(i18next.t('common.saveFailed'));
  }
}

async function rememberPreset(settings: OrgTeamCliOverrides, project?: OrgProject, department?: OrgDepartmentNode) {
  const roster = assignmentMembers(project, department);
  const changes = new Map<string, MemberChoice>();
  for (const m of roster) {
    const name = rosterName(m.name);
    const choice =
      settings.byMemberId?.[m.id] ??
      settings.byMemberId?.[m.canonicalAgentId] ??
      (uniqueEmployee(roster, (x) => rosterName(x.name) === name) ? settings.byMemberName?.[name] : undefined);
    if (choice?.assistantId && choice.backend) {
      changes.set(m.id, choice);
      changes.set(employeeKey(m), choice);
    }
  }
  await persistEmployees(changes);
}

/** Resolve slots inside the owning roster before propagating by durable identity. */
export async function syncTeamDefaults(teamId: string, slots: RuntimeSlot[]): Promise<Set<string>> {
  return enqueueOrgMutation(async () => {
    const verified = new Set<string>();
    if (globalState.activeScope !== 'organization') return verified;
    const chat = globalState.conversations.find((c) => c.backendTeamId === teamId);
    const project = globalState.projects.find((p) => p.backendTeamId === teamId || p.id === chat?.projectId);
    const department = globalState.hierarchy.departments.find(
      (d) => d.id === (project?.departmentId ?? chat?.departmentId) || d.backendTeamId === teamId
    );
    const team = flattenTeams(department?.teams ?? globalState.hierarchy.departments.flatMap((d) => d.teams)).find(
      (t) => t.id === chat?.teamId || t.backendTeamId === teamId
    );
    if (!project && !department && !team) return verified;
    const roster = assignmentMembers(project, department, project ? undefined : team);
    const bindings = getAssignmentSlots(teamId) ?? {};
    const changes = new Map<string, MemberChoice>();
    const defaults = {
      ...project?.cliDefaults,
      byMemberId: { ...project?.cliDefaults?.byMemberId },
      byMemberName: { ...project?.cliDefaults?.byMemberName },
    };
    for (const slot of slots) {
      if (!slot.model || !slot.assistant_id || !slot.assistant_backend) continue;
      const name = rosterName(slot.assistant_name);
      const ids = Object.keys(bindings).filter((k) => bindings[k] === slot.slot_id);
      const bound = uniqueEmployee(roster, (m) => ids.includes(m.id) || m.backendSlotId === slot.slot_id);
      const named = uniqueEmployee(roster, (m) => rosterName(m.name) === name);
      const member =
        bound ??
        (!ids.length && slots.filter((s) => rosterName(s.assistant_name) === name).length === 1 ? named : undefined);
      const choice = { assistantId: slot.assistant_id, backend: slot.assistant_backend, model: slot.model };
      if (member) {
        changes.set(member.id, choice);
        changes.set(employeeKey(member), choice);
      }
      if (project) {
        if (slot.role === 'leader') {
          defaults.leaderModel = slot.model;
          defaults.leaderBackend = slot.assistant_backend;
          defaults.leaderAssistantId = slot.assistant_id;
        }
        if (member) defaults.byMemberId[member.id] = { ...defaults.byMemberId[member.id], ...choice };
        if (named || slot.role === 'leader')
          defaults.byMemberName[name] = { ...defaults.byMemberName[name], ...choice };
      }
      if (member || (project && slot.role === 'leader')) verified.add(slot.slot_id);
    }
    await persistEmployees(changes);
    if (project && verified.size) {
      const projects = globalState.projects.map((p) =>
        p === project ? { ...p, cliDefaults: defaults, updatedAt: Date.now() } : p
      );
      if (!(await ipcBridge.org.saveProjects({ projects, mode: 'organization' }))) return new Set<string>();
      projectsByScope.organization = projects;
      globalState = { ...globalState, projects };
      saveStored(STORAGE_KEYS.PROJECTS, projects);
      notify();
      const saved = ((await ipcBridge.org.getProjects({ mode: 'organization' })) as OrgProject[]).find(
        (p) => p.id === project.id
      );
      if (JSON.stringify(saved?.cliDefaults) !== JSON.stringify(defaults)) return new Set<string>();
    }
    return verified;
  });
}
