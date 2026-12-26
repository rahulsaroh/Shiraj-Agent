/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import {
  ORG_CARD_WINDOW_CHANNELS,
  type OpenOrgCardWindowInput,
  type OrgCardWindowAction,
  type OrgCardWindowInfo,
  type OrgCardWindowIpcResult,
} from '@/common/lifeos/orgCardWindowTypes';
import { getOrgCardWindowService, type OrgCardWindowService } from '../services/lifeos/orgCardWindowService';
import { getSocialBrowserManager } from '../services/socialBrowser';

const VALID_ACTIONS: ReadonlySet<string> = new Set<OrgCardWindowAction>([
  'minimize',
  'maximize',
  'restore',
  'fullscreen',
  'exit_fullscreen',
  'toggle_fullscreen',
  'toggle_always_on_top',
  'focus',
  'close',
  'dock_to_main',
]);

function ok<T>(data: T): OrgCardWindowIpcResult<T> {
  return { success: true, data };
}

function fail(err: unknown): OrgCardWindowIpcResult<never> {
  return {
    success: false,
    error: err instanceof Error ? err.message : String(err),
  };
}

export type OrgCardWindowBridgeDeps = {
  service?: OrgCardWindowService;
  isPartitionWebContents?: (webContentsId: number) => boolean;
};

let registered = false;

/**
 * Register main-process IPC handlers for Organization pop-out card windows.
 * Hard-rejects calls originating from embedded Social Browser partition WebContents.
 */
export function registerOrgCardWindowBridge(deps?: OrgCardWindowBridgeDeps): void {
  if (registered && !deps) return;
  registered = true;

  const service = deps?.service ?? getOrgCardWindowService();
  const isPartitionWc =
    deps?.isPartitionWebContents ??
    ((webContentsId: number) => {
      try {
        return getSocialBrowserManager().isPartitionWebContents(webContentsId);
      } catch {
        return false;
      }
    });

  const safeHandle = <T>(
    channel: string,
    handler: (arg: unknown, event: IpcMainInvokeEvent) => Promise<OrgCardWindowIpcResult<T>>
  ): void => {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async (event, arg) => {
      if (event?.sender && isPartitionWc(event.sender.id)) {
        return fail('Unauthorized IPC sender: embedded social partition cannot control host windows.');
      }
      try {
        return await handler(arg, event);
      } catch (err) {
        return fail(err);
      }
    });
  };

  safeHandle<OrgCardWindowInfo>(ORG_CARD_WINDOW_CHANNELS.OPEN, async (rawInput) => {
    const input = (rawInput ?? {}) as Partial<OpenOrgCardWindowInput>;
    if (!input.cardKey || !input.route) {
      return fail('cardKey and route are required.');
    }
    const res = await service.openWindow({
      cardKey: String(input.cardKey),
      route: String(input.route),
      title: typeof input.title === 'string' ? input.title : undefined,
      mode:
        input.mode === 'fullscreen' || input.mode === 'minimized' || input.mode === 'popup' ? input.mode : undefined,
      width: typeof input.width === 'number' ? input.width : undefined,
      height: typeof input.height === 'number' ? input.height : undefined,
    });
    return 'error' in res ? fail(res.error) : ok(res.info);
  });

  safeHandle<OrgCardWindowInfo | null>(ORG_CARD_WINDOW_CHANNELS.ACTION, async (rawInput) => {
    const payload = (rawInput ?? {}) as { cardKey?: unknown; action?: unknown };
    const cardKey = typeof payload.cardKey === 'string' ? payload.cardKey : '';
    const action = typeof payload.action === 'string' ? payload.action : '';
    if (!cardKey) {
      return fail('cardKey is required.');
    }
    if (!VALID_ACTIONS.has(action)) {
      return fail(`Invalid window action: "${action}".`);
    }
    const res = await service.performAction(cardKey, action as OrgCardWindowAction);
    return 'error' in res ? fail(res.error) : ok(res.info);
  });

  safeHandle<OrgCardWindowInfo[]>(ORG_CARD_WINDOW_CHANNELS.LIST, async () => {
    return ok(service.listWindows());
  });

  safeHandle<OrgCardWindowInfo | null>(ORG_CARD_WINDOW_CHANNELS.GET, async (rawCardKey) => {
    const cardKey = typeof rawCardKey === 'string' ? rawCardKey : '';
    if (!cardKey) return ok(null);
    return ok(service.getWindowInfo(cardKey));
  });
}
