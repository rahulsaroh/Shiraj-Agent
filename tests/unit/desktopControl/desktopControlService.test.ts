/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DesktopControlService } from '@process/services/desktopControl/DesktopControlService';
import {
  buildPersistentDaemonScript,
  WindowsDesktopDriver,
  type IDesktopOsDriver,
} from '@process/services/desktopControl/windowsDriver';
import { overlayCoordinateGrid } from '@process/services/desktopControl/screenshotGrid';
import {
  DESKTOP_CONTROL_PROMPT_MARKER,
  enforceDesktopControlPrompt,
  isExplicitDesktopControlRequest,
  shouldInjectDesktopControlPrompt,
  type DesktopScreenshotResult,
} from '@/common/desktopControl';

function createTempConfigPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aionui-dc-test-'));
  return path.join(dir, 'desktop-control.config.json');
}

function createMockDriver(): IDesktopOsDriver {
  return {
    click: vi.fn(async () => ({ clicked: true })),
    move: vi.fn(async () => ({ moved: true })),
    drag: vi.fn(async () => ({ dragged: true })),
    scroll: vi.fn(async () => ({ scrolled: true })),
    typeText: vi.fn(async () => ({ typed: true })),
    hotkey: vi.fn(async () => ({ pressed: true })),
    getCursor: vi.fn(async () => ({ x: 10, y: 20 })),
    listWindows: vi.fn(async () => []),
    focusWindow: vi.fn(async () => ({ focused: true })),
    getUiTree: vi.fn(async () => ({
      name: 'Window',
      controlType: 'Window',
      isEnabled: true,
      bounds: { x: 0, y: 0, width: 100, height: 100 },
      center: { x: 50, y: 50 },
    })),
    dispose: vi.fn(),
  };
}

const mockScreenshot: DesktopScreenshotResult = {
  base64: 'ZmFrZQ==',
  mimeType: 'image/png',
  width: 1920,
  height: 1080,
  scaleFactor: 1,
  displayId: 1,
  displayIndex: 0,
  displays: [
    {
      id: 1,
      index: 0,
      label: 'Display 1',
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      scaleFactor: 1,
      isPrimary: true,
    },
  ],
};

describe('DesktopControlService', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function makeService(overrides?: { platform?: string; driver?: IDesktopOsDriver | null; registerSuccess?: boolean }) {
    const configPath = createTempConfigPath();
    tempDirs.push(path.dirname(configPath));
    let registeredCallback: (() => void) | null = null;
    const hotkeyRegistrar = {
      register: vi.fn((_accel: string, cb: () => void) => {
        registeredCallback = cb;
        return overrides?.registerSuccess ?? true;
      }),
      unregister: vi.fn(),
    };
    const driver = overrides?.driver !== undefined ? overrides.driver : createMockDriver();
    const service = new DesktopControlService({
      configPath,
      platform: overrides?.platform ?? 'win32',
      driver,
      captureScreen: vi.fn(async () => mockScreenshot),
      hotkeyRegistrar,
    });
    return {
      service,
      driver,
      hotkeyRegistrar,
      configPath,
      fireHotkey: () => registeredCallback?.(),
    };
  }

  it('fails closed by default when Desktop Control is disabled', async () => {
    const { service, driver } = makeService();
    const res = await service.executeTool('desktop_screenshot', {});
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/disabled/i);
    expect(driver?.listWindows).not.toHaveBeenCalled();
  });

  it('fails closed on unsupported non-Windows platforms', async () => {
    const { service } = makeService({ platform: 'linux', driver: null });
    service.updateConfig({ enabled: true });
    const res = await service.executeTool('desktop_list_windows', {});
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/not supported/i);
  });

  it('executes read-only tools without confirmation once enabled', async () => {
    const { service, driver } = makeService();
    service.updateConfig({ enabled: true, requireConfirmation: true });

    const shot = await service.executeTool('desktop_screenshot', {});
    const wins = await service.executeTool('desktop_list_windows', {});
    expect(shot.success).toBe(true);
    expect(wins.success).toBe(true);
    expect(driver?.listWindows).toHaveBeenCalledTimes(1);
  });

  it('requires and honors user confirmation for input actions when requireConfirmation is true', async () => {
    const { service, driver } = makeService();
    service.updateConfig({ enabled: true, requireConfirmation: true });

    // No broker/listener attached -> fails closed
    const deniedNoBroker = await service.executeTool('desktop_click', { x: 10, y: 20 });
    expect(deniedNoBroker.success).toBe(false);

    // Explicit approval via listener
    service.on('approvalRequested', (req: { id: string }) => {
      service.respondApproval(req.id, true);
    });
    const allowed = await service.executeTool('desktop_click', { x: 10, y: 20 });
    expect(allowed.success).toBe(true);
    expect(driver?.click).toHaveBeenCalledTimes(1);
  });

  it('blocks input actions when confirmation is explicitly denied', async () => {
    const { service, driver } = makeService();
    service.updateConfig({ enabled: true, requireConfirmation: true });
    service.setApprovalBroker(async () => false);

    const res = await service.executeTool('desktop_type', { text: 'hello' });
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/denied/i);
    expect(driver?.typeText).not.toHaveBeenCalled();
  });

  it('pauses immediately on emergency hotkey and resumes when cleared', async () => {
    const { service, driver, fireHotkey } = makeService();
    service.updateConfig({ enabled: true, requireConfirmation: false });

    fireHotkey();
    expect(service.getStatus().emergencyAborted).toBe(true);

    const blocked = await service.executeTool('desktop_click', { x: 5, y: 5 });
    expect(blocked.success).toBe(false);
    expect(blocked.error).toMatch(/Emergency Stop/i);

    service.resume();
    const resumed = await service.executeTool('desktop_click', { x: 5, y: 5 });
    expect(resumed.success).toBe(true);
    expect(driver?.click).toHaveBeenCalledTimes(1);
  });

  it('persists configuration updates across service restarts and records audit logs', async () => {
    const { service, configPath, hotkeyRegistrar } = makeService();
    service.updateConfig({
      enabled: true,
      requireConfirmation: false,
      emergencyHotkey: 'CommandOrControl+Alt+K',
    });

    await service.executeTool('desktop_get_cursor', {});
    expect(service.getAuditLogs(10)).toHaveLength(1);
    expect(hotkeyRegistrar.register).toHaveBeenCalledWith('CommandOrControl+Alt+K', expect.any(Function));

    const reloaded = new DesktopControlService({
      configPath,
      platform: 'win32',
      driver: createMockDriver(),
      captureScreen: vi.fn(async () => mockScreenshot),
    });
    expect(reloaded.getStatus().enabled).toBe(true);
    expect(reloaded.getStatus().emergencyHotkey).toBe('CommandOrControl+Alt+K');
  });

  it('executes desktop_drag with confirmation and disposes driver on cleanup', async () => {
    const { service, driver } = makeService();
    service.updateConfig({ enabled: true, requireConfirmation: true });
    service.setApprovalBroker(async () => true);

    const res = await service.executeTool('desktop_drag', {
      fromX: 10,
      fromY: 20,
      toX: 300,
      toY: 400,
      button: 'left',
      steps: 10,
      durationMs: 150,
    });
    expect(res.success).toBe(true);
    expect(driver?.drag).toHaveBeenCalledWith({
      fromX: 10,
      fromY: 20,
      toX: 300,
      toY: 400,
      button: 'left',
      steps: 10,
      durationMs: 150,
    });

    service.disposeDriver();
    expect(driver?.dispose).toHaveBeenCalledTimes(1);
  });

  it('forwards gridOverlay and gridSpacing options to desktop_screenshot capturer', async () => {
    const configPath = createTempConfigPath();
    tempDirs.push(path.dirname(configPath));
    const captureScreen = vi.fn(async () => ({
      ...mockScreenshot,
      gridOverlay: true,
      gridSpacing: 80,
    }));
    const service = new DesktopControlService({
      configPath,
      platform: 'win32',
      driver: createMockDriver(),
      captureScreen,
    });
    service.updateConfig({ enabled: true });

    const res = await service.executeTool('desktop_screenshot', {
      displayIndex: 1,
      gridOverlay: true,
      gridSpacing: 80,
    });
    expect(res.success).toBe(true);
    expect(captureScreen).toHaveBeenCalledWith(1, { gridOverlay: true, gridSpacing: 80 });
  });
});

describe('overlayCoordinateGrid', () => {
  it('draws grid lines and labels onto a copy without mutating source buffer', () => {
    const width = 200;
    const height = 160;
    const src = Buffer.alloc(width * height * 4, 0);
    // Set opaque dark background
    for (let i = 3; i < src.length; i += 4) {
      src[i] = 255;
    }

    const { buffer, spacing } = overlayCoordinateGrid(src, width, height, { spacing: 80, channelOrder: 'bgra' });
    expect(spacing).toBe(80);
    expect(src[0]).toBe(0);
    expect(buffer.equals(src)).toBe(false);
  });

  it('clamps grid spacing and validates dimensions', () => {
    const src = Buffer.alloc(100 * 100 * 4, 255);
    expect(overlayCoordinateGrid(src, 100, 100, { spacing: 5 }).spacing).toBe(40);
    expect(overlayCoordinateGrid(src, 100, 100, { spacing: 999 }).spacing).toBe(400);
    expect(() => overlayCoordinateGrid(Buffer.alloc(10), 100, 100)).toThrow(/Invalid bitmap buffer/i);
  });
});

describe('WindowsDesktopDriver', () => {
  it('clamps drag parameters and supports fallback PowerShell runner', async () => {
    const runPs = vi.fn(async () => JSON.stringify({ dragged: true }));
    const driver = new WindowsDesktopDriver(runPs);
    const res = await driver.drag({
      fromX: 1.6,
      fromY: 2.2,
      toX: 100.4,
      toY: 200.8,
      steps: 1,
      durationMs: 9999,
    });
    expect(res).toEqual({ dragged: true });
    expect(runPs).toHaveBeenCalledTimes(1);
    const payload = runPs.mock.calls[0]?.[1];
    expect(payload).toEqual({
      fromX: 2,
      fromY: 2,
      toX: 100,
      toY: 201,
      button: 'left',
      steps: 2,
      durationMs: 3000,
    });
  });

  it('builds a persistent daemon script containing all core actions', () => {
    const script = buildPersistentDaemonScript();
    expect(script).toContain('__AIONUI_DC_RESP__:');
    expect(script).toContain("'drag'");
    expect(script).toContain("'getUiTree'");
    expect(script).toContain('UIAutomationClient');
  });
});

describe('enforceDesktopControlPrompt', () => {
  it('detects explicit desktop MCP and capability prompts', () => {
    expect(isExplicitDesktopControlRequest('call the desktop mcp and use my desktop')).toBe(true);
    expect(isExplicitDesktopControlRequest('use my desktop to open Chrome')).toBe(true);
    expect(isExplicitDesktopControlRequest('take a screenshot')).toBe(true);
    expect(isExplicitDesktopControlRequest('what can you do on my pc?')).toBe(false);
    expect(shouldInjectDesktopControlPrompt('what can you do on my pc?')).toBe(true);
    expect(shouldInjectDesktopControlPrompt('summarize this README file')).toBe(false);
  });

  it('injects guidance once when relevant and respects enabled=false', () => {
    const raw = 'call the desktop mcp and use my desktop';
    const injected = enforceDesktopControlPrompt(raw, { enabled: true });
    expect(injected).toContain(DESKTOP_CONTROL_PROMPT_MARKER);
    expect(injected).toContain('aionui-desktop-control');
    expect(injected).toContain('Immediately invoke `desktop_screenshot`');
    expect(injected).toContain(raw);
    expect(enforceDesktopControlPrompt(injected, { enabled: true })).toBe(injected);
    expect(enforceDesktopControlPrompt(raw, { enabled: false })).toBe(raw);
    expect(enforceDesktopControlPrompt('explain recursion', { enabled: true })).toBe('explain recursion');
  });

  it('injects passive capability block for generic capability questions', () => {
    const raw = 'what can you do on my pc?';
    const injected = enforceDesktopControlPrompt(raw, { enabled: true });
    expect(injected).toContain(DESKTOP_CONTROL_PROMPT_MARKER);
    expect(injected).not.toContain('Immediately invoke `desktop_screenshot`');
  });
});
