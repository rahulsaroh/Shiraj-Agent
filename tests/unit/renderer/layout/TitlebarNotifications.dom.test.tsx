import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const routerMocks = vi.hoisted(() => ({
  pathname: '/organization',
  navigateMock: vi.fn(),
}));

const approvalsMocks = vi.hoisted(() => ({
  pendingCount: 0,
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? key }),
}));

vi.mock('react-router-dom', () => ({
  useLocation: () => ({ pathname: routerMocks.pathname, search: '', hash: '' }),
  useNavigate: () => routerMocks.navigateMock,
}));

vi.mock('@/common', () => ({
  ipcBridge: { conversation: { get: { invoke: vi.fn() } } },
}));

vi.mock('@/common/autonomy', () => ({
  useApprovalsInbox: () => ({ pendingCount: approvalsMocks.pendingCount }),
}));

vi.mock('@/common/config/constants', () => ({ TEAM_MODE_ENABLED: false }));
vi.mock('@renderer/pages/conversation/GroupedHistory/ConversationSearchPopover', () => ({ default: () => null }));
vi.mock('@renderer/components/layout/Titlebar/MobileConversationBrand', () => ({ default: () => null }));
vi.mock('@renderer/components/layout/WindowControls', () => ({
  default: () => <div data-testid='window-controls' />,
}));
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
  resolveFeedbackModule: () => 'organization',
}));
vi.mock('@renderer/utils/platform', () => ({
  isElectronDesktop: () => true,
  isMacOS: () => false,
}));
vi.mock('@/renderer/pages/organization/store/useOrgStore', () => ({
  useOrgStore: () => ({
    activeScope: 'organization',
    setActiveScope: vi.fn(),
  }),
}));

import Titlebar from '@/renderer/components/layout/Titlebar';

describe('Titlebar notifications bell', () => {
  beforeEach(() => {
    routerMocks.pathname = '/organization';
    routerMocks.navigateMock.mockReset();
    approvalsMocks.pendingCount = 0;
  });

  it('hides the notification dot when pendingCount is 0 and shows it when pendingCount > 0', () => {
    const { rerender } = render(<Titlebar workspaceAvailable />);
    expect(screen.queryByTestId('titlebar-notifications-dot')).not.toBeInTheDocument();

    approvalsMocks.pendingCount = 2;
    rerender(<Titlebar workspaceAvailable />);
    expect(screen.getByTestId('titlebar-notifications-dot')).toBeInTheDocument();
  });

  it('opens /approvals when clicked and returns to previous route when clicked again', () => {
    const { rerender } = render(<Titlebar workspaceAvailable />);

    const bellButton = screen.getByRole('button', { name: 'Notifications & Approvals' });
    expect(bellButton).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(bellButton);
    expect(routerMocks.navigateMock).toHaveBeenCalledWith('/approvals');

    routerMocks.pathname = '/approvals';
    rerender(<Titlebar workspaceAvailable />);

    expect(bellButton).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(bellButton);
    expect(routerMocks.navigateMock).toHaveBeenLastCalledWith('/organization');
  });
});
