/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

// Store-level verification for destructive reset (audit improvement #5/#10):
// `resetToDefault` must wipe hierarchy/projects/conversations/cron jobs back
// to the blank-canvas defaults. The store is a module-singleton `globalState`
// driven by the `useOrgStore` hook, so we render the hook with the IPC
// boundaries mocked and drive it through `act`.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

vi.mock('@/common', () => ({
  ipcBridge: {
    team: { get: { invoke: vi.fn(async ({ id }: { id: string }) => ({ id })) } },
    org: {
      getMasterRoot: vi.fn().mockResolvedValue(''),
      assertWithinScope: vi.fn().mockResolvedValue({ allowed: true, resolved: '' }),
      getSessionMcpServer: vi.fn().mockResolvedValue(null),
      saveData: vi.fn().mockResolvedValue(true),
      loadData: vi.fn().mockResolvedValue(null),
      getFullBundle: vi.fn().mockResolvedValue(null),
      setWorkingState: vi.fn().mockResolvedValue(true),
      getActiveWorking: vi.fn().mockResolvedValue({ conversationIds: [], runIds: [] }),
      getProjects: vi.fn().mockResolvedValue([]),
      saveProjects: vi.fn().mockResolvedValue(true),
      saveMembers: vi.fn().mockResolvedValue(true),
      departmentFolder: vi.fn().mockResolvedValue({ success: false }),
      grantWorkspaceFolder: vi.fn().mockResolvedValue({ valid: true, resolved: '' }),
      onOrgEvent: vi.fn(() => vi.fn()),
    },
    cron: {
      onJobExecuted: { on: vi.fn() },
      updateJob: { invoke: vi.fn().mockResolvedValue(undefined) },
      runNow: { invoke: vi.fn().mockResolvedValue(undefined) },
    },
    conversation: {
      create: vi.fn().mockResolvedValue({ id: 'conv-mock' }),
      sendMessage: vi.fn().mockResolvedValue(undefined),
      responseStream: { on: vi.fn() },
    },
  },
}));

vi.mock('@/common/adapter/ipcBridge', () => ({
  memberHandbook: {
    create: vi.fn().mockResolvedValue(undefined),
    delete: vi.fn().mockResolvedValue(undefined),
  },
  knowledgeRepo: {},
}));

vi.mock('i18next', () => ({
  default: {
    t: (key: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? key,
  },
}));

vi.mock('@/renderer/pages/organization/store/orgBackendTeam', () => ({
  attachRepoTeamHeadToBackendTeam: vi.fn().mockResolvedValue(undefined),
  createProjectBackendTeam: vi.fn().mockResolvedValue(undefined),
  createTeamChatBackend: vi.fn().mockResolvedValue(undefined),
  syncDepartmentRoster: vi.fn(async (team: unknown) => team),
  syncProjectRoster: vi.fn(async (team: unknown) => team),
}));

vi.mock('@/renderer/pages/organization/utils/openOrgChat', () => ({
  assignedProjectTeam: vi.fn(),
  isRootCeoConversation: vi.fn().mockReturnValue(false),
  resolveOrgChatTarget: vi.fn().mockReturnValue({}),
}));

import {
  useOrgStore,
  addOrgConversationImperative,
  getOrgStoreSnapshot,
  mergeDepartmentsInStore,
  retainOrgChats,
  setOrgStoreSnapshot,
} from '@/renderer/pages/organization/store/useOrgStore';
import { resetDockedOrgChatStoreForTest } from '@/renderer/pages/organization/ecosystem/store';
import { ipcBridge } from '@/common';
import {
  createProjectBackendTeam,
  createTeamChatBackend,
  syncDepartmentRoster,
  syncProjectRoster,
} from '@/renderer/pages/organization/store/orgBackendTeam';
import { createDepartmentShell } from '@/renderer/pages/organization/utils/orgCoherence';

describe('useOrgStore.resetToDefault', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps a shared employee CLI across project clones and departments without copying permissions or matching names globally', async () => {
    const original = getOrgStoreSnapshot();
    const a = createDepartmentShell('A');
    const b = { ...createDepartmentShell('B'), id: 'department-b' };
    const member = { ...a.departmentCeoAgent, id: 'person', canonicalAgentId: 'shared', name: 'Reviewer' };
    b.departmentCeoAgent = { ...member, id: 'other-assignment' };
    const unrelated = { ...member, id: 'different', canonicalAgentId: 'different' };
    a.departmentCeoAgent = { ...member, canonicalAgentId: 'legacy-id' };
    const choice = { assistantId: 'bare:antigravity', backend: 'antigravity', model: 'gemini-helium-medium' };
    const old = { assistantId: 'old', backend: 'codex', model: 'old', sessionMode: 'plan' };
    setOrgStoreSnapshot({
      activeScope: 'organization',
      hierarchy: { ...original.hierarchy, departments: [a, b] },
      members: [member, unrelated],
      projects: ['one', 'two'].map((id) => ({
        id,
        name: id,
        departmentId: a.id,
        status: 'active' as const,
        teamIds: [],
        memberIds: [member.id],
        backendTeamId: id + '-team',
        cliDefaults: { byMemberId: { person: old }, byMemberName: { reviewer: old } },
      })),
      conversations: [],
    });
    const { result, unmount } = renderHook(() => useOrgStore());
    try {
      await act(async () =>
        result.current.saveTeamCliDefaults('project', 'one', {
          byMemberId: { person: { ...choice, sessionMode: 'yolo' } },
        })
      );
      const snapshot = getOrgStoreSnapshot();
      expect(snapshot.members[0].permanentCli).toEqual(choice);
      expect(snapshot.hierarchy.departments[0].departmentCeoAgent.permanentCli).toEqual(choice);
      expect(snapshot.members[1].permanentCli).toBeUndefined();
      expect(snapshot.hierarchy.departments[1].departmentCeoAgent.permanentCli).toEqual(choice);
      vi.mocked(createProjectBackendTeam).mockResolvedValueOnce('fresh');
      await act(async () => {
        await result.current.openProjectTeamChat('two', true);
      });
      expect(createProjectBackendTeam).toHaveBeenCalledWith(expect.objectContaining({ leaderName: 'two' }));
      expect(syncProjectRoster).toHaveBeenCalledWith(
        { id: 'fresh' },
        expect.objectContaining({ memberIds: ['person'] }),
        expect.objectContaining({ id: a.id }),
        expect.any(Array),
        expect.objectContaining({ byMemberName: { reviewer: { ...choice, sessionMode: 'plan' } } })
      );
      const create = vi.mocked(createProjectBackendTeam).mockResolvedValueOnce('dept-fresh');
      await act(async () => {
        await result.current.openDepartmentTeamChat(b.id, true);
      });
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({ preferredAssistantId: choice.assistantId, explicitModel: choice.model })
      );
    } finally {
      unmount();
      setOrgStoreSnapshot(original);
    }
  });

  it('wipes cron jobs, projects and conversations back to defaults', async () => {
    const { result } = renderHook(() => useOrgStore());

    // Baseline: fresh store starts from the blank-canvas defaults.
    expect(getOrgStoreSnapshot().cronJobs).toEqual([]);
    expect(result.current.hierarchy).toBeDefined();

    act(() => result.current.updateNodeStatus('root-ceo', 'working'));
    expect(getOrgStoreSnapshot().nodeStatuses['root-ceo']).toBe('working');

    await act(async () => {
      result.current.resetToDefault();
    });

    const after = getOrgStoreSnapshot();
    expect(after.cronJobs).toEqual([]);
    expect(after.selectedConversationId).toBeNull();
    expect(after.nodeStatuses).toEqual({});
    // Hierarchy is re-seeded (root CEO present, departments array valid).
    expect(after.hierarchy.rootCeo).toBeDefined();
    expect(Array.isArray(after.hierarchy.departments)).toBe(true);

    // Flush the debounced conversation persist so no timer leaks into other tests.
    await act(async () => {
      vi.advanceTimersByTime(1_000);
    });
  });
});

describe('Organization chat retention', () => {
  const day = 86_400_000;
  const now = 40 * day;
  const chats: Parameters<typeof retainOrgChats>[0] = [
    { id: 'old', timestamp: day, messages: [] },
    { id: 'active', timestamp: day, messages: [] },
    { id: 'recent', timestamp: 39 * day, messages: [] },
  ].map((chat) => Object.assign(chat, { title: ``, type: `ceo_directive`, sourceNodeId: ``, targetNodeId: `` }));

  it('keeps every chat when automatic deletion is off', () => {
    expect(retainOrgChats(chats, 0, [], now)).toEqual(chats);
  });

  it('drops expired chats without deleting running or recent chats', () => {
    expect(retainOrgChats(chats, 30, ['active'], now).map((chat) => chat.id)).toEqual(['active', 'recent']);
  });
});

describe('Organization parallel team defaults', () => {
  it.each([false, true])(
    'starts a leader-only project chat without replacing history (overrides %s)',
    async (configure) => {
      const original = getOrgStoreSnapshot();
      const dept = createDepartmentShell('Engineering');
      setOrgStoreSnapshot({
        activeScope: 'organization',
        hierarchy: { ...original.hierarchy, departments: [dept] },
        projects: [
          {
            id: 'project-cli',
            name: 'Project',
            departmentId: dept.id,
            teamIds: [],
            status: 'active',
            leadAssistantId: 'bare:codex',
            backendTeamId: 'old-team',
          },
        ],
        conversations: [
          {
            id: 'previous',
            mode: 'organization',
            title: 'Previous',
            type: 'team_execution',
            backendTeamId: 'old-team',
            projectId: 'project-cli',
            timestamp: 1,
            messages: [],
            sourceNodeId: 'project-cli',
            targetNodeId: 'project-cli',
          },
        ],
        selectedConversationId: 'previous',
      });
      const previous = structuredClone(getOrgStoreSnapshot().conversations[0]);
      const { result, unmount } = renderHook(() => useOrgStore());
      try {
        vi.mocked(createTeamChatBackend).mockClear();
        const create = vi.mocked(createProjectBackendTeam).mockResolvedValueOnce('fresh-team');
        await act(async () => {
          await result.current.openProjectTeamChat(
            'project-cli',
            true,
            configure ? { leaderAssistantId: 'bare:agy' } : undefined
          );
        });
        expect(createTeamChatBackend).not.toHaveBeenCalled();
        expect(create).toHaveBeenLastCalledWith(
          expect.objectContaining({
            leaderName: 'Project',
            preferredAssistantId: configure ? 'bare:agy' : 'bare:codex',
          })
        );
        expect(getOrgStoreSnapshot().conversations).toEqual([
          expect.objectContaining({ id: 'project-team-chat-fresh-team', backendTeamId: 'fresh-team' }),
          previous,
        ]);
      } finally {
        unmount();
        setOrgStoreSnapshot(original);
      }
    }
  );

  it('leaves the selected chat and its history intact when a project assignment fails', async () => {
    const original = getOrgStoreSnapshot();
    const dept = createDepartmentShell('Engineering');
    const saved = {
      id: 'previous',
      title: 'History',
      backendTeamId: 'old-team',
      projectId: 'project-cli',
      type: 'team_execution' as const,
      mode: 'organization' as const,
      timestamp: 1,
      sourceNodeId: 'project-cli',
      targetNodeId: 'project-cli',
      messages: [{ id: 'message', sender: 'User', role: 'user' as const, content: 'Keep this', timestamp: 1 }],
    };
    setOrgStoreSnapshot({
      activeScope: 'organization',
      hierarchy: { ...original.hierarchy, departments: [dept] },
      projects: [
        {
          id: 'project-cli',
          name: 'Project',
          departmentId: dept.id,
          teamIds: [],
          status: 'active',
          backendTeamId: 'old-team',
        },
      ],
      conversations: [structuredClone(saved)],
      selectedConversationId: saved.id,
    });
    const { result, unmount } = renderHook(() => useOrgStore());
    try {
      vi.mocked(createProjectBackendTeam).mockResolvedValueOnce('failed-team');
      vi.mocked(syncProjectRoster).mockRejectedValueOnce(new Error('Assigned CLI unavailable'));
      await act(async () => {
        await expect(result.current.openProjectTeamChat('project-cli', true)).rejects.toThrow(
          'Assigned CLI unavailable'
        );
      });
      expect(getOrgStoreSnapshot()).toMatchObject({ conversations: [saved], selectedConversationId: saved.id });
      expect(getOrgStoreSnapshot().projects[0].backendTeamId).toBe('old-team');
    } finally {
      unmount();
      setOrgStoreSnapshot(original);
    }
  });

  it.each(['project', 'department'] as const)(
    'saves %s settings without reloading and reuses them in a new chat',
    async (scope) => {
      const original = getOrgStoreSnapshot();
      const dept = createDepartmentShell('Fitness');
      const defaults = {
        leaderAssistantId: 'bare:antigravity',
        leaderModel: 'medium',
        leaderSessionMode: 'default',
        byMemberId: { architect: { assistantId: 'bare:codex', model: 'high', sessionMode: 'plan' } },
      };
      setOrgStoreSnapshot({
        activeScope: 'organization',
        hierarchy: { ...original.hierarchy, departments: [dept] },
        projects: [{ id: 'gym', name: 'Gym Mentor', departmentId: dept.id, teamIds: [], status: 'active' }],
        conversations: [],
      });
      const { result, unmount } = renderHook(() => useOrgStore());
      try {
        const project = scope === 'project';
        const open = project ? result.current.openProjectTeamChat : result.current.openDepartmentTeamChat;
        const id = project ? 'gym' : dept.id;
        const create = vi.mocked(createProjectBackendTeam).mockReset().mockResolvedValueOnce('first');
        create.mockResolvedValueOnce('second');
        await act(async () => {
          await open(id, true, { ...defaults, leaderModel: 'initial' });
        });
        const before = getOrgStoreSnapshot();
        const sync = project ? syncProjectRoster : syncDepartmentRoster;
        const syncCount = vi.mocked(sync).mock.calls.length;
        const createCount = create.mock.calls.length;
        await act(async () => {
          await result.current.saveTeamCliDefaults(scope, id, defaults);
        });
        expect(create).toHaveBeenCalledTimes(createCount);
        expect(sync).toHaveBeenCalledTimes(syncCount);
        const after = getOrgStoreSnapshot();
        expect(after.conversations).toEqual(before.conversations);
        expect(after.selectedConversationId).toBe(before.selectedConversationId);
        expect((project ? after.projects[0] : after.hierarchy.departments[0]).backendTeamId).toBe('first');
        vi.mocked(createTeamChatBackend).mockClear();
        await act(async () => {
          await open(id, true);
        });
        expect(createTeamChatBackend).not.toHaveBeenCalled();
        expect(create).toHaveBeenLastCalledWith(
          expect.objectContaining({
            preferredAssistantId: 'bare:antigravity',
            explicitModel: 'medium',
            sessionMode: 'default',
          })
        );
        expect(vi.mocked(sync).mock.calls.at(-1)?.at(-1)).toEqual(defaults);
        const snapshot = getOrgStoreSnapshot();
        expect(snapshot.conversations.map((chat) => chat.backendTeamId)).toEqual(['second', 'first']);
        expect((project ? snapshot.hierarchy.departments[0] : snapshot.projects[0]).cliDefaults).toBeUndefined();
      } finally {
        unmount();
        setOrgStoreSnapshot(original);
      }
    }
  );
});

describe('Department merge undo', () => {
  const source = { ...createDepartmentShell('Source'), id: 'merge-source' };
  const target = { ...createDepartmentShell('Target'), id: 'merge-target' };
  let original: ReturnType<typeof getOrgStoreSnapshot>;

  beforeEach(() => {
    vi.useFakeTimers();
    original = getOrgStoreSnapshot();
    setOrgStoreSnapshot({
      activeScope: 'organization',
      hierarchy: { ...original.hierarchy, departments: [source, target] },
      projects: [],
      members: [],
      conversations: [],
      cronJobs: [],
    });
  });

  afterEach(async () => {
    await vi.runOnlyPendingTimersAsync();
    setOrgStoreSnapshot(original);
    localStorage.clear();
    vi.useRealTimers();
  });

  it('restores the source department only once', async () => {
    const merged = await mergeDepartmentsInStore(source.id, target.id);
    if (!merged.success) throw new Error(merged.error);
    expect(getOrgStoreSnapshot().hierarchy.departments).toHaveLength(1);
    await expect(merged.undo()).resolves.toEqual({ success: true });
    expect(getOrgStoreSnapshot().hierarchy.departments).toEqual([source, target]);
    await expect(merged.undo()).resolves.toEqual({ success: false });
  });

  it('preserves a later department edit', async () => {
    const merged = await mergeDepartmentsInStore(source.id, target.id);
    if (!merged.success) throw new Error(merged.error);
    const changed = { ...target, name: 'Renamed' };
    setOrgStoreSnapshot({ hierarchy: { ...getOrgStoreSnapshot().hierarchy, departments: [changed] } });
    await expect(merged.undo()).resolves.toEqual({ success: false });
    expect(getOrgStoreSnapshot().hierarchy.departments).toEqual([changed]);
  });
});

describe('Multi-window org conversation protection & cross-window sync', () => {
  let original: ReturnType<typeof getOrgStoreSnapshot>;

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    vi.clearAllMocks();
    original = getOrgStoreSnapshot();
    resetDockedOrgChatStoreForTest({
      collapsed: false,
      side: 'right',
      lastTargetKey: 'ceo',
      lastConversationByTarget: {},
    });
  });

  afterEach(async () => {
    await vi.runOnlyPendingTimersAsync();
    setOrgStoreSnapshot(original);
    resetDockedOrgChatStoreForTest();
    localStorage.clear();
    vi.useRealTimers();
  });

  it('protects newly created empty docked and working conversations in addOrgConversationImperative', () => {
    resetDockedOrgChatStoreForTest({
      collapsed: false,
      side: 'right',
      lastTargetKey: 'ceo',
      lastConversationByTarget: { ceo: 'conv-ceo-docked-empty' },
    });

    setOrgStoreSnapshot({
      activeScope: 'organization',
      selectedConversationId: 'conv-other',
      workingConversationIds: ['conv-ceo-working-empty'],
      conversations: [
        {
          id: 'conv-ceo-docked-empty',
          type: 'ceo_directive',
          targetNodeId: 'root-ceo',
          title: 'Root CEO Card',
          timestamp: 1000,
          updatedAt: 1000,
          mode: 'organization',
          messages: [],
        },
        {
          id: 'conv-ceo-working-empty',
          type: 'ceo_directive',
          targetNodeId: 'root-ceo',
          title: 'Root CEO Working',
          timestamp: 1100,
          updatedAt: 1100,
          mode: 'organization',
          messages: [],
        },
        {
          id: 'conv-stale-unreferenced-empty',
          type: 'ceo_directive',
          targetNodeId: 'root-ceo',
          title: 'Stale Empty',
          timestamp: 900,
          updatedAt: 900,
          mode: 'organization',
          messages: [],
        },
      ],
    });

    addOrgConversationImperative({
      id: 'conv-another-chat',
      type: 'ceo_directive',
      targetNodeId: 'root-ceo',
      title: 'Another Chat',
      timestamp: 1200,
      updatedAt: 1200,
      mode: 'organization',
      messages: [{ id: 'm1', role: 'user', content: 'hello', timestamp: 1200 }],
    });

    const ids = getOrgStoreSnapshot().conversations.map((c) => c.id);
    expect(ids).toContain('conv-ceo-docked-empty');
    expect(ids).toContain('conv-ceo-working-empty');
    expect(ids).toContain('conv-another-chat');
    expect(ids).not.toContain('conv-stale-unreferenced-empty');
  });

  it('merges remote conversations on org.stateChanged & org.conversationsChanged while keeping docked/working chats and applying deletions', async () => {
    resetDockedOrgChatStoreForTest({
      collapsed: false,
      side: 'right',
      lastTargetKey: 'ceo',
      lastConversationByTarget: { ceo: 'conv-ceo-docked' },
    });

    let eventCallback: ((event: unknown) => void) | null = null;
    vi.mocked(ipcBridge.org.onOrgEvent).mockImplementation((cb) => {
      eventCallback = cb as (event: unknown) => void;
      return vi.fn();
    });

    const localDocked = {
      id: 'conv-ceo-docked',
      type: 'ceo_directive' as const,
      targetNodeId: 'root-ceo',
      title: 'Root CEO Docked',
      timestamp: 2000,
      updatedAt: 2000,
      mode: 'organization' as const,
      messages: [],
    };
    const localWorking = {
      id: 'conv-ceo-working',
      type: 'ceo_directive' as const,
      targetNodeId: 'root-ceo',
      title: 'Root CEO Active Run',
      timestamp: 2100,
      updatedAt: 2100,
      mode: 'organization' as const,
      messages: [
        { id: 'm-work', role: 'user' as const, content: 'check why my sleep is not showing', timestamp: 2100 },
      ],
    };
    const remoteAdded = {
      id: 'conv-remote-window',
      type: 'ceo_directive' as const,
      targetNodeId: 'root-ceo',
      title: 'Remote Window Chat',
      timestamp: 2200,
      updatedAt: 2200,
      mode: 'organization' as const,
      messages: [{ id: 'm-rem', role: 'user' as const, content: 'from other window', timestamp: 2200 }],
    };
    const toBeDeleted = {
      id: 'conv-deleted-remotely',
      type: 'ceo_directive' as const,
      targetNodeId: 'root-ceo',
      title: 'Deleted Remotely',
      timestamp: 1500,
      updatedAt: 1500,
      mode: 'organization' as const,
      messages: [{ id: 'm-del', role: 'user' as const, content: 'bye', timestamp: 1500 }],
    };

    setOrgStoreSnapshot({
      activeScope: 'organization',
      workingConversationIds: ['conv-ceo-working'],
      conversations: [localDocked, localWorking, toBeDeleted],
    });

    vi.mocked(ipcBridge.org.getFullBundle).mockResolvedValue({
      hierarchy: original.hierarchy,
      projects: [],
      conversations: [remoteAdded],
      members: [],
      cronJobs: [],
    });
    vi.mocked(ipcBridge.org.loadData).mockImplementation(async (key: string) => {
      if (key === 'aionui:org-conversations') {
        return JSON.stringify([remoteAdded]);
      }
      return null;
    });

    const { result, unmount } = renderHook(() => useOrgStore());
    try {
      expect(eventCallback).not.toBeNull();
      // Trigger org.stateChanged — durable store has only remoteAdded, but local docked + working must survive
      await act(async () => {
        eventCallback?.({ type: 'org.stateChanged', payload: { timestamp: Date.now() } });
        await vi.advanceTimersByTimeAsync(100);
      });
      const afterStateChange = getOrgStoreSnapshot().conversations.map((c) => c.id);
      expect(afterStateChange).toContain('conv-ceo-docked');
      expect(afterStateChange).toContain('conv-ceo-working');
      expect(afterStateChange).toContain('conv-remote-window');

      // Trigger org.conversationsChanged with deletedIds — deleted chat must be removed
      await act(async () => {
        eventCallback?.({
          type: 'org.conversationsChanged',
          payload: { deletedIds: ['conv-deleted-remotely'], timestamp: Date.now() },
        });
        await vi.advanceTimersByTimeAsync(100);
      });
      const afterDeleteEvent = getOrgStoreSnapshot().conversations.map((c) => c.id);
      expect(afterDeleteEvent).not.toContain('conv-deleted-remotely');
      expect(afterDeleteEvent).toContain('conv-ceo-docked');
      expect(afterDeleteEvent).toContain('conv-ceo-working');

      // Local deleteOrgConversation sends deletedIds to ipcBridge.org.saveData
      await act(async () => {
        result.current.deleteOrgConversation('conv-remote-window');
        await vi.advanceTimersByTimeAsync(600);
      });
      const saveCalls = vi.mocked(ipcBridge.org.saveData).mock.calls.filter(([k]) => k === 'aionui:org-conversations');
      expect(
        saveCalls.some(
          ([, , opts]) => Array.isArray(opts?.deletedIds) && opts.deletedIds.includes('conv-remote-window')
        )
      ).toBe(true);
    } finally {
      unmount();
    }
  });

  it('syncs workingConversationIds across windows via setWorkingState, org.workingStateChanged, and org.directiveActivity/Ended', async () => {
    let eventCallback: ((event: unknown) => void) | null = null;
    vi.mocked(ipcBridge.org.onOrgEvent).mockImplementation((cb) => {
      eventCallback = cb as (event: unknown) => void;
      return vi.fn();
    });

    setOrgStoreSnapshot({
      activeScope: 'organization',
      workingConversationIds: [],
      conversations: [
        {
          id: 'conv-ceo-popout-run',
          type: 'ceo_directive',
          targetNodeId: 'root-ceo',
          title: 'Root CEO Popout Run',
          timestamp: 3000,
          updatedAt: 3000,
          mode: 'organization',
          messages: [
            {
              id: 'm-run-1',
              role: 'user',
              content: 'check sleep',
              timestamp: 3000,
              mainRunKey: 'key-popout-1',
            },
          ],
        },
      ],
    });

    const { result, unmount } = renderHook(() => useOrgStore());
    try {
      expect(eventCallback).not.toBeNull();

      // Local setConversationWorking broadcasts via ipcBridge.org.setWorkingState
      act(() => {
        result.current.setConversationWorking('conv-ceo-popout-run', true);
      });
      expect(getOrgStoreSnapshot().workingConversationIds).toContain('conv-ceo-popout-run');
      expect(ipcBridge.org.setWorkingState).toHaveBeenCalledWith('conv-ceo-popout-run', true);

      // Remote org.workingStateChanged clears and sets workingConversationIds across windows
      act(() => {
        eventCallback?.({
          type: 'org.workingStateChanged',
          payload: { conversationId: 'conv-ceo-popout-run', working: false },
        });
      });
      expect(getOrgStoreSnapshot().workingConversationIds).not.toContain('conv-ceo-popout-run');

      act(() => {
        eventCallback?.({
          type: 'org.workingStateChanged',
          payload: { conversationId: 'conv-card-other-window', working: true },
        });
      });
      expect(getOrgStoreSnapshot().workingConversationIds).toContain('conv-card-other-window');

      // org.directiveActivity & org.directiveEnded sync workingConversationIds via mainRunKey
      act(() => {
        eventCallback?.({
          type: 'org.directiveActivity',
          payload: { runId: 'run-key-popout-1', phase: 'thought', text: 'Checking sleep metrics' },
        });
      });
      expect(getOrgStoreSnapshot().workingConversationIds).toContain('conv-ceo-popout-run');

      act(() => {
        eventCallback?.({
          type: 'org.directiveEnded',
          payload: { runId: 'run-key-popout-1' },
        });
      });
      expect(getOrgStoreSnapshot().workingConversationIds).not.toContain('conv-ceo-popout-run');
    } finally {
      unmount();
    }
  });
});
