/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useSyncExternalStore } from 'react';
import {
  validateOrgCardRoute,
  type OpenOrgCardWindowInput,
  type OrgCardWindowAction,
  type OrgCardWindowDockNavigatePayload,
  type OrgCardWindowInfo,
  type OrgCardWindowIpcResult,
  type OrgCardWindowStateEvent,
} from '@/common/lifeos/orgCardWindowTypes';
import { globalNavigate } from '@/renderer/utils/navigation';
import { resolvePopoutCardDescriptor } from './popoutCardCatalog';

export type PopoutWindowSource = 'native' | 'floating';

export type ManagedPopoutWindow = OrgCardWindowInfo & {
  source: PopoutWindowSource;
  zIndex: number;
};

type OrgCardWindowElectronApi = {
  orgCardWindowOpen?: (input: OpenOrgCardWindowInput) => Promise<OrgCardWindowIpcResult<OrgCardWindowInfo>>;
  orgCardWindowAction?: (params: {
    cardKey: string;
    action: OrgCardWindowAction;
  }) => Promise<OrgCardWindowIpcResult<OrgCardWindowInfo | null>>;
  orgCardWindowList?: () => Promise<OrgCardWindowIpcResult<OrgCardWindowInfo[]>>;
  orgCardWindowGet?: (cardKey: string) => Promise<OrgCardWindowIpcResult<OrgCardWindowInfo | null>>;
  onOrgCardWindowStateChanged?: (cb: (event: OrgCardWindowStateEvent) => void) => () => void;
  onOrgCardWindowDockNavigate?: (cb: (payload: OrgCardWindowDockNavigatePayload) => void) => () => void;
};

type PopoutStoreState = {
  nativeWindows: OrgCardWindowInfo[];
  floatingWindows: ManagedPopoutWindow[];
  nextZIndex: number;
  dockNavigateHandler: ((payload: OrgCardWindowDockNavigatePayload) => void) | null;
};

let state: PopoutStoreState = {
  nativeWindows: [],
  floatingWindows: [],
  nextZIndex: 100,
  dockNavigateHandler: null,
};

let cachedCombined: ManagedPopoutWindow[] = [];

const listeners = new Set<() => void>();

function rebuildCombined(): void {
  const byKey = new Map<string, ManagedPopoutWindow>();
  for (const w of state.nativeWindows) {
    byKey.set(w.cardKey, { ...w, source: 'native', zIndex: 0 });
  }
  for (const w of state.floatingWindows) {
    if (!byKey.has(w.cardKey)) {
      byKey.set(w.cardKey, w);
    }
  }
  cachedCombined = Array.from(byKey.values());
}

function emit(): void {
  rebuildCombined();
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): ManagedPopoutWindow[] {
  return cachedCombined;
}

function getElectronOrgCardApi(): OrgCardWindowElectronApi | null {
  if (typeof window === 'undefined') return null;
  const api = (window as unknown as { electronAPI?: OrgCardWindowElectronApi }).electronAPI;
  if (!api || typeof api.orgCardWindowOpen !== 'function' || typeof api.orgCardWindowAction !== 'function') {
    return null;
  }
  return api;
}

export function isNativeOrgCardWindowSupported(): boolean {
  return getElectronOrgCardApi() !== null;
}

export function setPopoutDockNavigateHandler(
  handler: ((payload: OrgCardWindowDockNavigatePayload) => void) | null
): void {
  state = { ...state, dockNavigateHandler: handler };
}

function dispatchDockNavigate(payload: OrgCardWindowDockNavigatePayload): void {
  if (state.dockNavigateHandler) {
    state.dockNavigateHandler(payload);
    return;
  }
  globalNavigate(payload.route);
}

/**
 * Sync store with Electron main-process pop-out window events. Safe no-op in WebUI.
 */
export function initNativeOrgCardWindowBridge(): () => void {
  const api = getElectronOrgCardApi();
  if (!api) return () => {};

  if (typeof api.orgCardWindowList === 'function') {
    void api
      .orgCardWindowList()
      .then((res) => {
        if (res?.success && Array.isArray(res.data)) {
          state = { ...state, nativeWindows: res.data };
          emit();
        }
      })
      .catch(() => {});
  }

  const unsubState = api.onOrgCardWindowStateChanged?.((event) => {
    if (Array.isArray(event?.windows)) {
      state = { ...state, nativeWindows: event.windows };
      emit();
    }
  });

  const unsubDock = api.onOrgCardWindowDockNavigate?.((payload) => {
    if (payload?.route) {
      dispatchDockNavigate(payload);
    }
  });

  return () => {
    unsubState?.();
    unsubDock?.();
  };
}

function computeDefaultFloatingBounds(index: number, width?: number, height?: number) {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 820;
  const w = Math.min(width ?? 980, Math.max(460, vw - 80));
  const h = Math.min(height ?? 680, Math.max(380, vh - 96));
  const cascade = (index % 5) * 28;
  const x = Math.max(24, Math.min(vw - w - 24, Math.round((vw - w) / 2) + cascade));
  const y = Math.max(48, Math.min(vh - h - 48, Math.round((vh - h) / 2) + cascade));
  return { x, y, width: w, height: h };
}

export async function openOrgCardPopout(
  input: OpenOrgCardWindowInput
): Promise<OrgCardWindowIpcResult<ManagedPopoutWindow>> {
  const descriptor = resolvePopoutCardDescriptor(input.cardKey, input.title);
  const resolvedInput: OpenOrgCardWindowInput = {
    cardKey: descriptor.cardKey,
    route: input.route || descriptor.route,
    title: input.title || descriptor.defaultTitle,
    mode: input.mode ?? 'popup',
    width: input.width ?? descriptor.defaultWidth,
    height: input.height ?? descriptor.defaultHeight,
  };

  const api = getElectronOrgCardApi();
  if (api?.orgCardWindowOpen) {
    try {
      const res = await api.orgCardWindowOpen(resolvedInput);
      if (res.success === false) {
        const isDevMainAllowlistLag =
          typeof res.error === 'string' &&
          res.error.includes('not in the pop-out card allowlist') &&
          validateOrgCardRoute(resolvedInput.route).ok;
        if (!isDevMainAllowlistLag) {
          return { success: false, error: res.error };
        }
        // Main process hasn't restarted since this route was added in dev HMR; fall through to floating popup window.
      } else if (res.data) {
        const nextNative = state.nativeWindows.filter((w) => w.cardKey !== res.data.cardKey);
        nextNative.push(res.data);
        state = { ...state, nativeWindows: nextNative };
        emit();
        return { success: true, data: { ...res.data, source: 'native', zIndex: 0 } };
      }
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  // WebUI / non-Electron floating popup fallback
  const existing = state.floatingWindows.find((w) => w.cardKey === resolvedInput.cardKey);
  const nextZ = state.nextZIndex + 1;
  if (existing) {
    const updated: ManagedPopoutWindow = {
      ...existing,
      route: resolvedInput.route,
      title: resolvedInput.title || existing.title,
      isMinimized: resolvedInput.mode === 'minimized' ? true : false,
      isFullScreen: resolvedInput.mode === 'fullscreen' ? true : existing.isFullScreen,
      isFocused: true,
      zIndex: nextZ,
    };
    state = {
      ...state,
      nextZIndex: nextZ,
      floatingWindows: state.floatingWindows.map((w) =>
        w.cardKey === updated.cardKey ? updated : { ...w, isFocused: false }
      ),
    };
    emit();
    return { success: true, data: updated };
  }

  const bounds = computeDefaultFloatingBounds(state.floatingWindows.length, resolvedInput.width, resolvedInput.height);
  const created: ManagedPopoutWindow = {
    cardKey: resolvedInput.cardKey,
    route: resolvedInput.route,
    title: resolvedInput.title || descriptor.defaultTitle,
    isMinimized: resolvedInput.mode === 'minimized',
    isMaximized: false,
    isFullScreen: resolvedInput.mode === 'fullscreen',
    isAlwaysOnTop: false,
    isFocused: true,
    bounds,
    source: 'floating',
    zIndex: nextZ,
  };

  state = {
    ...state,
    nextZIndex: nextZ,
    floatingWindows: [...state.floatingWindows.map((w) => ({ ...w, isFocused: false })), created],
  };
  emit();
  return { success: true, data: created };
}

export async function performOrgCardWindowAction(
  cardKey: string,
  action: OrgCardWindowAction
): Promise<OrgCardWindowIpcResult<ManagedPopoutWindow | null>> {
  const api = getElectronOrgCardApi();
  const isNativeWindow = state.nativeWindows.some((w) => w.cardKey === cardKey);
  const isFloatingWindow = state.floatingWindows.some((w) => w.cardKey === cardKey);

  // When inside a native pop-out BrowserWindow itself (even if nativeWindows list isn't populated yet)
  if (api?.orgCardWindowAction && (isNativeWindow || !isFloatingWindow)) {
    try {
      const res = await api.orgCardWindowAction({ cardKey, action });
      if (res.success === false) {
        return { success: false, error: res.error };
      }
      if (action === 'close' || action === 'dock_to_main' || !res.data) {
        state = {
          ...state,
          nativeWindows: state.nativeWindows.filter((w) => w.cardKey !== cardKey),
        };
        emit();
        return { success: true, data: null };
      }
      const nextNative = state.nativeWindows.filter((w) => w.cardKey !== cardKey);
      nextNative.push(res.data);
      state = { ...state, nativeWindows: nextNative };
      emit();
      return { success: true, data: { ...res.data, source: 'native', zIndex: 0 } };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  // Floating WebUI window action
  const target = state.floatingWindows.find((w) => w.cardKey === cardKey);
  if (!target) {
    return { success: true, data: null };
  }

  if (action === 'close') {
    state = {
      ...state,
      floatingWindows: state.floatingWindows.filter((w) => w.cardKey !== cardKey),
    };
    emit();
    return { success: true, data: null };
  }

  if (action === 'dock_to_main') {
    state = {
      ...state,
      floatingWindows: state.floatingWindows.filter((w) => w.cardKey !== cardKey),
    };
    emit();
    dispatchDockNavigate({ cardKey: target.cardKey, route: target.route });
    return { success: true, data: null };
  }

  const nextZ = state.nextZIndex + 1;
  let updated: ManagedPopoutWindow = { ...target };

  switch (action) {
    case 'minimize':
      updated = { ...updated, isMinimized: true, isFocused: false };
      break;
    case 'restore':
      updated = {
        ...updated,
        isMinimized: false,
        isMaximized: false,
        isFullScreen: false,
        isFocused: true,
        zIndex: nextZ,
      };
      break;
    case 'maximize':
      updated = {
        ...updated,
        isMinimized: false,
        isFullScreen: false,
        isMaximized: !updated.isMaximized,
        isFocused: true,
        zIndex: nextZ,
      };
      break;
    case 'fullscreen':
      updated = {
        ...updated,
        isMinimized: false,
        isMaximized: false,
        isFullScreen: true,
        isFocused: true,
        zIndex: nextZ,
      };
      break;
    case 'exit_fullscreen':
      updated = { ...updated, isFullScreen: false, isFocused: true, zIndex: nextZ };
      break;
    case 'toggle_fullscreen':
      updated = {
        ...updated,
        isMinimized: false,
        isMaximized: updated.isFullScreen ? updated.isMaximized : false,
        isFullScreen: !updated.isFullScreen,
        isFocused: true,
        zIndex: nextZ,
      };
      break;
    case 'toggle_always_on_top':
      updated = { ...updated, isAlwaysOnTop: !updated.isAlwaysOnTop, isFocused: true, zIndex: nextZ };
      break;
    case 'focus':
      updated = { ...updated, isMinimized: false, isFocused: true, zIndex: nextZ };
      break;
  }

  state = {
    ...state,
    nextZIndex: nextZ,
    floatingWindows: state.floatingWindows.map((w) => (w.cardKey === cardKey ? updated : { ...w, isFocused: false })),
  };
  emit();
  return { success: true, data: updated };
}

export function updateFloatingWindowBounds(
  cardKey: string,
  bounds: Partial<{ x: number; y: number; width: number; height: number }>
): void {
  const exists = state.floatingWindows.some((w) => w.cardKey === cardKey);
  if (!exists) return;
  state = {
    ...state,
    floatingWindows: state.floatingWindows.map((w) =>
      w.cardKey === cardKey ? { ...w, bounds: { ...w.bounds, ...bounds } } : w
    ),
  };
  emit();
}

export function useOrgCardPopoutWindows(): ManagedPopoutWindow[] {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function useOrgCardPopoutWindow(cardKey: string | null): ManagedPopoutWindow | null {
  const all = useOrgCardPopoutWindows();
  if (!cardKey) return null;
  return all.find((w) => w.cardKey === cardKey) ?? null;
}

export function resetOrgCardPopoutStoreForTest(): void {
  state = {
    nativeWindows: [],
    floatingWindows: [],
    nextZIndex: 100,
    dockNavigateHandler: null,
  };
  emit();
}
