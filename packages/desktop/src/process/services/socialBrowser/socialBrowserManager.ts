/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { BrowserWindow } from 'electron';
import {
  AUTO_TRIP_FAILURE_THRESHOLD,
  BAN_RISK_CONSENT_VERSION,
  buildEffectiveReplyPolicy,
  buildSocialPartition,
  DEFAULT_AUTO_STOCK_REPLY_CONFIG,
  DEFAULT_BAN_RISK_CONSENT,
  evaluateAutoStockReplyEligibility,
  isAllowedNavigationUrl,
  isAllowedNotificationOrigin,
  isSocialProvider,
  SOCIAL_PROVIDER_CONFIGS,
  type AddSocialAccountInput,
  type CapturedSocialNotification,
  type NavigateSocialAccountInput,
  type PartitionNotificationPayload,
  type RecordBanRiskConsentInput,
  type RenameSocialAccountInput,
  type SetSocialAccountMutedInput,
  type SetSocialSendKillSwitchInput,
  type SocialAccount,
  type SocialApprovedSendRequest,
  type SocialApprovedSendResult,
  type SocialAutoStockClass,
  type SocialAutoStockReplyInput,
  type SocialBrowserBounds,
  type SocialBrowserSettings,
  type SocialBrowserStateSnapshot,
  type SocialChallengeDetection,
  type SocialDraftPrefillRequest,
  type SocialDraftPrefillResult,
  type SocialTriageAuditEntry,
  type UpdateSocialSendPolicyInput,
} from '@/common/socialBrowser';
import { createLogger } from '@/common/utils/logger';
import { FileSocialBrowserStorage, type SocialBrowserStorageAdapter } from './accountStore';
import {
  DEFAULT_SOCIAL_REPLY_GUARD,
  executeSafeDraftPrefill,
  type ApprovedSendGuardHook,
  type DraftPrefillWebContentsLike,
} from './draftPrefill';
import { EcosystemSocialInboxSink, type SocialInboxSink } from './inboxSink';
import { SocialNotificationCaptureService, type NativeNotificationDispatcher } from './notificationCapture';
import { executeGuardedSocialSend } from './sendExecution';
import { PersistentSocialTriageStore, type SocialTriageStore } from './triageStore';

const logger = createLogger('socialBrowserManager');

const DEFAULT_BOUNDS: SocialBrowserBounds = { x: 0, y: 0, width: 0, height: 0 };

export type SocialWebContentsLike = DraftPrefillWebContentsLike & {
  id: number;
  isDestroyed: () => boolean;
  reload: () => void;
  getTitle: () => string;
  close?: () => void;
  on: (event: string, listener: (...args: unknown[]) => void) => void;
  setWindowOpenHandler?: (handler: (details: { url: string }) => { action: 'allow' | 'deny' }) => void;
};

export type SocialWebContentsViewLike = {
  webContents: SocialWebContentsLike;
  setBounds: (bounds: SocialBrowserBounds) => void;
  setVisible: (visible: boolean) => void;
};

export type SocialSessionLike = {
  setPermissionRequestHandler: (
    handler: (
      webContents: unknown,
      permission: string,
      callback: (granted: boolean) => void,
      details: { requestingUrl?: string; securityOrigin?: string }
    ) => void
  ) => void;
  setPermissionCheckHandler?: (
    handler: (webContents: unknown, permission: string, requestingOrigin: string) => boolean
  ) => void;
  clearStorageData?: () => Promise<void>;
};

export type SocialHostWindowLike = {
  id?: number;
  isDestroyed: () => boolean;
  contentView: {
    addChildView: (view: SocialWebContentsViewLike) => void;
    removeChildView: (view: SocialWebContentsViewLike) => void;
  };
  on?: (event: string, listener: (...args: unknown[]) => void) => unknown;
  once?: (event: string, listener: (...args: unknown[]) => void) => unknown;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => unknown;
};

export type SocialElectronAdapter = {
  getMainWindow: () => SocialHostWindowLike | null;
  getSessionFromPartition: (partition: string) => SocialSessionLike | null;
  createWebContentsView: (options: { partition: string; preloadPath: string }) => SocialWebContentsViewLike;
  openExternalUrl: (url: string) => Promise<void>;
  resolvePreloadPath: () => string;
};

export type SocialBrowserEventHooks = {
  onStateChanged?: (snapshot: SocialBrowserStateSnapshot) => void;
  onNotificationCaptured?: (event: CapturedSocialNotification) => void;
  onChallengeDetected?: (payload: { accountId: string; label: string; challenge: SocialChallengeDetection }) => void;
  /** Optional unified L1-L3 kill-switch checker (wired to TriageKillSwitchService). */
  checkExternalKillSwitch?: (params: {
    accountId: string;
    isAutoSend: boolean;
  }) => Promise<{ allowed: boolean; reason?: string }>;
  /** Optional bidirectional L1 global-pause sync hook (Social Browser -> TriageKillSwitchService). */
  onGlobalPausedChanged?: (paused: boolean) => Promise<void> | void;
};

let registeredMainWindow: SocialHostWindowLike | null = null;

export function setSocialBrowserMainWindow(win: BrowserWindow | SocialHostWindowLike | null): void {
  registeredMainWindow = win as SocialHostWindowLike | null;
}

export function resolveDefaultSocialBrowserPreloadPath(): string {
  const candidates = [
    path.join(__dirname, '..', 'preload', 'socialBrowserPreload.js'),
    path.join(__dirname, '..', '..', 'preload', 'socialBrowserPreload.js'),
    path.join(__dirname, '..', '..', '..', 'preload', 'socialBrowserPreload.js'),
    path.join(__dirname, '..', 'preload', 'socialBrowserPreload.mjs'),
    path.join(__dirname, '..', '..', 'preload', 'socialBrowserPreload.mjs'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return candidates[0];
}

function createDefaultElectronAdapter(): SocialElectronAdapter {
  return {
    getMainWindow: () => {
      if (registeredMainWindow && !registeredMainWindow.isDestroyed()) {
        return registeredMainWindow;
      }
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const electron = require('electron') as {
          BrowserWindow?: { getAllWindows: () => SocialHostWindowLike[] };
        };
        const found = electron.BrowserWindow?.getAllWindows?.().find((w) => !w.isDestroyed()) ?? null;
        if (found) registeredMainWindow = found;
        return found;
      } catch {
        return null;
      }
    },
    getSessionFromPartition: (partition: string) => {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const electron = require('electron') as {
          session?: { fromPartition: (p: string) => SocialSessionLike };
        };
        return electron.session?.fromPartition?.(partition) ?? null;
      } catch {
        return null;
      }
    },
    createWebContentsView: ({ partition, preloadPath }) => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const electron = require('electron') as {
        WebContentsView: new (opts: {
          webPreferences: {
            partition: string;
            preload: string;
            contextIsolation: boolean;
            nodeIntegration: boolean;
            sandbox: boolean;
            backgroundThrottling: boolean;
          };
        }) => SocialWebContentsViewLike;
      };
      return new electron.WebContentsView({
        webPreferences: {
          partition,
          preload: preloadPath,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          // Keep background partitions alive so logged-in tabs still capture web notifications
          backgroundThrottling: false,
        },
      });
    },
    openExternalUrl: async (url: string) => {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const electron = require('electron') as { shell?: { openExternal: (u: string) => Promise<void> } };
        if (isAllowedNavigationUrl(url) && url.startsWith('https://')) {
          await electron.shell?.openExternal?.(url);
        }
      } catch (err) {
        logger.warn('[SocialBrowserManager] Failed to open external URL:', err);
      }
    },
    resolvePreloadPath: resolveDefaultSocialBrowserPreloadPath,
  };
}

/**
 * Main-process manager for the in-app Social Browser hub.
 *
 * - Maintains one Electron `WebContentsView` and isolated persistent session partition
 *   (`persist:social-<provider>-<accountId>`) per account.
 * - Grants `'notifications'` permission ONLY for allowlisted provider origins.
 * - Captures web notifications and page-title unread badge counts locally.
 * - Defaults every account to `prefill_only` safe mode, and supports consented `approved_send`
 *   + low-value `approved_and_auto_stock` behind recipient verification, persistent rate limits,
 *   loop cap, kill switches, auto-trip after 3 failures, challenge halt, and `triage_audit_log`.
 */
export class SocialBrowserManager {
  private readonly storage: SocialBrowserStorageAdapter;
  private readonly electronAdapter: SocialElectronAdapter;
  private readonly captureService: SocialNotificationCaptureService;
  private readonly triageStore: SocialTriageStore;
  private readonly dispatchNativeNotification?: NativeNotificationDispatcher;
  private readonly replyGuard: ApprovedSendGuardHook;
  private hooks: SocialBrowserEventHooks;

  private accounts: SocialAccount[] = [];
  private settings: SocialBrowserSettings;
  private activeAccountId: string | null = null;
  private viewVisible = false;
  private currentBounds: SocialBrowserBounds = { ...DEFAULT_BOUNDS };
  private cachedAuditLog: SocialTriageAuditEntry[] = [];

  private readonly views = new Map<string, SocialWebContentsViewLike>();
  private readonly attachedHostByAccount = new Map<string, SocialHostWindowLike>();
  private readonly webContentsToAccountId = new Map<number, string>();
  private readonly configuredPartitions = new Set<string>();
  private readonly watchedHostWindows = new WeakSet<SocialHostWindowLike>();
  private activeHostWindow: SocialHostWindowLike | null = null;

  constructor(options?: {
    storage?: SocialBrowserStorageAdapter;
    electronAdapter?: SocialElectronAdapter;
    inboxSink?: SocialInboxSink;
    triageStore?: SocialTriageStore;
    dispatchNativeNotification?: NativeNotificationDispatcher;
    replyGuard?: ApprovedSendGuardHook;
    hooks?: SocialBrowserEventHooks;
  }) {
    this.storage = options?.storage ?? new FileSocialBrowserStorage();
    this.electronAdapter = options?.electronAdapter ?? createDefaultElectronAdapter();
    this.dispatchNativeNotification = options?.dispatchNativeNotification;
    this.captureService = new SocialNotificationCaptureService({
      sink: options?.inboxSink ?? new EcosystemSocialInboxSink(),
      dispatchNativeNotification: options?.dispatchNativeNotification,
    });
    this.triageStore = options?.triageStore ?? new PersistentSocialTriageStore();
    this.replyGuard = options?.replyGuard ?? DEFAULT_SOCIAL_REPLY_GUARD;
    this.hooks = options?.hooks ?? {};

    const loaded = this.storage.load();
    this.accounts = loaded.accounts;
    this.settings = loaded.settings;
    this.activeAccountId = this.accounts[0]?.id ?? null;
  }

  public setEventHooks(hooks: SocialBrowserEventHooks): void {
    this.hooks = { ...this.hooks, ...hooks };
  }

  public getState(): SocialBrowserStateSnapshot {
    const active = this.activeAccountId ? this.findAccount(this.activeAccountId) : null;
    return {
      accounts: this.accounts.map((a) => ({
        ...a,
        banRiskConsent: { ...a.banRiskConsent },
        autoStockReply: {
          ...a.autoStockReply,
          allowedClasses: [...a.autoStockReply.allowedClasses],
          whitelistedContacts: [...a.autoStockReply.whitelistedContacts],
        },
      })),
      activeAccountId: this.activeAccountId,
      settings: { ...this.settings },
      recentEvents: this.captureService.getRecentEvents(50),
      auditLog: this.cachedAuditLog.slice(0, 50).map((e) => Object.assign({}, e)),
      viewVisible: this.viewVisible,
      replyPolicy: buildEffectiveReplyPolicy(active),
    };
  }

  private async refreshAuditCache(limit = 50): Promise<void> {
    try {
      this.cachedAuditLog = await this.triageStore.listAuditLog(limit);
    } catch {
      // Keep previous cached audit log
    }
  }

  private persistAndEmit(): void {
    this.storage.save({
      version: 1,
      accounts: this.accounts,
      settings: this.settings,
    });
    this.hooks.onStateChanged?.(this.getState());
  }

  private findAccount(accountId: string): SocialAccount | undefined {
    return this.accounts.find((a) => a.id === accountId);
  }

  /** Return the currently active host BrowserWindow (or null when detached / background-only). */
  public getActiveHostWindow(): SocialHostWindowLike | null {
    if (this.activeHostWindow && !this.activeHostWindow.isDestroyed()) {
      return this.activeHostWindow;
    }
    return null;
  }

  /** Return whichever host BrowserWindow currently owns `accountId`'s `WebContentsView`, if attached. */
  public getAttachedHostWindow(accountId: string): SocialHostWindowLike | null {
    const host = this.attachedHostByAccount.get(accountId) ?? null;
    if (host && host.isDestroyed()) {
      this.attachedHostByAccount.delete(accountId);
      return null;
    }
    return host;
  }

  private watchHostWindowLifecycle(hostWindow: SocialHostWindowLike): void {
    if (this.watchedHostWindows.has(hostWindow)) return;
    this.watchedHostWindows.add(hostWindow);

    const onHostClosing = () => {
      this.detachHostWindow(hostWindow);
    };

    // Listen to both `close` (fires before Electron tears down child views) and `closed` (idempotent fallback)
    if (typeof hostWindow.once === 'function') {
      hostWindow.once('close', onHostClosing);
      hostWindow.once('closed', onHostClosing);
    } else if (typeof hostWindow.on === 'function') {
      hostWindow.on('close', onHostClosing);
      hostWindow.on('closed', onHostClosing);
    }
  }

  private resolveTargetHostWindow(preferredHost?: SocialHostWindowLike | null): SocialHostWindowLike | null {
    if (preferredHost && !preferredHost.isDestroyed()) {
      this.activeHostWindow = preferredHost;
      this.watchHostWindowLifecycle(preferredHost);
      return preferredHost;
    }
    if (this.activeHostWindow && !this.activeHostWindow.isDestroyed()) {
      return this.activeHostWindow;
    }
    const mainWin = this.electronAdapter.getMainWindow();
    if (mainWin && !mainWin.isDestroyed()) {
      this.activeHostWindow = mainWin;
      this.watchHostWindowLifecycle(mainWin);
      return mainWin;
    }
    this.activeHostWindow = null;
    return null;
  }

  private detachViewFromCurrentHost(accountId: string, view: SocialWebContentsViewLike): void {
    const currentHost = this.attachedHostByAccount.get(accountId);
    if (!currentHost) return;
    this.attachedHostByAccount.delete(accountId);
    if (!currentHost.isDestroyed()) {
      try {
        currentHost.contentView.removeChildView(view);
      } catch {
        // Ignore if already removed from the window
      }
    }
  }

  private attachViewToHost(accountId: string, view: SocialWebContentsViewLike, targetHost: SocialHostWindowLike): void {
    const currentHost = this.attachedHostByAccount.get(accountId);
    if (currentHost === targetHost && !targetHost.isDestroyed()) {
      return;
    }
    if (currentHost) {
      this.detachViewFromCurrentHost(accountId, view);
    }
    if (!targetHost.isDestroyed()) {
      this.watchHostWindowLifecycle(targetHost);
      targetHost.contentView.addChildView(view);
      this.attachedHostByAccount.set(accountId, targetHost);
    }
  }

  /**
   * Dynamically switch the active host `BrowserWindow` (e.g., moving from `mainWindow` to a pop-out
   * card window or back). Detaches every `WebContentsView` cleanly from its previous window before
   * attaching to `hostWindow` without recreating partitions or interrupting background capture.
   */
  public setActiveHostWindow(hostWindow: BrowserWindow | SocialHostWindowLike | null): void {
    const nextHost = hostWindow as SocialHostWindowLike | null;
    if (!nextHost || nextHost.isDestroyed()) return;
    this.activeHostWindow = nextHost;
    this.watchHostWindowLifecycle(nextHost);
    this.syncViewLayout(nextHost);
  }

  /**
   * Detach all `WebContentsView` instances from `hostWindow` (typically called automatically on
   * window `close`/`closed`, or explicitly by a pop-out window lifecycle manager) WITHOUT destroying
   * the underlying account `WebContentsView`, session partitions, or background notification capture.
   */
  public detachHostWindow(hostWindow: BrowserWindow | SocialHostWindowLike | null): void {
    const target = hostWindow as SocialHostWindowLike | null;
    if (!target) return;

    let detachedAny = false;
    for (const [accountId, attachedHost] of Array.from(this.attachedHostByAccount.entries())) {
      if (attachedHost !== target) continue;
      const view = this.views.get(accountId);
      this.attachedHostByAccount.delete(accountId);
      detachedAny = true;
      if (view && !view.webContents.isDestroyed()) {
        view.setVisible(false);
        view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
        if (!target.isDestroyed()) {
          try {
            target.contentView.removeChildView(view);
          } catch {
            // Ignore if already removed
          }
        }
      }
    }

    const wasActiveHost = this.activeHostWindow === target;
    if (wasActiveHost) {
      this.activeHostWindow = null;
      this.viewVisible = false;
      this.currentBounds = { ...DEFAULT_BOUNDS };
    }

    if (detachedAny || wasActiveHost) {
      this.hooks.onStateChanged?.(this.getState());
    }
  }

  /**
   * Configure strict per-partition permission handlers so ONLY allowlisted origins for this
   * account's provider may receive the `'notifications'` permission.
   */
  public configurePartitionPermissions(account: SocialAccount): void {
    if (this.configuredPartitions.has(account.partition)) return;
    const ses = this.electronAdapter.getSessionFromPartition(account.partition);
    if (!ses) return;

    const isNotificationAllowedForOrigin = (originOrUrl: string): boolean => {
      if (this.settings.globalPaused || account.muted || !account.enabled) {
        return false;
      }
      return isAllowedNotificationOrigin(originOrUrl, account.provider);
    };

    ses.setPermissionRequestHandler((_wc, permission, callback, details) => {
      if (permission === 'notifications') {
        const origin = details?.requestingUrl || details?.securityOrigin || '';
        callback(isNotificationAllowedForOrigin(origin));
        return;
      }
      callback(false);
    });

    if (typeof ses.setPermissionCheckHandler === 'function') {
      ses.setPermissionCheckHandler((_wc, permission, requestingOrigin) => {
        if (permission === 'notifications') {
          return isNotificationAllowedForOrigin(requestingOrigin);
        }
        return false;
      });
    }

    this.configuredPartitions.add(account.partition);
  }

  private ensureAccountView(account: SocialAccount): SocialWebContentsViewLike | null {
    const existing = this.views.get(account.id);
    if (existing && !existing.webContents.isDestroyed()) {
      return existing;
    }

    this.configurePartitionPermissions(account);

    let view: SocialWebContentsViewLike;
    try {
      view = this.electronAdapter.createWebContentsView({
        partition: account.partition,
        preloadPath: this.electronAdapter.resolvePreloadPath(),
      });
    } catch (err) {
      logger.warn(`[SocialBrowserManager] Failed to create WebContentsView for ${account.id}:`, err);
      return null;
    }

    this.views.set(account.id, view);
    this.webContentsToAccountId.set(view.webContents.id, account.id);

    const wc = view.webContents;

    wc.on('will-navigate', (event: unknown, nextUrl: unknown) => {
      const urlStr = typeof nextUrl === 'string' ? nextUrl : '';
      if (!isAllowedNavigationUrl(urlStr)) {
        const navEvent = event as { preventDefault?: () => void } | undefined;
        navEvent?.preventDefault?.();
      }
    });

    wc.on('did-navigate', (_event: unknown, nextUrl: unknown) => {
      if (typeof nextUrl === 'string' && isAllowedNavigationUrl(nextUrl)) {
        const current = this.findAccount(account.id);
        if (current) {
          current.lastUrl = nextUrl;
          current.updatedAt = Date.now();
          this.persistAndEmit();
        }
      }
    });

    wc.on('did-navigate-in-page', (_event: unknown, nextUrl: unknown) => {
      if (typeof nextUrl === 'string' && isAllowedNavigationUrl(nextUrl)) {
        const current = this.findAccount(account.id);
        if (current && current.lastUrl !== nextUrl) {
          current.lastUrl = nextUrl;
          current.updatedAt = Date.now();
          this.persistAndEmit();
        }
      }
    });

    wc.on('page-title-updated', (_event: unknown, rawTitle: unknown) => {
      const title = typeof rawTitle === 'string' ? rawTitle : '';
      const current = this.findAccount(account.id);
      if (!current) return;
      current.lastTitle = title.slice(0, 160);
      void this.captureService.handleTitleUpdated(current, title, this.settings).then((outcome) => {
        if (outcome.changed) {
          current.unreadCount = outcome.unreadCount;
          current.updatedAt = Date.now();
          this.persistAndEmit();
        }
      });
    });

    if (typeof wc.setWindowOpenHandler === 'function') {
      wc.setWindowOpenHandler(({ url }) => {
        if (isAllowedNotificationOrigin(url, account.provider)) {
          void wc.loadURL(url).catch(() => {});
        } else if (isAllowedNavigationUrl(url) && url.startsWith('https://')) {
          void this.electronAdapter.openExternalUrl(url);
        }
        return { action: 'deny' };
      });
    }

    const hostWindow = this.resolveTargetHostWindow();
    if (hostWindow && !hostWindow.isDestroyed()) {
      this.attachViewToHost(account.id, view, hostWindow);
    }

    view.setVisible(false);
    view.setBounds({ x: 0, y: 0, width: 0, height: 0 });

    const startUrl = isAllowedNavigationUrl(account.lastUrl)
      ? account.lastUrl
      : SOCIAL_PROVIDER_CONFIGS[account.provider].defaultUrl;
    void wc.loadURL(startUrl).catch((err) => {
      logger.warn(`[SocialBrowserManager] Failed initial loadURL (${startUrl}) for ${account.id}:`, err);
    });

    return view;
  }

  private syncViewLayout(preferredHost?: SocialHostWindowLike | null): void {
    const hostWindow = this.resolveTargetHostWindow(preferredHost);
    const hasUsableBounds = this.currentBounds.width > 0 && this.currentBounds.height > 0;

    for (const [accountId, view] of this.views.entries()) {
      if (view.webContents.isDestroyed()) continue;

      if (hostWindow && !hostWindow.isDestroyed()) {
        this.attachViewToHost(accountId, view, hostWindow);
      }

      const shouldShow =
        Boolean(hostWindow && !hostWindow.isDestroyed()) &&
        this.viewVisible &&
        hasUsableBounds &&
        accountId === this.activeAccountId;
      if (shouldShow) {
        view.setBounds(this.currentBounds);
        view.setVisible(true);
      } else {
        view.setVisible(false);
        view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
      }
    }
  }

  public addAccount(input: AddSocialAccountInput, hostWindow?: SocialHostWindowLike | null): SocialAccount {
    if (!isSocialProvider(input.provider)) {
      throw new Error(`Unsupported social provider: ${String(input.provider)}`);
    }
    const id = crypto.randomUUID().slice(0, 12);
    const config = SOCIAL_PROVIDER_CONFIGS[input.provider];
    const label = input.label.trim().slice(0, 80) || config.displayName;
    const now = Date.now();

    const account: SocialAccount = {
      id,
      provider: input.provider,
      label,
      partition: buildSocialPartition(input.provider, id),
      muted: false,
      enabled: true,
      unreadCount: 0,
      lastUrl: config.defaultUrl,
      lastTitle: config.displayName,
      lastNotificationAt: null,
      // Default strictly to safe prefill-only mode with consent unaccepted and auto stock reply OFF
      sendMode: 'prefill_only',
      sendKillSwitch: false,
      consecutiveSendFailures: 0,
      autoTripReason: null,
      banRiskConsent: { ...DEFAULT_BAN_RISK_CONSENT },
      autoStockReply: {
        ...DEFAULT_AUTO_STOCK_REPLY_CONFIG,
        allowedClasses: [...DEFAULT_AUTO_STOCK_REPLY_CONFIG.allowedClasses],
        whitelistedContacts: [],
      },
      createdAt: now,
      updatedAt: now,
    };

    if (hostWindow && !hostWindow.isDestroyed()) {
      this.activeHostWindow = hostWindow;
      this.watchHostWindowLifecycle(hostWindow);
    }

    this.accounts.push(account);
    this.activeAccountId = account.id;
    this.ensureAccountView(account);
    this.syncViewLayout(hostWindow);
    this.persistAndEmit();
    return { ...account };
  }

  public async removeAccount(accountId: string, clearSessionData = false): Promise<boolean> {
    const index = this.accounts.findIndex((a) => a.id === accountId);
    if (index === -1) return false;

    const [removed] = this.accounts.splice(index, 1);
    const view = this.views.get(accountId);
    if (view) {
      this.detachViewFromCurrentHost(accountId, view);
      this.webContentsToAccountId.delete(view.webContents.id);
      this.views.delete(accountId);
      try {
        view.webContents.close?.();
      } catch {
        // ignore close errors on already-closing contents
      }
    }

    this.configuredPartitions.delete(removed.partition);
    if (clearSessionData) {
      const ses = this.electronAdapter.getSessionFromPartition(removed.partition);
      await ses?.clearStorageData?.().catch(() => {});
    }

    if (this.activeAccountId === accountId) {
      this.activeAccountId = this.accounts[0]?.id ?? null;
    }

    this.syncViewLayout();
    this.persistAndEmit();
    return true;
  }

  public renameAccount(input: RenameSocialAccountInput): SocialAccount | null {
    const account = this.findAccount(input.accountId);
    if (!account) return null;
    const nextLabel = input.label.trim().slice(0, 80);
    if (!nextLabel) return null;
    account.label = nextLabel;
    account.updatedAt = Date.now();
    this.persistAndEmit();
    return { ...account };
  }

  public setAccountMuted(input: SetSocialAccountMutedInput): SocialAccount | null {
    const account = this.findAccount(input.accountId);
    if (!account) return null;
    account.muted = Boolean(input.muted);
    account.updatedAt = Date.now();
    this.persistAndEmit();
    return { ...account };
  }

  public updateSettings(patch: Partial<SocialBrowserSettings>): SocialBrowserSettings {
    const prevPaused = this.settings.globalPaused;
    this.settings = {
      ...this.settings,
      ...(typeof patch.globalPaused === 'boolean' ? { globalPaused: patch.globalPaused } : {}),
      ...(typeof patch.showNativeNotifications === 'boolean'
        ? { showNativeNotifications: patch.showNativeNotifications }
        : {}),
      ...(typeof patch.enableTitleUnreadFallback === 'boolean'
        ? { enableTitleUnreadFallback: patch.enableTitleUnreadFallback }
        : {}),
    };
    if (prevPaused !== this.settings.globalPaused) {
      void Promise.resolve(this.hooks.onGlobalPausedChanged?.(this.settings.globalPaused)).catch((err) => {
        logger.warn('[SocialBrowserManager] Failed syncing globalPaused to external kill switch:', err);
      });
      void this.triageStore
        .appendAuditLog({
          eventType: 'kill_switch_toggled',
          accountId: 'global',
          actor: 'user',
          decision: this.settings.globalPaused ? 'paused' : 'resumed',
          reason: 'global_pause_toggle',
        })
        .then(() => this.refreshAuditCache())
        .then(() => this.hooks.onStateChanged?.(this.getState()));
    }
    this.persistAndEmit();
    return { ...this.settings };
  }

  /**
   * Record (or revoke) the one-time ban-risk consent per account.
   * Revoking consent immediately reverts the account to `prefill_only` safe mode.
   */
  public async recordBanRiskConsent(input: RecordBanRiskConsentInput, now = Date.now()): Promise<SocialAccount | null> {
    const account = this.findAccount(input.accountId);
    if (!account) return null;

    if (input.accepted) {
      account.banRiskConsent = {
        accepted: true,
        acceptedAt: now,
        version: BAN_RISK_CONSENT_VERSION,
      };
    } else {
      account.banRiskConsent = { ...DEFAULT_BAN_RISK_CONSENT };
      account.sendMode = 'prefill_only';
      account.autoStockReply.enabled = false;
    }
    account.updatedAt = now;

    await this.triageStore.syncBrowserConsent?.(account);
    await this.triageStore.syncAutoStockPolicyRule(account, now);
    await this.triageStore.appendAuditLog({
      eventType: 'whitelist_rule_changed',
      accountId: account.id,
      actor: 'user',
      decision: input.accepted ? 'consent_accepted' : 'consent_revoked',
      reason: `ban_risk_consent:${BAN_RISK_CONSENT_VERSION}`,
      meta: { provider: account.provider, version: BAN_RISK_CONSENT_VERSION },
      timestamp: now,
    });
    await this.refreshAuditCache();
    this.persistAndEmit();
    return { ...account };
  }

  /**
   * Update per-account send mode and low-value auto stock reply settings.
   * Refuses any mode above `prefill_only` unless one-time ban-risk consent is recorded.
   */
  public async updateAccountSendPolicy(
    input: UpdateSocialSendPolicyInput,
    now = Date.now()
  ): Promise<{ ok: boolean; account?: SocialAccount; error?: string }> {
    const account = this.findAccount(input.accountId);
    if (!account) return { ok: false, error: 'Account not found' };

    const requestedMode = input.sendMode ?? account.sendMode;
    const requestedAutoEnabled =
      input.autoStockReply?.enabled !== undefined
        ? Boolean(input.autoStockReply.enabled)
        : account.autoStockReply.enabled;

    if ((requestedMode !== 'prefill_only' || requestedAutoEnabled) && !account.banRiskConsent.accepted) {
      return { ok: false, error: 'ban_risk_consent_required' };
    }

    if (input.sendMode) {
      account.sendMode = input.sendMode;
      if (input.sendMode !== 'approved_and_auto_stock') {
        account.autoStockReply.enabled = false;
      }
    }

    if (input.autoStockReply) {
      if (typeof input.autoStockReply.enabled === 'boolean') {
        account.autoStockReply.enabled =
          account.sendMode === 'approved_and_auto_stock' ? input.autoStockReply.enabled : false;
      }
      if (typeof input.autoStockReply.template === 'string') {
        const trimmed = input.autoStockReply.template.trim().slice(0, 500);
        if (trimmed) {
          account.autoStockReply.template = trimmed;
        }
      }
      if (Array.isArray(input.autoStockReply.allowedClasses)) {
        const filtered = input.autoStockReply.allowedClasses.filter(
          (c): c is SocialAutoStockClass => c === 'noise' || c === 'low_value'
        );
        account.autoStockReply.allowedClasses = Array.from(new Set(filtered));
      }
      if (Array.isArray(input.autoStockReply.whitelistedContacts)) {
        account.autoStockReply.whitelistedContacts = Array.from(
          new Set(input.autoStockReply.whitelistedContacts.map((c) => c.trim()).filter(Boolean))
        ).slice(0, 200);
      }
    }

    account.updatedAt = now;
    await this.triageStore.syncBrowserConsent?.(account);
    await this.triageStore.syncAutoStockPolicyRule(account, now);
    await this.triageStore.appendAuditLog({
      eventType: 'whitelist_rule_changed',
      accountId: account.id,
      actor: 'user',
      decision: account.sendMode,
      meta: {
        sendMode: account.sendMode,
        autoStockEnabled: account.autoStockReply.enabled,
        allowedClasses: account.autoStockReply.allowedClasses,
      },
      timestamp: now,
    });
    await this.refreshAuditCache();
    this.persistAndEmit();
    return { ok: true, account: { ...account } };
  }

  /**
   * Toggle per-account send kill switch. Clearing it resets consecutive failure counter and auto-trip reason.
   */
  public async setAccountSendKillSwitch(
    input: SetSocialSendKillSwitchInput,
    now = Date.now()
  ): Promise<SocialAccount | null> {
    const account = this.findAccount(input.accountId);
    if (!account) return null;

    account.sendKillSwitch = Boolean(input.active);
    if (!account.sendKillSwitch) {
      account.consecutiveSendFailures = 0;
      account.autoTripReason = null;
    } else if (input.reason) {
      account.autoTripReason = input.reason;
    }
    account.updatedAt = now;

    await this.triageStore.syncBrowserConsent?.(account);
    await this.triageStore.syncAutoStockPolicyRule(account, now);
    await this.triageStore.appendAuditLog({
      eventType: 'kill_switch_toggled',
      accountId: account.id,
      actor: 'user',
      decision: account.sendKillSwitch ? 'tripped' : 'reset',
      reason: input.reason ?? 'user_toggle',
      timestamp: now,
    });
    await this.refreshAuditCache();
    this.persistAndEmit();
    return { ...account };
  }

  public selectAccount(accountId: string, hostWindow?: SocialHostWindowLike | null): SocialAccount | null {
    const account = this.findAccount(accountId);
    if (!account) return null;
    if (hostWindow && !hostWindow.isDestroyed()) {
      this.activeHostWindow = hostWindow;
      this.watchHostWindowLifecycle(hostWindow);
    }
    this.activeAccountId = account.id;
    this.ensureAccountView(account);
    this.syncViewLayout(hostWindow);
    this.persistAndEmit();
    return { ...account };
  }

  public reloadAccount(accountId: string, hostWindow?: SocialHostWindowLike | null): boolean {
    const account = this.findAccount(accountId);
    if (!account) return false;
    if (hostWindow && !hostWindow.isDestroyed()) {
      this.activeHostWindow = hostWindow;
      this.watchHostWindowLifecycle(hostWindow);
    }
    const view = this.ensureAccountView(account);
    if (!view || view.webContents.isDestroyed()) return false;
    this.syncViewLayout(hostWindow);
    view.webContents.reload();
    return true;
  }

  public async navigateAccount(
    input: NavigateSocialAccountInput,
    hostWindow?: SocialHostWindowLike | null
  ): Promise<{ ok: boolean; error?: string }> {
    const account = this.findAccount(input.accountId);
    if (!account) return { ok: false, error: 'Account not found' };
    const trimmed = input.url.trim();
    if (!isAllowedNavigationUrl(trimmed)) {
      return { ok: false, error: 'Only HTTPS URLs are permitted in Social Browser' };
    }
    if (hostWindow && !hostWindow.isDestroyed()) {
      this.activeHostWindow = hostWindow;
      this.watchHostWindowLifecycle(hostWindow);
    }
    const view = this.ensureAccountView(account);
    if (!view || view.webContents.isDestroyed()) {
      return { ok: false, error: 'Social Browser view unavailable' };
    }
    this.syncViewLayout(hostWindow);
    await view.webContents.loadURL(trimmed);
    account.lastUrl = trimmed;
    account.updatedAt = Date.now();
    this.persistAndEmit();
    return { ok: true };
  }

  public setBounds(bounds: SocialBrowserBounds, hostWindow?: SocialHostWindowLike | null): void {
    const nextBounds: SocialBrowserBounds = {
      x: Math.max(0, Math.round(bounds.x)),
      y: Math.max(0, Math.round(bounds.y)),
      width: Math.max(0, Math.round(bounds.width)),
      height: Math.max(0, Math.round(bounds.height)),
    };

    const isZeroBounds = nextBounds.width === 0 && nextBounds.height === 0;
    const currentActive = this.getActiveHostWindow();
    // Ignore stale bounds updates (both zero-bounds on unmount and passive ResizeObserver non-zero bounds)
    // coming from a different window while another active host window currently owns the visible view.
    if (hostWindow && currentActive && hostWindow !== currentActive && (isZeroBounds || this.viewVisible)) {
      return;
    }

    if (hostWindow && !hostWindow.isDestroyed() && (!isZeroBounds || !currentActive)) {
      this.activeHostWindow = hostWindow;
      this.watchHostWindowLifecycle(hostWindow);
    }

    this.currentBounds = nextBounds;
    this.syncViewLayout(isZeroBounds ? undefined : hostWindow);
  }

  public setVisible(visible: boolean, hostWindow?: SocialHostWindowLike | null): void {
    const nextVisible = Boolean(visible);
    const currentActive = this.getActiveHostWindow();

    // Ignore stale hide from a different window when another window (e.g. popout) currently owns the view
    if (!nextVisible && hostWindow && currentActive && hostWindow !== currentActive) {
      this.detachHostWindow(hostWindow);
      return;
    }

    if (nextVisible && hostWindow && !hostWindow.isDestroyed()) {
      this.activeHostWindow = hostWindow;
      this.watchHostWindowLifecycle(hostWindow);
    }

    this.viewVisible = nextVisible;
    if (this.viewVisible && this.activeAccountId) {
      const active = this.findAccount(this.activeAccountId);
      if (active) {
        this.ensureAccountView(active);
      }
    }
    this.syncViewLayout(nextVisible ? hostWindow : undefined);
    this.hooks.onStateChanged?.(this.getState());
  }

  /**
   * Returns true if `webContentsId` belongs to an isolated Social Browser partition tab.
   */
  public isPartitionWebContents(webContentsId: number): boolean {
    return this.webContentsToAccountId.has(webContentsId);
  }

  /**
   * Handle a web notification forwarded from a partition preload via IPC.
   * Resolves the account strictly from the sender's `webContentsId` and validates
   * against the authoritative `WebContents.getURL()` (never trusting page-supplied identity or origin).
   */
  public async handlePartitionNotificationByWebContentsId(
    webContentsId: number,
    payload: PartitionNotificationPayload,
    now = Date.now()
  ) {
    const accountId = this.webContentsToAccountId.get(webContentsId);
    if (!accountId) {
      return { accepted: false as const, reason: 'unknown_webcontents' as const };
    }
    const account = this.findAccount(accountId);
    if (!account) {
      return { accepted: false as const, reason: 'account_not_found' as const };
    }

    const view = this.views.get(accountId);
    const authoritativeUrl = view && !view.webContents.isDestroyed() ? view.webContents.getURL() : payload.url;
    const outcome = await this.captureService.capturePartitionNotification(
      account,
      { ...payload, url: authoritativeUrl },
      this.settings,
      now
    );
    if (outcome.accepted) {
      account.lastNotificationAt = outcome.event.timestamp;
      account.updatedAt = now;
      this.persistAndEmit();
      this.hooks.onNotificationCaptured?.(outcome.event);
    }
    return outcome;
  }

  /**
   * SAFE MODE (DEFAULT): Switch to the account's tab, optionally navigate to an allowlisted conversation URL,
   * and prefill the draft text into the composer so the USER reviews and presses Send manually.
   */
  public async prefillDraft(
    request: SocialDraftPrefillRequest,
    hostWindow?: SocialHostWindowLike | null
  ): Promise<SocialDraftPrefillResult> {
    const account = this.findAccount(request.accountId);
    if (!account) {
      return {
        ok: false,
        mode: 'prefill_only',
        navigated: false,
        prefilled: false,
        reason: 'account_not_found',
      };
    }

    if (hostWindow && !hostWindow.isDestroyed()) {
      this.activeHostWindow = hostWindow;
      this.watchHostWindowLifecycle(hostWindow);
    }

    this.activeAccountId = account.id;
    const view = this.ensureAccountView(account);
    if (!view || view.webContents.isDestroyed()) {
      return {
        ok: false,
        mode: 'prefill_only',
        navigated: false,
        prefilled: false,
        reason: 'view_unavailable',
      };
    }

    this.syncViewLayout(hostWindow);
    const res = await executeSafeDraftPrefill(account, view.webContents, request, this.replyGuard);
    this.persistAndEmit();
    return res;
  }

  /**
   * APPROVED SEND: After the user explicitly approves a draft for a specific message and has accepted
   * the per-account ban-risk consent, opens the conversation, verifies recipient title, types text,
   * and presses Send. Aborts on recipient mismatch, challenge/login wall, rate limit, or kill switch.
   */
  public async executeApprovedSend(
    request: SocialApprovedSendRequest,
    now = Date.now(),
    hostWindow?: SocialHostWindowLike | null
  ): Promise<SocialApprovedSendResult> {
    const account = this.findAccount(request.accountId);
    const mode: SocialApprovedSendResult['mode'] = request.isAutoStockReply ? 'auto_stock_reply' : 'approved_send';
    if (!account) {
      return {
        ok: false,
        mode,
        status: 'blocked',
        navigated: false,
        reason: 'account_not_found',
      };
    }

    if (hostWindow && !hostWindow.isDestroyed()) {
      this.activeHostWindow = hostWindow;
      this.watchHostWindowLifecycle(hostWindow);
    }

    this.activeAccountId = account.id;
    const view = this.ensureAccountView(account);
    if (!view || view.webContents.isDestroyed()) {
      return {
        ok: false,
        mode,
        status: 'failed',
        navigated: false,
        reason: 'view_unavailable',
      };
    }

    this.syncViewLayout(hostWindow);

    const result = await executeGuardedSocialSend({
      account,
      settings: this.settings,
      webContents: view.webContents,
      request,
      triageStore: this.triageStore,
      now,
      callbacks: {
        onFailureIncrement: (acct, reason) => {
          acct.consecutiveSendFailures += 1;
          acct.updatedAt = now;
          if (acct.consecutiveSendFailures >= AUTO_TRIP_FAILURE_THRESHOLD) {
            acct.sendKillSwitch = true;
            acct.autoTripReason = `auto_tripped_after_${AUTO_TRIP_FAILURE_THRESHOLD}_failures:${reason}`;
            void this.dispatchNativeNotification?.({
              title: `${acct.label}: Sending auto-paused`,
              body: `Stopped after ${AUTO_TRIP_FAILURE_THRESHOLD} consecutive send failures (${reason}).`,
              route: '/social-browser',
            });
            return { autoTripped: true };
          }
          return { autoTripped: false };
        },
        onSendSuccess: (acct) => {
          acct.consecutiveSendFailures = 0;
          acct.autoTripReason = null;
          acct.updatedAt = now;
        },
        onChallengeDetected: async (acct, challenge) => {
          acct.sendKillSwitch = true;
          acct.autoTripReason = challenge.kind ?? 'challenge_detected';
          acct.updatedAt = now;
          this.hooks.onChallengeDetected?.({ accountId: acct.id, label: acct.label, challenge });
          await this.dispatchNativeNotification?.({
            title: `${acct.label}: Action required`,
            body: challenge.detail || 'Login wall or verification checkpoint detected. Sending paused.',
            route: '/social-browser',
          });
        },
        checkExternalKillSwitch: this.hooks.checkExternalKillSwitch,
      },
    });

    if (result.autoTripped) {
      await this.triageStore.syncBrowserConsent?.(account);
      await this.triageStore.syncAutoStockPolicyRule(account, now);
    }

    await this.refreshAuditCache();
    this.persistAndEmit();
    return result;
  }

  /**
   * AUTO STOCK REPLY (LOW-VALUE ONLY, OFF BY DEFAULT):
   * Evaluates strict per-account, consent, triage-class, loop-cap, and risk-flag guardrails before
   * dispatching the user's configured stock reply template through `executeApprovedSend`.
   */
  public async tryAutoStockReply(
    input: SocialAutoStockReplyInput,
    now = Date.now()
  ): Promise<SocialApprovedSendResult> {
    const account = this.findAccount(input.accountId);
    if (!account) {
      return {
        ok: false,
        mode: 'auto_stock_reply',
        status: 'blocked',
        navigated: false,
        reason: 'account_not_found',
      };
    }

    const evaluation = evaluateAutoStockReplyEligibility({
      account,
      settings: this.settings,
      senderId: input.contactId,
      senderName: input.senderName,
      titleText: input.titleText,
      bodyText: input.bodyText,
      triageClass: input.triageClass,
      isGroupChat: input.isGroupChat,
      isKnownOrSavedContact: input.isKnownOrSavedContact,
      isAutoReplyMessage: input.isAutoReplyMessage,
    });

    if (!evaluation.eligible) {
      const audit = await this.triageStore.appendAuditLog({
        eventType: 'policy_evaluated',
        accountId: account.id,
        itemId: input.itemId,
        actor: 'auto_stock_reply',
        decision: 'blocked',
        reason: evaluation.reasons.join(','),
        meta: {
          triageClass: input.triageClass,
          riskFlags: evaluation.riskFlags,
          senderName: input.senderName,
        },
        timestamp: now,
      });
      await this.refreshAuditCache();
      this.hooks.onStateChanged?.(this.getState());
      return {
        ok: false,
        mode: 'auto_stock_reply',
        status: 'blocked',
        navigated: false,
        reason: evaluation.reasons[0] ?? 'ineligible_for_auto_stock_reply',
        auditEntryId: audit.id,
      };
    }

    return this.executeApprovedSend(
      {
        accountId: account.id,
        approvalId: `auto_stock:${account.id}:${input.itemId || now}`,
        intendedRecipient: input.senderName,
        contactId: input.contactId,
        targetUrl: input.targetUrl,
        text: account.autoStockReply.template,
        itemId: input.itemId,
        isAutoStockReply: true,
        replyingToAutoReply: input.isAutoReplyMessage,
      },
      now
    );
  }

  public async getAuditLog(limit = 100): Promise<SocialTriageAuditEntry[]> {
    const entries = await this.triageStore.listAuditLog(limit);
    this.cachedAuditLog = entries.slice(0, 50);
    return entries;
  }

  public disposeAll(): void {
    for (const [accountId, view] of this.views.entries()) {
      this.detachViewFromCurrentHost(accountId, view);
      try {
        view.webContents.close?.();
      } catch {
        // ignore
      }
    }
    this.views.clear();
    this.attachedHostByAccount.clear();
    this.webContentsToAccountId.clear();
    this.configuredPartitions.clear();
    this.activeHostWindow = null;
    this.viewVisible = false;
  }

  public getReplyPolicy(accountId?: string) {
    const account = accountId
      ? this.findAccount(accountId)
      : this.activeAccountId
        ? this.findAccount(this.activeAccountId)
        : null;
    return buildEffectiveReplyPolicy(account);
  }
}
