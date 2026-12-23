/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_VOICE_SETTINGS, type VoiceSettings } from '@/common/voice/types';
import { LocalWhisperService, normalizeAudioSamples } from '@/process/services/voice/LocalWhisperService';
import type { SidecarSttService } from '@/process/services/voice/SidecarSttService';
import type { WhisperWorkerClient } from '@/process/services/voice/WhisperWorkerClient';

function createLoudPcm(length = 1600): Float32Array {
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    out[i] = Math.sin(i * 0.1) * 0.25;
  }
  return out;
}

function createMocks() {
  const sidecar = {
    probeReachable: vi.fn<() => Promise<boolean>>().mockResolvedValue(false),
    transcribe: vi.fn().mockResolvedValue({ text: 'from sidecar', durationMs: 5, model: 'nemotron' }),
  } as unknown as SidecarSttService;

  const worker = {
    warmup: vi.fn().mockResolvedValue(undefined),
    transcribe: vi.fn().mockResolvedValue('from local worker'),
    dispose: vi.fn(),
  } as unknown as WhisperWorkerClient;

  return { sidecar, worker };
}

describe('normalizeAudioSamples', () => {
  it('accepts Float32Array, ArrayBuffer, and legacy number[]', () => {
    const f32 = new Float32Array([0.1, -0.2, 0.3]);
    expect(normalizeAudioSamples(f32)).toBe(f32);

    const buf = f32.buffer.slice(0);
    const fromBuf = normalizeAudioSamples(buf);
    expect(fromBuf).toBeInstanceOf(Float32Array);
    expect(Array.from(fromBuf)).toEqual(Array.from(f32));

    const fromArr = normalizeAudioSamples([0.5, -0.5]);
    expect(fromArr).toBeInstanceOf(Float32Array);
    expect(fromArr.length).toBe(2);
    expect(fromArr[0]).toBeCloseTo(0.5);
  });
});

describe('LocalWhisperService handy background probe', () => {
  it('does not block first dictation waiting on a dead handy sidecar probe', async () => {
    const { sidecar, worker } = createMocks();
    const pendingProbe = new Promise<boolean>(() => {
      // Intentionally never settles during the first transcribe call
    });
    vi.mocked(sidecar.probeReachable).mockReturnValue(pendingProbe);

    const service = new LocalWhisperService(sidecar, worker);
    const settings: VoiceSettings = { ...DEFAULT_VOICE_SETTINGS, sttEngine: 'handy' };

    const result = await service.transcribe({ audio: createLoudPcm(), sampleRate: 16000 }, settings);
    expect(result.text).toBe('from local worker');
    expect(sidecar.probeReachable).toHaveBeenCalledTimes(1);
    expect(sidecar.transcribe).not.toHaveBeenCalled();
    expect(worker.transcribe).toHaveBeenCalledTimes(1);
  });

  it('uses sidecar when background probe confirms it is reachable', async () => {
    const { sidecar, worker } = createMocks();
    vi.mocked(sidecar.probeReachable).mockResolvedValue(true);

    const service = new LocalWhisperService(sidecar, worker);
    const settings: VoiceSettings = { ...DEFAULT_VOICE_SETTINGS, sttEngine: 'handy' };

    service.probeSidecarInBackground(settings.sidecarEndpoint);
    await Promise.resolve();
    await Promise.resolve();

    const result = await service.transcribe({ audio: createLoudPcm().buffer, sampleRate: 16000 }, settings);
    expect(result.text).toBe('from sidecar');
    expect(sidecar.transcribe).toHaveBeenCalledTimes(1);
    expect(worker.transcribe).not.toHaveBeenCalled();
  });

  it('falls back to local Whisper when port 8178 rejects HTTP POST with 426/404/405 (WS-only sidecar)', async () => {
    const { sidecar, worker } = createMocks();
    vi.mocked(sidecar.probeReachable).mockResolvedValue(true);
    vi.mocked(sidecar.transcribe).mockRejectedValue(
      new Error('Native STT sidecar error (HTTP 426) from http://127.0.0.1:8178/inference: Upgrade Required')
    );

    const service = new LocalWhisperService(sidecar, worker);
    const settings: VoiceSettings = { ...DEFAULT_VOICE_SETTINGS, sttEngine: 'handy' };

    service.probeSidecarInBackground(settings.sidecarEndpoint);
    await Promise.resolve();
    await Promise.resolve();

    const result = await service.transcribe({ audio: createLoudPcm(), sampleRate: 16000 }, settings);
    expect(result.text).toBe('from local worker');
    expect(sidecar.transcribe).toHaveBeenCalledTimes(1);
    expect(worker.transcribe).toHaveBeenCalledTimes(1);
  });
});
