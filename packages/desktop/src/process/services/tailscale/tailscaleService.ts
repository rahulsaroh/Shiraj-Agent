/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { constants as fsConstants, promises as fs } from 'node:fs';
import { app } from 'electron';
import * as path from 'path';

const TAILSCALE_INSTALL_DIR = 'C:\\Program Files\\Tailscale';
const TAILSCALE_EXE_PATH = path.join(TAILSCALE_INSTALL_DIR, 'tailscale.exe');

export type TailscaleExecutableDeps = {
  platform?: NodeJS.Platform;
  envPath?: string;
  accessFile?: (candidate: string) => Promise<boolean>;
};

const defaultAccessFile = async (candidate: string, platform: NodeJS.Platform = process.platform): Promise<boolean> => {
  try {
    const stat = await fs.stat(candidate);
    if (!stat.isFile()) return false;
    await fs.access(candidate, platform === 'win32' ? fsConstants.F_OK : fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/**
 * Resolve the Tailscale CLI executable path.
 * Checks trusted absolute system installation paths first on every platform,
 * then falls back to absolute `PATH` entries verified as regular executable files.
 */
export async function resolveTailscaleExecutable(deps?: TailscaleExecutableDeps): Promise<string | null> {
  const platform = deps?.platform ?? process.platform;
  const envPath = deps?.envPath ?? process.env.PATH ?? '';
  const accessFile = deps?.accessFile ?? ((candidate: string) => defaultAccessFile(candidate, platform));
  const exeName = platform === 'win32' ? 'tailscale.exe' : 'tailscale';
  const delimiter = platform === 'win32' ? ';' : ':';
  const pathOps = platform === 'win32' ? path.win32 : path.posix;

  const candidates: string[] = [];
  const pushUnique = (candidate: string) => {
    if (!candidates.includes(candidate)) {
      candidates.push(candidate);
    }
  };

  // 1. Check trusted absolute standard installation paths BEFORE PATH
  if (platform === 'win32') {
    pushUnique(TAILSCALE_EXE_PATH);
  } else if (platform === 'darwin') {
    for (const macPath of [
      '/Applications/Tailscale.app/Contents/MacOS/Tailscale',
      '/opt/homebrew/bin/tailscale',
      '/usr/local/bin/tailscale',
    ]) {
      pushUnique(macPath);
    }
  } else {
    for (const linuxPath of ['/usr/bin/tailscale', '/usr/local/bin/tailscale']) {
      pushUnique(linuxPath);
    }
  }

  // 2. Fallback to absolute PATH entries only (ignore relative entries such as "." to prevent CWD hijacking)
  for (const rawDir of envPath.split(delimiter)) {
    const dir = rawDir.trim().replace(/^"|"$/g, '');
    if (!dir || !pathOps.isAbsolute(dir)) continue;
    pushUnique(pathOps.join(dir, exeName));
  }

  for (const candidate of candidates) {
    if (await accessFile(candidate)) {
      return candidate;
    }
  }
  return null;
}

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

export type AuthenticodeCheckResult = { valid: true } | { valid: false; reason: string };

export type TailscaleInstallerDeps = {
  fetchImpl?: typeof fetch;
  tempRootDir?: string;
  verifySignature?: (installerPath: string) => Promise<AuthenticodeCheckResult>;
  spawnInstaller?: (installerPath: string, args: string[]) => Pick<ChildProcess, 'on' | 'kill'>;
  timeoutMs?: number;
  openExternal?: (url: string) => Promise<void>;
  getAuthUrl?: () => Promise<TailscaleAuthUrl | null>;
};

const TAILSCALE_INSTALLER_URL = 'https://pkgs.tailscale.com/stable/tailscale-setup-1.80.0-x64.msi';
const TAILSCALE_INSTALLER_FILENAME = 'tailscale-setup.msi';
let downloadedInstallerPath: string | null = null;

/**
 * Reset the tracked downloaded installer path (for unit tests).
 */
export function resetDownloadedInstallerPathForTests(nextPath: string | null = null): void {
  downloadedInstallerPath = nextPath;
}

/**
 * Get the currently tracked downloaded installer path (if any).
 */
export function getDownloadedInstallerPath(): string | null {
  return downloadedInstallerPath;
}

/**
 * Validate that a Tailscale auth/external URL uses HTTPS.
 */
export function isValidTailscaleHttpsUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Verify a Windows MSI installer's Authenticode signature using PowerShell.
 * Fails closed on non-Windows platforms or when Status !== 'Valid' or signer does not contain 'Tailscale'.
 */
export async function verifyTailscaleInstallerSignature(installerPath: string): Promise<AuthenticodeCheckResult> {
  if (process.platform !== 'win32') {
    return { valid: false, reason: 'Authenticode signature verification is only supported on Windows.' };
  }

  const psScript =
    '$sig = Get-AuthenticodeSignature -LiteralPath $env:AIONUI_MSI_PATH; ' +
    '@{ Status = [string]$sig.Status; Subject = [string]$sig.SignerCertificate.Subject } | ConvertTo-Json -Compress';

  return new Promise((resolve) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
      windowsHide: true,
      env: { ...process.env, AIONUI_MSI_PATH: installerPath },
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
      resolve({ valid: false, reason: `Signature check failed to launch: ${err.message}` });
    });

    child.on('close', (code) => {
      if (code !== 0) {
        resolve({ valid: false, reason: stderr.trim() || `PowerShell exited with code ${code ?? -1}` });
        return;
      }
      try {
        const parsed = JSON.parse(stdout.trim()) as { Status?: unknown; Subject?: unknown };
        const status = typeof parsed.Status === 'string' ? parsed.Status : '';
        const subject = typeof parsed.Subject === 'string' ? parsed.Subject : '';
        if (status !== 'Valid') {
          resolve({ valid: false, reason: `Invalid Authenticode signature status: "${status || 'unknown'}"` });
          return;
        }
        if (!subject.toLowerCase().includes('tailscale')) {
          resolve({
            valid: false,
            reason: `Unexpected installer signer certificate subject: "${subject || 'unknown'}"`,
          });
          return;
        }
        resolve({ valid: true });
      } catch {
        resolve({ valid: false, reason: 'Failed to parse Authenticode signature verification output.' });
      }
    });
  });
}

async function runTailscaleCommand(
  args: string[],
  timeoutMs = 10000
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const exePath = await resolveTailscaleExecutable();
  if (!exePath) {
    return {
      stdout: '',
      stderr: 'Tailscale CLI executable not found.',
      exitCode: -1,
    };
  }
  return new Promise((resolve) => {
    const child = spawn(exePath, args, {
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

export async function checkTailscaleInstalled(deps?: TailscaleExecutableDeps): Promise<boolean> {
  return (await resolveTailscaleExecutable(deps)) !== null;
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

export async function openTailscaleAuth(
  deps?: Pick<TailscaleInstallerDeps, 'getAuthUrl' | 'openExternal'>
): Promise<void> {
  const getAuth = deps?.getAuthUrl ?? getTailscaleAuthUrl;
  const authUrl = await getAuth();
  if (!authUrl) return;
  if (!isValidTailscaleHttpsUrl(authUrl.url)) {
    throw new Error(`Refusing to open non-HTTPS Tailscale auth URL: "${authUrl.url}"`);
  }
  const safeUrl = new URL(authUrl.url.trim()).toString();
  if (deps?.openExternal) {
    await deps.openExternal(safeUrl);
    return;
  }
  const { shell } = await import('electron');
  await shell.openExternal(safeUrl);
}

export async function downloadTailscaleInstaller(
  deps?: Pick<TailscaleInstallerDeps, 'fetchImpl' | 'tempRootDir'>
): Promise<string | null> {
  const fetchImpl = deps?.fetchImpl ?? fetch;
  const tempRoot = deps?.tempRootDir ?? app.getPath('temp');
  let randomDir: string | null = null;

  try {
    randomDir = await fs.mkdtemp(path.join(tempRoot, 'aionui-tailscale-'));
    const installerPath = path.join(randomDir, TAILSCALE_INSTALLER_FILENAME);

    const response = await fetchImpl(TAILSCALE_INSTALLER_URL);
    if (!response.ok) throw new Error(`Download failed: ${response.status}`);
    const buffer = await response.arrayBuffer();
    await fs.writeFile(installerPath, Buffer.from(buffer));
    downloadedInstallerPath = installerPath;
    return installerPath;
  } catch (error) {
    downloadedInstallerPath = null;
    if (randomDir) {
      await fs.rm(randomDir, { recursive: true, force: true }).catch(() => {});
    }
    console.error('[Tailscale] Download failed:', error);
    return null;
  }
}

export async function runTailscaleInstaller(
  deps?: Pick<TailscaleInstallerDeps, 'verifySignature' | 'spawnInstaller' | 'timeoutMs'>
): Promise<boolean> {
  const installerPath = downloadedInstallerPath;
  if (!installerPath) {
    throw new Error('No downloaded Tailscale installer is available. Download the installer first.');
  }

  try {
    await fs.access(installerPath);
  } catch {
    downloadedInstallerPath = null;
    throw new Error('Downloaded Tailscale installer file no longer exists. Please download it again.');
  }

  const verify = deps?.verifySignature ?? verifyTailscaleInstallerSignature;
  const sig = await verify(installerPath);
  if (sig.valid === false) {
    downloadedInstallerPath = null;
    const reason = 'reason' in sig ? sig.reason : 'Signature verification failed.';
    throw new Error(`Refusing to run unverified Tailscale installer: ${reason}`);
  }

  const spawnImpl =
    deps?.spawnInstaller ??
    ((exePath: string, args: string[]) =>
      spawn(exePath, args, {
        windowsHide: false,
      }));
  const timeoutMs = deps?.timeoutMs ?? 120000;

  return new Promise((resolve) => {
    const child = spawnImpl('msiexec.exe', ['/i', installerPath, '/qn', '/norestart']);

    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {}
      resolve(false);
    }, timeoutMs);

    child.on('close', (code) => {
      clearTimeout(timer);
      resolve(code === 0);
    });

    child.on('error', () => {
      clearTimeout(timer);
      resolve(false);
    });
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
    sttStreamUrl: '',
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
 * Companion PWA (`/m`) and Companion Sync API over HTTPS.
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
