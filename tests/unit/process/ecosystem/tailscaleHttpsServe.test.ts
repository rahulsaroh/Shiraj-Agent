/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it, vi } from 'vitest';
import {
  buildTailscaleServeUrls,
  checkTailscaleInstalled,
  disableHttpsServe,
  enableHttpsServe,
  getHttpsServeStatus,
  parseTailscaleServeStatusJson,
  resolveTailscaleExecutable,
} from '@process/services/tailscale/tailscaleService';

describe('Tailscale HTTPS Serve automation', () => {
  it('parses serve JSON and builds canonical HTTPS, PWA /m, Companion API, and STT URLs', () => {
    const urls = buildTailscaleServeUrls('shiraj-pc.tail9a2b.ts.net.');
    expect(urls).toEqual({
      dnsName: 'shiraj-pc.tail9a2b.ts.net',
      httpsBaseUrl: 'https://shiraj-pc.tail9a2b.ts.net',
      mobilePwaUrl: 'https://shiraj-pc.tail9a2b.ts.net/m',
      companionApiBaseUrl: 'https://shiraj-pc.tail9a2b.ts.net/api/org-remote/companion/v1',
      sttStreamUrl: '',
    });

    const parsed = parseTailscaleServeStatusJson(
      JSON.stringify({
        Web: {
          'shiraj-pc.tail9a2b.ts.net:443': {
            Handlers: {
              '/': { Proxy: 'http://127.0.0.1:25808' },
            },
          },
        },
      })
    );
    expect(parsed).toEqual({
      serving: true,
      dnsName: 'shiraj-pc.tail9a2b.ts.net',
      localPort: 25808,
    });
  });

  it('falls back gracefully with actionable guidance when Tailscale binary is missing or logged out', async () => {
    const missing = await getHttpsServeStatus({
      checkInstalled: async () => false,
    });
    expect(missing.installed).toBe(false);
    expect(missing.serving).toBe(false);
    expect(missing.actionHint).toContain('Install Tailscale');

    const loggedOut = await getHttpsServeStatus({
      checkInstalled: async () => true,
      runCommand: async () => ({ stdout: '', stderr: 'Tailscale is stopped / not logged in', exitCode: 1 }),
    });
    expect(loggedOut.installed).toBe(true);
    expect(loggedOut.authenticated).toBe(false);
    expect(loggedOut.serving).toBe(false);
    expect(loggedOut.actionHint).toContain('tailscale up');
  });

  it('enables and disables tailscale serve --bg --https=443 cleanly via CLI', async () => {
    let isServing = false;
    const runCommand = vi.fn(async (args: string[]) => {
      if (args[0] === 'status') {
        return {
          exitCode: 0,
          stderr: '',
          stdout: JSON.stringify({
            BackendState: 'Running',
            Self: {
              HostName: 'shiraj-pc',
              DNSName: 'shiraj-pc.tail9a2b.ts.net.',
              TailscaleIPs: ['100.64.10.2'],
            },
          }),
        };
      }
      if (args[0] === 'serve' && args[1] === 'status') {
        return {
          exitCode: 0,
          stderr: '',
          stdout: isServing
            ? JSON.stringify({
                Web: {
                  'shiraj-pc.tail9a2b.ts.net:443': {
                    Handlers: { '/': { Proxy: 'http://127.0.0.1:25808' } },
                  },
                },
              })
            : '{}',
        };
      }
      if (args[0] === 'serve' && args[1] === '--bg') {
        isServing = true;
        return { exitCode: 0, stdout: 'Available within your tailnet', stderr: '' };
      }
      if (args[0] === 'serve' && args[2] === 'off') {
        isServing = false;
        return { exitCode: 0, stdout: '', stderr: '' };
      }
      return { exitCode: 0, stdout: '', stderr: '' };
    });

    const enabled = await enableHttpsServe(25808, { checkInstalled: async () => true, runCommand });
    expect(enabled.serving).toBe(true);
    expect(enabled.localPort).toBe(25808);
    expect(enabled.httpsBaseUrl).toBe('https://shiraj-pc.tail9a2b.ts.net');
    expect(enabled.mobilePwaUrl).toBe('https://shiraj-pc.tail9a2b.ts.net/m');
    expect(enabled.companionApiBaseUrl).toBe('https://shiraj-pc.tail9a2b.ts.net/api/org-remote/companion/v1');
    expect(runCommand).toHaveBeenCalledWith(['serve', '--bg', '--https=443', 'http://127.0.0.1:25808']);

    const disabled = await disableHttpsServe({ checkInstalled: async () => true, runCommand });
    expect(disabled.serving).toBe(false);
    expect(runCommand).toHaveBeenCalledWith(['serve', '--https=443', 'off']);
  });

  it('resolves Tailscale CLI from default Windows install dir or PATH fallback across platforms', async () => {
    const winDefault = await resolveTailscaleExecutable({
      platform: 'win32',
      envPath: 'C:\\Tools;C:\\CustomBin',
      accessFile: async (p) => p === 'C:\\Program Files\\Tailscale\\tailscale.exe',
    });
    expect(winDefault).toBe('C:\\Program Files\\Tailscale\\tailscale.exe');

    const winPathFallback = await resolveTailscaleExecutable({
      platform: 'win32',
      envPath: 'C:\\Tools;C:\\CustomBin',
      accessFile: async (p) => p === 'C:\\CustomBin\\tailscale.exe',
    });
    expect(winPathFallback).toBe('C:\\CustomBin\\tailscale.exe');

    const linuxPathFallback = await resolveTailscaleExecutable({
      platform: 'linux',
      envPath: '/usr/local/sbin:/opt/tailscale/bin',
      accessFile: async (p) => p === '/opt/tailscale/bin/tailscale',
    });
    expect(linuxPathFallback).toBe('/opt/tailscale/bin/tailscale');

    // Trusted standard system paths take precedence over PATH on macOS/Linux
    const linuxSystemBeforePath = await resolveTailscaleExecutable({
      platform: 'linux',
      envPath: '/tmp/untrusted:/opt/tailscale/bin',
      accessFile: async (p) => p === '/tmp/untrusted/tailscale' || p === '/usr/bin/tailscale',
    });
    expect(linuxSystemBeforePath).toBe('/usr/bin/tailscale');

    // Relative PATH entries (e.g., "." or "./bin") are ignored to prevent CWD hijacking
    const relativePathIgnored = await resolveTailscaleExecutable({
      platform: 'linux',
      envPath: '.:./bin:relative/dir',
      accessFile: async () => true,
    });
    expect(relativePathIgnored).toBe('/usr/bin/tailscale');

    const onlyRelativePathRejected = await resolveTailscaleExecutable({
      platform: 'win32',
      envPath: '.;.\\bin;relative\\dir',
      accessFile: async (p) => p !== 'C:\\Program Files\\Tailscale\\tailscale.exe',
    });
    expect(onlyRelativePathRejected).toBeNull();

    const missing = await checkTailscaleInstalled({
      platform: 'win32',
      envPath: 'C:\\Tools',
      accessFile: async () => false,
    });
    expect(missing).toBe(false);
  });

  it('exposes Tailscale HTTPS Serve channels and dnsName on ipcBridge.tailscale and wires tailscaleBridge', async () => {
    const { tailscale } = await import('@/common/adapter/ipcBridge');
    const { initTailscaleBridge } = await import('@process/bridge/tailscaleBridge');

    const getStatusSpy = vi.spyOn(tailscale.getStatus, 'provider');
    const getHttpsSpy = vi.spyOn(tailscale.getHttpsServeStatus, 'provider');
    const enableHttpsSpy = vi.spyOn(tailscale.enableHttpsServe, 'provider');
    const disableHttpsSpy = vi.spyOn(tailscale.disableHttpsServe, 'provider');

    initTailscaleBridge();

    expect(getStatusSpy).toHaveBeenCalledTimes(1);
    expect(getHttpsSpy).toHaveBeenCalledTimes(1);
    expect(enableHttpsSpy).toHaveBeenCalledTimes(1);
    expect(disableHttpsSpy).toHaveBeenCalledTimes(1);

    getStatusSpy.mockRestore();
    getHttpsSpy.mockRestore();
    enableHttpsSpy.mockRestore();
    disableHttpsSpy.mockRestore();
  });
});
