/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const teamGetMock = vi.fn();
const applyOrgTeamCliChangesMock = vi.fn();
const applyOrgTeamModelsMock = vi.fn();
const createTeamChatBackendMock = vi.fn();
const createProjectBackendTeamMock = vi.fn();

vi.mock('@/common', () => ({
  ipcBridge: {
    team: { get: { invoke: (...args: unknown[]) => teamGetMock(...args) } },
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
  applyOrgTeamCliChanges: (...args: unknown[]) => applyOrgTeamCliChangesMock(...args),
  applyOrgTeamModels: (...args: unknown[]) => applyOrgTeamModelsMock(...args),
  attachRepoTeamHeadToBackendTeam: vi.fn().mockResolvedValue(undefined),
  createProjectBackendTeam: (...args: unknown[]) => createProjectBackendTeamMock(...args),
  createTeamChatBackend: (...args: unknown[]) => createTeamChatBackendMock(...args),
  syncDepartmentRoster: vi.fn(async (team: unknown) => team),
  syncProjectRoster: vi.fn(async (team: unknown) => team),
}));

vi.mock('@/renderer/pages/organization/utils/openOrgChat', () => ({
  assignedProjectTeam: vi.fn(),
  isRootCeoConversation: vi.fn().mockReturnValue(false),
  resolveOrgChatTarget: vi.fn().mockReturnValue({}),
}));

import { useOrgStore, getOrgStoreSnapshot, setOrgStoreSnapshot } from '@/renderer/pages/organization/store/useOrgStore';
import { createDepartmentShell } from '@/renderer/pages/organization/utils/orgCoherence';

describe('Organization team CLI switch continues existing chat', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    applyOrgTeamCliChangesMock.mockResolvedValue(true);
    applyOrgTeamModelsMock.mockResolvedValue(undefined);
    teamGetMock.mockResolvedValue({ id: 'team-live-1', assistants: [] });
  });

  it('keeps the same project chat and backendTeamId when switching leader or teammate CLI', async () => {
    const original = getOrgStoreSnapshot();
    const dept = createDepartmentShell('Engineering');
    const existingChat = {
      id: 'project-team-chat-team-live-1',
      title: 'Alpha',
      backendTeamId: 'team-live-1',
      projectId: 'proj-1',
      departmentId: dept.id,
      type: 'team_execution' as const,
      sourceNodeId: 'proj-1',
      targetNodeId: 'proj-1',
      timestamp: 1000,
      messages: [],
      mode: 'organization' as const,
    };

    setOrgStoreSnapshot({
      activeScope: 'organization',
      hierarchy: { ...original.hierarchy, departments: [dept] },
      projects: [
        {
          id: 'proj-1',
          name: 'Alpha',
          departmentId: dept.id,
          status: 'active',
          teamIds: [],
          memberIds: [],
          backendTeamId: 'team-live-1',
        },
      ],
      conversations: [existingChat],
      selectedConversationId: existingChat.id,
      openConversationIds: [existingChat.id],
    });

    const { result, unmount } = renderHook(() => useOrgStore());
    try {
      const resolvedId = await act(async () =>
        result.current.openProjectTeamChat('proj-1', 'switchCli', {
          leaderAssistantId: 'bare:codex',
          leaderBackend: 'codex',
        })
      );

      expect(resolvedId).toBe('team-live-1');
      expect(applyOrgTeamCliChangesMock).toHaveBeenCalledTimes(1);
      expect(createTeamChatBackendMock).not.toHaveBeenCalled();
      expect(createProjectBackendTeamMock).not.toHaveBeenCalled();

      const snap = getOrgStoreSnapshot();
      expect(snap.selectedConversationId).toBe('project-team-chat-team-live-1');
      expect(snap.conversations).toHaveLength(1);
      expect(snap.conversations[0]?.backendTeamId).toBe('team-live-1');
    } finally {
      unmount();
      setOrgStoreSnapshot(original);
    }
  });

  it('propagates in-place CLI switch failures instead of creating a new chat', async () => {
    const original = getOrgStoreSnapshot();
    const dept = createDepartmentShell('Engineering');
    const existingChat = {
      id: 'project-team-chat-team-live-1',
      title: 'Alpha',
      backendTeamId: 'team-live-1',
      projectId: 'proj-1',
      departmentId: dept.id,
      type: 'team_execution' as const,
      sourceNodeId: 'proj-1',
      targetNodeId: 'proj-1',
      timestamp: 1000,
      messages: [],
      mode: 'organization' as const,
    };

    setOrgStoreSnapshot({
      activeScope: 'organization',
      hierarchy: { ...original.hierarchy, departments: [dept] },
      projects: [
        {
          id: 'proj-1',
          name: 'Alpha',
          departmentId: dept.id,
          status: 'active',
          teamIds: [],
          memberIds: [],
          backendTeamId: 'team-live-1',
        },
      ],
      conversations: [existingChat],
      selectedConversationId: existingChat.id,
      openConversationIds: [existingChat.id],
    });

    applyOrgTeamCliChangesMock.mockRejectedValueOnce(new Error('busy'));

    const { result, unmount } = renderHook(() => useOrgStore());
    try {
      await expect(
        act(async () => {
          await result.current.openProjectTeamChat('proj-1', 'switchCli', {
            leaderAssistantId: 'bare:codex',
            leaderBackend: 'codex',
          });
        })
      ).rejects.toThrow('busy');

      expect(createTeamChatBackendMock).not.toHaveBeenCalled();
      expect(createProjectBackendTeamMock).not.toHaveBeenCalled();
      const snap = getOrgStoreSnapshot();
      expect(snap.selectedConversationId).toBe('project-team-chat-team-live-1');
      expect(snap.conversations).toHaveLength(1);
    } finally {
      unmount();
      setOrgStoreSnapshot(original);
    }
  });
});
