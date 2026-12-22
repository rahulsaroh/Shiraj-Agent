/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { EdgeTtsService } from './EdgeTtsService';
import { LocalWhisperService } from './LocalWhisperService';
import { VoiceMemoryService } from './VoiceMemoryService';

export { EdgeTtsService } from './EdgeTtsService';
export { LocalWhisperService } from './LocalWhisperService';
export { extractMemoriesFromText, VoiceMemoryService } from './VoiceMemoryService';

let sharedEdgeTts: EdgeTtsService | null = null;
let sharedWhisper: LocalWhisperService | null = null;
let sharedMemory: VoiceMemoryService | null = null;

export function getEdgeTtsService(): EdgeTtsService {
  if (!sharedEdgeTts) {
    sharedEdgeTts = new EdgeTtsService();
  }
  return sharedEdgeTts;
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
