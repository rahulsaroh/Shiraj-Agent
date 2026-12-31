/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { app, ipcMain } from 'electron';
import type {
  VoiceLearnRequest,
  VoiceMemoryCategory,
  VoiceSettings,
  VoiceSynthesizeRequest,
} from '@/common/voice/types';
import { getEdgeTtsService, getHandyStreamingService, getVoiceMemoryService } from '../services/voice';
import type { HandyStreamChunkRequest, HandyStreamEvent } from '../services/voice';

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Register voice IPC handlers.
 *
 * Speech input uses live incremental streaming via `HandyStreamingService`
 * (`transcribe-cpp` over Handy's selected local GGUF model). TTS playback
 * (`voice:synthesizeEdge`), settings, and voice memory endpoints remain
 * completely separate.
 */
export function registerVoiceBridge(): void {
  const edgeTts = getEdgeTtsService();
  const handyStream = getHandyStreamingService();
  const memory = getVoiceMemoryService();

  // Warm Handy's selected streaming GGUF asynchronously without blocking startup.
  void handyStream.warmup().catch(() => {});

  // Ensure active streaming sessions and cached native models are released on quit.
  app?.once?.('before-quit', () => {
    handyStream.disposeAll();
  });

  const initialSettings = memory.getSettings();
  if (initialSettings.enabled && initialSettings.autoSpeak && initialSettings.ttsEngine === 'edge') {
    edgeTts.warmup();
  }

  const channels = [
    'voice:getStatus',
    'voice:getSettings',
    'voice:updateSettings',
    'voice:warmup',
    'voice:transcribe',
    'voice:streamStart',
    'voice:streamChunk',
    'voice:streamStop',
    'voice:streamAbort',
    'voice:synthesizeEdge',
    'voice:handyCliTranscribe',
    'voice:handyCliCancel',
    'voice:handyStreamStart',
    'voice:handyStreamChunk',
    'voice:handyStreamFinalize',
    'voice:handyStreamCancel',
    'voice:listMemories',
    'voice:addMemory',
    'voice:deleteMemory',
    'voice:clearMemories',
    'voice:learnFromTurn',
    'voice:buildPromptContext',
    'voice:getHandyStatus',
    'voice:getSuggestedModels',
    'voice:downloadModel',
    'voice:cancelModelDownload',
    'voice:handyToggleTranscription',
    'voice:handyCancelTranscription',
    'voice:handyReadTranscripts',
  ];
  for (const channel of channels) {
    ipcMain.removeHandler?.(channel);
  }

  ipcMain.handle('voice:getStatus', async () => {
    try {
      return {
        success: true,
        data: {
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
      if (
        updated.enabled &&
        updated.autoSpeak &&
        updated.ttsEngine === 'edge' &&
        (patch?.enabled !== undefined || patch?.autoSpeak !== undefined || patch?.ttsEngine !== undefined)
      ) {
        edgeTts.warmup();
      }
      return { success: true, data: updated };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('voice:warmup', async () => {
    try {
      const currentSettings = memory.getSettings();
      if (currentSettings.ttsEngine === 'edge') {
        edgeTts.warmup();
      }
      return {
        success: true,
        data: {
          state: 'ready',
          model: currentSettings.ttsEngine === 'edge' ? currentSettings.edgeVoice : currentSettings.kokoroVoice,
        },
      };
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

  ipcMain.handle('voice:handyStreamStart', async (event, request: { sessionId?: string }) => {
    try {
      if (event.senderFrame && event.senderFrame !== event.sender.mainFrame) {
        return { success: false, error: 'Handy streaming is only allowed from the main app frame.' };
      }
      const sender = event.sender;
      const emit = (payload: HandyStreamEvent) => {
        if (!sender.isDestroyed?.()) {
          sender.send('voice:handyStreamEvent', payload);
        }
      };
      const result = await handyStream.start({ sessionId: request?.sessionId ?? '', ownerId: sender.id }, emit);
      return { success: true, data: result };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('voice:handyStreamChunk', async (event, request: HandyStreamChunkRequest) => {
    try {
      if (event.senderFrame && event.senderFrame !== event.sender.mainFrame) {
        return { success: false, error: 'Handy streaming is only allowed from the main app frame.' };
      }
      const accepted = handyStream.pushChunk({ ...request, ownerId: event.sender.id });
      return { success: true, data: accepted };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('voice:handyStreamFinalize', async (event, request: { sessionId?: string }) => {
    try {
      if (event.senderFrame && event.senderFrame !== event.sender.mainFrame) {
        return { success: false, error: 'Handy streaming is only allowed from the main app frame.' };
      }
      if (!request?.sessionId) {
        return { success: false, error: 'Missing streaming sessionId.' };
      }
      const result = await handyStream.finalize(request.sessionId, event.sender.id);
      return { success: true, data: result };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('voice:handyStreamCancel', async (event, request: { sessionId?: string }) => {
    try {
      if (event.senderFrame && event.senderFrame !== event.sender.mainFrame) {
        return { success: false, error: 'Handy streaming cancel is only allowed from the main app frame.' };
      }
      const cancelled = request?.sessionId ? handyStream.cancel(request.sessionId, event.sender.id) : false;
      return { success: true, data: cancelled };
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
