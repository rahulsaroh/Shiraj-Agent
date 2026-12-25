/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it, vi } from 'vitest';
import {
  buildTailscaleServeUrls,
  disableHttpsServe,
  enableHttpsServe,
  getHttpsServeStatus,
  parseTailscaleServeStatusJson,
} from '@process/services/tailscale/tailscaleService';

describe('Tailscale HTTPS Serve automation', () => {
  it('parses serve JSON and builds canonical HTTPS, PWA /m, Companion API, and STT URLs', () => {
    const urls = buildTailscaleServeUrls('shiraj-pc.tail9a2b.ts.net.');
    expect(urls).toEqual({
      dnsName: 'shiraj-pc.tail9a2b.ts.net',
      httpsBaseUrl: 'https://shiraj-pc.tail9a2b.ts.net',
      mobilePwaUrl: 'https://shiraj-pc.tail9a2b.ts.net/m',
      companionApiBaseUrl: 'https://shiraj-pc.tail9a2b.ts.net/api/org-remote/companion/v1',
      sttStreamUrl: 'wss://shiraj-pc.tail9a2b.ts.net/api/stt/stream',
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
});
