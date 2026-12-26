/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { EventEmitter } from 'node:events';
import type { BrowserWindowConstructorOptions } from 'electron';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildOrgCardPopoutHash,
  normalizeOrgCardWindowKey,
  ORG_CARD_WINDOW_CHANNELS,
  validateOrgCardRoute,
  type OrgCardWindowBounds,
  type OrgCardWindowStateEvent,
} from '@/common/lifeos/orgCardWindowTypes';
import { OrgCardWindowService, type OrgCardBrowserWindowLike } from '@process/services/lifeos/orgCardWindowService';

const ipcHandlers = new Map<string, (event: unknown, arg?: unknown) => Promise<unknown>>();

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (event: unknown, arg?: unknown) => Promise<unknown>) => {
      ipcHandlers.set(channel, fn);
    },
    removeHandler: (channel: string) => {
      ipcHandlers.delete(channel);
    },
  },
}));

vi.mock('@process/services/socialBrowser', () => ({
  getSocialBrowserManager: () => ({
    isPartitionWebContents: () => false,
  }),
}));

import { registerOrgCardWindowBridge } from '@process/bridge/orgCardWindowBridge';

type MockWindowState = {
  id: number;
  webContentsId: number;
  options: BrowserWindowConstructorOptions;
  destroyed: boolean;
  visible: boolean;
  minimized: boolean;
  maximized: boolean;
  fullscreen: boolean;
  alwaysOnTop: boolean;
  focused: boolean;
  title: string;
  bounds: OrgCardWindowBounds;
  loadedUrls: string[];
  loadedFiles: Array<{ filePath: string; hash?: string }>;
  sentMessages: Array<{ channel: string; payload: unknown }>;
  windowOpenHandler: ((details: { url: string }) => { action: 'deny' | 'allow' }) | null;
  wcEmitter: EventEmitter;
};

function createFakeBrowserWindow(
  id: number,
  options: BrowserWindowConstructorOptions = {}
): { win: OrgCardBrowserWindowLike; state: MockWindowState; emitter: EventEmitter } {
  const emitter = new EventEmitter();
  const wcEmitter = new EventEmitter();
  const state: MockWindowState = {
    id,
    webContentsId: 100 + id,
    options,
    destroyed: false,
    visible: Boolean(options.show),
    minimized: false,
    maximized: false,
    fullscreen: false,
    alwaysOnTop: false,
    focused: false,
    title: typeof options.title === 'string' ? options.title : '',
    bounds: {
      x: typeof options.x === 'number' ? options.x : 100,
      y: typeof options.y === 'number' ? options.y : 80,
      width: typeof options.width === 'number' ? options.width : 1200,
      height: typeof options.height === 'number' ? options.height : 800,
    },
    loadedUrls: [],
    loadedFiles: [],
    sentMessages: [],
    windowOpenHandler: null,
    wcEmitter,
  };

  const win: OrgCardBrowserWindowLike = {
    id,
    webContents: {
      id: state.webContentsId,
      isDestroyed: () => state.destroyed,
      send: (channel: string, payload: unknown) => {
        state.sentMessages.push({ channel, payload });
      },
      setWindowOpenHandler: (handler) => {
        state.windowOpenHandler = handler;
      },
      on: (event, listener) => {
        wcEmitter.on(event, listener);
      },
      once: (event, listener) => {
        wcEmitter.once(event, listener);
      },
    },
    isDestroyed: () => state.destroyed,
    isVisible: () => state.visible,
    isMinimized: () => state.minimized,
    isMaximized: () => state.maximized,
    isFullScreen: () => state.fullscreen,
    isAlwaysOnTop: () => state.alwaysOnTop,
    isFocused: () => state.focused,
    getBounds: () => ({ ...state.bounds }),
    getNormalBounds: () => ({ ...state.bounds }),
    show: () => {
      state.visible = true;
    },
    showInactive: () => {
      state.visible = true;
    },
    focus: () => {
      state.focused = true;
      emitter.emit('focus');
    },
    moveTop: () => undefined,
    minimize: () => {
      state.minimized = true;
      state.focused = false;
      emitter.emit('minimize');
    },
    maximize: () => {
      state.maximized = true;
      state.minimized = false;
      emitter.emit('maximize');
    },
    unmaximize: () => {
      state.maximized = false;
      emitter.emit('unmaximize');
    },
    restore: () => {
      state.minimized = false;
      emitter.emit('restore');
    },
    setFullScreen: (flag: boolean) => {
      const prev = state.fullscreen;
      state.fullscreen = flag;
      if (flag && !prev) emitter.emit('enter-full-screen');
      if (!flag && prev) emitter.emit('leave-full-screen');
    },
    setAlwaysOnTop: (flag: boolean) => {
      state.alwaysOnTop = flag;
    },
    setTitle: (title: string) => {
      state.title = title;
    },
    close: () => {
      if (state.destroyed) return;
      state.destroyed = true;
      emitter.emit('closed');
    },
    loadURL: async (url: string) => {
      state.loadedUrls.push(url);
    },
    loadFile: async (filePath: string, opts?: { hash?: string }) => {
      state.loadedFiles.push({ filePath, hash: opts?.hash });
    },
    on: (event, listener) => {
      emitter.on(event, listener);
    },
    once: (event, listener) => {
      emitter.once(event, listener);
    },
  };

  return { win, state, emitter };
}

describe('orgCardWindowTypes route allowlist & key validation', () => {
  it('allows safe internal routes and appends ?popout=1&cardKey=<key> while stripping spoofed params', () => {
    expect(validateOrgCardRoute('/organization')).toEqual({
      ok: true,
      normalizedRoute: '/organization',
      pathname: '/organization',
    });
    expect(validateOrgCardRoute('#/settings/tools?tab=accounts&popout=0&cardKey=evil')).toEqual({
      ok: true,
      normalizedRoute: '/settings/tools?tab=accounts',
      pathname: '/settings/tools',
    });

    const built = buildOrgCardPopoutHash('/organization?tab=sync', 'life');
    expect(built).toEqual({
      ok: true,
      hashRoute: '/organization?tab=sync&popout=1&cardKey=life',
      normalizedRoute: '/organization?tab=sync',
      cardKey: 'life',
    });
  });

  it('rejects external URLs, dangerous schemes, path traversal, disallowed routes, and invalid cardKeys', () => {
    const unsafeRoutes = [
      '',
      'https://evil.example/organization',
      'http://127.0.0.1:8080/organization',
      '//evil.example/organization',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'file:///C:/Windows/System32/cmd.exe',
      '/organization/../settings/system',
      '/organization/%2e%2e/login',
      '/organization\\..\\secret',
      '/settings/system',
      '/login',
      '/organization?tab=<script>',
      '/organization?tab=javascript:alert(1)',
      '/organization?widget=https://evil.example',
      '/organization\r\nSet-Cookie: a=1',
    ];

    for (const bad of unsafeRoutes) {
      expect(validateOrgCardRoute(bad).ok).toBe(false);
    }

    expect(normalizeOrgCardWindowKey('life_card-1')).toBe('life_card-1');
    expect(normalizeOrgCardWindowKey('../life')).toBeNull();
    expect(normalizeOrgCardWindowKey('')).toBeNull();
    expect(buildOrgCardPopoutHash('/organization', 'bad key!').ok).toBe(false);
  });
});

describe('OrgCardWindowService lifecycle, controls, broadcasts & cleanup', () => {
  let nextId = 1;
  let created: Array<ReturnType<typeof createFakeBrowserWindow>>;
  let mainFake: ReturnType<typeof createFakeBrowserWindow>;
  let beforeQuitHandler: (() => void) | null;
  let persistedBounds: Array<Record<string, OrgCardWindowBounds>>;
  let service: OrgCardWindowService;

  beforeEach(() => {
    nextId = 1;
    created = [];
    beforeQuitHandler = null;
    persistedBounds = [];
    mainFake = createFakeBrowserWindow(999);

    service = new OrgCardWindowService({
      createBrowserWindow: (opts) => {
        const fake = createFakeBrowserWindow(nextId++, opts);
        created.push(fake);
        return fake.win;
      },
      isPackaged: () => false,
      getRendererUrl: () => 'http://127.0.0.1:5173',
      getPreloadPath: () => '/app/out/preload/index.js',
      getFallbackFilePath: () => '/app/out/renderer/index.html',
      getPrimaryWorkArea: () => ({ x: 0, y: 0, width: 1920, height: 1080 }),
      persistBounds: (map) => {
        persistedBounds.push(map);
      },
      registerBeforeQuit: (handler) => {
        beforeQuitHandler = handler;
      },
    });
    service.setMainWindow(mainFake.win);
  });

  it('opens a hardened pop-out BrowserWindow with popout hash, blocks external nav/popups, and broadcasts opened state', async () => {
    const res = await service.openWindow({
      cardKey: 'life',
      route: '/organization?tab=life',
      title: 'Life',
      mode: 'popup',
    });

    expect(res.ok).toBe(true);
    expect(created).toHaveLength(1);
    const { state } = created[0];

    expect(state.options.webPreferences).toMatchObject({
      preload: '/app/out/preload/index.js',
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    });
    expect(state.loadedUrls).toEqual(['http://127.0.0.1:5173#/organization?tab=life&popout=1&cardKey=life']);
    expect(state.windowOpenHandler?.({ url: 'https://evil.example' })).toEqual({ action: 'deny' });

    // Blocks external will-navigate
    const navEvent = { preventDefault: vi.fn() };
    state.wcEmitter.emit('will-navigate', navEvent, 'https://evil.example/phish');
    expect(navEvent.preventDefault).toHaveBeenCalledTimes(1);

    // State broadcast reached main window
    const broadcasts = mainFake.state.sentMessages.filter((m) => m.channel === ORG_CARD_WINDOW_CHANNELS.STATE_CHANGED);
    expect(broadcasts.length).toBeGreaterThanOrEqual(1);
    const lastEvt = broadcasts[broadcasts.length - 1].payload as OrgCardWindowStateEvent;
    expect(lastEvt.type).toBe('opened');
    expect(lastEvt.cardKey).toBe('life');
    expect(lastEvt.windows).toHaveLength(1);
  });

  it('enforces single-instance per cardKey: restores, focuses, and updates route without spawning a second window', async () => {
    await service.openWindow({ cardKey: 'life', route: '/organization?tab=life', mode: 'minimized' });
    expect(created).toHaveLength(1);
    expect(created[0].state.minimized).toBe(true);

    const second = await service.openWindow({
      cardKey: 'life',
      route: '/organization?tab=sync',
      title: 'Life — Sync',
      mode: 'popup',
    });

    expect(second.ok).toBe(true);
    expect(created).toHaveLength(1);
    expect(created[0].state.minimized).toBe(false);
    expect(created[0].state.focused).toBe(true);
    expect(created[0].state.loadedUrls).toEqual([
      'http://127.0.0.1:5173#/organization?tab=life&popout=1&cardKey=life',
      'http://127.0.0.1:5173#/organization?tab=sync&popout=1&cardKey=life',
    ]);
  });

  it('supports minimize, maximize, restore, fullscreen, alwaysOnTop, bounds memory, and dock_to_main', async () => {
    await service.openWindow({ cardKey: 'costs', route: '/costs', mode: 'popup' });
    const fake = created[0];

    // Resize & remember bounds
    fake.state.bounds = { x: 140, y: 120, width: 1320, height: 860 };
    fake.emitter.emit('resized');
    expect(persistedBounds.at(-1)?.costs).toEqual({ x: 140, y: 120, width: 1320, height: 860 });

    // Minimize -> Restore
    let r = await service.performAction('costs', 'minimize');
    expect(r.ok && r.info?.isMinimized).toBe(true);

    r = await service.performAction('costs', 'restore');
    expect(r.ok && r.info?.isMinimized).toBe(false);

    // Toggle fullscreen + maximize exits fullscreen first + alwaysOnTop
    r = await service.performAction('costs', 'toggle_fullscreen');
    expect(r.ok && r.info?.isFullScreen).toBe(true);

    r = await service.performAction('costs', 'maximize');
    expect(r.ok && r.info?.isFullScreen).toBe(false);
    expect(r.ok && r.info?.isMaximized).toBe(true);

    r = await service.performAction('costs', 'toggle_always_on_top');
    expect(r.ok && r.info?.isAlwaysOnTop).toBe(true);

    // Dock to main: focuses main window, sends dockNavigate, broadcasts docked_to_main, closes pop-out
    mainFake.state.minimized = true;
    const dockRes = await service.performAction('costs', 'dock_to_main');
    expect(dockRes).toEqual({ ok: true, info: null });
    expect(fake.state.destroyed).toBe(true);
    expect(mainFake.state.minimized).toBe(false);
    expect(mainFake.state.focused).toBe(true);

    const dockNavMsg = mainFake.state.sentMessages.find((m) => m.channel === ORG_CARD_WINDOW_CHANNELS.DOCK_NAVIGATE);
    expect(dockNavMsg?.payload).toEqual({ cardKey: 'costs', route: '/costs' });

    const dockedState = mainFake.state.sentMessages
      .filter((m) => m.channel === ORG_CARD_WINDOW_CHANNELS.STATE_CHANGED)
      .map((m) => m.payload as OrgCardWindowStateEvent)
      .find((e) => e.type === 'docked_to_main');
    expect(dockedState?.cardKey).toBe('costs');
    expect(dockedState?.windows).toHaveLength(0);

    // Re-opening remembers previous bounds
    await service.openWindow({ cardKey: 'costs', route: '/costs' });
    expect(created[1].state.options).toMatchObject({ x: 140, y: 120, width: 1320, height: 860 });
  });

  it('closes all pop-out windows when mainWindow closes or app quits', async () => {
    await service.openWindow({ cardKey: 'life', route: '/organization' });
    await service.openWindow({ cardKey: 'today', route: '/today' });
    expect(service.listWindows()).toHaveLength(2);

    mainFake.emitter.emit('closed');
    expect(created[0].state.destroyed).toBe(true);
    expect(created[1].state.destroyed).toBe(true);
    expect(service.listWindows()).toHaveLength(0);

    // Also test before-quit hook
    await service.openWindow({ cardKey: 'health', route: '/org-health' });
    expect(service.listWindows()).toHaveLength(1);
    beforeQuitHandler?.();
    expect(created[2].state.destroyed).toBe(true);
    expect(service.listWindows()).toHaveLength(0);
  });

  it('IPC bridge rejects Social Browser partition WebContents and validates routes/actions', async () => {
    ipcHandlers.clear();
    registerOrgCardWindowBridge({
      service,
      isPartitionWebContents: (wcId) => wcId === 777,
    });

    const openHandler = ipcHandlers.get(ORG_CARD_WINDOW_CHANNELS.OPEN)!;
    const actionHandler = ipcHandlers.get(ORG_CARD_WINDOW_CHANNELS.ACTION)!;
    const listHandler = ipcHandlers.get(ORG_CARD_WINDOW_CHANNELS.LIST)!;

    // Partition sender is hard-blocked
    const blocked = (await openHandler({ sender: { id: 777 } }, { cardKey: 'life', route: '/organization' })) as {
      success: boolean;
      error?: string;
    };
    expect(blocked.success).toBe(false);
    expect(blocked.error).toMatch(/unauthorized/i);

    // Host sender succeeds for allowlisted route and fails for external URL
    const unsafe = (await openHandler({ sender: { id: 1 } }, { cardKey: 'evil', route: 'https://evil.example' })) as {
      success: boolean;
    };
    expect(unsafe.success).toBe(false);

    const okOpen = (await openHandler(
      { sender: { id: 1 } },
      { cardKey: 'approvals', route: '/approvals', mode: 'fullscreen' }
    )) as { success: boolean; data?: { cardKey: string; isFullScreen: boolean } };
    expect(okOpen.success).toBe(true);
    expect(okOpen.data?.cardKey).toBe('approvals');
    expect(okOpen.data?.isFullScreen).toBe(true);

    const badAction = (await actionHandler({ sender: { id: 1 } }, { cardKey: 'approvals', action: 'exec_shell' })) as {
      success: boolean;
    };
    expect(badAction.success).toBe(false);

    const listed = (await listHandler({ sender: { id: 1 } })) as { success: boolean; data: unknown[] };
    expect(listed.success).toBe(true);
    expect(listed.data).toHaveLength(1);
  });

  it('registers each pop-out BrowserWindow with the main ipcBridge adapter and disposes it on close', async () => {
    const disposeSpy = vi.fn();
    const registerSpy = vi.fn().mockReturnValue(disposeSpy);
    const adapterCreated: Array<ReturnType<typeof createFakeBrowserWindow>> = [];

    const adapterService = new OrgCardWindowService({
      createBrowserWindow: (opts) => {
        const fake = createFakeBrowserWindow(50 + adapterCreated.length, opts);
        adapterCreated.push(fake);
        return fake.win;
      },
      isPackaged: () => false,
      getRendererUrl: () => 'http://127.0.0.1:5173',
      registerBeforeQuit: () => undefined,
      registerMainAdapterWindow: registerSpy,
    });

    const opened = await adapterService.openWindow({ cardKey: 'life', route: '/organization' });
    expect(opened.ok).toBe(true);
    expect(registerSpy).toHaveBeenCalledTimes(1);
    expect(registerSpy).toHaveBeenCalledWith(adapterCreated[0].win);
    expect(disposeSpy).not.toHaveBeenCalled();

    // Closing the pop-out window runs the adapter disposer cleanly
    await adapterService.performAction('life', 'close');
    expect(disposeSpy).toHaveBeenCalledTimes(1);
  });
});
