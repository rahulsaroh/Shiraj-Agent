/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { SWRConfig } from 'swr';
import { ipcBridge } from '@/common';
import {
  ConversationHistoryContext,
  type ConversationHistoryContextValue,
} from '@/renderer/hooks/context/ConversationHistoryContext';
import type { TChatConversation } from '@/common/config/storage';
import type { TTeam } from '@/common/types/team/teamTypes';
import type { OrgHierarchy, OrgProject } from '@/types/organization';
import { resetLifeLayoutStoreForTest } from '@/renderer/pages/organization/ecosystem/store';
import { resetOrgCardPopoutStoreForTest } from '@/renderer/pages/organization/popout';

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

const { openChatMock } = vi.hoisted(() => ({
  openChatMock: vi.fn(() => ({ ok: true }) as { ok: boolean; error?: string }),
}));

let storeState: Record<string, unknown>;

vi.mock('@/renderer/pages/organization/store/useOrgStore', () => ({
  useOrgStore: () => storeState,
}));

vi.mock('@/renderer/pages/organization/store/useOrgTelemetryStore', () => ({
  initTelemetryBridge: vi.fn(),
}));

vi.mock('react-i18next', async (importOriginal) => ({
  ...((await importOriginal()) as typeof import('react-i18next')),
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) =>
      String(opts?.defaultValue || key).replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(opts?.[name] ?? '')),
  }),
}));

vi.mock('@/renderer/hooks/agent/useModelProviderList', () => ({
  useModelProviderList: () => ({
    providers: [],
    getAvailableModels: () => [],
    formatModelLabel: (model: string) => model,
  }),
}));

import OrganizationSiderContent from '@/renderer/components/layout/Sider/OrganizationSiderContent';
import siderStyles from '@/renderer/components/layout/Sider/Sider.module.css';
import { OrgChatErrorPanel } from '@/renderer/pages/organization/components/OrgChatView';
import {
  getPinnedPrimaryPane,
  getSplitPanes,
  getSplitSiderScopeOverride,
  openBlankSplitPane,
  openSplitPane,
  resetSplitPanesForTest,
  setPinnedPrimaryPane,
  setSplitSiderScopeOverride,
} from '@/renderer/pages/conversation/splitViewStore';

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

const renderSider = () =>
  render(
    <MemoryRouter>
      <OrganizationSiderContent collapsed={false} siderTooltipProps={{}} />
    </MemoryRouter>
  );

describe('OrganizationSiderContent openChat wiring', () => {
  beforeEach(() => {
    localStorage.clear();
    resetLifeLayoutStoreForTest();
    resetOrgCardPopoutStoreForTest();
    resetSplitPanesForTest();
    openChatMock.mockClear();
    storeState = {
      hierarchy: makeHierarchy(),
      projects: [makeProject()],
      conversations: [],
      cronJobs: [],
      nodeStatuses: {},
      updateNodeStatus: vi.fn(),
      addOrgConversation: vi.fn(),
      deleteOrgConversation: vi.fn(),
      renameOrgConversation: vi.fn(),
      addDepartment: vi.fn(),
      updateDepartment: vi.fn(),
      addSubTeam: vi.fn(),
      addOrgProject: vi.fn(),
      addTeamMember: vi.fn(),
      updateRootCeo: vi.fn(),
      selectedDepartmentId: 'dept-1',
      selectedTeamId: 'team-1',
      selectedProjectId: null,
      setSelectedDepartment: vi.fn(),
      setSelectedTeam: vi.fn(),
      setSelectedProject: vi.fn(),
      clearOrgSelection: vi.fn(),
      orgViewMode: 'chat',
      setOrgViewMode: vi.fn(),
      selectedConversationId: null,
      setSelectedConversationId: vi.fn(),
      openChat: openChatMock,
      openTeamChat: vi.fn(async () => undefined),
      activeFilter: 'all',
      setActiveFilter: vi.fn(),
    };
  });

  it.each([
    { name: 'YouTube', description: 'Video production', icon: 'youtube' },
    { name: 'App Development', description: '', icon: 'code' },
    { name: 'North Star', description: 'Payroll and accounting', icon: 'finance' },
    { name: 'North Star', description: '', icon: 'department' },
  ])('assigns $icon to a department from its details', ({ name, description, icon }) => {
    const department = storeState.hierarchy.departments[0];
    Object.assign(department, { name, description, workspacePath: null });

    renderSider();

    expect(screen.getByLabelText(`Open overview for ${name}`).querySelector('[data-department-icon]')).toHaveAttribute(
      'data-department-icon',
      icon
    );
  });

  it.each([
    { working: false, nodeStatuses: {}, workingConversationIds: [] },
    { working: true, nodeStatuses: { 'team-1': 'working' }, workingConversationIds: [] },
    { working: true, nodeStatuses: {}, workingConversationIds: ['dept-chat'] },
  ])('uses the working highlight only for live department activity ($working)', (activity) => {
    storeState.nodeStatuses = activity.nodeStatuses;
    storeState.workingConversationIds = activity.workingConversationIds;
    storeState.conversations = [{ id: 'dept-chat', departmentId: 'dept-1', messages: [] }];

    renderSider();

    const card = screen.getByLabelText('Open overview for Engineering').closest(`.${siderStyles.deptCard}`);
    expect(card?.classList.contains(siderStyles.deptCardWorking)).toBe(activity.working);
  });

  it('shows zero active projects when a working team has a selected but empty project chat', () => {
    storeState.activeFilter = 'active';
    storeState.nodeStatuses = { 'team-1': 'working' };
    storeState.selectedProjectId = 'proj-1';
    storeState.selectedConversationId = 'empty-chat';
    storeState.conversations = [
      { id: 'empty-chat', projectId: 'proj-1', backendTeamId: 'native-team', messages: [], summary: '' },
    ];

    renderSider();

    expect(screen.getByRole('button', { name: 'Active 0' })).toHaveTextContent('Active 0');
    expect(screen.queryByLabelText('Open overview for Engineering')).toBeNull();
  });

  it.each([
    { messages: [{ role: 'user', content: 'Plan the project.' }] },
    { messages: [], backendTeamId: 'native-team', summary: 'Plan the project.' },
    { backendTeamId: 'native-team', summary: 'Plan the project.' },
  ])('shows only projects with a sent prompt under Active', (chat) => {
    storeState.activeFilter = 'active';
    storeState.projects = [makeProject(), { ...makeProject(), id: 'proj-2', name: 'Untouched Project' }];
    storeState.conversations = [
      { ...chat, id: 'project-chat', title: 'Project planning', projectId: 'proj-1', timestamp: 1 },
    ];

    renderSider();

    expect(screen.getByRole('button', { name: 'Active 1' })).toHaveTextContent('Active 1');
    expect(screen.getByLabelText('Open chat with Project One')).toBeInTheDocument();
    expect(screen.queryByText('Untouched Project')).toBeNull();
  });

  it.each([
    { messages: [{ role: 'user', content: 'hi' }] },
    { messages: [], backendTeamId: 'dept-native-team', summary: 'hi', type: 'team_execution' },
  ])('counts department-level chats with a sent prompt under Active', (chat) => {
    storeState.activeFilter = 'active';
    storeState.conversations = [
      { ...chat, id: 'dept-head-chat', title: 'Department sync', departmentId: 'dept-1', timestamp: 1 },
    ];

    renderSider();

    expect(screen.getByRole('button', { name: 'Active 1' })).toHaveTextContent('Active 1');
    expect(screen.getByLabelText('Open overview for Engineering')).toBeInTheDocument();
    expect(screen.getByText('Department sync')).toBeInTheDocument();
  });

  it('opens the department overview from the department row', () => {
    renderSider();
    fireEvent.click(screen.getByLabelText('Open overview for Engineering'));
    expect(storeState.setSelectedDepartment).toHaveBeenCalledWith('dept-1');
    expect(storeState.setOrgViewMode).toHaveBeenCalledWith('home');
  });

  it('opens the department merge form from a visible duplicate warning', () => {
    const hierarchy = makeHierarchy();
    const department = hierarchy.departments[0]!;
    storeState.hierarchy = {
      ...hierarchy,
      departments: [department, { ...department, id: 'dept-duplicate', teams: [] }],
    };
    storeState.members = [];

    renderSider();
    const [warning] = screen.getAllByTestId('duplicate-badge');
    expect(warning).toBeVisible();
    fireEvent.click(warning);
    expect(within(screen.getByRole('dialog')).getByText('Merge into another department')).toBeVisible();
  });

  it('starts with department chats and team details collapsed after reopening the department', () => {
    renderSider();
    expect(screen.getByLabelText('Expand: Chats')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('team.organization.teammates'));
    fireEvent.click(screen.getByLabelText('Expand: Core Team'));
    expect(screen.getByLabelText('Collapse: Core Team')).toBeTruthy();

    fireEvent.click(screen.getByLabelText('Collapse', { selector: 'span[aria-expanded]' }));
    fireEvent.click(screen.getByLabelText('Expand', { selector: 'span[aria-expanded]' }));
    expect(screen.getByLabelText('Expand: Core Team')).toBeTruthy();
  });

  it('expands a project to show its chats only', () => {
    storeState.conversations = [
      {
        id: 'project-chat',
        title: 'Project planning chat',
        projectId: 'proj-1',
        type: 'team_execution',
        timestamp: 1,
        messages: [{ role: 'user', content: 'Plan the project.' }],
      },
    ];
    renderSider();
    fireEvent.click(screen.getByLabelText('Projects'));
    expect(screen.queryByText('Project planning chat')).toBeNull();
    fireEvent.click(screen.getByLabelText('Expand: Project One'));
    expect(screen.getByText('Project planning chat')).toBeTruthy();
    expect(screen.queryByText('Member')).toBeNull();
  });

  it('collapses department rows and resets expanded team details', () => {
    renderSider();
    fireEvent.click(screen.getByLabelText('team.organization.teammates'));
    fireEvent.click(screen.getByLabelText('Expand: Core Team'));

    fireEvent.click(screen.getByRole('button', { name: 'team.organization.collapseAll' }));
    expect(screen.getByLabelText('Open overview for Engineering')).toBeVisible();
    expect(screen.queryByLabelText('Collapse: Core Team')).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Expand', { selector: 'span[aria-expanded]' }));
    expect(screen.getByLabelText('Expand: Core Team')).toBeVisible();
  });

  it('returns the expanded CEO history to the recent chats', () => {
    storeState.conversations = [1, 2, 3].map((timestamp) => ({
      id: `ceo-${timestamp}`,
      title: `CEO chat ${timestamp}`,
      type: 'ceo_directive',
      timestamp,
      messages: [{ role: 'user', content: 'A task for the CEO' }],
    }));
    renderSider();
    fireEvent.click(screen.getByRole('button', { name: 'Show all (3)' }));
    expect(screen.getByText('CEO chat 1')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'team.organization.collapseAll' }));
    expect(screen.queryByText('CEO chat 1')).not.toBeInTheDocument();
    expect(screen.getByText('CEO chat 3')).toBeVisible();
  });

  it('opens overview from the department header and starts department head chat from the menu', () => {
    renderSider();
    fireEvent.click(screen.getByLabelText('Open overview for Engineering'));
    expect(storeState.setSelectedDepartment).toHaveBeenCalledWith('dept-1');
    expect(storeState.setOrgViewMode).toHaveBeenCalledWith('home');

    openChatMock.mockClear();
    fireEvent.click(screen.getByLabelText('More actions'));
    fireEvent.click(screen.getByText('Talk to Department Head'));
    expect(openChatMock).toHaveBeenCalledWith({ type: 'department_head', id: 'dept-1' });

    openChatMock.mockClear();
    fireEvent.click(screen.getByLabelText('More actions'));
    fireEvent.click(screen.getByText('New Chat with Department Head'));
    expect(openChatMock).toHaveBeenCalledWith({ type: 'department_head', id: 'dept-1', createNew: true });
  });

  it('shows department head chats inside the expanded department card and selects them on click', () => {
    storeState.conversations = [
      {
        id: 'conv-dept-1',
        title: 'Q4 Roadmap',
        type: 'agent_direct',
        departmentId: 'dept-1',
        sourceNodeId: 'dept-1',
        targetNodeId: 'dept-1',
        targetAgentId: 'agent-dept-head',
        targetRole: 'department_head',
        messages: [{ id: 'm1', role: 'user', content: 'Plan Q4', timestamp: 1 }],
        timestamp: 20,
      },
    ];
    renderSider();
    fireEvent.click(screen.getByLabelText('Expand: Chats'));
    expect(screen.getByText('Q4 Roadmap')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Q4 Roadmap'));
    expect(storeState.setSelectedConversationId).toHaveBeenCalledWith('conv-dept-1');
  });

  it('asks for confirmation before deleting a department chat', () => {
    storeState.conversations = [
      {
        id: 'chat-to-delete',
        title: 'Old chat',
        type: 'agent_direct',
        departmentId: 'dept-1',
        targetNodeId: 'dept-1',
        messages: [{ id: 'm1', role: 'user', content: 'Hello', timestamp: 1 }],
        timestamp: 1,
      },
    ];
    renderSider();
    fireEvent.click(screen.getByLabelText('Expand: Chats'));
    fireEvent.click(screen.getByLabelText('team.organization.moreActions'));
    fireEvent.click(screen.getByText('common.delete'));
    expect(storeState.deleteOrgConversation).not.toHaveBeenCalled();
    expect(screen.getByText('team.organization.deleteChatConfirm')).toBeInTheDocument();
  });

  it('opens the project head chat from the project row and selects the project', () => {
    renderSider();
    fireEvent.click(screen.getByLabelText('Projects'));
    fireEvent.click(screen.getByLabelText('Open chat with Project One'));
    expect(openChatMock).toHaveBeenCalledWith({ type: 'project_head', id: 'proj-1' });
    expect(storeState.setSelectedProject).toHaveBeenCalledWith('proj-1');
  });

  it('shows leads first and lets the user reveal and hide their assistants', () => {
    renderSider();
    fireEvent.click(screen.getByLabelText('team.organization.teammates'));
    fireEvent.click(screen.getByLabelText('Expand: Core Team'));
    expect(screen.getByText('Lead')).toBeInTheDocument();
    expect(screen.queryByText('Member')).not.toBeInTheDocument();
    const toggle = screen.getByLabelText('team.organization.memberAssistantsLabel');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(screen.getByText('Member')).toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(toggle);
    expect(screen.queryByText('Member')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Collapse: Core Team')).toBeInTheDocument();
    expect(storeState.openTeamChat).not.toHaveBeenCalled();
  });

  it('shows native chats under their team even though messages are stored in the backend', () => {
    storeState.conversations = ['First task', 'Second task'].map((title, index) => ({
      id: `chat-${index}`,
      title,
      teamId: 'team-1',
      departmentId: 'dept-1',
      backendTeamId: `runtime-${index}`,
      type: 'team_execution',
      sourceNodeId: 'team-1',
      targetNodeId: 'team-1',
      messages: [],
      timestamp: index + 1,
    }));
    renderSider();
    fireEvent.click(screen.getByLabelText('Expand: Chats'));
    expect(screen.getByText('First task')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Second task'));
    expect(storeState.setSelectedConversationId).toHaveBeenCalledWith('chat-1');
    expect(storeState.setSelectedProject).toHaveBeenCalledWith(null);
  });

  it('shows the team roster without offering a new direct member chat', () => {
    renderSider();
    fireEvent.click(screen.getByLabelText('team.organization.teammates'));
    fireEvent.click(screen.getByLabelText('Expand: Core Team'));
    fireEvent.click(screen.getByLabelText('team.organization.memberAssistantsLabel'));
    fireEvent.click(screen.getByText('Member'));
    expect(openChatMock).not.toHaveBeenCalled();

    expect(screen.queryByLabelText('New chat with Member')).not.toBeInTheDocument();
  });

  it('does not open a chat when the expand chevron is clicked', () => {
    renderSider();
    fireEvent.click(screen.getByLabelText('team.organization.teammates'));
    fireEvent.click(screen.getByLabelText('Collapse', { selector: 'span[aria-expanded]' }));
    expect(openChatMock).not.toHaveBeenCalled();
  });

  it('shows projects without teammates in the Projects tab and collapses project chats without opening project chat', () => {
    storeState.conversations = [
      {
        id: 'conv-proj-1',
        title: 'Project Kickoff',
        type: 'agent_direct',
        departmentId: 'dept-1',
        projectId: 'proj-1',
        sourceNodeId: 'proj-1',
        targetNodeId: 'proj-1',
        targetAgentId: 'agent-proj-head',
        targetRole: 'project_head',
        messages: [{ id: 'm1', role: 'user', content: 'Kickoff', timestamp: 1 }],
        timestamp: 20,
      },
    ];

    renderSider();
    fireEvent.click(screen.getByLabelText('Projects'));
    expect(screen.getByText('Project One')).toBeInTheDocument();
    expect(screen.queryByText('Member')).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Expand: Project One'));
    expect(screen.getByText('Project Kickoff')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Collapse: Project One'));
    expect(screen.queryByText('Project Kickoff')).not.toBeInTheDocument();
    expect(openChatMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByLabelText('Expand: Project One'));
    expect(screen.getByText('Project Kickoff')).toBeInTheDocument();
  });

  it('shows the collapse button on an empty department header', () => {
    const emptyHierarchy = makeHierarchy();
    emptyHierarchy.departments[0].teams = [];
    storeState.hierarchy = emptyHierarchy;
    storeState.projects = [];

    renderSider();
    fireEvent.click(screen.getByLabelText('team.organization.teammates'));
    fireEvent.click(screen.getByLabelText('Collapse', { selector: 'span[aria-expanded]' }));
    expect(screen.queryByText('No teams in this department yet.')).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Expand', { selector: 'span[aria-expanded]' }));
    expect(screen.getByText('No teams in this department yet.')).toBeInTheDocument();
  });

  it('does not open a chat when the row menu button or its items are clicked', () => {
    renderSider();
    fireEvent.click(screen.getByLabelText('More actions'));
    fireEvent.click(screen.getByText('Edit Department'));
    expect(openChatMock).not.toHaveBeenCalled();
  });

  it('pops out Organization Canvas on click by default and switches inline on Alt+Click', async () => {
    const setOrgViewMode = vi.fn();
    storeState.setOrgViewMode = setOrgViewMode;
    renderSider();
    fireEvent.click(screen.getByTestId('sider-org-quick-links-more-toggle'));
    const canvasBtn = screen.getByRole('button', { name: 'Organization Canvas' });

    // Default click opens pop-out window without changing main window view mode
    fireEvent.click(canvasBtn);
    await waitFor(() => {
      expect(screen.getByTestId('sider-popout-status-canvas')).toHaveAttribute('data-popout-status', 'open');
    });
    expect(setOrgViewMode).not.toHaveBeenCalled();

    // Alt+Click opens inline in main window
    fireEvent.click(canvasBtn, { altKey: true });
    expect(setOrgViewMode).toHaveBeenCalledWith('canvas');
  });

  it('renders the primary Life card (pop-out by default + inline button) and expands secondary org views on demand', async () => {
    const setOrgViewMode = vi.fn();
    storeState.setOrgViewMode = setOrgViewMode;
    renderSider();

    const lifeCard = screen.getByTestId('sider-org-life-card');
    expect(lifeCard).toBeInTheDocument();
    fireEvent.click(lifeCard);
    await waitFor(() => {
      expect(screen.getByTestId('sider-popout-status-life')).toHaveAttribute('data-popout-status', 'open');
    });
    expect(setOrgViewMode).not.toHaveBeenCalled();

    // Secondary inline button opens Life directly inside the main window
    fireEvent.click(screen.getByTestId('sider-org-life-inline-btn'));
    expect(setOrgViewMode).toHaveBeenCalledWith('life');

    // Secondary views start collapsed behind "More views"
    expect(document.getElementById('org-sider-quick-links-grid')).not.toBeInTheDocument();
    const moreToggle = screen.getByTestId('sider-org-quick-links-more-toggle');
    expect(moreToggle).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(moreToggle);
    expect(moreToggle).toHaveAttribute('aria-expanded', 'true');
    const grid = document.getElementById('org-sider-quick-links-grid');
    expect(grid).toBeInTheDocument();
    expect(
      within(grid!)
        .getAllByRole('button')
        .map((btn) => btn.textContent?.trim())
    ).toEqual([
      'Canvas',
      'Jarvis',
      'Automation',
      'Email Routing',
      'Costs',
      'Health',
      'Command Center',
      'Connected Accounts',
      'Social Browser',
    ]);
    expect(screen.getByTestId('sider-org-jarvis-btn')).toBeInTheDocument();
    expect(screen.getByTestId('sider-org-health-btn')).toBeInTheDocument();
    expect(screen.getByTestId('sider-org-command-center-btn')).toBeInTheDocument();
    expect(screen.getByTestId('sider-org-connected-accounts-btn')).toBeInTheDocument();
    expect(screen.getByTestId('sider-org-social-browser-btn')).toBeInTheDocument();

    fireEvent.click(moreToggle);
    expect(document.getElementById('org-sider-quick-links-grid')).not.toBeInTheDocument();
  });

  it('uses a content-sized flowing scroll layout with no fixed reserved section heights', () => {
    localStorage.setItem('aionui:org-ui', JSON.stringify({ showRecentChats: true }));
    storeState.conversations = [
      {
        id: 'conv-ceo-1',
        title: 'CEO Daily Plan',
        type: 'ceo_directive',
        sourceNodeId: 'root-ceo',
        targetNodeId: 'root-ceo',
        timestamp: 2000,
        messages: [{ id: 'm1', role: 'user', content: 'Plan day', timestamp: 2000 }],
      },
    ];

    renderSider();

    const scrollContainer = screen.getByTestId('org-sider-scroll-container');
    expect(scrollContainer.className).toContain('flex-col');
    expect(scrollContainer.className).toContain('overflow-y-auto');
    expect(scrollContainer).toHaveClass(siderStyles.customScrollbar);

    const ceoChats = screen.getByTestId('org-sider-ceo-chats');
    expect(ceoChats.className).not.toContain('max-h-[108px]');

    const departmentsScroll = screen.getByTestId('org-sider-departments-scroll');
    expect(departmentsScroll.className).toContain('shrink-0');
    expect(departmentsScroll.className).not.toContain('flex-1');
    expect(departmentsScroll.className).not.toContain('min-h-[110px]');

    // Expanded department body flows inside the single outer scroll container without a nested 192px scroll trap.
    const deptBody = screen.getByTestId('org-sider-dept-body-dept-1');
    expect(deptBody).not.toHaveClass(siderStyles.deptCardScroll);
    expect(deptBody.className).not.toContain('overflow-y-auto');

    const recentSection = screen.getByTestId('org-sider-recent-chats');
    expect(recentSection.className).toContain('shrink-0');
    expect(departmentsScroll.contains(recentSection)).toBe(false);

    const recentScroll = screen.getByTestId('org-sider-recent-chats-scroll');
    expect(recentScroll.className).not.toContain('max-h-[210px]');

    // Verify exact top-to-bottom section order:
    // Root CEO -> Primary Life Card -> Search & Filters -> Departments -> Recent Chats
    const rootCeoSection = screen.getByTestId('org-sider-root-ceo');
    const lifeCard = screen.getByTestId('sider-org-life-card');
    const searchFilters = screen.getByTestId('org-sider-search-filters');
    const filterGroup = within(searchFilters).getByRole('group', { name: 'Filter departments, teams, projects' });
    const departmentsSection = screen.getByTestId('org-sider-departments');

    expect(rootCeoSection.compareDocumentPosition(lifeCard) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(lifeCard.compareDocumentPosition(filterGroup) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(filterGroup.compareDocumentPosition(departmentsSection) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(departmentsSection.compareDocumentPosition(recentSection) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('hides and shows all departments from the Departments header button and persists the state', () => {
    renderSider();

    const toggleBtn = screen.getByTestId('org-sider-toggle-all-departments');
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
    expect(toggleBtn).toHaveAttribute('aria-label', 'Hide all departments');
    expect(document.getElementById('org-sider-departments-list')).toBeInTheDocument();
    expect(screen.getByLabelText('Open overview for Engineering')).toBeInTheDocument();

    fireEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
    expect(toggleBtn).toHaveAttribute('aria-label', 'Show all departments');
    expect(document.getElementById('org-sider-departments-list')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Open overview for Engineering')).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('aionui:org-ui') || '{}')).toMatchObject({ showDepartments: false });

    // Recent Chats remains directly following the collapsed Departments wrapper with no flex-1 gap.
    const departmentsWrapper = screen.getByTestId('org-sider-departments-scroll');
    const recentSection = screen.getByTestId('org-sider-recent-chats');
    expect(departmentsWrapper.nextElementSibling).toBe(recentSection);

    fireEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
    expect(toggleBtn).toHaveAttribute('aria-label', 'Hide all departments');
    expect(document.getElementById('org-sider-departments-list')).toBeInTheDocument();
    expect(screen.getByLabelText('Open overview for Engineering')).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('aionui:org-ui') || '{}')).toMatchObject({ showDepartments: true });
  });

  it('opens with all departments hidden when persisted as false in localStorage', () => {
    localStorage.setItem('aionui:org-ui', JSON.stringify({ showDepartments: false }));
    renderSider();

    const toggleBtn = screen.getByTestId('org-sider-toggle-all-departments');
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
    expect(toggleBtn).toHaveAttribute('aria-label', 'Show all departments');
    expect(document.getElementById('org-sider-departments-list')).not.toBeInTheDocument();
  });

  it('defaults to showing departments when legacy persisted org-ui omits showDepartments', () => {
    localStorage.setItem('aionui:org-ui', JSON.stringify({ showRecentChats: true, showQuickLinks: false }));
    renderSider();

    expect(screen.getByTestId('org-sider-toggle-all-departments')).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById('org-sider-departments-list')).toBeInTheDocument();
  });

  it('falls back to showing departments when persisted org-ui JSON is malformed and recovers persistence on toggle', () => {
    localStorage.setItem('aionui:org-ui', '{invalid-json');
    renderSider();

    const toggleBtn = screen.getByTestId('org-sider-toggle-all-departments');
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById('org-sider-departments-list')).toBeInTheDocument();

    fireEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
    expect(JSON.parse(localStorage.getItem('aionui:org-ui') || '{}')).toMatchObject({ showDepartments: false });
  });

  it('keeps collapsed sidebar mode unaffected by expanded scroll layout and department visibility', () => {
    localStorage.setItem('aionui:org-ui', JSON.stringify({ showDepartments: false }));
    render(
      <MemoryRouter>
        <OrganizationSiderContent collapsed={true} siderTooltipProps={{}} />
      </MemoryRouter>
    );

    expect(screen.queryByTestId('org-sider-scroll-container')).toBeNull();
    expect(screen.queryByTestId('org-sider-toggle-all-departments')).toBeNull();
  });

  it('hides and shows secondary quick-link cards and persists the preference', () => {
    renderSider();
    fireEvent.click(screen.getByTestId('sider-org-quick-links-more-toggle'));
    const toggle = screen.getByTestId('sider-org-quick-links-toggle');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById('org-sider-quick-links-grid')).toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(document.getElementById('org-sider-quick-links-grid')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Organization Canvas' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('sider-org-jarvis-btn')).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('aionui:org-ui') || '{}')).toMatchObject({ showQuickLinks: false });

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById('org-sider-quick-links-grid')).toBeInTheDocument();
    expect(screen.getByTestId('sider-org-jarvis-btn')).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('aionui:org-ui') || '{}')).toMatchObject({ showQuickLinks: true });
  });

  it('opens the sidebar with quick-link cards hidden when persisted as false', () => {
    localStorage.setItem('aionui:org-ui', JSON.stringify({ showQuickLinks: false }));
    renderSider();
    expect(screen.getByTestId('sider-org-quick-links-toggle')).toHaveAttribute('aria-expanded', 'false');
    expect(document.getElementById('org-sider-quick-links-grid')).not.toBeInTheDocument();
  });

  it('opens the member list independently from the Root CEO chat', async () => {
    renderSider();
    fireEvent.click(screen.getByRole('button', { name: /^All members/ }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('All members');
  });

  it('opens Add Department modal from the inline section header action and creates department with optional folder', async () => {
    storeState.addDepartment = vi.fn(async () => undefined);
    renderSider();
    fireEvent.click(screen.getByRole('button', { name: 'team.organization.addDepartment' }));
    const nameInput = screen.getByPlaceholderText('Department name');
    expect(nameInput).toBeInTheDocument();
    fireEvent.change(nameInput, { target: { value: 'Mobile Studio' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(storeState.addDepartment).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Mobile Studio',
          departmentCeoAgent: expect.objectContaining({
            role: 'department_head',
            name: 'Mobile Studio Head',
          }),
        })
      );
    });
  });

  it('clears team selection when clicking the active breadcrumb chip remove button', () => {
    renderSider();
    fireEvent.click(screen.getByLabelText('Clear filter'));
    expect(storeState.setSelectedDepartment).toHaveBeenCalledWith('dept-1');
  });

  it('creates a Root CEO chat directly from the new chat button', () => {
    renderSider();
    fireEvent.click(screen.getByRole('button', { name: 'team.organization.newCeoChat' }));

    expect(storeState.addOrgConversation).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'ceo_directive', targetAgentId: 'agent-root-ceo', messages: [] })
    );
    expect(storeState.setSelectedConversationId).toHaveBeenCalledWith(expect.stringMatching(/^conv-ceo-/));
  });

  it('shows the two newest Root CEO chats and expands to show older chats', () => {
    storeState.conversations = [1, 2, 3].map((index) => ({
      id: `conv-ceo-${index}`,
      title: `CEO thread ${index}`,
      type: 'ceo_directive',
      sourceNodeId: 'root-ceo',
      targetNodeId: 'root-ceo',
      timestamp: index,
      summary: '',
      messages: [{ id: 'm1', sender: 'User', role: 'user', content: 'Task', timestamp: index }],
    }));
    renderSider();

    expect(screen.queryAllByText(/^CEO thread/).map((row) => row.textContent)).toEqual([
      'CEO thread 3',
      'CEO thread 2',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Show all (3)' }));
    expect(screen.getByText('CEO thread 1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show less' }));
    expect(screen.queryByText('CEO thread 1')).toBeNull();
  });

  it('shows recent Root CEO chats and displays working/stopped status', () => {
    storeState.selectedDepartmentId = null;
    storeState.selectedTeamId = null;
    storeState.selectedConversationId = 'conv-ceo-2';
    storeState.workingConversationIds = ['conv-ceo-2'];
    storeState.conversations = [
      {
        id: 'conv-ceo-1',
        title: 'Older CEO Chat',
        type: 'ceo_directive',
        sourceNodeId: 'root-ceo',
        targetNodeId: 'root-ceo',
        timestamp: 1000,
        summary: 'Older task',
        messages: [{ id: 'm1', sender: 'User', role: 'user', content: 'Older task', timestamp: 1000 }],
      },
      {
        id: 'conv-ceo-2',
        title: 'Active CEO Chat',
        type: 'ceo_directive',
        sourceNodeId: 'root-ceo',
        targetNodeId: 'root-ceo',
        timestamp: 2000,
        summary: 'Current task',
        messages: [{ id: 'm2', sender: 'User', role: 'user', content: 'Current task', timestamp: 2000 }],
      },
    ];

    const { rerender } = render(
      <MemoryRouter>
        <OrganizationSiderContent collapsed={false} siderTooltipProps={{}} />
      </MemoryRouter>
    );

    expect(screen.getByText('Active CEO Chat')).toBeInTheDocument();
    expect(screen.getByText('Current task').parentElement).toContainElement(screen.getByText('Active CEO Chat'));
    expect(screen.getByText('Older CEO Chat')).toBeInTheDocument();
    expect(screen.queryByText(/Show all/i)).not.toBeInTheDocument();
    expect(screen.getByTestId('chat-working-dot-conv-ceo-2')).toBeInTheDocument();
    expect(screen.queryByTestId('chat-stopped-dot-conv-ceo-2')).not.toBeInTheDocument();

    storeState.workingConversationIds = [];
    rerender(
      <MemoryRouter>
        <OrganizationSiderContent collapsed={false} siderTooltipProps={{}} />
      </MemoryRouter>
    );

    expect(screen.queryByTestId('chat-working-dot-conv-ceo-2')).not.toBeInTheDocument();
    expect(screen.getByTestId('chat-stopped-dot-conv-ceo-2')).toBeInTheDocument();
  });

  it('renders the collapsible Recent Chats section directly below Departments and persists toggle state', () => {
    storeState.conversations = [];
    renderSider();

    const departmentsSection = screen.getByTestId('org-sider-departments');
    const recentChatsSection = screen.getByTestId('org-sider-recent-chats');
    expect(
      departmentsSection.compareDocumentPosition(recentChatsSection) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();

    const toggle = within(recentChatsSection).getByRole('button', { name: /Recent Chats \(0\)/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(within(recentChatsSection).queryByText('No recent chats yet.')).toBeNull();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(within(recentChatsSection).getByText('No recent chats yet.')).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('aionui:org-ui') || '{}')).toMatchObject({ showRecentChats: true });

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(within(recentChatsSection).queryByText('No recent chats yet.')).toBeNull();
    expect(JSON.parse(localStorage.getItem('aionui:org-ui') || '{}')).toMatchObject({ showRecentChats: false });
  });

  it('orders Recent Chats newest-first, deduplicates by id, and bubbles a chat to top when opened', () => {
    localStorage.setItem('aionui:org-ui', JSON.stringify({ showRecentChats: true }));
    storeState.conversations = [
      {
        id: 'conv-ceo-old',
        title: 'CEO Vision Sync',
        type: 'ceo_directive',
        sourceNodeId: 'root-ceo',
        targetNodeId: 'root-ceo',
        timestamp: 1000,
        messages: [{ id: 'm1', role: 'user', content: 'Outline 2027', timestamp: 1000 }],
      },
      {
        id: 'conv-team-dup',
        title: 'Core Sprint Planning (stale)',
        type: 'team_execution',
        departmentId: 'dept-1',
        teamId: 'team-1',
        timestamp: 1500,
        messages: [{ id: 'm2', role: 'user', content: 'Old copy', timestamp: 1500 }],
      },
      {
        id: 'conv-team-dup',
        title: 'Core Sprint Planning',
        type: 'team_execution',
        departmentId: 'dept-1',
        teamId: 'team-1',
        timestamp: 2500,
        messages: [{ id: 'm3', role: 'user', content: 'Fresh copy', timestamp: 2500 }],
      },
      {
        id: 'conv-proj-new',
        title: 'Launch Readiness Check',
        type: 'team_execution',
        projectId: 'proj-1',
        timestamp: 3000,
        messages: [{ id: 'm4', role: 'user', content: 'Ready?', timestamp: 3000 }],
      },
    ];

    renderSider();

    const recentSection = screen.getByTestId('org-sider-recent-chats');
    expect(within(recentSection).getByRole('button', { name: /Recent Chats \(3\)/ })).toHaveAttribute(
      'aria-expanded',
      'true'
    );
    expect(within(recentSection).queryByText('Core Sprint Planning (stale)')).toBeNull();

    const getOrderedTitles = () =>
      within(recentSection)
        .getAllByText(/^(Launch Readiness Check|Core Sprint Planning|CEO Vision Sync)$/)
        .map((el) => el.textContent);

    expect(getOrderedTitles()).toEqual(['Launch Readiness Check', 'Core Sprint Planning', 'CEO Vision Sync']);
    expect(within(recentSection).getByText('Project One')).toBeInTheDocument();
    expect(within(recentSection).getByText('Core Team')).toBeInTheDocument();
    expect(within(recentSection).getByText('Root CEO')).toBeInTheDocument();

    // Clicking the oldest chat switches to it and bubbles it to the top of Recent Chats.
    fireEvent.click(within(recentSection).getByText('CEO Vision Sync'));
    expect(storeState.clearOrgSelection).toHaveBeenCalled();
    expect(storeState.setSelectedConversationId).toHaveBeenCalledWith('conv-ceo-old');
    expect(storeState.setOrgViewMode).toHaveBeenCalledWith('chat');
    expect(getOrderedTitles()).toEqual(['CEO Vision Sync', 'Launch Readiness Check', 'Core Sprint Planning']);

    // Clicking a project chat switches department + project + conversation cleanly.
    fireEvent.click(within(recentSection).getByText('Launch Readiness Check'));
    expect(storeState.setSelectedDepartment).toHaveBeenCalledWith('dept-1');
    expect(storeState.setSelectedProject).toHaveBeenCalledWith('proj-1');
    expect(storeState.setSelectedConversationId).toHaveBeenCalledWith('conv-proj-new');
    expect(storeState.setOrgViewMode).toHaveBeenCalledWith('chat');
  });

  it('caps Recent Chats at 6 items by default and expands via Show more / Show less', () => {
    localStorage.setItem('aionui:org-ui', JSON.stringify({ showRecentChats: true }));
    storeState.conversations = Array.from({ length: 8 }, (_, index) => ({
      id: `conv-recent-${index + 1}`,
      title: `Recent Chat ${index + 1}`,
      type: 'agent_direct',
      departmentId: 'dept-1',
      timestamp: (index + 1) * 1000,
      messages: [{ id: `m-${index}`, role: 'user', content: 'Ping', timestamp: (index + 1) * 1000 }],
    }));

    renderSider();

    const recentSection = screen.getByTestId('org-sider-recent-chats');
    expect(
      within(recentSection)
        .getAllByText(/^Recent Chat \d+$/)
        .map((el) => el.textContent)
    ).toEqual(['Recent Chat 8', 'Recent Chat 7', 'Recent Chat 6', 'Recent Chat 5', 'Recent Chat 4', 'Recent Chat 3']);

    const showMoreBtn = within(recentSection).getByTestId('org-sider-recent-chats-toggle-more');
    expect(showMoreBtn).toHaveTextContent('Show more (2)');
    fireEvent.click(showMoreBtn);

    expect(within(recentSection).getAllByText(/^Recent Chat \d+$/)).toHaveLength(8);
    expect(showMoreBtn).toHaveTextContent('Show less');

    fireEvent.click(showMoreBtn);
    expect(within(recentSection).getAllByText(/^Recent Chat \d+$/)).toHaveLength(6);
  });

  it('prioritizes open, actively working, and split-pane chats at the top of Recent Chats above idle chats', () => {
    localStorage.setItem('aionui:org-ui', JSON.stringify({ showRecentChats: true }));
    localStorage.setItem('aionui:org-recent-chats-v1', JSON.stringify({ 'conv-idle-clicked': 1_750_000_000_000 }));
    openSplitPane({ scope: 'organization', conversationId: 'conv-split', name: 'Split Pane Chat' });

    storeState.selectedConversationId = 'conv-selected';
    storeState.workingConversationIds = ['conv-working-old', 'conv-working-new'];
    storeState.conversations = [
      {
        id: 'conv-idle-clicked',
        title: 'Idle Recently Clicked',
        type: 'agent_direct',
        departmentId: 'dept-1',
        timestamp: 1_740_000_000_000,
        messages: [{ id: 'm1', role: 'user', content: 'Clicked earlier', timestamp: 1_740_000_000_000 }],
      },
      {
        id: 'conv-selected',
        title: 'Selected Open Chat',
        type: 'agent_direct',
        departmentId: 'dept-1',
        timestamp: 1_700_000_000_000,
        messages: [{ id: 'm2', role: 'user', content: 'Open now', timestamp: 1_700_000_000_000 }],
      },
      {
        id: 'conv-working-old',
        title: 'Working Older Chat',
        type: 'team_execution',
        departmentId: 'dept-1',
        teamId: 'team-1',
        timestamp: 1_710_000_000_000,
        messages: [{ id: 'm3', role: 'user', content: 'Running task A', timestamp: 1_710_000_000_000 }],
      },
      {
        id: 'conv-working-new',
        title: 'Working Newer Chat',
        type: 'team_execution',
        departmentId: 'dept-1',
        teamId: 'team-1',
        timestamp: 1_720_000_000_000,
        messages: [{ id: 'm4', role: 'user', content: 'Running task B', timestamp: 1_720_000_000_000 }],
      },
      {
        id: 'conv-split',
        title: 'Split Pane Chat',
        type: 'agent_direct',
        departmentId: 'dept-1',
        timestamp: 1_705_000_000_000,
        messages: [{ id: 'm5', role: 'user', content: 'Open side by side', timestamp: 1_705_000_000_000 }],
      },
    ];

    renderSider();

    const recentSection = screen.getByTestId('org-sider-recent-chats');
    const orderedTitles = within(recentSection)
      .getAllByText(
        /^(Selected Open Chat|Working Newer Chat|Working Older Chat|Split Pane Chat|Idle Recently Clicked)$/
      )
      .map((el) => el.textContent);

    expect(orderedTitles).toEqual([
      'Selected Open Chat',
      'Working Newer Chat',
      'Working Older Chat',
      'Split Pane Chat',
      'Idle Recently Clicked',
    ]);
    expect(within(recentSection).getByTestId('chat-working-dot-conv-working-new')).toBeInTheDocument();
    expect(within(recentSection).getByTestId('chat-working-dot-conv-working-old')).toBeInTheDocument();
  });

  it('normalizes Unix-seconds vs milliseconds timestamps and sorts idle chats strictly newest-first', () => {
    localStorage.setItem('aionui:org-ui', JSON.stringify({ showRecentChats: true }));
    storeState.conversations = [
      {
        id: 'conv-ms-older',
        title: 'Millis Older Chat',
        type: 'agent_direct',
        departmentId: 'dept-1',
        timestamp: 1_700_000_100_000, // ms
        messages: [{ id: 'm1', role: 'user', content: 'Older ms', timestamp: 1_700_000_100_000 }],
      },
      {
        id: 'conv-sec-newest',
        title: 'Seconds Newest Chat',
        type: 'agent_direct',
        departmentId: 'dept-1',
        timestamp: 1_700_000_500, // Unix seconds -> 1_700_000_500_000 ms
        messages: [{ id: 'm2', role: 'user', content: 'Newer seconds', timestamp: 1_700_000_500 }],
      },
      {
        id: 'conv-updated-middle',
        title: 'UpdatedAt Middle Chat',
        type: 'agent_direct',
        departmentId: 'dept-1',
        timestamp: 1_700_000_050_000,
        updatedAt: 1_700_000_300_000,
        messages: [{ id: 'm3', role: 'user', content: 'Updated middle', timestamp: 1_700_000_050_000 }],
      },
    ];

    renderSider();

    const recentSection = screen.getByTestId('org-sider-recent-chats');
    const orderedTitles = within(recentSection)
      .getAllByText(/^(Seconds Newest Chat|UpdatedAt Middle Chat|Millis Older Chat)$/)
      .map((el) => el.textContent);

    expect(orderedTitles).toEqual(['Seconds Newest Chat', 'UpdatedAt Middle Chat', 'Millis Older Chat']);
  });

  it('displays organization projects and chats even when activeScope is workplace (sidebar-only switch)', () => {
    const setActiveScopeMock = vi.fn();
    const setSelectedConversationIdMock = vi.fn();
    localStorage.setItem('aionui:org-ui', JSON.stringify({ showRecentChats: true }));
    setSplitSiderScopeOverride('organization');

    storeState.activeScope = 'workplace';
    storeState.projects = [];
    storeState.conversations = [];
    storeState.organizationProjects = [
      {
        id: 'proj-org-1',
        name: 'Organization Flagship',
        departmentId: 'dept-1',
        teamIds: ['team-1'],
        status: 'active',
        mode: 'organization',
      },
    ];
    storeState.organizationConversations = [
      {
        id: 'conv-org-1',
        title: 'Org Department Roadmap',
        type: 'department_directive',
        departmentId: 'dept-1',
        projectId: 'proj-org-1',
        timestamp: 1_750_000_000_000,
        mode: 'organization',
        messages: [{ id: 'm1', role: 'user', content: 'Review Q4 roadmap', timestamp: 1_750_000_000_000 }],
      },
    ];
    storeState.setActiveScope = setActiveScopeMock;
    storeState.setSelectedConversationId = setSelectedConversationIdMock;

    renderSider();

    // Recent Chats section shows the Organization chat instead of 0 chats
    const recentSection = screen.getByTestId('org-sider-recent-chats');
    expect(within(recentSection).getByText('Org Department Roadmap')).toBeVisible();

    // Switch Engineering department to Projects tab to verify Organization projects are visible
    const departmentsSection = screen.getByTestId('org-sider-departments');
    fireEvent.click(within(departmentsSection).getByRole('button', { name: 'Projects' }));
    expect(within(departmentsSection).getByText('Organization Flagship')).toBeVisible();

    // Clicking the org chat activates organization scope and clears the temporary sidebar override
    fireEvent.click(within(recentSection).getByText('Org Department Roadmap'));
    expect(setActiveScopeMock).toHaveBeenCalledWith('organization');
    expect(getSplitSiderScopeOverride()).toBeNull();
    expect(setSelectedConversationIdMock).toHaveBeenCalledWith('conv-org-1');
  });

  it('P0 regression: clicking Life pop-out preserves active non-CEO chat, side-by-side split chats, and sidebar scope override', async () => {
    const setActiveScopeMock = vi.fn();
    const setOrgViewModeMock = vi.fn();
    const setSelectedConversationIdMock = vi.fn();
    const clearOrgSelectionMock = vi.fn();

    setSplitSiderScopeOverride('organization');
    openSplitPane({
      scope: 'workplace',
      conversationId: 'wp-side-chat-1',
      name: 'Workplace Side Chat',
    });

    storeState.activeScope = 'workplace';
    storeState.orgViewMode = 'chat';
    storeState.selectedConversationId = 'conv-dept-eng';
    storeState.openConversationIds = ['conv-dept-eng', 'conv-proj-app'];
    storeState.setActiveScope = setActiveScopeMock;
    storeState.setOrgViewMode = setOrgViewModeMock;
    storeState.setSelectedConversationId = setSelectedConversationIdMock;
    storeState.clearOrgSelection = clearOrgSelectionMock;

    renderSider('/conversation/wp-primary-chat');

    fireEvent.click(screen.getByTestId('sider-org-life-card'));

    await waitFor(() => {
      expect(screen.getByTestId('sider-popout-status-life')).toHaveAttribute('data-popout-status', 'open');
    });

    // Background main window chat, side-by-side split chats, and scope must remain 100% untouched
    expect(setSelectedConversationIdMock).not.toHaveBeenCalled();
    expect(setOrgViewModeMock).not.toHaveBeenCalled();
    expect(setActiveScopeMock).not.toHaveBeenCalled();
    expect(clearOrgSelectionMock).not.toHaveBeenCalled();
    expect(openChatMock).not.toHaveBeenCalled();
    expect(getSplitSiderScopeOverride()).toBe('organization');

    // Verify split panes were not cleared
    const { getSplitPanes } = await import('@/renderer/pages/conversation/splitViewStore');
    expect(getSplitPanes().map((p) => p.conversationId)).toEqual(['wp-side-chat-1']);
  });

  it('unifies Org, Native Team, and Normal chats in Recent Chats with live Working tags, never clips working chats, and routes clicks properly', async () => {
    localStorage.setItem('aionui:org-ui', JSON.stringify({ showRecentChats: true }));

    const nativeTeams: TTeam[] = [
      {
        id: 'team-wp-active',
        user_id: 'system_default_user',
        name: 'Launch Squad',
        workspace: '/ws/launch',
        workspace_mode: 'shared',
        leader_assistant_id: 'slot-lead',
        assistants: [
          {
            slot_id: 'slot-lead',
            conversation_id: 'team-internal-conv',
            role: 'leader',
            assistant_backend: 'claude',
            assistant_name: 'Lead',
            status: 'active',
            context_reset: { supported: true, availability: 'ready' },
          },
        ],
        created_at: 3000,
        updated_at: 3000,
      },
      {
        id: 'team-org-wrapped',
        user_id: 'system_default_user',
        name: 'Duplicate Wrapped Org Team',
        workspace: '/ws/org',
        workspace_mode: 'shared',
        leader_assistant_id: 'slot-org',
        assistants: [],
        created_at: 9000,
        updated_at: 9000,
      },
    ];

    const listSpy = vi.spyOn(ipcBridge.team.list, 'invoke').mockResolvedValue(nativeTeams);
    const runStateSpy = vi.spyOn(ipcBridge.team.getRunState, 'invoke').mockImplementation(async ({ team_id }) => ({
      team_id,
      active_run:
        team_id === 'team-wp-active' ? { team_id, team_run_id: 'tr-1', status: 'running', slot_work: [] } : null,
      slot_work: [],
    }));

    // 5 working Org chats + 1 working Native Team + 1 working Normal chat = 7 working chats (> limit 6!)
    const workingOrgChats = Array.from({ length: 5 }, (_, idx) => ({
      id: `conv-org-work-${idx}`,
      title: `Org Working Chat ${idx}`,
      type: idx === 0 ? 'ceo_directive' : idx === 1 ? 'team_execution' : 'agent_direct',
      backendTeamId: idx === 1 ? 'team-org-wrapped' : undefined,
      backendConversationId: idx === 0 ? 'core-ceo-backing' : undefined,
      departmentId: idx === 2 ? 'dept-1' : undefined,
      timestamp: 5000 + idx,
      messages: [{ id: `m-${idx}`, role: 'user', content: 'working', timestamp: 5000 + idx }],
    }));
    const idleOrgChat = {
      id: 'conv-org-idle',
      title: 'Older Idle Org Chat',
      type: 'ceo_directive',
      timestamp: 1000,
      messages: [{ id: 'm-idle', role: 'user', content: 'old', timestamp: 1000 }],
    };

    storeState.conversations = [...workingOrgChats, idleOrgChat];
    storeState.workingConversationIds = workingOrgChats.map((c) => c.id);
    const setActiveScopeMock = vi.fn();
    storeState.setActiveScope = setActiveScopeMock;

    const normalConvs = [
      { id: 'core-ceo-backing', name: 'Hidden Backing CEO Conv', type: 'acp', modifyTime: 9999, createTime: 9999 },
      { id: 'team-internal-conv', name: 'Hidden Team Member Conv', type: 'acp', modifyTime: 9998, createTime: 9998 },
      { id: 'normal-chat-working', name: 'Normal Working Chat', type: 'acp', modifyTime: 6000, createTime: 6000 },
    ] as unknown as TChatConversation[];

    const historyValue: ConversationHistoryContextValue = {
      conversations: normalConvs,
      conversationsLoaded: true,
      isConversationGenerating: (id) => id === 'normal-chat-working',
      isConversationWaitingConfirmation: () => false,
      hasCompletionUnread: () => false,
      clearCompletionUnread: vi.fn(),
      isManualUnread: () => false,
      markManualUnread: vi.fn(),
      clearManualUnread: vi.fn(),
      setActiveConversation: vi.fn(),
      groupedHistory: { pinnedConversations: [], timelineSections: [] },
    };

    const LocationProbe: React.FC = () => {
      const loc = useLocation();
      return <div data-testid='location-probe'>{loc.pathname}</div>;
    };

    try {
      render(
        <SWRConfig value={{ provider: () => new Map() }}>
          <MemoryRouter initialEntries={['/organization']}>
            <ConversationHistoryContext.Provider value={historyValue}>
              <OrganizationSiderContent collapsed={false} siderTooltipProps={{}} />
              <LocationProbe />
            </ConversationHistoryContext.Provider>
          </MemoryRouter>
        </SWRConfig>
      );

      const recentSection = screen.getByTestId('org-sider-recent-chats');

      // Wait for SWR native team list + running snapshot to settle
      await waitFor(() => {
        expect(within(recentSection).getByText('Launch Squad')).toBeVisible();
        expect(within(recentSection).getByTestId('chat-working-dot-team-wp-active')).toBeInTheDocument();
      });

      // All 7 concurrent working chats (5 org + 1 native team + 1 normal) are visible without clipping!
      for (const conv of workingOrgChats) {
        expect(within(recentSection).getByText(conv.title)).toBeVisible();
        expect(within(recentSection).getByTestId(`chat-working-dot-${conv.id}`)).toBeInTheDocument();
      }
      expect(within(recentSection).getByText('Normal Working Chat')).toBeVisible();
      expect(within(recentSection).getByTestId('chat-working-dot-normal-chat-working')).toBeInTheDocument();

      // Working badge in section header shows 7
      expect(screen.getByTestId('org-sider-recent-chats-working-badge').textContent).toContain('7');

      // Deduplicated backing & team-internal chats never appear
      expect(within(recentSection).queryByText('Duplicate Wrapped Org Team')).toBeNull();
      expect(within(recentSection).queryByText('Hidden Backing CEO Conv')).toBeNull();
      expect(within(recentSection).queryByText('Hidden Team Member Conv')).toBeNull();

      // Clicking native team navigates to /team/:id
      fireEvent.click(within(recentSection).getByText('Launch Squad'));
      expect(screen.getByTestId('location-probe').textContent).toBe('/team/team-wp-active');

      // Clicking normal chat navigates to /conversation/:id
      fireEvent.click(within(recentSection).getByText('Normal Working Chat'));
      expect(screen.getByTestId('location-probe').textContent).toBe('/conversation/normal-chat-working');
    } finally {
      listSpy.mockRestore();
      runStateSpy.mockRestore();
    }
  });

  it('shows live working dot indicator on collapsed Sider Recent Chats icon and popover items', async () => {
    storeState.conversations = [
      {
        id: 'conv-ceo-live',
        title: 'Root CEO Live Card',
        type: 'ceo_directive',
        timestamp: 5000,
        messages: [{ id: 'm1', role: 'user', content: 'check sleep', timestamp: 5000 }],
      },
    ];
    storeState.workingConversationIds = ['conv-ceo-live'];

    render(
      <MemoryRouter>
        <OrganizationSiderContent collapsed={true} siderTooltipProps={{}} />
      </MemoryRouter>
    );

    const historyWorkingDot = screen.getByTestId('collapsed-recent-history-working-dot');
    expect(historyWorkingDot).toBeInTheDocument();

    // Open collapsed Recent Chats popover and verify Working indicator on the item
    fireEvent.click(historyWorkingDot.closest('div[role="button"], button') ?? historyWorkingDot);
    await waitFor(() => {
      expect(screen.getByTestId('collapsed-recent-working-dot-conv-ceo-live')).toBeInTheDocument();
    });
  });

  it('shows clickable live Working count badge on collapsed Recent Chats header and expands to show active chats', () => {
    storeState.conversations = [
      {
        id: 'conv-ceo-card-working',
        title: 'Root CEO Card Live',
        type: 'ceo_directive',
        timestamp: 5000,
        messages: [{ id: 'm1', role: 'user', content: 'check sleep', timestamp: 5000 }],
      },
      {
        id: 'conv-ceo-idle',
        title: 'Older Idle Chat',
        type: 'ceo_directive',
        timestamp: 1000,
        messages: [{ id: 'm2', role: 'user', content: 'old', timestamp: 1000 }],
      },
    ];
    storeState.workingConversationIds = ['conv-ceo-card-working'];

    // Default localStorage has Recent Chats collapsed
    renderSider();

    const badge = screen.getByTestId('org-sider-recent-chats-working-badge');
    expect(badge.textContent).toContain('1');
    expect(badge.textContent).toContain('Working');

    fireEvent.click(badge);
    const recentScroll = screen.getByTestId('org-sider-recent-chats-scroll');
    expect(within(recentScroll).getByText('Root CEO Card Live')).toBeVisible();
    expect(within(recentScroll).getByTestId('chat-working-dot-conv-ceo-card-working')).toBeInTheDocument();
  });
  it('opens new chats from the sidebar in the left pane while keeping the right side-by-side chat open', async () => {
    const openTeamChatMock = vi.fn(async () => 'team-chat-new');
    const setSelectedConversationIdMock = vi.fn();
    storeState.openTeamChat = openTeamChatMock;
    storeState.setSelectedConversationId = setSelectedConversationIdMock;
    storeState.orgViewMode = 'chat';
    storeState.openConversationIds = ['left-chat', 'right-chat'];
    storeState.selectedConversationId = 'right-chat';
    storeState.projects = [{ ...makeProject(), backendTeamId: 'proj-team-1' }];
    storeState.conversations = [
      {
        id: 'left-chat',
        title: 'Left Chat',
        type: 'ceo_directive',
        timestamp: 1000,
        messages: [{ id: 'm1', role: 'user', content: 'left', timestamp: 1000 }],
      },
      {
        id: 'right-chat',
        title: 'Right Chat',
        type: 'dept_head',
        departmentId: 'dept-1',
        timestamp: 2000,
        messages: [{ id: 'm2', role: 'user', content: 'right', timestamp: 2000 }],
      },
    ];
    setPinnedPrimaryPane({ scope: 'workplace', conversationId: 'pinned-wp', name: 'Pinned' });

    render(
      <MemoryRouter initialEntries={['/organization']}>
        <OrganizationSiderContent collapsed={false} siderTooltipProps={{}} />
      </MemoryRouter>
    );

    // 1. Root CEO "+ New CEO chat" replaces left-chat, keeping right-chat open
    fireEvent.click(screen.getByRole('button', { name: 'team.organization.newCeoChat' }));
    expect(getPinnedPrimaryPane()).toBeNull();
    expect(setSelectedConversationIdMock).toHaveBeenCalledWith(expect.stringMatching(/^conv-ceo-/), 'left-chat');

    // 2. Department "+ New Chat with Department Head" targets left-chat
    fireEvent.click(screen.getByRole('button', { name: 'New Chat with Department Head' }));
    expect(openChatMock).toHaveBeenCalledWith(
      { type: 'department_head', id: 'dept-1', createNew: true },
      { paneConversationId: 'left-chat' }
    );

    // 3. Switch to Projects tab and click Project "+ New chat" -> targets left-chat
    fireEvent.click(screen.getByLabelText('Projects'));
    fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
    expect(openChatMock).toHaveBeenCalledWith(
      { type: 'project_head', id: 'proj-1', createNew: true },
      { paneConversationId: 'left-chat' }
    );

    // 4. Switch to Teams tab and click Team "+ New Chat" -> targets left-chat
    fireEvent.click(screen.getByLabelText('team.organization.teammates'));
    fireEvent.click(screen.getByRole('button', { name: 'New Chat' }));
    await waitFor(() => {
      expect(openTeamChatMock).toHaveBeenCalledWith('team-1', true, 'left-chat');
    });
  });

  it('fills an open blank split canvas when clicking Root CEO new chat', () => {
    const setSelectedConversationIdMock = vi.fn();
    storeState.setSelectedConversationId = setSelectedConversationIdMock;
    openBlankSplitPane();

    render(
      <MemoryRouter initialEntries={['/conversation/wp-1']}>
        <OrganizationSiderContent collapsed={false} siderTooltipProps={{}} />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole('button', { name: 'team.organization.newCeoChat' }));
    expect(getSplitPanes()).toHaveLength(1);
    expect(getSplitPanes()[0]).toMatchObject({
      status: 'filled',
      scope: 'organization',
    });
    expect(getSplitPanes()[0].conversationId).toMatch(/^conv-ceo-/);
    expect(setSelectedConversationIdMock).not.toHaveBeenCalled();
  });

  it('preserves full-width new chat behavior when side-by-side is not open', () => {
    const setSelectedConversationIdMock = vi.fn();
    storeState.setSelectedConversationId = setSelectedConversationIdMock;
    storeState.orgViewMode = 'chat';
    storeState.openConversationIds = ['only-chat'];
    storeState.selectedConversationId = 'only-chat';
    storeState.conversations = [
      {
        id: 'only-chat',
        title: 'Only Chat',
        type: 'ceo_directive',
        timestamp: 1000,
        messages: [{ id: 'm1', role: 'user', content: 'only', timestamp: 1000 }],
      },
    ];

    render(
      <MemoryRouter initialEntries={['/organization']}>
        <OrganizationSiderContent collapsed={false} siderTooltipProps={{}} />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole('button', { name: 'team.organization.newCeoChat' }));
    expect(setSelectedConversationIdMock).toHaveBeenCalledWith(expect.stringMatching(/^conv-ceo-/));

    fireEvent.click(screen.getByRole('button', { name: 'New Chat with Department Head' }));
    expect(openChatMock).toHaveBeenCalledWith({ type: 'department_head', id: 'dept-1', createNew: true });
  });
});

describe('OrgChatErrorPanel', () => {
  it('preserves the store error in the inline card diagnostics', () => {
    render(<OrgChatErrorPanel error='Agent could not be resolved' onDismiss={vi.fn()} />);
    const error = screen.getByRole('alert');
    fireEvent.click(within(error).getByText('common.error_details'));
    expect(within(error).getByText('Agent could not be resolved')).toBeVisible();
  });

  it('renders nothing when there is no error', () => {
    const { container } = render(<OrgChatErrorPanel error={null} onDismiss={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('calls onDismiss when dismissed', () => {
    const onDismiss = vi.fn();
    render(<OrgChatErrorPanel error='boom' onDismiss={onDismiss} />);
    fireEvent.click(screen.getByLabelText('Dismiss'));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
