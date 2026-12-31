/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import type { OrgConversation, OrgHierarchy, OrgProject } from '@/types/organization';

const teamBackends = vi.hoisted(() => ({ create: vi.fn(), clone: vi.fn() }));
vi.mock('@/renderer/pages/organization/store/orgBackendTeam', () => ({
  attachRepoTeamHeadToBackendTeam: vi.fn(),
  createProjectBackendTeam: teamBackends.create,
  createTeamChatBackend: teamBackends.clone,
  syncDepartmentRoster: vi.fn(async (team: unknown) => team),
  syncProjectRoster: vi.fn(async (team: unknown) => team),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    org: {
      saveData: vi.fn(async () => undefined),
      loadData: vi.fn(async () => null),
      getMembers: vi.fn(async () => []),
      getProjects: vi.fn(async () => []),
      saveProjects: vi.fn(async () => true),
      onOrgEvent: vi.fn(() => vi.fn()),
    },
  },
}));

vi.mock('@/renderer/services/i18n', () => ({
  default: {
    t: (key: string, opts?: Record<string, unknown>) => (opts?.defaultValue as string) || key,
  },
}));

const STORAGE_KEYS = {
  HIERARCHY: 'aionui:org-hierarchy',
  PROJECTS: 'aionui:org-projects',
  CONVERSATIONS: 'aionui:org-conversations',
  CRON_JOBS: 'aionui:org-cron-jobs',
  VERSION: 'aionui:org-storage-version',
};

const makeHierarchy = (): OrgHierarchy => ({
  rootCeo: {
    id: 'root-ceo',
    name: 'Root',
    parentId: null,
    status: 'idle',
    lastActiveAt: 1,
    workspacePath: '/root',
    ceoAgent: {
      id: 'agent-root-ceo',
      canonicalAgentId: 'canonical-root-ceo',
      name: 'CEO',
      title: 'CEO',
      role: 'ceo',
      assignedTeamIds: [],
      status: 'idle',
      lastActiveAt: 1,
    },
  },
  departments: [
    {
      id: 'dept-1',
      name: 'Engineering',
      parentDepartmentId: 'root-ceo',
      workspacePath: '/dept-eng',
      status: 'idle',
      lastActiveAt: 1,
      linkedProjects: [],
      departmentCeoAgent: {
        id: 'agent-dept-head',
        canonicalAgentId: 'canon-dept-head',
        name: 'Dept Head',
        title: 'Department Head',
        role: 'department_head',
        assignedTeamIds: [],
        status: 'idle',
        lastActiveAt: 1,
      },
      pmAgent: {
        id: 'agent-pm',
        canonicalAgentId: 'canon-pm',
        name: 'PM',
        title: 'PM',
        role: 'project_manager',
        assignedTeamIds: [],
        status: 'idle',
        lastActiveAt: 1,
      },
      teams: [
        {
          id: 'team-1',
          departmentId: 'dept-1',
          name: 'Core Team',
          status: 'idle',
          lastActiveAt: 1,
          workspacePath: '/team-core',
          teamLeadAgent: {
            id: 'agent-lead',
            canonicalAgentId: 'canon-lead',
            name: 'Lead',
            title: 'Team Lead',
            role: 'team_lead',
            assignedTeamIds: ['team-1'],
            status: 'idle',
            lastActiveAt: 1,
          },
          specialistMembers: [
            {
              id: 'agent-member',
              canonicalAgentId: 'canon-member',
              name: 'Member',
              title: 'Dev',
              role: 'specialist',
              assignedTeamIds: ['team-1'],
              status: 'idle',
              lastActiveAt: 1,
            },
          ],
        },
      ],
    },
  ],
  lastUpdated: 1,
});

const makeProject = (): OrgProject => ({
  id: 'proj-1',
  name: 'Project One',
  departmentId: 'dept-1',
  teamIds: ['team-1'],
  status: 'active',
  workspacePath: '/proj-one',
  path: '/proj-one',
});

const readStoredConversations = (): OrgConversation[] => {
  const raw = localStorage.getItem(STORAGE_KEYS.CONVERSATIONS);
  return raw ? (JSON.parse(raw) as OrgConversation[]) : [];
};

async function mountStore() {
  const { useOrgStore } = await import('@/renderer/pages/organization/store/useOrgStore');
  return renderHook(() => useOrgStore());
}

const makeConversation = (): OrgConversation => ({
  id: 'conversation-1',
  title: 'Organization chat',
  type: 'team_execution',
  sourceNodeId: 'team-1',
  targetNodeId: 'team-1',
  timestamp: 1,
  messages: [{ id: 'message-1', sender: 'User', role: 'user', content: 'Keep this chat', timestamp: 1 }],
});

describe('useOrgStore.openChat', () => {
  beforeEach(() => {
    vi.resetModules();
    teamBackends.create.mockReset().mockResolvedValue('native-1');
    teamBackends.clone.mockReset().mockResolvedValue('native-2');
    localStorage.clear();
    localStorage.setItem(STORAGE_KEYS.VERSION, '6');
    localStorage.setItem(STORAGE_KEYS.HIERARCHY, JSON.stringify(makeHierarchy()));
    localStorage.setItem(STORAGE_KEYS.PROJECTS, JSON.stringify([makeProject()]));
    localStorage.setItem(STORAGE_KEYS.CONVERSATIONS, JSON.stringify([]));
  });

  it('keeps independent native team chats after reload without converting them to projects', async () => {
    localStorage.setItem('aionui:active-scope', 'organization');
    const { result, unmount } = await mountStore();
    await act(async () => {
      await result.current.openTeamChat('team-1');
    });
    await act(async () => {
      await result.current.openTeamChat('team-1', true);
    });
    expect(readStoredConversations().map((chat) => chat.backendTeamId)).toEqual(['native-2', 'native-1']);
    const { getOrganizationBackendTeamIds, getOrganizationTeamIdForBackend } =
      await import('@/renderer/pages/organization/store/useOrgStore');
    expect(getOrganizationBackendTeamIds()).toEqual(new Set(['native-1', 'native-2']));
    expect(getOrganizationTeamIdForBackend('native-2')).toBe('team-1');
    unmount();
    vi.resetModules();
    const reloaded = await mountStore();
    expect(reloaded.result.current.conversations.map((chat) => chat.backendTeamId)).toEqual(['native-2', 'native-1']);
    expect(reloaded.result.current.conversations.every((chat) => !chat.projectId)).toBe(true);
  });

  it('preserves the original backend history when New chat is first used on an existing team', async () => {
    localStorage.setItem('aionui:active-scope', 'organization');
    const hierarchy = makeHierarchy();
    hierarchy.departments[0].teams[0].backendTeamId = 'original-runtime';
    localStorage.setItem(STORAGE_KEYS.HIERARCHY, JSON.stringify(hierarchy));
    const { result } = await mountStore();
    await act(async () => {
      await result.current.openTeamChat('team-1', true);
    });
    expect(readStoredConversations().map((chat) => chat.backendTeamId)).toEqual(['native-2', 'original-runtime']);
    expect(teamBackends.clone).toHaveBeenCalledWith('original-runtime', expect.objectContaining({ id: 'team-1' }));
    expect(teamBackends.create).not.toHaveBeenCalled();
  });

  it('keeps the selected chat and history when backend creation fails', async () => {
    localStorage.setItem('aionui:active-scope', 'organization');
    const { result } = await mountStore();
    await act(async () => {
      await result.current.openTeamChat('team-1');
    });
    teamBackends.clone.mockRejectedValueOnce(new Error('offline'));
    await act(async () => {
      await expect(result.current.openTeamChat('team-1', true)).rejects.toThrow('offline');
    });
    expect(result.current.selectedConversationId).toBe('team-chat-native-1');
    expect(readStoredConversations()).toHaveLength(1);
  });

  it('deduplicates rapid new-chat clicks and saves to Organization if the user switches modes', async () => {
    localStorage.setItem('aionui:active-scope', 'organization');
    let finish!: (id: string) => void;
    teamBackends.create.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        })
    );
    const { result } = await mountStore();
    let first!: Promise<void>;
    let second!: Promise<void>;
    act(() => {
      first = result.current.openTeamChat('team-1', true);
      second = result.current.openTeamChat('team-1', true);
    });
    await waitFor(() => expect(teamBackends.create).toHaveBeenCalledTimes(1));
    act(() => {
      result.current.setActiveScope('workplace');
    });
    await act(async () => {
      finish('native-1');
      await Promise.all([first, second]);
    });
    expect(result.current.conversations.some((chat) => chat.backendTeamId === 'native-1')).toBe(false);
    expect(readStoredConversations().find((chat) => chat.backendTeamId === 'native-1')?.mode).toBe('organization');
  });

  it('titles a native chat from its first successful prompt and retains it when other chats are added', async () => {
    localStorage.setItem('aionui:active-scope', 'organization');
    const { result } = await mountStore();
    await act(async () => {
      await result.current.openTeamChat('team-1');
    });
    act(() => {
      result.current.recordTeamChatPrompt('team-chat-native-1', 'Build a dashboard');
      result.current.recordTeamChatPrompt('team-chat-native-1', 'Use dark mode');
      result.current.addOrgConversation(makeConversation());
    });
    expect(readStoredConversations().find((chat) => chat.backendTeamId === 'native-1')?.title).toBe(
      'Build a dashboard'
    );
  });

  it('creates and selects the department conversation, switches to chat mode, and persists via existing keys', async () => {
    const { result } = await mountStore();

    let outcome: { ok: boolean; error?: string } | undefined;
    act(() => {
      outcome = result.current.openChat({ type: 'department_head', id: 'dept-1' });
    });

    expect(outcome).toEqual({ ok: true });
    expect(result.current.orgViewMode).toBe('chat');
    expect(result.current.openChatError).toBeNull();
    expect(result.current.selectedConversationId).toBeTruthy();

    const stored = readStoredConversations();
    const created = stored.find((c) => c.id === result.current.selectedConversationId);
    expect(created?.departmentId).toBe('dept-1');
    expect(created?.targetRole).toBe('department_head');

    expect(localStorage.getItem(STORAGE_KEYS.HIERARCHY)).toBeTruthy();
    expect(localStorage.getItem(STORAGE_KEYS.PROJECTS)).toBeTruthy();
  });

  it('selects the existing conversation instead of creating a duplicate', async () => {
    const { result } = await mountStore();

    act(() => {
      result.current.openChat({ type: 'department_head', id: 'dept-1' });
    });
    const firstId = result.current.selectedConversationId;

    act(() => {
      result.current.openChat({ type: 'department_head', id: 'dept-1' });
    });

    expect(result.current.selectedConversationId).toBe(firstId);
    expect(readStoredConversations()).toHaveLength(1);
  });

  it('returns { ok: false, error } for an unresolvable target and sets openChatError', async () => {
    const { result } = await mountStore();

    let outcome: { ok: boolean; error?: string } | undefined;
    act(() => {
      outcome = result.current.openChat({ type: 'member', id: 'agent-missing' });
    });

    expect(outcome?.ok).toBe(false);
    expect(outcome?.error).toBeTruthy();
    expect(result.current.openChatError).toBe(outcome?.error);
    expect(result.current.selectedConversationId).toBeNull();
    expect(result.current.orgViewMode).toBe('chat');
  });

  it('keeps a legacy organization chat available after the backend sync', async () => {
    localStorage.setItem('aionui:active-scope', 'organization');
    const { ipcBridge } = await import('@/common');
    vi.mocked(ipcBridge.org.loadData).mockImplementation(async (key) =>
      key === STORAGE_KEYS.CONVERSATIONS ? JSON.stringify([makeConversation()]) : null
    );

    const { result } = await mountStore();

    await waitFor(() => {
      expect(result.current.conversations).toEqual([makeConversation()]);
    });
  });

  it('assigns the active scope when saving a chat that has no mode', async () => {
    localStorage.setItem('aionui:active-scope', 'organization');
    const { result } = await mountStore();

    act(() => {
      result.current.addOrgConversation(makeConversation());
    });

    expect(readStoredConversations()).toEqual([
      { ...makeConversation(), mode: 'organization', updatedAt: expect.any(Number) },
    ]);
  });

  it('retains organization chats when a workplace chat is saved', async () => {
    localStorage.setItem('aionui:active-scope', 'organization');
    const { result } = await mountStore();

    act(() => {
      result.current.addOrgConversation(makeConversation());
      result.current.setActiveScope('workplace');
      result.current.addOrgConversation({ ...makeConversation(), id: 'workplace-conversation' });
    });

    expect(readStoredConversations()).toEqual([
      { ...makeConversation(), id: 'workplace-conversation', mode: 'workplace', updatedAt: expect.any(Number) },
      { ...makeConversation(), mode: 'organization', updatedAt: expect.any(Number) },
    ]);
  });

  it('observes a route scope change made before the entering view subscribes', async () => {
    localStorage.setItem('aionui:active-scope', 'organization');
    const { useOrgStore } = await import('@/renderer/pages/organization/store/useOrgStore');
    const { result } = renderHook(() => {
      const { activeScope, setActiveScope } = useOrgStore();
      useLayoutEffect(() => setActiveScope('workplace'), [setActiveScope]);
      return activeScope;
    });
    expect(result.current).toBe('workplace');
  });

  it('keeps a delayed Workplace project out of Organization after switching modes', async () => {
    localStorage.setItem('aionui:active-scope', 'workplace');
    const { ipcBridge } = await import('@/common');
    let finish!: (projects: OrgProject[]) => void;
    vi.mocked(ipcBridge.org.getProjects).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const { result } = await mountStore();
    act(() => result.current.setActiveScope('organization'));
    await act(async () => finish([{ ...makeProject(), id: 'wp-delayed', mode: 'workplace' }]));
    expect(result.current.activeScope).toBe('organization');
    expect(result.current.projects.map(({ id }) => id)).not.toContain('wp-delayed');
  });

  it('resets Organization without overwriting Workplace chat history', async () => {
    const { ipcBridge } = await import('@/common');
    vi.mocked(ipcBridge.org.loadData).mockResolvedValue(null);
    localStorage.setItem('aionui:active-scope', 'organization');
    localStorage.setItem(
      STORAGE_KEYS.CONVERSATIONS,
      JSON.stringify([
        { ...makeConversation(), mode: 'organization' },
        { ...makeConversation(), id: 'wp-keep', mode: 'workplace' },
      ])
    );
    const { result } = await mountStore();
    act(() => result.current.resetToDefault());
    expect(readStoredConversations().map(({ id }) => id)).toEqual(['wp-keep']);
  });

  it('preserves a Workplace chat recovered from the database when resetting Organization', async () => {
    const { ipcBridge } = await import('@/common');
    const workplaceChat = { ...makeConversation(), id: 'wp-from-db', mode: 'workplace' };
    vi.mocked(ipcBridge.org.loadData).mockImplementation(async (key) =>
      key === STORAGE_KEYS.CONVERSATIONS
        ? JSON.stringify([workplaceChat, { ...makeConversation(), mode: 'organization' }])
        : null
    );
    localStorage.setItem('aionui:active-scope', 'organization');
    const { result } = await mountStore();
    await waitFor(() => expect(result.current.conversations).toHaveLength(1));
    act(() => result.current.resetToDefault());
    expect(readStoredConversations()).toEqual([workplaceChat]);
    vi.mocked(ipcBridge.org.loadData).mockResolvedValue(null);
  });

  it('does not replace populated organization departments with an empty backend shell', async () => {
    localStorage.setItem('aionui:active-scope', 'organization');
    const { ipcBridge } = await import('@/common');
    vi.mocked(ipcBridge.org.loadData).mockImplementation(async (key) =>
      key === STORAGE_KEYS.HIERARCHY ? JSON.stringify({ ...makeHierarchy(), departments: [] }) : null
    );

    const { result } = await mountStore();

    await waitFor(() => {
      expect(ipcBridge.org.loadData).toHaveBeenCalledWith(STORAGE_KEYS.HIERARCHY);
    });
    expect(result.current.hierarchy.departments).toHaveLength(1);
    expect(result.current.hierarchy.departments[0]?.name).toBe('Engineering');
  });

  it('keeps organizationProjects and organizationConversations visible while activeScope is workplace', async () => {
    localStorage.setItem('aionui:active-scope', 'organization');
    localStorage.setItem(STORAGE_KEYS.PROJECTS, JSON.stringify([{ ...makeProject(), mode: 'organization' }]));
    localStorage.setItem(
      STORAGE_KEYS.CONVERSATIONS,
      JSON.stringify([{ ...makeConversation(), id: 'org-chat-1', mode: 'organization' }])
    );

    const { result } = await mountStore();
    const initialOrgProjectIds = result.current.projects.map((p) => p.id);
    expect(initialOrgProjectIds).toContain('proj-1');
    expect(result.current.conversations).toHaveLength(1);

    act(() => {
      result.current.setActiveScope('workplace');
    });

    expect(result.current.activeScope).toBe('workplace');
    expect(result.current.projects).toHaveLength(0);
    expect(result.current.conversations).toHaveLength(0);
    expect(result.current.organizationProjects.map((p) => p.id)).toEqual(initialOrgProjectIds);
    expect(result.current.organizationConversations.map((c) => c.id)).toEqual(['org-chat-1']);

    // Organization actions (rename, cross-scope openChat for blank split pane, delete) keep working in workplace scope
    act(() => {
      result.current.renameOrgConversation('org-chat-1', 'Renamed Org Chat');
    });
    expect(result.current.organizationConversations.find((c) => c.id === 'org-chat-1')?.title).toBe('Renamed Org Chat');

    let splitOutcome: { ok: boolean; conversationId?: string; error?: string } | undefined;
    act(() => {
      splitOutcome = result.current.openChat(
        { type: 'department_head', id: 'dept-1' },
        { scope: 'organization', select: false }
      );
    });
    expect(splitOutcome?.ok).toBe(true);
    expect(splitOutcome?.conversationId).toBeTruthy();
    expect(result.current.activeScope).toBe('workplace');
    expect(result.current.conversations).toHaveLength(0);
    expect(result.current.organizationConversations.some((c) => c.id === splitOutcome?.conversationId)).toBe(true);

    act(() => {
      result.current.deleteOrgConversation('org-chat-1');
    });
    expect(result.current.organizationConversations.some((c) => c.id === 'org-chat-1')).toBe(false);
  });

  it('persists Root CEO CLI and model via updateAgentRuntime and carries them into new Docked/CEO chats', async () => {
    localStorage.setItem('aionui:active-scope', 'organization');
    const { result } = await mountStore();

    // Persist permanent CLI + model + thoughtLevel on Root CEO
    act(() => {
      result.current.updateAgentRuntime('agent-root-ceo', {
        assistantId: 'codex-cli',
        backend: 'codex',
      });
      result.current.updateAgentRuntime('agent-root-ceo', {
        assistantId: 'codex-cli',
        backend: 'codex',
        model: { modelId: 'o3-pro', modelName: 'o3 Pro' },
        thoughtLevel: 'high',
      });
    });

    expect(result.current.hierarchy.rootCeo.ceoAgent.linkedAssistantId).toBe('codex-cli');
    expect(result.current.hierarchy.rootCeo.ceoAgent.permanentCli).toEqual({
      assistantId: 'codex-cli',
      backend: 'codex',
      model: 'o3-pro',
      modelName: 'o3 Pro',
      thoughtLevel: 'high',
    });

    // Simulate DockedOrgChatPanel clicking "+" (New 1:1 chat) for Root CEO
    let dockedNew: { ok: boolean; conversationId?: string } | undefined;
    act(() => {
      dockedNew = result.current.openChat(
        { type: 'ceo', id: 'root-ceo', createNew: true },
        { scope: 'organization', select: false }
      );
    });
    expect(dockedNew?.ok).toBe(true);
    const createdConv = result.current.organizationConversations.find((c) => c.id === dockedNew?.conversationId);
    expect(createdConv?.assistantId).toBe('codex-cli');
    expect(createdConv?.assistantModel).toEqual({ modelId: 'o3-pro', modelName: 'o3 Pro' });
    expect(createdConv?.assistantThoughtLevel).toBe('high');

    // Switching to another CLI clears stale model/thoughtLevel from the previous CLI
    act(() => {
      result.current.updateAgentRuntime('agent-root-ceo', {
        assistantId: 'claude-cli',
        backend: 'claude',
      });
    });
    expect(result.current.hierarchy.rootCeo.ceoAgent.permanentCli).toEqual({
      assistantId: 'claude-cli',
      backend: 'claude',
    });

    let secondNew: { ok: boolean; conversationId?: string } | undefined;
    act(() => {
      secondNew = result.current.openChat(
        { type: 'ceo', id: 'root-ceo', createNew: true },
        { scope: 'organization', select: true }
      );
    });
    const secondConv = result.current.organizationConversations.find((c) => c.id === secondNew?.conversationId);
    expect(secondConv?.assistantId).toBe('claude-cli');
    expect(secondConv?.assistantModel).toBeUndefined();
    expect(secondConv?.assistantThoughtLevel).toBeUndefined();
  });

  it('replaces only the left pane when starting a new chat in side-by-side mode and keeps the right pane open', async () => {
    localStorage.setItem('aionui:active-scope', 'organization');
    const { result } = await mountStore();

    act(() => {
      result.current.addOrgConversation({
        ...makeConversation(),
        id: 'left-chat',
        title: 'Left Chat',
        mode: 'organization',
      });
      result.current.addOrgConversation({
        ...makeConversation(),
        id: 'right-chat',
        title: 'Right Chat',
        mode: 'organization',
      });
      result.current.setSelectedConversationId('left-chat');
      result.current.openConversationSideBySide('right-chat');
    });

    expect(result.current.openConversationIds).toEqual(['left-chat', 'right-chat']);
    expect(result.current.selectedConversationId).toBe('right-chat');

    // Start a new department head chat targeting the left pane
    let deptOutcome: { ok: boolean; conversationId?: string } | undefined;
    act(() => {
      deptOutcome = result.current.openChat(
        { type: 'department_head', id: 'dept-1', createNew: true },
        { paneConversationId: 'left-chat' }
      );
    });
    expect(deptOutcome?.ok).toBe(true);
    const newDeptId = deptOutcome!.conversationId!;
    expect(result.current.openConversationIds).toEqual([newDeptId, 'right-chat']);
    expect(result.current.selectedConversationId).toBe(newDeptId);

    // Start a new team chat targeting the left pane
    let newTeamChatId: string | undefined;
    await act(async () => {
      newTeamChatId = await result.current.openTeamChat('team-1', true, newDeptId);
    });
    expect(newTeamChatId).toBeTruthy();
    expect(result.current.openConversationIds).toEqual([newTeamChatId, 'right-chat']);
    expect(result.current.selectedConversationId).toBe(newTeamChatId);
  });

  it('detaches right-side Organization panes for SplitViewLayout promotion and protects empty split panes from pruning', async () => {
    localStorage.setItem('aionui:active-scope', 'organization');
    const { useOrgStore, detachOrgSideBySideRightPanes } =
      await import('@/renderer/pages/organization/store/useOrgStore');
    const { openSplitPane, resetSplitPanesForTest } = await import('@/renderer/pages/conversation/splitViewStore');
    resetSplitPanesForTest();

    const { result } = renderHook(() => useOrgStore());
    act(() => {
      result.current.addOrgConversation({
        ...makeConversation(),
        id: 'org-left',
        title: 'Left Org',
        mode: 'organization',
      });
      result.current.addOrgConversation({
        ...makeConversation(),
        id: 'org-right-empty',
        title: 'Right Org',
        messages: [],
        mode: 'organization',
      });
      result.current.setSelectedConversationId('org-left');
      result.current.openConversationSideBySide('org-right-empty');
    });

    // Not on /organization -> no-op
    expect(detachOrgSideBySideRightPanes('/guid')).toEqual([]);
    expect(result.current.openConversationIds).toEqual(['org-left', 'org-right-empty']);

    // On /organization -> detaches right pane so caller can promote it to SplitViewLayout
    let detached: ReturnType<typeof detachOrgSideBySideRightPanes> = [];
    act(() => {
      detached = detachOrgSideBySideRightPanes('/organization');
    });
    expect(detached).toEqual([{ scope: 'organization', conversationId: 'org-right-empty', name: 'Right Org' }]);
    expect(result.current.openConversationIds).toEqual(['org-left']);

    // Once open in SplitViewLayout, adding another Org conversation must not prune the empty right pane
    openSplitPane(detached[0]);
    act(() => {
      result.current.addOrgConversation({
        ...makeConversation(),
        id: 'org-brand-new',
        title: 'Brand New',
        messages: [],
        mode: 'organization',
      });
    });
    expect(result.current.organizationConversations.some((c) => c.id === 'org-right-empty')).toBe(true);
    resetSplitPanesForTest();
  });

  it('does not detach Organization right panes that cannot fit when SplitViewLayout is at capacity', async () => {
    localStorage.setItem('aionui:active-scope', 'organization');
    const { useOrgStore } = await import('@/renderer/pages/organization/store/useOrgStore');
    const {
      getPinnedPrimaryPane,
      getSplitPanes,
      openSplitPane,
      prepareSplitViewForLeftNavigation,
      resetSplitPanesForTest,
      setPinnedPrimaryPane,
    } = await import('@/renderer/pages/conversation/splitViewStore');
    resetSplitPanesForTest();

    const { result } = renderHook(() => useOrgStore());
    act(() => {
      result.current.addOrgConversation({ ...makeConversation(), id: 'org-left', title: 'Left', mode: 'organization' });
      result.current.addOrgConversation({
        ...makeConversation(),
        id: 'org-right-1',
        title: 'Right 1',
        mode: 'organization',
      });
      result.current.addOrgConversation({
        ...makeConversation(),
        id: 'org-right-2',
        title: 'Right 2',
        mode: 'organization',
      });
      result.current.setSelectedConversationId('org-left');
      result.current.openConversationSideBySide('org-right-1');
      result.current.openConversationSideBySide('org-right-2');
    });

    // Fill SplitViewLayout to 1 remaining slot (1 already open, MAX_SPLIT_PANES - 1 = 2)
    setPinnedPrimaryPane({ scope: 'workplace', conversationId: 'wp-pin', name: 'Pinned' });
    openSplitPane({ scope: 'workplace', conversationId: 'wp-existing', name: 'Existing Right' });

    act(() => {
      prepareSplitViewForLeftNavigation('/organization');
    });

    // pinnedPrimary is cleared, org-right-1 fits and is promoted, org-right-2 stays preserved in org store
    expect(getPinnedPrimaryPane()).toBeNull();
    expect(getSplitPanes().map((p) => p.conversationId)).toEqual(['wp-existing', 'org-right-1']);
    expect(result.current.openConversationIds).toEqual(['org-left', 'org-right-2']);
    resetSplitPanesForTest();
  });
});
