/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcRenderer, webFrame } from 'electron';
import { SOCIAL_PARTITION_NOTIFICATION_CHANNEL } from '../common/socialBrowser/ipcContract';
import {
  buildNotificationHookScript,
  isAllowedNotificationOrigin,
  MAX_SOCIAL_SNIPPET_LENGTH,
  MAX_SOCIAL_TITLE_LENGTH,
  truncateSnippet,
} from '../common/socialBrowser/rules';

function generateBridgeToken(): string {
  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

const bridgeToken = generateBridgeToken();
let activePort: MessagePort | null = null;

function forwardCapturedNotification(rawData: unknown): void {
  const data = rawData as Record<string, unknown> | null | undefined;
  if (!data || typeof data !== 'object') return;

  // Always read the authoritative preload-side URL (never trust page-supplied URL fields).
  const currentUrl =
    typeof window !== 'undefined' && typeof window.location?.href === 'string' ? window.location.href : '';
  if (!isAllowedNotificationOrigin(currentUrl)) return;

  const rawTitle = typeof data.title === 'string' ? data.title : '';
  const rawBody = typeof data.body === 'string' ? data.body : '';
  const rawTag = typeof data.tag === 'string' && data.tag.trim() ? data.tag.trim().slice(0, 128) : null;
  const rawTs = typeof data.timestamp === 'number' && Number.isFinite(data.timestamp) ? data.timestamp : Date.now();

  ipcRenderer.send(SOCIAL_PARTITION_NOTIFICATION_CHANNEL, {
    title: truncateSnippet(rawTitle, MAX_SOCIAL_TITLE_LENGTH),
    body: truncateSnippet(rawBody, MAX_SOCIAL_SNIPPET_LENGTH),
    tag: rawTag,
    timestamp: rawTs,
    url: currentUrl,
  });
}

const injectNotificationHook = async (): Promise<void> => {
  try {
    const installed = await webFrame.executeJavaScript(
      buildNotificationHookScript(bridgeToken, MAX_SOCIAL_SNIPPET_LENGTH)
    );
    if (!installed || typeof window === 'undefined' || typeof MessageChannel === 'undefined') return;

    activePort?.close();
    const channel = new MessageChannel();
    activePort = channel.port1;
    channel.port1.onmessage = (event: MessageEvent) => {
      forwardCapturedNotification(event.data);
    };
    channel.port1.start();

    const targetOrigin = window.location?.origin && window.location.origin !== 'null' ? window.location.origin : '*';
    window.postMessage({ __aionSocialNotifInit: bridgeToken }, targetOrigin, [channel.port2]);
  } catch {
    // Ignore frames that are tearing down or restrict script injection
  }
};

// Inject immediately during preload evaluation and again on DOMContentLoaded in case the document replaced globals.
void injectNotificationHook();
if (typeof window !== 'undefined') {
  window.addEventListener(
    'DOMContentLoaded',
    () => {
      void injectNotificationHook();
    },
    { once: true }
  );
}
