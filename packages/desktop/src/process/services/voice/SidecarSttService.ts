/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import net from 'node:net';
import type { VoiceSettings, VoiceTranscribeRequest, VoiceTranscribeResult } from '@/common/voice/types';

export const DEFAULT_SIDECAR_STT_ENDPOINT = 'http://127.0.0.1:8178/inference';
export const DEFAULT_SIDECAR_STT_MODEL = 'nvidia/nemotron-3.5-asr-streaming-0.6b';
const REQUEST_TIMEOUT_MS = 30_000;
const LOCAL_PROBE_TIMEOUT_MS = 500;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

function defaultPortForProtocol(protocol: string): number {
  return protocol === 'https:' ? 443 : 80;
}

/**
 * Encode normalized 16kHz mono Float32 PCM samples into a RIFF/WAVE PCM16 Buffer.
 */
export function encodePcm16WavBuffer(samples: Float32Array, sampleRate = 16000): Buffer {
  const dataBytes = samples.length * 2;
  const buffer = Buffer.alloc(44 + dataBytes);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    buffer.writeInt16LE(clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff), 44 + i * 2);
  }
  return buffer;
}

/**
 * Validate and normalize a local/remote STT sidecar HTTP endpoint.
 */
export function normalizeSidecarEndpoint(endpoint?: string): string {
  const raw = endpoint?.trim() || DEFAULT_SIDECAR_STT_ENDPOINT;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Invalid STT sidecar endpoint URL: "${raw}". Expected e.g. ${DEFAULT_SIDECAR_STT_ENDPOINT}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported STT sidecar protocol "${parsed.protocol}". Use http:// or https://.`);
  }
  return parsed.toString();
}

export type SidecarSttOptions = {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

/**
 * HTTP adapter for a native fast STT sidecar (e.g. Handy/transcribe-rs Nemotron
 * streaming server, whisper.cpp `whisper-server`, or OpenAI-compatible
 * `/v1/audio/transcriptions` endpoint).
 */
export class SidecarSttService {
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options?: SidecarSttOptions) {
    this.fetchImpl = options?.fetchImpl ?? fetch;
    this.timeoutMs = options?.timeoutMs ?? REQUEST_TIMEOUT_MS;
  }

  /**
   * Fast TCP reachability probe for loopback sidecar endpoints so a missing
   * local Handy server fails in ~500ms instead of stalling transcription.
   * Non-loopback URLs return true so remote endpoints use normal HTTP handling.
   */
  probeReachable(endpoint?: string, timeoutMs = LOCAL_PROBE_TIMEOUT_MS): Promise<boolean> {
    let parsed: URL;
    try {
      parsed = new URL(normalizeSidecarEndpoint(endpoint));
    } catch {
      return Promise.resolve(true);
    }
    if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
      return Promise.resolve(true);
    }
    const port = parsed.port ? Number(parsed.port) : defaultPortForProtocol(parsed.protocol);
    const host = parsed.hostname.replace(/^\[|\]$/g, '');
    return new Promise<boolean>((resolve) => {
      const socket = net.createConnection({ host, port });
      let settled = false;
      const done = (reachable: boolean) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve(reachable);
      };
      socket.setTimeout(timeoutMs);
      socket.once('connect', () => done(true));
      socket.once('timeout', () => done(false));
      socket.once('error', () => done(false));
    });
  }

  async transcribe(
    pcm: Float32Array,
    request: VoiceTranscribeRequest,
    settings?: VoiceSettings
  ): Promise<VoiceTranscribeResult> {
    const startedAt = Date.now();
    const endpoint = normalizeSidecarEndpoint(settings?.sidecarEndpoint);
    const model = settings?.sidecarModel?.trim() || DEFAULT_SIDECAR_STT_MODEL;
    const sampleRate = request.sampleRate || 16000;
    const wav = encodePcm16WavBuffer(pcm, sampleRate);

    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'audio.wav');
    form.append('model', model);
    form.append('response_format', 'json');
    const lang = request.language?.trim().toLowerCase();
    if (lang && lang !== 'auto') {
      form.append('language', lang === 'hinglish' ? 'hi' : lang);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let response: Response;
    try {
      response = await this.fetchImpl(endpoint, {
        method: 'POST',
        body: form,
        signal: controller.signal,
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Native STT sidecar unreachable at ${endpoint} (${reason}). Start your whisper.cpp / transcribe-rs Nemotron server or switch Speech Recognition mode.`,
        { cause: error }
      );
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new Error(
        `Native STT sidecar error (HTTP ${response.status}) from ${endpoint}${body ? `: ${body.slice(0, 200)}` : ''}`
      );
    }

    const payload = (await response.json()) as { text?: string; transcript?: string };
    const text = (payload.text ?? payload.transcript ?? '').replace(/\[BLANK_AUDIO\]/gi, '').trim();
    return {
      text,
      durationMs: Date.now() - startedAt,
      model,
    };
  }
}
