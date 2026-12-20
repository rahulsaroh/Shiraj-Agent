/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (key: string, options?: { count?: number }) => `${key}:${options?.count ?? ''}` }),
}));
vi.mock('@/renderer/hooks/context/LayoutContext', () => ({ useLayoutContext: () => ({ isMobile: false }) }));
vi.mock('@icon-park/react', () => ({
  Close: () => <span aria-hidden='true' />,
  Attention: () => <span aria-hidden='true' />,
}));
vi.mock('@arco-design/web-react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@arco-design/web-react')>();
  const passthrough = ({ children }: { children?: React.ReactNode }) => <>{children}</>;
  passthrough.Item = passthrough;
  return {
    ...actual,
    Button: ({ children, onClick, ...props }: React.ComponentProps<'button'>) => (
      <button {...props} onClick={onClick}>
        {children}
      </button>
    ),
    Collapse: passthrough,
    Dropdown: passthrough,
    Menu: passthrough,
    Popover: passthrough,
    Radio: passthrough,
    Tooltip: passthrough,
    Message: { success: vi.fn(), error: vi.fn() },
  };
});

import { OrgChatErrorPanel } from '@/renderer/pages/organization/components/OrgChatView';

describe('organization persistent error card', () => {
  it('keeps the error visible and retries the failed operation', async () => {
    const onRetry = vi.fn();
    render(<OrgChatErrorPanel error='Network unavailable' count={2} onRetry={onRetry} onDismiss={vi.fn()} />);

    fireEvent.click(await screen.findByRole('button', { name: 'common.retry:' }));
    expect(onRetry).toHaveBeenCalledOnce();
    expect(screen.getByText('team.organization.errorRepeated:2')).toBeTruthy();
  });

  it('can be explicitly dismissed without a forced page reload', () => {
    const onDismiss = vi.fn();
    render(<OrgChatErrorPanel error='Network unavailable' onDismiss={onDismiss} />);
    fireEvent.click(screen.getByRole('button', { name: 'team.organization.dismiss:' }));
    expect(onDismiss).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: 'common.retry:' })).toBeNull();
  });
});
