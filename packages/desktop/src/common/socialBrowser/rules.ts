/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  PartitionNotificationPayload,
  SocialBrowserSettings,
  SocialProvider,
  SocialReplyExecutionPolicy,
} from './types';

export const MAX_SOCIAL_SNIPPET_LENGTH = 280;
export const MAX_SOCIAL_TITLE_LENGTH = 160;
export const MAX_SOCIAL_DRAFT_LENGTH = 4000;
export const NOTIFICATION_DEDUP_BUCKET_MS = 30_000;
export const MAX_UNREAD_BADGE_COUNT = 9999;

/**
 * Toggle between wrapping the native `window.Notification` constructor with `{ silent: true }`
 * (false — kept on for live smoke testing) vs. returning a pure `EventTarget` stub that never
 * invokes Chromium's OS toast at all (true — flip after live smoke verification).
 */
export const SOCIAL_NOTIFICATION_USE_EVENT_TARGET_STUB = false;

export type SocialProviderConfig = {
  provider: SocialProvider;
  displayName: string;
  defaultUrl: string;
  /** Exact hostnames permitted to request/emit web notifications for this provider. */
  allowedHosts: readonly string[];
  /** Composer CSS selectors used for safe draft prefill and approved sends. */
  composerSelectors: readonly string[];
  /** Active conversation header selectors used to verify intended recipient before pressing Send. */
  headerTitleSelectors: readonly string[];
  /** Standard Send button selectors used ONLY after explicit per-message approval or eligible auto stock reply. */
  sendButtonSelectors: readonly string[];
};

export const SOCIAL_PROVIDER_CONFIGS: Record<SocialProvider, SocialProviderConfig> = {
  whatsapp: {
    provider: 'whatsapp',
    displayName: 'WhatsApp Web',
    defaultUrl: 'https://web.whatsapp.com/',
    allowedHosts: ['web.whatsapp.com'],
    composerSelectors: [
      'footer div[contenteditable="true"][role="textbox"]',
      'div[contenteditable="true"][data-tab="10"]',
      'div[contenteditable="true"][aria-label*="Type a message" i]',
    ],
    headerTitleSelectors: [
      '#main header span[dir="auto"][title]',
      '#main header [data-testid="conversation-info-header-chat-title"]',
      '#main header span[dir="auto"]',
    ],
    sendButtonSelectors: ['footer button[aria-label="Send"]', 'footer button[data-testid="compose-btn-send"]'],
  },
  instagram: {
    provider: 'instagram',
    displayName: 'Instagram',
    defaultUrl: 'https://www.instagram.com/direct/inbox/',
    allowedHosts: ['instagram.com', 'www.instagram.com'],
    composerSelectors: [
      'div[role="textbox"][contenteditable="true"][aria-label*="Message" i]',
      'textarea[placeholder*="Message" i]',
      'div[role="textbox"][contenteditable="true"]',
    ],
    headerTitleSelectors: ['main header h2', 'main header span[dir="auto"]', 'div[role="main"] header a span'],
    sendButtonSelectors: ['div[role="button"][aria-label="Send"]', 'button[type="submit"]'],
  },
  facebook: {
    provider: 'facebook',
    displayName: 'Facebook',
    defaultUrl: 'https://www.facebook.com/messages/',
    allowedHosts: ['facebook.com', 'www.facebook.com', 'm.facebook.com'],
    composerSelectors: [
      'div[role="textbox"][contenteditable="true"][aria-label*="Message" i]',
      'div[role="textbox"][contenteditable="true"][aria-label*="Write a comment" i]',
      'div[role="textbox"][contenteditable="true"]',
    ],
    headerTitleSelectors: [
      'div[role="main"] h2 span',
      'div[role="main"] header h1',
      'div[role="main"] a[role="link"] span',
    ],
    sendButtonSelectors: [
      'div[aria-label="Press enter to send"][role="button"]',
      'div[aria-label="Send"][role="button"]',
      'button[aria-label="Send"]',
    ],
  },
  messenger: {
    provider: 'messenger',
    displayName: 'Messenger',
    defaultUrl: 'https://www.messenger.com/',
    allowedHosts: ['messenger.com', 'www.messenger.com'],
    composerSelectors: [
      'div[role="textbox"][contenteditable="true"][aria-label*="Message" i]',
      'div[role="textbox"][contenteditable="true"]',
    ],
    headerTitleSelectors: [
      'div[role="main"] h2 span',
      'div[role="main"] header h1',
      'div[role="main"] a[role="link"] span',
    ],
    sendButtonSelectors: [
      'div[aria-label="Press enter to send"][role="button"]',
      'div[aria-label="Send"][role="button"]',
      'button[aria-label="Send"]',
    ],
  },
};

export const ALL_ALLOWED_NOTIFICATION_HOSTS: readonly string[] = Object.values(SOCIAL_PROVIDER_CONFIGS).flatMap(
  (cfg) => cfg.allowedHosts
);

export const DEFAULT_SOCIAL_BROWSER_SETTINGS: SocialBrowserSettings = {
  globalPaused: false,
  showNativeNotifications: true,
  enableTitleUnreadFallback: true,
};

export const SAFE_REPLY_EXECUTION_POLICY: SocialReplyExecutionPolicy = {
  mode: 'prefill_only',
  allowUnattendedSend: false,
  requirePerMessageApproval: true,
  requireRateLimitCheck: true,
  maxAutoReplyPerContact24h: 1,
  maxSendsPerAccountPerHour: 10,
  autoTripFailureThreshold: 3,
};

export function isSocialProvider(value: unknown): value is SocialProvider {
  return value === 'whatsapp' || value === 'instagram' || value === 'facebook' || value === 'messenger';
}

/**
 * Sanitize an account ID into a safe partition slug and build the Electron persistent partition name:
 * `persist:social-<provider>-<accountId>`.
 */
export function buildSocialPartition(provider: SocialProvider, accountId: string): string {
  const safeId = accountId
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '');
  if (!safeId) {
    throw new Error('Social account ID must contain at least one alphanumeric character');
  }
  return `persist:social-${provider}-${safeId}`;
}

/**
 * Strictly check whether an origin or URL is HTTPS and belongs to the allowlisted social hosts.
 * When `expectedProvider` is provided, restricts to that provider's host allowlist.
 */
export function isAllowedNotificationOrigin(originOrUrl: string, expectedProvider?: SocialProvider): boolean {
  if (!originOrUrl || typeof originOrUrl !== 'string') return false;
  let parsed: URL;
  try {
    parsed = new URL(originOrUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  const host = parsed.hostname.toLowerCase();
  const allowed = expectedProvider
    ? SOCIAL_PROVIDER_CONFIGS[expectedProvider].allowedHosts
    : ALL_ALLOWED_NOTIFICATION_HOSTS;
  return allowed.includes(host);
}

/**
 * Check whether a URL is safe to navigate to inside a Social Browser tab.
 * Permits HTTPS URLs (and `about:blank`) and blocks `file:`, `javascript:`, `data:`, and insecure HTTP.
 */
export function isAllowedNavigationUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (trimmed === 'about:blank') return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Normalize and truncate notification body snippets to a strict maximum length (default 280 chars).
 */
export function truncateSnippet(text: string | null | undefined, maxLength = MAX_SOCIAL_SNIPPET_LENGTH): string {
  if (!text) return '';
  const collapsed = String(text).replace(/\s+/g, ' ').trim();
  if (collapsed.length <= maxLength) return collapsed;
  if (maxLength <= 3) return collapsed.slice(0, maxLength);
  return `${collapsed.slice(0, maxLength - 3).trimEnd()}...`;
}

/**
 * Sanitize draft reply text before placing it into a composer (never executes commands or clicks send).
 */
export function sanitizeDraftText(text: string | null | undefined, maxLength = MAX_SOCIAL_DRAFT_LENGTH): string {
  if (!text) return '';
  let out = '';
  const str = String(text);
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    // Keep printable chars, tab (9), newline (10), carriage return (13); drop other control chars
    if (code >= 0x20 && code !== 0x7f) {
      out += str[i];
    } else if (code === 0x09 || code === 0x0a || code === 0x0d) {
      out += str[i];
    }
  }
  const cleaned = out.trim();
  if (cleaned.length <= maxLength) return cleaned;
  return cleaned.slice(0, maxLength);
}

/**
 * Parse unread badge counts from page titles like "(3) WhatsApp", "(12) Instagram", "(99+) Messenger".
 * Returns 0 when no unread prefix is present.
 */
export function parseUnreadCountFromTitle(title: string | null | undefined): number {
  if (!title || typeof title !== 'string') return 0;
  const match = /^\s*\(\s*(\d+)\+?\s*\)/.exec(title);
  if (!match) return 0;
  const parsed = Number.parseInt(match[1], 10);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.min(parsed, MAX_UNREAD_BADGE_COUNT);
}

/**
 * Build a deterministic dedup key for a captured web notification within a 30-second bucket.
 */
export function computeNotificationDedupKey(
  provider: SocialProvider,
  accountId: string,
  payload: Pick<PartitionNotificationPayload, 'title' | 'body' | 'tag' | 'timestamp'>
): string {
  const bucket = Math.floor(
    (Number.isFinite(payload.timestamp) ? payload.timestamp : Date.now()) / NOTIFICATION_DEDUP_BUCKET_MS
  );
  const normTag = payload.tag?.trim().toLowerCase() ?? '';
  const normTitle = truncateSnippet(payload.title, MAX_SOCIAL_TITLE_LENGTH).toLowerCase();
  const normBody = truncateSnippet(payload.body, MAX_SOCIAL_SNIPPET_LENGTH).toLowerCase();
  const discriminator = normTag ? `tag:${normTag}|t:${normTitle}|b:${normBody}` : `t:${normTitle}|b:${normBody}`;
  return `${provider}:${accountId}:${bucket}:${discriminator}`;
}

/**
 * Build the main-world notification interception script injected by `socialBrowserPreload.ts`.
 * Wraps `window.Notification` and `ServiceWorkerRegistration.prototype.showNotification`
 * and receives a private `MessagePort` during a one-time nonce-authenticated handshake
 * (with `stopImmediatePropagation`) so subsequent captures never broadcast the nonce on `window.postMessage`.
 * Returns `true` when freshly installed and `false` if already installed in this window.
 */
export function buildNotificationHookScript(
  bridgeToken: string,
  maxBodyLength = MAX_SOCIAL_SNIPPET_LENGTH,
  options?: { useEventTargetStub?: boolean }
): string {
  const tokenJson = JSON.stringify(bridgeToken);
  const maxLen = Math.max(16, Math.min(1000, Math.floor(maxBodyLength)));
  const useStub = Boolean(options?.useEventTargetStub ?? SOCIAL_NOTIFICATION_USE_EVENT_TARGET_STUB);
  return `(() => {
    const BRIDGE_TOKEN = ${tokenJson};
    const MAX_LEN = ${maxLen};
    const USE_EVENT_TARGET_STUB = ${useStub ? 'true' : 'false'};
    const HOOK_FLAG = '__aionSocialNotifHooked__';
    if (window[HOOK_FLAG]) return false;
    Object.defineProperty(window, HOOK_FLAG, { value: true, configurable: false, enumerable: false });

    let postToPreload = null;
    const pending = [];

    const onInit = (event) => {
      if (event.source !== window) return;
      const data = event.data;
      if (!data || typeof data !== 'object' || data.__aionSocialNotifInit !== BRIDGE_TOKEN) return;
      const port = event.ports && event.ports[0];
      if (!port || typeof port.postMessage !== 'function') return;
      event.stopImmediatePropagation();
      window.removeEventListener('message', onInit, true);
      postToPreload = port.postMessage.bind(port);
      while (pending.length > 0) {
        try {
          postToPreload(pending.shift());
        } catch {
          break;
        }
      }
    };
    window.addEventListener('message', onInit, true);

    const truncate = (value) => {
      const text = typeof value === 'string' ? value.replace(/\\s+/g, ' ').trim() : '';
      if (text.length <= MAX_LEN) return text;
      return text.slice(0, MAX_LEN - 3).trimEnd() + '...';
    };

    const emitCaptured = (title, options) => {
      try {
        const opts = options && typeof options === 'object' ? options : {};
        const payload = {
          title: truncate(String(title ?? '')),
          body: truncate(typeof opts.body === 'string' ? opts.body : ''),
          tag: typeof opts.tag === 'string' && opts.tag.trim() ? opts.tag.trim().slice(0, 128) : null,
          timestamp: typeof opts.timestamp === 'number' && Number.isFinite(opts.timestamp) ? opts.timestamp : Date.now(),
        };
        if (postToPreload) {
          postToPreload(payload);
        } else if (pending.length < 16) {
          pending.push(payload);
        }
      } catch {
        // Never break host page notification calls
      }
    };

    const createStubNotification = (title, options) => {
      const opts = options && typeof options === 'object' ? options : {};
      const stub = typeof EventTarget === 'function' ? new EventTarget() : {
        addEventListener() {},
        removeEventListener() {},
        dispatchEvent() { return true; },
      };
      stub.title = String(title ?? '');
      stub.body = typeof opts.body === 'string' ? opts.body : '';
      stub.tag = typeof opts.tag === 'string' ? opts.tag : '';
      stub.silent = true;
      stub.close = function close() {};
      return stub;
    };

    const NativeNotification = window.Notification;
    if (typeof NativeNotification === 'function') {
      const WrappedNotification = function Notification(title, options) {
        emitCaptured(title, options);
        if (USE_EVENT_TARGET_STUB) {
          return createStubNotification(title, options);
        }
        // Keep wrapped native Notification (silent: true) during live smoke testing;
        // set SOCIAL_NOTIFICATION_USE_EVENT_TARGET_STUB = true afterwards to eliminate duplicate OS toasts.
        try {
          const safeOpts = options && typeof options === 'object' ? Object.assign({}, options, { silent: true }) : { silent: true };
          return new NativeNotification(title, safeOpts);
        } catch {
          return createStubNotification(title, options);
        }
      };

      WrappedNotification.prototype = NativeNotification.prototype;
      Object.defineProperty(WrappedNotification, 'permission', {
        get() {
          return NativeNotification.permission;
        },
        configurable: true,
      });
      if ('maxActions' in NativeNotification) {
        Object.defineProperty(WrappedNotification, 'maxActions', {
          get() {
            return NativeNotification.maxActions;
          },
          configurable: true,
        });
      }
      WrappedNotification.requestPermission = function requestPermission(cb) {
        return NativeNotification.requestPermission(cb);
      };

      try {
        window.Notification = WrappedNotification;
      } catch {
        // Ignore non-writable Notification implementations
      }
    }

    if (typeof ServiceWorkerRegistration !== 'undefined' && ServiceWorkerRegistration.prototype && typeof ServiceWorkerRegistration.prototype.showNotification === 'function') {
      const nativeShow = ServiceWorkerRegistration.prototype.showNotification;
      ServiceWorkerRegistration.prototype.showNotification = function showNotification(title, options) {
        emitCaptured(title, options);
        return nativeShow.call(this, title, options);
      };
    }

    return true;
  })();`;
}
