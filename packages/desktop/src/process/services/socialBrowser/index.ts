/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { BrowserWindow } from 'electron';
import { showNotification } from '../../bridge/notificationBridge';
import { SocialBrowserManager, type SocialHostWindowLike } from './socialBrowserManager';

export * from './accountStore';
export * from './draftPrefill';
export * from './inboxSink';
export * from './notificationCapture';
export * from './sendExecution';
export * from './socialBrowserManager';
export * from './triageStore';

let singletonManager: SocialBrowserManager | null = null;

export function getSocialBrowserManager(): SocialBrowserManager {
  if (!singletonManager) {
    singletonManager = new SocialBrowserManager({
      dispatchNativeNotification: async ({ title, body, route }) => {
        await showNotification({ title, body, route });
      },
    });
  }
  return singletonManager;
}

/**
 * Detach any Social Browser `WebContentsView` children hosted in `hostWindow` without tearing
 * down the underlying account partitions or background notification capture. Safe to call from
 * pop-out window lifecycle handlers even before the singleton manager is initialized.
 */
export function detachSocialBrowserHostWindow(hostWindow: BrowserWindow | SocialHostWindowLike | null): void {
  if (!singletonManager || !hostWindow) return;
  singletonManager.detachHostWindow(hostWindow);
}

export function resetSocialBrowserManagerForTests(): void {
  singletonManager?.disposeAll();
  singletonManager = null;
}
