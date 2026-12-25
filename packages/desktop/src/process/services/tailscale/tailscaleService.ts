/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { app } from 'electron';
import * as path from 'path';

const TAILSCALE_EXE_NAME = 'tailscale.exe';
const TAILSCALE_INSTALL_DIR = 'C:\\Program Files\\Tailscale';
const TAILSCALE_EXE_PATH = path.join(TAILSCALE_INSTALL_DIR, TAILSCALE_EXE_NAME);

export type TailscaleStatus = {
  installed: boolean;
  running: boolean;
  authenticated: boolean;
  tailscaleIP?: string;
  machineName?: string;
  dnsName?: string;
  exitNode?: string;
  error?: string;
};

export type TailscaleHttpsServeStatus = {
  installed: boolean;
  running: boolean;
  authenticated: boolean;
  serving: boolean;
  dnsName?: string;
  localPort?: number;
  httpsBaseUrl?: string;
  mobilePwaUrl?: string;
  companionApiBaseUrl?: string;
  sttStreamUrl?: string;
  error?: string;
  actionHint?: string;
};

export type TailscaleCliResult = { stdout: string; stderr: string; exitCode: number };

export type TailscaleServeDeps = {
  checkInstalled?: () => Promise<boolean>;
  runCommand?: (args: string[], timeoutMs?: number) => Promise<TailscaleCliResult>;
};

export type TailscaleAuthUrl = {
  url: string;
  expiresAt?: number;
};

async function runTailscaleCommand(
  args: string[],
  timeoutMs = 10000
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  return new Promise((resolve, reject) => {
    const child = spawn(TAILSCALE_EXE_PATH, args, {
      windowsHide: true,
      timeout: timeoutMs,
    });

    let stdout = '';
    let stderr = '';

    child.stdout?.on('data', (data) => {
      stdout += data.toString();
    });

    child.stderr?.on('data', (data) => {
      stderr += data.toString();
    });

    child.on('error', (err) => {
      resolve({ stdout, stderr: stderr + err.message, exitCode: -1 });
    });

    child.on('close', (code) => {
      resolve({ stdout, stderr, exitCode: code ?? -1 });
    });
  });
}

export async function checkTailscaleInstalled(): Promise<boolean> {
  try {
    await fs.access(TAILSCALE_EXE_PATH);
    return true;
  } catch {
    return false;
  }
}

export async function getTailscaleStatus(): Promise<TailscaleStatus> {
  const installed = await checkTailscaleInstalled();
  if (!installed) {
    return { installed: false, running: false, authenticated: false, error: 'Tailscale not installed' };
  }

  const result = await runTailscaleCommand(['status', '--json']);
  if (result.exitCode !== 0) {
    if (result.stderr.includes('not running') || result.stderr.includes('not logged in')) {
      return { installed: true, running: false, authenticated: false, error: 'Tailscale not logged in' };
    }
    return { installed: true, running: false, authenticated: false, error: result.stderr || 'Unknown error' };
  }

  try {
    const status = JSON.parse(result.stdout);
    const self = status.Self;
    const rawDns = typeof self?.DNSName === 'string' ? self.DNSName.replace(/\.$/, '').trim() : '';
    return {
      installed: true,
      running: status.BackendState === 'Running',
      authenticated: status.BackendState === 'Running' && !!self?.TailscaleIPs?.length,
      tailscaleIP: self?.TailscaleIPs?.[0],
      machineName: self?.HostName,
      ...(rawDns ? { dnsName: rawDns } : {}),
      exitNode: status.CurrentExitNode?.IP,
    };
  } catch {
    return { installed: true, running: false, authenticated: false, error: 'Failed to parse status' };
  }
}

export async function getTailscaleAuthUrl(): Promise<TailscaleAuthUrl | null> {
  const installed = await checkTailscaleInstalled();
  if (!installed) return null;

  const result = await runTailscaleCommand(['up', '--auth-url']);
  if (result.exitCode !== 0) return null;

  const urlMatch = result.stdout.match(/https?:\/\/[^\s]+/);
  if (!urlMatch) return null;

  return { url: urlMatch[0] };
}

export async function startTailscale(): Promise<boolean> {
  const installed = await checkTailscaleInstalled();
  if (!installed) return false;

  const result = await runTailscaleCommand(['up', '--accept-routes', '--accept-dns']);
  return result.exitCode === 0;
}

export async function stopTailscale(): Promise<boolean> {
  const installed = await checkTailscaleInstalled();
  if (!installed) return false;

  const result = await runTailscaleCommand(['down']);
  return result.exitCode === 0;
}

export async function openTailscaleAuth(): Promise<void> {
  const authUrl = await getTailscaleAuthUrl();
  if (authUrl) {
    const { shell } = await import('electron');
    await shell.openExternal(authUrl.url);
  }
}

export async function downloadTailscaleInstaller(): Promise<string | null> {
  const downloadUrl = 'https://pkgs.tailscale.com/stable/tailscale-setup-1.80.0-x64.msi';
  const tempDir = app.getPath('temp');
  const installerPath = path.join(tempDir, 'tailscale-setup.msi');

  try {
    const response = await fetch(downloadUrl);
    if (!response.ok) throw new Error(`Download failed: ${response.status}`);
    const buffer = await response.arrayBuffer();
    await fs.writeFile(installerPath, Buffer.from(buffer));
    return installerPath;
  } catch (error) {
    console.error('[Tailscale] Download failed:', error);
    return null;
  }
}

export async function runTailscaleInstaller(installerPath: string): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn('msiexec.exe', ['/i', installerPath, '/qn', '/norestart'], {
      windowsHide: false,
    });

    child.on('close', (code) => {
      resolve(code === 0);
    });

    child.on('error', () => {
      resolve(false);
    });

    setTimeout(() => {
      try {
        child.kill();
      } catch {}
      resolve(false);
    }, 120000);
  });
}

export async function getTailscalePeers(): Promise<Array<{ ip: string; name: string; online: boolean }>> {
  const installed = await checkTailscaleInstalled();
  if (!installed) return [];

  const result = await runTailscaleCommand(['status', '--json']);
  if (result.exitCode !== 0) return [];

  try {
    const status: { Peer?: Record<string, { TailscaleIPs?: string[]; HostName?: string; Online?: boolean }> } =
      JSON.parse(result.stdout);
    return Object.values(status.Peer ?? {}).map((peer) => ({
      ip: peer.TailscaleIPs?.[0] || '',
      name: peer.HostName || '',
      online: peer.Online === true,
    }));
  } catch {
    return [];
  }
}

/** Build the canonical HTTPS URLs served over a Tailscale MagicDNS hostname. */
export function buildTailscaleServeUrls(rawDnsName: string): {
  dnsName: string;
  httpsBaseUrl: string;
  mobilePwaUrl: string;
  companionApiBaseUrl: string;
  sttStreamUrl: string;
} {
  const dnsName = rawDnsName.trim().replace(/\.$/, '');
  const httpsBaseUrl = `https://${dnsName}`;
  return {
    dnsName,
    httpsBaseUrl,
    mobilePwaUrl: `${httpsBaseUrl}/m`,
    companionApiBaseUrl: `${httpsBaseUrl}/api/org-remote/companion/v1`,
    sttStreamUrl: `wss://${dnsName}/api/stt/stream`,
  };
}

/** Parse `tailscale serve status --json` output to extract whether HTTPS proxy is active and its local port. */
export function parseTailscaleServeStatusJson(rawStdout: string): {
  serving: boolean;
  dnsName?: string;
  localPort?: number;
} {
  const trimmed = rawStdout.trim();
  if (!trimmed || trimmed === '{}') return { serving: false };
  try {
    const parsed = JSON.parse(trimmed) as {
      Web?: Record<
        string,
        {
          Handlers?: Record<string, { Proxy?: string }>;
        }
      >;
    };
    const webMap = parsed?.Web;
    if (!webMap || typeof webMap !== 'object') return { serving: false };
    for (const [hostPort, config] of Object.entries(webMap)) {
      const handlers = config?.Handlers;
      if (!handlers) continue;
      for (const handler of Object.values(handlers)) {
        const proxy = handler?.Proxy;
        if (typeof proxy === 'string' && proxy.trim()) {
          const portMatch = /:(\d+)(?:\/|$)/.exec(proxy);
          const dnsName = hostPort.replace(/:\d+$/, '').replace(/\.$/, '').trim();
          return {
            serving: true,
            ...(dnsName ? { dnsName } : {}),
            ...(portMatch ? { localPort: Number(portMatch[1]) } : {}),
          };
        }
      }
    }
    return { serving: false };
  } catch {
    return { serving: false };
  }
}

async function resolveStatusWithDeps(deps?: TailscaleServeDeps): Promise<TailscaleStatus> {
  const checkInstalledFn = deps?.checkInstalled ?? checkTailscaleInstalled;
  const runCmd = deps?.runCommand ?? runTailscaleCommand;
  const installed = await checkInstalledFn();
  if (!installed) {
    return { installed: false, running: false, authenticated: false, error: 'Tailscale is not installed.' };
  }
  const result = await runCmd(['status', '--json']);
  if (result.exitCode !== 0) {
    return {
      installed: true,
      running: false,
      authenticated: false,
      error: result.stderr || 'Tailscale is not running or not logged in.',
    };
  }
  try {
    const status = JSON.parse(result.stdout) as {
      BackendState?: string;
      Self?: { TailscaleIPs?: string[]; HostName?: string; DNSName?: string };
      CurrentExitNode?: { IP?: string };
    };
    const self = status.Self;
    const dnsName = typeof self?.DNSName === 'string' ? self.DNSName.replace(/\.$/, '').trim() : undefined;
    return {
      installed: true,
      running: status.BackendState === 'Running',
      authenticated: status.BackendState === 'Running' && Boolean(self?.TailscaleIPs?.length),
      tailscaleIP: self?.TailscaleIPs?.[0],
      machineName: self?.HostName,
      dnsName,
      exitNode: status.CurrentExitNode?.IP,
    };
  } catch {
    return { installed: true, running: false, authenticated: false, error: 'Failed to parse tailscale status JSON.' };
  }
}

/**
 * Inspect whether `tailscale serve` is actively serving AionUi over HTTPS and return
 * the exact HTTPS base URL, `/m` Mobile PWA URL, and `/api/org-remote/companion/v1` base URL.
 * Never throws unhandled errors when Tailscale is missing or logged out.
 */
export async function getHttpsServeStatus(deps?: TailscaleServeDeps): Promise<TailscaleHttpsServeStatus> {
  try {
    const status = await resolveStatusWithDeps(deps);
    if (!status.installed) {
      return {
        installed: false,
        running: false,
        authenticated: false,
        serving: false,
        error: 'Tailscale CLI is not installed on this PC.',
        actionHint:
          'Install Tailscale from Settings -> Remote Access (or tailscale.com/download) to enable HTTPS PWA & Jarvis phone mic.',
      };
    }
    if (!status.running || !status.authenticated) {
      return {
        installed: true,
        running: status.running,
        authenticated: false,
        serving: false,
        error: status.error || 'Tailscale is not logged in.',
        actionHint: 'Sign in to Tailscale (`tailscale up`) to activate your private HTTPS domain.',
      };
    }

    const runCmd = deps?.runCommand ?? runTailscaleCommand;
    const serveRes = await runCmd(['serve', 'status', '--json']);
    const parsedServe = serveRes.exitCode === 0 ? parseTailscaleServeStatusJson(serveRes.stdout) : { serving: false };
    const dnsName = parsedServe.dnsName || status.dnsName;

    if (!dnsName) {
      return {
        installed: true,
        running: true,
        authenticated: true,
        serving: false,
        error: 'Tailscale MagicDNS hostname is unavailable.',
        actionHint: 'Enable MagicDNS & HTTPS Certificates in the Tailscale Admin Console (DNS tab).',
      };
    }

    const urls = buildTailscaleServeUrls(dnsName);
    return {
      installed: true,
      running: true,
      authenticated: true,
      serving: parsedServe.serving,
      localPort: parsedServe.localPort,
      ...urls,
      ...(parsedServe.serving
        ? {}
        : { actionHint: 'Click Enable HTTPS Serve to expose AionUi Mobile PWA (/m) over your private Tailnet.' }),
    };
  } catch (err) {
    return {
      installed: false,
      running: false,
      authenticated: false,
      serving: false,
      error: err instanceof Error ? err.message : String(err),
      actionHint: 'Check Tailscale installation and retry.',
    };
  }
}

/**
 * Enable `tailscale serve --bg https / http://127.0.0.1:<localPort>` to serve the Mobile
 * Companion PWA (`/m`), Jarvis voice STT (`/api/stt/stream`), and Companion Sync API over HTTPS.
 */
export async function enableHttpsServe(
  localPort: number,
  deps?: TailscaleServeDeps
): Promise<TailscaleHttpsServeStatus> {
  if (!Number.isInteger(localPort) || localPort < 1 || localPort > 65535) {
    return {
      installed: true,
      running: false,
      authenticated: false,
      serving: false,
      error: `Invalid local WebUI port: ${String(localPort)}`,
      actionHint: 'Start AionUi WebUI first so a valid local port (e.g. 25808) is bound.',
    };
  }

  const preStatus = await getHttpsServeStatus(deps);
  if (!preStatus.installed || !preStatus.running || !preStatus.authenticated) {
    return preStatus;
  }

  const runCmd = deps?.runCommand ?? runTailscaleCommand;
  const res = await runCmd(['serve', '--bg', '--https=443', `http://127.0.0.1:${localPort}`]);
  if (res.exitCode !== 0) {
    const detail = (res.stderr || res.stdout || 'tailscale serve failed').trim();
    const needsHttpsCert = /https|certificate|not enabled/i.test(detail);
    return {
      ...preStatus,
      serving: false,
      error: detail,
      actionHint: needsHttpsCert
        ? 'Enable HTTPS Certificates in Tailscale Admin Console -> DNS -> HTTPS Certificates, then retry.'
        : 'Ensure Tailscale service is running with Serve permissions enabled.',
    };
  }

  const post = await getHttpsServeStatus(deps);
  if (!post.serving && post.dnsName) {
    return {
      ...post,
      serving: true,
      localPort,
    };
  }
  return post;
}

/** Disable Tailscale HTTPS Serve proxy cleanly. */
export async function disableHttpsServe(deps?: TailscaleServeDeps): Promise<TailscaleHttpsServeStatus> {
  const preStatus = await getHttpsServeStatus(deps);
  if (!preStatus.installed || !preStatus.running) {
    return { ...preStatus, serving: false };
  }

  const runCmd = deps?.runCommand ?? runTailscaleCommand;
  const offRes = await runCmd(['serve', '--https=443', 'off']);
  if (offRes.exitCode !== 0) {
    await runCmd(['serve', 'reset']);
  }
  const post = await getHttpsServeStatus(deps);
  return { ...post, serving: false, localPort: undefined };
}
