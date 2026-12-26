/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import path from 'node:path';
import type { BrowserWindow, BrowserWindowConstructorOptions } from 'electron';
import {
  buildOrgCardPopoutHash,
  normalizeOrgCardWindowKey,
  ORG_CARD_WINDOW_CHANNELS,
  type OpenOrgCardWindowInput,
  type OrgCardWindowAction,
  type OrgCardWindowBounds,
  type OrgCardWindowDockNavigatePayload,
  type OrgCardWindowInfo,
  type OrgCardWindowMode,
  type OrgCardWindowStateEvent,
} from '@/common/lifeos/orgCardWindowTypes';
import { createLogger } from '@/common/utils/logger';

const logger = createLogger('orgCardWindowService');

const DEFAULT_POPOUT_WIDTH = 1200;
const DEFAULT_POPOUT_HEIGHT = 800;
const MIN_POPOUT_WIDTH = 520;
const MIN_POPOUT_HEIGHT = 420;
const MAX_POPOUT_WIDTH = 3840;
const MAX_POPOUT_HEIGHT = 2160;

export type OrgCardBrowserWindowLike = {
  id: number;
  webContents: {
    id: number;
    isDestroyed: () => boolean;
    send: (channel: string, payload: unknown) => void;
    setWindowOpenHandler?: (handler: (details: { url: string }) => { action: 'deny' | 'allow' }) => void;
    on?: (event: string, listener: (...args: unknown[]) => void) => void;
    once?: (event: string, listener: (...args: unknown[]) => void) => void;
  };
  isDestroyed: () => boolean;
  isVisible?: () => boolean;
  isMinimized: () => boolean;
  isMaximized: () => boolean;
  isFullScreen: () => boolean;
  isAlwaysOnTop: () => boolean;
  isFocused: () => boolean;
  getBounds: () => OrgCardWindowBounds;
  getNormalBounds?: () => OrgCardWindowBounds;
  show: () => void;
  showInactive?: () => void;
  focus: () => void;
  moveTop?: () => void;
  minimize: () => void;
  maximize: () => void;
  unmaximize: () => void;
  restore: () => void;
  setFullScreen: (flag: boolean) => void;
  setAlwaysOnTop: (flag: boolean) => void;
  setTitle?: (title: string) => void;
  close: () => void;
  loadURL: (url: string) => Promise<void>;
  loadFile: (filePath: string, options?: { hash?: string }) => Promise<void>;
  on: (event: string, listener: (...args: unknown[]) => void) => void;
  once: (event: string, listener: (...args: unknown[]) => void) => void;
};

type ManagedPopoutEntry = {
  cardKey: string;
  route: string;
  hashRoute: string;
  title: string;
  win: OrgCardBrowserWindowLike;
  dockingToMain: boolean;
  disposeMainAdapter?: (() => void) | null;
};

export type OrgCardWindowServiceDeps = {
  createBrowserWindow?: (options: BrowserWindowConstructorOptions) => OrgCardBrowserWindowLike;
  isPackaged?: () => boolean;
  getRendererUrl?: () => string | undefined;
  getPreloadPath?: () => string;
  getFallbackFilePath?: () => string;
  getPrimaryWorkArea?: () => OrgCardWindowBounds | null;
  persistBounds?: (boundsMap: Record<string, OrgCardWindowBounds>) => void | Promise<unknown>;
  initialBoundsMap?: Record<string, OrgCardWindowBounds>;
  registerBeforeQuit?: (handler: () => void) => void;
  detachSocialBrowserHost?: (win: BrowserWindow) => void;
  registerMainAdapterWindow?: (win: BrowserWindow) => (() => void) | void | Promise<(() => void) | void>;
};

function clampDimension(value: number | undefined, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function defaultCreateBrowserWindow(options: BrowserWindowConstructorOptions): OrgCardBrowserWindowLike {
  // Lazy require keeps unit tests runnable outside Electron runtime
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const electron = require('electron') as {
    BrowserWindow: new (opts: BrowserWindowConstructorOptions) => BrowserWindow;
  };
  return new electron.BrowserWindow(options) as unknown as OrgCardBrowserWindowLike;
}

function defaultIsPackaged(): boolean {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as { app?: { isPackaged?: boolean } };
    return Boolean(electron.app?.isPackaged);
  } catch {
    return false;
  }
}

function defaultGetPrimaryWorkArea(): OrgCardWindowBounds | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as {
      screen?: { getPrimaryDisplay?: () => { workArea: OrgCardWindowBounds } };
    };
    return electron.screen?.getPrimaryDisplay?.()?.workArea ?? null;
  } catch {
    return null;
  }
}

function defaultRegisterBeforeQuit(handler: () => void): void {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as { app?: { once?: (ev: string, cb: () => void) => void } };
    electron.app?.once?.('before-quit', handler);
  } catch {
    // Safe no-op in non-Electron test environments
  }
}

function defaultDetachSocialBrowserHost(win: BrowserWindow): void {
  try {
    // Lazy import to avoid circular module init between lifeos and socialBrowser
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const socialMod = require('../socialBrowser') as {
      detachSocialBrowserHostWindow?: (host: BrowserWindow) => void;
    };
    socialMod.detachSocialBrowserHostWindow?.(win);
  } catch {
    // Safe no-op in unit tests without Electron/socialBrowser runtime
  }
}

async function defaultRegisterMainAdapterWindow(win: BrowserWindow): Promise<(() => void) | undefined> {
  try {
    const adapterMod = await import('@/common/adapter/main');
    if (typeof adapterMod.initMainAdapterWithWindow === 'function') {
      return adapterMod.initMainAdapterWithWindow(win);
    }
  } catch {
    // Safe no-op in unit tests without full Electron ipcMain adapter
  }
  return undefined;
}

function bringWindowToForeground(win: OrgCardBrowserWindowLike): void {
  if (win.isDestroyed()) return;
  if (win.isMinimized()) {
    win.restore();
  }
  win.show();
  if (process.platform === 'win32') {
    const wasAlwaysOnTop = win.isAlwaysOnTop();
    if (!wasAlwaysOnTop) {
      win.setAlwaysOnTop(true);
    }
    win.moveTop?.();
    win.focus();
    if (!wasAlwaysOnTop) {
      win.setAlwaysOnTop(false);
    }
    return;
  }
  win.focus();
}

function toWindowInfo(entry: ManagedPopoutEntry): OrgCardWindowInfo {
  const win = entry.win;
  const bounds = win.getBounds();
  return {
    cardKey: entry.cardKey,
    route: entry.route,
    title: entry.title,
    isMinimized: win.isMinimized(),
    isMaximized: win.isMaximized(),
    isFullScreen: win.isFullScreen(),
    isAlwaysOnTop: win.isAlwaysOnTop(),
    isFocused: win.isFocused(),
    bounds: {
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.round(bounds.width),
      height: Math.round(bounds.height),
    },
  };
}

/**
 * Main-process manager for dedicated pop-out Organization card `BrowserWindow`s.
 *
 * Security & lifecycle invariants:
 * - Strict internal hash-route allowlist (`buildOrgCardPopoutHash`); rejects external URLs and URI schemes.
 * - Matches main window hardened `webPreferences` (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`).
 * - Single-instance per `cardKey` (restores/focuses and updates route if already open).
 * - Broadcasts open/update/close/docked state changes to both the main window and all open pop-out windows.
 * - Cleans up all child pop-out windows when the main window closes or the app quits.
 */
export class OrgCardWindowService {
  private readonly entries = new Map<string, ManagedPopoutEntry>();
  private readonly boundsByCardKey = new Map<string, OrgCardWindowBounds>();
  private mainWindow: OrgCardBrowserWindowLike | null = null;
  private quitHookInstalled = false;

  private readonly createBrowserWindow: (options: BrowserWindowConstructorOptions) => OrgCardBrowserWindowLike;
  private readonly isPackaged: () => boolean;
  private readonly getRendererUrl: () => string | undefined;
  private readonly getPreloadPath: () => string;
  private readonly getFallbackFilePath: () => string;
  private readonly getPrimaryWorkArea: () => OrgCardWindowBounds | null;
  private readonly persistBounds?: (boundsMap: Record<string, OrgCardWindowBounds>) => void | Promise<unknown>;
  private readonly registerBeforeQuit: (handler: () => void) => void;
  private readonly detachSocialBrowserHost: (win: BrowserWindow) => void;
  private readonly registerMainAdapterWindow: (
    win: BrowserWindow
  ) => (() => void) | void | Promise<(() => void) | void>;

  constructor(deps?: OrgCardWindowServiceDeps) {
    this.createBrowserWindow = deps?.createBrowserWindow ?? defaultCreateBrowserWindow;
    this.isPackaged = deps?.isPackaged ?? defaultIsPackaged;
    this.getRendererUrl = deps?.getRendererUrl ?? (() => process.env['ELECTRON_RENDERER_URL']);
    this.getPreloadPath = deps?.getPreloadPath ?? (() => path.join(__dirname, '../preload/index.js'));
    this.getFallbackFilePath = deps?.getFallbackFilePath ?? (() => path.join(__dirname, '../renderer/index.html'));
    this.getPrimaryWorkArea = deps?.getPrimaryWorkArea ?? defaultGetPrimaryWorkArea;
    this.persistBounds = deps?.persistBounds;
    this.registerBeforeQuit = deps?.registerBeforeQuit ?? defaultRegisterBeforeQuit;
    this.detachSocialBrowserHost = deps?.detachSocialBrowserHost ?? defaultDetachSocialBrowserHost;
    this.registerMainAdapterWindow = deps?.registerMainAdapterWindow ?? defaultRegisterMainAdapterWindow;

    if (deps?.initialBoundsMap) {
      for (const [k, b] of Object.entries(deps.initialBoundsMap)) {
        const cleanKey = normalizeOrgCardWindowKey(k);
        if (cleanKey && b && Number.isFinite(b.width) && Number.isFinite(b.height)) {
          this.boundsByCardKey.set(cleanKey, { ...b });
        }
      }
    }
  }

  public setMainWindow(window: BrowserWindow | OrgCardBrowserWindowLike | null): void {
    this.mainWindow = (window as OrgCardBrowserWindowLike | null) ?? null;
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      const boundWin = this.mainWindow;
      boundWin.once('closed', () => {
        if (this.mainWindow === boundWin) {
          this.mainWindow = null;
        }
        this.closeAll();
      });
    }
    this.ensureQuitHook();
  }

  private ensureQuitHook(): void {
    if (this.quitHookInstalled) return;
    this.quitHookInstalled = true;
    this.registerBeforeQuit(() => {
      this.closeAll();
    });
  }

  public getBrowserWindow(cardKey: string): BrowserWindow | null {
    const cleanKey = normalizeOrgCardWindowKey(cardKey);
    if (!cleanKey) return null;
    const entry = this.entries.get(cleanKey);
    if (!entry || entry.win.isDestroyed()) return null;
    return entry.win as unknown as BrowserWindow;
  }

  public isPopoutWebContents(webContentsId: number): boolean {
    for (const entry of this.entries.values()) {
      if (!entry.win.isDestroyed() && entry.win.webContents.id === webContentsId) {
        return true;
      }
    }
    return false;
  }

  public getCardKeyForWebContents(webContentsId: number): string | null {
    for (const entry of this.entries.values()) {
      if (!entry.win.isDestroyed() && entry.win.webContents.id === webContentsId) {
        return entry.cardKey;
      }
    }
    return null;
  }

  public listWindows(): OrgCardWindowInfo[] {
    const result: OrgCardWindowInfo[] = [];
    for (const [key, entry] of this.entries.entries()) {
      if (entry.win.isDestroyed()) {
        this.entries.delete(key);
        continue;
      }
      result.push(toWindowInfo(entry));
    }
    return result;
  }

  public getWindowInfo(cardKey: string): OrgCardWindowInfo | null {
    const cleanKey = normalizeOrgCardWindowKey(cardKey);
    if (!cleanKey) return null;
    const entry = this.entries.get(cleanKey);
    if (!entry || entry.win.isDestroyed()) {
      this.entries.delete(cleanKey);
      return null;
    }
    return toWindowInfo(entry);
  }

  public async openWindow(
    input: OpenOrgCardWindowInput
  ): Promise<{ ok: true; info: OrgCardWindowInfo } | { ok: false; error: string }> {
    const built = buildOrgCardPopoutHash(input.route, input.cardKey);
    if ('error' in built) {
      return { ok: false, error: built.error };
    }

    const { cardKey, normalizedRoute, hashRoute } = built;
    const title = input.title?.trim() || `AionUi — ${cardKey}`;
    const mode: OrgCardWindowMode = input.mode ?? 'popup';

    // Single-instance per cardKey: restore, focus, and update route if changed
    const existing = this.entries.get(cardKey);
    if (existing && !existing.win.isDestroyed()) {
      existing.title = title;
      existing.win.setTitle?.(title);

      if (existing.hashRoute !== hashRoute) {
        existing.route = normalizedRoute;
        existing.hashRoute = hashRoute;
        await this.loadHashRoute(existing.win, hashRoute);
      }

      this.applyMode(existing.win, mode);
      const info = toWindowInfo(existing);
      this.broadcastState({ type: 'updated', cardKey, window: info, route: normalizedRoute });
      return { ok: true, info };
    }

    this.entries.delete(cardKey);
    this.ensureQuitHook();

    const initialBounds = this.resolveInitialBounds(cardKey, input.width, input.height);
    const options: BrowserWindowConstructorOptions = {
      width: initialBounds.width,
      height: initialBounds.height,
      ...(Number.isFinite(initialBounds.x) && Number.isFinite(initialBounds.y)
        ? { x: initialBounds.x, y: initialBounds.y }
        : { center: true }),
      minWidth: MIN_POPOUT_WIDTH,
      minHeight: MIN_POPOUT_HEIGHT,
      title,
      show: false,
      backgroundColor: '#ffffff',
      autoHideMenuBar: true,
      ...(process.platform === 'darwin'
        ? {
            titleBarStyle: 'hidden' as const,
            trafficLightPosition: { x: 10, y: 13 },
          }
        : { frame: false }),
      webPreferences: {
        preload: this.getPreloadPath(),
        webviewTag: true,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
      },
    };

    const win = this.createBrowserWindow(options);
    let disposeMainAdapter: (() => void) | null = null;
    try {
      const maybeDispose = await this.registerMainAdapterWindow(win as unknown as BrowserWindow);
      if (typeof maybeDispose === 'function') {
        disposeMainAdapter = maybeDispose;
      }
    } catch (err) {
      logger.warn(`[OrgCardWindow] Failed registering main adapter for "${cardKey}":`, err);
    }

    if (win.isDestroyed()) {
      try {
        disposeMainAdapter?.();
      } catch {
        // Ignore teardown error if window closed mid-initialization
      }
      return { ok: false, error: `Pop-out window "${cardKey}" closed before initialization completed.` };
    }

    const entry: ManagedPopoutEntry = {
      cardKey,
      route: normalizedRoute,
      hashRoute,
      title,
      win,
      dockingToMain: false,
      disposeMainAdapter,
    };
    this.entries.set(cardKey, entry);

    // Harden pop-out window against external popups or unexpected navigation
    win.webContents.setWindowOpenHandler?.(() => ({ action: 'deny' }));
    win.webContents.on?.('will-navigate', (...args: unknown[]) => {
      const event = args[0] as { preventDefault?: () => void } | undefined;
      const targetUrl = typeof args[1] === 'string' ? args[1] : '';
      if (!this.isAllowedWindowNavigationUrl(targetUrl)) {
        event?.preventDefault?.();
        logger.warn(`[OrgCardWindow] Blocked unexpected navigation in "${cardKey}": ${targetUrl.slice(0, 120)}`);
      }
    });

    this.attachWindowLifecycleListeners(entry);

    const revealOnReady = (): void => {
      if (win.isDestroyed()) return;
      this.applyMode(win, mode);
    };
    win.once('ready-to-show', revealOnReady);
    win.webContents.once?.('did-finish-load', () => {
      if (!win.isDestroyed() && mode !== 'minimized' && win.isVisible && !win.isVisible()) {
        revealOnReady();
      }
    });

    await this.loadHashRoute(win, hashRoute);

    // Ensure requested initial mode is reflected synchronously for environments without ready-to-show (e.g., tests)
    if (mode === 'fullscreen' && !win.isFullScreen()) {
      this.applyMode(win, mode);
    } else if (mode === 'minimized' && !win.isMinimized()) {
      this.applyMode(win, mode);
    }

    const info = toWindowInfo(entry);
    this.broadcastState({ type: 'opened', cardKey, window: info, route: normalizedRoute });
    return { ok: true, info };
  }

  public async performAction(
    rawCardKey: string,
    action: OrgCardWindowAction
  ): Promise<{ ok: true; info: OrgCardWindowInfo | null } | { ok: false; error: string }> {
    const cardKey = normalizeOrgCardWindowKey(rawCardKey);
    if (!cardKey) {
      return { ok: false, error: 'Invalid cardKey.' };
    }
    const entry = this.entries.get(cardKey);
    if (!entry || entry.win.isDestroyed()) {
      this.entries.delete(cardKey);
      return { ok: false, error: `Pop-out window "${cardKey}" is not open.` };
    }

    const { win } = entry;

    switch (action) {
      case 'minimize':
        win.minimize();
        break;
      case 'maximize':
        if (win.isFullScreen()) win.setFullScreen(false);
        if (win.isMinimized()) win.restore();
        win.show();
        win.maximize();
        break;
      case 'restore':
        if (win.isFullScreen()) win.setFullScreen(false);
        if (win.isMinimized()) win.restore();
        else if (win.isMaximized()) win.unmaximize();
        bringWindowToForeground(win);
        break;
      case 'fullscreen':
        if (win.isMinimized()) win.restore();
        win.show();
        win.setFullScreen(true);
        break;
      case 'exit_fullscreen':
        win.setFullScreen(false);
        break;
      case 'toggle_fullscreen':
        if (win.isMinimized()) win.restore();
        win.show();
        win.setFullScreen(!win.isFullScreen());
        break;
      case 'toggle_always_on_top':
        win.setAlwaysOnTop(!win.isAlwaysOnTop());
        break;
      case 'focus':
        bringWindowToForeground(win);
        break;
      case 'close':
        win.close();
        return { ok: true, info: null };
      case 'dock_to_main': {
        entry.dockingToMain = true;
        const dockPayload: OrgCardWindowDockNavigatePayload = {
          cardKey: entry.cardKey,
          route: entry.route,
        };
        if (this.mainWindow && !this.mainWindow.isDestroyed()) {
          bringWindowToForeground(this.mainWindow);
          if (!this.mainWindow.webContents.isDestroyed()) {
            this.mainWindow.webContents.send(ORG_CARD_WINDOW_CHANNELS.DOCK_NAVIGATE, dockPayload);
          }
        }
        this.rememberBounds(entry);
        this.entries.delete(cardKey);
        this.broadcastState({
          type: 'docked_to_main',
          cardKey,
          window: null,
          route: entry.route,
        });
        if (!win.isDestroyed()) {
          win.close();
        }
        return { ok: true, info: null };
      }
      default:
        return { ok: false, error: `Unsupported window action: ${String(action)}` };
    }

    if (win.isDestroyed()) {
      return { ok: true, info: null };
    }
    const info = toWindowInfo(entry);
    this.broadcastState({ type: 'updated', cardKey, window: info, route: entry.route });
    return { ok: true, info };
  }

  public closeAll(): void {
    const snapshot = Array.from(this.entries.values());
    this.entries.clear();
    for (const entry of snapshot) {
      try {
        if (!entry.win.isDestroyed()) {
          this.rememberBounds(entry);
          entry.win.close();
        }
      } catch (err) {
        logger.warn(`[OrgCardWindow] Failed closing pop-out "${entry.cardKey}":`, err);
      }
    }
  }

  private applyMode(win: OrgCardBrowserWindowLike, mode: OrgCardWindowMode): void {
    if (win.isDestroyed()) return;
    if (mode === 'minimized') {
      if (typeof win.showInactive === 'function') {
        win.showInactive();
      } else {
        win.show();
      }
      win.minimize();
      return;
    }
    if (mode === 'fullscreen') {
      bringWindowToForeground(win);
      win.setFullScreen(true);
      return;
    }
    bringWindowToForeground(win);
  }

  private async loadHashRoute(win: OrgCardBrowserWindowLike, hashRoute: string): Promise<void> {
    const rendererUrl = this.getRendererUrl();
    const fallbackFile = this.getFallbackFilePath();

    if (!this.isPackaged() && rendererUrl) {
      const base = rendererUrl.split('#')[0];
      try {
        await win.loadURL(`${base}#${hashRoute}`);
        return;
      } catch (err) {
        logger.warn('[OrgCardWindow] loadURL failed, falling back to loadFile:', err);
      }
    }

    await win.loadFile(fallbackFile, { hash: hashRoute });
  }

  private isAllowedWindowNavigationUrl(url: string): boolean {
    if (!url) return false;
    const rendererUrl = this.getRendererUrl();
    if (!this.isPackaged() && rendererUrl) {
      try {
        const expectedOrigin = new URL(rendererUrl).origin;
        const targetOrigin = new URL(url).origin;
        if (targetOrigin === expectedOrigin) return true;
      } catch {
        // fall through
      }
    }
    return url.startsWith('file://') && url.includes('index.html');
  }

  private resolveInitialBounds(cardKey: string, reqWidth?: number, reqHeight?: number): OrgCardWindowBounds {
    const saved = this.boundsByCardKey.get(cardKey);
    if (saved && !reqWidth && !reqHeight) {
      return { ...saved };
    }

    const width = clampDimension(reqWidth ?? saved?.width, DEFAULT_POPOUT_WIDTH, MIN_POPOUT_WIDTH, MAX_POPOUT_WIDTH);
    const height = clampDimension(
      reqHeight ?? saved?.height,
      DEFAULT_POPOUT_HEIGHT,
      MIN_POPOUT_HEIGHT,
      MAX_POPOUT_HEIGHT
    );
    const workArea = this.getPrimaryWorkArea();
    if (workArea) {
      const clampedW = Math.min(width, Math.max(MIN_POPOUT_WIDTH, workArea.width - 40));
      const clampedH = Math.min(height, Math.max(MIN_POPOUT_HEIGHT, workArea.height - 40));
      const x = Math.round(workArea.x + (workArea.width - clampedW) / 2);
      const y = Math.round(workArea.y + (workArea.height - clampedH) / 2);
      return { x, y, width: clampedW, height: clampedH };
    }

    return {
      x: saved?.x ?? Number.NaN,
      y: saved?.y ?? Number.NaN,
      width,
      height,
    };
  }

  private rememberBounds(entry: ManagedPopoutEntry): void {
    const { win } = entry;
    if (win.isDestroyed() || win.isMinimized() || win.isMaximized() || win.isFullScreen()) {
      return;
    }
    const raw = typeof win.getNormalBounds === 'function' ? win.getNormalBounds() : win.getBounds();
    if (raw.width < MIN_POPOUT_WIDTH || raw.height < MIN_POPOUT_HEIGHT) return;
    this.boundsByCardKey.set(entry.cardKey, {
      x: Math.round(raw.x),
      y: Math.round(raw.y),
      width: Math.round(raw.width),
      height: Math.round(raw.height),
    });
    if (this.persistBounds) {
      const record: Record<string, OrgCardWindowBounds> = {};
      for (const [k, v] of this.boundsByCardKey.entries()) {
        record[k] = v;
      }
      Promise.resolve(this.persistBounds(record)).catch((err) => {
        logger.warn('[OrgCardWindow] Failed persisting pop-out bounds:', err);
      });
    }
  }

  private attachWindowLifecycleListeners(entry: ManagedPopoutEntry): void {
    const { win, cardKey } = entry;
    const emitUpdated = (): void => {
      if (win.isDestroyed() || entry.dockingToMain) return;
      this.broadcastState({
        type: 'updated',
        cardKey,
        window: toWindowInfo(entry),
        route: entry.route,
      });
    };

    const onBoundsChanged = (): void => {
      this.rememberBounds(entry);
    };

    win.on('minimize', emitUpdated);
    win.on('restore', emitUpdated);
    win.on('maximize', emitUpdated);
    win.on('unmaximize', emitUpdated);
    win.on('enter-full-screen', emitUpdated);
    win.on('leave-full-screen', emitUpdated);
    win.on('focus', emitUpdated);
    win.on('blur', emitUpdated);
    win.on('moved', onBoundsChanged);
    win.on('resized', onBoundsChanged);

    win.once('closed', () => {
      try {
        entry.disposeMainAdapter?.();
        entry.disposeMainAdapter = null;
      } catch {
        // Ignore adapter teardown errors
      }
      try {
        this.detachSocialBrowserHost(win as unknown as BrowserWindow);
      } catch {
        // Ignore teardown errors
      }
      const wasDocking = entry.dockingToMain;
      if (this.entries.get(cardKey) === entry) {
        this.entries.delete(cardKey);
      }
      if (!wasDocking) {
        this.broadcastState({
          type: 'closed',
          cardKey,
          window: null,
          route: entry.route,
        });
      }
    });
  }

  private broadcastState(event: Omit<OrgCardWindowStateEvent, 'windows'>): void {
    const payload: OrgCardWindowStateEvent = {
      ...event,
      windows: this.listWindows(),
    };

    const targets = new Set<OrgCardBrowserWindowLike>();
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      targets.add(this.mainWindow);
    }
    for (const entry of this.entries.values()) {
      if (!entry.win.isDestroyed()) {
        targets.add(entry.win);
      }
    }

    for (const target of targets) {
      try {
        if (!target.webContents.isDestroyed()) {
          target.webContents.send(ORG_CARD_WINDOW_CHANNELS.STATE_CHANGED, payload);
        }
      } catch (err) {
        logger.warn('[OrgCardWindow] Failed broadcasting stateChanged:', err);
      }
    }
  }
}

function resolveDefaultBoundsFilePath(): string | null {
  try {
    // Lazy require avoids Electron app dependency in isolated unit tests
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const utils = require('../../utils') as { getDataPath?: () => string };
    const dataPath = utils.getDataPath?.();
    if (!dataPath) return null;
    return path.join(dataPath, 'org-card-window-bounds.json');
  } catch {
    return null;
  }
}

function loadPersistedBoundsFromDisk(filePath: string | null): Record<string, OrgCardWindowBounds> | undefined {
  if (!filePath) return undefined;
  try {
    if (!fs.existsSync(filePath)) return undefined;
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
    return parsed as Record<string, OrgCardWindowBounds>;
  } catch {
    return undefined;
  }
}

function savePersistedBoundsToDisk(filePath: string | null, boundsMap: Record<string, OrgCardWindowBounds>): void {
  if (!filePath) return;
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(boundsMap, null, 2), 'utf8');
    fs.renameSync(tmp, filePath);
  } catch (err) {
    logger.warn('[OrgCardWindow] Failed saving pop-out bounds to disk:', err);
  }
}

let orgCardWindowServiceInstance: OrgCardWindowService | null = null;

export function getOrgCardWindowService(): OrgCardWindowService {
  if (!orgCardWindowServiceInstance) {
    const boundsFile = resolveDefaultBoundsFilePath();
    orgCardWindowServiceInstance = new OrgCardWindowService({
      initialBoundsMap: loadPersistedBoundsFromDisk(boundsFile),
      persistBounds: (map) => savePersistedBoundsToDisk(boundsFile, map),
    });
  }
  return orgCardWindowServiceInstance;
}

export function setOrgCardWindowMainWindow(window: BrowserWindow | null): void {
  getOrgCardWindowService().setMainWindow(window);
}

export function closeAllOrgCardWindows(): void {
  orgCardWindowServiceInstance?.closeAll();
}

export function __resetOrgCardWindowServiceForTests(instance?: OrgCardWindowService | null): void {
  orgCardWindowServiceInstance?.closeAll();
  orgCardWindowServiceInstance = instance ?? null;
}
