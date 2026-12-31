/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcMain } from 'electron';
import type { ApplyDefaultCliInput, ResolveRuntimeInput } from '@/common/team/assistantRuntimeResolver';
import { applyDefaultCliToBuiltins, resolveAssistantForRuntime } from '../services/assistant';

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Register IPC handlers for multi-CLI runtime binding of built-in and custom assistants. */
export function registerAssistantRuntimeBridge(): void {
  ipcMain.handle('assistants:resolveForRuntime', async (_event, input: ResolveRuntimeInput) => {
    try {
      const data = await resolveAssistantForRuntime(input);
      return { success: true, data };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('assistants:applyDefaultCliToBuiltins', async (_event, input: ApplyDefaultCliInput) => {
    try {
      const data = await applyDefaultCliToBuiltins(input);
      return { success: true, data };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });
}
