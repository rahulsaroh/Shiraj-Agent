/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from 'react';
import { ipcBridge } from '@/common';
import type { ITeamTaskChangedEvent, ITeamTaskItem } from '@/common/types/team/teamTypes';
import type { OrgRoutingContract } from '@/common/types/routing/routingContract';
import type {
  OrgDashboardReport,
  OrgGoal,
  OrgReportPeriod,
  OrgTask,
  OrgTaskDeliverable,
  OrgTaskEvent,
  OrgTaskFilter,
} from '@/types/orgTasks';
import { getOrgStoreSnapshot } from './useOrgStore';

/** A routing pane: one routed task plus the chat it is executing in. */
export type RoutingPane = {
  paneId: string;
  /** The receiving (executing) team. */
  teamId: string;
  teamName: string;
  /** Originating team, for department-led routing. */
  senderTeamId: string | null;
  departmentId: string | null;
  message: string;
  status: 'pending' | 'routing' | 'sent' | 'received' | 'completed' | 'failed';
  taskId: string | null;
};

type OrgTasksState = {
  tasks: OrgTask[];
  allTasks: OrgTask[];
  total: number;
  hasMore: boolean;
  goals: OrgGoal[];
  report: OrgDashboardReport | null;
  loadingTasks: boolean;
  loadingAllTasks: boolean;
  loadingGoals: boolean;
  loadingReport: boolean;
  syncingBackend: boolean;
  tasksError: string | null;
  allTasksError: string | null;
  goalsError: string | null;
  reportError: string | null;
  syncError: string | null;
  /** Open routing panes. Lives here (not component state) so it survives tab switches. */
  routingPanes: RoutingPane[];
  /** The routing pane currently focused. */
  routingActivePaneId: string | null;
  /** Task ids the user has reopened. Backed by the backend status, mirrored for instant UI. */
  routingReopenedTaskIds: string[];
};

let state: OrgTasksState = {
  tasks: [],
  allTasks: [],
  total: 0,
  hasMore: false,
  goals: [],
  report: null,
  loadingTasks: false,
  loadingAllTasks: false,
  loadingGoals: false,
  loadingReport: false,
  syncingBackend: false,
  tasksError: null,
  allTasksError: null,
  goalsError: null,
  reportError: null,
  syncError: null,
  routingPanes: [],
  routingActivePaneId: null,
  routingReopenedTaskIds: [],
};

const listeners = new Set<(s: OrgTasksState) => void>();

function setState(patch: Partial<OrgTasksState>) {
  state = { ...state, ...patch };
  for (const listener of listeners) {
    listener(state);
  }
}

// --- Routing pane persistence ---
// Panes live in module scope so they survive OrgRoutingView unmounting; they
// are also persisted through the scoped org storage IPC so an app reload
// restores the panes the user left open. Closed panes leave the payload (they
// must not come back), and hydration never re-opens backend tasks on its own —
// only panes that were actually saved are restored.

const ROUTING_PANES_STORAGE_KEY = 'org.routingPanes';
const ROUTING_PANES_STORAGE_VERSION = 1;

type PersistedRoutingPanes = {
  version: number;
  panes: RoutingPane[];
  activePaneId: string | null;
};

const ROUTING_PANE_STATUSES: ReadonlySet<string> = new Set([
  'pending',
  'routing',
  'sent',
  'received',
  'completed',
  'failed',
]);

let routingPanesHydrated = false;
let routingPanesHydration: Promise<void> | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parsePersistedRoutingPanes(raw: string | null | undefined): PersistedRoutingPanes | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || parsed.version !== ROUTING_PANES_STORAGE_VERSION || !Array.isArray(parsed.panes)) {
    return null;
  }
  const panes: RoutingPane[] = [];
  for (const entry of parsed.panes) {
    if (!isRecord(entry)) continue;
    const { paneId, teamId, teamName, message, status } = entry;
    if (
      typeof paneId !== 'string' ||
      typeof teamId !== 'string' ||
      typeof teamName !== 'string' ||
      typeof message !== 'string' ||
      typeof status !== 'string' ||
      !ROUTING_PANE_STATUSES.has(status)
    ) {
      continue;
    }
    panes.push({
      paneId,
      teamId,
      teamName,
      senderTeamId: typeof entry.senderTeamId === 'string' ? entry.senderTeamId : null,
      departmentId: typeof entry.departmentId === 'string' ? entry.departmentId : null,
      message,
      status: status as RoutingPane['status'],
      taskId: typeof entry.taskId === 'string' ? entry.taskId : null,
    });
  }
  return {
    version: ROUTING_PANES_STORAGE_VERSION,
    panes,
    activePaneId: typeof parsed.activePaneId === 'string' ? parsed.activePaneId : null,
  };
}

// A pane caught mid-routing when the app closed has no taskId, so we cannot
// tell whether the backend accepted the assignment. Restore it as `failed`
// rather than `pending`: `pending` would offer a re-dispatch that may
// duplicate work the backend already scheduled.
function normalizeHydratedPane(pane: RoutingPane): RoutingPane {
  return pane.status === 'routing' ? { ...pane, status: 'failed' } : pane;
}

function persistRoutingPanes(): void {
  if (!routingPanesHydrated) return; // Never overwrite saved panes before they were loaded.
  try {
    const payload: PersistedRoutingPanes = {
      version: ROUTING_PANES_STORAGE_VERSION,
      panes: state.routingPanes,
      activePaneId: state.routingActivePaneId,
    };
    const saved = ipcBridge.org?.saveData?.(ROUTING_PANES_STORAGE_KEY, JSON.stringify(payload));
    if (saved) {
      void saved.then((ok) => {
        if (ok === false) {
          console.warn('[useOrgTasksStore] ipc saveData returned false for routing panes');
        }
      });
    }
  } catch {
    // Scoped storage is unavailable (renderer outside Electron / unit env): panes stay in-memory.
  }
}

/**
 * Restore the user's saved routing panes from scoped storage exactly once, then
 * reconcile their statuses against the backend task list. Only saved panes are
 * restored — backend tasks without a saved pane are never opened and nothing is
 * dispatched.
 */
export function hydrateRoutingPanes(): Promise<void> {
  if (routingPanesHydration) return routingPanesHydration;
  routingPanesHydration = (async () => {
    let restored = 0;
    try {
      const raw = await ipcBridge.org?.loadData?.(ROUTING_PANES_STORAGE_KEY);
      const payload = parsePersistedRoutingPanes(raw);
      if (payload && payload.panes.length > 0) {
        // Merge instead of replace: panes opened while hydration was in flight stay put.
        const existingPaneIds = new Set(state.routingPanes.map((pane) => pane.paneId));
        const existingTeamIds = new Set(state.routingPanes.map((pane) => pane.teamId));
        const restoredPanes = payload.panes
          .filter((pane) => !existingPaneIds.has(pane.paneId) && !existingTeamIds.has(pane.teamId))
          .map(normalizeHydratedPane);
        restored = restoredPanes.length;
        const merged = [...state.routingPanes, ...restoredPanes];
        const savedActive = payload.activePaneId;
        const activePaneId =
          state.routingActivePaneId ??
          (savedActive && merged.some((pane) => pane.paneId === savedActive)
            ? savedActive
            : (merged[0]?.paneId ?? null));
        setState({ routingPanes: merged, routingActivePaneId: activePaneId });
      }
    } catch {
      // No saved panes or storage unavailable — start empty, same as before persistence existed.
    }
    routingPanesHydrated = true;
    if (restored > 0) {
      // Reconcile the restored panes with current backend task statuses.
      await refreshAllOrgTasks();
    }
  })();
  return routingPanesHydration;
}

function buildNameMaps() {
  const snap = getOrgStoreSnapshot();
  const departmentNames: Record<string, string> = {};
  for (const d of snap.hierarchy.departments) {
    departmentNames[d.id] = d.name;
  }
  const projectNames: Record<string, string> = {};
  for (const p of snap.projects) {
    projectNames[p.id] = p.name;
  }
  const memberNames: Record<string, string> = {};
  for (const m of snap.members) {
    memberNames[m.id] = m.name;
  }
  return { departmentNames, projectNames, memberNames };
}

function resolveBackendContext(backendTeamId: string) {
  const snap = getOrgStoreSnapshot();
  const conv = snap.conversations.find((c) => c.backendTeamId === backendTeamId);
  const proj =
    (conv?.projectId && snap.projects.find((p) => p.id === conv.projectId)) ||
    snap.projects.find((p) => p.backendTeamId === backendTeamId);
  let teamId: string | null = conv?.teamId ?? null;
  let departmentId: string | null = proj?.departmentId ?? conv?.departmentId ?? null;

  if (!teamId) {
    for (const dept of snap.hierarchy.departments) {
      const team = dept.teams.find((t) => t.backendTeamId === backendTeamId);
      if (team) {
        teamId = team.id;
        if (!departmentId) departmentId = dept.id;
        break;
      }
    }
  }

  const { memberNames } = buildNameMaps();
  return {
    departmentId,
    projectId: proj?.id ?? null,
    teamId,
    conversationId: conv?.id ?? null,
    assignmentSlots: conv?.assignmentSlots,
    memberNamesById: memberNames,
  };
}

let currentFilter: OrgTaskFilter = { limit: 100, offset: 0, sortBy: 'recent_activity', sortDir: 'desc' };
let currentReportParams: {
  period: OrgReportPeriod;
  customStart?: number;
  customEnd?: number;
  departmentId?: string;
  projectId?: string;
  teamId?: string;
} = { period: 'today' };

export async function refreshOrgTasks(filter?: OrgTaskFilter): Promise<void> {
  const nextFilter = filter ?? currentFilter;
  currentFilter = nextFilter;
  setState({ loadingTasks: true, tasksError: null });
  try {
    const res = await ipcBridge.orgTasks.list(nextFilter);
    setState({
      tasks: res.tasks,
      total: res.total,
      hasMore: res.hasMore,
      loadingTasks: false,
      tasksError: null,
    });
  } catch (err) {
    setState({
      loadingTasks: false,
      tasksError: err instanceof Error ? err.message : String(err),
    });
  }
}

export async function refreshAllOrgTasks(): Promise<void> {
  setState({ loadingAllTasks: true, allTasksError: null });
  try {
    const res = await ipcBridge.orgTasks.list({ limit: -1 });
    setState({
      allTasks: res.tasks,
      routingPanes: state.routingPanes.map((pane) => {
        if (!pane.taskId) return pane;
        const task = res.tasks.find((item) => item.id === pane.taskId);
        if (!task) return pane;
        if (task.status === 'in_progress' || task.status === 'ready_for_review') {
          return { ...pane, status: 'sent' };
        }
        if (task.status === 'completed') return { ...pane, status: 'completed' };
        if (task.status === 'blocked' || task.status === 'cancelled') return { ...pane, status: 'failed' };
        return pane;
      }),
      loadingAllTasks: false,
      allTasksError: null,
    });
  } catch (err) {
    setState({
      loadingAllTasks: false,
      allTasksError: err instanceof Error ? err.message : String(err),
    });
  }
}

export async function refreshOrgGoals(): Promise<void> {
  setState({ loadingGoals: true, goalsError: null });
  try {
    const goals = await ipcBridge.orgTasks.listGoals();
    setState({ goals, loadingGoals: false, goalsError: null });
  } catch (err) {
    setState({
      loadingGoals: false,
      goalsError: err instanceof Error ? err.message : String(err),
    });
  }
}

export async function refreshOrgReport(params?: {
  period?: OrgReportPeriod;
  customStart?: number;
  customEnd?: number;
  departmentId?: string;
  projectId?: string;
  teamId?: string;
}): Promise<void> {
  const next = {
    period: params?.period ?? currentReportParams.period,
    customStart: params?.customStart ?? currentReportParams.customStart,
    customEnd: params?.customEnd ?? currentReportParams.customEnd,
    departmentId: params?.departmentId !== undefined ? params.departmentId : currentReportParams.departmentId,
    projectId: params?.projectId !== undefined ? params.projectId : currentReportParams.projectId,
    teamId: params?.teamId !== undefined ? params.teamId : currentReportParams.teamId,
  };
  currentReportParams = next;
  setState({ loadingReport: true, reportError: null });
  try {
    const maps = buildNameMaps();
    const report = await ipcBridge.orgTasks.getReport({
      ...next,
      ...maps,
    });
    setState({ report, loadingReport: false, reportError: null });
  } catch (err) {
    setState({
      loadingReport: false,
      reportError: err instanceof Error ? err.message : String(err),
    });
  }
}

function getOrganizationTeamIds(): Set<string> {
  const snap = getOrgStoreSnapshot();
  const teamIds = new Set<string>();
  for (const p of snap.projects) {
    if (p.mode !== 'workplace' && p.backendTeamId) teamIds.add(p.backendTeamId);
  }
  for (const c of snap.conversations) {
    if (c.mode !== 'workplace' && c.backendTeamId) teamIds.add(c.backendTeamId);
  }
  for (const d of snap.hierarchy.departments) {
    for (const t of d.teams) {
      if (t.backendTeamId) teamIds.add(t.backendTeamId);
    }
  }
  return teamIds;
}

export function isOrganizationBackendTeam(backendTeamId: string): boolean {
  if (!backendTeamId) return false;
  return getOrganizationTeamIds().has(backendTeamId);
}

let inFlightSync: Promise<void> | null = null;
let rerunSyncNeeded = false;
let rerunOnlyUnsynced = true;
const syncedTeamIds = new Set<string>();

async function fetchAllBackendTasks(backendTeamId: string): Promise<{ tasks: ITeamTaskItem[]; warning?: string }> {
  try {
    const byId = new Map<string, ITeamTaskItem>();
    let cursorTs: number | undefined;
    let cursorId: string | undefined;
    let hasMore = true;
    const seenCursors = new Set<string>();

    while (hasMore) {
      const page = await ipcBridge.team.listActivity.invoke({
        team_id: backendTeamId,
        kind: 'task',
        limit: 200,
        cursor_ts: cursorTs,
        cursor_id: cursorId,
      });
      for (const item of page.items) {
        if (item.kind === 'task' && item.task) {
          byId.set(item.task.id, item.task);
        }
      }
      if (page.has_more) {
        if (!page.next_cursor) {
          throw new Error(`Pagination cursor missing while syncing team ${backendTeamId}.`);
        }
        const cursorKey = JSON.stringify([page.next_cursor.ts, page.next_cursor.id]);
        if (seenCursors.has(cursorKey)) {
          throw new Error(`Pagination cursor stalled while syncing team ${backendTeamId}.`);
        }
        seenCursors.add(cursorKey);
        cursorTs = page.next_cursor.ts;
        cursorId = page.next_cursor.id;
        hasMore = true;
      } else {
        hasMore = false;
      }
    }

    if (byId.size > 0) {
      return { tasks: Array.from(byId.values()) };
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('Pagination cursor')) {
      throw err;
    }
    // Fallback to listTasks if activity endpoint is unavailable
  }

  const fallbackTasks = await ipcBridge.team.listTasks.invoke({ team_id: backendTeamId, limit: 5000 });
  const warning =
    fallbackTasks.length >= 5000
      ? `Team ${backendTeamId} reached the 5,000-task fallback limit; some older tasks may be omitted.`
      : undefined;
  return { tasks: fallbackTasks, warning };
}

export async function syncBackendTeamTasks(onlyUnsynced = false): Promise<void> {
  if (inFlightSync) {
    rerunSyncNeeded = true;
    rerunOnlyUnsynced = rerunOnlyUnsynced && onlyUnsynced;
    return inFlightSync;
  }
  inFlightSync = (async () => {
    const allTeamIds = getOrganizationTeamIds();
    const targetTeamIds = onlyUnsynced
      ? Array.from(allTeamIds).filter((id) => !syncedTeamIds.has(id))
      : Array.from(allTeamIds);

    if (targetTeamIds.length === 0) {
      return;
    }
    setState({ syncingBackend: true, syncError: null });
    const errors: string[] = [];
    const warnings: string[] = [];

    for (const backendTeamId of targetTeamIds) {
      try {
        const { tasks, warning } = await fetchAllBackendTasks(backendTeamId);
        if (warning) warnings.push(warning);
        if (tasks.length > 0) {
          const ctx = resolveBackendContext(backendTeamId);
          await ipcBridge.orgTasks.syncBackend({
            backendTeamId,
            tasks,
            ...ctx,
          });
        }
        if (!warning) syncedTeamIds.add(backendTeamId);
      } catch (err) {
        errors.push(`${backendTeamId}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    setState({
      syncingBackend: false,
      syncError:
        errors.length > 0
          ? `Failed to sync ${errors.length} team(s): ${errors[0]}`
          : warnings.length > 0
            ? warnings[0]
            : null,
    });

    await Promise.all([refreshOrgTasks(), refreshAllOrgTasks(), refreshOrgReport()]);
  })().finally(() => {
    inFlightSync = null;
    if (rerunSyncNeeded) {
      const nextUnsynced = rerunOnlyUnsynced;
      rerunSyncNeeded = false;
      rerunOnlyUnsynced = true;
      void syncBackendTeamTasks(nextUnsynced);
    }
  });

  return inFlightSync;
}

export async function ensureInitialBackendSync(): Promise<void> {
  await syncBackendTeamTasks(true);
}

let subscriptionInitialized = false;

function ensureTaskSubscription(): void {
  if (subscriptionInitialized) return;
  subscriptionInitialized = true;
  try {
    ipcBridge.team.taskChanged.on(async (event: ITeamTaskChangedEvent) => {
      if (!event?.team_id) return;
      // Only synchronize events belonging to Organization backend teams (keep Workplace isolated)
      if (!isOrganizationBackendTeam(event.team_id)) return;
      try {
        let tasks: ITeamTaskItem[];
        let warning: string | undefined;
        if (event.task) {
          tasks = [event.task];
        } else {
          const fetched = await fetchAllBackendTasks(event.team_id);
          tasks = fetched.tasks;
          warning = fetched.warning;
        }
        const ctx = resolveBackendContext(event.team_id);
        const syncedTasks = await ipcBridge.orgTasks.syncBackend({
          backendTeamId: event.team_id,
          tasks,
          ...ctx,
        });
        if (warning) {
          setState({ syncError: warning });
        }
        await Promise.all([refreshOrgTasks(), refreshAllOrgTasks(), refreshOrgReport()]);
        for (const syncedTask of syncedTasks) {
          if (syncedTask.status === 'completed') {
            void ipcBridge.org.triggerReadyDependentTasks(syncedTask.id);
          }
        }
      } catch (err) {
        setState({
          syncError: err instanceof Error ? err.message : String(err),
        });
      }
    });
  } catch {
    // Ignore in non-browser/unit test environments
  }
}

export function useOrgTasksStore() {
  const [snapshot, setSnapshot] = useState<OrgTasksState>(state);

  useEffect(() => {
    listeners.add(setSnapshot);
    ensureTaskSubscription();
    void hydrateRoutingPanes();
    return () => {
      listeners.delete(setSnapshot);
    };
  }, []);

  const createTask = useCallback(async (input: Record<string, unknown>) => {
    const created = await ipcBridge.orgTasks.create(input);
    await Promise.all([refreshOrgTasks(), refreshAllOrgTasks(), refreshOrgReport()]);
    return created;
  }, []);

  const updateTask = useCallback(async (input: Record<string, unknown>) => {
    const updated = await ipcBridge.orgTasks.update(input);
    await Promise.all([refreshOrgTasks(), refreshAllOrgTasks(), refreshOrgReport()]);
    if (updated.status === 'completed') {
      void ipcBridge.org.triggerReadyDependentTasks(updated.id);
    }
    return updated;
  }, []);

  const deleteTask = useCallback(async (id: string) => {
    const ok = await ipcBridge.orgTasks.remove(id);
    await Promise.all([refreshOrgTasks(), refreshAllOrgTasks(), refreshOrgReport()]);
    return ok;
  }, []);

  // Task Execution (Phase 3)
  const prepareExecution = useCallback(
    async (params: {
      taskId: string;
      teamId: string;
      folderPath?: string;
      routingContract?: OrgRoutingContract;
      actorId?: string;
    }) => {
      return ipcBridge.orgTasks.executePrepare(params);
    },
    []
  );

  const completeExecution = useCallback(async (params: { taskId: string; teamId: string; actorId?: string }) => {
    return ipcBridge.orgTasks.executeComplete(params);
  }, []);

  const failExecution = useCallback(
    async (params: { taskId: string; teamId: string; error: string; actorId?: string }) => {
      return ipcBridge.orgTasks.executeFail(params);
    },
    []
  );

  const cancelExecution = useCallback(
    async (params: { taskId: string; teamId: string; reason: string; actorId?: string }) => {
      return ipcBridge.orgTasks.executeCancel(params);
    },
    []
  );

  const blockExecution = useCallback(
    async (params: { taskId: string; teamId: string; reason: string; actorId?: string }) => {
      return ipcBridge.orgTasks.executeBlock(params);
    },
    []
  );

  const unblockExecution = useCallback(async (params: { taskId: string; teamId: string; actorId?: string }) => {
    return ipcBridge.orgTasks.executeUnblock(params);
  }, []);

  const getExecutionStatus = useCallback(async (taskId: string) => {
    return ipcBridge.orgTasks.executeStatus(taskId);
  }, []);

  const getBoundaryStatus = useCallback(async (params: { teamId: string; backendId: string }) => {
    return ipcBridge.orgTasks.executeBoundaryStatus(params);
  }, []);

  const setFolderBoundary = useCallback(async (params: { teamId: string; path: string; allowed: boolean }) => {
    return ipcBridge.orgTasks.executeSetBoundary(params);
  }, []);

  const setMaxConcurrency = useCallback(async (params: { teamId: string; maxConcurrency: number }) => {
    return ipcBridge.orgTasks.executeSetConcurrency(params);
  }, []);

  const getConcurrencyStatus = useCallback(async (teamId: string) => {
    return ipcBridge.orgTasks.executeConcurrencyStatus(teamId);
  }, []);

  const getCancellationHistory = useCallback(async (taskId: string) => {
    return ipcBridge.orgTasks.executeCancellationHistory(taskId);
  }, []);

  const getTaskEvents = useCallback((taskId: string): Promise<OrgTaskEvent[]> => {
    return ipcBridge.orgTasks.getEvents(taskId);
  }, []);

  const validateDeliverables = useCallback(
    (deliverables: OrgTaskDeliverable[], allowedWorkspaces: string[]): Promise<OrgTaskDeliverable[]> => {
      return ipcBridge.orgTasks.validateDeliverables({ deliverables, allowedWorkspaces });
    },
    []
  );

  const createGoal = useCallback(async (input: Record<string, unknown>) => {
    const g = await ipcBridge.orgTasks.createGoal(input);
    await refreshOrgGoals();
    return g;
  }, []);

  const updateGoal = useCallback(async (input: Record<string, unknown>) => {
    const g = await ipcBridge.orgTasks.updateGoal(input);
    await refreshOrgGoals();
    return g;
  }, []);

  const deleteGoal = useCallback(async (id: string) => {
    const ok = await ipcBridge.orgTasks.deleteGoal(id);
    await refreshOrgGoals();
    return ok;
  }, []);

  const createMilestone = useCallback(async (input: Record<string, unknown>) => {
    const m = await ipcBridge.orgTasks.createMilestone(input);
    await refreshOrgGoals();
    return m;
  }, []);

  const updateMilestone = useCallback(async (input: Record<string, unknown>) => {
    const m = await ipcBridge.orgTasks.updateMilestone(input);
    await refreshOrgGoals();
    return m;
  }, []);

  const deleteMilestone = useCallback(async (id: string) => {
    const ok = await ipcBridge.orgTasks.deleteMilestone(id);
    await refreshOrgGoals();
    return ok;
  }, []);

  // --- Routing panes ---
  // Kept in module scope (not component state) so panes survive OrgRoutingView unmounting
  // when the user switches command-center tabs.

  const openRoutingPane = useCallback((pane: RoutingPane) => {
    // One pane per receiving team: reuse the existing pane and focus it.
    // Focusing `pane.paneId` here would point the active id at a pane that was
    // never added, leaving every pane unhighlighted and pane actions no-op.
    const existing = state.routingPanes.find((p) => p.teamId === pane.teamId);
    if (existing) {
      setState({ routingActivePaneId: existing.paneId });
      persistRoutingPanes();
      return existing.paneId;
    }
    setState({
      routingPanes: [...state.routingPanes, pane],
      routingActivePaneId: pane.paneId,
    });
    persistRoutingPanes();
    return pane.paneId;
  }, []);

  const closeRoutingPane = useCallback((paneId: string) => {
    const remaining = state.routingPanes.filter((p) => p.paneId !== paneId);
    setState({
      routingPanes: remaining,
      routingActivePaneId:
        state.routingActivePaneId === paneId
          ? (remaining[remaining.length - 1]?.paneId ?? null)
          : state.routingActivePaneId,
    });
    persistRoutingPanes();
  }, []);

  const focusRoutingPane = useCallback((paneId: string) => {
    setState({ routingActivePaneId: paneId });
    persistRoutingPanes();
  }, []);

  const patchRoutingPane = useCallback((paneId: string, patch: Partial<RoutingPane>) => {
    setState({
      routingPanes: state.routingPanes.map((p) => (p.paneId === paneId ? { ...p, ...patch } : p)),
    });
    persistRoutingPanes();
  }, []);

  const markRoutingPaneRouting = useCallback(
    (paneId: string) => patchRoutingPane(paneId, { status: 'routing' }),
    [patchRoutingPane]
  );

  const markRoutingPaneSent = useCallback(
    (paneId: string, taskId: string | null) => patchRoutingPane(paneId, { status: taskId ? 'sent' : 'failed', taskId }),
    [patchRoutingPane]
  );

  const markRoutingPaneFailed = useCallback(
    (paneId: string, taskId?: string | null) =>
      patchRoutingPane(paneId, { status: 'failed', ...(taskId ? { taskId } : {}) }),
    [patchRoutingPane]
  );

  /**
   * Reopen a completed/cancelled task: flips the backend status back to `in_progress`
   * and mirrors the id locally so the panel reflects it immediately.
   */
  const reopenRoutingTask = useCallback(async (taskId: string, opts?: { silent?: boolean }) => {
    setState({
      routingReopenedTaskIds: state.routingReopenedTaskIds.includes(taskId)
        ? state.routingReopenedTaskIds
        : [...state.routingReopenedTaskIds, taskId],
    });
    if (opts?.silent) return;
    try {
      await ipcBridge.orgTasks.update({ id: taskId, status: 'in_progress' as const });
      await Promise.all([refreshOrgTasks(), refreshAllOrgTasks(), refreshOrgReport()]);

      // Explicit reopen: when the task's pane is gone (closed by the user or
      // lost across a reload), rebuild it from the durable task link so the
      // reopened work has a home in the routing view. Hydration never does
      // this on its own — only an explicit reopen can.
      if (!state.routingPanes.some((pane) => pane.taskId === taskId)) {
        const task = state.allTasks.find((t) => t.id === taskId);
        if (task?.teamId) {
          const paneId = `pane-task-${taskId}`;
          let teamName = task.teamId;
          for (const department of getOrgStoreSnapshot().hierarchy.departments) {
            const team = department.teams.find((entry) => entry.id === task.teamId);
            if (team) {
              teamName = team.name;
              break;
            }
          }
          setState({
            routingPanes: [
              ...state.routingPanes,
              {
                paneId,
                teamId: task.teamId,
                teamName,
                senderTeamId: null,
                departmentId: task.departmentId ?? null,
                message: task.title,
                status: 'sent',
                taskId,
              },
            ],
            routingActivePaneId: paneId,
          });
          persistRoutingPanes();
        }
      }
    } catch (err) {
      // Roll back the optimistic mirror so the UI does not claim a reopen the backend refused.
      setState({ routingReopenedTaskIds: state.routingReopenedTaskIds.filter((id) => id !== taskId) });
      throw err;
    }
  }, []);

  const isRoutingTaskReopened = useCallback(
    (taskId: string) => {
      if (state.routingReopenedTaskIds.includes(taskId)) return true;
      return state.allTasks.some((t) => t.id === taskId && t.status === 'in_progress');
    },
    [state.routingReopenedTaskIds, state.allTasks]
  );

  return {
    ...snapshot,
    refreshTasks: refreshOrgTasks,
    refreshAllTasks: refreshAllOrgTasks,
    refreshGoals: refreshOrgGoals,
    refreshReport: refreshOrgReport,
    syncBackend: syncBackendTeamTasks,
    ensureInitialSync: ensureInitialBackendSync,
    createTask,
    updateTask,
    deleteTask,
    getTaskEvents,
    validateDeliverables,
    createGoal,
    updateGoal,
    deleteGoal,
    createMilestone,
    updateMilestone,
    deleteMilestone,
    // Task Execution (Phase 3)
    prepareExecution,
    completeExecution,
    failExecution,
    cancelExecution,
    blockExecution,
    unblockExecution,
    getExecutionStatus,
    getBoundaryStatus,
    setFolderBoundary,
    setMaxConcurrency,
    getConcurrencyStatus,
    getCancellationHistory,
    // Routing panes
    openRoutingPane,
    closeRoutingPane,
    focusRoutingPane,
    markRoutingPaneRouting,
    markRoutingPaneSent,
    markRoutingPaneFailed,
    reopenRoutingTask,
    isRoutingTaskReopened,
  };
}
