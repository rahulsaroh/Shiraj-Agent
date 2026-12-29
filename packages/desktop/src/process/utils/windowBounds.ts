/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Main-window bounds persistence: restore the last-known size and position
 * when the app re-opens, and write back the user's adjustments as they
 * resize or move the window.
 *
 * Mirrors the shape of process/utils/zoom.ts so there is one
 * load-at-startup + attach-per-window pattern per persisted window property.
 */

import { screen } from 'electron';
import type { BrowserWindow } from 'electron';
import { trackPersistedWrite } from './persistOnQuit';

export type WindowBounds = {
  x?: number;
  y?: number;
  width: number;
  height: number;
  isMaximized?: boolean;
  isFullScreen?: boolean;
};

export const MIN_WINDOW_WIDTH = 400;
export const MIN_WINDOW_HEIGHT = 600;

// Default window fills 80% of the primary display horizontally and 95%
// vertically. The tall aspect ratio favors chat / long-form content and
// avoids the cramped strip shape that a square would have on ultrawide
// monitors.
const DEFAULT_WIDTH_RATIO = 0.8;
const DEFAULT_HEIGHT_RATIO = 0.95;

// Disk writes are debounced so dragging the window doesn't trigger dozens
// of ProcessConfig.set calls per second.
const PERSIST_DEBOUNCE_MS = 300;

let cachedBounds: WindowBounds | undefined;

const sanitizeSavedBounds = (raw: unknown): WindowBounds | undefined => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const candidate = raw as Record<string, unknown>;
  const width = candidate.width;
  const height = candidate.height;
  if (typeof width !== 'number' || !Number.isFinite(width) || typeof height !== 'number' || !Number.isFinite(height)) {
    return undefined;
  }
  const hasX = typeof candidate.x === 'number' && Number.isFinite(candidate.x);
  const hasY = typeof candidate.y === 'number' && Number.isFinite(candidate.y);
  const bounds: WindowBounds = {
    ...(hasX && hasY ? { x: candidate.x as number, y: candidate.y as number } : {}),
    width,
    height,
    ...(candidate.isMaximized === true ? { isMaximized: true } : {}),
    ...(candidate.isFullScreen === true ? { isFullScreen: true } : {}),
  };
  return bounds;
};

/** Load persisted bounds once at startup. Safe to call even if config is empty or corrupt. */
export const loadSavedWindowBounds = (saved: unknown): void => {
  cachedBounds = sanitizeSavedBounds(saved);
};

/** Compute the bounds to apply to a new BrowserWindow. */
export const resolveInitialBounds = (): WindowBounds => {
  const primary = screen.getPrimaryDisplay();
  const { width: screenWidth, height: screenHeight } = primary.workAreaSize;
  const defaults: WindowBounds = {
    width: Math.floor(screenWidth * DEFAULT_WIDTH_RATIO),
    height: Math.floor(screenHeight * DEFAULT_HEIGHT_RATIO),
  };

  if (!cachedBounds) return defaults;
  const stateFlags: Pick<WindowBounds, 'isMaximized' | 'isFullScreen'> = {
    ...(cachedBounds.isMaximized ? { isMaximized: true } : {}),
    ...(cachedBounds.isFullScreen ? { isFullScreen: true } : {}),
  };
  if (cachedBounds.width < MIN_WINDOW_WIDTH || cachedBounds.height < MIN_WINDOW_HEIGHT) {
    return { ...defaults, ...stateFlags };
  }
  if (!boundsOverlapAnyDisplay(cachedBounds)) {
    return { ...defaults, ...stateFlags };
  }
  return cachedBounds;
};

/** Apply saved fullscreen/maximized state to a newly created BrowserWindow. */
export const applyInitialWindowState = (win: BrowserWindow, bounds: WindowBounds): void => {
  if (win.isDestroyed()) return;
  if (bounds.isFullScreen) {
    win.setFullScreen(true);
  } else if (bounds.isMaximized) {
    win.maximize();
  }
};

/**
 * Returns true if at least part of the rectangle overlaps a currently-connected
 * display, ensuring the window is reachable for the user. More permissive than
 * requiring full containment (windows legitimately straddle displays).
 */
const boundsOverlapAnyDisplay = (bounds: WindowBounds): boolean => {
  if (bounds.x === undefined || bounds.y === undefined) return true;
  const x1 = bounds.x;
  const y1 = bounds.y;
  const x2 = bounds.x + bounds.width;
  const y2 = bounds.y + bounds.height;
  return screen.getAllDisplays().some((d) => {
    const wa = d.workArea;
    const ox1 = wa.x;
    const oy1 = wa.y;
    const ox2 = wa.x + wa.width;
    const oy2 = wa.y + wa.height;
    return x1 < ox2 && x2 > ox1 && y1 < oy2 && y2 > oy1;
  });
};

/**
 * Wire up resize/move/close listeners on a window so its size and position
 * round-trip through ProcessConfig. Skips persisting while the window is
 * maximized, fullscreen, or minimized — those are transient states whose
 * bounds would misrepresent the user's preferred "normal" size.
 *
 * Each write is registered with persistOnQuit so a resize immediately
 * followed by ⌘Q still flushes to disk before the app exits — otherwise the
 * window would reset to the default size on next launch.
 */
export const attachWindowBoundsPersistence = (
  win: BrowserWindow,
  persist: (bounds: WindowBounds) => void | Promise<unknown>
): void => {
  let saveTimer: NodeJS.Timeout | null = null;

  const fireWrite = (bounds: WindowBounds): void => {
    // Update the in-memory cache synchronously so a subsequent
    // resolveInitialBounds() (e.g. user closes the window then reopens it
    // without quitting the app) sees the latest bounds rather than the
    // boot-time snapshot.
    cachedBounds = bounds;
    const op = Promise.resolve(persist(bounds)).catch((error) => {
      console.error('[AionUi] Failed to persist window bounds:', error);
    });
    trackPersistedWrite(op);
  };

  const saveNow = (): void => {
    if (win.isDestroyed()) return;
    if (win.isMaximized() || win.isFullScreen() || win.isMinimized()) return;
    fireWrite(win.getNormalBounds());
  };

  const saveWindowState = (): void => {
    if (win.isDestroyed()) return;
    const isFullScreen = win.isFullScreen();
    const isMaximized = win.isMaximized();
    if (!isFullScreen && !isMaximized) {
      if (!win.isMinimized()) fireWrite(win.getNormalBounds());
      return;
    }
    const base = cachedBounds ?? win.getNormalBounds();
    const hasCoords =
      typeof base.x === 'number' && Number.isFinite(base.x) && typeof base.y === 'number' && Number.isFinite(base.y);
    fireWrite({
      ...(hasCoords ? { x: base.x, y: base.y } : {}),
      width: base.width,
      height: base.height,
      ...(isFullScreen ? { isFullScreen: true } : {}),
      ...(isMaximized ? { isMaximized: true } : {}),
    });
  };

  const scheduleSave = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, PERSIST_DEBOUNCE_MS);
  };

  win.on('resize', scheduleSave);
  win.on('move', scheduleSave);
  win.on('maximize', saveWindowState);
  win.on('unmaximize', saveWindowState);
  win.on('enter-full-screen', saveWindowState);
  win.on('leave-full-screen', saveWindowState);
  win.on('close', () => {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (win.isDestroyed()) return;
    if (win.isMaximized() || win.isFullScreen()) {
      saveWindowState();
    } else {
      saveNow();
    }
  });
};
