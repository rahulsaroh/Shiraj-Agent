/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { BrowserWindow, globalShortcut, ipcMain, session } from 'electron';
import type {
  DictateShortcut,
  VoiceLearnRequest,
  VoiceMemoryCategory,
  VoiceSettings,
  VoiceTranscribeRequest,
} from '@/common/voice/types';
import { getLocalWhisperService, getVoiceMemoryService } from '../services/voice';

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function toElectronAccelerator(shortcut: DictateShortcut): string {
  switch (shortcut) {
    case 'Alt+Space':
      return 'Alt+Space';
    case 'Ctrl+Shift+D':
      return 'CommandOrControl+Shift+D';
    case 'Ctrl+Shift+Space':
    default:
      return 'CommandOrControl+Shift+Space';
  }
}

let registeredDictateAccelerator: string | null = null;

function syncGlobalDictateHotkey(settings: VoiceSettings): void {
  try {
    if (registeredDictateAccelerator) {
      globalShortcut.unregister(registeredDictateAccelerator);
      registeredDictateAccelerator = null;
    }

    if (!settings.dictateGlobalHotkey) {
      return;
    }

    const accelerator = toElectronAccelerator(settings.dictateShortcut);
    const ok = globalShortcut.register(accelerator, () => {
      const windows = BrowserWindow.getAllWindows().filter((win) => !win.isDestroyed());
      const targetWin = BrowserWindow.getFocusedWindow() || windows[0];
      if (!targetWin) {
        return;
      }
      if (targetWin.isMinimized()) {
        targetWin.restore();
      }
      targetWin.show();
      targetWin.focus();
      targetWin.webContents.send('voice:dictateTrigger');
    });

    if (ok) {
      registeredDictateAccelerator = accelerator;
    }
  } catch {
    // Ignore in headless/test environments or when shortcut is already claimed by OS
  }
}

export function registerVoiceBridge(): void {
  const whisper = getLocalWhisperService();
  const memory = getVoiceMemoryService();

  // Ensure Electron renderer is allowed to access the microphone for local VAD
  try {
    session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
      if (permission === 'media') {
        callback(true);
        return;
      }
      callback(false);
    });
  } catch {
    // Ignore in headless/test environments
  }

  // Sync initial whisper model and global dictation hotkey from persisted settings
  const initialSettings = memory.getSettings();
  whisper.setModel(initialSettings.whisperModel);
  syncGlobalDictateHotkey(initialSettings);

  ipcMain.handle('voice:getStatus', async () => {
    try {
      return {
        success: true,
        data: {
          whisper: whisper.getStatus(),
          settings: memory.getSettings(),
        },
      };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('voice:getSettings', async () => {
    try {
      return { success: true, data: memory.getSettings() };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('voice:updateSettings', async (_event, patch: Partial<VoiceSettings>) => {
    try {
      const updated = memory.updateSettings(patch || {});
      if (patch?.whisperModel) {
        whisper.setModel(updated.whisperModel);
      }
      if (patch?.dictateGlobalHotkey !== undefined || patch?.dictateShortcut !== undefined) {
        syncGlobalDictateHotkey(updated);
      }
      return { success: true, data: updated };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('voice:warmup', async (_event, model?: string) => {
    try {
      const status = await whisper.warmup(model);
      return { success: true, data: status };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('voice:transcribe', async (_event, request: VoiceTranscribeRequest) => {
    try {
      const result = await whisper.transcribe(request, memory.getSettings());
      return { success: true, data: result };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('voice:listMemories', async (_event, limit?: number) => {
    try {
      return { success: true, data: memory.listMemories(limit) };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle(
    'voice:addMemory',
    async (_event, input: { category: VoiceMemoryCategory; key?: string; content: string; confidence?: number }) => {
      try {
        return { success: true, data: memory.upsertMemory(input) };
      } catch (error) {
        return { success: false, error: toErrorMessage(error) };
      }
    }
  );

  ipcMain.handle('voice:deleteMemory', async (_event, id: string) => {
    try {
      return { success: true, data: memory.deleteMemory(id) };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('voice:clearMemories', async () => {
    try {
      memory.clearMemories();
      return { success: true, data: true };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('voice:learnFromTurn', async (_event, request: VoiceLearnRequest) => {
    try {
      const learned = memory.learnFromTurn(request?.userText || '');
      return { success: true, data: learned };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('voice:buildPromptContext', async (_event, query: string) => {
    try {
      const context = memory.buildPromptContext(query || '');
      return { success: true, data: context };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });
}
