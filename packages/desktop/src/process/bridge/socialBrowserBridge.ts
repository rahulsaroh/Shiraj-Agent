/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { BrowserWindow, ipcMain, type IpcMainInvokeEvent } from 'electron';
import {
  SOCIAL_BROWSER_CHANNELS,
  SOCIAL_PARTITION_NOTIFICATION_CHANNEL,
  type AddSocialAccountInput,
  type NavigateSocialAccountInput,
  type PartitionNotificationPayload,
  type RecordBanRiskConsentInput,
  type RenameSocialAccountInput,
  type SetSocialAccountMutedInput,
  type SetSocialSendKillSwitchInput,
  type SocialApprovedSendRequest,
  type SocialAutoStockReplyInput,
  type SocialBrowserBounds,
  type SocialBrowserIpcResult,
  type SocialBrowserSettings,
  type SocialDraftPrefillRequest,
  type UpdateSocialSendPolicyInput,
} from '@/common/socialBrowser';
import { createLogger } from '@/common/utils/logger';
import {
  getSocialBrowserManager,
  type SocialBrowserManager,
  type SocialHostWindowLike,
} from '../services/socialBrowser';

const logger = createLogger('socialBrowserBridge');

function ok<T>(data: T): SocialBrowserIpcResult<T> {
  return { ok: true, data };
}

function fail(err: unknown): SocialBrowserIpcResult<never> {
  return {
    ok: false,
    error: err instanceof Error ? err.message : String(err),
  };
}

function broadcastToRenderers(channel: string, payload: unknown): void {
  try {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
        win.webContents.send(channel, payload);
      }
    }
  } catch (err) {
    logger.warn(`[socialBrowserBridge] Failed to broadcast ${channel}:`, err);
  }
}

let registered = false;

/**
 * Register main-process IPC handlers for the in-app Social Browser hub and isolated
 * partition notification capture. Call once from `initAllBridges()`.
 */
export function registerSocialBrowserBridge(customManager?: SocialBrowserManager): void {
  if (registered && !customManager) return;
  registered = true;

  const manager = customManager ?? getSocialBrowserManager();
  manager.setEventHooks({
    onStateChanged: (snapshot) => broadcastToRenderers(SOCIAL_BROWSER_CHANNELS.STATE_CHANGED, snapshot),
    onNotificationCaptured: (event) => broadcastToRenderers(SOCIAL_BROWSER_CHANNELS.NOTIFICATION_CAPTURED, event),
    onChallengeDetected: (payload) => broadcastToRenderers(SOCIAL_BROWSER_CHANNELS.CHALLENGE_DETECTED, payload),
  });

  // Partition preload -> main notification channel
  ipcMain.removeAllListeners(SOCIAL_PARTITION_NOTIFICATION_CHANNEL);
  ipcMain.on(SOCIAL_PARTITION_NOTIFICATION_CHANNEL, (event, rawPayload: unknown) => {
    const senderId = event.sender?.id;
    if (typeof senderId !== 'number') return;
    const senderUrl = typeof event.sender?.getURL === 'function' ? event.sender.getURL() : '';
    const payload = (
      rawPayload && typeof rawPayload === 'object' ? rawPayload : {}
    ) as Partial<PartitionNotificationPayload>;
    void manager
      .handlePartitionNotificationByWebContentsId(senderId, {
        title: typeof payload.title === 'string' ? payload.title : '',
        body: typeof payload.body === 'string' ? payload.body : '',
        tag: typeof payload.tag === 'string' ? payload.tag : null,
        timestamp: typeof payload.timestamp === 'number' ? payload.timestamp : Date.now(),
        // Always trust main-process WebContents URL rather than renderer-supplied URL
        url: senderUrl,
      })
      .catch((err) => {
        logger.warn('[socialBrowserBridge] Partition notification capture failed:', err);
      });
  });

  const resolveSenderHostWindow = (event: IpcMainInvokeEvent): SocialHostWindowLike | null => {
    try {
      if (typeof BrowserWindow?.fromWebContents !== 'function' || !event?.sender) {
        return null;
      }
      const win = BrowserWindow.fromWebContents(event.sender);
      if (!win || win.isDestroyed()) return null;
      return win as unknown as SocialHostWindowLike;
    } catch {
      return null;
    }
  };

  const safeHandle = (
    channel: string,
    handler: (senderWindow: SocialHostWindowLike | null, ...args: unknown[]) => Promise<unknown> | unknown
  ): void => {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async (event, ...args: unknown[]) => {
      try {
        if (typeof event.sender?.id === 'number' && manager.isPartitionWebContents(event.sender.id)) {
          return fail('Social partition webContents cannot invoke host control channels');
        }
        const senderWindow = resolveSenderHostWindow(event);
        return await handler(senderWindow, ...args);
      } catch (err) {
        return fail(err);
      }
    });
  };

  safeHandle(SOCIAL_BROWSER_CHANNELS.GET_STATE, async () => {
    await manager.getAuditLog(50);
    return ok(manager.getState());
  });

  safeHandle(SOCIAL_BROWSER_CHANNELS.ADD_ACCOUNT, (senderWindow, input) => {
    const account = manager.addAccount(input as AddSocialAccountInput, senderWindow);
    return ok(account);
  });

  safeHandle(SOCIAL_BROWSER_CHANNELS.REMOVE_ACCOUNT, async (_senderWindow, payload) => {
    const { accountId, clearSessionData } = (payload ?? {}) as { accountId: string; clearSessionData?: boolean };
    const removed = await manager.removeAccount(accountId, Boolean(clearSessionData));
    return ok(removed);
  });

  safeHandle(SOCIAL_BROWSER_CHANNELS.RENAME_ACCOUNT, (_senderWindow, input) => {
    const updated = manager.renameAccount(input as RenameSocialAccountInput);
    return updated ? ok(updated) : fail('Account not found or invalid label');
  });

  safeHandle(SOCIAL_BROWSER_CHANNELS.SET_ACCOUNT_MUTED, (_senderWindow, input) => {
    const updated = manager.setAccountMuted(input as SetSocialAccountMutedInput);
    return updated ? ok(updated) : fail('Account not found');
  });

  safeHandle(SOCIAL_BROWSER_CHANNELS.UPDATE_SETTINGS, (_senderWindow, patch) => {
    const settings = manager.updateSettings((patch ?? {}) as Partial<SocialBrowserSettings>);
    return ok(settings);
  });

  safeHandle(SOCIAL_BROWSER_CHANNELS.SELECT_ACCOUNT, (senderWindow, accountId) => {
    const account = manager.selectAccount(String(accountId ?? ''), senderWindow);
    return account ? ok(account) : fail('Account not found');
  });

  safeHandle(SOCIAL_BROWSER_CHANNELS.RELOAD_ACCOUNT, (senderWindow, accountId) => {
    return ok(manager.reloadAccount(String(accountId ?? ''), senderWindow));
  });

  safeHandle(SOCIAL_BROWSER_CHANNELS.NAVIGATE_ACCOUNT, async (senderWindow, input) => {
    const res = await manager.navigateAccount(input as NavigateSocialAccountInput, senderWindow);
    return res.ok ? ok(true) : fail(res.error ?? 'Navigation failed');
  });

  safeHandle(SOCIAL_BROWSER_CHANNELS.SET_BOUNDS, (senderWindow, bounds) => {
    manager.setBounds(bounds as SocialBrowserBounds, senderWindow);
    return ok(true);
  });

  safeHandle(SOCIAL_BROWSER_CHANNELS.SET_VISIBLE, (senderWindow, visible) => {
    manager.setVisible(Boolean(visible), senderWindow);
    return ok(true);
  });

  safeHandle(SOCIAL_BROWSER_CHANNELS.PREFILL_DRAFT, async (senderWindow, request) => {
    const res = await manager.prefillDraft(request as SocialDraftPrefillRequest, senderWindow);
    return ok(res);
  });

  safeHandle(SOCIAL_BROWSER_CHANNELS.RECORD_CONSENT, async (_senderWindow, input) => {
    const updated = await manager.recordBanRiskConsent(input as RecordBanRiskConsentInput);
    return updated ? ok(updated) : fail('Account not found');
  });

  safeHandle(SOCIAL_BROWSER_CHANNELS.UPDATE_SEND_POLICY, async (_senderWindow, input) => {
    const res = await manager.updateAccountSendPolicy(input as UpdateSocialSendPolicyInput);
    return res.ok && res.account ? ok(res.account) : fail(res.error ?? 'Failed to update send policy');
  });

  safeHandle(SOCIAL_BROWSER_CHANNELS.SET_SEND_KILL_SWITCH, async (_senderWindow, input) => {
    const updated = await manager.setAccountSendKillSwitch(input as SetSocialSendKillSwitchInput);
    return updated ? ok(updated) : fail('Account not found');
  });

  safeHandle(SOCIAL_BROWSER_CHANNELS.EXECUTE_APPROVED_SEND, async (senderWindow, request) => {
    // Auto-stock replies must enter strictly through TRY_AUTO_STOCK_REPLY eligibility checks.
    const sanitizedRequest: SocialApprovedSendRequest = {
      ...(request as SocialApprovedSendRequest),
      isAutoStockReply: false,
    };
    const res = await manager.executeApprovedSend(sanitizedRequest, undefined, senderWindow);
    return ok(res);
  });

  safeHandle(SOCIAL_BROWSER_CHANNELS.TRY_AUTO_STOCK_REPLY, async (_senderWindow, input) => {
    const res = await manager.tryAutoStockReply(input as SocialAutoStockReplyInput);
    return ok(res);
  });

  safeHandle(SOCIAL_BROWSER_CHANNELS.GET_AUDIT_LOG, async (_senderWindow, limit) => {
    const entries = await manager.getAuditLog(typeof limit === 'number' ? limit : 100);
    return ok(entries);
  });
}
