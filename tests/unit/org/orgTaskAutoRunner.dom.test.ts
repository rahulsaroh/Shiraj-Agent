/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockCreateTeamChatBackend,
  mockSendMessage,
  mockOrgTasksGet,
  mockOrgTasksList,
  mockOrgTasksUpdate,
  mockAddConv,
  mockClearCache,
  mockEnqueueTask,
  mockUpdateCronJob,
  mockGetSnapshot,
} = vi.hoisted(() => ({
  mockCreateTeamChatBackend: vi.fn(),
  mockSendMessage: vi.fn(),
  mockOrgTasksGet: vi.fn(),
  mockOrgTasksList: vi.fn(),
  mockOrgTasksUpdate: vi.fn(),
  mockAddConv: vi.fn(),
  mockClearCache: vi.fn(),
  mockEnqueueTask: vi.fn(),
  mockUpdateCronJob: vi.fn(),
  mockGetSnapshot: vi.fn(),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    team: {
      sendMessage: { invoke: mockSendMessage },
    },
    orgTasks: {
      get: mockOrgTasksGet,
      list: mockOrgTasksList,
      update: mockOrgTasksUpdate,
    },
  },
}));

vi.mock('@/renderer/components/knowledge', () => ({
  resolveEntityKnowledgeInstructions: vi.fn().mockResolvedValue({ instructions: '' }),
}));

vi.mock('@/renderer/pages/organization/store/orgTeamKnowledge', () => ({
  buildOrgTeamKnowledge: vi.fn().mockResolvedValue(''),
}));

vi.mock('@/renderer/pages/organization/store/orgBackendTeam', () => ({
  createTeamChatBackend: mockCreateTeamChatBackend,
}));

vi.mock('@/renderer/pages/organization/store/useOrgStore', () => ({
  addOrgConversationImperative: mockAddConv,
  clearOrgConversationCacheImperative: mockClearCache,
  enqueueOrgTaskImperative: mockEnqueueTask,
  getOrgStoreSnapshot: mockGetSnapshot,
  setOrgNodeStatus: vi.fn(),
  touchNodeActivity: vi.fn(),
  updateOrgCronJobImperative: mockUpdateCronJob,
}));

import {
  dispatchFreshTeamRun,
  dispatchOrgTaskFresh,
  resetAutoRunnerForTests,
  runOrgAutomationTick,
  triggerReadyDependentTasks,
} from '@/renderer/pages/organization/store/orgTaskAutoRunner';

describe('orgTaskAutoRunner', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetAutoRunnerForTests();
    (window as unknown as { electronAPI?: Record<string, unknown> }).electronAPI = {
      orgTasksList: mockOrgTasksList,
      orgTasksUpdate: mockOrgTasksUpdate,
    };
    mockGetSnapshot.mockReturnValue({
      hierarchy: {
        rootCeo: { id: 'root-ceo', ceoAgent: { id: 'ceo-1' }, workspacePath: '/org' },
        departments: [
          {
            id: 'dept-media',
            name: 'Media',
            workspacePath: '/org/media',
            departmentCeoAgent: { id: 'dept-head-1' },
            teams: [
              {
                id: 'team-yt',
                departmentId: 'dept-media',
                name: 'YouTube Team',
                backendTeamId: 'bt-source',
                teamLeadAgent: { id: 'lead-yt' },
                specialistMembers: [],
              },
            ],
          },
        ],
      },
      projects: [
        {
          id: 'proj-yt',
          name: 'YouTube Channel',
          departmentId: 'dept-media',
          teamIds: ['team-yt'],
          backendTeamId: 'bt-source',
          workspacePath: '/org/media/yt',
          status: 'active',
        },
      ],
      cronJobs: [],
      autoApprovePermissions: 'off',
    });
  });

  it('creates a brand-new backend team session with zero cached context for fresh runs', async () => {
    mockCreateTeamChatBackend.mockResolvedValue('bt-fresh-123');
    mockOrgTasksUpdate.mockResolvedValue({});
    mockSendMessage.mockResolvedValue({});

    const freshId = await dispatchFreshTeamRun({
      sourceBackendTeamId: 'bt-source',
      departmentId: 'dept-media',
      projectId: 'proj-yt',
      teamId: 'team-yt',
      title: 'Weekly YouTube Upload',
      directive: 'Create and post weekly video\n\n[org-task:task-yt-1]',
      orgTaskId: 'task-yt-1',
    });

    expect(freshId).toBe('bt-fresh-123');
    expect(mockAddConv).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'team-chat-bt-fresh-123',
        backendTeamId: 'bt-fresh-123',
        mode: 'organization',
      })
    );
    expect(mockSendMessage).toHaveBeenCalledWith({
      team_id: 'bt-fresh-123',
      input: 'Create and post weekly video\n\n[org-task:task-yt-1]',
    });
  });

  it('propagates failure when creating a fresh team backend fails', async () => {
    mockCreateTeamChatBackend.mockRejectedValue(new Error('Backend offline'));

    await expect(
      dispatchFreshTeamRun({
        sourceBackendTeamId: 'bt-source',
        departmentId: 'dept-media',
        title: 'Weekly YouTube Upload',
        directive: 'Run task',
      })
    ).rejects.toThrow('Backend offline');
    expect(mockSendMessage).not.toHaveBeenCalled();
  });

  it('automatically enqueues Task 2 fresh when Task 1 completes', async () => {
    mockOrgTasksList.mockResolvedValue({
      tasks: [
        {
          id: 'task-1',
          title: 'Script & Generate Video',
          status: 'completed',
          dependsOnTaskIds: [],
          deliverables: [],
          createdAt: 1,
          updatedAt: 2,
          completionHistoryKnown: true,
        },
        {
          id: 'task-2',
          title: 'Upload & Post to YouTube',
          description: 'Publish with metadata',
          status: 'planned',
          projectId: 'proj-yt',
          departmentId: 'dept-media',
          dependsOnTaskIds: ['task-1'],
          deliverables: [],
          createdAt: 1,
          updatedAt: 2,
          completionHistoryKnown: true,
        },
      ],
    });

    const triggered = await triggerReadyDependentTasks('task-1');
    expect(triggered).toEqual(['task-2']);
    expect(mockEnqueueTask).toHaveBeenCalledWith(
      expect.objectContaining({
        orgTaskId: 'task-2',
        projectId: 'proj-yt',
        freshSession: true,
      })
    );
  });

  it('handles orgTasks.list errors safely without throwing', async () => {
    mockOrgTasksList.mockRejectedValue(new Error('DB busy'));
    const triggered = await triggerReadyDependentTasks('task-1');
    expect(triggered).toEqual([]);
    expect(mockEnqueueTask).not.toHaveBeenCalled();
  });

  it('triggers due weekly cron jobs and recurring OrgTasks during automation tick', async () => {
    const now = new Date(2026, 11, 7, 9, 5, 0, 0).getTime(); // Mon 09:05
    mockGetSnapshot.mockReturnValue({
      hierarchy: { rootCeo: { id: 'root-ceo', ceoAgent: { id: 'ceo-1' } }, departments: [] },
      projects: [],
      cronJobs: [
        {
          id: 'cron-yt-weekly',
          departmentId: 'dept-media',
          projectId: 'proj-yt',
          teamId: 'team-yt',
          name: 'Weekly YT',
          cronExpression: '0 9 * * MON',
          taskDirective: 'Create and post weekly video',
          enabled: true,
          freshSession: true,
          nextRunAt: now - 60_000,
        },
      ],
    });
    mockOrgTasksList.mockResolvedValue({
      tasks: [
        {
          id: 'rec-task-2',
          title: 'Weekly Analytics Report',
          status: 'planned',
          projectId: 'proj-yt',
          departmentId: 'dept-media',
          recurrenceParentId: 'rec-task-1',
          dueDate: '2026-12-07',
          dependsOnTaskIds: [],
          deliverables: [],
          createdAt: 1,
          updatedAt: 2,
          completionHistoryKnown: true,
        },
      ],
    });

    const result = await runOrgAutomationTick(now);
    expect(result.triggeredCronJobIds).toEqual(['cron-yt-weekly']);
    expect(result.triggeredOrgTaskIds).toEqual(['rec-task-2']);
    expect(mockUpdateCronJob).toHaveBeenCalledWith('cron-yt-weekly', expect.objectContaining({ lastRunAt: now }));
    expect(mockEnqueueTask).toHaveBeenCalledTimes(2);
  });

  it('skips dispatchOrgTaskFresh if task is no longer planned', async () => {
    mockOrgTasksGet.mockResolvedValue({
      id: 'task-done',
      status: 'completed',
      dependsOnTaskIds: [],
    });

    await dispatchOrgTaskFresh('task-done');
    expect(mockCreateTeamChatBackend).not.toHaveBeenCalled();
  });
});
