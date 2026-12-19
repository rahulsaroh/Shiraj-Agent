/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { BrowserWindow, ipcMain } from 'electron';
import type { ExcelAutomationResult, ExcelWorkbookData } from '@/common/excelWorkspace';
import { getExcelAutomationService, loadExcelWorkbook, saveExcelWorkbook } from '../services/excelWorkspace';

function broadcastToWindows(channel: string, payload: unknown): void {
  try {
    const windows = BrowserWindow.getAllWindows();
    for (const win of windows) {
      if (!win.isDestroyed()) {
        win.webContents.send(channel, payload);
      }
    }
  } catch {
    // Ignore in headless/test environments
  }
}

export function registerExcelWorkspaceBridge(): void {
  const service = getExcelAutomationService();

  service.on('openFile', (evt) => {
    broadcastToWindows('excelWorkspace:openFile', evt);
  });

  service.on('command', (cmd) => {
    broadcastToWindows('excelWorkspace:command', cmd);
  });

  ipcMain.handle('excelWorkspace:load', async (_event, payload: { filePath: string; workspace?: string }) => {
    try {
      const data = await loadExcelWorkbook(payload.filePath, payload.workspace);
      return { success: true, data };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('excelWorkspace:save', async (_event, payload: { workbook: ExcelWorkbookData }) => {
    try {
      const data = await saveExcelWorkbook(payload.workbook);
      return { success: true, data };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('excelWorkspace:commandResult', async (_event, result: ExcelAutomationResult) => {
    try {
      service.resolveCommandResult(result);
      return { success: true };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });
}
