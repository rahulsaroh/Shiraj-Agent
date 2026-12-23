/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { VoiceStreamEvent } from '@/common/voice/types';

export type VoiceStreamEventEmitter = (event: VoiceStreamEvent) => void;

export type StreamingAsrStartOptions = {
  sessionId: string;
  sampleRate: number;
  language?: string;
  emit: VoiceStreamEventEmitter;
};

/**
 * Common adapter contract for streaming ASR backends plugged into
 * `VoiceStreamSessionManager` (native WebSocket sidecar or rolling-window local Whisper).
 */
export type StreamingAsrAdapter = {
  readonly id: string;
  start(options: StreamingAsrStartOptions): Promise<void> | void;
  pushChunk(pcm: Float32Array): boolean;
  stop(): Promise<boolean>;
  abort(): boolean;
};
