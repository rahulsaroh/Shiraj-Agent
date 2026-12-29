/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import React from 'react';
import type { IProvider } from '@/common/config/storage';
import type { Assistant } from '@/common/types/agent/assistantTypes';
import type { OrgHierarchy, OrgProject } from '@/types/organization';
import { createProjectBackendTeam, pickLeadAssistant } from '@/renderer/pages/organization/store/orgBackendTeam';

const testProvider: IProvider = {
  id: 'custom-ollama',
  platform: 'ollama',
  name: 'Test Ollama',
  base_url: 'http://127.0.0.1:11434',
  api_key: '',
  models: ['custom-llama-3', 'qwen2.5-coder:32b'],
};

vi.mock('@/common', () => ({
  ipcBridge: {
    org: {
      saveData: vi.fn(async () => undefined),
      loadData: vi.fn(async () => null),
      getMembers: vi.fn(async () => []),
      getProjects: vi.fn(async () => []),
      saveProjects: vi.fn(async () => true),
      getMasterRoot: vi.fn(async () => '/root'),
      assertWithinScope: vi.fn(async (p: string) => ({ allowed: true, resolved: p })),
      grantWorkspaceFolder: vi.fn(async (path: string) => ({ valid: true, resolvedPath: path })),
    },
    assistants: {
      list: { invoke: vi.fn(async () => []) },
      get: { invoke: vi.fn(async () => null) },
    },
    team: {
      create: { invoke: vi.fn(async () => ({ id: 'backend-team-1' })) },
      get: { invoke: vi.fn(async () => null) },
    },
    conversation: {
      update: { invoke: vi.fn(async () => true) },
    },
    mode: {
      listProviders: { invoke: vi.fn(async () => []) },
    },
  },
}));

vi.mock('@/renderer/services/i18n', () => ({
  default: {
    t: (key: string, opts?: Record<string, unknown>) => (opts?.defaultValue as string) || key,
  },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, opts?: Record<string, unknown>) => (opts?.defaultValue as string) || key }),
}));

vi.mock('@/renderer/components/knowledge', () => ({
  KnowledgeChip: () => null,
  MemberKnowledgePanel: () => null,
}));

vi.mock('@/renderer/hooks/agent/useModelProviderList', () => ({
  useModelProviderList: () => ({ providers: [], getAvailableModels: () => [], formatModelLabel: undefined }),
}));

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
      workspacePath: '/root/eng',
      status: 'idle',
      lastActiveAt: 1,
      linkedProjects: [],
      departmentCeoAgent: {
        id: 'agent-dept-1',
        canonicalAgentId: 'canon-dept-1',
        name: 'Head 1',
        title: 'Department Head',
        role: 'department_head',
        assignedTeamIds: [],
        status: 'idle',
        lastActiveAt: 1,
      },
      teams: [],
    },
    {
      id: 'dept-2',
      name: 'Design',
      parentDepartmentId: 'root-ceo',
      workspacePath: '/root/design',
      status: 'idle',
      lastActiveAt: 1,
      linkedProjects: [],
      departmentCeoAgent: {
        id: 'agent-dept-2',
        canonicalAgentId: 'canon-dept-2',
        name: 'Head 2',
        title: 'Department Head',
        role: 'department_head',
        assignedTeamIds: [],
        status: 'idle',
        lastActiveAt: 1,
      },
      teams: [],
    },
    {
      id: 'dept-3',
      name: 'Marketing',
      parentDepartmentId: 'root-ceo',
      workspacePath: '/root/marketing',
      status: 'idle',
      lastActiveAt: 1,
      linkedProjects: [],
      departmentCeoAgent: {
        id: 'agent-dept-3',
        canonicalAgentId: 'canon-dept-3',
        name: 'Head 3',
        title: 'Department Head',
        role: 'department_head',
        assignedTeamIds: [],
        status: 'idle',
        lastActiveAt: 1,
      },
      teams: [],
    },
  ],
  lastUpdated: 1,
});

describe('useOrgStore: reorderDepartments, reorderProjects and custom model integration', () => {
  beforeEach(async () => {
    localStorage.clear();
    const { setOrgStoreSnapshot } = await import('@/renderer/pages/organization/store/useOrgStore');
    setOrgStoreSnapshot({
      hierarchy: makeHierarchy(),
      projects: [
        {
          id: 'proj-1',
          name: 'Alpha',
          departmentId: 'dept-1',
          teamIds: [],
          status: 'active',
          model: { providerId: 'custom-provider', modelId: 'custom-llama-3', modelName: 'Custom Llama 3' },
        },
        {
          id: 'proj-2',
          name: 'Beta',
          departmentId: 'dept-1',
          teamIds: [],
          status: 'active',
        },
        {
          id: 'proj-3',
          name: 'Gamma',
          departmentId: 'dept-1',
          teamIds: [],
          status: 'active',
        },
      ],
      conversations: [],
      selectedConversationId: null,
      selectedProjectId: null,
      selectedDepartmentId: null,
    });
  });

  it('offers enabled CLI assistants in the project model dropdown and saves the chosen assistant', async () => {
    const { ipcBridge } = await import('@/common');
    const { getOrgStoreSnapshot } = await import('@/renderer/pages/organization/store/useOrgStore');
    const { OrgEntityEditModal } = await import('@/renderer/pages/organization/components/OrgEntityEditModal');
    const assistants = ['codex', 'claude', 'gemini'].map(
      (backend) =>
        ({
          id: `bare:${backend}`,
          name: backend,
          source: 'generated',
          enabled: true,
          team_selectable: true,
          agent: { type: 'acp', source: 'builtin', acp_backend: backend },
        }) as Assistant
    );
    vi.mocked(ipcBridge.assistants.list.invoke).mockResolvedValueOnce(assistants);
    const project = getOrgStoreSnapshot().projects[0];
    render(
      React.createElement(OrgEntityEditModal, { visible: true, entity: 'project', data: project, onClose: vi.fn() })
    );
    fireEvent.click(await screen.findByText('Custom Model: custom-llama-3'));
    fireEvent.mouseEnter(await screen.findByRole('button', { name: 'team.organization.switchCli' }));
    const codex = await screen.findByText('codex (codex)');
    expect(screen.getByText('claude (claude)')).toBeTruthy();
    expect(screen.getByText('gemini (gemini)')).toBeTruthy();
    fireEvent.click(codex);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(getOrgStoreSnapshot().projects[0].leadAssistantId).toBe('bare:codex'));
  }, 30_000);

  it('reorders departments correctly when dragging up or down', async () => {
    const { useOrgStore } = await import('@/renderer/pages/organization/store/useOrgStore');
    const { result } = renderHook(() => useOrgStore());

    expect(result.current.hierarchy.departments.map((d) => d.id)).toEqual(['dept-1', 'dept-2', 'dept-3']);

    // Move dept-3 to index 0 (drag up)
    act(() => {
      result.current.reorderDepartments(2, 0);
    });

    expect(result.current.hierarchy.departments.map((d) => d.id)).toEqual(['dept-3', 'dept-1', 'dept-2']);

    // Move index 0 to index 2 (drag down)
    act(() => {
      result.current.reorderDepartments(0, 2);
    });

    expect(result.current.hierarchy.departments.map((d) => d.id)).toEqual(['dept-1', 'dept-2', 'dept-3']);
  });

  it('reorders projects correctly by project ids', async () => {
    const { useOrgStore } = await import('@/renderer/pages/organization/store/useOrgStore');
    const { result } = renderHook(() => useOrgStore());

    expect(result.current.projects.map((p) => p.id)).toEqual(['proj-1', 'proj-2', 'proj-3']);

    // Move proj-3 to position of proj-1
    act(() => {
      result.current.reorderProjects('proj-3', 'proj-1');
    });

    expect(result.current.projects.map((p) => p.id)).toEqual(['proj-3', 'proj-1', 'proj-2']);
  });

  it('starts a fresh project team session with its saved leader and model', async () => {
    const { ipcBridge } = await import('@/common');
    const { useOrgStore, setOrgStoreSnapshot } = await import('@/renderer/pages/organization/store/useOrgStore');
    vi.mocked(ipcBridge.assistants.list.invoke).mockResolvedValueOnce([
      {
        id: 'codex',
        name: 'Codex',
        enabled: true,
        team_selectable: true,
        agent: { type: 'acp', source: 'builtin', acp_backend: 'codex' },
      } as Assistant,
    ]);
    setOrgStoreSnapshot({
      activeScope: 'organization',
      projects: [
        {
          id: 'proj-1',
          name: 'Alpha',
          departmentId: 'dept-1',
          teamIds: [],
          status: 'active',
          backendTeamId: 'previous',
          workspacePath: '/root/alpha',
          cliDefaults: {
            leaderAssistantId: 'codex',
            leaderBackend: 'codex',
            leaderModel: 'codex-model',
          },
        },
      ],
    });
    vi.mocked(ipcBridge.team.get.invoke).mockImplementation(async ({ id }: { id: string }) => {
      if (id === 'previous' || id === 'backend-team-1') {
        return {
          id,
          name: 'Alpha',
          workspace: '/root/alpha',
          assistants: [{ role: 'leader', assistant_id: 'codex', assistant_name: 'Project Lead', model: 'codex-model' }],
        } as Awaited<ReturnType<typeof ipcBridge.team.get.invoke>>;
      }
      return null as unknown as Awaited<ReturnType<typeof ipcBridge.team.get.invoke>>;
    });
    const { result } = renderHook(() => useOrgStore());
    act(() => {
      result.current.openChat({ type: 'project_head', id: 'proj-1', createNew: true });
    });
    await waitFor(() => expect(result.current.selectedConversationId).toBe('project-team-chat-backend-team-1'));
    expect(ipcBridge.team.create.invoke).toHaveBeenCalledWith(
      expect.objectContaining({
        workspace: '/root/alpha',
        agents: [expect.objectContaining({ role: 'leader', assistant_id: 'codex', model: 'codex-model' })],
      })
    );
    expect(result.current.conversations[0]).toMatchObject({
      projectId: 'proj-1',
      backendTeamId: 'backend-team-1',
      messages: [],
    });
  });

  it('creates new project backend team chat when openChat createNew is called', async () => {
    const { useOrgStore } = await import('@/renderer/pages/organization/store/useOrgStore');
    const { ipcBridge } = await import('@/common');
    vi.mocked(ipcBridge.mode.listProviders.invoke).mockResolvedValueOnce([testProvider]);
    vi.mocked(ipcBridge.assistants.list.invoke).mockResolvedValueOnce([
      {
        id: 'ast-aionrs',
        name: 'Aion CLI',
        enabled: true,
        team_selectable: true,
        agent: { type: 'aionrs', source: 'builtin' },
      } as any,
    ]);
    const { result } = renderHook(() => useOrgStore());

    let res: { ok: boolean; error?: string } = { ok: false };
    act(() => {
      res = result.current.openChat({ type: 'project_head', id: 'proj-1', createNew: true });
    });

    expect(res.ok).toBe(true);
    await waitFor(() => expect(result.current.selectedConversationId).toBeTruthy());

    const createdConv = result.current.conversations.find((c) => c.id === result.current.selectedConversationId);
    expect(createdConv).toBeDefined();
    expect(createdConv?.projectId).toBe('proj-1');
    expect(createdConv?.backendTeamId).toBe('backend-team-1');
    expect(ipcBridge.team.create.invoke).toHaveBeenCalledWith(
      expect.objectContaining({
        agents: [expect.objectContaining({ role: 'leader', model: 'custom-llama-3' })],
      })
    );
  });

  it('createProjectBackendTeam respects preferredModel and preferredAssistantId', async () => {
    const { ipcBridge } = await import('@/common');
    vi.mocked(ipcBridge.mode.listProviders.invoke).mockResolvedValueOnce([testProvider]);
    vi.mocked(ipcBridge.assistants.list.invoke).mockResolvedValue([
      {
        id: 'ast-aionrs',
        name: 'Aion CLI',
        enabled: true,
        team_selectable: true,
        agent: { type: 'aionrs', source: 'builtin' },
      } as any,
      {
        id: 'ast-claude',
        name: 'Claude Cowork',
        enabled: true,
        team_selectable: true,
        agent: { type: 'claude', source: 'builtin' },
      } as any,
    ]);

    const lead = await pickLeadAssistant();
    // With updated pickLeadAssistant, Aion CLI (which supports custom models) is preferred over Claude
    expect(lead.id).toBe('ast-aionrs');

    await createProjectBackendTeam({
      name: 'Custom Project',
      workspacePath: '/root/eng/custom',
      preferredAssistantId: 'ast-aionrs',
      preferredModel: {
        providerId: 'custom-ollama',
        modelId: 'qwen2.5-coder:32b',
        modelName: 'Qwen 2.5 Coder',
      },
    });

    expect(ipcBridge.team.create.invoke).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Custom Project',
        workspace: '/root/eng/custom',
        agents: [
          expect.objectContaining({
            role: 'leader',
            assistant_id: 'ast-aionrs',
            model: 'qwen2.5-coder:32b',
          }),
        ],
      })
    );
  });

  it('addDepartment creates department without auto-adding general project or team', async () => {
    const { useOrgStore, setOrgStoreSnapshot } = await import('@/renderer/pages/organization/store/useOrgStore');
    const { createDepartmentShell } = await import('@/renderer/pages/organization/utils/orgCoherence');

    setOrgStoreSnapshot({
      hierarchy: makeHierarchy(),
      projects: [],
      conversations: [],
    });

    const { result } = renderHook(() => useOrgStore());
    await act(async () => {
      await result.current.addDepartment(createDepartmentShell('Legal'));
    });

    const legalDept = result.current.hierarchy.departments.find((d) => d.name === 'Legal');
    expect(legalDept).toBeDefined();
    expect(legalDept!.teams).toEqual([]);

    const generalProject = result.current.projects.find((p) => p.departmentId === legalDept!.id);
    expect(generalProject).toBeUndefined();
  });
});
