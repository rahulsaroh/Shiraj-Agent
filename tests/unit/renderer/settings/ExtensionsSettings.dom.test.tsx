/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import ExtensionsSettings from '@/renderer/pages/settings/ExtensionsSettings';
import { SWRConfig } from 'swr';

const mocks = vi.hoisted(() => ({
  getLoadedExtensions: vi.fn(),
  enableExtension: vi.fn(),
  disableExtension: vi.fn(),
  getPermissions: vi.fn(),
  getRiskLevel: vi.fn(),
}));

vi.mock('@/common/adapter/ipcBridge', () => ({
  extensions: {
    getLoadedExtensions: { invoke: mocks.getLoadedExtensions },
    enableExtension: { invoke: mocks.enableExtension },
    disableExtension: { invoke: mocks.disableExtension },
    getPermissions: { invoke: mocks.getPermissions },
    getRiskLevel: { invoke: mocks.getRiskLevel },
  },
}));

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>();
  return {
    ...actual,
    useTranslation: () => ({ t: (key: string) => key }),
  };
});

vi.mock('@renderer/pages/settings/components/SettingsPageWrapper', () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const EXT = {
  name: 'demo-ext',
  display_name: 'Demo Extension',
  version: '1.2.3',
  description: 'Demo',
  source: 'builtin',
  enabled: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getLoadedExtensions.mockResolvedValue([EXT]);
  mocks.getPermissions.mockResolvedValue([
    { name: 'fs.read', description: 'Read files', level: 'safe', granted: true },
    { name: 'shell.exec', description: 'Run shell', level: 'dangerous', granted: false },
  ]);
  mocks.getRiskLevel.mockResolvedValue('moderate');
  mocks.disableExtension.mockResolvedValue(undefined);
  mocks.enableExtension.mockResolvedValue(undefined);
});

describe('ExtensionsSettings', () => {
  it('lists loaded extensions with permission summaries and risk level', async () => {
    render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <ExtensionsSettings />
      </SWRConfig>
    );
    expect(await screen.findByText('Demo Extension')).toBeTruthy();
    expect(screen.getByText(/1\.2\.3/)).toBeTruthy();
    expect(screen.getByText(/fs\.read/)).toBeTruthy();
    expect(screen.getByText(/settings\.extensionPermission\.dangerous/)).toBeTruthy();
    expect(screen.getByText(/settings\.extensionPermissionNotGranted/)).toBeTruthy();
  });

  it('disables an enabled extension through the supported backend call', async () => {
    render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <ExtensionsSettings />
      </SWRConfig>
    );
    await screen.findByText('Demo Extension');
    const toggle = document.querySelector('button[role="switch"]');
    expect(toggle).toBeTruthy();
    fireEvent.click(toggle!);
    await waitFor(() => expect(mocks.disableExtension).toHaveBeenCalledWith({ name: 'demo-ext' }));
    expect(mocks.enableExtension).not.toHaveBeenCalled();
  });

  it('shows an error alert when the extension list fails to load', async () => {
    mocks.getLoadedExtensions.mockRejectedValue(new Error('offline'));
    render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <ExtensionsSettings />
      </SWRConfig>
    );
    expect(await screen.findByText('common.loadFailed')).toBeTruthy();
  });

  it('shows the empty state when no extensions are loaded', async () => {
    mocks.getLoadedExtensions.mockResolvedValue([]);
    render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <ExtensionsSettings />
      </SWRConfig>
    );
    expect(await screen.findByText('settings.extensionsEmpty')).toBeTruthy();
  });
});
