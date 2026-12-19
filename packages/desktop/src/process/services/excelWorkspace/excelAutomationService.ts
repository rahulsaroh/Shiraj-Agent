/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'node:crypto';
import EventEmitter from 'node:events';
import path from 'node:path';
import type { ExcelAutomationCommand, ExcelAutomationResult, ExcelOpenFileEvent } from '@/common/excelWorkspace';

type PendingEntry = {
  resolve: (result: ExcelAutomationResult) => void;
  timer: ReturnType<typeof setTimeout>;
};

const COMMAND_TIMEOUT_MS = 12_000;
const INITIAL_MOUNT_WAIT_MS = 450;

class ExcelAutomationService extends EventEmitter {
  private pending = new Map<string, PendingEntry>();
  private openedFiles = new Set<string>();
  private bridgePort: number | null = null;

  public setBridgePort(port: number | null): void {
    this.bridgePort = port;
  }

  public getBridgePort(): number | null {
    return this.bridgePort;
  }

  private normalizeKey(filePath: string): string {
    return path.normalize(filePath).replace(/\\/g, '/').toLowerCase();
  }

  /**
   * Dispatch a live automation command to the open renderer ExcelWorkspaceEditor.
   * Automatically requests the PreviewPanel to open the Excel file first if needed.
   */
  public async executeCommand(partial: Omit<ExcelAutomationCommand, 'requestId'>): Promise<ExcelAutomationResult> {
    const normalizedPath = path.normalize(partial.filePath);
    const key = this.normalizeKey(normalizedPath);

    // Ensure the file is opened in the right-side Preview panel
    const openEvt: ExcelOpenFileEvent = {
      filePath: normalizedPath,
      fileName: path.basename(normalizedPath),
    };
    const isFirstOpen = !this.openedFiles.has(key) || partial.action === 'open';
    this.emit('openFile', openEvt);
    this.openedFiles.add(key);

    if (isFirstOpen) {
      await new Promise<void>((r) => setTimeout(r, INITIAL_MOUNT_WAIT_MS));
    }

    const requestId = crypto.randomUUID();
    const command: ExcelAutomationCommand = {
      ...partial,
      filePath: normalizedPath,
      requestId,
    };

    return await new Promise<ExcelAutomationResult>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        resolve({
          requestId,
          success: false,
          error: 'Timed out waiting for the Excel workspace panel to respond. Make sure a conversation window is open.',
        });
      }, COMMAND_TIMEOUT_MS);

      this.pending.set(requestId, { resolve, timer });
      this.emit('command', command);
    });
  }

  public resolveCommandResult(result: ExcelAutomationResult): void {
    const entry = this.pending.get(result.requestId);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.pending.delete(result.requestId);
    entry.resolve(result);
  }
}

let instance: ExcelAutomationService | null = null;

export function getExcelAutomationService(): ExcelAutomationService {
  if (!instance) {
    instance = new ExcelAutomationService();
  }
  return instance;
}
