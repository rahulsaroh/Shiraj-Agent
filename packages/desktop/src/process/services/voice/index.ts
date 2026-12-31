/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { EdgeTtsService } from './EdgeTtsService';
import { HandyStreamingService } from './HandyStreamingService';
import { VoiceMemoryService } from './VoiceMemoryService';

export { EdgeTtsService } from './EdgeTtsService';
export {
  HandyStreamingService,
  resolveHandySelectedModel,
  type HandyAccelerator,
  type HandySelectedModelConfig,
  type HandyStreamChunkRequest,
  type HandyStreamEvent,
  type HandyStreamFinalizeResult,
  type HandyStreamStartRequest,
  type HandyStreamStartResult,
} from './HandyStreamingService';
export { extractMemoriesFromText, VoiceMemoryService } from './VoiceMemoryService';

let sharedEdgeTts: EdgeTtsService | null = null;
let sharedHandyStream: HandyStreamingService | null = null;
let sharedMemory: VoiceMemoryService | null = null;

export function getEdgeTtsService(): EdgeTtsService {
  if (!sharedEdgeTts) {
    sharedEdgeTts = new EdgeTtsService();
  }
  return sharedEdgeTts;
}

export function getHandyStreamingService(): HandyStreamingService {
  if (!sharedHandyStream) {
    sharedHandyStream = new HandyStreamingService();
  }
  return sharedHandyStream;
}

export function getVoiceMemoryService(): VoiceMemoryService {
  if (!sharedMemory) {
    sharedMemory = new VoiceMemoryService();
  }
  return sharedMemory;
}
