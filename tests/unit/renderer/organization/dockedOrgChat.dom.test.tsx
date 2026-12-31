/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ipcBridge } from '@/common';
import {
  getDockedConversationIds,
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

type MockConv = {
  id: string;
  type: string;
  targetNodeId?: string;
  targetAgentId?: string;
  timestamp: number;
  updatedAt?: number;
  messages: Array<{ id: string; role: string; content: string; timestamp: number }>;
};

let mockConversations: MockConv[] = [];
let mockWorkingConversationIds: string[] = [];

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
    conversations: mockConversations,
    organizationConversations: mockConversations,
    workingConversationIds: mockWorkingConversationIds,
    openChat: vi.fn(() => ({ ok: true, conversationId: 'conv-ceo' })),
    setSelectedConversationId: vi.fn(),
    setOrgViewMode: vi.fn(),
  }),
}));

describe('OrgCardShell & DockedOrgChatPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedChatProps.length = 0;
    mockConversations = [
      { id: 'conv-ceo', type: 'ceo_directive', targetNodeId: 'root-ceo', timestamp: 2, messages: [] },
      { id: 'conv-alex', type: 'agent_direct', targetAgentId: 'mem-1', timestamp: 1, messages: [] },
    ];
    mockWorkingConversationIds = [];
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

  it('keeps an actively working Root CEO conversation pinned instead of falling back to an older idle chat', () => {
    mockConversations = [
      {
        id: 'conv-ceo-old',
        type: 'ceo_directive',
        targetNodeId: 'root-ceo',
        timestamp: 1000,
        updatedAt: 1000,
        messages: [],
      },
      {
        id: 'conv-ceo-active',
        type: 'ceo_directive',
        targetNodeId: 'root-ceo',
        timestamp: 2000,
        updatedAt: 2000,
        messages: [{ id: 'm1', role: 'user', content: 'check why my sleep is not showing', timestamp: 2000 }],
      },
    ];
    mockWorkingConversationIds = ['conv-ceo-active'];
    resetDockedOrgChatStoreForTest({
      collapsed: false,
      side: 'right',
      lastTargetKey: 'ceo:ceo-1',
      lastConversationByTarget: { 'ceo:ceo-1': 'conv-ceo-active' },
    });

    const { rerender } = render(
      <MemoryRouter>
        <OrgCardShell cardId='health' cardTitle='Org Health Dashboard' routePath='/org-health'>
          <div>Card Body</div>
        </OrgCardShell>
      </MemoryRouter>
    );

    expect(screen.getByTestId('mock-docked-chat').getAttribute('data-conv')).toBe('conv-ceo-active');

    // Simulate transient store sync where conv-ceo-active is temporarily missing from conversations
    // while still actively working — DockedOrgChatPanel must stay pinned on conv-ceo-active!
    mockConversations = [
      {
        id: 'conv-ceo-old',
        type: 'ceo_directive',
        targetNodeId: 'root-ceo',
        timestamp: 1000,
        updatedAt: 1000,
        messages: [],
      },
    ];
    rerender(
      <MemoryRouter>
        <OrgCardShell cardId='health' cardTitle='Org Health Dashboard' routePath='/org-health'>
          <div>Card Body</div>
        </OrgCardShell>
      </MemoryRouter>
    );
    expect(screen.getByTestId('mock-docked-chat').getAttribute('data-conv')).toBe('conv-ceo-active');
  });

  it('prefers an actively working Root CEO conversation over a newer idle chat when savedId is unset', () => {
    mockConversations = [
      {
        id: 'conv-ceo-idle-newer',
        type: 'ceo_directive',
        targetNodeId: 'root-ceo',
        timestamp: 5000,
        updatedAt: 5000,
        messages: [],
      },
      {
        id: 'conv-ceo-working',
        type: 'ceo_directive',
        targetNodeId: 'root-ceo',
        timestamp: 4000,
        updatedAt: 4000,
        messages: [],
      },
    ];
    mockWorkingConversationIds = ['conv-ceo-working'];
    resetDockedOrgChatStoreForTest({
      collapsed: false,
      side: 'right',
      lastTargetKey: 'ceo:ceo-1',
      lastConversationByTarget: {},
    });

    render(
      <MemoryRouter>
        <OrgCardShell cardId='health' cardTitle='Org Health Dashboard' routePath='/org-health'>
          <div>Card Body</div>
        </OrgCardShell>
      </MemoryRouter>
    );

    expect(screen.getByTestId('mock-docked-chat').getAttribute('data-conv')).toBe('conv-ceo-working');
  });

  it('syncs lastConversationByTarget across windows via org.dockedPrefsChanged without overriding local layout prefs', () => {
    const orgEventListeners: Array<(event: unknown) => void> = [];
    vi.mocked(ipcBridge.org.onOrgEvent).mockImplementation((cb) => {
      const listener = cb as (event: unknown) => void;
      orgEventListeners.push(listener);
      return () => {
        const idx = orgEventListeners.indexOf(listener);
        if (idx >= 0) orgEventListeners.splice(idx, 1);
      };
    });

    mockConversations = [
      {
        id: 'conv-ceo-old',
        type: 'ceo_directive',
        targetNodeId: 'root-ceo',
        timestamp: 1000,
        updatedAt: 1000,
        messages: [],
      },
      {
        id: 'conv-ceo-popout',
        type: 'ceo_directive',
        targetNodeId: 'root-ceo',
        timestamp: 3000,
        updatedAt: 3000,
        messages: [],
      },
    ];
    resetDockedOrgChatStoreForTest({
      collapsed: false,
      side: 'left',
      lastTargetKey: 'ceo:ceo-1',
      lastConversationByTarget: { 'ceo:ceo-1': 'conv-ceo-old' },
    });

    render(
      <MemoryRouter>
        <OrgCardShell cardId='health' cardTitle='Org Health Dashboard' routePath='/org-health'>
          <div>Card Body</div>
        </OrgCardShell>
      </MemoryRouter>
    );

    expect(screen.getByTestId('mock-docked-chat').getAttribute('data-conv')).toBe('conv-ceo-old');
    expect(screen.getByTestId('docked-org-chat-panel').getAttribute('data-dock-side')).toBe('left');

    act(() => {
      for (const listener of orgEventListeners) {
        listener({
          type: 'org.dockedPrefsChanged',
          payload: {
            value: JSON.stringify({
              side: 'right',
              collapsed: true,
              lastTargetKey: 'ceo:ceo-1',
              lastConversationByTarget: { 'ceo:ceo-1': 'conv-ceo-popout' },
            }),
          },
        });
      }
    });

    expect(screen.getByTestId('mock-docked-chat').getAttribute('data-conv')).toBe('conv-ceo-popout');
    expect(getDockedConversationIds()).toContain('conv-ceo-popout');
    // Local dock side and collapsed state stay untouched
    expect(screen.getByTestId('docked-org-chat-panel').getAttribute('data-dock-side')).toBe('left');
  });

  it('renders ChatHistoryButton for the docked target and switches to a selected previous chat', async () => {
    mockConversations = [
      {
        id: 'conv-ceo-old',
        title: 'Old CEO Thread',
        type: 'ceo_directive',
        targetNodeId: 'root-ceo',
        timestamp: 1000,
        updatedAt: 1000,
        messages: [],
      },
      {
        id: 'conv-ceo-current',
        title: 'Current CEO Thread',
        type: 'ceo_directive',
        targetNodeId: 'root-ceo',
        timestamp: 2000,
        updatedAt: 2000,
        messages: [],
      },
    ];
    mockWorkingConversationIds = [];
    resetDockedOrgChatStoreForTest({
      collapsed: false,
      side: 'right',
      lastTargetKey: 'ceo:ceo-1',
      lastConversationByTarget: { 'ceo:ceo-1': 'conv-ceo-current' },
    });

    render(
      <MemoryRouter>
        <OrgCardShell cardId='health' cardTitle='Org Health Dashboard' routePath='/org-health'>
          <div>Card Body</div>
        </OrgCardShell>
      </MemoryRouter>
    );

    expect(screen.getByTestId('mock-docked-chat').getAttribute('data-conv')).toBe('conv-ceo-current');
    fireEvent.click(screen.getByTestId('docked-chat-history-btn'));
    expect(await screen.findByText('Old CEO Thread')).toBeTruthy();
    fireEvent.click(screen.getByTestId('docked-chat-history-btn-item-conv-ceo-old'));
    expect(screen.getByTestId('mock-docked-chat').getAttribute('data-conv')).toBe('conv-ceo-old');
  });
});
