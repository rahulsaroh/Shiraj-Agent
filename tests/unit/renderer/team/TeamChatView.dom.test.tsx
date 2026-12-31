import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const usePresetAssistantInfoMock = vi.fn();
const acpChatMock = vi.fn(() => <div data-testid='mock-acp-chat' />);
const aionrsChatMock = vi.fn(() => <div data-testid='mock-aionrs-chat' />);

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? _key,
    i18n: { language: 'en-US' },
  }),
}));

vi.mock('@/renderer/hooks/agent/usePresetAssistantInfo', () => ({
  usePresetAssistantInfo: (...args: unknown[]) => usePresetAssistantInfoMock(...args),
}));

vi.mock('@/renderer/pages/conversation/platforms/acp/AcpChat', () => ({
  __esModule: true,
  default: (props: unknown) => acpChatMock(props),
}));

vi.mock('@/renderer/pages/conversation/platforms/aionrs/AionrsChat', () => ({
  __esModule: true,
  default: (props: unknown) => aionrsChatMock(props),
}));

vi.mock('@/renderer/pages/conversation/platforms/legacy/LegacyReadOnlyConversation', () => ({
  __esModule: true,
  default: () => <div data-testid='mock-legacy-conversation' />,
}));

const switchTabMock = vi.fn();
const teamTabsState = { activeSlotId: 'slot-a', switchTab: switchTabMock };
vi.mock('@/renderer/pages/team/hooks/TeamTabsContext', () => ({
  useTeamTabs: () => teamTabsState,
}));

import { Message } from '@arco-design/web-react';
vi.mock('@/renderer/pages/conversation/hooks/useConversationAssistants', () => ({
  useConversationAssistants: () => ({
    presetAssistants: [
      {
        id: 'bare:aion',
        name: 'Aion CLI',
        source: 'generated',
        enabled: true,
        agent: { type: 'aionrs', source: 'internal' },
        models: [],
      },
      {
        id: 'bare:codex',
        name: 'Codex CLI',
        source: 'generated',
        enabled: true,
        agent: { type: 'acp', source: 'builtin', acp_backend: 'codex' },
        models: [],
      },
      {
        id: 'bare:antigravity',
        name: 'Antigravity',
        source: 'generated',
        enabled: true,
        agent: { type: 'acp', source: 'builtin', acp_backend: 'antigravity' },
        models: [],
      },
    ],
  }),
}));
import { TeamLeaderControl, TeamMemberCliControl } from '@/renderer/pages/team/components/TeamLeaderControl';
import TeamChatView from '@/renderer/pages/team/components/TeamChatView';
import { TEAM_LEADER_DELEGATION_RULE } from '@/renderer/pages/organization/store/orgTeamKnowledge';
import * as orgTeamKnowledgeModule from '@/renderer/pages/organization/store/orgTeamKnowledge';
import { ipcBridge } from '@/common';

describe('TeamChatView', () => {
  beforeEach(() => {
    usePresetAssistantInfoMock.mockReset();
    acpChatMock.mockClear();
    aionrsChatMock.mockClear();
    switchTabMock.mockClear();
    teamTabsState.activeSlotId = 'slot-a';
  });

  it('makes connected CLI choices available in the leader composer and confirms the selected runtime', async () => {
    const onSwitchLeader = vi.fn().mockResolvedValue(undefined);
    const notification = vi.spyOn(Message, 'success').mockImplementation(() => undefined as never);
    render(
      <TeamLeaderControl
        composer
        team={{
          id: 'team-1',
          user_id: 'u1',
          name: 'Techie Guy',
          workspace: '/tmp',
          workspace_mode: 'shared',
          leader_assistant_id: 'bare:aion',
          assistants: [],
          created_at: 1,
          updated_at: 1,
          mode: 'organization',
        }}
        backupLeader={null}
        onSetBackupLeader={vi.fn()}
        onSwitchLeader={onSwitchLeader}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'team.organization.switchCli' }));
    expect(await screen.findByText('Antigravity')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Codex CLI'));
    expect(onSwitchLeader).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Switch Leader' }));
    await waitFor(() =>
      expect(onSwitchLeader).toHaveBeenCalledWith(
        expect.objectContaining({ assistantId: 'bare:codex', backend: 'codex' })
      )
    );
    notification.mockRestore();
  });

  it('prefers preset assistant backend over legacy conversation extra backend', async () => {
    usePresetAssistantInfoMock.mockReturnValue({
      info: {
        name: 'Planner Assistant',
        logo: '📋',
        isEmoji: true,
        backend: 'codex',
      },
    });

    render(
      <TeamChatView
        conversation={{
          id: 'conv-1',
          type: 'acp',
          name: 'Team - Planner',
          created_at: Date.now(),
          updated_at: Date.now(),
          extra: {
            backend: 'claude',
            workspace: '/tmp',
          },
        }}
      />
    );

    expect(await screen.findByTestId('mock-acp-chat')).toBeInTheDocument();
    expect(acpChatMock).toHaveBeenCalled();
    expect(acpChatMock.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        backend: 'codex',
      })
    );
  });

  it('prefers preset assistant name over legacy conversation extra agent_name', async () => {
    usePresetAssistantInfoMock.mockReturnValue({
      info: {
        name: 'Planner Assistant',
        logo: '📋',
        isEmoji: true,
        backend: 'codex',
      },
    });

    render(
      <TeamChatView
        conversation={{
          id: 'conv-1',
          type: 'acp',
          name: 'Team - Planner',
          created_at: Date.now(),
          updated_at: Date.now(),
          extra: {
            agent_name: 'Legacy Runtime Name',
            backend: 'claude',
            workspace: '/tmp',
          },
        }}
      />
    );

    expect(await screen.findByTestId('mock-acp-chat')).toBeInTheDocument();
    expect(acpChatMock).toHaveBeenCalled();
    expect(acpChatMock.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        agent_name: 'Planner Assistant',
      })
    );
  });

  it('does not inject a Team orchestration clear command into the agent slash catalog', async () => {
    usePresetAssistantInfoMock.mockReturnValue({ info: null });

    render(
      <TeamChatView
        team_id='team-1'
        slot_id='worker-1'
        conversation={{
          id: 'conv-1',
          type: 'acp',
          name: 'Team member',
          created_at: Date.now(),
          updated_at: Date.now(),
          extra: { workspace: '/tmp' },
        }}
      />
    );

    expect(await screen.findByTestId('mock-acp-chat')).toBeInTheDocument();
    expect(acpChatMock.mock.calls[0]?.[0]).not.toHaveProperty('extraSlashCommands');
  });

  it('passes loaded skills and MCP snapshot to ACP team chat', async () => {
    usePresetAssistantInfoMock.mockReturnValue({ info: null });
    const mcpStatuses = [{ id: 'office', name: 'office', status: 'loaded' as const }];

    render(
      <TeamChatView
        conversation={{
          id: 'conv-1',
          type: 'acp',
          name: 'Team - Planner',
          created_at: Date.now(),
          updated_at: Date.now(),
          extra: {
            workspace: '/tmp',
            skills: ['excel'],
            mcp_servers: ['office'],
            mcp_statuses: mcpStatuses,
          },
        }}
      />
    );

    expect(await screen.findByTestId('mock-acp-chat')).toBeInTheDocument();
    expect(acpChatMock.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        loadedSkills: ['excel'],
        loadedMcpServers: ['office'],
        loadedMcpStatuses: mcpStatuses,
      })
    );
  });

  it('passes loaded skills and MCP snapshot to AionRS team chat', async () => {
    usePresetAssistantInfoMock.mockReturnValue({ info: null });
    const mcpStatuses = [{ id: 'office', name: 'office', status: 'loaded' as const }];

    render(
      <TeamChatView
        conversation={{
          id: 'conv-1',
          type: 'aionrs',
          name: 'Team - AionRS',
          created_at: Date.now(),
          updated_at: Date.now(),
          extra: {
            workspace: '/tmp',
            skills: ['excel'],
            mcp_servers: ['office'],
            mcp_statuses: mcpStatuses,
          },
          model: {
            id: 'provider-1',
            name: 'Provider',
            type: 'openai',
            api_key: '',
            api_base_url: '',
            use_model: 'model-1',
          },
        }}
      />
    );

    expect(await screen.findByTestId('mock-aionrs-chat')).toBeInTheDocument();
    expect(aionrsChatMock.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        loadedSkills: ['excel'],
        loadedMcpServers: ['office'],
        loadedMcpStatuses: mcpStatuses,
      })
    );
  });

  it.each([
    ['runtime_starting', 'Waiting for this assistant to start…', true],
    ['runtime_failed', 'This assistant failed to start.', false],
    ['removing', 'Removing this assistant…', false],
  ] as const)('maps %s to authoritative team runtime status', async (blockedReason, statusText, canSendMessage) => {
    usePresetAssistantInfoMock.mockReturnValue({ info: null });

    render(
      <TeamChatView
        team_id='team-1'
        slot_id='worker-1'
        conversation={{
          id: 'conv-1',
          type: 'acp',
          name: 'Team member',
          created_at: Date.now(),
          updated_at: Date.now(),
          extra: { workspace: '/tmp' },
        }}
        teamRunView={{
          activeRun: undefined,
          childTurnsBySlot: {},
          slotWorkBySlot: {
            'worker-1': {
              slot_id: 'worker-1',
              role: 'teammate',
              state: 'blocked',
              queued_foreground_count: 1,
              queued_background_count: 2,
              active_turn_id: null,
              active_turn_started_at_ms: null,
              active_turn_elapsed_ms: null,
              active_turn_slow: null,
              active_turn_slow_threshold_ms: null,
              blocked_reason: blockedReason,
              team_run_id: null,
            },
          },
        }}
      />
    );

    expect(await screen.findByTestId('mock-acp-chat')).toBeInTheDocument();
    expect(acpChatMock.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        teamRuntime: expect.objectContaining({
          statusText,
          queuedCount: 3,
          runtimeGate: expect.objectContaining({ canSendMessage, isProcessing: false }),
        }),
      })
    );
  });

  it('keeps sending open for a stale session_stopped slot', async () => {
    usePresetAssistantInfoMock.mockReturnValue({ info: null });

    render(
      <TeamChatView
        team_id='team-1'
        slot_id='worker-1'
        conversation={{
          id: 'conv-1',
          type: 'acp',
          name: 'Team member',
          created_at: Date.now(),
          updated_at: Date.now(),
          extra: { workspace: '/tmp' },
        }}
        teamRunView={{
          activeRun: undefined,
          childTurnsBySlot: {},
          slotWorkBySlot: {
            'worker-1': {
              slot_id: 'worker-1',
              role: 'teammate',
              state: 'blocked',
              queued_foreground_count: 1,
              queued_background_count: 2,
              active_turn_id: null,
              active_turn_started_at_ms: null,
              active_turn_elapsed_ms: null,
              active_turn_slow: null,
              active_turn_slow_threshold_ms: null,
              blocked_reason: 'session_stopped',
              team_run_id: null,
            },
          },
          sessionStopped: false,
        }}
      />
    );

    expect(await screen.findByTestId('mock-acp-chat')).toBeInTheDocument();
    expect(acpChatMock.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        teamRuntime: expect.objectContaining({
          statusText: 'The team session has stopped.',
          runtimeGate: expect.objectContaining({ canSendMessage: true, isProcessing: false }),
        }),
      })
    );
  });

  it('surfaces the stopped prompt and keeps sending open when sessionStopped flag is set', async () => {
    usePresetAssistantInfoMock.mockReturnValue({ info: null });

    render(
      <TeamChatView
        team_id='team-1'
        slot_id='worker-1'
        conversation={{
          id: 'conv-1',
          type: 'acp',
          name: 'Team member',
          created_at: Date.now(),
          updated_at: Date.now(),
          extra: { workspace: '/tmp' },
        }}
        teamRunView={{
          activeRun: undefined,
          childTurnsBySlot: {},
          slotWorkBySlot: {},
          sessionStopped: true,
        }}
      />
    );

    expect(await screen.findByTestId('mock-acp-chat')).toBeInTheDocument();
    expect(acpChatMock.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        teamRuntime: expect.objectContaining({
          statusText: 'The team session has stopped.',
          loading: false,
          runtimeGate: expect.objectContaining({ canSendMessage: true, isProcessing: false }),
        }),
      })
    );
  });

  it('exposes interrupt-and-send only while a teammate has an active turn', async () => {
    usePresetAssistantInfoMock.mockReturnValue({ info: null });
    const interruptSpy = vi.spyOn(ipcBridge.team.interruptAgent, 'invoke').mockResolvedValue({
      outcome: 'interrupted',
      interrupted_turn_id: 'turn-1',
      message_id: 'message-1',
      target: {
        slot_id: 'worker-1',
        role: 'teammate',
        state: 'queued',
        queued_foreground_count: 1,
        queued_background_count: 0,
        active_turn_id: null,
        active_turn_started_at_ms: null,
        active_turn_elapsed_ms: null,
        active_turn_slow: null,
        active_turn_slow_threshold_ms: null,
        blocked_reason: null,
        team_run_id: 'run-1',
      },
    });
    render(
      <TeamChatView
        team_id='team-1'
        slot_id='worker-1'
        conversation={{
          id: 'conv-1',
          type: 'acp',
          name: 'Team member',
          created_at: Date.now(),
          updated_at: Date.now(),
          extra: { workspace: '/tmp' },
        }}
        teamRunView={{
          activeRun: undefined,
          childTurnsBySlot: {},
          slotWorkBySlot: {
            'worker-1': {
              slot_id: 'worker-1',
              role: 'teammate',
              state: 'running',
              queued_foreground_count: 0,
              queued_background_count: 0,
              active_turn_id: 'turn-1',
              active_turn_started_at_ms: Date.now(),
              active_turn_elapsed_ms: 1,
              active_turn_slow: false,
              active_turn_slow_threshold_ms: 60_000,
              blocked_reason: null,
              team_run_id: 'run-1',
            },
          },
          sessionStopped: false,
        }}
      />
    );

    expect(await screen.findByTestId('mock-acp-chat')).toBeInTheDocument();
    expect(acpChatMock.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        teamRuntime: expect.objectContaining({ onInterruptSend: expect.any(Function) }),
      })
    );
    const props = acpChatMock.mock.calls[0]?.[0] as {
      teamRuntime: { onInterruptSend: (payload: { input: string; files: [] }) => Promise<void> };
    };
    await props.teamRuntime.onInterruptSend({ input: 'Use the correction', files: [] });
    expect(interruptSpy).toHaveBeenCalledWith({
      team_id: 'team-1',
      slot_id: 'worker-1',
      input: 'Use the correction',
      files: [],
      reason: 'leader_intervention',
      queued_policy: 'retain',
    });
  });

  it('passes the per-slot model to the Antigravity composer', async () => {
    usePresetAssistantInfoMock.mockReturnValue({ info: { name: 'A', backend: 'antigravity' } });
    render(
      <TeamChatView
        team_id='team-1'
        slot_id='slot-a'
        assignedModel='gemini-neon-high'
        conversation={{
          id: 'conv-a',
          type: 'antigravity',
          name: 'Architect',
          created_at: 1,
          updated_at: 1,
          extra: { workspace: '/tmp' },
        }}
      />
    );
    await screen.findByTestId('mock-acp-chat');
    expect(acpChatMock.mock.calls[0]?.[0]).toMatchObject({ teamRuntime: { assignedModel: 'gemini-neon-high' } });
  });

  it('marks teamRuntime.isActive true when slot matches activeSlotId and wires onFocus to switchTab', async () => {
    usePresetAssistantInfoMock.mockReturnValue({ info: { name: 'A', logo: '📋', isEmoji: true, backend: 'claude' } });
    teamTabsState.activeSlotId = 'slot-a';
    render(
      <TeamChatView
        team_id='team-1'
        slot_id='slot-a'
        conversation={{
          id: 'conv-a',
          type: 'acp',
          name: 'Team - A',
          created_at: Date.now(),
          updated_at: Date.now(),
          extra: { workspace: '/tmp' },
        }}
      />
    );
    await screen.findByTestId('mock-acp-chat');
    const props = acpChatMock.mock.calls[0]?.[0] as { teamRuntime?: { isActive?: boolean; onFocus?: () => void } };
    expect(props.teamRuntime?.isActive).toBe(true);
    props.teamRuntime?.onFocus?.();
    expect(switchTabMock).toHaveBeenCalledWith('slot-a');
  });

  it('marks teamRuntime.isActive false when slot does not match activeSlotId', async () => {
    usePresetAssistantInfoMock.mockReturnValue({ info: { name: 'B', logo: '📋', isEmoji: true, backend: 'claude' } });
    teamTabsState.activeSlotId = 'slot-a';
    render(
      <TeamChatView
        team_id='team-1'
        slot_id='slot-b'
        conversation={{
          id: 'conv-b',
          type: 'acp',
          name: 'Team - B',
          created_at: Date.now(),
          updated_at: Date.now(),
          extra: { workspace: '/tmp' },
        }}
      />
    );
    await screen.findByTestId('mock-acp-chat');
    const props = acpChatMock.mock.calls[0]?.[0] as { teamRuntime?: { isActive?: boolean } };
    expect(props.teamRuntime?.isActive).toBe(false);
  });

  it('renders root container with full width and min-width 0 to prevent shrinking in single/fullscreen flex views', () => {
    usePresetAssistantInfoMock.mockReturnValue({ info: { name: 'A', logo: '📋', isEmoji: true, backend: 'claude' } });
    const { container } = render(
      <TeamChatView
        team_id='team-1'
        slot_id='slot-a'
        conversation={{
          id: 'conv-a',
          type: 'acp',
          name: 'Team - A',
          created_at: Date.now(),
          updated_at: Date.now(),
          extra: { workspace: '/tmp' },
        }}
      />
    );
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toContain('w-full');
    expect(root.className).toContain('min-w-0');
  });

  it('is wrapped in React.memo to keep inactive chat views quiet on team switches', () => {
    expect((TeamChatView as unknown as { $$typeof: symbol }).$$typeof).toBe(Symbol.for('react.memo'));
  });

  it('routes a mixed model request locally before organization knowledge and both native send paths', async () => {
    usePresetAssistantInfoMock.mockReturnValue({ info: { name: 'Lead', backend: 'antigravity' } });
    const roster: string[][] = JSON.parse(
      process.env.ADMIN_REPLAY ?? '[["Lead","antigravity","gemini-helium-medium"]]'
    );
    const assistants = roster.map(([assistant_name, assistant_backend, model], i) => ({
      slot_id: String(i),
      assistant_backend,
      assistant_name,
      model,
      conversation_id: String(i),
      status: 'dormant',
      role: i ? 'teammate' : 'leader',
    }));
    const get = vi
      .spyOn(ipcBridge.team.get, 'invoke')
      .mockResolvedValue({ assistants } as Awaited<ReturnType<typeof ipcBridge.team.get.invoke>>);
    const options = vi.spyOn(ipcBridge.team.getConfigOptions, 'invoke').mockResolvedValue({ config_options: [] });
    const leader = vi.spyOn(ipcBridge.team.sendMessage, 'invoke').mockRejectedValue(new Error('unexpected leader'));
    const specialist = vi
      .spyOn(ipcBridge.team.sendMessageToAgent, 'invoke')
      .mockRejectedValue(new Error('unexpected specialist'));
    try {
      render(
        <TeamChatView
          team_id='sandbox'
          slot_id='0'
          isLeader
          organizationTeam
          conversation={{
            id: 'test',
            type: 'acp',
            name: 'Lead',
            created_at: 1,
            updated_at: 1,
            extra: { backend: 'antigravity', workspace: '/tmp' },
          }}
        />
      );
      await screen.findByTestId('mock-acp-chat');
      const props = acpChatMock.mock.calls.at(-1) as unknown as [
        { teamSendMessage: (p: { input: string; files: never[] }) => Promise<void> },
      ];
      await props[0].teamSendMessage({
        input:
          'change model of every antigravity cli to helium medium. also check for those teammate which can work on low parameter model without compromizing quality but to save cost. lets change the cli/model of all teammates. name all teammates and tell me what model they need to run to get the best result with low cost.',
        files: [],
      });
      expect(await screen.findByText('team.configModal.capacity.title')).toBeTruthy();
      fireEvent.click(await screen.findByRole('button', { name: 'OK' }));
      await waitFor(() => expect(screen.queryByText('team.configModal.capacity.title')).toBeNull());
      expect(options).toHaveBeenCalledTimes(assistants.length);
      expect(leader.mock.calls.length + specialist.mock.calls.length).toBe(0);
    } finally {
      for (const spy of [get, options, leader, specialist]) spy.mockRestore();
    }
  });

  it('routes a retry to the current team editor without starting a leader turn', async () => {
    usePresetAssistantInfoMock.mockReturnValue({ info: { name: 'Lead', backend: 'antigravity' } });
    const proposal = 'Marketing Agent → OpenRouter · minimax/minimax-m3.1-flash';
    const history = vi.spyOn(ipcBridge.database.getConversationMessages, 'invoke').mockResolvedValue({
      items: [
        { type: 'text', position: 'left', content: { content: proposal } },
        { type: 'text', position: 'left', content: { content: 'Online and standing by.' } },
      ],
    } as Awaited<ReturnType<typeof ipcBridge.database.getConversationMessages.invoke>>);
    const send = vi
      .spyOn(ipcBridge.team.sendMessage, 'invoke')
      .mockRejectedValue(new Error('unexpected provider call'));
    const open = vi.fn();
    try {
      render(
        <TeamChatView
          team_id='team'
          slot_id='lead'
          isLeader
          organizationTeam
          onTeamEditor={open}
          conversation={{
            id: 'leader-chat',
            type: 'acp',
            name: 'Lead',
            created_at: 1,
            updated_at: 1,
            extra: { backend: 'antigravity', workspace: '/tmp' },
          }}
        />
      );
      await screen.findByTestId('mock-acp-chat');
      const [props] = acpChatMock.mock.calls.at(-1) as unknown as [
        { teamSendMessage: (p: { input: string; files: never[] }) => Promise<void> },
      ];
      await props.teamSendMessage({ input: 'you try again to change cli and models of our team mates', files: [] });
      expect(history).toHaveBeenCalledWith(expect.objectContaining({ conversation_id: 'leader-chat' }));
      expect(open).toHaveBeenCalledWith(proposal);
      await props.teamSendMessage({
        input: 'change CLI and model of Marketing Agent to OpenRouter minimax/minimax-m3.1-flash',
        files: [],
      });
      expect(open).toHaveBeenCalledWith(proposal);
      expect(open).toHaveBeenCalledTimes(2);
      expect(history).toHaveBeenCalledOnce();
      await props.teamSendMessage({
        input: 'Assign antigravity CLI to old teammates and for image and thumbleng creator assign codes CLI.',
        files: [],
      });
      // Explicit CLI assignments route to showAdmin (parseCliAssignments) rather than the team editor.
      expect(await screen.findByText('team.configModal.capacity.title')).toBeTruthy();
      fireEvent.click(await screen.findByRole('button', { name: 'OK' }));
      await waitFor(() => expect(screen.queryByText('team.configModal.capacity.title')).toBeNull());
      expect(open).toHaveBeenCalledTimes(2);
      history.mockResolvedValueOnce({
        items: [
          {
            type: 'text',
            position: 'left',
            content: { content: 'To change teammate CLIs, attach `aionui-org` & restart this runtime' },
          },
        ],
      } as Awaited<ReturnType<typeof ipcBridge.database.getConversationMessages.invoke>>);
      await props.teamSendMessage({ input: 'retry\n\n<!-- AIONUI_TASK_BREAKDOWN -->\nInstructions', files: [] });
      expect(open).toHaveBeenCalledTimes(3);
      expect(send).not.toHaveBeenCalled();
    } finally {
      history.mockRestore();
      send.mockRestore();
    }
  });

  it('appends the leader delegation rule for standalone native team leaders', async () => {
    usePresetAssistantInfoMock.mockReturnValue({ info: { name: 'Lead', backend: 'antigravity' } });
    const sendSpy = vi.spyOn(ipcBridge.team.sendMessage, 'invoke').mockResolvedValue({
      message_id: 'm-1',
    } as Awaited<ReturnType<typeof ipcBridge.team.sendMessage.invoke>>);
    const getSpy = vi.spyOn(ipcBridge.team.get, 'invoke').mockResolvedValue({ assistants: [] } as never);
    try {
      render(
        <TeamChatView
          team_id='team-native'
          slot_id='slot-lead'
          isLeader
          conversation={{
            id: 'conv-lead',
            type: 'acp',
            name: 'Lead',
            created_at: 1,
            updated_at: 1,
            extra: { backend: 'antigravity', workspace: '/tmp' },
          }}
        />
      );
      await screen.findByTestId('mock-acp-chat');
      const props = acpChatMock.mock.calls.at(-1) as unknown as [
        { teamSendMessage: (p: { input: string; files: never[] }) => Promise<void> },
      ];
      await props[0].teamSendMessage({ input: 'Find the camera posture feature', files: [] });
      expect(sendSpy).toHaveBeenCalledOnce();
      const sentInput = sendSpy.mock.calls[0]?.[0]?.input ?? '';
      expect(sentInput).toContain('Find the camera posture feature');
      expect(sentInput).toContain(TEAM_LEADER_DELEGATION_RULE);
      expect(sentInput).toContain('team_task_create');
    } finally {
      sendSpy.mockRestore();
      getSpy.mockRestore();
    }
  });

  it('injects the leader delegation rule once when organization knowledge already includes it', async () => {
    usePresetAssistantInfoMock.mockReturnValue({ info: { name: 'Lead', backend: 'antigravity' } });
    const knowledgeSpy = vi
      .spyOn(orgTeamKnowledgeModule, 'buildOrgTeamKnowledge')
      .mockResolvedValue(`# Organization team assignment\n\n${TEAM_LEADER_DELEGATION_RULE}`);
    const sendSpy = vi.spyOn(ipcBridge.team.sendMessage, 'invoke').mockResolvedValue({
      message_id: 'm-2',
    } as Awaited<ReturnType<typeof ipcBridge.team.sendMessage.invoke>>);
    const getSpy = vi.spyOn(ipcBridge.team.get, 'invoke').mockResolvedValue({ assistants: [] } as never);
    try {
      render(
        <TeamChatView
          team_id='team-org'
          slot_id='slot-lead'
          isLeader
          organizationTeam
          conversation={{
            id: 'conv-lead-org',
            type: 'acp',
            name: 'Lead',
            created_at: 1,
            updated_at: 1,
            extra: { backend: 'antigravity', workspace: '/tmp' },
          }}
        />
      );
      await screen.findByTestId('mock-acp-chat');
      const props = acpChatMock.mock.calls.at(-1) as unknown as [
        { teamSendMessage: (p: { input: string; files: never[] }) => Promise<void> },
      ];
      await props[0].teamSendMessage({ input: 'Fix the posture guide', files: [] });
      expect(sendSpy).toHaveBeenCalledOnce();
      const sentInput = sendSpy.mock.calls[0]?.[0]?.input ?? '';
      expect(sentInput.split(TEAM_LEADER_DELEGATION_RULE)).toHaveLength(2);
    } finally {
      knowledgeSpy.mockRestore();
      sendSpy.mockRestore();
      getSpy.mockRestore();
    }
  });

  it('still injects the leader delegation rule when organization knowledge returns empty', async () => {
    usePresetAssistantInfoMock.mockReturnValue({ info: { name: 'Lead', backend: 'antigravity' } });
    const knowledgeSpy = vi.spyOn(orgTeamKnowledgeModule, 'buildOrgTeamKnowledge').mockResolvedValue('');
    const sendSpy = vi.spyOn(ipcBridge.team.sendMessage, 'invoke').mockResolvedValue({
      message_id: 'm-3',
    } as Awaited<ReturnType<typeof ipcBridge.team.sendMessage.invoke>>);
    const getSpy = vi.spyOn(ipcBridge.team.get, 'invoke').mockResolvedValue({ assistants: [] } as never);
    try {
      render(
        <TeamChatView
          team_id='team-org-missing'
          slot_id='slot-lead'
          isLeader
          organizationTeam
          conversation={{
            id: 'conv-lead-org-empty',
            type: 'acp',
            name: 'Lead',
            created_at: 1,
            updated_at: 1,
            extra: { backend: 'antigravity', workspace: '/tmp' },
          }}
        />
      );
      await screen.findByTestId('mock-acp-chat');
      const props = acpChatMock.mock.calls.at(-1) as unknown as [
        { teamSendMessage: (p: { input: string; files: never[] }) => Promise<void> },
      ];
      await props[0].teamSendMessage({ input: 'Explore repo', files: [] });
      expect(sendSpy).toHaveBeenCalledOnce();
      expect(sendSpy.mock.calls[0]?.[0]?.input).toContain(TEAM_LEADER_DELEGATION_RULE);
    } finally {
      knowledgeSpy.mockRestore();
      sendSpy.mockRestore();
      getSpy.mockRestore();
    }
  });

  it('does not append the leader delegation rule for teammate sends', async () => {
    usePresetAssistantInfoMock.mockReturnValue({ info: { name: 'Worker', backend: 'antigravity' } });
    const sendAgentSpy = vi.spyOn(ipcBridge.team.sendMessageToAgent, 'invoke').mockResolvedValue({
      message_id: 'm-4',
    } as Awaited<ReturnType<typeof ipcBridge.team.sendMessageToAgent.invoke>>);
    try {
      render(
        <TeamChatView
          team_id='team-native'
          slot_id='slot-worker'
          isLeader={false}
          conversation={{
            id: 'conv-worker',
            type: 'acp',
            name: 'Worker',
            created_at: 1,
            updated_at: 1,
            extra: { backend: 'antigravity', workspace: '/tmp' },
          }}
        />
      );
      await screen.findByTestId('mock-acp-chat');
      const props = acpChatMock.mock.calls.at(-1) as unknown as [
        { teamSendMessage: (p: { input: string; files: never[] }) => Promise<void> },
      ];
      await props[0].teamSendMessage({ input: 'Implement camera posture check', files: [] });
      expect(sendAgentSpy).toHaveBeenCalledOnce();
      expect(sendAgentSpy.mock.calls[0]?.[0]?.input).toBe('Implement camera posture check');
    } finally {
      sendAgentSpy.mockRestore();
    }
  });

  it('makes connected CLI choices available in a teammate composer and confirms switching CLI via popup', async () => {
    const onSwitchTeammate = vi.fn().mockResolvedValue(undefined);
    const teammate = {
      slot_id: 'slot-worker-1',
      conversation_id: 'conv-worker-1',
      role: 'teammate' as const,
      assistant_id: 'bare:aion',
      assistant_name: 'Frontend Engineer',
      assistant_backend: 'aionrs',
      status: 'idle' as const,
      context_reset: { supported: true, availability: 'ready' as const },
    };
    render(
      <TeamMemberCliControl
        team={{
          id: 'team-1',
          user_id: 'u1',
          name: 'Techie Guy',
          workspace: '/tmp',
          workspace_mode: 'shared',
          leader_assistant_id: 'bare:aion',
          assistants: [teammate],
          created_at: 1,
          updated_at: 1,
          mode: 'organization',
        }}
        assistant={teammate}
        onSwitchTeammate={onSwitchTeammate}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'team.organization.switchCli' }));
    expect(await screen.findByText('Antigravity')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Codex CLI'));
    expect(onSwitchTeammate).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Switch CLI' }));
    await waitFor(() =>
      expect(onSwitchTeammate).toHaveBeenCalledWith(
        teammate,
        expect.objectContaining({ assistantId: 'bare:codex', backend: 'codex', isGeneratedCli: true })
      )
    );
  });

  it('forwards the composer CLI control to non-leader teammates in both ACP and AionRS chats', async () => {
    usePresetAssistantInfoMock.mockReturnValue({ info: { name: 'Worker', backend: 'codex' } });
    const controlNode = <div data-testid='teammate-cli-control' />;

    const { rerender } = render(
      <TeamChatView
        team_id='team-1'
        slot_id='slot-worker'
        isLeader={false}
        leaderControl={controlNode}
        conversation={{
          id: 'conv-worker-acp',
          type: 'acp',
          name: 'Worker ACP',
          created_at: 1,
          updated_at: 1,
          extra: { backend: 'codex', workspace: '/tmp' },
        }}
      />
    );

    await screen.findByTestId('mock-acp-chat');
    expect(acpChatMock.mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({
        teamRuntime: expect.objectContaining({ leaderControl: controlNode }),
      })
    );

    rerender(
      <TeamChatView
        team_id='team-1'
        slot_id='slot-worker'
        isLeader={false}
        leaderControl={controlNode}
        conversation={{
          id: 'conv-worker-aionrs',
          type: 'aionrs',
          name: 'Worker AionRS',
          created_at: 1,
          updated_at: 1,
          extra: { workspace: '/tmp' },
          model: {
            id: 'provider-1',
            name: 'Provider',
            type: 'openai',
            api_key: '',
            api_base_url: '',
            use_model: 'model-1',
          },
        }}
      />
    );

    await screen.findByTestId('mock-aionrs-chat');
    expect(aionrsChatMock.mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({
        teamRuntime: expect.objectContaining({ leaderControl: controlNode }),
      })
    );
  });

  it('injects one-shot CLI handoff context on the first leader or teammate turn after a mid-chat CLI switch', async () => {
    usePresetAssistantInfoMock.mockReturnValue({ info: { name: 'Lead', backend: 'codex' } });
    const getMessagesSpy = vi.spyOn(ipcBridge.database.getConversationMessages, 'invoke').mockResolvedValue({
      items: [
        {
          id: 'm1',
          conversation_id: 'conv-handoff-lead',
          type: 'text',
          position: 'right',
          content: { content: 'Build the billing module' },
          created_at: 100,
        },
        {
          id: 'm2',
          conversation_id: 'conv-handoff-lead',
          type: 'text',
          position: 'left',
          content: { content: 'Invoice schema is done; next is webhook verification.' },
          created_at: 200,
        },
      ],
      hasMore: false,
    } as never);
    const sendLeaderSpy = vi.spyOn(ipcBridge.team.sendMessage, 'invoke').mockResolvedValue({
      message_id: 'ack-1',
    } as never);
    const sendAgentSpy = vi.spyOn(ipcBridge.team.sendMessageToAgent, 'invoke').mockResolvedValue({
      message_id: 'ack-2',
    } as never);
    const getTeamSpy = vi.spyOn(ipcBridge.team.get, 'invoke').mockResolvedValue({ assistants: [] } as never);

    try {
      const { unmount } = render(
        <TeamChatView
          team_id='team-handoff'
          slot_id='slot-lead'
          assistant_name='Lead'
          assistant_backend='codex'
          isLeader
          conversation={{
            id: 'conv-handoff-lead',
            type: 'acp',
            name: 'Lead',
            created_at: 1,
            updated_at: 300,
            extra: {
              backend: 'codex',
              workspace: '/tmp',
              cli_handoff_from: 'claude',
              cli_handoff_at: 300,
            },
          }}
        />
      );
      await screen.findByTestId('mock-acp-chat');
      const leaderProps = acpChatMock.mock.calls.at(-1) as unknown as [
        { teamSendMessage: (p: { input: string; files: never[] }) => Promise<void> },
      ];

      await leaderProps[0].teamSendMessage({ input: 'Proceed with webhook verification', files: [] });
      expect(sendLeaderSpy).toHaveBeenCalledTimes(1);
      const firstSent = sendLeaderSpy.mock.calls[0]?.[0]?.input ?? '';
      expect(firstSent).toContain('[[AION_CLI_HANDOFF]]');
      expect(firstSent).toContain('Build the billing module');
      expect(firstSent).toContain('Invoice schema is done; next is webhook verification.');
      expect(firstSent).toContain('Proceed with webhook verification');

      await leaderProps[0].teamSendMessage({ input: 'Now add unit tests', files: [] });
      expect(sendLeaderSpy).toHaveBeenCalledTimes(2);
      const secondSent = sendLeaderSpy.mock.calls[1]?.[0]?.input ?? '';
      expect(secondSent).not.toContain('[[AION_CLI_HANDOFF]]');
      expect(secondSent).toContain('Now add unit tests');
      unmount();

      render(
        <TeamChatView
          team_id='team-handoff'
          slot_id='slot-worker'
          assistant_name='Architect'
          assistant_backend='codex'
          isLeader={false}
          conversation={{
            id: 'conv-handoff-worker',
            type: 'acp',
            name: 'Architect',
            created_at: 1,
            updated_at: 300,
            extra: {
              backend: 'codex',
              workspace: '/tmp',
              cli_handoff_from: 'claude',
              cli_handoff_at: 400,
            },
          }}
        />
      );
      await screen.findByTestId('mock-acp-chat');
      const workerProps = acpChatMock.mock.calls.at(-1) as unknown as [
        { teamSendMessage: (p: { input: string; files: never[] }) => Promise<void> },
      ];

      await workerProps[0].teamSendMessage({ input: 'Continue implementing tests', files: [] });
      expect(sendAgentSpy).toHaveBeenCalledTimes(1);
      expect(sendAgentSpy.mock.calls[0]?.[0]?.slot_id).toBe('slot-worker');
      expect(sendAgentSpy.mock.calls[0]?.[0]?.input).toContain('[[AION_CLI_HANDOFF]]');
      expect(sendAgentSpy.mock.calls[0]?.[0]?.input).toContain('Continue implementing tests');
    } finally {
      getMessagesSpy.mockRestore();
      sendLeaderSpy.mockRestore();
      sendAgentSpy.mockRestore();
      getTeamSpy.mockRestore();
    }
  });
});
