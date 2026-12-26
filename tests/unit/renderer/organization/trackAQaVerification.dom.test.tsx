/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrgLayoutChangedEventPayload } from '@/common/lifeos/cardCommandProtocol';
import { createDefaultLifeLayout } from '@/common/lifeos/lifeLayoutRules';
import {
  resetDockedOrgChatStoreForTest,
  resetLifeLayoutStoreForTest,
  resetOrgCardContextForTest,
  useLifeLayoutStore,
} from '@renderer/pages/organization/ecosystem/store';
import { LifeWidgetFrame } from '@renderer/pages/organization/ecosystem/dashboards/Life/LifeWidgetFrame';
import { DailyInboxDigestWidget } from '@renderer/pages/organization/ecosystem/dashboards/Life/lifeWidgetRegistry';
import { OrgCardShell } from '@renderer/pages/organization/rightSidebar/DockedOrgChat';

const orgEventListeners = new Set<(event: unknown) => void>();
const openChatMock = vi.fn((target: { type: string; id: string; createNew?: boolean }) => ({
  ok: true,
  conversationId: `conv-${target.type}-${target.id}`,
}));
const getDailyPersonalDigestMock = vi.fn();

let chatMountCount = 0;

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, opts?: { defaultValue?: string; count?: number }) => {
      let text = opts?.defaultValue ?? _key;
      if (opts?.count !== undefined) text = text.replace('{{count}}', String(opts.count));
      return text;
    },
  }),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    org: {
      saveData: vi.fn().mockResolvedValue(true),
      loadData: vi.fn().mockResolvedValue(null),
      onOrgEvent: vi.fn((cb: (event: unknown) => void) => {
        orgEventListeners.add(cb);
        return () => orgEventListeners.delete(cb);
      }),
    },
  },
}));

vi.mock('@/common/adapter/ipcBridge', () => ({
  ecosystem: {
    getDailyPersonalDigest: (...args: unknown[]) => getDailyPersonalDigestMock(...args),
  },
  triage: {
    listOutbox: vi.fn().mockResolvedValue({ success: true, data: [] }),
    getKillSwitchState: vi.fn().mockResolvedValue({
      success: true,
      data: {
        globalPauseAll: false,
        globalPauseReason: null,
        triageAutoReplyPaused: false,
        triageAutoReplyReason: null,
        triageAutoReplyPausedAt: null,
        triageAutoReplyPausedBy: null,
        pausedAccountIds: [],
      },
    }),
    onOutboxChanged: vi.fn(() => () => {}),
  },
}));

vi.mock('@renderer/pages/organization/components/OrgChatView', () => ({
  OrgChatView: ({
    conversationId,
    variant,
    extraSystemContext,
  }: {
    conversationId?: string;
    variant?: string;
    extraSystemContext?: string;
  }) => {
    const [streamToken] = useState(() => `stream-${++chatMountCount}`);
    useEffect(() => {
      return () => {};
    }, []);
    return (
      <div
        data-testid='stateful-docked-chat'
        data-conv={conversationId}
        data-variant={variant}
        data-stream-token={streamToken}
      >
        {extraSystemContext || 'no-context'}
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
          title: 'Chief Executive Officer',
          role: 'CEO',
          status: 'idle',
          provider: 'claude',
          model: 'sonnet',
        },
        chiefOfStaffAgent: {
          id: 'cos-1',
          name: 'Nova CoS',
          title: 'Chief of Staff',
          role: 'CoS',
          status: 'idle',
          provider: 'claude',
          model: 'sonnet',
        },
      },
      departments: [
        {
          id: 'dept-growth',
          name: 'Growth',
          departmentCeoAgent: {
            id: 'head-growth',
            name: 'Maya Growth',
            title: 'Growth Lead',
            role: 'Lead',
            status: 'idle',
            provider: 'claude',
            model: 'sonnet',
          },
          teams: [],
        },
      ],
    },
    members: [
      {
        id: 'mem-alex',
        name: 'Alex Coach',
        title: 'Health Coach',
        role: 'Coach',
        status: 'idle',
        provider: 'claude',
        model: 'sonnet',
        departmentId: 'dept-growth',
      },
    ],
    conversations: [
      {
        id: 'conv-ceo-root-ceo',
        type: 'ceo_directive',
        targetNodeId: 'root-ceo',
        title: 'CEO',
        timestamp: 200,
        messages: [],
      },
    ],
    organizationConversations: [
      {
        id: 'conv-ceo-root-ceo',
        type: 'ceo_directive',
        targetNodeId: 'root-ceo',
        title: 'CEO',
        timestamp: 200,
        messages: [],
      },
    ],
    workingConversationIds: ['conv-ceo-root-ceo'],
    openChat: openChatMock,
    setSelectedConversationId: vi.fn(),
    setOrgViewMode: vi.fn(),
  }),
}));

const LayoutObserver: React.FC = () => {
  const { layout } = useLifeLayoutStore();
  return <div data-testid='observed-first-widget'>{layout.widgets[0]?.id}</div>;
};

describe('Track A QA Verification', () => {
  beforeEach(() => {
    chatMountCount = 0;
    orgEventListeners.clear();
    openChatMock.mockClear();
    getDailyPersonalDigestMock.mockReset();
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1440 });
    resetLifeLayoutStoreForTest();
    resetDockedOrgChatStoreForTest({ collapsed: false, side: 'right', shareCardContext: true });
    resetOrgCardContextForTest();
  });

  it('preserves mounted OrgChatView instance (active stream) across left/right flips and collapse/expand', async () => {
    render(
      <MemoryRouter>
        <OrgCardShell cardId='life' cardTitle='Life' routePath='/organization'>
          <div data-testid='life-body'>Life Content</div>
        </OrgCardShell>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId('stateful-docked-chat')).toBeTruthy();
    });

    const initialToken = screen.getByTestId('stateful-docked-chat').getAttribute('data-stream-token');
    expect(initialToken).toBe('stream-1');

    // Flip right -> left -> right: stream token MUST stay identical (zero unmount/remount)
    fireEvent.click(screen.getByTestId('docked-chat-flip-side-btn'));
    expect(screen.getByTestId('docked-org-chat-panel').getAttribute('data-dock-side')).toBe('left');
    expect(screen.getByTestId('stateful-docked-chat').getAttribute('data-stream-token')).toBe(initialToken);

    fireEvent.click(screen.getByTestId('docked-chat-flip-side-btn'));
    expect(screen.getByTestId('docked-org-chat-panel').getAttribute('data-dock-side')).toBe('right');
    expect(screen.getByTestId('stateful-docked-chat').getAttribute('data-stream-token')).toBe(initialToken);

    // Collapse to rail and expand back: stream token MUST stay identical
    fireEvent.click(screen.getByTestId('docked-chat-collapse-btn'));
    expect(screen.getByTestId('docked-org-chat-rail')).toBeTruthy();
    expect(screen.queryByTestId('docked-org-chat-panel')).toBeNull();
    expect(screen.getByTestId('stateful-docked-chat').getAttribute('data-stream-token')).toBe(initialToken);

    fireEvent.click(screen.getByTestId('docked-chat-expand-btn'));
    expect(screen.getByTestId('docked-org-chat-panel')).toBeTruthy();
    expect(screen.getByTestId('stateful-docked-chat').getAttribute('data-stream-token')).toBe(initialToken);
    expect(chatMountCount).toBe(1);
  });

  it('passes { scope: organization, select: false } to openChat so docked 1:1 chat never hijacks orgViewMode', async () => {
    render(
      <MemoryRouter>
        <OrgCardShell cardId='life' cardTitle='Life' routePath='/organization'>
          <div>Body</div>
        </OrgCardShell>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId('docked-chat-new-btn')).toBeTruthy();
    });

    fireEvent.click(screen.getByTestId('docked-chat-new-btn'));
    expect(openChatMock).toHaveBeenCalledWith(
      { type: 'ceo', id: 'root-ceo', createNew: true },
      { scope: 'organization', select: false }
    );
  });

  it('displays LayoutActionReceiptCard on incoming org.layoutChanged and reverts on 1-click Undo', async () => {
    render(
      <MemoryRouter>
        <OrgCardShell cardId='life' cardTitle='Life' routePath='/organization'>
          <LayoutObserver />
        </OrgCardShell>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(orgEventListeners.size).toBeGreaterThan(0);
    });

    expect(screen.getByTestId('observed-first-widget').textContent).toBe('health_readiness');

    const base = createDefaultLifeLayout();
    const reordered = {
      ...base,
      widgets: [base.widgets[3], ...base.widgets.filter((w) => w.id !== base.widgets[3].id)],
      updatedAt: Date.now(),
      updatedBy: 'agent' as const,
    };

    const eventPayload: OrgLayoutChangedEventPayload = {
      target: 'life',
      layout: reordered,
      receipt: {
        id: 'rcpt-qa-1',
        target: 'life',
        summary: 'Moved YouTube & Social Channels to position 1.',
        affectedIds: ['youtube_social'],
        undoable: true,
        timestamp: Date.now(),
        actor: 'agent',
      },
      timestamp: Date.now(),
    };

    act(() => {
      for (const listener of orgEventListeners) {
        listener({ type: 'org.layoutChanged', payload: eventPayload });
      }
    });

    expect(screen.getByTestId('observed-first-widget').textContent).toBe('youtube_social');
    expect(screen.getByTestId('layout-action-receipt-rcpt-qa-1')).toBeTruthy();

    // Click 1-click Undo on receipt
    fireEvent.click(screen.getByTestId('layout-action-undo-rcpt-qa-1'));
    expect(screen.getByTestId('observed-first-widget').textContent).toBe('health_readiness');
    expect(screen.queryByTestId('layout-action-receipt-rcpt-qa-1')).toBeNull();
  });

  it('isolates widget render crashes inside per-widget ErrorBoundary and recovers on Retry', () => {
    let shouldThrow = true;
    const BoomWidget: React.FC = () => {
      if (shouldThrow) throw new Error('Simulated widget crash');
      return <div data-testid='recovered-widget-body'>Recovered!</div>;
    };

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      render(
        <div>
          <LifeWidgetFrame
            id='health_readiness'
            title='Health & Readiness'
            icon={<span />}
            span='half'
            density='expanded'
            isFirst
            isLast={false}
            highlighted={false}
            onMoveUp={vi.fn()}
            onMoveDown={vi.fn()}
            onToggleSpan={vi.fn()}
            onChangeDensity={vi.fn()}
            onHide={vi.fn()}
            onAskInChat={vi.fn()}
            onExpandDrilldown={vi.fn()}
          >
            <BoomWidget />
          </LifeWidgetFrame>
          <div data-testid='sibling-widget'>Sibling Alive</div>
        </div>
      );

      expect(screen.getByTestId('sibling-widget')).toBeTruthy();
      expect(screen.getByTestId('life-widget-error-boundary').textContent).toContain('Simulated widget crash');

      shouldThrow = false;
      fireEvent.click(screen.getByText('Retry'));
      expect(screen.getByTestId('recovered-widget-body')).toBeTruthy();
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('DailyInboxDigestWidget degrades gracefully when digest is null/rejected and renders live counts when present', async () => {
    const onConnect = vi.fn();
    const onOpenSocial = vi.fn();

    // Case 1: rejected promise degrades cleanly to placeholder
    getDailyPersonalDigestMock.mockRejectedValueOnce(new Error('IPC unavailable'));
    const { rerender } = render(
      <DailyInboxDigestWidget onOpenConnectors={onConnect} onOpenSocialBrowser={onOpenSocial} />
    );
    await waitFor(() => {
      expect(screen.getByTestId('life-daily-inbox-digest-placeholder')).toBeTruthy();
    });
    fireEvent.click(screen.getByText('Open Social Browser'));
    expect(onOpenSocial).toHaveBeenCalledTimes(1);

    // Case 2: live EcoDailyPersonalDigest payload renders totals & per-account rows
    getDailyPersonalDigestMock.mockResolvedValueOnce({
      success: true,
      data: {
        mailSummary: { total: 12, useful: 4, noise: 8 },
        socialDigest: {
          total: 20,
          useful: 5,
          noise: 15,
          byAccount: [{ provider: 'instagram', accountLabel: '@brand_a', total: 20, useful: 5, noise: 15 }],
        },
        spokenBriefingSummary: '32 notifications arrived today.',
      },
    });
    rerender(<DailyInboxDigestWidget key='live' onOpenConnectors={onConnect} onOpenSocialBrowser={onOpenSocial} />);
    await waitFor(() => {
      expect(screen.getByTestId('life-daily-inbox-digest-live')).toBeTruthy();
    });
    expect(screen.getByTestId('life-daily-inbox-digest-live').textContent).toContain('32');
    expect(screen.getByTestId('life-daily-inbox-digest-live').textContent).toContain('@brand_a');
  });
});
