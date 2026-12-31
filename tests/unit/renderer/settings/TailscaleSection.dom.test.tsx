/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getStatus: vi.fn(),
  getPeers: vi.fn(),
  getHttpsServeStatus: vi.fn(),
  enableHttpsServe: vi.fn(),
  disableHttpsServe: vi.fn(),
  stop: vi.fn(),
  openAuth: vi.fn(),
  downloadInstaller: vi.fn(),
  runInstaller: vi.fn(),
  openExternal: vi.fn(),
  webuiGetStatus: vi.fn(),
  webuiStop: vi.fn(),
  webuiStart: vi.fn(),
  configGet: vi.fn(),
  configSet: vi.fn(),
  clipboardWriteText: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? key,
  }),
}));

vi.mock('@/common/adapter/ipcBridge', () => ({
  tailscale: {
    getStatus: { invoke: mocks.getStatus },
    getPeers: { invoke: mocks.getPeers },
    getHttpsServeStatus: { invoke: mocks.getHttpsServeStatus },
    enableHttpsServe: { invoke: mocks.enableHttpsServe },
    disableHttpsServe: { invoke: mocks.disableHttpsServe },
    stop: { invoke: mocks.stop },
    openAuth: { invoke: mocks.openAuth },
    downloadInstaller: { invoke: mocks.downloadInstaller },
    runInstaller: { invoke: mocks.runInstaller },
  },
  shell: {
    openExternal: { invoke: mocks.openExternal },
  },
  webui: {
    getStatus: { invoke: mocks.webuiGetStatus },
    stop: { invoke: mocks.webuiStop },
    start: { invoke: mocks.webuiStart },
  },
}));

vi.mock('@/common/config/configService', () => ({
  configService: {
    get: mocks.configGet,
    set: mocks.configSet,
  },
}));

vi.mock('@arco-design/web-react', async () => {
  const actual = await vi.importActual<typeof import('@arco-design/web-react')>('@arco-design/web-react');
  return {
    ...actual,
    Message: {
      success: vi.fn(),
      error: vi.fn(),
    },
  };
});

import TailscaleSection, {
  DESKTOP_WEBUI_VPN_ONLY_KEY,
  isSafeExternalWebUrl,
} from '@/renderer/components/settings/SettingsModal/contents/TailscaleSection';

describe('TailscaleSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: mocks.clipboardWriteText },
    });
    mocks.configGet.mockReturnValue(false);
    mocks.configSet.mockResolvedValue(undefined);
    mocks.openExternal.mockResolvedValue(undefined);
    mocks.getPeers.mockResolvedValue([]);
    mocks.getStatus.mockResolvedValue({
      installed: true,
      running: true,
      authenticated: true,
      tailscaleIP: '100.64.0.42',
      machineName: 'workstation',
      dnsName: 'workstation.tail123.ts.net',
    });
    mocks.getHttpsServeStatus.mockResolvedValue({
      installed: true,
      running: true,
      authenticated: true,
      serving: false,
      dnsName: 'workstation.tail123.ts.net',
    });
    mocks.webuiGetStatus.mockResolvedValue({
      running: true,
      port: 31234,
      allowRemote: false,
      localUrl: 'http://localhost:31234',
      adminUsername: 'admin',
    });
  });

  it('copies the raw Tailscale IP (not the URL) and opens external links via IPC shell', async () => {
    render(<TailscaleSection webuiPort={31234} webuiRunning={true} />);

    await waitFor(() => {
      expect(screen.getByText('100.64.0.42')).toBeInTheDocument();
    });

    // Dynamic port 31234 is used instead of hardcoded 25808
    expect(screen.getByText('http://100.64.0.42:31234')).toBeInTheDocument();
    expect(screen.queryByText(/25808/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('tailscale-copy-ip'));
    expect(mocks.clipboardWriteText).toHaveBeenCalledWith('100.64.0.42');

    fireEvent.click(screen.getByTestId('tailscale-open-url'));
    expect(mocks.openExternal).toHaveBeenCalledWith('http://100.64.0.42:31234/');
  });

  it('enables Tailscale HTTPS Serve using the active WebUI port and displays HTTPS URL', async () => {
    const onHttpsStatusChange = vi.fn();
    mocks.enableHttpsServe.mockResolvedValue({
      installed: true,
      running: true,
      authenticated: true,
      serving: true,
      dnsName: 'workstation.tail123.ts.net',
      localPort: 31234,
      httpsBaseUrl: 'https://workstation.tail123.ts.net',
      mobilePwaUrl: 'https://workstation.tail123.ts.net/m',
    });

    render(<TailscaleSection webuiPort={31234} webuiRunning={true} onHttpsStatusChange={onHttpsStatusChange} />);

    await waitFor(() => {
      expect(screen.getByRole('switch', { name: 'settings.webui.tailscale.httpsServeTitle' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('switch', { name: 'settings.webui.tailscale.httpsServeTitle' }));

    await waitFor(() => {
      expect(mocks.enableHttpsServe).toHaveBeenCalledWith({ localPort: 31234 });
      expect(onHttpsStatusChange).toHaveBeenCalledWith(
        expect.objectContaining({
          serving: true,
          httpsBaseUrl: 'https://workstation.tail123.ts.net',
        })
      );
      expect(screen.getByText('https://workstation.tail123.ts.net')).toBeInTheDocument();
    });
  });

  it('persists VPN-only mode and passes loopback bindAddress when HTTPS Serve is active', async () => {
    const onVpnOnlyChange = vi.fn().mockResolvedValue(undefined);
    mocks.getHttpsServeStatus.mockResolvedValue({
      installed: true,
      running: true,
      authenticated: true,
      serving: true,
      dnsName: 'workstation.tail123.ts.net',
      httpsBaseUrl: 'https://workstation.tail123.ts.net',
    });

    render(<TailscaleSection webuiPort={31234} webuiRunning={true} onVpnOnlyChange={onVpnOnlyChange} />);

    await waitFor(() => {
      expect(screen.getByRole('switch', { name: 'settings.webui.tailscale.enableVPNOnly' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('switch', { name: 'settings.webui.tailscale.enableVPNOnly' }));

    await waitFor(() => {
      expect(mocks.configSet).toHaveBeenCalledWith(DESKTOP_WEBUI_VPN_ONLY_KEY, true);
      expect(onVpnOnlyChange).toHaveBeenCalledWith(true, '127.0.0.1');
    });
  });

  it('renders only a single authorization prompt when installed but unauthenticated', async () => {
    mocks.getStatus.mockResolvedValue({
      installed: true,
      running: true,
      authenticated: false,
    });

    render(<TailscaleSection webuiPort={31234} webuiRunning={false} />);

    await waitFor(() => {
      expect(screen.getAllByText('settings.webui.tailscale.authUrl')).toHaveLength(1);
    });
  });

  it('standalone VPN-only toggle OFF preserves persisted allowRemote=false instead of enabling LAN exposure', async () => {
    mocks.configGet.mockImplementation((key: string) => {
      if (key === DESKTOP_WEBUI_VPN_ONLY_KEY) return true;
      if (key === 'webui.desktop.allowRemote') return false;
      return undefined;
    });
    mocks.webuiStop.mockResolvedValue(undefined);
    mocks.webuiStart.mockResolvedValue({ port: 31234 });

    render(<TailscaleSection webuiPort={31234} webuiRunning={true} />);

    await waitFor(() => {
      const toggle = screen.getByRole('switch', { name: 'settings.webui.tailscale.enableVPNOnly' });
      expect(toggle).toHaveAttribute('aria-checked', 'true');
    });

    fireEvent.click(screen.getByRole('switch', { name: 'settings.webui.tailscale.enableVPNOnly' }));

    await waitFor(() => {
      expect(mocks.configSet).toHaveBeenCalledWith(DESKTOP_WEBUI_VPN_ONLY_KEY, false);
      expect(mocks.webuiStart).toHaveBeenCalledWith({
        port: 31234,
        allowRemote: false,
      });
    });
  });

  it('validates external URLs allow only http/https schemes', () => {
    expect(isSafeExternalWebUrl('https://workstation.tail123.ts.net')).toBe(true);
    expect(isSafeExternalWebUrl('http://100.64.0.42:25809')).toBe(true);
    expect(isSafeExternalWebUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeExternalWebUrl('file:///C:/Windows/System32/calc.exe')).toBe(false);
    expect(isSafeExternalWebUrl('not-a-url')).toBe(false);
  });
});
