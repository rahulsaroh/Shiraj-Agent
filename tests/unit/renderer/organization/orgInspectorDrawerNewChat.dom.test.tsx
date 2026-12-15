/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { OrgConversation, OrgHierarchy } from '@/types/organization';

const { executeDirectiveMock } = vi.hoisted(() => ({
  executeDirectiveMock: vi.fn(),
}));

let mockConversations: OrgConversation[] = [];
const addOrgConversationMock = vi.fn((conv: OrgConversation) => {
  mockConversations = [
    conv,
    ...mockConversations.filter((c) => c.id !== conv.id && (c.backendTeamId || c.messages.length > 0)),
  ];
});

const makeHierarchy = (): OrgHierarchy => ({
  rootCeo: {
    id: 'root-ceo',
    name: 'Global Executive HQ',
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
      id: 'dept-app-dev',
      name: 'App Development',
      parentDepartmentId: 'root-ceo',
      workspacePath: '/apps',
      status: 'idle',
      lastActiveAt: 1,
      linkedProjects: [],
      departmentCeoAgent: {
        id: 'agent-dept-app-dev',
        canonicalAgentId: 'canonical-head-dept-app-dev',
        name: 'App Development Head',
        title: 'Department CEO',
        role: 'department_ceo',
        assignedTeamIds: [],
        status: 'idle',
        lastActiveAt: 1,
      },
      teams: [],
    },
  ],
});

vi.mock('@/renderer/pages/organization/store/useOrgStore', () => ({
  useOrgStore: () => ({
    hierarchy: makeHierarchy(),
    projects: [],
    conversations: mockConversations,
    nodeStatuses: {},
    addOrgConversation: addOrgConversationMock,
    updateNodeStatus: vi.fn(),
    updateDepartment: vi.fn(),
    updateTeamNode: vi.fn(),
    addDepartment: vi.fn(),
    addSubTeam: vi.fn(),
    addTeamMember: vi.fn(),
    updateRootCeo: vi.fn(),
    updateAgentModel: vi.fn(),
    setSelectedConversationId: vi.fn(),
    setOrgViewMode: vi.fn(),
    upsertOrgProject: vi.fn(),
    openChat: vi.fn(),
  }),
}));

vi.mock('@/renderer/pages/organization/utils/orgDelegationEngine', () => ({
  OrgDelegationEngine: vi.fn().mockImplementation(() => ({
    executeDirective: executeDirectiveMock,
  })),
}));

vi.mock('@/renderer/pages/organization/components/OrgModelSelector', () => ({
  OrgCliSelector: () => null,
  OrgModelSelector: () => <div data-testid='org-model-selector' />,
}));

vi.mock('@/renderer/components/knowledge', () => ({
  MemberKnowledgePanel: () => null,
  KnowledgeChip: () => null,
}));

vi.mock('@/renderer/components/memberHandbook', () => ({
  HandbookStatusRow: () => null,
}));

vi.mock('@/renderer/pages/organization/components/AddAssistantFromCatalogModal', () => ({
  AddAssistantFromCatalogModal: () => null,
}));

vi.mock('react-i18next', async (importOriginal) => ({
  ...((await importOriginal()) as typeof import('react-i18next')),
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => String(opts?.defaultValue || key),
  }),
}));

import OrgInspectorDrawer from '@/renderer/pages/organization/components/OrgInspectorDrawer';

describe('OrgInspectorDrawer new chat action', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Element.prototype.scrollIntoView = vi.fn();
    mockConversations = [
      {
        id: 'conv-existing',
        title: 'App Development Thread',
        type: 'dept_handoff',
        sourceNodeId: 'dept-app-dev',
        targetNodeId: 'dept-app-dev',
        targetAgentName: 'App Development Head',
        timestamp: 1000,
        messages: [
          {
            id: 'msg-1',
            sender: 'You',
            role: 'user',
            content: 'Previous directive message',
            timestamp: 1000,
          },
          {
            id: 'msg-2',
            sender: 'App Development Head',
            role: 'lead',
            content: 'Previous assistant reply',
            timestamp: 1001,
          },
        ],
      },
    ];
  });

  it('starts a new empty chat thread when clicking the New chat button in the footer', () => {
    const { rerender } = render(
      <OrgInspectorDrawer selectedNodeId='dept-app-dev' selectedNodeType='department' visible onClose={vi.fn()} />
    );

    expect(screen.getByText('Previous directive message')).toBeTruthy();

    const newChatButtons = screen.getAllByRole('button', { name: /New chat/i });
    expect(newChatButtons.length).toBeGreaterThanOrEqual(1);

    fireEvent.click(newChatButtons[0]);

    expect(addOrgConversationMock).toHaveBeenCalledTimes(1);
    const createdConv = addOrgConversationMock.mock.calls[0][0];
    expect(createdConv.messages).toEqual([]);
    expect(createdConv.sourceNodeId).toBe('dept-app-dev');

    // Re-render to reflect updated store conversations
    rerender(
      <OrgInspectorDrawer selectedNodeId='dept-app-dev' selectedNodeType='department' visible onClose={vi.fn()} />
    );

    expect(screen.queryByText('Previous directive message')).toBeNull();
    expect(screen.getByText('No messages in this thread')).toBeTruthy();
  });

  it('starts a new chat when typing /clear and clicking Send without executing a directive', () => {
    const { rerender } = render(
      <OrgInspectorDrawer selectedNodeId='dept-app-dev' selectedNodeType='department' visible onClose={vi.fn()} />
    );

    const input = screen.getByPlaceholderText('Dispatch directive to App Development Head...');
    fireEvent.change(input, { target: { value: '/clear' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/i }));

    expect(executeDirectiveMock).not.toHaveBeenCalled();
    expect(addOrgConversationMock).toHaveBeenCalledTimes(1);

    rerender(
      <OrgInspectorDrawer selectedNodeId='dept-app-dev' selectedNodeType='department' visible onClose={vi.fn()} />
    );

    expect(screen.queryByText('Previous directive message')).toBeNull();
    expect(screen.getByText('No messages in this thread')).toBeTruthy();
  });
});
