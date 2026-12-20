/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { webContents, session, type App, type Session, type WebContents, type HandlerDetails } from 'electron';
import { ipcBridge } from '@/common';
import { BROWSER_PARTITION_PREFIX } from '@/common/browser/constants';
import { BROWSER_SESSION_PARTITION } from '@/common/config/constants';
import { getCdpBridgeHandle } from '@process/utils/cdpBridgeRegistry';

const configuredPartitions = new Set<string>();
const knownBrowserSessions = new WeakSet<Session>();
const sessionChromeUserAgents = new WeakMap<Session, string>();
let webviewHandlersInstalled = false;

const OAUTH_EXACT_HOSTS = new Set([
  'accounts.google.com',
  'accounts.youtube.com',
  'myaccount.google.com',
  'gds.google.com',
  'appleid.apple.com',
  'login.microsoftonline.com',
  'login.live.com',
]);

const OAUTH_SUFFIX_HOSTS = ['.auth0.com', '.okta.com', '.clerk.accounts.dev'];

const SOCIAL_AUTH_HOST_PATH_RULES: Array<{ hosts: string[]; pathPrefixes: string[] }> = [
  {
    hosts: ['facebook.com', 'www.facebook.com', 'm.facebook.com'],
    pathPrefixes: ['/login', '/dialog/oauth', '/checkpoint', '/two_step_verification', '/privacy/consent'],
  },
  {
    hosts: ['instagram.com', 'www.instagram.com'],
    pathPrefixes: ['/accounts/login', '/oauth', '/challenge'],
  },
  {
    hosts: ['github.com', 'www.github.com'],
    pathPrefixes: ['/login', '/sessions'],
  },
  {
    hosts: ['twitter.com', 'www.twitter.com', 'x.com', 'www.x.com'],
    pathPrefixes: ['/i/oauth', '/oauth', '/i/flow/login'],
  },
  {
    hosts: ['linkedin.com', 'www.linkedin.com'],
    pathPrefixes: ['/oauth', '/uas/login'],
  },
];

const GENERIC_OAUTH_PATH_PATTERN = /\/(?:oauth2?|authorize|signin|sign-in|sso)(?:\/|$)/i;
const FACEBOOK_VERSIONED_OAUTH_PATTERN = /^\/v\d+(?:\.\d+)?\/dialog\/oauth(?:\/|$)/i;

/**
 * Strips Electron and custom app tokens from a Chromium User-Agent string so
 * identity providers (such as Google/Gmail) recognize the embedded browser as
 * standard Chrome.
 */
export function buildChromeUserAgent(rawUserAgent: string): string {
  if (!rawUserAgent) return '';
  return rawUserAgent
    .replace(/\s*Electron\/[^\s]+/gi, '')
    .replace(/(\(KHTML,\s*like Gecko\)\s+)(?:(?!Chrome\/)[^\s]+\s+)+(Chrome\/)/i, '$1$2')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Extracts the Chrome major version from a User-Agent string, if present.
 */
export function extractChromeMajorVersion(userAgent: string): string | null {
  const match = userAgent.match(/Chrome\/(\d+)/i);
  return match ? match[1] : null;
}

/**
 * Replaces the Electron brand in a Sec-CH-UA header with Google Chrome so
 * Client Hints remain consistent with the overridden Chrome User-Agent.
 */
export function sanitizeSecChUaHeader(headerValue: string, chromeMajorVersion: string | null): string {
  if (!headerValue) return headerValue;
  if (!/Electron/i.test(headerValue)) return headerValue;

  const replacement = chromeMajorVersion ? `"Google Chrome";v="${chromeMajorVersion}"` : '';
  const parts = headerValue
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => (/^"Electron"/i.test(part) ? replacement : part))
    .filter(Boolean);

  return parts.join(', ');
}

/**
 * Returns true if the partition belongs to AIonUI's persistent in-app browser.
 */
export function isBrowserPartition(partition: string | undefined): boolean {
  if (!partition) return false;
  return partition === BROWSER_SESSION_PARTITION || partition.startsWith(BROWSER_PARTITION_PREFIX);
}

/**
 * Determines whether a popup URL is an OAuth/sign-in flow that should open in a
 * dedicated popup window sharing the same persistent browser session.
 */
export function isOAuthPopupUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  if (/^about:blank$/i.test(trimmed)) {
    // OAuth JS SDKs (Google Identity Services, Facebook SDK) commonly open
    // about:blank first and then navigate the returned WindowProxy.
    return true;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return false;
  }

  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname.toLowerCase();

  if (OAUTH_EXACT_HOSTS.has(host)) {
    return true;
  }

  if (OAUTH_SUFFIX_HOSTS.some((suffix) => host.endsWith(suffix))) {
    return true;
  }

  if (
    (host === 'facebook.com' || host === 'www.facebook.com' || host === 'm.facebook.com') &&
    FACEBOOK_VERSIONED_OAUTH_PATTERN.test(pathname)
  ) {
    return true;
  }

  for (const rule of SOCIAL_AUTH_HOST_PATH_RULES) {
    if (rule.hosts.includes(host) && rule.pathPrefixes.some((prefix) => pathname.startsWith(prefix))) {
      return true;
    }
  }

  if (GENERIC_OAUTH_PATH_PATTERN.test(pathname)) {
    return true;
  }

  if (parsed.searchParams.has('client_id') && parsed.searchParams.has('redirect_uri')) {
    return true;
  }

  return false;
}

/**
 * Configures a persistent in-app browser Electron session with a standard
 * Chrome User-Agent and sanitized Sec-CH-UA headers. Safe to call repeatedly.
 */
export function configureBrowserSession(partition: string = BROWSER_SESSION_PARTITION): void {
  if (!isBrowserPartition(partition)) return;
  if (!session || typeof session.fromPartition !== 'function') return;

  const ses = session.fromPartition(partition);
  if (!ses) return;

  knownBrowserSessions.add(ses);

  if (configuredPartitions.has(partition)) {
    return;
  }
  configuredPartitions.add(partition);

  const rawUa = typeof ses.getUserAgent === 'function' ? ses.getUserAgent() : '';
  const chromeUa = buildChromeUserAgent(rawUa);
  const chromeMajor = extractChromeMajorVersion(chromeUa);

  if (chromeUa && typeof ses.setUserAgent === 'function') {
    ses.setUserAgent(chromeUa);
    sessionChromeUserAgents.set(ses, chromeUa);
  }

  if (ses.webRequest && typeof ses.webRequest.onBeforeSendHeaders === 'function') {
    ses.webRequest.onBeforeSendHeaders((details, callback) => {
      const requestHeaders = { ...details.requestHeaders };

      if (chromeUa) {
        const uaKey = Object.keys(requestHeaders).find((k) => k.toLowerCase() === 'user-agent') || 'User-Agent';
        requestHeaders[uaKey] = chromeUa;
      }

      const secChUaKey = Object.keys(requestHeaders).find((k) => k.toLowerCase() === 'sec-ch-ua');
      if (secChUaKey && typeof requestHeaders[secChUaKey] === 'string') {
        requestHeaders[secChUaKey] = sanitizeSecChUaHeader(requestHeaders[secChUaKey], chromeMajor);
      }

      callback({ requestHeaders });
    });
  }
}

/**
 * Builds the Electron window-open decision for an in-app browser webview.
 * OAuth popups open in a sandboxed child window sharing the same persistent
 * session; regular http(s) links load in-place inside the webview.
 */
export function handleBrowserWindowOpen(
  contents: Pick<WebContents, 'session' | 'loadURL'>,
  details: Pick<HandlerDetails, 'url'>
): { action: 'allow'; overrideBrowserWindowOptions: Electron.BrowserWindowConstructorOptions } | { action: 'deny' } {
  const targetUrl = details.url || '';

  if (isOAuthPopupUrl(targetUrl)) {
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        width: 520,
        height: 700,
        autoHideMenuBar: true,
        webPreferences: {
          session: contents.session,
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
        },
      },
    };
  }

  if (/^https?:\/\//i.test(targetUrl)) {
    void contents.loadURL(targetUrl).catch(() => {
      // Ignore navigation cancellation errors
    });
  }

  return { action: 'deny' };
}

/**
 * Installs main-process listeners for in-app browser webviews so every browser
 * partition gets the Chrome User-Agent override and OAuth popup handling.
 */
export function installBrowserWebviewHandlers(electronApp: Pick<App, 'on'>): void {
  configureBrowserSession(BROWSER_SESSION_PARTITION);

  if (webviewHandlersInstalled) return;
  webviewHandlersInstalled = true;

  electronApp.on('web-contents-created', (_event, contents) => {
    if (contents.getType() !== 'webview') return;
    if (!knownBrowserSessions.has(contents.session)) return;

    const chromeUa =
      sessionChromeUserAgents.get(contents.session) || buildChromeUserAgent(contents.getUserAgent?.() || '');
    if (chromeUa && typeof contents.setUserAgent === 'function') {
      contents.setUserAgent(chromeUa);
    }

    contents.setWindowOpenHandler((details) => handleBrowserWindowOpen(contents, details));

    contents.on('did-create-window', (popupWindow) => {
      const popupWc = popupWindow.webContents;
      if (chromeUa && typeof popupWc.setUserAgent === 'function') {
        popupWc.setUserAgent(chromeUa);
      }
      popupWc.setWindowOpenHandler((details) => handleBrowserWindowOpen(popupWc, details));
    });
  });
}

/**
 * Resets internal handler state for unit testing.
 */
export function resetBrowserSessionConfigForTests(): void {
  configuredPartitions.clear();
  webviewHandlersInstalled = false;
}

/**
 * Finds the active in-app browser webview webContents.
 */
export function findBrowserWebContents(): WebContents | undefined {
  const all = webContents.getAllWebContents();
  return all.find((wc) => !wc.isDestroyed() && wc.getType() === 'webview');
}

/**
 * Ensures the built-in browser panel and webview are mounted and ready.
 * If the preview panel is closed, emits preview.open to trigger the in-app browser
 * and waits for the webview to register before resolving.
 */
export async function ensureInAppBrowserOpen(
  targetUrl?: string,
  timeoutMs: number = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST) ? 500 : 10000
): Promise<WebContents> {
  const existing = findBrowserWebContents();
  if (existing) {
    return existing;
  }

  const initialUrl = targetUrl?.trim() || 'about:blank';
  let formattedUrl = initialUrl;
  if (!/^https?:\/\//i.test(formattedUrl) && !/^about:/i.test(formattedUrl) && !/^file:\/\//i.test(formattedUrl)) {
    formattedUrl = `https://${formattedUrl}`;
  }

  // Instruct renderer to open the built-in browser preview tab
  try {
    ipcBridge.preview.open.emit({
      content: formattedUrl,
      content_type: 'browser',
      metadata: {
        title: 'Browser',
      },
    });
  } catch (err) {
    console.warn('[browserLauncherHelper] Could not emit preview.open:', err);
  }

  // Poll for the webview WebContents to be created by the renderer
  const startTime = Date.now();
  const pollInterval = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST) ? 50 : 200;

  while (Date.now() - startTime < timeoutMs) {
    await new Promise((resolve) => setTimeout(resolve, pollInterval));
    const wc = findBrowserWebContents();
    if (wc) {
      // Auto-attach single-target CDP bridge if handle is ready
      try {
        const handle = getCdpBridgeHandle();
        if (handle) {
          handle.attach(wc.id);
        }
      } catch {
        // Best effort
      }

      return wc;
    }
  }

  throw new Error('Failed to activate built-in browser: Webview did not become ready in time.');
}

/**
 * Commits all session cookies and local storage to the persistent partition on disk.
 */
export async function flushBrowserSessionData(): Promise<void> {
  try {
    if (session && typeof session.fromPartition === 'function') {
      const ses = session.fromPartition(BROWSER_SESSION_PARTITION);
      if (ses?.cookies?.flushStore) {
        await ses.cookies.flushStore();
      }
    }
  } catch (err) {
    if (process.env.NODE_ENV !== 'test' && !process.env.VITEST) {
      console.warn('[browserLauncherHelper] Failed to flush browser session cookies:', err);
    }
  }
}
