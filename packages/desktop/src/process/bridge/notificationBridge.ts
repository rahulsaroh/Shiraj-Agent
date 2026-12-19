/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * System Notification Module
 *
 * Provides showNotification() for direct use in main process,
 * and registers an IPC provider so renderer can invoke it cross-process.
 */

import { getPlatformServices } from '@/common/platform';
import { ipcBridge } from '@/common';
import { electronApp, electronBrowserWindow, electronNotification } from '@/common/electronSafe';
import { ProcessConfig } from '@process/utils/initStorage';
import type { BrowserWindow, Notification as ElectronNotificationInstance } from 'electron';
import path from 'path';
import fs from 'fs';
import { createLogger } from '@/common/utils/logger';
const logger = createLogger('notificationBridge');

// Main window reference, used to gate on focus and to focus + navigate on click.
let mainWindowRef: BrowserWindow | null = null;
let windowCreatorRef: (() => void) | null = null;

// Retain strong references to active Electron Notification instances so V8
// garbage collection cannot collect them before the user clicks the toast
// (a well-known Electron/Windows issue where click listeners silently stop firing).
const MAX_ACTIVE_NOTIFICATIONS = 50;
const activeNotifications = new Set<ElectronNotificationInstance>();

export const setNotificationMainWindow = (win: BrowserWindow): void => {
  mainWindowRef = win;
};

export const setNotificationWindowCreator = (creator: (() => void) | null): void => {
  windowCreatorRef = creator;
};

/** @internal Exposed for unit tests to inspect retained notifications. */
export const getActiveNotificationCount = (): number => activeNotifications.size;

/** @internal Exposed for unit tests to clear retained notifications. */
export const clearActiveNotifications = (): void => {
  activeNotifications.clear();
};

const retainNotification = (notification: ElectronNotificationInstance): void => {
  if (activeNotifications.size >= MAX_ACTIVE_NOTIFICATIONS) {
    const oldest = activeNotifications.values().next().value;
    if (oldest) {
      activeNotifications.delete(oldest);
    }
  }
  activeNotifications.add(notification);
};

const bringWindowToForeground = (win: BrowserWindow): void => {
  if (win.isMinimized()) {
    win.restore();
  }
  win.show();
  if (process.platform === 'win32') {
    const wasAlwaysOnTop = typeof win.isAlwaysOnTop === 'function' ? win.isAlwaysOnTop() : false;
    if (!wasAlwaysOnTop && typeof win.setAlwaysOnTop === 'function') {
      win.setAlwaysOnTop(true);
    }
    if (typeof win.moveTop === 'function') {
      win.moveTop();
    }
    win.focus();
    if (!wasAlwaysOnTop && typeof win.setAlwaysOnTop === 'function') {
      win.setAlwaysOnTop(false);
    }
    return;
  }
  if (process.platform === 'darwin') {
    if (electronApp?.dock) {
      void electronApp.dock.show();
    }
    if (typeof electronApp?.focus === 'function') {
      electronApp.focus({ steal: true });
    }
  }
  win.focus();
};

const resolveOrCreateMainWindow = (): { win: BrowserWindow | null; created: boolean } => {
  if (mainWindowRef && !mainWindowRef.isDestroyed()) {
    return { win: mainWindowRef, created: false };
  }
  const existing = electronBrowserWindow?.getAllWindows?.().find((w) => !w.isDestroyed()) ?? null;
  if (existing) {
    mainWindowRef = existing;
    return { win: existing, created: false };
  }
  if (windowCreatorRef) {
    windowCreatorRef();
    if (mainWindowRef && !mainWindowRef.isDestroyed()) {
      return { win: mainWindowRef, created: true };
    }
  }
  return { win: null, created: false };
};

/**
 * Get app icon path for notifications
 */
const getNotificationIcon = (): string | undefined => {
  try {
    const resourcesPath = getPlatformServices().paths.isPackaged()
      ? process.resourcesPath
      : path.join(process.cwd(), 'resources');
    const iconPath = path.join(resourcesPath, 'app.png');
    if (fs.existsSync(iconPath)) {
      return iconPath;
    }
  } catch {
    // Ignore icon error, notification will still show
  }
  return undefined;
};

/**
 * Show a system notification.
 * Can be called directly from main process or via IPC from renderer.
 *
 * Skips when `system.notificationEnabled` is off, or when the main window is
 * already focused (no nagging). When a real Electron notification is available,
 * clicking it focuses the main window and emits `notification.clicked` so the
 * renderer can navigate to the originating conversation.
 *
 * In non-Electron mode this falls back to the platform service, which is a no-op.
 */
export async function showNotification({
  title,
  body,
  conversation_id,
  run_id,
  route,
}: {
  title: string;
  body: string;
  conversation_id?: string;
  run_id?: string;
  route?: string;
}): Promise<void> {
  // Check if notification is enabled
  const notificationEnabled = await ProcessConfig.get('system.notificationEnabled');
  if (notificationEnabled === false) {
    logger.info('[Notification] Skipped: notifications are disabled in settings');
    return;
  }

  // Do not notify while the user is already looking at the app.
  if (mainWindowRef && !mainWindowRef.isDestroyed() && mainWindowRef.isFocused()) {
    logger.info('[Notification] Skipped: main window is focused');
    return;
  }

  const iconPath = getNotificationIcon();

  // Prefer a real Electron notification so the click can focus + navigate.
  if (electronNotification) {
    try {
      const notification = new electronNotification({ title, body, ...(iconPath ? { icon: iconPath } : {}) });
      const release = () => {
        activeNotifications.delete(notification);
      };
      retainNotification(notification);
      notification.on('click', () => {
        release();
        const clickPayload = {
          ...(conversation_id !== undefined ? { conversation_id } : {}),
          ...(run_id !== undefined ? { run_id } : {}),
          ...(route !== undefined ? { route } : {}),
        };
        logger.info('[Notification] Clicked:', clickPayload);
        const { win, created } = resolveOrCreateMainWindow();
        if (win && !win.isDestroyed()) {
          bringWindowToForeground(win);
          if (
            created &&
            win.webContents &&
            typeof win.webContents.isLoading === 'function' &&
            win.webContents.isLoading()
          ) {
            win.webContents.once('did-finish-load', () => {
              ipcBridge.notification.clicked.emit(clickPayload);
            });
            return;
          }
        }
        ipcBridge.notification.clicked.emit(clickPayload);
      });
      notification.on('close', release);
      notification.on('failed', (_event, error) => {
        release();
        logger.error('[Notification] Native notification failed:', error);
      });
      notification.show();
      logger.info(`[Notification] show() called (isSupported=${electronNotification.isSupported()})`);
    } catch (error) {
      console.error('[Notification] Error creating notification:', error);
    }
    return;
  }

  // Non-Electron fallback (no-op in node mode).
  try {
    getPlatformServices().notification.send({ title, body, icon: iconPath });
  } catch (error) {
    console.error('[Notification] Error creating notification:', error);
  }
}

/**
 * Register IPC provider so renderer can trigger notifications cross-process.
 */
export function initNotificationBridge(): void {
  ipcBridge.notification.show.provider(async (options) => {
    await showNotification(options);
  });
}
