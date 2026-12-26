/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { BrowserWindow } from 'electron';
import { setApplicationMainWindow } from '../bridge/applicationBridge';
import { setNotificationMainWindow } from '../bridge/notificationBridge';
import { setSocialBrowserMainWindow } from '../services/socialBrowser';
import { setOrgCardWindowMainWindow } from '../services/lifeos/orgCardWindowService';
import { setDeepLinkMainWindow } from './deepLink';
import { setTrayMainWindow } from './tray';

export const bindMainWindowReferences = (window: BrowserWindow): void => {
  setTrayMainWindow(window);
  setDeepLinkMainWindow(window);
  setApplicationMainWindow(window);
  setNotificationMainWindow(window);
  setSocialBrowserMainWindow(window);
  setOrgCardWindowMainWindow(window);
};

export const showAndFocusMainWindow = (window: BrowserWindow): void => {
  if (window.isMinimized()) {
    window.restore();
  }
  window.show();
  if (process.platform === 'win32') {
    // Windows blocks SetForegroundWindow from background processes (e.g. when a
    // toast notification is clicked while another app has focus). Briefly
    // toggling always-on-top around moveTop() + focus() reliably brings the
    // window to the foreground.
    const wasAlwaysOnTop = typeof window.isAlwaysOnTop === 'function' ? window.isAlwaysOnTop() : false;
    if (!wasAlwaysOnTop && typeof window.setAlwaysOnTop === 'function') {
      window.setAlwaysOnTop(true);
    }
    if (typeof window.moveTop === 'function') {
      window.moveTop();
    }
    window.focus();
    if (!wasAlwaysOnTop && typeof window.setAlwaysOnTop === 'function') {
      window.setAlwaysOnTop(false);
    }
    return;
  }
  window.focus();
};

export const showOrCreateMainWindow = ({
  mainWindow,
  createWindow,
}: {
  mainWindow: BrowserWindow | null | undefined;
  createWindow: () => void;
}): void => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    showAndFocusMainWindow(mainWindow);
    return;
  }

  createWindow();
};
