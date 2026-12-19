/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

let notificationEnabled: boolean | undefined = true;
const clickedEmit = vi.fn();
const platformSend = vi.fn();

// Defined via vi.hoisted so the hoisted vi.mock factory can reference the class
// at evaluation time without a temporal-dead-zone error.
const { FakeElectronNotification, getAllWindows } = vi.hoisted(() => {
  class FakeElectronNotification {
    static instances: FakeElectronNotification[] = [];
    static isSupported = vi.fn(() => true);
    handlers: Record<string, (...args: unknown[]) => void> = {};
    show = vi.fn();
    constructor(public options: { title: string; body: string; icon?: string }) {
      FakeElectronNotification.instances.push(this);
    }
    on(event: string, cb: (...args: unknown[]) => void): this {
      this.handlers[event] = cb;
      return this;
    }
  }
  const getAllWindows = vi.fn<() => unknown[]>(() => []);
  return { FakeElectronNotification, getAllWindows };
});

vi.mock('@/common', () => ({
  ipcBridge: {
    notification: {
      show: { provider: vi.fn() },
      clicked: { emit: (...args: unknown[]) => clickedEmit(...args) },
    },
  },
}));

vi.mock('@/common/platform', () => ({
  getPlatformServices: () => ({
    paths: { isPackaged: () => false },
    notification: { send: (...args: unknown[]) => platformSend(...args) },
  }),
}));

vi.mock('@process/utils/initStorage', () => ({
  ProcessConfig: { get: vi.fn(async () => notificationEnabled) },
}));

vi.mock('@/common/electronSafe', () => ({
  electronApp: null,
  electronBrowserWindow: { getAllWindows },
  electronNotification: FakeElectronNotification,
}));

vi.mock('fs', () => ({ default: { existsSync: () => false }, existsSync: () => false }));

import {
  clearActiveNotifications,
  getActiveNotificationCount,
  setNotificationMainWindow,
  setNotificationWindowCreator,
  showNotification,
} from '@/process/bridge/notificationBridge';

const makeWindow = (focused: boolean, overrides: Record<string, unknown> = {}) => ({
  isDestroyed: () => false,
  isFocused: () => focused,
  isMinimized: () => false,
  isAlwaysOnTop: () => false,
  setAlwaysOnTop: vi.fn(),
  moveTop: vi.fn(),
  restore: vi.fn(),
  show: vi.fn(),
  focus: vi.fn(),
  webContents: {
    isLoading: () => false,
    once: vi.fn(),
  },
  ...overrides,
});

let logSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  notificationEnabled = true;
  clickedEmit.mockClear();
  platformSend.mockClear();
  getAllWindows.mockReset().mockReturnValue([]);
  FakeElectronNotification.instances.length = 0;
  clearActiveNotifications();
  setNotificationWindowCreator(null);
  logSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
});

afterEach(() => {
  logSpy.mockRestore();
});

describe('showNotification', () => {
  it('shows a native notification when the main window is not focused', async () => {
    setNotificationMainWindow(makeWindow(false) as never);
    await showNotification({ title: 'AionUi', body: 'done', conversation_id: 'c1' });
    expect(FakeElectronNotification.instances).toHaveLength(1);
    expect(FakeElectronNotification.instances[0].show).toHaveBeenCalledTimes(1);
  });

  it('does not notify when the main window is focused', async () => {
    setNotificationMainWindow(makeWindow(true) as never);
    await showNotification({ title: 'AionUi', body: 'done', conversation_id: 'c1' });
    expect(FakeElectronNotification.instances).toHaveLength(0);
  });

  it('does not notify when the setting is disabled', async () => {
    notificationEnabled = false;
    setNotificationMainWindow(makeWindow(false) as never);
    await showNotification({ title: 'AionUi', body: 'done', conversation_id: 'c1' });
    expect(FakeElectronNotification.instances).toHaveLength(0);
  });

  it('focuses the window and emits notification.clicked on click', async () => {
    const win = makeWindow(false);
    setNotificationMainWindow(win as never);
    await showNotification({ title: 'AionUi', body: 'done', conversation_id: 'c1' });

    FakeElectronNotification.instances[0].handlers.click?.();

    expect(win.show).toHaveBeenCalledTimes(1);
    expect(win.focus).toHaveBeenCalledTimes(1);
    expect(clickedEmit).toHaveBeenCalledWith({ conversation_id: 'c1' });
  });

  it('logs when skipping because notifications are disabled in settings', async () => {
    notificationEnabled = false;
    setNotificationMainWindow(makeWindow(false) as never);
    await showNotification({ title: 'AionUi', body: 'done', conversation_id: 'c1' });
    expect(logSpy).toHaveBeenCalledWith(
      '[Shiraj:notificationBridge]',
      '[Notification] Skipped: notifications are disabled in settings'
    );
  });

  it('logs when skipping because the main window is focused', async () => {
    setNotificationMainWindow(makeWindow(true) as never);
    await showNotification({ title: 'AionUi', body: 'done', conversation_id: 'c1' });
    expect(logSpy).toHaveBeenCalledWith(
      '[Shiraj:notificationBridge]',
      '[Notification] Skipped: main window is focused'
    );
  });

  it('retains the run target when a notification is clicked', async () => {
    setNotificationMainWindow(makeWindow(false) as never);
    await showNotification({ title: 'Run', body: 'Done', run_id: 'r1' });
    FakeElectronNotification.instances[0].handlers.click();
    expect(clickedEmit).toHaveBeenCalledWith({ run_id: 'r1' });
  });

  it('retains active notifications until click, close, or failed to prevent GC', async () => {
    setNotificationMainWindow(makeWindow(false) as never);
    await showNotification({ title: 'AionUi', body: 'first', conversation_id: 'c1' });
    await showNotification({ title: 'AionUi', body: 'second', conversation_id: 'c2' });
    expect(getActiveNotificationCount()).toBe(2);

    FakeElectronNotification.instances[0].handlers.close?.();
    expect(getActiveNotificationCount()).toBe(1);

    FakeElectronNotification.instances[1].handlers.click?.();
    expect(getActiveNotificationCount()).toBe(0);
  });

  it('restores minimized window and brings it to foreground on click', async () => {
    const win = makeWindow(false, { isMinimized: () => true });
    setNotificationMainWindow(win as never);
    await showNotification({ title: 'AionUi', body: 'done', conversation_id: 'c1', route: '/approvals' });

    FakeElectronNotification.instances[0].handlers.click?.();

    expect(win.restore).toHaveBeenCalledTimes(1);
    expect(win.show).toHaveBeenCalledTimes(1);
    expect(win.focus).toHaveBeenCalledTimes(1);
    if (process.platform === 'win32') {
      expect(win.setAlwaysOnTop).toHaveBeenNthCalledWith(1, true);
      expect(win.moveTop).toHaveBeenCalledTimes(1);
      expect(win.setAlwaysOnTop).toHaveBeenNthCalledWith(2, false);
    }
    expect(clickedEmit).toHaveBeenCalledWith({ conversation_id: 'c1', route: '/approvals' });
  });

  it('recreates main window when destroyed and emits click after did-finish-load', async () => {
    const destroyedWin = makeWindow(false, { isDestroyed: () => true });
    setNotificationMainWindow(destroyedWin as never);

    let loadCallback: (() => void) | undefined;
    const recreatedWin = makeWindow(false, {
      webContents: {
        isLoading: () => true,
        once: vi.fn((event: string, cb: () => void) => {
          if (event === 'did-finish-load') loadCallback = cb;
        }),
      },
    });
    setNotificationWindowCreator(() => {
      setNotificationMainWindow(recreatedWin as never);
    });

    await showNotification({ title: 'AionUi', body: 'done', conversation_id: 'c9' });
    FakeElectronNotification.instances[0].handlers.click?.();

    expect(recreatedWin.show).toHaveBeenCalledTimes(1);
    expect(clickedEmit).not.toHaveBeenCalled();

    loadCallback?.();
    expect(clickedEmit).toHaveBeenCalledWith({ conversation_id: 'c9' });
  });

  it('logs after calling show() including the isSupported result', async () => {
    setNotificationMainWindow(makeWindow(false) as never);
    await showNotification({ title: 'AionUi', body: 'done', conversation_id: 'c1' });
    expect(FakeElectronNotification.instances[0].show).toHaveBeenCalledTimes(1);
    expect(logSpy).toHaveBeenCalledWith(
      '[Shiraj:notificationBridge]',
      '[Notification] show() called (isSupported=true)'
    );
  });
});
