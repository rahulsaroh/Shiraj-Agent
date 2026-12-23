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
  VoiceStreamChunkRequest,
  VoiceStreamControlRequest,
  VoiceStreamEvent,
  VoiceStreamStartRequest,
  VoiceSynthesizeRequest,
  VoiceTranscribeRequest,
} from '@/common/voice/types';
import {
  getEdgeTtsService,
  getHandyBridgeService,
  getLocalWhisperService,
  getVoiceMemoryService,
  getVoiceStreamSessionManager,
} from '../services/voice';
import { normalizeAudioSamples } from '../services/voice/LocalWhisperService';

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function registerVoiceBridge(): void {
  const edgeTts = getEdgeTtsService();
  const handy = getHandyBridgeService();
  const whisper = getLocalWhisperService();
  const memory = getVoiceMemoryService();
  const streamManager = getVoiceStreamSessionManager();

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
  if (initialSettings.sttEngine === 'handy' || initialSettings.sttEngine === 'sidecar') {
    streamManager.probeSidecarWsInBackground();
  }
  if (initialSettings.sttEngine === 'handy') {
    whisper.probeSidecarInBackground(initialSettings.sidecarEndpoint);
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
    'voice:listMemories',
    'voice:addMemory',
    'voice:deleteMemory',
    'voice:learnFromCorrection',
    'voice:buildPromptContext',
    'voice:getHandyStatus',
    'voice:getSuggestedModels',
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
      if (
        (updated.sttEngine === 'handy' || updated.sttEngine === 'sidecar') &&
        (patch?.sttEngine !== undefined ||
          patch?.sidecarEndpoint !== undefined ||
          patch?.sidecarWsEndpoint !== undefined)
      ) {
        streamManager.probeSidecarWsInBackground();
      }
      if (updated.sttEngine === 'handy' && (patch?.sttEngine === 'handy' || patch?.sidecarEndpoint !== undefined)) {
        whisper.probeSidecarInBackground(updated.sidecarEndpoint);
      }
      return { success: true, data: updated };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('voice:warmup', async (_event, model?: string) => {
    try {
      const currentSettings = memory.getSettings();
      if (currentSettings.ttsEngine === 'edge') {
        edgeTts.warmup();
      }
      if (currentSettings.sttEngine === 'handy' || currentSettings.sttEngine === 'sidecar') {
        streamManager.probeSidecarWsInBackground();
      }
      const status = await whisper.warmup(model, currentSettings);
      return { success: true, data: status };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('voice:transcribe', async (_event, request: VoiceTranscribeRequest) => {
    try {
      const normalizedRequest: VoiceTranscribeRequest = {
        ...request,
        audio: request?.audio ? normalizeAudioSamples(request.audio) : new Float32Array(0),
      };
      const result = await whisper.transcribe(normalizedRequest, memory.getSettings());
      return { success: true, data: result };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('voice:streamStart', async (event, request?: VoiceStreamStartRequest) => {
    try {
      const sender = event.sender;
      const emit = (payload: VoiceStreamEvent) => {
        if (!sender.isDestroyed?.()) {
          sender.send('voice:streamEvent', payload);
        }
      };
      const result = streamManager.startSession(request, emit);
      return { success: true, data: result };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('voice:streamChunk', async (_event, request: VoiceStreamChunkRequest) => {
    try {
      const accepted = streamManager.pushChunk(request);
      return { success: true, data: accepted };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('voice:streamStop', async (_event, request: VoiceStreamControlRequest) => {
    try {
      if (!request?.sessionId) {
        return { success: false, error: 'Missing sessionId' };
      }
      void streamManager.stopSession(request.sessionId);
      return { success: true, data: true };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('voice:streamAbort', async (_event, request: VoiceStreamControlRequest) => {
    try {
      if (!request?.sessionId) {
        return { success: false, error: 'Missing sessionId' };
      }
      const aborted = streamManager.abortSession(request.sessionId);
      return { success: true, data: aborted };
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

  ipcMain.handle('voice:getHandyStatus', async () => {
    try {
      return { success: true, data: handy.getStatus() };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('voice:getSuggestedModels', async () => {
    try {
      return { success: true, data: handy.getSuggestedModels() };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('voice:handyToggleTranscription', async () => {
    try {
      const res = handy.toggleTranscription();
      return res.launched ? { success: true, data: res } : { success: false, error: res.error };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('voice:handyCancelTranscription', async () => {
    try {
      const res = handy.cancelTranscription();
      return res.launched ? { success: true, data: res } : { success: false, error: res.error };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('voice:handyReadTranscripts', async (_event, sinceId?: number) => {
    try {
      return { success: true, data: handy.readTranscriptsSince(typeof sinceId === 'number' ? sinceId : 0) };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });
}
