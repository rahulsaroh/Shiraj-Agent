/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from 'react';

export const BROWSER_PANEL_DEFAULT_WIDTH = 540;
export const BROWSER_PANEL_MIN_WIDTH = 320;
export const BROWSER_PANEL_MAX_VIEWPORT_RATIO = 0.8;
export const BROWSER_PANEL_DEFAULT_URL = 'https://www.google.com';

const BROWSER_OPEN_STORAGE_KEY_PREFIX = 'aionui-browser-open:';
const BROWSER_URL_STORAGE_KEY_PREFIX = 'aionui-browser-url:';
const FALLBACK_VIEWPORT_WIDTH = 1280;

/**
 * Compute the maximum browser panel width in pixels based on 80% of the viewport width.
 */
export function getBrowserPanelMaxWidth(viewportWidth?: number): number {
  const width =
    typeof viewportWidth === 'number' && viewportWidth > 0
      ? viewportWidth
      : typeof window !== 'undefined' && window.innerWidth > 0
        ? window.innerWidth
        : FALLBACK_VIEWPORT_WIDTH;
  return Math.max(BROWSER_PANEL_MIN_WIDTH, Math.floor(width * BROWSER_PANEL_MAX_VIEWPORT_RATIO));
}

function getStorageKey(scopeKey: string): string {
  return `${BROWSER_OPEN_STORAGE_KEY_PREFIX}${scopeKey}`;
}

function readPersistedOpenState(scopeKey: string): boolean {
  if (!scopeKey || typeof localStorage === 'undefined') {
    return false;
  }
  try {
    return localStorage.getItem(getStorageKey(scopeKey)) === 'true';
  } catch {
    return false;
  }
}

function writePersistedOpenState(scopeKey: string, open: boolean): void {
  if (!scopeKey || typeof localStorage === 'undefined') {
    return;
  }
  try {
    if (open) {
      localStorage.setItem(getStorageKey(scopeKey), 'true');
    } else {
      localStorage.removeItem(getStorageKey(scopeKey));
    }
  } catch {
    // Ignore storage quota/availability errors
  }
}

function getUrlStorageKey(scopeKey: string): string {
  return `${BROWSER_URL_STORAGE_KEY_PREFIX}${scopeKey}`;
}

function isPersistableUrl(url: string): boolean {
  const trimmed = url.trim();
  return Boolean(trimmed) && /^https?:\/\//i.test(trimmed);
}

function readPersistedUrl(scopeKey: string, fallbackUrl = BROWSER_PANEL_DEFAULT_URL): string {
  if (!scopeKey || typeof localStorage === 'undefined') {
    return fallbackUrl;
  }
  try {
    const stored = localStorage.getItem(getUrlStorageKey(scopeKey));
    if (stored && isPersistableUrl(stored)) {
      return stored;
    }
  } catch {
    // Ignore storage availability errors
  }
  return fallbackUrl;
}

function writePersistedUrl(scopeKey: string, url: string): void {
  if (!scopeKey || typeof localStorage === 'undefined' || !isPersistableUrl(url)) {
    return;
  }
  try {
    localStorage.setItem(getUrlStorageKey(scopeKey), url.trim());
  } catch {
    // Ignore storage quota/availability errors
  }
}

/**
 * Persist browser panel open/closed state and last visited URL across route navigation
 * and full app reloads, and track the dynamic 80% viewport max width.
 */
export function useBrowserPanelState(scopeKey: string, defaultUrl = BROWSER_PANEL_DEFAULT_URL) {
  const [isBrowserOpen, setIsBrowserOpenState] = useState<boolean>(() => readPersistedOpenState(scopeKey));
  const [browserUrl, setBrowserUrlState] = useState<string>(() => readPersistedUrl(scopeKey, defaultUrl));
  const [maxBrowserWidth, setMaxBrowserWidth] = useState<number>(() => getBrowserPanelMaxWidth());

  useEffect(() => {
    setIsBrowserOpenState(readPersistedOpenState(scopeKey));
    setBrowserUrlState(readPersistedUrl(scopeKey, defaultUrl));
  }, [scopeKey, defaultUrl]);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const handleResize = () => {
      setMaxBrowserWidth(getBrowserPanelMaxWidth(window.innerWidth));
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const setIsBrowserOpen = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      setIsBrowserOpenState((prev) => {
        const resolved = typeof next === 'function' ? next(prev) : next;
        writePersistedOpenState(scopeKey, resolved);
        return resolved;
      });
    },
    [scopeKey]
  );

  const toggleBrowserOpen = useCallback(() => {
    setIsBrowserOpen((prev) => !prev);
  }, [setIsBrowserOpen]);

  const setBrowserUrl = useCallback(
    (nextUrl: string) => {
      if (!isPersistableUrl(nextUrl)) return;
      const trimmed = nextUrl.trim();
      setBrowserUrlState(trimmed);
      writePersistedUrl(scopeKey, trimmed);
    },
    [scopeKey]
  );

  return {
    isBrowserOpen,
    setIsBrowserOpen,
    toggleBrowserOpen,
    browserUrl,
    setBrowserUrl,
    maxBrowserWidth,
  };
}
