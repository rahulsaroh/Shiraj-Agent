/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it, vi } from 'vitest';
import React from 'react';
import { within, render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { OrgTeamChatHeader } from '@/renderer/pages/organization/components/teamChat/OrgTeamChatHeader';
import { OrgTeamChatSlot } from '@/renderer/pages/organization/components/teamChat/OrgTeamChatSlot';
import { OrgMessageContent } from '@/renderer/pages/organization/components/teamChat/OrgMessageContent';
import { splitMessageActivity } from '@/renderer/pages/organization/components/teamChat/messageActivity';
import { SiderMemberRow } from '@/renderer/components/layout/Sider/SiderMemberRow';
import { TASK_BREAKDOWN_MARKER } from '@/common/chat/slash/antigravityCommands';
import { OrgCanvasToolbar } from '@/renderer/pages/organization/components/OrgCanvasToolbar';
import type { OrgTeamNode, OrgAgentMember, OrgConversation } from '@/types/organization';

const mockTranslate = (key: string, opts?: Record<string, unknown>): string => {
  let str = (opts?.defaultValue as string) || key;
  if (opts) {
    for (const [k, v] of Object.entries(opts)) {
      str = str.replace(`{{${k}}}`, String(v));
    }
  }
  return str;
};

vi.mock('@/renderer/services/i18n', () => ({
  default: {
    t: mockTranslate,
    i18n: { language: 'en-US' },
  },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: mockTranslate,
    i18n: { language: 'en-US' },
  }),
}));

let storeState: Record<string, unknown> = {};

vi.mock('@/renderer/pages/organization/store/useOrgStore', () => ({
  useOrgStore: () => storeState,
}));

const mockTeamLead: OrgAgentMember = {
  id: 'lead-1',
  name: 'Alice Lead',
  role: 'lead',
  title: 'Lead Architect',
  status: 'idle',
};

const mockHr: OrgAgentMember = {
  id: 'hr-1',
  name: 'Bob HR',
  role: 'hr',
  title: 'HR Coordinator',
  status: 'idle',
};

const mockSpecialist: OrgAgentMember = {
  id: 'spec-1',
  name: 'Charlie Dev',
  role: 'specialist',
  title: 'Senior Developer',
  status: 'idle',
};

const mockTeam: OrgTeamNode = {
  id: 'team-eng-core',
  departmentId: 'dept-1',
  name: 'Core Engineering',
  teamLeadAgent: mockTeamLead,
  hrCoordinatorAgent: mockHr,
  specialistMembers: [mockSpecialist],
  status: 'idle',
  lastActiveAt: Date.now(),
};

describe('Organization activity and canvas controls', () => {
  it.each(['working', 'queued_next', 'recently_finished', 'error'])(
    'shows the %s state for the actual teammate',
    (status) => {
      storeState = { nodeStatuses: { [mockSpecialist.id]: status } };
      const { container } = render(<SiderMemberRow member={mockSpecialist} isSelected={false} onNewChat={vi.fn()} />);
      expect(container.querySelector('[data-agent-status]')).toHaveAttribute('data-agent-status', status);
      expect(screen.getByText(status.replaceAll('_', ' '))).toBeVisible();
    }
  );

  it('does not light up a different teammate sharing the same assistant profile', () => {
    storeState = { nodeStatuses: { shared: 'working', other: 'working' } };
    const { container } = render(
      <SiderMemberRow
        member={{ ...mockSpecialist, backendSlotId: 'slot', canonicalAgentId: 'shared' }}
        isSelected={false}
        onNewChat={vi.fn()}
      />
    );
    expect(container.querySelector('[data-agent-status]')).toHaveAttribute('data-agent-status', 'idle');
  });

  it('minimizes and restores the command center without changing the viewport', () => {
    storeState = { hierarchy: { departments: [] }, nodeStatuses: {} };
    const onFitView = vi.fn();
    render(
      <OrgCanvasToolbar
        direction='TB'
        onToggleDirection={vi.fn()}
        onFitView={onFitView}
        onToggleExpandAll={vi.fn()}
        isAllExpanded
        onNewRootDepartment={vi.fn()}
        onNewProject={vi.fn()}
        onOpenSeedModal={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Minimize' }));
    expect(screen.queryByRole('radio', { name: 'Chat' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Restore controls' }));
    expect(screen.getByRole('radio', { name: 'Chat' })).toBeVisible();
    expect(onFitView).not.toHaveBeenCalled();
  });
});

describe('Organization message activity disclosure', () => {
  it('renders pending and completed checklist items as separate read-only checkboxes', () => {
    render(<OrgMessageContent content={'- [ ] Confirm the build starts\n\n- [x] Launched the build'} />);
    const checkboxes = screen.getAllByRole('checkbox');
    expect(checkboxes.map((checkbox) => (checkbox as HTMLInputElement).checked)).toEqual([false, true]);
    expect(checkboxes.every((checkbox) => (checkbox as HTMLInputElement).disabled)).toBe(true);
    expect(screen.queryByText(/\[x\]/)).not.toBeInTheDocument();
  });

  it('formats reply headings and tables without enabling unsafe HTML or links', () => {
    const { container } = render(
      <OrgMessageContent
        content={
          '### Immediate Handoffs Ready\n\n| Specialist | Task |\n| --- | --- |\n| **Pipeline Engineer** | Optimize pipeline |\n\n<script>window.untrusted = true</script>\n\n[Unsafe](javascript:alert(1))'
        }
      />
    );
    expect(screen.getByRole('heading', { name: 'Immediate Handoffs Ready' })).toBeVisible();
    expect(screen.getByRole('table')).toHaveTextContent('Pipeline Engineer');
    expect(container.querySelector('script, a[href^="javascript:"]')).toBeNull();
  });
  it('hides legacy notices by default while keeping the answer visible, and toggles both ways', () => {
    render(
      <OrgMessageContent
        content={
          'Agent is waiting for permission/answer: mcp wants to use: list_dir\n\n[Tool: list_dir] Executing list_dir in C:\\project\n\nProject overview'
        }
      />
    );
    const toggle = screen.getByRole('button', { name: 'Used tools' });
    expect(screen.getByText('Project overview')).toBeVisible();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(/Executing list_dir/)).not.toBeInTheDocument();
    fireEvent.click(toggle);
    expect(screen.getByText(/Executing list_dir/)).toBeVisible();
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(toggle);
    expect(screen.queryByText(/Executing list_dir/)).not.toBeInTheDocument();
  });

  it('does not hide errors or code examples that mention tool notices', () => {
    const content = '```text\n[Tool: read_file] example\n```\n[Inference Error: file unavailable]\nPlease retry.';
    render(<OrgMessageContent content={content} />);
    expect(screen.queryByRole('button', { name: 'Used tools' })).not.toBeInTheDocument();
    expect(splitMessageActivity(content)).toEqual({ reply: content, activity: '' });
  });

  it('keeps live activity collapsed as further tool notices and the answer arrive', () => {
    const { rerender } = render(<OrgMessageContent content={'[Tool: read_file] Reading'} />);
    rerender(<OrgMessageContent content={'[Tool: read_file] Reading\n[Tool: list_dir] Listing\nDone.'} />);
    expect(screen.getByRole('button', { name: 'Used tools' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(/Listing/)).not.toBeInTheDocument();
    expect(screen.getByText('Done.')).toBeVisible();
  });

  it('allows keyboard users to reveal and hide live step details', async () => {
    const user = userEvent.setup();
    render(<OrgMessageContent content='Reply' activityText='Reading file.ts' />);
    await user.tab();
    await user.keyboard('{Enter}');
    expect(screen.getByText('Reading file.ts')).toBeVisible();
    await user.keyboard(' ');
    expect(screen.queryByText('Reading file.ts')).not.toBeInTheDocument();
  });
});

describe('OrgTeamChatHeader', () => {
  it('renders team name, department tag, and all team member tabs', () => {
    const onSelectMember = vi.fn();
    const onChangeViewMode = vi.fn();

    render(
      <OrgTeamChatHeader
        team={mockTeam}
        departmentName='Engineering'
        members={[mockTeamLead, mockHr, mockSpecialist]}
        activeMemberId='lead-1'
        viewMode='parallel'
        onChangeViewMode={onChangeViewMode}
        onSelectMember={onSelectMember}
      />
    );

    expect(screen.getByTestId('unified-team-header')).toBeInTheDocument();
    expect(screen.getByText('Core Engineering')).toBeInTheDocument();
    expect(screen.queryByText('Engineering')).not.toBeInTheDocument();

    // The selected member appears only once in the header.
    expect(within(screen.getByTestId('unified-team-header')).getAllByText('Alice Lead')).toHaveLength(1);
    expect(screen.getByText('Bob HR')).toBeInTheDocument();
    expect(screen.getByText('Charlie Dev')).toBeInTheDocument();

    // Clicking a tab triggers selection
    fireEvent.click(screen.getByText('Bob HR'));
    expect(onSelectMember).toHaveBeenCalledWith('hr-1');
  });

  it('triggers view mode switch between parallel and single', () => {
    const onChangeViewMode = vi.fn();

    render(
      <OrgTeamChatHeader
        team={mockTeam}
        departmentName='Engineering'
        members={[mockTeamLead, mockHr, mockSpecialist]}
        activeMemberId='lead-1'
        viewMode='parallel'
        onChangeViewMode={onChangeViewMode}
        onSelectMember={vi.fn()}
      />
    );

    // Click single view mode button
    const singleButton = screen.getByText('Single');
    fireEvent.click(singleButton);
    expect(onChangeViewMode).toHaveBeenCalledWith('single');

    // Click parallel view mode button
    const parallelButton = screen.getByText('Parallel');
    fireEvent.click(parallelButton);
    expect(onChangeViewMode).toHaveBeenCalledWith('parallel');
    // Click active-only view mode button
    fireEvent.click(screen.getByText('Active only'));
    expect(onChangeViewMode).toHaveBeenCalledWith('active');
    fireEvent.click(screen.getByText('Board'));
    expect(onChangeViewMode).toHaveBeenCalledWith('board');
  });

  it('renders all teammates trigger, hides duplicate role labels, and supports editing', () => {
    const onEditMember = vi.fn();
    const mockDuplicateSpecialist: OrgAgentMember = {
      id: 'spec-dup',
      name: 'Asset Manager',
      role: 'Asset Manager',
      title: 'Asset Manager',
      status: 'idle',
    };

    render(
      <OrgTeamChatHeader
        team={mockTeam}
        departmentName='Engineering'
        members={[mockTeamLead, mockDuplicateSpecialist]}
        activeMemberId='spec-dup'
        viewMode='parallel'
        onChangeViewMode={vi.fn()}
        onSelectMember={vi.fn()}
        onEditMember={onEditMember}
      />
    );

    // All Teammates button is present
    expect(screen.getByText('All Teammates')).toBeInTheDocument();

    // Asset Manager name is shown, but duplicate uppercase role badge is not rendered
    const nameEls = screen.getAllByText('Asset Manager');
    expect(nameEls.length).toBeGreaterThan(0);
    // Role badge should not appear separately as 'ASSET MANAGER'
    expect(screen.queryByText('ASSET MANAGER')).not.toBeInTheDocument();

    // Edit button on tab triggers onEditMember
    const editBtns = screen.getAllByLabelText('Edit teammate');
    expect(editBtns.length).toBeGreaterThan(0);
    fireEvent.click(editBtns[0]);
    expect(onEditMember).toHaveBeenCalled();
  });

  it('selects a specialist from the roster and closes the popup', async () => {
    const user = userEvent.setup();
    const onSelectMember = vi.fn();
    render(
      <OrgTeamChatHeader
        team={mockTeam}
        members={[mockTeamLead, mockSpecialist]}
        activeMemberId='lead-1'
        viewMode='single'
        onChangeViewMode={vi.fn()}
        onSelectMember={onSelectMember}
      />
    );
    const trigger = screen.getByRole('button', { name: /All Teammates/ });
    await user.click(trigger);
    const choices = await screen.findAllByRole('button', { name: /Charlie Dev/ });
    await waitFor(() => expect(getComputedStyle(choices[choices.length - 1]).pointerEvents).not.toBe('none'));
    await user.click(choices[choices.length - 1]);
    expect(onSelectMember).toHaveBeenCalledWith('spec-1');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('OrgTeamChatSlot', () => {
  const mockConversation: OrgConversation = {
    id: 'conv-1',
    title: 'Alice Lead - Chat',
    type: 'agent_direct',
    sourceNodeId: 'team-eng-core',
    targetNodeId: 'lead-1',
    teamId: 'team-eng-core',
    targetAgentId: 'lead-1',
    timestamp: Date.now(),
    summary: '',
    messages: [
      {
        id: 'msg-1',
        sender: 'User',
        role: 'user',
        content: 'Hello team lead',
        timestamp: Date.now() - 1000,
      },
      {
        id: 'msg-2',
        sender: 'Alice Lead',
        role: 'assistant',
        content: 'Hi! Ready to coordinate tasks.',
        timestamp: Date.now(),
      },
    ],
  };

  it('renders member header with role tag and message history', () => {
    const onToggleFullscreen = vi.fn();
    const onSendMessage = vi.fn();

    render(
      <OrgTeamChatSlot
        member={mockTeamLead}
        team={mockTeam}
        conversation={mockConversation}
        isLeader={true}
        isHr={false}
        isFullscreen={false}
        isExecuting={false}
        onToggleFullscreen={onToggleFullscreen}
        onSendMessage={onSendMessage}
        onSelectModel={vi.fn()}
      />
    );

    expect(screen.getAllByText('Alice Lead').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('LEAD')).toBeInTheDocument();
    expect(screen.getByText('Hello team lead')).toBeInTheDocument();
    expect(screen.getByText('Hi! Ready to coordinate tasks.')).toBeInTheDocument();
  });

  it('keeps fullscreen available in the compact actions menu', async () => {
    const onToggleFullscreen = vi.fn();

    render(
      <OrgTeamChatSlot
        member={mockHr}
        team={mockTeam}
        conversation={mockConversation}
        isLeader={false}
        isHr={true}
        isFullscreen={false}
        isExecuting={false}
        onToggleFullscreen={onToggleFullscreen}
        onSendMessage={vi.fn()}
        onSelectModel={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    const fullscreenBtn = await screen.findByRole('button', { name: /Full screen/i });
    fireEvent.click(fullscreenBtn);
    expect(onToggleFullscreen).toHaveBeenCalledTimes(1);
  });

  it('sends message when user types and sends', async () => {
    const onSendMessage = vi.fn().mockResolvedValue(undefined);

    render(
      <OrgTeamChatSlot
        member={mockSpecialist}
        team={mockTeam}
        conversation={mockConversation}
        isLeader={false}
        isHr={false}
        isFullscreen={false}
        isExecuting={false}
        onToggleFullscreen={vi.fn()}
        onSendMessage={onSendMessage}
        onSelectModel={vi.fn()}
      />
    );

    const textarea = screen.getByPlaceholderText(/Message Charlie Dev/i);
    fireEvent.change(textarea, { target: { value: 'Analyze performance' } });

    const sendButton = screen.getByRole('button', { name: /Send/i });
    fireEvent.click(sendButton);

    expect(onSendMessage).toHaveBeenCalledWith('Analyze performance');
  });

  it('keeps a numbered draft editable while the teammate is working', () => {
    const onSendMessage = vi.fn();
    const props = {
      member: mockSpecialist,
      team: mockTeam,
      conversation: mockConversation,
      isLeader: false,
      isHr: false,
      isFullscreen: false,
      onToggleFullscreen: vi.fn(),
      onSendMessage,
      onSelectModel: vi.fn(),
    };
    const { rerender } = render(<OrgTeamChatSlot {...props} isExecuting />);
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: '1. Check layout' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(input).toHaveValue('1. Check layout\n2. ');
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    rerender(<OrgTeamChatSlot {...props} isExecuting={false} />);
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSendMessage).toHaveBeenCalledWith('1. Check layout');
  });

  it('renders tool activity summary for persisted/live edits and strips task breakdown markers in slot messages', () => {
    const slotConv: OrgConversation = {
      ...mockConversation,
      messages: [
        {
          id: 'u-slot',
          sender: 'User',
          role: 'user',
          content: `Create helper file\n\n${TASK_BREAKDOWN_MARKER}\nWork one by one.`,
          timestamp: Date.now(),
        },
        {
          id: 'a-slot',
          sender: 'Charlie Dev',
          role: 'assistant',
          content: 'Created the helper.',
          timestamp: Date.now(),
          durationMs: 42000,
          toolMessages: [
            {
              id: 't-slot-1',
              msg_id: 'm-slot-1',
              conversation_id: 'conv-1',
              type: 'tool_group',
              created_at: 1000,
              content: [
                {
                  call_id: 'call-create-1',
                  name: 'WriteFile',
                  description: 'Create helper.ts',
                  status: 'Success',
                  renderOutputAsMarkdown: false,
                  result_display: {
                    file_name: 'src/helper.ts',
                    file_diff:
                      '--- /dev/null\n+++ b/src/helper.ts\n@@ -0,0 +1,2 @@\n+export const x = 1;\n+export const y = 2;\n',
                  },
                },
              ],
            } as any,
          ],
        },
      ],
    };

    render(
      <OrgTeamChatSlot
        member={mockSpecialist}
        team={mockTeam}
        conversation={slotConv}
        isLeader={false}
        isHr={false}
        isFullscreen={false}
        isExecuting={false}
        onToggleFullscreen={vi.fn()}
        onSendMessage={vi.fn()}
        onSelectModel={vi.fn()}
      />
    );

    expect(screen.getByText('Create helper file')).toBeInTheDocument();
    expect(screen.queryByText(TASK_BREAKDOWN_MARKER)).not.toBeInTheDocument();
    expect(screen.queryByTestId('activity-summary')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Used tools' }));
    expect(screen.getByTestId('activity-summary')).toBeInTheDocument();
    expect(screen.getByText('helper.ts')).toBeInTheDocument();
    expect(screen.getByText('+2')).toBeInTheDocument();
  });
});

describe('OrgChatView with Team Chat Mode', () => {
  it('renders all team members side by side when chatting with team leader or HR', async () => {
    const { OrgChatView } = await import('@/renderer/pages/organization/components/OrgChatView');
    const { MemoryRouter } = await import('react-router-dom');

    const leadConversation: OrgConversation = {
      id: 'conv-lead-1',
      title: 'Alice Lead - Chat',
      type: 'agent_direct',
      sourceNodeId: 'team-eng-core',
      targetNodeId: 'lead-1',
      teamId: 'team-eng-core',
      targetAgentId: 'lead-1',
      timestamp: Date.now(),
      summary: '',
      messages: [],
    };

    const mockHierarchy: OrgHierarchy = {
      rootCeo: {
        id: 'root-ceo',
        name: 'Root CEO',
        parentId: null,
        ceoAgent: { id: 'ceo-1', name: 'CEO', role: 'ceo', status: 'idle' },
        status: 'idle',
        lastActiveAt: 1,
        workspacePath: '/root',
      },
      departments: [
        {
          id: 'dept-1',
          name: 'Engineering',
          parentDepartmentId: 'root-ceo',
          status: 'idle',
          lastActiveAt: 1,
          linkedProjects: [],
          departmentCeoAgent: { id: 'dept-head-1', name: 'Dept Head', role: 'department_head', status: 'idle' },
          teams: [mockTeam],
        },
      ],
      lastUpdated: 1,
    };

    // Mock store state
    storeState = {
      hierarchy: mockHierarchy,
      projects: [],
      conversations: [leadConversation],
      selectedConversationId: 'conv-lead-1',
      selectedTeamId: 'team-eng-core',
      setSelectedConversationId: vi.fn(),
      setOrgViewMode: vi.fn(),
      setSelectedDepartment: vi.fn(),
      setSelectedTeam: vi.fn(),
      setSelectedProject: vi.fn(),
      addOrgConversation: vi.fn(),
      addDepartment: vi.fn(),
      addSubTeam: vi.fn(),
      addOrgProject: vi.fn(),
      addTeamMember: vi.fn(),
      updateNodeStatus: vi.fn(),
      touchNodeActivity: vi.fn(),
      updateAgentModel: vi.fn(),
      updateRootCeo: vi.fn(),
      openChatError: null,
      clearOpenChatError: vi.fn(),
      autoApprovePermissions: 'off',
      setAutoApprovePermissions: vi.fn(),
    };

    render(
      <MemoryRouter>
        <OrgChatView />
      </MemoryRouter>
    );

    // The header shows the team title without a folder path.
    expect(screen.getByTestId('unified-team-header')).toBeInTheDocument();
    expect(screen.getByText('Core Engineering')).toBeInTheDocument();

    // All 3 team members are present in the side-by-side view
    expect(screen.getAllByText('Alice Lead').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Bob HR').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Charlie Dev').length).toBeGreaterThanOrEqual(1);

    // View toggle is present with Parallel and Single
    expect(screen.getByText('Parallel')).toBeInTheDocument();
    expect(screen.getByText('Single')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Board'));
    expect(screen.getByTestId('org-member-board')).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Message Bob HR...')).toBeNull();

    // Toggle to Single mode
    fireEvent.click(screen.getByText('Single'));

    // In single mode, the single full-screen member is active
    expect(screen.getAllByText('Alice Lead').length).toBeGreaterThanOrEqual(1);
    fireEvent.click(screen.getByRole('button', { name: /Bob HR/, pressed: false }));
    expect(screen.getByRole('button', { name: /Bob HR/, pressed: true })).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Message Bob HR...')).toBeVisible();

    fireEvent.keyDown(window, { key: 'ArrowRight', altKey: true });
    expect(screen.getByPlaceholderText('Message Charlie Dev...')).toBeVisible();
    fireEvent.click(screen.getByText('Parallel'));
    expect(screen.getByRole('button', { name: /Charlie Dev/, pressed: true })).toBeInTheDocument();
  });

  describe('SiderMemberRow', () => {
    it('does not display "No chats yet." and handles selection & new chat separately', () => {
      const onSelectMember = vi.fn();
      const onNewChat = vi.fn();
      const onToggleCollapse = vi.fn();

      const { rerender } = render(
        <SiderMemberRow
          member={mockSpecialist}
          isSelected={false}
          hasChats={false}
          onSelectMember={onSelectMember}
          onNewChat={onNewChat}
        />
      );

      // Verify no "No chats yet." text exists
      expect(screen.queryByText(/no chats/i)).not.toBeInTheDocument();

      // Click member row -> onSelectMember
      fireEvent.click(screen.getByText('Charlie Dev'));
      expect(onSelectMember).toHaveBeenCalledTimes(1);

      // Click '+' icon -> onNewChat
      const newChatBtn = screen.getByRole('button', { name: /new chat with charlie dev/i });
      fireEvent.click(newChatBtn);
      expect(onNewChat).toHaveBeenCalledTimes(1);

      // When hasChats is true and onToggleCollapse provided, collapse button is shown
      rerender(
        <SiderMemberRow
          member={mockSpecialist}
          isSelected={false}
          hasChats={true}
          isCollapsed={false}
          onToggleCollapse={onToggleCollapse}
          onSelectMember={onSelectMember}
          onNewChat={onNewChat}
        />
      );

      const collapseBtn = screen.getByTitle('Collapse chats');
      expect(collapseBtn).toBeInTheDocument();
      fireEvent.click(collapseBtn);
      expect(onToggleCollapse).toHaveBeenCalledTimes(1);
    });
  });
});
