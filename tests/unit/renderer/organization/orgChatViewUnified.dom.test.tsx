/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { createAsyncEventQueue } from '@/common/utils';
import type { IResponseMessage } from '@/common/adapter/ipcBridge';
import type { AgentTurnEvent } from '@/renderer/pages/organization/utils/agentTurn';
import { TASK_BREAKDOWN_MARKER } from '@/common/chat/slash/antigravityCommands';
import type {
  OrgAgentMember,
  OrgConversation,
  OrgCreatedEntityRef,
  OrgDepartmentNode,
  OrgHierarchy,
  OrgProject,
  OrgTeamNode,
} from '@/types/organization';

const { readTurnMock, onOrgEventMock } = vi.hoisted(() => ({
  readTurnMock: vi.fn(),
  onOrgEventMock: vi.fn(
    (_listener: (event: { type: string; payload: Record<string, unknown>; seq?: number }) => void) => () => {}
  ),
}));

const { runAgentTurnMock, useRuntimeViewMock, onResponseStreamMock } = vi.hoisted(() => ({
  runAgentTurnMock: vi.fn(),
  useRuntimeViewMock: vi.fn(),
  onResponseStreamMock: vi.fn(() => () => {}),
}));

vi.mock('@/renderer/pages/conversation/runtime/useConversationRuntimeView', () => ({
  useConversationRuntimeView: useRuntimeViewMock,
}));

let storeState: Record<string, unknown>;
const projectAssistants = vi.hoisted(() => vi.fn((): unknown[] => []));
vi.mock('@/renderer/pages/conversation/hooks/useConversationAssistants', () => ({
  useConversationAssistants: () => ({ presetAssistants: projectAssistants() }),
}));

vi.mock('@/renderer/pages/organization/store/useOrgTasksStore', () => ({
  refreshAllOrgTasks: vi.fn(),
  useOrgTasksStore: () => ({
    allTasks: [
      { id: 'linked', title: 'Review timeline', conversationId: 'conv-proj-1', status: 'planned' },
      { id: 'other', title: 'Unrelated task', conversationId: 'other-thread', status: 'planned' },
    ],
  }),
}));

vi.mock('@renderer/pages/team/hooks/useTeamList', () => ({
  useTeamList: (scope: string) => ({
    teams: scope === 'organization' ? [{ id: 'org-team', name: 'Techie Guy', assistants: [] }] : [],
    isLoading: false,
  }),
}));

vi.mock('@/renderer/components/TeamConfigModal', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/renderer/components/TeamConfigModal')>()),
  TeamPageConfigModal: ({ team }: { team: { id: string } }) => <div>{team.id}</div>,
}));

vi.mock('@/renderer/pages/organization/store/useOrgStore', () => ({
  useOrgStore: () => storeState,
  getOrgStoreSnapshot: () => storeState,
  flushPendingConversations: vi.fn(async () => true),
}));

vi.mock('@/renderer/pages/organization/utils/agentTurn', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/renderer/pages/organization/utils/agentTurn')>();
  return { ...actual, runAgentTurn: runAgentTurnMock };
});

vi.mock('@/renderer/hooks/agent/useModelProviderList', () => ({
  useModelProviderList: () => ({
    providers: [{ id: 'p1' }],
    getAvailableModels: () => ['model-lead'],
    formatModelLabel: (_provider: unknown, model: string) => model,
  }),
}));

vi.mock('@/renderer/pages/organization/components/OrgModelSelector', () => ({
  OrgCliSelector: ({
    disabled,
    onSelectAssistant,
  }: {
    disabled?: boolean;
    onSelectAssistant: (id: string) => void;
  }) => (
    <button disabled={disabled} onClick={() => onSelectAssistant('codex')}>
      Choose Codex
    </button>
  ),
  OrgModelSelector: ({
    currentModel,
    onSelectModel,
  }: {
    currentModel?: { modelName?: string; modelId?: string };
    onSelectModel?: (m: any) => void;
  }) => (
    <span
      data-testid='org-model-selector'
      onClick={() => onSelectModel?.({ providerId: 'openai', modelId: 'gpt-4o', modelName: 'GPT-4o' })}
    >
      {currentModel?.modelName || currentModel?.modelId || 'No model'}
    </span>
  ),
}));

vi.mock('@/renderer/pages/organization/components/OrgMasterFolderModal', () => ({
  OrgMasterFolderModal: () => null,
}));

vi.mock('@arco-design/web-react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@arco-design/web-react')>();
  return {
    ...actual,
    Message: {
      success: vi.fn(),
      error: vi.fn(),
      info: vi.fn(),
      warning: vi.fn(),
      useMessage: () => [{ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }, null],
    },
  };
});

const { openFolderWithMock, convUpdateMock } = vi.hoisted(() => ({
  openFolderWithMock: vi.fn(async () => undefined),
  convUpdateMock: vi.fn(async () => true),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    shell: { openFolderWith: { invoke: openFolderWithMock } },
    org: {
      saveData: vi.fn(async () => undefined),
      loadData: vi.fn(async () => null),
      onOrgEvent: onOrgEventMock,
      readTurn: readTurnMock,
      decideDirectivePermission: vi.fn(async () => true),
    },
    conversation: {
      responseStream: { on: onResponseStreamMock },
      stop: { invoke: vi.fn(async () => undefined) },
      update: { invoke: convUpdateMock },
    },
  },
}));

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({
    i18n: { language: 'en-US' },
    t: (key: string, options?: { defaultValue?: string; model?: string }) =>
      options?.defaultValue?.replace('{{model}}', options.model ?? '{{model}}') ?? key,
  }),
}));

import { OrgParallelTeamModal } from '@/renderer/pages/organization/components/teamChat/OrgParallelTeamModal';
import { PaneActions, PaneHeaderProvider, PaneTitle } from '@renderer/pages/team/components/UnifiedTeamHeader';
import { OrgChatView } from '@/renderer/pages/organization/components/OrgChatView';
import { OrgMessageContent } from '@/renderer/pages/organization/components/teamChat/OrgMessageContent';
import { PasteService } from '@/renderer/services/PasteService';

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
      model: { providerId: 'p1', modelId: 'model-ceo', modelName: 'CEO Model' },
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
            model: { providerId: 'p1', modelId: 'model-lead', modelName: 'Lead Model' },
          },
          specialistMembers: [],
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
  teamIds: [],
  status: 'active',
  workspacePath: '/proj-one',
  path: '/proj-one',
});

const makeConversation = (messages: OrgConversation['messages'] = []): OrgConversation => ({
  id: 'conv-proj-1',
  title: 'Project One - Chat',
  type: 'team_execution',
  projectId: 'proj-1',
  departmentId: 'dept-1',
  teamId: 'team-1',
  sourceNodeId: 'team-1',
  targetNodeId: 'team-1',
  targetAgentId: 'agent-lead',
  targetRole: 'team_lead',
  targetAgentName: 'Lead',
  timestamp: 1,
  summary: '',
  messages,
});

const makeAgent = (id: string, name: string, role: string, extra: Partial<OrgAgentMember> = {}): OrgAgentMember => ({
  id,
  canonicalAgentId: `canon-${id}`,
  name,
  title: name,
  role,
  assignedTeamIds: [],
  lastActiveAt: 1,
  status: 'idle',
  ...extra,
});

const makeCeoConversation = (messages: OrgConversation['messages'] = []): OrgConversation => ({
  id: 'conv-ceo-1',
  title: 'CEO chat',
  type: 'ceo_directive',
  sourceNodeId: 'root-ceo',
  targetNodeId: 'root-ceo',
  timestamp: 1,
  summary: '',
  messages,
});

const renderView = () =>
  render(
    <MemoryRouter>
      <OrgChatView />
    </MemoryRouter>
  );

const sendPrompt = async (text: string) => {
  fireEvent.change(screen.getByPlaceholderText(/^(Tell your Root CEO|Message |Direct Root CEO)/i), {
    target: { value: text },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
};

describe('OrgChatView unified agent turn', () => {
  beforeEach(() => {
    useRuntimeViewMock.mockReset().mockReturnValue({ isProcessing: false });
    projectAssistants.mockReset();
    runAgentTurnMock.mockReset();
    readTurnMock.mockReset().mockResolvedValue(null);
    onOrgEventMock.mockClear();
    openFolderWithMock.mockClear();
    runAgentTurnMock.mockImplementation(() => ({
      events: (async function* () {
        yield { type: 'text-delta', data: { text: 'Project reply' } };
        yield { type: 'done', data: { finalSynthesis: 'Project reply' } };
      })(),
      cancel: vi.fn(),
    }));

    storeState = {
      hierarchy: makeHierarchy(),
      projects: [makeProject()],
      conversations: [makeConversation()],
      selectedConversationId: 'conv-proj-1',
      setSelectedConversationId: vi.fn(),
      setOrgViewMode: vi.fn(),
      setSelectedDepartment: vi.fn(),
      setSelectedTeam: vi.fn(),
      setSelectedProject: vi.fn(),
      addOrgConversation: vi.fn(),
      setConversationWorking: vi.fn(),
      addDepartment: vi.fn(),
      addSubTeam: vi.fn(),
      addOrgProject: vi.fn(),
      addTeamMember: vi.fn(),
      updateNodeStatus: vi.fn(),
      updateAgentModel: vi.fn(),
      updateRootCeo: vi.fn(),
      openChatError: null,
      clearOpenChatError: vi.fn(),
    };
  });

  it('reconnects by saved run key after reload without a backend conversation or a second send', async () => {
    const chat = makeCeoConversation([
      { role: 'user', id: 'question', sender: 'User', timestamp: 1, content: 'check', mainRunKey: 'pending' },
    ]);
    storeState.conversations = [chat];
    storeState.selectedConversationId = chat.id;
    const frame = (command: string) => ({
      type: 'tool_call',
      msg_id: command,
      conversation_id: 'new',
      data: { call_id: command, name: 'exec_command', args: { command }, status: 'running' },
    });
    readTurnMock
      .mockResolvedValueOnce({
        status: 'running',
        seq: 2,
        tools: [frame('git status')],
        thought: 'Inspecting files',
        content: 'Partial answer',
      })
      .mockResolvedValueOnce({
        status: 'completed',
        completedAt: 20,
        summary: 'Recovered answer',
        conversationId: 'new',
      });
    renderView();
    const emit = (event: Parameters<Parameters<typeof onOrgEventMock>[0]>[0]) => {
      for (const [listener] of onOrgEventMock.mock.calls) listener(event);
    };
    emit({
      type: 'org.directiveActivity',
      seq: 2,
      payload: { runId: 'run-pending', phase: 'responding', text: 'already included' },
    });
    emit({
      type: 'org.directiveActivity',
      seq: 3,
      payload: { runId: 'run-pending', phase: 'tool', toolFrame: frame('git branch') },
    });
    const activity = await screen.findByRole('region', { name: 'Used tools' });
    expect(within(activity).getByText('git branch')).toBeVisible();
    expect(readTurnMock).toHaveBeenCalledWith('run-pending');
    expect(within(activity).getByText('git status')).toBeVisible();
    expect(within(activity).getByText(/Inspecting files/)).toBeVisible();
    expect(activity).not.toContainElement(screen.getByText('Partial answer'));
    act(() => {
      emit({
        type: 'org.directiveActivity',
        payload: { runId: 'run-other', phase: 'tool', toolFrame: frame('other command') },
      });
      emit({
        type: 'org.directiveActivity',
        payload: { runId: 'run-pending', phase: 'tool', toolFrame: frame('git diff') },
      });
    });
    expect(within(activity).getByText('git diff')).toBeVisible();
    expect(screen.queryByText('other command')).toBeNull();
    await act(async () => {
      emit({ type: 'org.directiveEnded', payload: { runId: 'run-pending' } });
    });
    expect(screen.queryByText('Partial answer')).toBeNull();
    expect(storeState.addOrgConversation).toHaveBeenCalledWith(
      expect.objectContaining({
        backendConversationId: 'new',
        messages: [chat.messages[0], expect.objectContaining({ role: 'assistant', content: 'Recovered answer' })],
      })
    );
    expect(runAgentTurnMock).not.toHaveBeenCalled();
  });

  it('recovers a completed answer when the renderer missed the entire end of the turn', async () => {
    const chat = makeCeoConversation([
      { role: 'user', id: 'question', sender: 'User', timestamp: 1, content: 'check', mainRunKey: 'finished' },
    ]);
    storeState.conversations = [chat];
    storeState.selectedConversationId = chat.id;
    readTurnMock.mockResolvedValueOnce({
      status: 'completed',
      completedAt: 20,
      summary: 'Saved answer',
      conversationId: 'saved-backend',
    });
    renderView();
    await waitFor(() => expect(storeState.addOrgConversation).toHaveBeenCalledTimes(1));
    expect(storeState.addOrgConversation).toHaveBeenCalledWith(
      expect.objectContaining({
        backendConversationId: 'saved-backend',
        messages: [chat.messages[0], expect.objectContaining({ content: 'Saved answer' })],
      })
    );
    expect(runAgentTurnMock).not.toHaveBeenCalled();
    expect(screen.queryByRole('region', { name: 'Used tools' })).toBeNull();
  });

  it('shows live CEO commands for a backend turn without a local turn', () => {
    storeState.conversations = [{ ...makeCeoConversation(), backendConversationId: 'backend-ceo' }];
    storeState.selectedConversationId = 'conv-ceo-1';
    useRuntimeViewMock.mockImplementation((id: string) => ({ isProcessing: id === 'backend-ceo' }));

    renderView();

    expect(screen.getByText('Thinking...')).toBeInTheDocument();
    const activity = screen.getByRole('region', { name: 'Used tools' });
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
    const [receiveFrame] = onResponseStreamMock.mock.lastCall as unknown as [(frame: IResponseMessage) => void];
    act(() =>
      receiveFrame({
        type: 'tool_call',
        msg_id: 'tool-message',
        conversation_id: 'backend-ceo',
        data: {
          call_id: 'shell-1',
          name: 'exec_command',
          description: 'Check workspace',
          args: { command: 'git status --short' },
          status: 'running',
        },
      })
    );
    expect(within(activity).getByText('git status --short')).toBeVisible();
  });

  it('keeps the project header, chat creation and permissions available when the project has a roster', async () => {
    storeState.projects = [{ ...makeProject(), name: 'Lead', memberIds: ['agent-lead', 'agent-specialist'] }];
    storeState.members = [makeAgent('agent-specialist', 'Architect', 'specialist')];
    const setAutoApprovePermissions = vi.fn();
    const openProjectTeamChat = vi.fn(async () => 'backend-team-1');
    storeState.setAutoApprovePermissions = setAutoApprovePermissions;
    storeState.openProjectTeamChat = openProjectTeamChat;
    renderView();

    expect(screen.getByRole('heading', { name: 'Lead' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Lead' })).toHaveTextContent('Lead');
    expect(screen.getByRole('button', { name: 'History' })).toBeInTheDocument();
    expect(screen.queryByText(/All Teammates/)).not.toBeInTheDocument();
    expect(screen.queryByText('Parallel')).not.toBeInTheDocument();

    const permissions = screen.getByRole('button', { name: 'Auto-approve agent tool permissions' });
    fireEvent.click(permissions);
    fireEvent.click(await screen.findByText('Read-only tools only'));
    expect(setAutoApprovePermissions).toHaveBeenCalledWith('read_only');

    fireEvent.click(screen.getByRole('button', { name: 'New Project Chat' }));
    expect(openProjectTeamChat).toHaveBeenCalledWith('proj-1', true, undefined, undefined);
  });

  it('opens the real CLI menu and clears a pinned assistant when choosing Agent default', async () => {
    const { OrgCliSelector } = await vi.importActual<
      typeof import('@/renderer/pages/organization/components/OrgModelSelector')
    >('@/renderer/pages/organization/components/OrgModelSelector');
    const onSelectAssistant = vi.fn();
    render(<OrgCliSelector currentAssistantId='codex' onSelectAssistant={onSelectAssistant} />);

    fireEvent.click(screen.getByRole('button', { name: 'team.organization.switchCli' }));
    fireEvent.click(await screen.findByText('team.organization.defaultCli'));

    expect(onSelectAssistant).toHaveBeenCalledWith(undefined);
  });

  it('offers only the pinned CLI models and selects a native model without a provider', async () => {
    const { OrgModelSelector } = await vi.importActual<
      typeof import('@/renderer/pages/organization/components/OrgModelSelector')
    >('@/renderer/pages/organization/components/OrgModelSelector');
    const onSelectModel = vi.fn();
    render(
      <OrgModelSelector runtimeModels={[{ id: 'codex-model', label: 'Codex model' }]} onSelectModel={onSelectModel} />
    );
    fireEvent.click(screen.getByRole('button', { name: 'common.defaultModel' }));
    const model = await screen.findByText('Codex model');
    expect(screen.queryByText('model-lead')).not.toBeInTheDocument();
    fireEvent.click(model);
    expect(onSelectModel).toHaveBeenCalledWith({ modelId: 'codex-model', modelName: 'Codex model' });
  });

  it('opens the selected model’s thinking levels and commits the model and level together', async () => {
    const { OrgModelSelector } = await vi.importActual<
      typeof import('@/renderer/pages/organization/components/OrgModelSelector')
    >('@/renderer/pages/organization/components/OrgModelSelector');
    const onSelectThoughtLevel = vi.fn();
    const onSelectModel = vi.fn();
    render(
      <OrgModelSelector
        runtimeModels={[
          { id: 'codex-model', label: 'Codex model' },
          { id: 'codex-alt', label: 'Codex alternative' },
        ]}
        currentModel={{ modelId: 'codex-model' }}
        onSelectModel={onSelectModel}
        thoughtLevel={{
          id: 'reasoning_effort',
          category: 'thought_level',
          currentValue: 'medium',
          options: [
            { value: 'medium', label: 'Medium' },
            { value: 'high', label: 'High' },
          ],
        }}
        onSelectThoughtLevel={onSelectThoughtLevel}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Codex model · Medium' }));
    expect(screen.queryByText('High')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Codex alternative'));
    expect(onSelectModel).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByText('High'));
    expect(onSelectThoughtLevel).toHaveBeenCalledWith('high', { modelId: 'codex-alt', modelName: 'Codex alternative' });
  });

  it('centers the Workplace welcome and composer for an empty project without a team', () => {
    projectAssistants.mockReturnValue([
      { id: 'codex', name: 'Codex CLI', enabled: true, source: 'generated', agent: { type: 'acp' }, models: [] },
    ]);
    renderView();
    fireEvent.click(screen.getByTestId('preset-pill-codex'));
    expect(storeState.addOrgConversation).toHaveBeenCalledWith(
      expect.objectContaining({ assistantId: 'codex', messages: [] })
    );
    expect(screen.getByText('conversation.welcome.title')).toBeInTheDocument();
    expect(screen.queryByText('Suggested Topics')).not.toBeInTheDocument();
    expect(screen.getByTestId('org-model-selector')).toBeInTheDocument();
  });

  it.each(['save', 'launch'])(
    'restores each saved CLI and model when choosing %s with another active CLI',
    async (action) => {
      projectAssistants.mockReturnValue(
        ['antigravity', 'codex'].map((id) => ({
          id,
          name: id,
          source: 'generated',
          enabled: true,
          agent: { type: 'acp', acp_backend: id },
          models: ['medium', 'high'],
        }))
      );
      const onSave = vi.fn().mockResolvedValue(undefined);
      const onCancel = vi.fn();
      const onConfirm = vi.fn().mockResolvedValue(undefined);
      const cliDefaults = {
        leaderAssistantId: 'antigravity',
        leaderModel: 'medium',
        leaderSessionMode: 'default',
        byMemberName: { architect: { assistantId: 'codex', model: 'high', sessionMode: 'plan' } },
      };
      render(
        <OrgParallelTeamModal
          visible
          title='Gym Mentor'
          hasExistingBackendTeam
          initialCliAssistantId='codex'
          cliDefaults={cliDefaults}
          onCancel={onCancel}
          onSave={onSave}
          onConfirm={onConfirm}
          roster={[
            { id: 'new-leader-slot', name: 'Gym Mentor', roleLabel: 'Leader', isLeader: true },
            { id: 'new-slot', name: 'Architect', roleLabel: 'Architect', isLeader: false, defaultModel: 'medium' },
          ]}
        />
      );
      if (action === 'save') {
        fireEvent.click(await screen.findByText('common.save'));
        await waitFor(() => expect(onCancel).toHaveBeenCalledOnce());
        expect(onConfirm).not.toHaveBeenCalled();
        expect(onSave).toHaveBeenCalledWith(
          expect.objectContaining({
            leaderAssistantId: 'antigravity',
            leaderModel: 'medium',
            byMemberName: expect.objectContaining({
              architect: expect.objectContaining(cliDefaults.byMemberName.architect),
            }),
          }),
          expect.arrayContaining([
            expect.objectContaining({ id: 'new-leader-slot', isLeader: true, assistantId: 'antigravity' }),
            expect.objectContaining({ id: 'new-slot', isLeader: false, assistantId: 'codex' }),
          ])
        );
        return;
      }
      fireEvent.click(await screen.findByText('Launch Parallel Team'));
      await waitFor(() =>
        expect(onConfirm).toHaveBeenCalledWith(
          expect.objectContaining({
            startFresh: false,
            cliOverrides: expect.objectContaining({
              ...cliDefaults,
              byMemberName: expect.objectContaining({
                architect: expect.objectContaining(cliDefaults.byMemberName.architect),
              }),
            }),
          })
        )
      );
    }
  );

  it('opens a fresh team chat when the project has an existing team', () => {
    const openProjectTeamChat = vi.fn().mockResolvedValue('fresh');
    storeState = { ...storeState, projects: [{ ...makeProject(), backendTeamId: 'existing' }], openProjectTeamChat };
    renderView();
    fireEvent.click(screen.getByRole('button', { name: 'New Project Chat' }));
    expect(openProjectTeamChat).toHaveBeenCalledWith('proj-1', true, undefined, undefined);
    expect(storeState.addOrgConversation).not.toHaveBeenCalled();
  });

  it('pins a CLI before sending the first project message', async () => {
    const view = renderView();
    fireEvent.click(screen.getByRole('button', { name: 'Choose Codex' }));
    const save = vi.mocked(storeState.addOrgConversation as (conversation: OrgConversation) => void);
    const pinned = save.mock.calls.at(-1)?.[0];
    expect(pinned).toMatchObject({ assistantId: 'codex', messages: [] });
    storeState.conversations = [{ ...pinned, assistantModel: { modelId: 'codex-model', modelName: 'Codex model' } }];
    view.rerender(
      <MemoryRouter>
        <OrgChatView />
      </MemoryRouter>
    );
    await act(async () => sendPrompt('Start the project'));
    await waitFor(() =>
      expect(runAgentTurnMock).toHaveBeenCalledWith(
        expect.objectContaining({
          agent: expect.objectContaining({ model: expect.objectContaining({ modelId: 'codex-model' }) }),
          conversation: expect.objectContaining({
            assistantId: 'codex',
            assistantModel: expect.objectContaining({ modelId: 'codex-model' }),
          }),
        })
      )
    );
    const saved = save.mock.calls.at(-1)?.[0];
    expect(saved?.messages.at(-1)?.content).toBe('Project reply');
  });

  it('disables CLI switching when the existing backend session is working', () => {
    useRuntimeViewMock.mockReturnValue({ isProcessing: true });
    renderView();
    expect(screen.getByRole('button', { name: 'Choose Codex' })).toBeDisabled();
  });

  it('sends a project-head thread through runAgentTurn with the project workspace', async () => {
    renderView();
    await sendPrompt('hello project');

    await waitFor(() => expect(runAgentTurnMock).toHaveBeenCalledTimes(1));
    const options = runAgentTurnMock.mock.calls[0][0];
    expect(options.threadId).toBe('conv-proj-1');
    expect(options.target).toEqual({ type: 'project_head', id: 'proj-1' });
    expect(options.agent.id).toBe('agent-lead');
    expect(options.workspacePath).toBe('/proj-one');
    expect(options.isCeo).toBe(false);
    expect(options.userText).toBe('hello project');
    expect(options.systemContext).toContain('[Org Agent Context]');
    expect(options.systemContext).toContain('Project One');
  });

  it('shows the target agent, its model, the working folder and the idle status in the header', () => {
    renderView();
    expect(screen.getByText('Lead')).toBeInTheDocument();
    expect(screen.getByText('Team Lead')).toBeInTheDocument();
    expect(screen.getByTestId('org-model-selector')).toHaveTextContent('Lead Model');
    const header = within(screen.getByTestId('unified-team-header'));
    expect(header.queryByText('/proj-one')).toBeNull();
    expect(header.getByLabelText('Open working folder')).toHaveAttribute('title', 'Open working folder');
    expect(screen.getByLabelText('Status: Idle')).toBeInTheDocument();
  });

  it('refreshes organization data and expands the current chat without toggling the canvas', () => {
    const refreshOrganizationData = vi.fn();
    const setOrgViewMode = vi.fn();
    storeState = { ...storeState, refreshOrganizationData, setOrgViewMode };
    renderView();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(refreshOrganizationData).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Expand' }));
    expect(screen.getByRole('button', { name: 'Collapse' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'Expand' })).toHaveAttribute('aria-pressed', 'false');
    expect(setOrgViewMode).not.toHaveBeenCalled();
  });

  it('opens the working folder in the OS file manager through the folder-open IPC', async () => {
    renderView();
    fireEvent.click(screen.getByLabelText('Open working folder'));
    await waitFor(() =>
      expect(openFolderWithMock).toHaveBeenCalledWith({ folder_path: '/proj-one', tool: 'explorer' })
    );
  });

  it('shows the pinned CLI and model in project activity instead of the project default', async () => {
    const stream = createAsyncEventQueue<AgentTurnEvent>();
    runAgentTurnMock.mockImplementation(() => ({ events: stream.iterate(), cancel: vi.fn() }));
    storeState.conversations = [
      {
        ...makeConversation([{ id: 'm0', sender: 'Lead', role: 'assistant', content: 'hi', timestamp: 1 }]),
        assistantId: 'codex',
        assistantModel: { modelId: 'codex-model', modelName: 'GPT-Test' },
      },
    ];
    renderView();
    try {
      await sendPrompt('Check this project');
      const activity = await screen.findByRole('region', { name: 'Used tools' });
      expect(activity).toHaveTextContent(/codex · GPT-Test/i);
      expect(activity).not.toHaveTextContent('Lead Model');
    } finally {
      await act(async () => stream.close());
    }
  });

  it('stops a non-CEO thread through the agent turn cancel handle', async () => {
    let cancelled = false;
    const stream = createAsyncEventQueue<AgentTurnEvent>();
    runAgentTurnMock.mockImplementation(() => ({
      events: stream.iterate(),
      cancel: () => {
        cancelled = true;
        stream.close();
        return Promise.resolve();
      },
    }));

    // A prior message keeps the live execution indicator mounted.
    storeState = {
      ...storeState,
      conversations: [makeConversation([{ id: 'm0', sender: 'Lead', role: 'assistant', content: 'hi', timestamp: 1 }])],
    };

    renderView();
    await sendPrompt('long task');

    const stopButtons = await screen.findAllByText('Stop');
    fireEvent.click(stopButtons[0]);

    await waitFor(() => expect(cancelled).toBe(true));
    await waitFor(() => expect(screen.queryByText('Stop')).toBeNull());
  });

  it('shows Root CEO session tokens and cost in the header and composer while a reply streams', async () => {
    const ceo = {
      ...makeCeoConversation(),
      cumulativeTokenUsage: { total_tokens: 100, cost: { amount: 0.25, currency: 'USD' } },
    };
    const stream = createAsyncEventQueue<AgentTurnEvent>();
    runAgentTurnMock.mockImplementation(() => ({ events: stream.iterate(), cancel: vi.fn() }));
    storeState = {
      ...storeState,
      selectedConversationId: ceo.id,
      conversations: [ceo],
      addOrgConversation: vi.fn((conversation: OrgConversation) => {
        storeState.conversations = [conversation];
      }),
    };

    const view = renderView();
    const badges = () => screen.getAllByTestId('sendbox-token-estimator').map((element) => element.textContent);
    expect(badges()).toEqual(['100 · $0.25', '100 · $0.25']);

    await sendPrompt('Check the project');
    await act(async () => {
      stream.push({
        type: 'usage',
        data: { tokenUsage: { total_tokens: 200, cost: { amount: 0.5, currency: 'USD' } } },
      });
    });
    expect(badges()).toEqual(['300 · $0.75', '300 · $0.75']);

    await act(async () => {
      stream.push({ type: 'done', data: { finalSynthesis: 'Done.' } });
      stream.close();
    });
    view.unmount();
    renderView();
    expect(badges()).toEqual(['300 · $0.75', '300 · $0.75']);
  });

  it('restores the Root CEO stream after leaving the chat and keeps it scoped to that conversation', async () => {
    const ceo = makeCeoConversation();
    const other = { ...makeCeoConversation(), id: 'other-ceo-chat' };
    const stream = createAsyncEventQueue<AgentTurnEvent>();
    runAgentTurnMock.mockImplementation(() => ({ events: stream.iterate(), cancel: vi.fn() }));
    storeState = {
      ...storeState,
      selectedConversationId: ceo.id,
      conversations: [ceo, other],
      addOrgConversation: vi.fn((conversation: OrgConversation) => {
        storeState.conversations = [conversation, other];
      }),
    };

    const chat = renderView();
    await sendPrompt('Check the project');
    stream.push({ type: 'text-delta', data: { text: 'Checking the workspace.' } });
    await screen.findByText('Checking the workspace.');
    chat.unmount();

    storeState.selectedConversationId = other.id;
    const otherChat = renderView();
    expect(screen.queryByText('Checking the workspace.')).toBeNull();
    await act(async () => {
      stream.push({ type: 'step', data: { text: 'Reviewing permissions' } });
      stream.push({ type: 'text-delta', data: { text: ' Reviewing the files.' } });
    });
    otherChat.unmount();

    storeState.selectedConversationId = ceo.id;
    renderView();
    const reply = screen.getByRole('region', { name: 'Used tools' });
    expect(reply.parentElement).not.toContainElement(screen.getByText('Checking the workspace. Reviewing the files.'));
    expect(screen.getByText('Reviewing permissions')).toBeVisible();

    await act(async () => {
      stream.push({ type: 'done', data: { finalSynthesis: 'Review complete.' } });
      stream.close();
    });
    expect(screen.queryByText('Reviewing permissions')).toBeNull();
    expect(screen.getByText('Review complete.').closest('[role=region]')).toBeNull();
  });

  it('follows streamed activity inside the card and pauses while the reader scrolls up', () => {
    let resize = () => {};
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resize = callback;
        }
        observe() {}
        disconnect() {}
      }
    );
    try {
      render(<OrgMessageContent content='Answer' activityText={'Line\n\n'.repeat(120)} streaming />);
      const reply = screen.getByRole('region', { name: 'Used tools' });
      let height = 800;
      let position = 0;
      Object.defineProperties(reply, {
        scrollHeight: { get: () => height },
        clientHeight: { value: 300 },
        scrollTop: {
          get: () => position,
          set: (value: number) => (position = Math.max(0, Math.min(value, height - 300))),
        },
      });
      resize();
      expect(reply.scrollTop).toBe(500);

      reply.scrollTop = 100;
      fireEvent.scroll(reply);
      height = 900;
      resize();
      expect(reply.scrollTop).toBe(100);

      reply.scrollTop = 600;
      fireEvent.scroll(reply);
      height = 1000;
      resize();
      expect(reply.scrollTop).toBe(700);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('toggles the workspace only in the pane whose toolbar was clicked', () => {
    const first = makeConversation();
    const second = { ...first, id: 'other-workspace-thread' };
    storeState.conversations = [first, second];
    const view = render(
      <MemoryRouter>
        <OrgChatView conversationId={first.id} isSideBySidePane />
        <OrgChatView conversationId={second.id} isSideBySidePane />
      </MemoryRouter>
    );
    const [left, right] = view.getAllByRole('button', { name: 'Toggle workspace' });
    const before = right.getAttribute('aria-pressed');
    fireEvent.click(left);
    expect(left.getAttribute('aria-pressed')).not.toBe(before);
    expect(right.getAttribute('aria-pressed')).toBe(before);
    fireEvent.click(left);
  });

  it('keeps a pasted image and its outgoing file reference in the receiving project pane', async () => {
    const first = makeConversation();
    const second = { ...first, id: 'other-project-thread' };
    storeState.conversations = [first, second];
    const paste = vi.spyOn(PasteService, 'handlePaste').mockImplementation(async (_event, _extensions, add) => {
      add([{ name: 'only-left.png', path: '/uploads/only-left.png', size: 1, type: 'image/png', lastModified: 1 }]);
      return true;
    });
    try {
      const view = render(
        <MemoryRouter>
          <div data-testid='first-pane'>
            <OrgChatView conversationId={first.id} isSideBySidePane />
          </div>
          <div data-testid='second-pane'>
            <OrgChatView conversationId={second.id} isSideBySidePane />
          </div>
        </MemoryRouter>
      );
      const left = within(view.getByTestId('first-pane'));
      const right = within(view.getByTestId('second-pane'));
      fireEvent.paste(left.getByRole('textbox'), { clipboardData: { files: [new File(['x'], 'only-left.png')] } });
      await left.findByText('only-left.png');
      expect(right.queryByText('only-left.png')).toBeNull();
      expect(right.getByRole('button', { name: 'Send' })).toBeDisabled();
      await waitFor(() => expect(left.getByRole('button', { name: 'Send' })).toBeEnabled());
      fireEvent.click(left.getByRole('button', { name: 'Send' }));
      await waitFor(() =>
        expect(runAgentTurnMock).toHaveBeenCalledWith(
          expect.objectContaining({ threadId: first.id, files: [{ kind: 'upload', path: '/uploads/only-left.png' }] })
        )
      );
      expect(runAgentTurnMock).toHaveBeenCalledOnce();
    } finally {
      paste.mockRestore();
    }
  });

  it.each(['reference.png', 'brief.pdf'])('sends a pasted %s to the Root CEO even without typed text', async (name) => {
    const path = `/uploads/${name}`;
    const file = new File(['sample'], name);
    const paste = vi
      .spyOn(PasteService, 'handlePaste')
      .mockImplementation(async (_event, _extensions, onFilesAdded) => {
        onFilesAdded([{ name, path, size: file.size, type: file.type, lastModified: file.lastModified }]);
        return true;
      });
    try {
      storeState = { ...storeState, conversations: [makeCeoConversation()], selectedConversationId: 'conv-ceo-1' };
      renderView();
      fireEvent.paste(screen.getByPlaceholderText(/^Tell your Root CEO/), { clipboardData: { files: [file] } });
      await screen.findByText(name);
      const send = screen.getByRole('button', { name: 'Send' });
      await waitFor(() => expect(send).toBeEnabled());
      fireEvent.click(send);
      await waitFor(() =>
        expect(runAgentTurnMock).toHaveBeenCalledWith(
          expect.objectContaining({
            isCeo: true,
            files: [{ kind: 'upload', path }],
          })
        )
      );
    } finally {
      paste.mockRestore();
    }
  });

  it('shows live handoff activity without opening tool details', () => {
    render(<OrgMessageContent content='' activityText='Handing off to Project Lead…' streaming />);

    expect(screen.getByRole('status')).toHaveTextContent('Handing off to Project Lead…');
  });

  it('keeps the live viewport mounted when tool details are collapsed', () => {
    const { rerender } = render(<OrgMessageContent content='' streaming />);
    const activity = screen.getByRole('region', { name: 'Used tools' });
    rerender(<OrgMessageContent content={'[Starting agent Root CEO...]\nFirst update.'} streaming />);
    const toggle = within(activity).getByRole('button', { name: 'Used tools' });
    fireEvent.click(toggle);
    rerender(<OrgMessageContent content={'[Starting agent Root CEO...]\nA longer update.\n'.repeat(40)} streaming />);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('region', { name: 'Used tools' })).toBe(activity);
  });

  it('keeps startup notices under Used tools in an existing reply', () => {
    render(
      <OrgMessageContent
        content={
          '[Starting agent Root CEO (model: hydrogen-low)...] [Warning: Linked assistant "canonical-root-ceo" not found or disabled. Falling back to default selection.]\nActual reply.'
        }
      />
    );
    const reply = screen.getByRole('region', { name: 'Used tools' });
    expect(reply).not.toContainElement(screen.getByText('Actual reply.'));
    expect(within(reply).queryByText(/Falling back/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Used tools' }));
    expect(within(reply).getByText(/Falling back/)).toBeTruthy();
  });

  it('retries a failed non-CEO turn with the last user message', async () => {
    runAgentTurnMock
      .mockImplementationOnce(() => ({
        events: (async function* () {
          yield { type: 'error', data: { error: 'boom' } };
        })(),
        cancel: vi.fn(),
      }))
      .mockImplementationOnce(() => ({
        events: (async function* () {
          yield { type: 'done', data: { finalSynthesis: 'recovered' } };
        })(),
        cancel: vi.fn(),
      }));

    const conversation = makeConversation([
      { id: 'u1', sender: 'User', role: 'user', content: 'hello again', timestamp: 1 },
    ]);
    storeState = { ...storeState, conversations: [conversation] };

    renderView();
    await sendPrompt('hello again');

    await waitFor(() => expect(runAgentTurnMock).toHaveBeenCalledTimes(1));
    const retryButton = await screen.findByText('common.retry');
    fireEvent.click(retryButton);

    await waitFor(() => expect(runAgentTurnMock).toHaveBeenCalledTimes(2));
    expect(runAgentTurnMock.mock.calls[1][0].userText).toBe('hello again');
  });

  it('switches CLI and retries a quota failure with a fresh delivery key', async () => {
    const conversation = {
      ...makeConversation([
        { id: 'u1', sender: 'User', role: 'user', content: 'Run the report', timestamp: 1, mainRunKey: 'old-run' },
        { id: 'err', sender: 'system', role: 'system', content: 'Halted: 429 quota exceeded', timestamp: 2 },
      ]),
      assistantId: 'antigravity',
      backendConversationId: 'old-session',
    };
    storeState.conversations = [conversation];
    renderView();

    await act(async () => {
      const [errorPicker] = screen.getAllByRole('button', { name: 'Choose Codex' });
      fireEvent.click(errorPicker);
    });

    expect(runAgentTurnMock).toHaveBeenCalledWith(
      expect.objectContaining({
        userText: 'Run the report',
        mainRun: { key: expect.not.stringMatching(/^old-run$/), resume: false },
        conversation: expect.objectContaining({
          assistantId: 'codex',
          backendConversationId: undefined,
          messages: expect.arrayContaining([
            expect.objectContaining({
              cliSwitch: { from: 'antigravity', to: 'codex' },
            }),
          ]),
        }),
      })
    );
  });

  it('applies CEO created entities exactly once and renders the Created card with select links', async () => {
    const createdDepartment: OrgDepartmentNode = {
      id: 'dept-new',
      name: 'Research',
      parentDepartmentId: 'root-ceo',
      workspacePath: '/research',
      status: 'idle',
      lastActiveAt: 1,
      linkedProjects: [],
      departmentCeoAgent: makeAgent('agent-research-head', 'Research Head', 'department_head'),
      teams: [],
    };
    const createdTeam: OrgTeamNode = {
      id: 'team-new',
      departmentId: 'dept-new',
      name: 'AI Lab',
      teamLeadAgent: makeAgent('agent-ai-lead', 'AI Lead', 'team_lead'),
      hrCoordinatorAgent: makeAgent('agent-ai-hr', 'AI HR', 'hr_coordinator'),
      specialistMembers: [makeAgent('agent-ai-eng', 'AI Engineer', 'specialist')],
      lastActiveAt: 1,
      status: 'idle',
      workspacePath: '/ai-lab',
    };
    const createdProject: OrgProject = {
      id: 'proj-new',
      name: 'Project New',
      departmentId: 'dept-new',
      teamIds: ['team-new'],
      status: 'active',
      workspacePath: '/proj-new',
      path: '/proj-new',
    };
    const createdMember = makeAgent('agent-ai-eng', 'AI Engineer', 'specialist');
    const createdEntities = {
      departments: [createdDepartment],
      teams: [{ departmentId: 'dept-new', team: createdTeam }],
      projects: [createdProject],
      members: [{ teamId: 'team-new', member: createdMember }],
    };

    runAgentTurnMock.mockImplementation(() => ({
      events: (async function* () {
        yield { type: 'created-entities', data: { createdEntities } };
        yield { type: 'done', data: { finalSynthesis: 'created everything' } };
      })(),
      cancel: vi.fn(),
    }));

    storeState = {
      ...storeState,
      conversations: [makeCeoConversation()],
      selectedConversationId: 'conv-ceo-1',
    };

    renderView();
    await sendPrompt('create Research');

    await waitFor(() => expect(storeState.addOrgConversation).toHaveBeenCalled());
    const options = runAgentTurnMock.mock.calls[0][0];
    expect(options.target).toEqual({ type: 'ceo', id: 'agent-root-ceo' });
    expect(options.isCeo).toBe(true);

    expect(storeState.addDepartment).toHaveBeenCalledTimes(1);
    expect(storeState.addDepartment).toHaveBeenCalledWith(createdDepartment);
    expect(storeState.addSubTeam).toHaveBeenCalledTimes(1);
    expect(storeState.addSubTeam).toHaveBeenCalledWith('dept-new', createdTeam);
    expect(storeState.addOrgProject).toHaveBeenCalledTimes(1);
    expect(storeState.addOrgProject).toHaveBeenCalledWith(createdProject);
    expect(storeState.addTeamMember).toHaveBeenCalledTimes(1);
    expect(storeState.addTeamMember).toHaveBeenCalledWith('team-new', createdMember);

    const addOrgConversationMock = storeState.addOrgConversation as ReturnType<typeof vi.fn>;
    const finalConversation = addOrgConversationMock.mock.calls.at(-1)?.[0] as OrgConversation;
    const createdMessage = finalConversation.messages.find((m) => m.createdEntities && m.createdEntities.length > 0);
    expect(createdMessage?.content).toContain('Created:');
    const createdRefs = createdMessage?.createdEntities as OrgCreatedEntityRef[];
    expect(createdRefs.map((r) => r.name)).toEqual(['Research', 'AI Lab', 'Project New', 'AI Engineer']);

    // Render the final conversation so the card and its links are visible.
    cleanup();
    storeState = {
      ...storeState,
      conversations: [finalConversation],
      selectedConversationId: finalConversation.id,
    };
    renderView();

    expect(screen.getAllByText(/Created:/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: /Research/ }));
    expect(storeState.setSelectedDepartment).toHaveBeenCalledWith('dept-new');
    expect(storeState.setOrgViewMode).toHaveBeenCalledWith('canvas');
  });

  it('routes mixed CLI assignments from the CEO through applyCliPrompt without dispatch', async () => {
    storeState = { ...storeState, conversations: [makeCeoConversation()], selectedConversationId: 'conv-ceo-1' };
    renderView();
    await sendPrompt('Assign antigravity CLI to old teammates and for image and thumbleng creator assign codes CLI.');
    await waitFor(() =>
      expect(storeState.addOrgConversation).toHaveBeenCalledWith(
        expect.objectContaining({
          messages: expect.arrayContaining([
            expect.objectContaining({
              role: 'assistant',
              content: expect.stringMatching(/team\.configModal\.capacity\.(review|failed|applied|unchanged)/),
            }),
          ]),
        })
      )
    );
    expect(runAgentTurnMock).not.toHaveBeenCalled();
  });

  it('renders legacy ceo-role replies the same way as assistant replies', () => {
    storeState = {
      ...storeState,
      conversations: [
        makeCeoConversation([
          { id: 'a1', sender: 'CEO', role: 'ceo', content: 'legacy ceo reply', timestamp: 1 },
          { id: 'a2', sender: 'CEO', role: 'assistant', content: 'new assistant reply', timestamp: 2 },
        ]),
      ],
      selectedConversationId: 'conv-ceo-1',
    };

    renderView();

    const legacy = screen.getByText('legacy ceo reply');
    const assistant = screen.getByText('new assistant reply');
    expect(legacy).toBeInTheDocument();
    expect(assistant).toBeInTheDocument();
    expect(legacy.className).toBe(assistant.className);
    expect(screen.getAllByText('CEO').length).toBeGreaterThanOrEqual(2);
  });

  it('updates model on backend conversation when changed, or resets backendConversationId if update fails', async () => {
    convUpdateMock.mockResolvedValue(true as any);

    storeState = {
      ...storeState,
      conversations: [
        {
          ...makeCeoConversation([]),
          backendConversationId: 'backend-conv-999',
        },
      ],
      selectedConversationId: 'conv-ceo-1',
    };

    renderView();

    const selector = screen.getByTestId('org-model-selector');
    fireEvent.click(selector);

    expect(storeState.updateAgentModel).toHaveBeenCalledWith('agent-root-ceo', {
      providerId: 'openai',
      modelId: 'gpt-4o',
      modelName: 'GPT-4o',
    });
    expect(convUpdateMock).toHaveBeenCalledWith({
      id: 'backend-conv-999',
      updates: {
        model: {
          id: 'openai',
          use_model: 'gpt-4o',
        },
      },
    });

    // Test failure clears backendConversationId
    await waitFor(() => expect(selector).not.toBeDisabled());
    convUpdateMock.mockResolvedValue(false as any);
    fireEvent.click(selector);

    await waitFor(() => {
      expect(storeState.addOrgConversation).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'conv-ceo-1',
          backendConversationId: undefined,
        })
      );
    });
  });

  it('captures streamed tool activity, renders Antigravity file edit summary, and strips task breakdown markers', async () => {
    const toolMsgs = [
      {
        id: 't1',
        msg_id: 'm-tool',
        conversation_id: 'conv-ceo-1',
        type: 'tool_group' as const,
        created_at: 1000,
        content: [
          {
            call_id: 'call-edit-1',
            name: 'EditFile',
            description: 'Edit navigation.ts',
            status: 'Success' as const,
            renderOutputAsMarkdown: false,
            result_display: {
              file_name: 'src/navigation.ts',
              file_diff: '--- a/src/navigation.ts\n+++ b/src/navigation.ts\n@@ -1 +1,3 @@\n keep\n+added1\n+added2\n',
            },
          },
        ],
      },
    ];

    runAgentTurnMock.mockImplementation(() => ({
      events: (async function* () {
        yield { type: 'tool-activity', data: { toolMessages: toolMsgs } };
        yield { type: 'text-delta', data: { text: 'All mini tasks finished.' } };
        yield {
          type: 'done',
          data: {
            finalSynthesis: 'All mini tasks finished.',
            toolMessages: toolMsgs,
            durationMs: 180000,
          },
        };
      })(),
      cancel: vi.fn(),
    }));

    storeState = {
      ...storeState,
      conversations: [
        makeCeoConversation([
          {
            id: 'u1',
            sender: 'User',
            role: 'user',
            content: `Clean prompt\n\n${TASK_BREAKDOWN_MARKER}\nBreak this down.`,
            timestamp: 1,
          },
          {
            id: 'a1',
            sender: 'CEO',
            role: 'assistant',
            content: 'Previous edits complete',
            timestamp: 2,
            toolMessages: toolMsgs as any,
            durationMs: 180000,
          },
        ]),
      ],
      selectedConversationId: 'conv-ceo-1',
    };

    renderView();

    expect(screen.getByText('Clean prompt')).toBeInTheDocument();
    expect(screen.queryByText(TASK_BREAKDOWN_MARKER)).not.toBeInTheDocument();
    expect(screen.queryByTestId('activity-summary')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Used tools' }));
    expect(screen.getByTestId('activity-summary')).toBeInTheDocument();
    expect(screen.getByText('navigation.ts')).toBeInTheDocument();
    expect(screen.getByText('+2')).toBeInTheDocument();

    await sendPrompt('Run next task');

    await waitFor(() => {
      expect(storeState.addOrgConversation).toHaveBeenCalledWith(
        expect.objectContaining({
          messages: expect.arrayContaining([
            expect.objectContaining({
              role: 'assistant',
              content: 'All mini tasks finished.',
              toolMessages: toolMsgs,
              durationMs: 180000,
            }),
          ]),
        })
      );
    });
  });

  it.each([false, true])('shows the member instead of a URL in direct chat (split=%s)', (split) => {
    const title = 'https://www.youtube.com/shorts/example';
    const chat: OrgConversation = {
      ...makeConversation(),
      type: 'agent_direct',
      title,
      projectId: undefined,
      teamId: undefined,
      targetAgentId: 'agent-dept-head',
      targetAgentName: 'Dept Head',
      targetRole: 'department_head',
      targetNodeId: 'dept-1',
      sourceNodeId: 'dept-1',
    };
    storeState = { ...storeState, projects: [], conversations: [chat], selectedConversationId: chat.id };
    const content = <OrgChatView conversationId={chat.id} isSideBySidePane={split} />;
    render(
      <MemoryRouter>
        {split ? (
          <PaneHeaderProvider>
            <header data-header-row data-testid='pane-title'>
              <PaneTitle fallback={title} className='truncate' />
              <PaneActions />
            </header>
            {content}
          </PaneHeaderProvider>
        ) : (
          content
        )}
      </MemoryRouter>
    );
    const row = within(screen.getByTestId(split ? 'pane-title' : 'unified-team-header-top'));
    expect(row.getByText('Dept Head')).toBeInTheDocument();
    if (split) {
      expect(row.getByTestId('team-view-toggle')).toBeInTheDocument();
      expect(row.queryByTestId('unified-team-header-tabs')).toBeNull();
      const members = within(screen.getByTestId('unified-team-header-tabs'));
      expect(members.getByTestId('unified-leader-tab')).toHaveAttribute('aria-pressed', 'true');
      expect(members.getByRole('button', { name: /Add member|team.addMember.title/i })).toBeInTheDocument();
    }
    expect(row.queryByText(title)).toBeNull();
    expect(chat.title).toBe(title);
  });

  it('switches the department between real columns, single chat and its activity board', async () => {
    const chat: OrgConversation = {
      ...makeConversation(),
      type: 'agent_direct',
      projectId: undefined,
      teamId: undefined,
      targetAgentId: 'agent-dept-head',
      targetAgentName: 'Dept Head',
      targetRole: 'department_head',
      targetNodeId: 'dept-1',
      sourceNodeId: 'dept-1',
      messages: [{ id: 'first', role: 'assistant', sender: 'Dept Head', timestamp: 1, content: 'Recent work' }],
    };
    const setOrgViewMode = vi.fn();
    storeState = {
      ...storeState,
      projects: [],
      conversations: [chat],
      selectedConversationId: chat.id,
      setOrgViewMode,
    };
    renderView();
    const toggle = (mode: string) => screen.getByTestId('team-view-toggle-' + mode);
    const columns = screen.getByTestId('org-direct-columns');
    expect(toggle('single')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(toggle('parallel'));
    expect(toggle('parallel')).toHaveAttribute('aria-pressed', 'true');
    expect(columns.querySelectorAll('[data-slot-id]')).toHaveLength(2);
    const lead = within(columns.querySelector<HTMLElement>('[data-slot-id="agent-lead"]')!);
    fireEvent.change(lead.getByRole('textbox'), { target: { value: 'Review this' } });
    fireEvent.click(toggle('single'));
    expect(columns.querySelector('[data-slot-id="agent-lead"]')).toHaveAttribute('hidden');
    fireEvent.click(within(screen.getByTestId('unified-team-header-tabs')).getByText('Lead'));
    expect(columns.querySelector('[data-slot-id="agent-dept-head"]')).toHaveAttribute('hidden');
    expect(lead.getByRole('textbox')).toHaveValue('Review this');
    expect(
      within(screen.getByTestId('unified-team-header-top')).getByRole('heading', { name: 'Lead' })
    ).toBeInTheDocument();
    fireEvent.click(toggle('board'));
    expect(within(screen.getByTestId('org-member-board')).getByText('Recent work')).toBeInTheDocument();
    expect(within(screen.getByTestId('org-member-board')).getByText(/Review timeline/)).toBeInTheDocument();
    expect(within(screen.getByTestId('org-member-board')).queryByText(/Unrelated task/)).toBeNull();
    expect(toggle('board')).toHaveAttribute('aria-pressed', 'true');
    expect(setOrgViewMode).not.toHaveBeenCalled();
    expect(runAgentTurnMock).not.toHaveBeenCalled();
    fireEvent.click(toggle('parallel'));
    expect(lead.getByRole('textbox')).toHaveValue('Review this');
    fireEvent.click(lead.getByRole('button', { name: 'Send' }));
    await waitFor(() =>
      expect(runAgentTurnMock).toHaveBeenCalledWith(
        expect.objectContaining({
          target: { type: 'member', id: 'agent-lead' },
          userText: 'Review this',
          workspacePath: '/dept-eng',
        })
      )
    );
    fireEvent.click(toggle('single'));
    expect(columns).toHaveAttribute('data-view', 'single');
    expect(toggle('single')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByTestId('org-member-board')).toBeNull();
  });

  it('switches only the selected split pane and uses assigned project members', () => {
    const first = makeConversation();
    const second = { ...first, id: 'other-project' };
    storeState = {
      ...storeState,
      projects: [{ ...makeProject(), memberIds: ['agent-lead', 'architect'] }],
      members: [makeAgent('architect', 'Architect', 'specialist')],
      conversations: [first, second],
    };
    render(
      <MemoryRouter>
        <div data-testid='left'>
          <OrgChatView isSideBySidePane conversationId={first.id} />
        </div>
        <div data-testid='right'>
          <OrgChatView isSideBySidePane conversationId={second.id} />
        </div>
      </MemoryRouter>
    );
    const left = within(screen.getByTestId('left'));
    const right = within(screen.getByTestId('right'));
    fireEvent.click(left.getByTestId('team-view-toggle-parallel'));
    expect(left.getByTestId('org-direct-columns').querySelector('[data-slot-id="architect"]')).toBeInTheDocument();
    expect(right.getByTestId('org-direct-columns')).toHaveAttribute('data-view', 'single');
    expect(right.getByTestId('org-direct-columns')).toHaveAttribute('data-chat-composer-layout', 'single');
    fireEvent.click(right.getByTestId('team-view-toggle-board'));
    expect(right.getByTestId('org-member-board')).toBeInTheDocument();
    expect(left.getByTestId('org-direct-columns')).toHaveAttribute('data-view', 'parallel');
    expect(left.getByTestId('org-direct-columns')).toHaveAttribute('data-chat-composer-layout', 'parallel');
    expect(runAgentTurnMock).not.toHaveBeenCalled();
  });

  it('does not offer an empty parallel layout for a project without teammates', () => {
    renderView();
    expect(screen.getByTestId('team-view-toggle-parallel')).toBeDisabled();
  });

  it('routes department_head chat with department workspace, discovery suggestion, and preserves departmentId on New Message', async () => {
    const deptConv: OrgConversation = {
      id: 'conv-dept-1',
      title: 'New chat',
      type: 'agent_direct',
      departmentId: 'dept-1',
      sourceNodeId: 'dept-1',
      targetNodeId: 'dept-1',
      targetAgentId: 'agent-dept-head',
      targetRole: 'department_head',
      targetAgentName: 'Dept Head',
      timestamp: 1,
      summary: '',
      messages: [],
    };

    storeState = {
      ...storeState,
      projects: [],
      conversations: [deptConv],
      selectedConversationId: 'conv-dept-1',
    };

    renderView();

    const discoverySuggestion = screen.getByText(
      'Search for all projects under this department folder and add them automatically'
    );
    expect(discoverySuggestion).toBeInTheDocument();

    fireEvent.click(discoverySuggestion);
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => {
      expect(runAgentTurnMock).toHaveBeenCalledWith(
        expect.objectContaining({
          target: { type: 'department_head', id: 'dept-1' },
          workspacePath: '/dept-eng',
          systemContext: expect.stringContaining('create_project'),
        })
      );
    });

    await waitFor(() => {
      expect(storeState.addOrgConversation).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'conv-dept-1',
          departmentId: 'dept-1',
          targetNodeId: 'dept-1',
        })
      );
    });

    // Clicking "New Message" must keep departmentId and targetNodeId: 'dept-1'
    fireEvent.click(screen.getByRole('button', { name: 'New Message' }));
    expect(storeState.addOrgConversation).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'agent_direct',
        departmentId: 'dept-1',
        targetNodeId: 'dept-1',
        targetAgentId: 'agent-dept-head',
      })
    );
  });

  it('persists Root CEO CLI and model permanently and carries them into New CEO chat', () => {
    const updateAgentRuntime = vi.fn();
    const ceoConv: OrgConversation = {
      ...makeCeoConversation([]),
      id: 'conv-ceo-persist',
    };
    const addOrgConversation = vi.fn((conv: OrgConversation) => {
      const idx = storeState.conversations.findIndex((c: OrgConversation) => c.id === conv.id);
      if (idx >= 0) {
        storeState.conversations = storeState.conversations.map((c: OrgConversation) => (c.id === conv.id ? conv : c));
      } else {
        storeState.conversations = [conv, ...storeState.conversations];
      }
    });
    storeState = {
      ...storeState,
      projects: [],
      conversations: [ceoConv],
      selectedConversationId: ceoConv.id,
      addOrgConversation,
      updateAgentRuntime,
    };

    const view = renderView();

    // 1. Choose Codex CLI -> saved on both conversation and permanent agent runtime
    fireEvent.click(screen.getByRole('button', { name: 'Choose Codex' }));
    expect(updateAgentRuntime).toHaveBeenCalledWith(
      'agent-root-ceo',
      expect.objectContaining({ assistantId: 'codex' })
    );

    // Rerender with updated conversation having assistantId: 'codex'
    view.rerender(
      <MemoryRouter>
        <OrgChatView />
      </MemoryRouter>
    );

    // 2. Choose model -> saved on both conversation and permanent agent runtime
    fireEvent.click(screen.getByTestId('org-model-selector'));
    expect(updateAgentRuntime).toHaveBeenCalledWith(
      'agent-root-ceo',
      expect.objectContaining({
        assistantId: 'codex',
        model: { providerId: 'openai', modelId: 'gpt-4o', modelName: 'GPT-4o' },
      })
    );

    // Rerender with updated conversation having assistantModel
    view.rerender(
      <MemoryRouter>
        <OrgChatView />
      </MemoryRouter>
    );

    // 3. Start New CEO chat -> carries assistantId & assistantModel (does NOT revert to default/aionui)
    fireEvent.click(screen.getByRole('button', { name: 'New CEO chat' }));
    const createdCeoChat = addOrgConversation.mock.calls.at(-1)?.[0];
    expect(createdCeoChat).toMatchObject({
      type: 'ceo_directive',
      assistantId: 'codex',
      assistantModel: { providerId: 'openai', modelId: 'gpt-4o', modelName: 'GPT-4o' },
      messages: [],
    });
    expect(createdCeoChat?.id).not.toBe('conv-ceo-persist');
  });

  it('persists CLI selection in docked chat and preserves it when starting a new chat via /new', () => {
    const updateAgentRuntime = vi.fn();
    const onConversationCreated = vi.fn();
    const ceoConv: OrgConversation = {
      ...makeCeoConversation([]),
      id: 'conv-ceo-docked',
      assistantId: 'codex',
      assistantModel: { modelId: 'codex-model', modelName: 'Codex Model' },
      assistantThoughtLevel: 'high',
    };
    const addOrgConversation = vi.fn((conv: OrgConversation) => {
      storeState.conversations = [conv, ...storeState.conversations];
    });
    storeState = {
      ...storeState,
      projects: [],
      conversations: [ceoConv],
      selectedConversationId: ceoConv.id,
      addOrgConversation,
      updateAgentRuntime,
    };

    render(
      <MemoryRouter>
        <OrgChatView conversationId={ceoConv.id} variant='docked' onConversationCreated={onConversationCreated} />
      </MemoryRouter>
    );

    const textarea = screen.getByRole('textbox');
    fireEvent.change(textarea, { target: { value: '/new' } });
    fireEvent.keyDown(textarea, { key: 'Enter' });

    const created = addOrgConversation.mock.calls.at(-1)?.[0];
    expect(created).toMatchObject({
      type: 'ceo_directive',
      assistantId: 'codex',
      assistantModel: { modelId: 'codex-model', modelName: 'Codex Model' },
      assistantThoughtLevel: 'high',
    });
    expect(onConversationCreated).toHaveBeenCalledWith(created?.id);
  });

  it('shows entity-scoped ChatHistoryButton for Root CEO and switches to selected previous chat', async () => {
    const oldCeo = { ...makeCeoConversation([]), id: 'conv-ceo-prev', title: 'Previous CEO Briefing', timestamp: 100 };
    const curCeo = { ...makeCeoConversation([]), id: 'conv-ceo-curr', title: 'Current CEO Briefing', timestamp: 200 };
    const unrelatedProject: OrgConversation = {
      ...makeConversation(),
      id: 'conv-proj-unrelated',
      title: 'Unrelated Project Chat',
      projectId: 'proj-1',
    };
    const setSelectedConversationId = vi.fn();
    storeState = {
      ...storeState,
      projects: [],
      conversations: [curCeo, oldCeo, unrelatedProject],
      selectedConversationId: curCeo.id,
      setSelectedConversationId,
    };

    renderView();
    fireEvent.click(screen.getByTestId('org-chat-history-btn'));
    expect(await screen.findByText('Previous CEO Briefing')).toBeInTheDocument();
    expect(screen.queryByText('Unrelated Project Chat')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('org-chat-history-btn-item-conv-ceo-prev'));
    expect(setSelectedConversationId).toHaveBeenCalledWith('conv-ceo-prev');
  });

  it('shows entity-scoped ChatHistoryButton for Project chat header and switches conversations', async () => {
    const oldProj = { ...makeConversation(), id: 'conv-proj-old', title: 'Old Project Chat', timestamp: 100 };
    const curProj = { ...makeConversation(), id: 'conv-proj-cur', title: 'Current Project Chat', timestamp: 200 };
    const ceoChat = { ...makeCeoConversation([]), id: 'conv-ceo-other', title: 'Other CEO Chat', timestamp: 300 };
    const setSelectedConversationId = vi.fn();
    storeState = {
      ...storeState,
      conversations: [curProj, oldProj, ceoChat],
      selectedConversationId: curProj.id,
      setSelectedConversationId,
    };

    renderView();
    fireEvent.click(screen.getByTestId('org-chat-history-btn'));
    expect(await screen.findByText('Old Project Chat')).toBeInTheDocument();
    expect(screen.queryByText('Other CEO Chat')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('org-chat-history-btn-item-conv-proj-old'));
    expect(setSelectedConversationId).toHaveBeenCalledWith('conv-proj-old');
  });
});
