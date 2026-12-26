/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  resetDockedOrgChatStoreForTest,
  resetLifeLayoutStoreForTest,
  resetOrgCardContextForTest,
} from '@renderer/pages/organization/ecosystem/store';
import { OrgCardShell } from '@renderer/pages/organization/rightSidebar/DockedOrgChat';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, opts?: { defaultValue?: string; count?: number; name?: string }) => {
      let text = opts?.defaultValue ?? _key;
      if (opts?.count !== undefined) text = text.replace('{{count}}', String(opts.count));
      if (opts?.name !== undefined) text = text.replace('{{name}}', opts.name);
      return text;
    },
  }),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    org: {
      saveData: vi.fn().mockResolvedValue(true),
      loadData: vi.fn().mockResolvedValue(null),
      onOrgEvent: vi.fn(() => () => {}),
    },
  },
}));

const capturedChatProps: Array<{ conversationId?: string; variant?: string; extraSystemContext?: string }> = [];

vi.mock('@renderer/pages/organization/components/OrgChatView', () => ({
  OrgChatView: (props: { conversationId?: string; variant?: string; extraSystemContext?: string }) => {
    capturedChatProps.push(props);
    return (
      <div data-testid='mock-docked-chat' data-conv={props.conversationId} data-variant={props.variant}>
        {props.extraSystemContext}
      </div>
    );
  },
}));

vi.mock('@renderer/pages/organization/store/useOrgStore', () => ({
  useOrgStore: () => ({
    hierarchy: {
      rootCeo: {
        id: 'root-ceo',
        ceoAgent: {
          id: 'ceo-1',
          name: 'Shiraj CEO',
          role: 'ceo',
          status: 'idle',
          assignedTeamIds: [],
          canonicalAgentId: 'ceo-1',
          lastActiveAt: null,
        },
      },
      departments: [
        {
          id: 'dept-1',
          name: 'Growth',
          status: 'idle',
          lastActiveAt: null,
          departmentCeoAgent: {
            id: 'head-1',
            name: 'Maya Head',
            role: 'department_head',
            status: 'idle',
            assignedTeamIds: [],
            canonicalAgentId: 'head-1',
            lastActiveAt: null,
          },
          teams: [],
        },
      ],
    },
    members: [
      {
        id: 'mem-1',
        name: 'Alex Coach',
        role: 'specialist',
        title: 'Health Coach',
        departmentId: 'dept-1',
        status: 'idle',
        assignedTeamIds: [],
        canonicalAgentId: 'mem-1',
        lastActiveAt: null,
      },
    ],
    conversations: [
      { id: 'conv-ceo', type: 'ceo_directive', targetNodeId: 'root-ceo', timestamp: 2, messages: [] },
      { id: 'conv-alex', type: 'agent_direct', targetAgentId: 'mem-1', timestamp: 1, messages: [] },
    ],
    organizationConversations: [
      { id: 'conv-ceo', type: 'ceo_directive', targetNodeId: 'root-ceo', timestamp: 2, messages: [] },
      { id: 'conv-alex', type: 'agent_direct', targetAgentId: 'mem-1', timestamp: 1, messages: [] },
    ],
    workingConversationIds: [],
    openChat: vi.fn(() => ({ ok: true, conversationId: 'conv-ceo' })),
    setSelectedConversationId: vi.fn(),
    setOrgViewMode: vi.fn(),
  }),
}));

describe('OrgCardShell & DockedOrgChatPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedChatProps.length = 0;
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1440 });
    resetLifeLayoutStoreForTest();
    resetDockedOrgChatStoreForTest({ collapsed: false, side: 'right', shareCardContext: true });
    resetOrgCardContextForTest();
  });

  it('toggles left/right dock side, collapses to rail, and injects active card context into docked chat', async () => {
    render(
      <MemoryRouter>
        <OrgCardShell cardId='health' cardTitle='Org Health Dashboard' routePath='/org-health'>
          <div data-testid='card-content'>Card Body</div>
        </OrgCardShell>
      </MemoryRouter>
    );

    const panel = screen.getByTestId('docked-org-chat-panel');
    expect(panel.getAttribute('data-dock-side')).toBe('right');
    expect(screen.getByTestId('docked-chat-context-chip').textContent).toContain('Org Health Dashboard');
    await waitFor(() => {
      expect(screen.getByTestId('mock-docked-chat').textContent).toContain('organize_org_card_layout');
    });

    // Flip side from right -> left
    fireEvent.click(screen.getByTestId('docked-chat-flip-side-btn'));
    expect(screen.getByTestId('docked-org-chat-panel').getAttribute('data-dock-side')).toBe('left');

    // Collapse to slim rail and expand back
    fireEvent.click(screen.getByTestId('docked-chat-collapse-btn'));
    expect(screen.getByTestId('docked-org-chat-rail')).toBeTruthy();
    expect(screen.queryByTestId('docked-org-chat-panel')).toBeNull();

    fireEvent.click(screen.getByTestId('docked-chat-expand-btn'));
    expect(screen.getByTestId('docked-org-chat-panel')).toBeTruthy();
  });
});
