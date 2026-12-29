/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { VALID_LIFE_WIDGET_IDS } from '@/common/lifeos/lifeLayoutRules';
import {
  buildOrgCardPopoutHash,
  validateOrgCardRoute,
  type OrgCardWindowInfo,
} from '@/common/lifeos/orgCardWindowTypes';
import {
  buildLifeWidgetCardKey,
  FloatingCardPopoutHost,
  MinimizedPopoutDock,
  openOrgCardPopout,
  parsePopoutQuery,
  PopoutCardProvider,
  PopoutCardWindowChrome,
  resetOrgCardPopoutStoreForTest,
  resolvePopoutCardDescriptor,
  setPopoutDockNavigateHandler,
} from '@/renderer/pages/organization/popout';
import { LifeWidgetFrame } from '@/renderer/pages/organization/ecosystem/dashboards/Life/LifeWidgetFrame';
import { DockedOrgChatPanel } from '@/renderer/pages/organization/rightSidebar/DockedOrgChat/DockedOrgChatPanel';
import {
  resetDockedOrgChatStoreForTest,
  resetLifeLayoutStoreForTest,
  resetOrgCardContextForTest,
} from '@/renderer/pages/organization/ecosystem/store';
import { useOrgStore, getOrgStoreSnapshot } from '@/renderer/pages/organization/store/useOrgStore';
import { getSplitPanes, openSplitPane, resetSplitPanesForTest } from '@/renderer/pages/conversation/splitViewStore';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? _key,
  }),
}));

vi.mock('@renderer/pages/costs/CostsPage', () => ({
  default: () => <div data-testid='mock-costs-card'>Mock Costs Card</div>,
}));

vi.mock('@/renderer/pages/organization/components/OrgChatView', () => ({
  OrgChatView: ({ conversationId, variant }: { conversationId?: string; variant?: string }) => (
    <div data-testid='mock-org-chat-view' data-conv-id={conversationId} data-variant={variant} />
  ),
}));

const originalElectronApi = window.electronAPI;

describe('Pop-out Organization Card Windows (renderer UX)', () => {
  beforeEach(() => {
    resetOrgCardPopoutStoreForTest();
    window.electronAPI = undefined;
  });

  afterEach(() => {
    window.electronAPI = originalElectronApi;
    resetOrgCardPopoutStoreForTest();
  });

  it('parses popout query parameters and resolves Life widget card descriptors', () => {
    expect(parsePopoutQuery('?popout=1&cardKey=life_health_readiness&view=life')).toEqual({
      isPopout: true,
      cardKey: 'life_health_readiness',
      widgetId: 'health_readiness',
      viewMode: 'life',
    });

    expect(parsePopoutQuery('', '#/organization?popout=1&cardKey=canvas&view=canvas')).toEqual({
      isPopout: true,
      cardKey: 'canvas',
      widgetId: null,
      viewMode: 'canvas',
    });

    const widgetKey = buildLifeWidgetCardKey('planner_today');
    expect(widgetKey).toBe('life_planner_today');
    const desc = resolvePopoutCardDescriptor(widgetKey);
    expect(desc.route).toBe('/organization?view=life&widget=planner_today');
    expect(desc.inlineOrgViewMode).toBe('life');

    // End-to-end route parity: EVERY static card and EVERY Life widget card passes validateOrgCardRoute + buildOrgCardPopoutHash
    const allCardKeys = [
      'life',
      'home',
      'planner',
      'digest',
      'health',
      'automation',
      'costs',
      'command_center',
      'canvas',
      'connected_accounts',
      'social_browser',
      'jarvis',
      'approvals',
      ...Array.from(VALID_LIFE_WIDGET_IDS).map((id) => buildLifeWidgetCardKey(id)),
    ];
    for (const key of allCardKeys) {
      const card = resolvePopoutCardDescriptor(key);
      expect(validateOrgCardRoute(card.route).ok, `route for ${key}: ${card.route}`).toBe(true);
      expect(buildOrgCardPopoutHash(card.route, card.cardKey).ok, `hash for ${key}`).toBe(true);
    }
  });

  it('invokes native Electron orgCardWindow IPC actions from PopoutCardWindowChrome', async () => {
    const mockInfo: OrgCardWindowInfo = {
      cardKey: 'life',
      route: '/organization?view=life',
      title: 'Life',
      isMinimized: false,
      isMaximized: false,
      isFullScreen: false,
      isAlwaysOnTop: false,
      isFocused: true,
      bounds: { x: 100, y: 100, width: 1280, height: 840 },
    };

    const actionMock = vi.fn(async ({ cardKey, action }: { cardKey: string; action: string }) => {
      if (action === 'close' || action === 'dock_to_main') {
        return { success: true as const, data: null };
      }
      return {
        success: true as const,
        data: {
          ...mockInfo,
          cardKey,
          isAlwaysOnTop: action === 'toggle_always_on_top' ? true : mockInfo.isAlwaysOnTop,
          isFullScreen: action === 'toggle_fullscreen' ? true : mockInfo.isFullScreen,
          isMaximized: action === 'maximize' ? true : mockInfo.isMaximized,
          isMinimized: action === 'minimize' ? true : mockInfo.isMinimized,
        },
      };
    });

    window.electronAPI = {
      orgCardWindowOpen: vi.fn(async () => ({ success: true as const, data: mockInfo })),
      orgCardWindowAction: actionMock,
      orgCardWindowGet: vi.fn(async () => ({ success: true as const, data: mockInfo })),
      orgCardWindowList: vi.fn(async () => ({ success: true as const, data: [mockInfo] })),
    } as unknown as typeof window.electronAPI;

    render(<PopoutCardWindowChrome cardKey='life' />);
    expect(screen.getByTestId('popout-card-window-chrome')).toBeInTheDocument();
    expect(screen.getByTestId('popout-chrome-title')).toHaveTextContent('Life');

    // Accessible labels exist on all controls
    expect(screen.getByRole('button', { name: 'Minimize' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Maximize' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Full Screen' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pin always on top' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Dock back to main window' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close window' })).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('popout-btn-pin'));
    await waitFor(() => {
      expect(actionMock).toHaveBeenCalledWith({ cardKey: 'life', action: 'toggle_always_on_top' });
    });

    fireEvent.click(screen.getByTestId('popout-btn-fullscreen'));
    await waitFor(() => {
      expect(actionMock).toHaveBeenCalledWith({ cardKey: 'life', action: 'toggle_fullscreen' });
    });

    fireEvent.click(screen.getByTestId('popout-btn-minimize'));
    await waitFor(() => {
      expect(actionMock).toHaveBeenCalledWith({ cardKey: 'life', action: 'minimize' });
    });

    fireEvent.click(screen.getByTestId('popout-btn-dock-back'));
    await waitFor(() => {
      expect(actionMock).toHaveBeenCalledWith({ cardKey: 'life', action: 'dock_to_main' });
    });

    fireEvent.click(screen.getByTestId('popout-btn-close'));
    await waitFor(() => {
      expect(actionMock).toHaveBeenCalledWith({ cardKey: 'life', action: 'close' });
    });
  });

  it('supports WebUI floating fallback: open, fullscreen, minimize to dock, restore, dock back, and close', async () => {
    const dockHandler = vi.fn();
    setPopoutDockNavigateHandler(dockHandler);

    render(
      <>
        <FloatingCardPopoutHost />
        <MinimizedPopoutDock />
      </>
    );

    await act(async () => {
      await openOrgCardPopout({ cardKey: 'costs', route: '/costs', title: 'Costs & Budgets' });
    });

    await waitFor(() => {
      expect(screen.getByTestId('floating-popout-window-costs')).toBeInTheDocument();
      expect(screen.getByTestId('mock-costs-card')).toBeInTheDocument();
    });

    // Toggle fullscreen on floating window, then switch to maximize -> fullscreen clears cleanly
    fireEvent.click(screen.getByTestId('floating-btn-fullscreen-costs'));
    await waitFor(() => {
      expect(screen.getByTestId('floating-popout-window-costs')).toHaveAttribute('data-fullscreen', 'true');
      expect(screen.getByTestId('floating-popout-window-costs')).toHaveAttribute('data-maximized', 'false');
    });

    fireEvent.click(screen.getByTestId('floating-btn-maximize-costs'));
    await waitFor(() => {
      expect(screen.getByTestId('floating-popout-window-costs')).toHaveAttribute('data-fullscreen', 'false');
      expect(screen.getByTestId('floating-popout-window-costs')).toHaveAttribute('data-maximized', 'true');
    });

    // Minimize hides floating dialog and reveals minimized dock pill
    fireEvent.click(screen.getByTestId('floating-btn-minimize-costs'));
    await waitFor(() => {
      expect(screen.queryByTestId('floating-popout-window-costs')).toBeNull();
      expect(screen.getByTestId('minimized-popout-dock')).toBeInTheDocument();
      expect(screen.getByTestId('minimized-popout-pill-costs')).toBeInTheDocument();
    });

    // Restore from minimized dock brings floating dialog back
    fireEvent.click(screen.getByTestId('minimized-popout-restore-costs'));
    await waitFor(() => {
      expect(screen.getByTestId('floating-popout-window-costs')).toBeInTheDocument();
      expect(screen.queryByTestId('minimized-popout-dock')).toBeNull();
    });

    // Dock back closes floating overlay and triggers main-window navigation handler
    fireEvent.click(screen.getByTestId('floating-btn-dock-costs'));
    await waitFor(() => {
      expect(screen.queryByTestId('floating-popout-window-costs')).toBeNull();
    });
    expect(dockHandler).toHaveBeenCalledWith({ cardKey: 'costs', route: '/costs' });
  });

  it('renders a quick Pop out card button on LifeWidgetFrame', () => {
    const onPopOut = vi.fn();
    render(
      <LifeWidgetFrame
        id='health_readiness'
        title='Health & Habits'
        icon={<span />}
        span='half'
        density='expanded'
        isFirst
        isLast
        highlighted={false}
        onMoveUp={vi.fn()}
        onMoveDown={vi.fn()}
        onToggleSpan={vi.fn()}
        onChangeDensity={vi.fn()}
        onHide={vi.fn()}
        onAskInChat={vi.fn()}
        onExpandDrilldown={vi.fn()}
        onPopOut={onPopOut}
      >
        <div>Widget Content</div>
      </LifeWidgetFrame>
    );

    const popOutBtn = screen.getByTestId('life-widget-popout-health_readiness');
    expect(popOutBtn).toHaveAttribute('aria-label', 'Open in pop-out window');
    fireEvent.click(popOutBtn);
    expect(onPopOut).toHaveBeenCalledTimes(1);
  });

  it('shows clear Pop-out badge and Back label on both native chrome and floating fallback headers', async () => {
    render(<PopoutCardWindowChrome cardKey='life' />);
    expect(screen.getByTestId('popout-card-window-chrome')).toHaveTextContent('Pop-out');
    expect(screen.getByTestId('popout-btn-dock-back')).toHaveTextContent('Back');

    render(<FloatingCardPopoutHost />);
    await act(async () => {
      await openOrgCardPopout({ cardKey: 'costs', route: '/costs', title: 'Costs & Budgets' });
    });
    await waitFor(() => {
      expect(screen.getByTestId('floating-popout-window-costs')).toBeInTheDocument();
    });
    expect(screen.getByTestId('floating-popout-window-costs')).toHaveTextContent('Pop-out');
    expect(screen.getByTestId('floating-btn-dock-costs')).toHaveTextContent('Back');
  });

  it('P0 regression: mounting pop-out DockedOrgChatPanel keeps main window non-CEO chat, side-by-side panes, and conversation order untouched', async () => {
    resetLifeLayoutStoreForTest();
    resetDockedOrgChatStoreForTest({ collapsed: false, side: 'right', shareCardContext: true });
    resetOrgCardContextForTest();
    resetSplitPanesForTest();

    // Main window starts with an active non-CEO conversation + side-by-side split chats
    openSplitPane({ scope: 'workplace', conversationId: 'wp-split-2', name: 'Side Chat 2' });

    const Harness: React.FC<{ onReady: (api: ReturnType<typeof useOrgStore>) => void }> = ({ onReady }) => {
      const org = useOrgStore();
      React.useEffect(() => {
        onReady(org);
      }, [org, onReady]);
      return null;
    };

    let storeApi: ReturnType<typeof useOrgStore> | null = null;
    render(<Harness onReady={(api) => (storeApi = api)} />);
    await waitFor(() => expect(storeApi).not.toBeNull());

    act(() => {
      storeApi!.setActiveScope('organization');
      storeApi!.addOrgConversation({
        id: 'conv-ceo-existing',
        title: 'Root CEO Chat',
        type: 'ceo_directive',
        mode: 'organization',
        sourceNodeId: 'root-ceo',
        targetNodeId: 'root-ceo',
        targetAgentId: getOrgStoreSnapshot().hierarchy.rootCeo.ceoAgent.id,
        timestamp: 1000,
        messages: [{ id: 'm-ceo', sender: 'User', role: 'user', content: 'Hi CEO', timestamp: 1000 }],
      });
      storeApi!.addOrgConversation({
        id: 'conv-proj-side',
        title: 'Project Side Chat',
        type: 'project_execution',
        mode: 'organization',
        sourceNodeId: 'proj-1',
        targetNodeId: 'proj-1',
        timestamp: 2000,
        messages: [{ id: 'm-proj', sender: 'User', role: 'user', content: 'Side work', timestamp: 2000 }],
      });
      storeApi!.addOrgConversation({
        id: 'conv-dept-active',
        title: 'Active Dept Chat',
        type: 'department_directive',
        mode: 'organization',
        sourceNodeId: 'dept-1',
        targetNodeId: 'dept-1',
        timestamp: 3000,
        messages: [{ id: 'm-dept', sender: 'User', role: 'user', content: 'Working here', timestamp: 3000 }],
      });
      storeApi!.setSelectedConversationId('conv-dept-active');
      storeApi!.openConversationSideBySide('conv-proj-side');
      storeApi!.setSelectedConversationId('conv-dept-active', 'conv-dept-active');
    });

    const beforeSnap = getOrgStoreSnapshot();
    expect(beforeSnap.selectedConversationId).toBe('conv-dept-active');
    expect(beforeSnap.openConversationIds).toEqual(['conv-dept-active', 'conv-proj-side']);
    const beforeOrder = beforeSnap.conversations.map((c) => c.id);
    expect(beforeOrder[0]).toBe('conv-dept-active');

    // Mount DockedOrgChatPanel inside PopoutCardProvider (simulating Life pop-out opening in front)
    render(
      <PopoutCardProvider active>
        <DockedOrgChatPanel />
      </PopoutCardProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('mock-org-chat-view')).toHaveAttribute('data-variant', 'docked');
      expect(screen.getByTestId('mock-org-chat-view')).toHaveAttribute('data-conv-id', 'conv-ceo-existing');
    });

    // Main-window hijack button ("Open in full chat") is hidden inside pop-out cards
    expect(screen.queryByTestId('docked-chat-popout-btn')).toBeNull();

    // Triggering non-selecting openChat for Root CEO (as DockedOrgChatPanel does) must NOT reorder or switch main chat
    act(() => {
      storeApi!.openChat({ type: 'ceo', id: 'root-ceo', createNew: false }, { scope: 'organization', select: false });
    });

    const afterSnap = getOrgStoreSnapshot();
    expect(afterSnap.selectedConversationId).toBe('conv-dept-active');
    expect(afterSnap.openConversationIds).toEqual(['conv-dept-active', 'conv-proj-side']);
    expect(afterSnap.orgViewMode).toBe('chat');
    expect(afterSnap.conversations.map((c) => c.id)).toEqual(beforeOrder);
    expect(getSplitPanes().map((p) => p.conversationId)).toEqual(['wp-split-2']);

    // Verify pop-out window URL context (?popout=1) never overwrites main window localStorage layout keys
    const originalHash = window.location.hash;
    localStorage.setItem('aionui:org-selected-conversation', JSON.stringify('conv-dept-active'));
    localStorage.setItem(
      'aionui:org-open-conversations:organization',
      JSON.stringify(['conv-dept-active', 'conv-proj-side'])
    );
    try {
      window.location.hash = '#/organization?view=life&popout=1&cardKey=life';
      act(() => {
        storeApi!.setSelectedConversationId('conv-ceo-existing');
      });
      expect(JSON.parse(localStorage.getItem('aionui:org-selected-conversation') || 'null')).toBe('conv-dept-active');
      expect(JSON.parse(localStorage.getItem('aionui:org-open-conversations:organization') || '[]')).toEqual([
        'conv-dept-active',
        'conv-proj-side',
      ]);
    } finally {
      window.location.hash = originalHash;
      resetSplitPanesForTest();
    }

    // Even when main window is in Workplace scope, non-selecting org openChat updates organizationConversations
    // without switching scope or clobbering Workplace active selection
    act(() => {
      storeApi!.setActiveScope('workplace');
      const created = storeApi!.openChat(
        { type: 'ceo', id: 'root-ceo', createNew: true },
        { scope: 'organization', select: false }
      );
      expect(created.ok).toBe(true);
      expect(created.conversationId).toBeTruthy();
      const wpSnap = getOrgStoreSnapshot();
      expect(wpSnap.activeScope).toBe('workplace');
      expect(wpSnap.organizationConversations?.some((c) => c.id === created.conversationId)).toBe(true);
    });
  });

  it('updates organizationConversations and notifies subscribers when changing CEO CLI/model while activeScope is workplace', async () => {
    let storeApi: ReturnType<typeof useOrgStore> | null = null;
    const ObservedCeoChat: React.FC<{ onReady: (api: ReturnType<typeof useOrgStore>) => void }> = ({ onReady }) => {
      const org = useOrgStore();
      React.useEffect(() => {
        onReady(org);
      }, [org, onReady]);
      const ceoChat = org.organizationConversations.find((c) => c.id === 'conv-ceo-life-card');
      return (
        <div
          data-testid='observed-ceo-chat'
          data-cli={ceoChat?.assistantId ?? ''}
          data-model={ceoChat?.assistantModel?.modelId ?? ceoChat?.targetAgentModel?.modelId ?? ''}
        />
      );
    };

    render(<ObservedCeoChat onReady={(api) => (storeApi = api)} />);
    await waitFor(() => expect(storeApi).not.toBeNull());

    const ceoAgentId = getOrgStoreSnapshot().hierarchy.rootCeo.ceoAgent.id;
    act(() => {
      storeApi!.setActiveScope('organization');
      storeApi!.addOrgConversation({
        id: 'conv-ceo-life-card',
        title: 'Root CEO Chat',
        type: 'ceo_directive',
        mode: 'organization',
        sourceNodeId: 'root-ceo',
        targetNodeId: 'root-ceo',
        targetAgentId: ceoAgentId,
        timestamp: 5000,
        messages: [{ id: 'm-1', sender: 'User', role: 'user', content: 'Hello CEO', timestamp: 5000 }],
      });
      // Switch to workplace scope (as happens in Life pop-out when workplace is persisted in localStorage)
      storeApi!.setActiveScope('workplace');
    });

    expect(getOrgStoreSnapshot().activeScope).toBe('workplace');

    // 1. Change CLI on the organization CEO conversation while activeScope is workplace
    act(() => {
      const latest = getOrgStoreSnapshot().organizationConversations.find((c) => c.id === 'conv-ceo-life-card')!;
      storeApi!.addOrgConversation({
        ...latest,
        assistantId: 'codex',
        assistantModel: undefined,
        backendConversationId: undefined,
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId('observed-ceo-chat')).toHaveAttribute('data-cli', 'codex');
    });

    // 2. Change model on the pinned CLI (also verify legacy mode: undefined preserves organization scope)
    act(() => {
      const latest = getOrgStoreSnapshot().organizationConversations.find((c) => c.id === 'conv-ceo-life-card')!;
      const { mode: _omitted, ...withoutMode } = latest;
      storeApi!.addOrgConversation({
        ...withoutMode,
        assistantModel: { modelId: 'gpt-5-codex', modelName: 'GPT-5 Codex' },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId('observed-ceo-chat')).toHaveAttribute('data-model', 'gpt-5-codex');
    });
    expect(getOrgStoreSnapshot().activeScope).toBe('workplace');
    expect(getOrgStoreSnapshot().conversations.some((c) => c.id === 'conv-ceo-life-card')).toBe(false);

    // 3. Clearing CLI and updating default agent model also updates organizationConversations
    act(() => {
      const latest = getOrgStoreSnapshot().organizationConversations.find((c) => c.id === 'conv-ceo-life-card')!;
      storeApi!.addOrgConversation({ ...latest, assistantId: undefined, assistantModel: undefined });
      storeApi!.updateAgentModel(ceoAgentId, {
        providerId: 'prov-1',
        modelId: 'gemini-2.5-pro',
        modelName: 'Gemini 2.5 Pro',
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId('observed-ceo-chat')).toHaveAttribute('data-cli', '');
      expect(screen.getByTestId('observed-ceo-chat')).toHaveAttribute('data-model', 'gemini-2.5-pro');
    });
  });
});
