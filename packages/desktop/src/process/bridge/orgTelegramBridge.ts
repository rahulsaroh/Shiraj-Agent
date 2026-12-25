/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { BrowserWindow, ipcMain } from 'electron';
import type { OrgTelegramTarget, OrgTelegramTurnResult } from '@/common/types/orgTelegram';
import { orgTelegramService } from '../services/org/orgTelegramService';

let registered = false;

export function registerOrgTelegramBridge(): void {
  if (registered) return;
  registered = true;

  orgTelegramService.setTurnDispatcher(async (req) => {
    const windows = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed());
    const targetWindow = windows.find((w) => w.isFocused()) || windows[0];
    if (!targetWindow) {
      throw new Error('No active AionUi window available to process the request.');
    }
    targetWindow.webContents.send('org:telegram:turnRequest', req);
  });

  orgTelegramService.onStateChanged((snapshot) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send('org:telegram:stateChanged', snapshot);
      }
    }
  });

  void orgTelegramService.initialize();

  ipcMain.handle('org:telegram:getConfig', async () => {
    return orgTelegramService.getConfig();
  });

  ipcMain.handle('org:telegram:testToken', async (_event, params: { token: string }) => {
    return orgTelegramService.testToken(params?.token ?? '');
  });

  ipcMain.handle(
    'org:telegram:saveConfig',
    async (
      _event,
      params: {
        botToken?: string;
        enabled?: boolean;
        autoRunTasks?: boolean;
        defaultTarget?: OrgTelegramTarget;
      }
    ) => {
      return orgTelegramService.saveConfig(params ?? {});
    }
  );

  ipcMain.handle('org:telegram:approvePairing', async (_event, params: { code: string }) => {
    return orgTelegramService.approvePairing(params?.code ?? '');
  });

  ipcMain.handle('org:telegram:rejectPairing', async (_event, params: { code: string }) => {
    return orgTelegramService.rejectPairing(params?.code ?? '');
  });

  ipcMain.handle('org:telegram:revokeUser', async (_event, params: { chatId: string }) => {
    return orgTelegramService.revokeUser(params?.chatId ?? '');
  });

  ipcMain.handle('org:telegram:sendDigest', async (_event, params: { text: string }) => {
    const text = typeof params?.text === 'string' ? params.text.trim() : '';
    if (!text) return { delivered: false, error: 'Digest text is empty.' };
    const delivered = await orgTelegramService.sendNotification(text);
    return {
      delivered,
      ...(delivered ? {} : { error: 'Telegram bot is disabled, missing token, or has no authorized recipients.' }),
    };
  });

  ipcMain.on('org:telegram:turnResult', (_event, result: OrgTelegramTurnResult) => {
    if (result?.requestId) {
      orgTelegramService.resolveTurnResult(result);
    }
  });
}
