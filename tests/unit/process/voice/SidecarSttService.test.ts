/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_VOICE_SETTINGS } from '@/common/voice/types';
import {
  DEFAULT_SIDECAR_STT_ENDPOINT,
  DEFAULT_SIDECAR_STT_MODEL,
  encodePcm16WavBuffer,
  normalizeSidecarEndpoint,
  SidecarSttService,
} from '@/process/services/voice/SidecarSttService';
import { LocalWhisperService } from '@/process/services/voice/LocalWhisperService';

describe('SidecarSttService', () => {
  it('encodes 16kHz mono PCM16 WAV with valid RIFF/WAVE header and clamping', () => {
    const samples = new Float32Array([-2, -0.5, 0, 0.5, 2]);
    const wav = encodePcm16WavBuffer(samples, 16000);

    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.toString('ascii', 8, 12)).toBe('WAVE');
    expect(wav.toString('ascii', 12, 16)).toBe('fmt ');
    expect(wav.readUInt32LE(24)).toBe(16000);
    expect(wav.readUInt16LE(34)).toBe(16);
    expect(wav.toString('ascii', 36, 40)).toBe('data');
    expect(wav.length).toBe(44 + samples.length * 2);

    expect(wav.readInt16LE(44)).toBe(-32768);
    expect(wav.readInt16LE(52)).toBe(32767);
  });

  it('normalizes valid endpoints and rejects invalid URLs or protocols', () => {
    expect(normalizeSidecarEndpoint()).toBe(DEFAULT_SIDECAR_STT_ENDPOINT);
    expect(normalizeSidecarEndpoint('http://127.0.0.1:9000/v1/audio/transcriptions')).toBe(
      'http://127.0.0.1:9000/v1/audio/transcriptions'
    );
    expect(() => normalizeSidecarEndpoint('not-a-url')).toThrow(/Invalid STT sidecar endpoint URL/);
    expect(() => normalizeSidecarEndpoint('file:///tmp/model')).toThrow(/Unsupported STT sidecar protocol/);
  });

  it('posts multipart WAV to the sidecar endpoint and strips BLANK_AUDIO markers', async () => {
    let capturedUrl = '';
    let capturedBody: BodyInit | null | undefined;
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedBody = init?.body;
      return new Response(JSON.stringify({ text: '  hello world [BLANK_AUDIO]  ' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const service = new SidecarSttService({ fetchImpl });
    const pcm = new Float32Array(1600).fill(0.2);
    const result = await service.transcribe(
      pcm,
      { audio: Array.from(pcm), sampleRate: 16000, language: 'hinglish' },
      {
        ...DEFAULT_VOICE_SETTINGS,
        sttEngine: 'sidecar',
        sidecarEndpoint: 'http://127.0.0.1:8178/inference',
        sidecarModel: DEFAULT_SIDECAR_STT_MODEL,
      }
    );

    expect(capturedUrl).toBe('http://127.0.0.1:8178/inference');
    expect(capturedBody).toBeInstanceOf(FormData);
    const form = capturedBody as FormData;
    expect(form.get('model')).toBe(DEFAULT_SIDECAR_STT_MODEL);
    expect(form.get('language')).toBe('hi');
    expect(form.get('file')).toBeInstanceOf(Blob);
    expect(result.text).toBe('hello world');
    expect(result.model).toBe(DEFAULT_SIDECAR_STT_MODEL);
  });

  it('throws an actionable error when the sidecar is unreachable or returns an HTTP error', async () => {
    const unreachable = new SidecarSttService({
      fetchImpl: vi.fn(async () => {
        throw new TypeError('fetch failed');
      }) as unknown as typeof fetch,
    });
    await expect(unreachable.transcribe(new Float32Array([0.1, -0.1]), { audio: [0.1, -0.1] })).rejects.toThrow(
      /Native STT sidecar unreachable/
    );

    const badStatus = new SidecarSttService({
      fetchImpl: vi.fn(async () => new Response('model missing', { status: 503 })) as unknown as typeof fetch,
    });
    await expect(badStatus.transcribe(new Float32Array([0.1, -0.1]), { audio: [0.1, -0.1] })).rejects.toThrow(
      /HTTP 503.*model missing/
    );
  });

  it('routes LocalWhisperService.transcribe to sidecar when sttEngine is sidecar', async () => {
    const sidecarTranscribe = vi.fn(async () => ({
      text: 'fast nemotron transcript',
      durationMs: 42,
      model: DEFAULT_SIDECAR_STT_MODEL,
    }));
    const service = new LocalWhisperService({
      transcribe: sidecarTranscribe,
      probeReachable: vi.fn(async () => true),
    } as unknown as SidecarSttService);
    const audio = Array.from({ length: 1600 }, () => 0.15);

    const result = await service.transcribe(
      { audio, sampleRate: 16000, language: 'auto' },
      { ...DEFAULT_VOICE_SETTINGS, sttEngine: 'sidecar' }
    );

    expect(sidecarTranscribe).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      text: 'fast nemotron transcript',
      durationMs: 42,
      model: DEFAULT_SIDECAR_STT_MODEL,
    });
    expect(service.getStatus().state).toBe('unloaded');
  });

  it('falls back to local Whisper when sttEngine is handy and HTTP sidecar is unreachable', async () => {
    const sidecarTranscribe = vi.fn(async () => {
      throw new Error('Native STT sidecar unreachable at http://127.0.0.1:8178/inference (fetch failed)');
    });
    const service = new LocalWhisperService({
      transcribe: sidecarTranscribe,
      probeReachable: vi.fn(async () => true),
    } as unknown as SidecarSttService);
    const fakeAsr = vi.fn(async () => ({ text: 'fallback whisper transcript' }));
    (service as unknown as { transcriber: unknown }).transcriber = fakeAsr;
    await service.warmup(undefined, { ...DEFAULT_VOICE_SETTINGS, sttEngine: 'handy' });

    const audio = Array.from({ length: 1600 }, () => 0.15);
    const result = await service.transcribe(
      { audio, sampleRate: 16000, language: 'en' },
      { ...DEFAULT_VOICE_SETTINGS, sttEngine: 'handy' }
    );

    expect(sidecarTranscribe).toHaveBeenCalledTimes(1);
    expect(fakeAsr).toHaveBeenCalledTimes(1);
    expect(result.text).toBe('fallback whisper transcript');

    // Subsequent call within cooldown skips the unreachable sidecar immediately
    const second = await service.transcribe(
      { audio, sampleRate: 16000, language: 'en' },
      { ...DEFAULT_VOICE_SETTINGS, sttEngine: 'handy' }
    );
    expect(sidecarTranscribe).toHaveBeenCalledTimes(1);
    expect(second.text).toBe('fallback whisper transcript');
  });

  it('uses sidecar directly when sttEngine is handy and sidecar responds', async () => {
    const sidecarTranscribe = vi.fn(async () => ({
      text: 'handy sidecar transcript',
      durationMs: 18,
      model: DEFAULT_SIDECAR_STT_MODEL,
    }));
    const service = new LocalWhisperService({
      transcribe: sidecarTranscribe,
      probeReachable: vi.fn(async () => true),
    } as unknown as SidecarSttService);
    (service as unknown as { transcriber: unknown }).transcriber = vi.fn(async () => ({ text: 'local' }));
    await service.warmup(undefined, { ...DEFAULT_VOICE_SETTINGS, sttEngine: 'handy' });
    const audio = Array.from({ length: 1600 }, () => 0.15);

    const result = await service.transcribe(
      { audio, sampleRate: 16000, language: 'en' },
      { ...DEFAULT_VOICE_SETTINGS, sttEngine: 'handy' }
    );

    expect(sidecarTranscribe).toHaveBeenCalledTimes(1);
    expect(result.text).toBe('handy sidecar transcript');
  });
});
