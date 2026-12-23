/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { OrgHierarchy } from '@/types/organization';

const setOrgViewModeMock = vi.fn();
const { downloadBackup } = vi.hoisted(() => ({ downloadBackup: vi.fn() }));

let storeState: Record<string, unknown>;

vi.mock('@/renderer/pages/organization/store/useOrgStore', () => ({
  useOrgStore: () => storeState,
  getOrgStoreSnapshot: () => storeState,
  flushPendingConversations: vi.fn(async () => true),
  getOrganizationResetBackup: () => ({ version: 1, projects: [], conversations: [], cronJobs: [] }),
  getOrganizationResetSummary: () => ({
    departments: (storeState.hierarchy?.departments ?? []).map((dept: { name: string }) => dept.name),
    departmentCount: (storeState.hierarchy?.departments ?? []).length,
    projects: (storeState.projects ?? []).map((project: { name: string }) => project.name),
    conversations: (storeState.conversations ?? []).length,
    cronJobs: (storeState.cronJobs ?? []).length,
  }),
}));

vi.mock('@/renderer/utils/file/download', () => ({
  downloadTextContent: downloadBackup,
}));

vi.mock('@/renderer/hooks/agent/useModelProviderList', () => ({
  useModelProviderList: () => ({
    providers: [],
    getAvailableModels: () => [],
    formatModelLabel: (_provider: unknown, model: string) => model,
  }),
}));

vi.mock('@/renderer/pages/organization/components/OrgModelSelector', () => ({
  OrgCliSelector: () => null,
  OrgModelSelector: () => <span data-testid='org-model-selector'>Model</span>,
}));

vi.mock('@/renderer/pages/organization/components/OrgMasterFolderModal', () => ({
  OrgMasterFolderModal: () => null,
}));

vi.mock('@/renderer/pages/organization/OrganizationCanvasView', () => ({
  default: () => <div data-testid='org-canvas-view'>Canvas</div>,
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    shell: { openFolderWith: { invoke: vi.fn(async () => undefined) } },
    org: {
      saveData: vi.fn(async () => undefined),
      loadData: vi.fn(async () => null),
      onOrgEvent: vi.fn(() => () => {}),
      decideDirectivePermission: vi.fn(async () => true),
    },
    team: { get: { invoke: vi.fn(async () => null) } },
    conversation: {
      responseStream: { on: vi.fn(() => () => {}) },
      stop: { invoke: vi.fn(async () => undefined) },
      update: { invoke: vi.fn(async () => true) },
    },
  },
}));

import OrganizationPage from '@/renderer/pages/organization';
import OrgChatView from '@/renderer/pages/organization/components/OrgChatView';
import OrgCanvasToolbar from '@/renderer/pages/organization/components/OrgCanvasToolbar';

const hierarchy: OrgHierarchy = {
  rootCeo: {
    id: 'root-ceo',
    name: 'Root CEO',
    workspacePath: '/workspace/org',
    ceoAgent: {
      id: 'ceo-1',
      name: 'Shiraj Agent',
      title: 'CEO',
      role: 'ceo',
      model: { providerId: 'openai', modelId: 'gpt-4o', modelName: 'GPT-4o' },
    },
  },
  departments: [],
};

function makeStoreState(orgViewMode: 'chat' | 'canvas' | 'split') {
  return {
    orgViewMode,
    setOrgViewMode: setOrgViewModeMock,
    hierarchy,
    projects: [],
    members: [],
    conversations: [],
    selectedConversationId: null,
    selectedTeamId: null,
    selectedProjectId: null,
    selectedDepartmentId: null,
    nodeStatuses: {},
    activeFilter: 'all',
    setActiveFilter: vi.fn(),
    resetToDefault: vi.fn(),
    updateNodeStatus: vi.fn(),
    setSelectedConversationId: vi.fn(),
    setSelectedDepartment: vi.fn(),
    setSelectedTeam: vi.fn(),
    setSelectedProject: vi.fn(),
    addOrgConversation: vi.fn(),
    addDepartment: vi.fn(),
    addSubTeam: vi.fn(),
    addOrgProject: vi.fn(),
    upsertOrgProject: vi.fn(),
    addTeamMember: vi.fn(),
    updateTeamMember: vi.fn(),
    touchNodeActivity: vi.fn(),
    updateAgentModel: vi.fn(),
    updateRootCeo: vi.fn(),
    recordTeamChatPrompt: vi.fn(),
    openChatError: null,
    clearOpenChatError: vi.fn(),
    autoApprovePermissions: 'off',
    setAutoApprovePermissions: vi.fn(),
  };
}

describe('Organization 2D Canvas side-by-side split view', () => {
  beforeEach(() => {
    cleanup();
    setOrgViewModeMock.mockReset();
    localStorage.clear();
  });

  it('toggles split mode when clicking 2D Canvas in OrgChatView', () => {
    storeState = makeStoreState('chat');
    const { rerender } = render(
      <MemoryRouter>
        <OrgChatView />
      </MemoryRouter>
    );

    const canvasBtn = screen.getByRole('button', { name: /2D Canvas/i });
    expect(canvasBtn.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(canvasBtn);
    expect(setOrgViewModeMock).toHaveBeenCalledWith('split');

    storeState = makeStoreState('split');
    rerender(
      <MemoryRouter>
        <OrgChatView key='split' />
      </MemoryRouter>
    );

    const activeCanvasBtn = screen.getByRole('button', { name: /2D Canvas/i });
    expect(activeCanvasBtn.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(activeCanvasBtn);
    expect(setOrgViewModeMock).toHaveBeenCalledWith('chat');
  });

  it('renders chat and 2D canvas side by side in split mode', () => {
    storeState = makeStoreState('split');
    render(
      <MemoryRouter>
        <OrganizationPage />
      </MemoryRouter>
    );

    expect(screen.getByTestId('org-canvas-view')).toBeTruthy();
    expect(screen.getByRole('button', { name: /2D Canvas/i })).toBeTruthy();
  });

  it.each(['left', 'right'])('starts a new chat inside the %s pane', (paneId) => {
    const baseState = makeStoreState('chat');
    const chats = ['left', 'right'].map((id) => ({
      id,
      title: `${id} CEO chat`,
      type: 'ceo_directive',
      sourceNodeId: 'root-ceo',
      targetNodeId: 'root-ceo',
      timestamp: 1,
      messages: [],
    }));
    storeState = {
      ...baseState,
      conversations: chats,
      openConversationIds: ['left', 'right'],
      selectedConversationId: paneId === 'left' ? 'right' : 'left',
    };
    render(
      <MemoryRouter>
        <OrganizationPage />
      </MemoryRouter>
    );

    const split = screen.getByTestId('org-side-by-side-panes');
    const pane = split.children[paneId === 'left' ? 0 : 1] as HTMLElement;
    fireEvent.click(within(pane).getByRole('button', { name: /^New CEO chat$/i }));
    const newChat = baseState.addOrgConversation.mock.calls[0][0];

    expect(baseState.setSelectedConversationId).toHaveBeenCalledWith(newChat.id, paneId);
    expect(baseState.setSelectedConversationId.mock.calls.every(([, id]) => id === paneId)).toBe(true);
  });

  it('switches between Chat View, Split View, and 2D Org View in OrgCanvasToolbar', () => {
    storeState = { ...makeStoreState('split'), orgViewMode: 'command_center' };
    render(
      <MemoryRouter>
        <OrgCanvasToolbar
          direction='TB'
          onToggleDirection={vi.fn()}
          onFitView={vi.fn()}
          onToggleExpandAll={vi.fn()}
          isAllExpanded={true}
          onNewRootDepartment={vi.fn()}
          onNewProject={vi.fn()}
          onOpenSeedModal={vi.fn()}
        />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole('radio', { name: 'Chat' }));
    expect(setOrgViewModeMock).toHaveBeenCalledWith('chat');

    fireEvent.click(screen.getByRole('radio', { name: 'Split' }));
    expect(setOrgViewModeMock).toHaveBeenCalledWith('split');

    fireEvent.click(screen.getByRole('radio', { name: 'Canvas' }));
    expect(setOrgViewModeMock).toHaveBeenCalledWith('canvas');
  });

  it('restores the canvas controls after minimizing the toolbar', async () => {
    storeState = makeStoreState('split');
    const onFitView = vi.fn();
    render(
      <OrgCanvasToolbar
        direction='TB'
        onToggleDirection={vi.fn()}
        onFitView={onFitView}
        onToggleExpandAll={vi.fn()}
        isAllExpanded={true}
        onNewRootDepartment={vi.fn()}
        onNewProject={vi.fn()}
        onOpenSeedModal={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Minimize' }));
    expect(screen.queryByRole('button', { name: 'More actions' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Restore controls' }));
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Fit view' }));
    expect(onFitView).toHaveBeenCalledOnce();
  });

  it('offers a backup and only resets after explicit confirmation', async () => {
    storeState = makeStoreState('canvas');
    render(
      <OrgCanvasToolbar
        direction='TB'
        onToggleDirection={vi.fn()}
        onFitView={vi.fn()}
        onToggleExpandAll={vi.fn()}
        isAllExpanded={true}
        onNewRootDepartment={vi.fn()}
        onNewProject={vi.fn()}
        onOpenSeedModal={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Reset' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(/hierarchy, projects, chats, and scheduled jobs/)).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('button', { name: 'Export backup' }));
    expect(downloadBackup).toHaveBeenCalledWith(expect.any(String), 'organization-backup.json', 'application/json');
    expect(storeState.resetToDefault).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('button', { name: 'Reset' }));
    expect(storeState.resetToDefault).toHaveBeenCalledOnce();
  });
});
