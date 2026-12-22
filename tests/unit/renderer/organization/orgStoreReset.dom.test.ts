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
  getOrgStoreSnapshot,
  mergeDepartmentsInStore,
  retainOrgChats,
  setOrgStoreSnapshot,
} from '@/renderer/pages/organization/store/useOrgStore';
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
      const clone = vi.mocked(createTeamChatBackend).mockResolvedValueOnce('fresh');
      await act(async () => {
        await result.current.openProjectTeamChat('two', true);
      });
      expect(clone).toHaveBeenCalledWith(
        'two-team',
        undefined,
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
  it('clones the existing project team with lead assistant overrides in a new team chat', async () => {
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
      conversations: [],
    });
    const { result, unmount } = renderHook(() => useOrgStore());
    try {
      const clone = vi.mocked(createTeamChatBackend).mockResolvedValueOnce('cloned-team');
      await act(async () => {
        await result.current.openProjectTeamChat('project-cli', true);
      });
      expect(clone).toHaveBeenCalledWith('old-team', undefined, { leaderAssistantId: 'bare:codex' });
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
        if (!project) create.mockResolvedValueOnce('second');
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
        const clone = vi.mocked(createTeamChatBackend).mockReset().mockResolvedValueOnce('second');
        await act(async () => {
          await open(id, true);
        });
        if (project) {
          expect(clone).toHaveBeenLastCalledWith('first', undefined, defaults);
        } else {
          expect(create).toHaveBeenLastCalledWith(
            expect.objectContaining({
              preferredAssistantId: 'bare:antigravity',
              explicitModel: 'medium',
              sessionMode: 'default',
            })
          );
        }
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
