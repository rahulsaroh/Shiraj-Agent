/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { OrgHierarchy, OrgProject } from '@/types/organization';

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

  it('switches org view mode to canvas when clicking Organization Canvas in the sidebar', () => {
    const setOrgViewMode = vi.fn();
    storeState.setOrgViewMode = setOrgViewMode;
    renderSider();
    const canvasBtn = screen.getByRole('button', { name: 'Organization Canvas' });
    fireEvent.click(canvasBtn);
    expect(setOrgViewMode).toHaveBeenCalledWith('canvas');
  });

  it('places Jarvis immediately after Canvas in the quick-links grid instead of above Talk to Root CEO', () => {
    renderSider();
    const grid = document.getElementById('org-sider-quick-links-grid');
    expect(grid).toBeInTheDocument();
    const buttons = within(grid!).getAllByRole('button');
    expect(buttons.map((btn) => btn.textContent?.trim())).toEqual([
      'Automation',
      'Home',
      'Digest',
      'Costs',
      'Canvas',
      'Jarvis',
    ]);
    // Only one Jarvis entry should exist in the expanded sidebar (inside the grid).
    expect(screen.getAllByText('Jarvis')).toHaveLength(1);
    expect(screen.getByTestId('sider-org-jarvis-btn')).toBeInTheDocument();
  });

  it('hides and shows all six quick-link cards and persists the preference', () => {
    renderSider();
    const toggle = screen.getByTestId('sider-org-quick-links-toggle');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById('org-sider-quick-links-grid')).toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(document.getElementById('org-sider-quick-links-grid')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Organization Canvas' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('sider-org-jarvis-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sider-org-home-btn')).not.toBeInTheDocument();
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
