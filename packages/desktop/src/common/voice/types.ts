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

export type VoiceSttEngine = 'handy' | 'sidecar' | 'local' | 'gemini';

export type VoiceTtsEngine = 'edge' | 'kokoro';

export type VoiceComputePreference = 'auto' | 'gpu' | 'cpu';

export type DictateShortcut = 'Ctrl+Shift+Space' | 'Alt+Space' | 'Ctrl+Shift+D';

export const DICTATE_SEND_MODES = ['manual', 'auto_pause', 'over_cue'] as const;

export type DictateSendMode = (typeof DICTATE_SEND_MODES)[number];

export const VOICE_TURN_PAUSES_MS = [700, 1000, 1500, 2500, 4000, 6000, 10000, 15000] as const;

export type VoiceSettings = {
  enabled: boolean;
  handsFree: boolean;
  turnPauseMs: (typeof VOICE_TURN_PAUSES_MS)[number];
  waitForOver: boolean;
  autoSubmit: boolean;
  wakeWordEnabled?: boolean;
  autoSpeak: boolean;
  bargeIn: boolean;
  sttEngine: VoiceSttEngine;
  geminiApiKey?: string;
  sidecarEndpoint?: string;
  sidecarWsEndpoint?: string;
  sidecarModel?: string;
  whisperModel: string;
  ttsEngine: VoiceTtsEngine;
  edgeVoice: string;
  kokoroVoice: string;
  kokoroDtype: 'q8' | 'q4' | 'fp32';
  localComputePreference: VoiceComputePreference;
  language: string;
  adaptiveMemoryEnabled: boolean;
  dictateShortcut: DictateShortcut;
  dictateSendMode: DictateSendMode;
  dictateAutoSend: boolean;
  dictateGlobalHotkey: boolean;
  dictateButtonVisible: boolean;
};

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  enabled: false,
  handsFree: true,
  turnPauseMs: 1500,
  waitForOver: false,
  autoSubmit: true,
  wakeWordEnabled: false,
  autoSpeak: true,
  bargeIn: true,
  sttEngine: 'handy',
  sidecarEndpoint: 'http://127.0.0.1:8178/inference',
  sidecarWsEndpoint: 'ws://127.0.0.1:8178/stream',
  sidecarModel: 'nvidia/nemotron-3.5-asr-streaming-0.6b',
  whisperModel: 'onnx-community/whisper-small',
  ttsEngine: 'edge',
  edgeVoice: 'en-US-AndrewMultilingualNeural',
  kokoroVoice: 'bm_george',
  kokoroDtype: 'q8',
  localComputePreference: 'cpu',
  language: 'auto',
  adaptiveMemoryEnabled: true,
  dictateShortcut: 'Ctrl+Shift+Space',
  dictateSendMode: 'manual',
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
  audio: Float32Array | ArrayBuffer | number[];
  sampleRate?: number;
  language?: string;
};

export type VoiceTranscribeResult = {
  text: string;
  durationMs: number;
  model: string;
};

export type VoiceStreamStartRequest = {
  sessionId?: string;
  sampleRate?: number;
  language?: string;
};

export type VoiceStreamStartResult = {
  sessionId: string;
};

export type VoiceStreamChunkRequest = {
  sessionId: string;
  pcm: Float32Array | ArrayBuffer;
};

export type VoiceStreamControlRequest = {
  sessionId: string;
};

export type VoiceStreamEventType = 'ready' | 'partial' | 'final' | 'done' | 'error';

export type VoiceStreamEvent = {
  sessionId: string;
  type: VoiceStreamEventType;
  text?: string;
  code?: string;
  msg?: string;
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

export type HandyModelCatalogEntry = {
  id: string;
  name: string;
  description: string;
  engine: 'handy' | 'local';
  repoId: string;
  fileName?: string;
  sizeLabel: string;
  downloadUrl: string;
  recommended?: boolean;
  languages: string;
  installed: boolean;
  localPath?: string;
};

export type HandyModelDownloadProgress = {
  modelId: string;
  status: 'downloading' | 'completed' | 'cancelled' | 'error';
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  localPath?: string;
  error?: string;
};

export type HandyStatus = {
  installed: boolean;
  running: boolean;
  executablePath?: string;
  dataDir: string;
  historyDbPath?: string;
  activeModel?: string;
  activeLanguage?: string;
  pasteMethod?: string;
  suggestedModels: HandyModelCatalogEntry[];
};

export type HandyTranscriptEntry = {
  id: number;
  timestamp: number;
  text: string;
  postProcessedText?: string;
  language?: string;
};
