/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcMain, session } from 'electron';
import type {
  VoiceLearnRequest,
  VoiceMemoryCategory,
  VoiceSettings,
  VoiceSynthesizeRequest,
  VoiceTranscribeRequest,
} from '@/common/voice/types';
import { getEdgeTtsService, getLocalWhisperService, getVoiceMemoryService } from '../services/voice';

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function registerVoiceBridge(): void {
  const edgeTts = getEdgeTtsService();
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

  // Sync initial whisper model from persisted settings
  const initialSettings = memory.getSettings();
  whisper.setModel(initialSettings.whisperModel);

  const channels = [
    'voice:getStatus',
    'voice:getSettings',
    'voice:updateSettings',
    'voice:warmup',
    'voice:transcribe',
    'voice:synthesizeEdge',
    'voice:listMemories',
    'voice:addMemory',
    'voice:deleteMemory',
    'voice:learnFromCorrection',
    'voice:buildPromptContext',
  ];
  for (const channel of channels) {
    ipcMain.removeHandler?.(channel);
  }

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

  ipcMain.handle('voice:synthesizeEdge', async (_event, request: VoiceSynthesizeRequest) => {
    try {
      const result = await edgeTts.synthesize(request);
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
