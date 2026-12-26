/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { EventEmitter } from 'node:events';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  downloadTailscaleInstaller,
  getDownloadedInstallerPath,
  isValidTailscaleHttpsUrl,
  openTailscaleAuth,
  resetDownloadedInstallerPathForTests,
  runTailscaleInstaller,
} from '@process/services/tailscale/tailscaleService';

describe('Tailscale installer and auth URL security', () => {
  let tempRoot: string;

  beforeEach(async () => {
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ts-sec-test-'));
    resetDownloadedInstallerPathForTests(null);
  });

  afterEach(async () => {
    resetDownloadedInstallerPathForTests(null);
    await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
  });

  it('downloads installer into a random mkdtemp directory and tracks it in service state', async () => {
    const fakeBytes = new Uint8Array([1, 2, 3, 4]);
    const fetchImpl = vi.fn(async () => new Response(fakeBytes, { status: 200 }));

    const first = await downloadTailscaleInstaller({ fetchImpl, tempRootDir: tempRoot });
    expect(first).toBeTruthy();
    expect(path.dirname(path.dirname(first!))).toBe(tempRoot);
    expect(path.basename(first!)).toBe('tailscale-setup.msi');
    expect(getDownloadedInstallerPath()).toBe(first);

    const second = await downloadTailscaleInstaller({ fetchImpl, tempRootDir: tempRoot });
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);
    expect(getDownloadedInstallerPath()).toBe(second);
  });

  it('refuses to run installer if none was downloaded by the service', async () => {
    await expect(runTailscaleInstaller()).rejects.toThrow(/No downloaded Tailscale installer/i);
  });

  it('refuses to execute installer when Authenticode signature check fails', async () => {
    const fetchImpl = vi.fn(async () => new Response(new Uint8Array([0xde, 0xad]), { status: 200 }));
    const installerPath = await downloadTailscaleInstaller({ fetchImpl, tempRootDir: tempRoot });
    expect(installerPath).toBeTruthy();

    const spawnInstaller = vi.fn();
    await expect(
      runTailscaleInstaller({
        verifySignature: async () => ({ valid: false, reason: 'Invalid Authenticode signature status: "NotSigned"' }),
        spawnInstaller,
      })
    ).rejects.toThrow(/unverified Tailscale installer/i);

    expect(spawnInstaller).not.toHaveBeenCalled();
    expect(getDownloadedInstallerPath()).toBeNull();
  });

  it('executes msiexec with the tracked downloaded installer when signature is valid', async () => {
    const fetchImpl = vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
    const installerPath = await downloadTailscaleInstaller({ fetchImpl, tempRootDir: tempRoot });
    expect(installerPath).toBeTruthy();

    const spawnInstaller = vi.fn(() => {
      const child = new EventEmitter() as EventEmitter & { kill: () => void };
      child.kill = vi.fn();
      queueMicrotask(() => child.emit('close', 0));
      return child;
    });

    const ok = await runTailscaleInstaller({
      verifySignature: async () => ({ valid: true }),
      spawnInstaller,
    });

    expect(ok).toBe(true);
    expect(spawnInstaller).toHaveBeenCalledWith('msiexec.exe', ['/i', installerPath, '/qn', '/norestart']);
  });

  it('validates that openTailscaleAuth only opens https URLs', async () => {
    expect(isValidTailscaleHttpsUrl('https://login.tailscale.com/a/abc123')).toBe(true);
    expect(isValidTailscaleHttpsUrl('http://login.tailscale.com/a/abc123')).toBe(false);
    expect(isValidTailscaleHttpsUrl('javascript:alert(1)')).toBe(false);
    expect(isValidTailscaleHttpsUrl('file:///C:/Windows/System32/calc.exe')).toBe(false);

    const openExternal = vi.fn(async () => {});
    await openTailscaleAuth({
      getAuthUrl: async () => ({ url: 'https://login.tailscale.com/a/ok' }),
      openExternal,
    });
    expect(openExternal).toHaveBeenCalledWith('https://login.tailscale.com/a/ok');

    await expect(
      openTailscaleAuth({
        getAuthUrl: async () => ({ url: 'http://evil.example/login' }),
        openExternal,
      })
    ).rejects.toThrow(/non-HTTPS/i);
    expect(openExternal).toHaveBeenCalledTimes(1);
  });
});
