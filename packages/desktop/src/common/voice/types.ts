/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export type VoiceModeState = 'idle' | 'listening' | 'transcribing' | 'thinking' | 'speaking' | 'error';

export type VoiceMemoryCategory = 'preference' | 'fact' | 'correction' | 'habit';

export type VoiceMemoryEntry = {
  id: string;
  category: VoiceMemoryCategory;
  key: string;
  content: string;
  confidence: number;
  hitCount: number;
  createdAt: number;
  updatedAt: number;
};

export type VoiceSttEngine = 'local' | 'gemini';

export type VoiceTtsEngine = 'edge' | 'kokoro';

export type VoiceComputePreference = 'auto' | 'gpu' | 'cpu';

export type DictateShortcut = 'Ctrl+Shift+Space' | 'Alt+Space' | 'Ctrl+Shift+D';

export const VOICE_TURN_PAUSES_MS = [1500, 2500, 4000, 6000] as const;

export type VoiceSettings = {
  enabled: boolean;
  handsFree: boolean;
  turnPauseMs: (typeof VOICE_TURN_PAUSES_MS)[number];
  waitForOver: boolean;
  wakeWordEnabled?: boolean;
  autoSpeak: boolean;
  bargeIn: boolean;
  sttEngine: VoiceSttEngine;
  geminiApiKey?: string;
  whisperModel: string;
  ttsEngine: VoiceTtsEngine;
  edgeVoice: string;
  kokoroVoice: string;
  kokoroDtype: 'q8' | 'q4' | 'fp32';
  localComputePreference: VoiceComputePreference;
  language: string;
  adaptiveMemoryEnabled: boolean;
  dictateShortcut: DictateShortcut;
  dictateAutoSend: boolean;
  dictateGlobalHotkey: boolean;
  dictateButtonVisible: boolean;
};

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  enabled: false,
  handsFree: true,
  turnPauseMs: 2500,
  waitForOver: false,
  wakeWordEnabled: false,
  autoSpeak: true,
  bargeIn: true,
  sttEngine: 'local',
  whisperModel: 'onnx-community/whisper-small',
  ttsEngine: 'edge',
  edgeVoice: 'en-US-AndrewMultilingualNeural',
  kokoroVoice: 'bm_george',
  kokoroDtype: 'q8',
  localComputePreference: 'cpu',
  language: 'auto',
  adaptiveMemoryEnabled: true,
  dictateShortcut: 'Ctrl+Shift+Space',
  dictateAutoSend: false,
  dictateGlobalHotkey: false,
  dictateButtonVisible: true,
};

export type VoiceWhisperStatus = {
  state: 'unloaded' | 'loading' | 'ready' | 'error';
  model: string;
  error?: string;
};

export type VoiceTranscribeRequest = {
  audio: number[];
  sampleRate?: number;
  language?: string;
};

export type VoiceTranscribeResult = {
  text: string;
  durationMs: number;
  model: string;
};

export type VoiceSynthesizeRequest = {
  text: string;
  voice: string;
  rate?: string;
};

export type VoiceSynthesizeResult = {
  audioBase64: string;
  mimeType: string;
  voice: string;
};

export type VoiceLearnRequest = {
  userText: string;
  assistantText?: string;
};

export type VoiceIpcResult<T> = {
  success: boolean;
  data?: T;
  error?: string;
};
