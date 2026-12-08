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
  exitNode?: string;
  error?: string;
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
    return {
      installed: true,
      running: status.BackendState === 'Running',
      authenticated: status.BackendState === 'Running' && !!self?.TailscaleIPs?.length,
      tailscaleIP: self?.TailscaleIPs?.[0],
      machineName: self?.HostName,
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
