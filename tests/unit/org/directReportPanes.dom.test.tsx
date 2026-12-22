/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const savedOrgData: Record<string, string> = {};

vi.mock('@/common', () => ({
  ipcBridge: {
    org: {
      loadData: vi.fn(async (key: string) => savedOrgData[key] ?? null),
      saveData: vi.fn(async (key: string, value: string) => {
        savedOrgData[key] = value;
        return true;
      }),
      getProjects: vi.fn(async () => null),
      saveProjects: vi.fn(async () => true),
      getFullBundle: vi.fn(async () => null),
      exportLocalStorage: vi.fn(async () => ({ ok: false, error: 'not-in-test' })),
      onOrgEvent: vi.fn(() => () => {}),
    },
    cron: { onJobExecuted: { on: vi.fn(() => () => {}) } },
  },
}));

vi.mock('@/common/adapter/ipcBridge', () => ({
  memberHandbook: {
    create: vi.fn(async () => ({ ok: true })),
    delete: vi.fn(async () => ({ ok: true })),
  },
}));

import { applyOrgTemplate, createDefaultOrgHierarchy } from '@/renderer/pages/organization/utils/defaultOrgSeed';
import {
  buildDirectReportRoster,
  findDirectReportConversationId,
  resolveDirectReportStatus,
} from '@/renderer/pages/organization/utils/directReports';
import type { OrgConversation, OrgHierarchy, OrgNodeStatus } from '@/types/organization';

const STORAGE = {
  SCOPE: 'aionui:active-scope',
  HIERARCHY: 'aionui:org-hierarchy',
  PROJECTS: 'aionui:org-projects',
  CONVERSATIONS: 'aionui:org-conversations',
  SELECTED: 'aionui:org-selected-conversation',
  OPEN_ORG: 'aionui:org-open-conversations:organization',
  OPEN_WORKPLACE: 'aionui:org-open-conversations:workplace',
  VERSION: 'aionui:org-storage-version',
};

function seedHierarchy(): OrgHierarchy {
  const base = createDefaultOrgHierarchy();
  const result = applyOrgTemplate({ hierarchy: base, members: [], templateId: 'app-builder-studio' });
  return result.hierarchy;
}

function makeCeoConversation(hierarchy: OrgHierarchy): OrgConversation {
  return {
    id: 'conv-ceo-test',
    title: 'Root CEO',
    type: 'ceo_directive',
    sourceNodeId: 'root-ceo',
    targetNodeId: 'root-ceo',
    targetAgentId: hierarchy.rootCeo.ceoAgent.id,
    timestamp: Date.now() - 1000,
    messages: [{ id: 'msg-ceo-1', sender: 'user', role: 'user', content: 'hello', timestamp: Date.now() - 1000 }],
    mode: 'organization',
  };
}

function makeAgentDirectConversation(
  id: string,
  targetAgentId: string,
  timestamp: number,
  mode: OrgConversation['mode'] = 'organization'
): OrgConversation {
  return {
    id,
    title: id,
    type: 'agent_direct',
    sourceNodeId: 'node-x',
    targetNodeId: 'node-x',
    targetAgentId,
    timestamp,
    messages: [{ id: `${id}-msg-1`, sender: 'user', role: 'user', content: 'hello', timestamp }],
    mode,
  };
}

async function loadStoreModule(seed: {
  hierarchy: OrgHierarchy;
  conversations: OrgConversation[];
  selectedId: string;
  openIds?: string[];
}) {
  vi.resetModules();
  localStorage.clear();
  for (const key of Object.keys(savedOrgData)) delete savedOrgData[key];
  localStorage.setItem(STORAGE.VERSION, JSON.stringify(9));
  localStorage.setItem(STORAGE.SCOPE, 'organization');
  localStorage.setItem(STORAGE.HIERARCHY, JSON.stringify(seed.hierarchy));
  localStorage.setItem(STORAGE.PROJECTS, JSON.stringify([]));
  localStorage.setItem(STORAGE.CONVERSATIONS, JSON.stringify(seed.conversations));
  localStorage.setItem(STORAGE.SELECTED, JSON.stringify(seed.selectedId));
  if (seed.openIds) localStorage.setItem(STORAGE.OPEN_ORG, JSON.stringify(seed.openIds));
  return import('@/renderer/pages/organization/store/useOrgStore');
}

async function mountStore(seed: {
  hierarchy: OrgHierarchy;
  conversations: OrgConversation[];
  selectedId: string;
  openIds?: string[];
}) {
  const mod = await loadStoreModule(seed);
  const hook = renderHook(() => mod.useOrgStore());
  await act(async () => {
    await Promise.resolve();
  });
  return hook;
}

/**
 * Simulates an app reload: fresh module registry, same localStorage and durable
 * store mocks (nothing is cleared).
 */
async function remountStore() {
  vi.resetModules();
  const mod = await import('@/renderer/pages/organization/store/useOrgStore');
  const hook = renderHook(() => mod.useOrgStore());
  await act(async () => {
    await Promise.resolve();
  });
  return hook;
}

/** Drains the async hydration chain (IPC load + merge + prune) to completion. */
async function flushHydration() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe('direct-report roster derivation', () => {
  it('lists department heads as the CEO direct reports', () => {
    const hierarchy = seedHierarchy();
    const roster = buildDirectReportRoster(hierarchy, { type: 'ceo', id: hierarchy.rootCeo.ceoAgent.id });
    expect(roster?.kind).toBe('department_heads');
    expect(roster?.entries).toHaveLength(hierarchy.departments.length);
    const first = roster!.entries[0];
    const dept = hierarchy.departments[0];
    expect(first.agent.id).toBe(dept.departmentCeoAgent.id);
    expect(first.nodeId).toBe(dept.id);
    expect(first.nodeName).toBe(dept.name);
    expect(first.target).toEqual({ type: 'department_head', id: dept.id });
  });

  it('lists team heads and team specialists as the department-head direct reports', () => {
    const hierarchy = seedHierarchy();
    const dept = hierarchy.departments[1];
    const roster = buildDirectReportRoster(hierarchy, { type: 'department_head', id: dept.id });
    expect(roster?.kind).toBe('team_heads');
    const expectedIds = new Set<string>();
    const collect = (team: (typeof dept.teams)[number]) => {
      if (team.teamLeadAgent) expectedIds.add(team.teamLeadAgent.id);
      for (const specialist of team.specialistMembers ?? []) expectedIds.add(specialist.id);
      for (const subTeam of team.subTeams ?? []) collect(subTeam);
    };
    for (const team of dept.teams) collect(team);
    expect(roster?.entries).toHaveLength(expectedIds.size);
    const first = roster!.entries[0];
    expect(first.agent.id).toBe(dept.teams[0].teamLeadAgent.id);
    expect(first.target).toEqual({ type: 'member', id: dept.teams[0].teamLeadAgent.id });
  });

  it('has no roster for members, project heads, or missing targets', () => {
    const hierarchy = seedHierarchy();
    expect(buildDirectReportRoster(hierarchy, { type: 'member', id: 'agent-x' })).toBeNull();
    expect(buildDirectReportRoster(hierarchy, { type: 'project_head', id: 'project-x' })).toBeNull();
    expect(buildDirectReportRoster(hierarchy, null)).toBeNull();
    expect(buildDirectReportRoster(hierarchy, { type: 'department_head', id: 'dept-missing' })).toBeNull();
  });
});

describe('direct-report panes', () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  it('opens a department head beside the CEO chat and keeps the original chat open', async () => {
    const hierarchy = seedHierarchy();
    const dept = hierarchy.departments[0];
    const { result } = await mountStore({
      hierarchy,
      conversations: [makeCeoConversation(hierarchy)],
      selectedId: 'conv-ceo-test',
    });
    expect(result.current.openConversationIds).toEqual(['conv-ceo-test']);

    let outcome: { ok: boolean } | undefined;
    act(() => {
      outcome = result.current.openDirectReportPane({ type: 'department_head', id: dept.id });
    });
    expect(outcome?.ok).toBe(true);

    const openIds = result.current.openConversationIds;
    expect(openIds).toHaveLength(2);
    expect(openIds[0]).toBe('conv-ceo-test');
    const deptConvId = result.current.selectedConversationId!;
    expect(deptConvId).not.toBe('conv-ceo-test');
    expect(openIds).toContain(deptConvId);

    const deptConv = result.current.conversations.find((c) => c.id === deptConvId);
    expect(deptConv?.targetAgentId).toBe(dept.departmentCeoAgent.id);
    // Displaying the pane never starts an agent session.
    expect(deptConv?.messages).toHaveLength(0);
    // The pane layout is persisted for reload.
    expect(savedOrgData[STORAGE.SELECTED]).toBe(JSON.stringify(deptConvId));
  });

  it('focuses an already-open report instead of duplicating it', async () => {
    const hierarchy = seedHierarchy();
    const dept = hierarchy.departments[0];
    const { result } = await mountStore({
      hierarchy,
      conversations: [makeCeoConversation(hierarchy)],
      selectedId: 'conv-ceo-test',
    });

    act(() => {
      result.current.openDirectReportPane({ type: 'department_head', id: dept.id });
    });
    const firstConvId = result.current.selectedConversationId!;
    const conversationCount = result.current.conversations.length;

    act(() => {
      result.current.openDirectReportPane({ type: 'department_head', id: dept.id });
    });
    expect(result.current.openConversationIds).toHaveLength(2);
    expect(result.current.openConversationIds).toContain(firstConvId);
    expect(result.current.conversations.length).toBe(conversationCount);
  });

  it('opens a team head beside the department head chat', async () => {
    const hierarchy = seedHierarchy();
    const dept = hierarchy.departments[0];
    const team = dept.teams[0];
    const { result } = await mountStore({
      hierarchy,
      conversations: [makeCeoConversation(hierarchy)],
      selectedId: 'conv-ceo-test',
    });

    act(() => {
      result.current.openDirectReportPane({ type: 'department_head', id: dept.id });
    });
    const deptConvId = result.current.selectedConversationId!;

    act(() => {
      result.current.openDirectReportPane({ type: 'member', id: team.teamLeadAgent.id });
    });
    // Opening a department teammate drops the unrelated Root CEO pane so department + teammate sit side-by-side.
    expect(result.current.openConversationIds).toHaveLength(2);
    expect(result.current.openConversationIds[0]).toBe(deptConvId);
    expect(result.current.openConversationIds).toContain(deptConvId);
    const teamConvId = result.current.selectedConversationId!;
    const teamConv = result.current.conversations.find((c) => c.id === teamConvId);
    expect(teamConv?.targetAgentId).toBe(team.teamLeadAgent.id);
    expect(teamConv?.messages).toHaveLength(0);
  });

  it('refuses a fourth pane and leaves the open layout untouched', async () => {
    const hierarchy = seedHierarchy();
    const { result } = await mountStore({
      hierarchy,
      conversations: [makeCeoConversation(hierarchy)],
      selectedId: 'conv-ceo-test',
    });

    act(() => {
      result.current.openDirectReportPane({ type: 'department_head', id: hierarchy.departments[0].id });
    });
    act(() => {
      result.current.openDirectReportPane({ type: 'department_head', id: hierarchy.departments[1].id });
    });
    expect(result.current.openConversationIds).toHaveLength(3);
    const before = [...result.current.openConversationIds];
    const selectedBefore = result.current.selectedConversationId;
    const conversationCountBefore = result.current.conversations.length;

    let outcome: { ok: boolean } | undefined;
    act(() => {
      outcome = result.current.openDirectReportPane({ type: 'department_head', id: hierarchy.departments[2].id });
    });
    expect(outcome?.ok).toBe(false);
    expect(result.current.openConversationIds).toEqual(before);
    expect(result.current.selectedConversationId).toBe(selectedBefore);
    expect(result.current.conversations.length).toBe(conversationCountBefore);
  });

  it('finds the open conversation of a direct report for roster highlighting', () => {
    const hierarchy = seedHierarchy();
    const dept = hierarchy.departments[0];
    const headAgentId = dept.departmentCeoAgent.id;
    const conversations: OrgConversation[] = [
      {
        ...makeCeoConversation(hierarchy),
        id: 'conv-dept-a',
        type: 'agent_direct',
        targetAgentId: headAgentId,
        departmentId: dept.id,
        updatedAt: 100,
      },
      {
        ...makeCeoConversation(hierarchy),
        id: 'conv-dept-b',
        type: 'agent_direct',
        targetAgentId: headAgentId,
        departmentId: dept.id,
        updatedAt: 200,
      },
    ];
    expect(findDirectReportConversationId(conversations, headAgentId)).toBe('conv-dept-b');
    expect(findDirectReportConversationId(conversations, 'agent-none')).toBeNull();
  });
});

describe('direct-report roster runtime status', () => {
  it('prefers runtime node statuses over the static hierarchy status', () => {
    const hierarchy = seedHierarchy();
    const dept = hierarchy.departments[0];
    const roster = buildDirectReportRoster(hierarchy, { type: 'ceo', id: hierarchy.rootCeo.ceoAgent.id });
    const entry = roster!.entries[0];
    expect(entry.nodeId).toBe(dept.id);
    expect(resolveDirectReportStatus(entry, { [dept.id]: 'working' })).toBe('working');
    expect(resolveDirectReportStatus(entry, { [dept.id]: 'error' })).toBe('error');
  });

  it('falls back to the hierarchy status and activity decay without a runtime override', () => {
    const hierarchy = seedHierarchy();
    const roster = buildDirectReportRoster(hierarchy, { type: 'ceo', id: hierarchy.rootCeo.ceoAgent.id });
    const base = roster!.entries[0];
    const idleEntry = { ...base, status: 'idle' as OrgNodeStatus, lastActiveAt: null };
    // Null activity falls back to dormant, matching the canvas lifecycle.
    expect(resolveDirectReportStatus(idleEntry, {})).toBe('dormant');
    // Recent activity decays to recently_finished.
    expect(resolveDirectReportStatus({ ...idleEntry, lastActiveAt: Date.now() - 5000 }, {})).toBe('recently_finished');
    // Stale activity stays idle.
    expect(resolveDirectReportStatus({ ...idleEntry, lastActiveAt: Date.now() - 10 * 60 * 1000 }, {})).toBe('idle');
    // A runtime status keyed to another node does not leak onto this entry.
    expect(
      resolveDirectReportStatus(
        { ...idleEntry, lastActiveAt: Date.now() - 10 * 60 * 1000 },
        { 'node-other': 'working' }
      )
    ).toBe('idle');
    // Explicit lifecycle statuses are preserved as-is.
    expect(resolveDirectReportStatus({ ...base, status: 'department_standby', lastActiveAt: null }, {})).toBe(
      'department_standby'
    );
  });
});

describe('durable pane layout across reloads', () => {
  it('restores the persisted pane layout on reload with the selected chat visible', async () => {
    const hierarchy = seedHierarchy();
    const dept = hierarchy.departments[0];
    const deptConversation: OrgConversation = {
      ...makeAgentDirectConversation('conv-dept-live', dept.departmentCeoAgent.id, Date.now() - 2000),
      departmentId: dept.id,
    };
    const first = await mountStore({
      hierarchy,
      conversations: [makeCeoConversation(hierarchy), deptConversation],
      selectedId: 'conv-ceo-test',
    });

    act(() => {
      first.result.current.openDirectReportPane({ type: 'department_head', id: dept.id });
    });
    expect(first.result.current.openConversationIds).toEqual(['conv-ceo-test', 'conv-dept-live']);
    expect(savedOrgData[STORAGE.OPEN_ORG]).toBe(JSON.stringify(['conv-ceo-test', 'conv-dept-live']));
    first.unmount();

    const second = await remountStore();
    expect(second.result.current.openConversationIds).toEqual(['conv-ceo-test', 'conv-dept-live']);
    expect(second.result.current.openConversationIds).toContain(second.result.current.selectedConversationId);
  });

  it('keeps user-closed panes closed after reload', async () => {
    const hierarchy = seedHierarchy();
    const dept = hierarchy.departments[0];
    const deptConversation: OrgConversation = {
      ...makeAgentDirectConversation('conv-dept-live', dept.departmentCeoAgent.id, Date.now() - 2000),
      departmentId: dept.id,
    };
    const first = await mountStore({
      hierarchy,
      conversations: [makeCeoConversation(hierarchy), deptConversation],
      selectedId: 'conv-ceo-test',
    });

    act(() => {
      first.result.current.openDirectReportPane({ type: 'department_head', id: dept.id });
    });
    act(() => {
      first.result.current.closeOpenConversation('conv-dept-live');
    });
    expect(first.result.current.openConversationIds).toEqual(['conv-ceo-test']);
    expect(savedOrgData[STORAGE.OPEN_ORG]).toBe(JSON.stringify(['conv-ceo-test']));
    first.unmount();

    const second = await remountStore();
    expect(second.result.current.openConversationIds).toEqual(['conv-ceo-test']);
    expect(second.result.current.selectedConversationId).toBe('conv-ceo-test');
  });

  it('keeps the previously selected pane closed after reload when that pane is closed', async () => {
    const hierarchy = seedHierarchy();
    const dept = hierarchy.departments[0];
    const deptConversation: OrgConversation = {
      ...makeAgentDirectConversation('conv-dept-live', dept.departmentCeoAgent.id, Date.now() - 2000),
      departmentId: dept.id,
    };
    const first = await mountStore({
      hierarchy,
      conversations: [makeCeoConversation(hierarchy), deptConversation],
      selectedId: 'conv-ceo-test',
    });

    act(() => {
      first.result.current.openDirectReportPane({ type: 'department_head', id: dept.id });
    });
    expect(first.result.current.openConversationIds).toEqual(['conv-ceo-test', 'conv-dept-live']);

    // Close the pane whose id was originally stored in localStorage[SELECTED].
    act(() => {
      first.result.current.closeOpenConversation('conv-ceo-test');
    });
    expect(first.result.current.openConversationIds).toEqual(['conv-dept-live']);
    expect(first.result.current.selectedConversationId).toBe('conv-dept-live');
    expect(localStorage.getItem(STORAGE.SELECTED)).toBe(JSON.stringify('conv-dept-live'));
    expect(savedOrgData[STORAGE.OPEN_ORG]).toBe(JSON.stringify(['conv-dept-live']));
    first.unmount();

    const second = await remountStore();
    await flushHydration();
    expect(second.result.current.openConversationIds).toEqual(['conv-dept-live']);
    expect(second.result.current.selectedConversationId).toBe('conv-dept-live');
    expect(savedOrgData[STORAGE.OPEN_ORG]).toBe(JSON.stringify(['conv-dept-live']));
  });

  it('drops dead ids, dedupes, caps at three panes, and keeps the selected chat visible', async () => {
    const hierarchy = seedHierarchy();
    const agentId = hierarchy.rootCeo.ceoAgent.id;
    const hook = await mountStore({
      hierarchy,
      conversations: [
        makeCeoConversation(hierarchy),
        makeAgentDirectConversation('conv-a', agentId, 1),
        makeAgentDirectConversation('conv-b', agentId, 2),
        makeAgentDirectConversation('conv-c', agentId, 3),
        makeAgentDirectConversation('conv-d', agentId, 4),
      ],
      selectedId: 'conv-ceo-test',
      openIds: ['conv-dead', 'conv-a', 'conv-a', 'conv-b', 'conv-c', 'conv-d'],
    });

    expect(hook.result.current.openConversationIds).toEqual(['conv-a', 'conv-b', 'conv-ceo-test']);
  });
});

describe('openChat pane visibility', () => {
  it('keeps the selected chat among the visible panes', async () => {
    const hierarchy = seedHierarchy();
    const dept = hierarchy.departments[0];
    const { result } = await mountStore({
      hierarchy,
      conversations: [makeCeoConversation(hierarchy)],
      selectedId: 'conv-ceo-test',
    });

    act(() => {
      result.current.openChat({ type: 'department_head', id: dept.id });
    });
    const deptConvId = result.current.selectedConversationId!;
    expect(result.current.openConversationIds).toEqual([deptConvId]);

    act(() => {
      result.current.openDirectReportPane({ type: 'member', id: dept.teams[0].teamLeadAgent.id });
    });
    const teamConvId = result.current.selectedConversationId!;
    expect(result.current.openConversationIds).toEqual([deptConvId, teamConvId]);

    // Normal chat selection via openChat focuses the selected chat as the single active pane.
    act(() => {
      result.current.openChat({ type: 'department_head', id: dept.id });
    });
    expect(result.current.selectedConversationId).toBe(deptConvId);
    expect(result.current.openConversationIds).toEqual([deptConvId]);
    expect(result.current.openConversationIds).toContain(result.current.selectedConversationId);
  });
});

describe('per-scope pane layouts', () => {
  function seedMixedScopes() {
    const hierarchy = seedHierarchy();
    const dept = hierarchy.departments[0];
    const deptConversation: OrgConversation = {
      ...makeAgentDirectConversation('conv-dept-live', dept.departmentCeoAgent.id, Date.now() - 2000),
      departmentId: dept.id,
    };
    const workplaceConversations = [
      makeAgentDirectConversation('conv-wp-a', 'agent-wp', 1, 'workplace'),
      makeAgentDirectConversation('conv-wp-b', 'agent-wp', 2, 'workplace'),
    ];
    return { hierarchy, dept, deptConversation, workplaceConversations };
  }

  it('keeps each scope layout separate across scope switches', async () => {
    const { hierarchy, dept, deptConversation, workplaceConversations } = seedMixedScopes();
    const { result } = await mountStore({
      hierarchy,
      conversations: [makeCeoConversation(hierarchy), deptConversation, ...workplaceConversations],
      selectedId: 'conv-ceo-test',
    });

    act(() => {
      result.current.openDirectReportPane({ type: 'department_head', id: dept.id });
    });
    expect(result.current.openConversationIds).toEqual(['conv-ceo-test', 'conv-dept-live']);

    act(() => {
      result.current.setActiveScope('workplace');
    });
    expect(result.current.activeScope).toBe('workplace');
    expect(result.current.openConversationIds).toEqual(['conv-wp-a']);

    act(() => {
      result.current.openConversationSideBySide('conv-wp-b');
    });
    expect(result.current.openConversationIds).toEqual(['conv-wp-a', 'conv-wp-b']);
    expect(savedOrgData[STORAGE.OPEN_WORKPLACE]).toBe(JSON.stringify(['conv-wp-a', 'conv-wp-b']));
    // Workplace mutations must not overwrite the organization layout.
    expect(savedOrgData[STORAGE.OPEN_ORG]).toBe(JSON.stringify(['conv-ceo-test', 'conv-dept-live']));

    act(() => {
      result.current.setActiveScope('organization');
    });
    expect(result.current.openConversationIds).toEqual(['conv-ceo-test', 'conv-dept-live']);
    expect(result.current.selectedConversationId).toBe('conv-dept-live');
  });

  it('restores each scope layout across a reload after switching scopes', async () => {
    const { hierarchy, dept, deptConversation, workplaceConversations } = seedMixedScopes();
    const first = await mountStore({
      hierarchy,
      conversations: [makeCeoConversation(hierarchy), deptConversation, ...workplaceConversations],
      selectedId: 'conv-ceo-test',
    });

    act(() => {
      first.result.current.openDirectReportPane({ type: 'department_head', id: dept.id });
    });
    act(() => {
      first.result.current.setActiveScope('workplace');
    });
    act(() => {
      first.result.current.openConversationSideBySide('conv-wp-b');
    });
    expect(first.result.current.openConversationIds).toEqual(['conv-wp-a', 'conv-wp-b']);
    first.unmount();

    const second = await remountStore();
    await flushHydration();
    expect(second.result.current.activeScope).toBe('workplace');
    expect(second.result.current.openConversationIds).toEqual(['conv-wp-a', 'conv-wp-b']);
    expect(second.result.current.openConversationIds).toContain(second.result.current.selectedConversationId);

    // The organization layout survived the reload and the workplace session.
    act(() => {
      second.result.current.setActiveScope('organization');
    });
    expect(second.result.current.openConversationIds).toEqual(['conv-ceo-test', 'conv-dept-live']);
  });

  it('keeps saved pane ids while conversations hydrate asynchronously', async () => {
    const hierarchy = seedHierarchy();
    const dept = hierarchy.departments[0];
    const deptConversation: OrgConversation = {
      ...makeAgentDirectConversation('conv-dept-live', dept.departmentCeoAgent.id, Date.now() - 2000),
      departmentId: dept.id,
    };
    // Conversations are not in localStorage yet (R2 read model): they only
    // arrive through the durable store during async hydration.
    const mod = await loadStoreModule({
      hierarchy,
      conversations: [],
      selectedId: 'conv-ceo-test',
      openIds: ['conv-ceo-test', 'conv-dept-live'],
    });
    savedOrgData[STORAGE.CONVERSATIONS] = JSON.stringify([makeCeoConversation(hierarchy), deptConversation]);
    const hook = renderHook(() => mod.useOrgStore());
    await act(async () => {
      await Promise.resolve();
    });

    // The saved layout is kept verbatim before the conversations load.
    expect(hook.result.current.openConversationIds).toEqual(['conv-ceo-test', 'conv-dept-live']);

    await flushHydration();
    // After hydration the layout is validated against the loaded conversations,
    // not discarded for arriving late.
    expect(hook.result.current.openConversationIds).toEqual(['conv-ceo-test', 'conv-dept-live']);
    expect(hook.result.current.selectedConversationId).toBe('conv-ceo-test');
  });

  it('preserves an explicitly closed last pane across reload', async () => {
    const hierarchy = seedHierarchy();
    const dept = hierarchy.departments[0];
    const deptConversation: OrgConversation = {
      ...makeAgentDirectConversation('conv-dept-live', dept.departmentCeoAgent.id, Date.now() - 2000),
      departmentId: dept.id,
    };
    const first = await mountStore({
      hierarchy,
      conversations: [makeCeoConversation(hierarchy), deptConversation],
      selectedId: 'conv-ceo-test',
    });

    act(() => {
      first.result.current.openDirectReportPane({ type: 'department_head', id: dept.id });
    });
    act(() => {
      first.result.current.closeOpenConversation('conv-dept-live');
    });
    act(() => {
      first.result.current.closeOpenConversation('conv-ceo-test');
    });
    expect(first.result.current.openConversationIds).toEqual([]);
    expect(first.result.current.selectedConversationId).toBeNull();
    expect(savedOrgData[STORAGE.OPEN_ORG]).toBe(JSON.stringify([]));
    first.unmount();

    const second = await remountStore();
    await flushHydration();
    expect(second.result.current.openConversationIds).toEqual([]);
    expect(second.result.current.selectedConversationId).toBeNull();
  });
});
