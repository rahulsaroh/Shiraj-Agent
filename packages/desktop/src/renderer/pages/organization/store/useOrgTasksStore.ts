/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from 'react';
import { ipcBridge } from '@/common';
import type { ITeamTaskChangedEvent, ITeamTaskItem } from '@/common/types/team/teamTypes';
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
import { triggerReadyDependentTasks } from './orgTaskAutoRunner';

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
};

const listeners = new Set<(s: OrgTasksState) => void>();

function setState(patch: Partial<OrgTasksState>) {
  state = { ...state, ...patch };
  for (const listener of listeners) {
    listener(state);
  }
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
            void triggerReadyDependentTasks(syncedTask.id);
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
      void triggerReadyDependentTasks(updated.id);
    }
    return updated;
  }, []);

  const deleteTask = useCallback(async (id: string) => {
    const ok = await ipcBridge.orgTasks.remove(id);
    await Promise.all([refreshOrgTasks(), refreshAllOrgTasks(), refreshOrgReport()]);
    return ok;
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
  };
}
