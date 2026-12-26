/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SOCIAL_BROWSER_CHANNELS, SOCIAL_PARTITION_NOTIFICATION_CHANNEL } from '@/common/socialBrowser';
import {
  InMemorySocialInboxSink,
  InMemorySocialTriageStore,
  MemorySocialBrowserStorage,
  SocialBrowserManager,
  type SocialElectronAdapter,
  type SocialWebContentsViewLike,
} from '@process/services/socialBrowser';

const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
const handlers = new Map<string, (...args: unknown[]) => Promise<unknown> | unknown>();
const windowByWebContentsId = new Map<number, unknown>();

vi.mock('electron', () => ({
  BrowserWindow: {
    getAllWindows: () => [],
    fromWebContents: (sender: { id?: number } | null | undefined) =>
      typeof sender?.id === 'number' ? (windowByWebContentsId.get(sender.id) ?? null) : null,
  },
  ipcMain: {
    on: vi.fn((channel: string, cb: (...args: unknown[]) => void) => {
      const list = listeners.get(channel) ?? [];
      list.push(cb);
      listeners.set(channel, list);
    }),
    removeAllListeners: vi.fn((channel: string) => {
      listeners.delete(channel);
    }),
    handle: vi.fn((channel: string, cb: (...args: unknown[]) => Promise<unknown> | unknown) => {
      handlers.set(channel, cb);
    }),
    removeHandler: vi.fn((channel: string) => {
      handlers.delete(channel);
    }),
  },
}));

import { registerSocialBrowserBridge } from '@process/bridge/socialBrowserBridge';

function createMockHostWindow(id: number) {
  let destroyed = false;
  const eventHandlers = new Map<string, Array<(...args: unknown[]) => void>>();
  const attached = new Set<SocialWebContentsViewLike>();

  const win = {
    id,
    isDestroyed: () => destroyed,
    contentView: {
      addChildView: vi.fn((view: SocialWebContentsViewLike) => {
        attached.add(view);
      }),
      removeChildView: vi.fn((view: SocialWebContentsViewLike) => {
        attached.delete(view);
      }),
    },
    once: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
      const list = eventHandlers.get(event) ?? [];
      list.push(cb);
      eventHandlers.set(event, list);
    }),
    emit: (event: string) => {
      const list = eventHandlers.get(event) ?? [];
      eventHandlers.delete(event);
      for (const cb of list) cb();
    },
    markDestroyed: () => {
      destroyed = true;
    },
    getAttachedViews: () => Array.from(attached),
  };
  return win;
}

function createManagerWithFakeView() {
  let currentUrl = 'https://web.whatsapp.com/';
  const wcId = 777;
  const mainWindow = createMockHostWindow(1);
  const closeSpy = vi.fn();
  const reloadSpy = vi.fn();
  let createViewCount = 0;

  const adapter: SocialElectronAdapter = {
    getMainWindow: () => mainWindow,
    getSessionFromPartition: () => ({
      setPermissionRequestHandler: vi.fn(),
      setPermissionCheckHandler: vi.fn(),
    }),
    createWebContentsView: (): SocialWebContentsViewLike => {
      createViewCount += 1;
      return {
        webContents: {
          id: wcId,
          isDestroyed: () => false,
          getURL: () => currentUrl,
          getTitle: () => 'WhatsApp',
          loadURL: vi.fn(async (u: string) => {
            currentUrl = u;
          }),
          reload: reloadSpy,
          close: closeSpy,
          executeJavaScript: vi.fn(async (code: string) => {
            if (code.includes('headerSelectors')) {
              return {
                url: currentUrl,
                pageTitle: 'WhatsApp',
                headerTitle: 'Alice',
                composerFound: true,
                bodySample: 'Chat with Alice',
              };
            }
            return { sent: true };
          }) as <T = unknown>(code: string) => Promise<T>,
          on: vi.fn(),
        },
        setBounds: vi.fn(),
        setVisible: vi.fn(),
      };
    },
    openExternalUrl: vi.fn(async () => {}),
    resolvePreloadPath: () => '/mock/socialBrowserPreload.js',
  };

  const inboxSink = new InMemorySocialInboxSink();
  const triageStore = new InMemorySocialTriageStore();
  const manager = new SocialBrowserManager({
    storage: new MemorySocialBrowserStorage(),
    electronAdapter: adapter,
    inboxSink,
    triageStore,
  });

  return {
    manager,
    mainWindow,
    inboxSink,
    triageStore,
    wcId,
    closeSpy,
    reloadSpy,
    getCreateViewCount: () => createViewCount,
    setUrl: (u: string) => {
      currentUrl = u;
    },
  };
}

describe('socialBrowserBridge IPC security', () => {
  beforeEach(() => {
    listeners.clear();
    handlers.clear();
    windowByWebContentsId.clear();
  });

  it('rejects host control IPC calls originating from a social partition WebContents', async () => {
    const { manager, wcId } = createManagerWithFakeView();
    const wa = manager.addAccount({ provider: 'whatsapp', label: 'Personal WA' });
    registerSocialBrowserBridge(manager);

    const recordConsentHandler = handlers.get(SOCIAL_BROWSER_CHANNELS.RECORD_CONSENT)!;
    const fromPartition = await recordConsentHandler({ sender: { id: wcId } }, { accountId: wa.id, accepted: true });
    expect(fromPartition).toEqual({
      ok: false,
      error: 'Social partition webContents cannot invoke host control channels',
    });

    // Main app window (different webContents id) succeeds
    const fromHost = await recordConsentHandler({ sender: { id: 1 } }, { accountId: wa.id, accepted: true });
    expect(fromHost).toMatchObject({ ok: true });
  });

  it('forces isAutoStockReply: false on EXECUTE_APPROVED_SEND IPC channel', async () => {
    const { manager } = createManagerWithFakeView();
    const wa = manager.addAccount({ provider: 'whatsapp', label: 'Personal WA' });
    await manager.recordBanRiskConsent({ accountId: wa.id, accepted: true });
    await manager.updateAccountSendPolicy({ accountId: wa.id, sendMode: 'approved_send' });
    registerSocialBrowserBridge(manager);

    const executeSendHandler = handlers.get(SOCIAL_BROWSER_CHANNELS.EXECUTE_APPROVED_SEND)!;
    const res = (await executeSendHandler(
      { sender: { id: 1 } },
      {
        accountId: wa.id,
        approvalId: 'appr_1',
        intendedRecipient: 'Alice',
        text: 'Hello Alice',
        isAutoStockReply: true,
      }
    )) as { ok: boolean; data?: { mode: string; status: string } };

    expect(res.ok).toBe(true);
    expect(res.data).toMatchObject({ mode: 'approved_send', status: 'sent' });
  });

  it('uses authoritative sender.getURL() for partition notification capture (ignores spoofed payload.url)', async () => {
    const { manager, inboxSink, wcId, setUrl } = createManagerWithFakeView();
    manager.addAccount({ provider: 'whatsapp', label: 'Personal WA' });
    registerSocialBrowserBridge(manager);

    const notifListener = listeners.get(SOCIAL_PARTITION_NOTIFICATION_CHANNEL)![0];

    // Navigate partition to disallowed domain while IPC payload spoofs web.whatsapp.com
    setUrl('https://phishing.example.com/');
    notifListener(
      { sender: { id: wcId, getURL: () => 'https://phishing.example.com/' } },
      {
        title: 'Spoofed',
        body: 'Should be rejected',
        timestamp: 1_700_000_000_000,
        url: 'https://web.whatsapp.com/',
      }
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(inboxSink.events).toHaveLength(0);

    // Valid origin succeeds
    setUrl('https://web.whatsapp.com/');
    notifListener(
      { sender: { id: wcId, getURL: () => 'https://web.whatsapp.com/' } },
      {
        title: 'Mom',
        body: 'Dinner at 7',
        timestamp: 1_700_000_010_000,
        url: 'https://ignored.example.com/',
      }
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(inboxSink.events).toHaveLength(1);
    expect(inboxSink.events[0].title).toBe('Mom');
  });

  it('moves WebContentsView cleanly from mainWindow -> popoutWindow -> detach on close while background notifications continue', async () => {
    const { manager, mainWindow, inboxSink, wcId, closeSpy, reloadSpy, getCreateViewCount } =
      createManagerWithFakeView();
    const popoutWindow = createMockHostWindow(2);
    windowByWebContentsId.set(1, mainWindow);
    windowByWebContentsId.set(2, popoutWindow);

    const wa = manager.addAccount({ provider: 'whatsapp', label: 'Personal WA' });
    registerSocialBrowserBridge(manager);

    const setVisibleHandler = handlers.get(SOCIAL_BROWSER_CHANNELS.SET_VISIBLE)!;
    const setBoundsHandler = handlers.get(SOCIAL_BROWSER_CHANNELS.SET_BOUNDS)!;
    const selectAccountHandler = handlers.get(SOCIAL_BROWSER_CHANNELS.SELECT_ACCOUNT)!;
    const reloadAccountHandler = handlers.get(SOCIAL_BROWSER_CHANNELS.RELOAD_ACCOUNT)!;
    const navigateAccountHandler = handlers.get(SOCIAL_BROWSER_CHANNELS.NAVIGATE_ACCOUNT)!;
    const notifListener = listeners.get(SOCIAL_PARTITION_NOTIFICATION_CHANNEL)![0];

    // 1. Hosted in mainWindow initially
    await setVisibleHandler({ sender: { id: 1 } }, true);
    await setBoundsHandler({ sender: { id: 1 } }, { x: 240, y: 48, width: 900, height: 680 });
    expect(mainWindow.getAttachedViews()).toHaveLength(1);
    expect(popoutWindow.getAttachedViews()).toHaveLength(0);
    expect(manager.getActiveHostWindow()).toBe(mainWindow);

    // Partition webContents is STILL rejected on host control channels
    const blockedBounds = await setBoundsHandler({ sender: { id: wcId } }, { x: 0, y: 0, width: 500, height: 500 });
    expect(blockedBounds).toEqual({
      ok: false,
      error: 'Social partition webContents cannot invoke host control channels',
    });

    // 2. Pop-out window opens Social Browser -> detaches from mainWindow and attaches to popoutWindow
    await setVisibleHandler({ sender: { id: 2 } }, true);
    await setBoundsHandler({ sender: { id: 2 } }, { x: 220, y: 40, width: 840, height: 620 });
    expect(mainWindow.contentView.removeChildView).toHaveBeenCalledTimes(1);
    expect(mainWindow.getAttachedViews()).toHaveLength(0);
    expect(popoutWindow.getAttachedViews()).toHaveLength(1);
    expect(manager.getActiveHostWindow()).toBe(popoutWindow);
    expect(getCreateViewCount()).toBe(1); // Exact same WebContentsView preserved, never recreated

    // 3. Stale unmount hide, zero-bounds, AND passive non-zero ResizeObserver bounds from mainWindow
    // MUST NOT hide or hijack popoutWindow's active view
    await setVisibleHandler({ sender: { id: 1 } }, false);
    await setBoundsHandler({ sender: { id: 1 } }, { x: 0, y: 0, width: 0, height: 0 });
    await setBoundsHandler({ sender: { id: 1 } }, { x: 240, y: 48, width: 920, height: 700 });
    expect(manager.getState().viewVisible).toBe(true);
    expect(manager.getActiveHostWindow()).toBe(popoutWindow);
    expect(popoutWindow.getAttachedViews()).toHaveLength(1);
    expect(mainWindow.getAttachedViews()).toHaveLength(0);

    // 4. Account switch / reload / open-in-place from popoutWindow stay attached to popoutWindow
    await selectAccountHandler({ sender: { id: 2 } }, wa.id);
    await reloadAccountHandler({ sender: { id: 2 } }, wa.id);
    await navigateAccountHandler({ sender: { id: 2 } }, { accountId: wa.id, url: 'https://web.whatsapp.com/chat/1' });
    expect(reloadSpy).toHaveBeenCalledTimes(1);
    expect(manager.getActiveHostWindow()).toBe(popoutWindow);

    // 5. Closing popoutWindow detaches WebContentsView cleanly WITHOUT destroying partition or capture
    popoutWindow.emit('close');
    popoutWindow.markDestroyed();
    expect(popoutWindow.contentView.removeChildView).toHaveBeenCalledTimes(1);
    expect(popoutWindow.getAttachedViews()).toHaveLength(0);
    expect(manager.getActiveHostWindow()).toBeNull();
    expect(manager.getState().viewVisible).toBe(false);
    expect(closeSpy).not.toHaveBeenCalled();

    // 6. Background notification capture keeps running after popout closes!
    notifListener(
      { sender: { id: wcId, getURL: () => 'https://web.whatsapp.com/chat/1' } },
      {
        title: 'Alice',
        body: 'Still capturing in background!',
        timestamp: 1_700_000_020_000,
        url: 'https://web.whatsapp.com/chat/1',
      }
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(inboxSink.events).toHaveLength(1);
    expect(inboxSink.events[0].body).toBe('Still capturing in background!');

    // 7. Re-opening in mainWindow re-attaches the same view seamlessly
    await setVisibleHandler({ sender: { id: 1 } }, true);
    await setBoundsHandler({ sender: { id: 1 } }, { x: 240, y: 48, width: 900, height: 680 });
    expect(mainWindow.getAttachedViews()).toHaveLength(1);
    expect(manager.getActiveHostWindow()).toBe(mainWindow);
    expect(getCreateViewCount()).toBe(1);
  });
});
