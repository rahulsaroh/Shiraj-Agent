/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { LocalWhisperService } from './LocalWhisperService';
import { VoiceMemoryService } from './VoiceMemoryService';

export { LocalWhisperService } from './LocalWhisperService';
export { extractMemoriesFromText, VoiceMemoryService } from './VoiceMemoryService';

let sharedWhisper: LocalWhisperService | null = null;
let sharedMemory: VoiceMemoryService | null = null;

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
