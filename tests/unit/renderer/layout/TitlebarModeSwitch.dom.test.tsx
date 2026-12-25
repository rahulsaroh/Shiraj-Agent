/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const routerMocks = vi.hoisted(() => ({
  pathname: '/conversation/wp-1',
  navigateMock: vi.fn(),
}));

const orgMocks = vi.hoisted(() => ({
  activeScope: 'workplace' as 'workplace' | 'organization',
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));
vi.mock('react-router-dom', () => ({
  useLocation: () => ({ pathname: routerMocks.pathname, search: '', hash: '' }),
  useNavigate: () => routerMocks.navigateMock,
}));
vi.mock('@/common', () => ({
  ipcBridge: { conversation: { get: { invoke: vi.fn() } } },
}));
vi.mock('@/common/config/constants', () => ({ TEAM_MODE_ENABLED: false }));
vi.mock('@renderer/pages/conversation/GroupedHistory/ConversationSearchPopover', () => ({ default: () => null }));
vi.mock('@renderer/components/layout/Titlebar/MobileConversationBrand', () => ({ default: () => null }));
vi.mock('@renderer/components/layout/WindowControls', () => ({ default: () => null }));
vi.mock('@renderer/hooks/context/LayoutContext', () => ({
  useLayoutContext: () => ({
    isMobile: false,
    rightSiderCollapsed: true,
    setRightSiderCollapsed: vi.fn(),
  }),
}));
vi.mock('@renderer/hooks/context/NavigationHistoryContext', () => ({
  useNavigationHistory: () => null,
}));
vi.mock('@renderer/hooks/context/FeedbackContext', () => ({
  useFeedback: () => ({ openFeedback: vi.fn() }),
}));
vi.mock('@renderer/services/feedback/resolveFeedbackModule', () => ({
  resolveFeedbackModule: () => 'conversation-session',
}));
vi.mock('@renderer/utils/platform', () => ({
  isElectronDesktop: () => true,
  isMacOS: () => false,
}));
vi.mock('@/renderer/pages/organization/store/useOrgStore', () => ({
  useOrgStore: () => ({
    activeScope: orgMocks.activeScope,
    setActiveScope: vi.fn(),
  }),
}));

import Titlebar from '@/renderer/components/layout/Titlebar';
import {
  getSplitSiderScopeOverride,
  openBlankSplitPane,
  openSplitPane,
  resetSplitPanesForTest,
} from '@/renderer/pages/conversation/splitViewStore';

describe('Titlebar Workplace/Organization mode switch', () => {
  beforeEach(() => {
    routerMocks.pathname = '/conversation/wp-1';
    routerMocks.navigateMock.mockReset();
    orgMocks.activeScope = 'workplace';
    resetSplitPanesForTest();
  });

  it('swaps only the left sidebar scope without navigating away from a Workplace chat', () => {
    render(<Titlebar workspaceAvailable />);

    const workplaceBtn = screen.getByRole('button', { name: 'team.navigation.workplace' });
    const orgBtn = screen.getByRole('button', { name: 'team.navigation.organization' });

    expect(workplaceBtn).toHaveAttribute('aria-pressed', 'true');
    expect(orgBtn).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(orgBtn);
    expect(getSplitSiderScopeOverride()).toBe('organization');
    expect(routerMocks.navigateMock).not.toHaveBeenCalled();
    expect(workplaceBtn).toHaveAttribute('aria-pressed', 'false');
    expect(orgBtn).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(workplaceBtn);
    expect(getSplitSiderScopeOverride()).toBeNull();
    expect(routerMocks.navigateMock).not.toHaveBeenCalled();
    expect(workplaceBtn).toHaveAttribute('aria-pressed', 'true');
    expect(orgBtn).toHaveAttribute('aria-pressed', 'false');
  });

  it('swaps only the left sidebar scope without navigating away from Organization or when split panes are open', () => {
    routerMocks.pathname = '/organization';
    orgMocks.activeScope = 'organization';
    openSplitPane({ scope: 'workplace', conversationId: 'wp-1' });
    openBlankSplitPane();

    render(<Titlebar workspaceAvailable />);

    fireEvent.click(screen.getByRole('button', { name: 'team.navigation.workplace' }));
    expect(getSplitSiderScopeOverride()).toBe('workplace');
    expect(routerMocks.navigateMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'team.navigation.organization' }));
    expect(getSplitSiderScopeOverride()).toBeNull();
    expect(routerMocks.navigateMock).not.toHaveBeenCalled();
  });

  it('still navigates out of /jarvis when selecting Workplace or Organization', () => {
    routerMocks.pathname = '/jarvis';
    orgMocks.activeScope = 'organization';

    render(<Titlebar workspaceAvailable />);

    fireEvent.click(screen.getByRole('button', { name: 'team.navigation.organization' }));
    expect(getSplitSiderScopeOverride()).toBeNull();
    expect(routerMocks.navigateMock).toHaveBeenCalledWith('/organization', {
      state: { requestedMode: 'organization' },
    });
  });
});
