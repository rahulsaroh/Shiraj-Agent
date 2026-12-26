/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DesktopScreenshotResult, SkyDiveStreamEvent } from '@/common/desktopControl';
import type { PetState } from '@process/pet/petTypes';
import { DesktopControlService } from '@process/services/desktopControl/DesktopControlService';
import { SkyDiveLoopService } from '@process/services/desktopControl/skyDive/skyDiveLoopService';
import { SkyDivePlanner } from '@process/services/desktopControl/skyDive/skyDivePlanner';
import {
  UserTakeoverError,
  WindowsDesktopDriver,
  type IDesktopOsDriver,
} from '@process/services/desktopControl/windowsDriver';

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
      label: 'Primary',
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      scaleFactor: 1,
      isPrimary: true,
    },
  ],
};

function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'aionui-skydive-test-'));
}

function createMockDriver(overrides?: Partial<IDesktopOsDriver>): IDesktopOsDriver {
  return {
    click: vi.fn(async () => ({ clicked: true })),
    move: vi.fn(async () => ({ moved: true })),
    moveSmooth: vi.fn(async (p) => ({ moved: true, x: p.x, y: p.y, steps: 4 })),
    drag: vi.fn(async () => ({ dragged: true })),
    scroll: vi.fn(async () => ({ scrolled: true })),
    typeText: vi.fn(async () => ({ typed: true })),
    hotkey: vi.fn(async () => ({ pressed: true })),
    getCursor: vi.fn(async () => ({ x: 100, y: 100 })),
    listWindows: vi.fn(async () => [
      {
        hwnd: '0x1',
        title: 'Notepad',
        processName: 'notepad',
        pid: 123,
        bounds: { x: 0, y: 0, width: 800, height: 600 },
        isMinimized: false,
        isForeground: true,
      },
    ]),
    focusWindow: vi.fn(async () => ({ focused: true })),
    getUiTree: vi.fn(async () => ({
      name: 'Notepad',
      controlType: 'Window',
      isEnabled: true,
      bounds: { x: 0, y: 0, width: 800, height: 600 },
      center: { x: 400, y: 300 },
    })),
    launchApp: vi.fn(async (p) => ({
      launched: true,
      appName: p.appName,
      method: 'exe' as const,
      target: 'notepad.exe',
    })),
    openUrl: vi.fn(async (p) => ({ opened: true, url: p.url })),
    dispose: vi.fn(),
    ...overrides,
  };
}

function waitForEvent<T extends SkyDiveStreamEvent['type']>(
  service: SkyDiveLoopService,
  type: T
): Promise<Extract<SkyDiveStreamEvent, { type: T }>> {
  return new Promise((resolve) => {
    const handler = (ev: SkyDiveStreamEvent) => {
      if (ev.type === type) {
        service.off('event', handler);
        resolve(ev as Extract<SkyDiveStreamEvent, { type: T }>);
      }
    };
    service.on('event', handler);
  });
}

describe('SkyDiveLoopService & WindowsDesktopDriver enhancements', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function setup(opts?: { driver?: IDesktopOsDriver; responses?: string[]; registerSuccess?: boolean }) {
    const dir = createTempDir();
    tempDirs.push(dir);
    let emergencyCb: (() => void) | null = null;
    let summonCb: (() => void) | null = null;

    const dcHotkeyRegistrar = {
      register: vi.fn((_accel: string, cb: () => void) => {
        emergencyCb = cb;
        return true;
      }),
      unregister: vi.fn(),
    };
    const sdHotkeyRegistrar = {
      register: vi.fn((_accel: string, cb: () => void) => {
        summonCb = cb;
        return opts?.registerSuccess ?? true;
      }),
      unregister: vi.fn(),
    };

    const driver = opts?.driver ?? createMockDriver();
    const desktopControl = new DesktopControlService({
      configPath: path.join(dir, 'dc.json'),
      platform: 'win32',
      driver,
      captureScreen: vi.fn(async () => mockScreenshot),
      hotkeyRegistrar: dcHotkeyRegistrar,
    });
    desktopControl.updateConfig({ enabled: true, requireConfirmation: false });

    const queue = [...(opts?.responses ?? [])];
    const invokeModel = vi.fn(async () => {
      const next = queue.shift();
      if (!next) {
        return {
          text: JSON.stringify({
            thought: 'All done',
            narration: 'Finished the task',
            action: { type: 'done', summary: 'All done' },
          }),
          modelUsed: 'mock-vision',
        };
      }
      return { text: next, modelUsed: 'mock-vision' };
    });

    const planner = new SkyDivePlanner({
      invokeModel,
      listModels: async () => [{ id: 'mock-vision', label: 'Mock Vision', source: 'gateway_combo' }],
    });

    const petStates: PetState[] = [];
    const loop = new SkyDiveLoopService({
      desktopControl,
      planner,
      hotkeyRegistrar: sdHotkeyRegistrar,
      setPetState: (state) => petStates.push(state),
      getOverlayBounds: () => [{ x: 1500, y: 500, width: 398, height: 554 }],
      configPath: path.join(dir, 'skydive.json'),
      verifyDelayMs: 0,
      sleep: async () => {},
    });

    return {
      desktopControl,
      driver,
      loop,
      petStates,
      sdHotkeyRegistrar,
      fireEmergencyHotkey: () => emergencyCb?.(),
      fireSummonHotkey: () => summonCb?.(),
    };
  }

  it('executes a multi-step observe->plan->act->done loop and syncs PetStateMachine', async () => {
    const { loop, driver, desktopControl, petStates } = setup({
      responses: [
        JSON.stringify({
          thought: 'Click editor area',
          narration: 'Clicking the editor (main area)',
          action: { type: 'click', x: 400, y: 300, targetLabel: 'Editor canvas' },
        }),
        JSON.stringify({
          thought: 'Type greeting',
          narration: 'Typing hello world [step 2]',
          action: { type: 'type', text: 'Hello world', pressEnter: true },
        }),
        JSON.stringify({
          thought: 'Verified text',
          narration: 'Done typing hello world',
          action: { type: 'done', summary: 'Typed Hello world into Notepad' },
        }),
      ],
    });

    const events: SkyDiveStreamEvent[] = [];
    loop.on('event', (ev: SkyDiveStreamEvent) => events.push(ev));

    const completedPromise = waitForEvent(loop, 'completed');
    await loop.startSession({ goal: 'Type Hello world', inputSource: 'voice', approvalMode: 'smart_guard' });
    const completed = await completedPromise;

    expect(completed.session.phase).toBe('completed');
    expect(completed.session.stepCount).toBe(3);
    expect(completed.spokenSummary).toBe('Typed Hello world into Notepad');
    expect(driver.moveSmooth).toHaveBeenCalledWith(expect.objectContaining({ x: 400, y: 300 }));
    expect(driver.click).toHaveBeenCalledWith({ x: 400, y: 300, button: 'left', clickCount: 1 });
    expect(driver.typeText).toHaveBeenCalledWith({ text: 'Hello world' });
    expect(driver.hotkey).toHaveBeenCalledWith({ keys: ['Enter'] });
    expect(desktopControl.getAuditLogs(10).length).toBeGreaterThanOrEqual(2);
    expect(petStates).toContain('thinking');
    expect(petStates).toContain('working');
    expect(petStates.at(-1)).toBe('done');

    const narrations = events.filter((e) => e.type === 'narration').map((e) => e.spokenText);
    for (const n of narrations) {
      expect(n).not.toMatch(/[()[\]{}]/);
    }
    loop.dispose();
  });

  it('requests approval for high-risk actions and honors allow_once and deny', async () => {
    const { loop, driver } = setup({
      responses: [
        JSON.stringify({
          thought: 'Try deleting draft',
          narration: 'Asking to delete draft',
          action: { type: 'click', x: 450, y: 450, targetLabel: 'Delete draft' },
        }),
        JSON.stringify({
          thought: 'User denied delete, click Send instead',
          narration: 'Ready to send email',
          action: { type: 'click', x: 500, y: 500, targetLabel: 'Send email' },
        }),
        JSON.stringify({
          thought: 'Completed',
          narration: 'Email sent',
          action: { type: 'done', summary: 'Sent' },
        }),
      ],
    });

    let approvalCount = 0;
    loop.on('event', (ev: SkyDiveStreamEvent) => {
      if (ev.type === 'approval_requested') {
        expect(ev.approval.risk).toBe('high_risk_act');
        approvalCount++;
        const decision = approvalCount === 1 ? 'deny' : 'allow_once';
        expect(loop.respondApproval({ approvalId: ev.approval.approvalId, decision })).toBe(true);
      }
    });

    const completedPromise = waitForEvent(loop, 'completed');
    await loop.startSession({ goal: 'Send email', inputSource: 'text', approvalMode: 'smart_guard' });
    const completed = await completedPromise;

    expect(approvalCount).toBe(2);
    expect(completed.session.phase).toBe('completed');
    expect(completed.session.steps[0].status).toBe('denied');
    expect(completed.session.steps[1].status).toBe('succeeded');
    expect(driver.click).toHaveBeenCalledTimes(1);
    expect(driver.click).toHaveBeenCalledWith({ x: 500, y: 500, button: 'left', clickCount: 1 });
    loop.dispose();
  });

  it('aborts immediately when global emergency stop hotkey fires during pending approval', async () => {
    const { loop, driver, fireEmergencyHotkey, petStates } = setup({
      responses: [
        JSON.stringify({
          thought: 'Run shortcut',
          narration: 'Pressing shortcut',
          action: { type: 'hotkey', keys: ['Ctrl', 's'] },
        }),
      ],
    });

    const abortedPromise = waitForEvent(loop, 'aborted');
    loop.on('event', (ev: SkyDiveStreamEvent) => {
      if (ev.type === 'approval_requested') {
        fireEmergencyHotkey();
      }
    });

    await loop.startSession({ goal: 'Save file', inputSource: 'voice', approvalMode: 'smart_guard' });
    const aborted = await abortedPromise;

    expect(aborted.reason).toBe('emergency_hotkey');
    expect(aborted.session.phase).toBe('aborted');
    expect(driver.hotkey).not.toHaveBeenCalled();
    expect(petStates.at(-1)).toBe('error');
    loop.dispose();
  });

  it('aborts with user_takeover when moveSmooth throws UserTakeoverError', async () => {
    const driver = createMockDriver({
      moveSmooth: vi.fn(async () => {
        throw new UserTakeoverError({ x: 200, y: 200 }, { x: 400, y: 200 }, 200);
      }),
    });

    const { loop } = setup({
      driver,
      responses: [
        JSON.stringify({
          thought: 'Click link',
          narration: 'Clicking link',
          action: { type: 'click', x: 300, y: 300, targetLabel: 'Link' },
        }),
      ],
    });

    const abortedPromise = waitForEvent(loop, 'aborted');
    await loop.startSession({ goal: 'Open link', inputSource: 'voice', approvalMode: 'smart_guard' });
    const aborted = await abortedPromise;

    expect(aborted.reason).toBe('user_takeover');
    expect(driver.click).not.toHaveBeenCalled();
    loop.dispose();
  });

  it('registers summon hotkey, emits hotkeyTriggered, and prevents collision with emergency hotkey', () => {
    const { loop, sdHotkeyRegistrar, fireSummonHotkey } = setup();
    expect(loop.syncSummonHotkey()).toBe(true);
    expect(sdHotkeyRegistrar.register).toHaveBeenCalledWith('Alt+Shift+Space', expect.any(Function));

    const hotkeyEvents: unknown[] = [];
    loop.on('hotkeyTriggered', (ev) => hotkeyEvents.push(ev));
    fireSummonHotkey();
    expect(hotkeyEvents).toHaveLength(1);

    // Colliding with default emergency hotkey must not register
    loop.updateSettings({ summonHotkey: 'CommandOrControl+Shift+X' });
    expect(loop.syncSummonHotkey()).toBe(false);
    loop.dispose();
  });

  it('WindowsDesktopDriver.moveSmooth detects physical cursor drift > 80px and launchApp/openUrl enforce safety', async () => {
    let cursorCalls = 0;
    const runner = vi.fn(async (script: string, payload?: Record<string, unknown>) => {
      if (script.includes('GetCursorPos')) {
        cursorCalls++;
        // First call returns start (0,0); second call simulates user yanking mouse to (500, 500)
        return cursorCalls === 1 ? JSON.stringify({ x: 0, y: 0 }) : JSON.stringify({ x: 500, y: 500 });
      }
      return JSON.stringify({ moved: true, x: payload?.x ?? 0, y: payload?.y ?? 0 });
    });

    const openExternal = vi.fn(async () => {});
    const driver = new WindowsDesktopDriver(runner, {
      openExternal,
      sleep: async () => {},
    });

    await expect(driver.moveSmooth({ x: 400, y: 0, durationMs: 180, detectUserTakeover: true })).rejects.toBeInstanceOf(
      UserTakeoverError
    );

    await expect(driver.launchApp({ appName: 'cmd.exe' })).rejects.toThrow(/blocked/i);
    await expect(driver.openUrl({ url: 'javascript:alert(1)' })).rejects.toThrow(/Blocked URL protocol/i);

    const urlRes = await driver.openUrl({ url: 'https://aionui.com' });
    expect(urlRes).toEqual({ opened: true, url: 'https://aionui.com/' });
    expect(openExternal).toHaveBeenCalledWith('https://aionui.com/');
  });
});
