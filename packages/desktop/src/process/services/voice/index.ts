/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { EdgeTtsService } from './EdgeTtsService';
import { HandyBridgeService } from './HandyBridgeService';
import { LocalWhisperService } from './LocalWhisperService';
import { VoiceMemoryService } from './VoiceMemoryService';
import { VoiceStreamSessionManager } from './VoiceStreamSessionManager';

export { EdgeTtsService } from './EdgeTtsService';
export { HandyBridgeService } from './HandyBridgeService';
export { LocalWhisperRollingAdapter } from './LocalWhisperRollingAdapter';
export { LocalWhisperService } from './LocalWhisperService';
export { SidecarSttService } from './SidecarSttService';
export { probeSidecarWsReachable, resolveSidecarWsEndpoint, SidecarWsAdapter } from './SidecarWsAdapter';
export type { StreamingAsrAdapter, StreamingAsrStartOptions, VoiceStreamEventEmitter } from './StreamingAsrAdapter';
export { extractMemoriesFromText, VoiceMemoryService } from './VoiceMemoryService';
export { TranscribeCppStreamingAdapter } from './TranscribeCppStreamingAdapter';
export { VoiceStreamSessionManager } from './VoiceStreamSessionManager';

let sharedEdgeTts: EdgeTtsService | null = null;
let sharedHandy: HandyBridgeService | null = null;
let sharedWhisper: LocalWhisperService | null = null;
let sharedMemory: VoiceMemoryService | null = null;
let sharedStreamManager: VoiceStreamSessionManager | null = null;

export function getEdgeTtsService(): EdgeTtsService {
  if (!sharedEdgeTts) {
    sharedEdgeTts = new EdgeTtsService();
  }
  return sharedEdgeTts;
}

export function getHandyBridgeService(): HandyBridgeService {
  if (!sharedHandy) {
    sharedHandy = new HandyBridgeService();
  }
  return sharedHandy;
}

export function getLocalWhisperService(): LocalWhisperService {
  if (!sharedWhisper) {
    sharedWhisper = new LocalWhisperService();
  }
  return sharedWhisper;
}

export function getVoiceMemoryService(): VoiceMemoryService {
  if (!sharedMemory) {
    sharedMemory = new VoiceMemoryService();
  }
  return sharedMemory;
}

export function getVoiceStreamSessionManager(): VoiceStreamSessionManager {
  if (!sharedStreamManager) {
    sharedStreamManager = new VoiceStreamSessionManager(
      getLocalWhisperService(),
      () => getVoiceMemoryService().getSettings(),
      {
        resolveHandyModelPath: () => {
          const models = getHandyBridgeService().getSuggestedModels();
          const installed = models.find((m) => m.engine === 'handy' && m.localPath?.toLowerCase().endsWith('.gguf'));
          return installed?.localPath ?? null;
        },
      }
    );
  }
  return sharedStreamManager;
}
