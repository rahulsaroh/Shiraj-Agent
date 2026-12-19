/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { kokoroTtsService } from '@/renderer/services/voice/KokoroTtsService';
import { WebAudioVad } from '@/renderer/services/voice/WebAudioVad';

describe('Jarvis microphone capture', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function mockMicrophone(echoCancellation = true) {
    const stop = vi.fn();
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: async () => ({
          getTracks: () => [{ stop }],
          getAudioTracks: () => [{ getSettings: () => ({ echoCancellation }) }],
        }),
      },
    });
    return stop;
  }

  function createVad() {
    return new WebAudioVad({ onSpeechStart: vi.fn(), onSpeechEnd: vi.fn() });
  }

  it('releases the acquired microphone and context after audio startup fails', async () => {
    const stop = mockMicrophone();
    const close = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal(
      'AudioContext',
      class {
        state = 'suspended';
        resume = vi.fn().mockRejectedValue(new Error('Audio output unavailable'));
        close = close;
      }
    );
    const vad = createVad();

    await expect(vad.start()).rejects.toThrow('Audio output unavailable');
    vad.destroy();

    expect(stop).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  });

  it('does not connect a microphone when stopped during audio context startup', async () => {
    mockMicrophone();
    const createMediaStreamSource = vi.fn();
    const resume = Promise.withResolvers<void>();
    vi.stubGlobal(
      'AudioContext',
      class {
        state = 'suspended';
        resume = () => resume.promise;
        close = vi.fn().mockResolvedValue(undefined);
        createMediaStreamSource = createMediaStreamSource;
      }
    );
    const vad = createVad();
    const startup = vad.start();
    await Promise.resolve();

    vad.destroy();
    resume.resolve();
    await startup;

    expect(createMediaStreamSource).not.toHaveBeenCalled();
  });

  function mockCapture() {
    const processor = {
      onaudioprocess: null as ((event: { inputBuffer: { getChannelData: () => Float32Array } }) => void) | null,
      connect: vi.fn(),
      disconnect: vi.fn(),
    };
    vi.stubGlobal(
      'AudioContext',
      class {
        state = 'running';
        sampleRate = 16000;
        createMediaStreamSource = () => ({ connect: vi.fn(), disconnect: vi.fn() });
        createScriptProcessor = () => processor;
        close = vi.fn().mockResolvedValue(undefined);
      }
    );
    const clock = vi.spyOn(performance, 'now');
    return (amplitude: number, time: number) => {
      clock.mockReturnValue(time);
      processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(2048).fill(amplitude) } });
    };
  }

  it('keeps speech on both sides of a thinking pause in one turn', async () => {
    mockMicrophone();
    const frame = mockCapture();
    const onSpeechEnd = vi.fn<(audio: Float32Array) => void>();
    const vad = new WebAudioVad({
      silenceTimeoutMs: () => 2500,
      onSpeechStart: vi.fn(),
      onSpeechEnd,
    });
    await vad.start();

    frame(0.2, 0);
    frame(0.2, 128);
    frame(0, 1500);
    expect(onSpeechEnd).not.toHaveBeenCalled();
    frame(0.3, 2000);
    frame(0, 3000);
    frame(0, 4500);

    const audio = onSpeechEnd.mock.calls[0]?.[0];
    expect(audio?.includes(Math.fround(0.3))).toBe(true);
    expect(audio).toHaveLength(2048 * 5);
    vad.destroy();
  });

  it('discards speech buffered before playback and accepts a fresh phrase afterward', async () => {
    mockMicrophone();
    const frame = mockCapture();
    const speak = vi.fn<(utterance: { onend: () => void }) => void>();
    vi.stubGlobal('speechSynthesis', { getVoices: () => [], speak });
    vi.stubGlobal(
      'SpeechSynthesisUtterance',
      class {
        onend: (() => void) | null = null;
      }
    );
    const onSpeechStart = vi.fn();
    const onSpeechEnd = vi.fn();
    const vad = new WebAudioVad({
      shouldIgnoreAudio: () => kokoroTtsService.isMicrophoneSuppressed(),
      onSpeechStart,
      onSpeechEnd,
    });
    await vad.start();
    frame(0.2, 0);
    frame(0.2, 250);
    kokoroTtsService.enqueue('नमस्ते।');
    expect(speak).toHaveBeenCalledOnce();
    frame(0.4, 500);
    frame(0.4, 750);
    speak.mock.calls[0][0].onend();
    await Promise.resolve();
    frame(0.4, 850);
    frame(0.4, 1000);
    frame(0, 2000);
    expect(onSpeechEnd).not.toHaveBeenCalled();

    frame(0.2, 2250);
    frame(0.2, 2500);
    frame(0.2, 2750);
    frame(0, 4000);
    expect(onSpeechStart).toHaveBeenCalledTimes(2);
    expect(onSpeechEnd).toHaveBeenCalledOnce();
    vad.destroy();
  });

  it.each([true, false])('requires continued speech after playback stops (continued: %s)', async (continued) => {
    mockMicrophone();
    const frame = mockCapture();
    let playing = true;
    let coolingDown = false;
    const stopPlayback = vi.fn(() => {
      playing = false;
      coolingDown = true;
    });
    const onSpeechEnd = vi.fn<(audio: Float32Array) => void>();
    const vad = new WebAudioVad({
      shouldIgnoreAudio: () => playing || coolingDown,
      interruptionThreshold: () => (playing ? 0.065 : undefined),
      onInterruptPlayback: stopPlayback,
      onSpeechStart: vi.fn(),
      onSpeechEnd,
    });
    await vad.start();
    frame(0.035, 0);
    frame(0.035, 128);
    expect(stopPlayback).not.toHaveBeenCalled();

    frame(0.2, 256);
    frame(0.2, 384);
    expect(stopPlayback).toHaveBeenCalledOnce();
    frame(0.8, 512);
    coolingDown = false;
    frame(continued ? 0.1 : 0, 900);
    frame(0, 2200);

    if (continued) {
      const audio = onSpeechEnd.mock.calls[0]?.[0];
      expect(audio?.[0]).toBeCloseTo(0.2);
      expect(audio?.includes(Math.fround(0.8))).toBe(false);
    } else {
      expect(onSpeechEnd).not.toHaveBeenCalled();
    }
    vad.destroy();
  });

  it('keeps the playback guard when the microphone does not provide echo cancellation', async () => {
    mockMicrophone(false);
    const frame = mockCapture();
    const onInterruptPlayback = vi.fn();
    const onSpeechEnd = vi.fn();
    const vad = new WebAudioVad({
      shouldIgnoreAudio: () => true,
      interruptionThreshold: () => 0.065,
      onInterruptPlayback,
      onSpeechStart: vi.fn(),
      onSpeechEnd,
    });
    await vad.start();
    frame(0.3, 0);
    frame(0.3, 128);
    frame(0, 1500);

    expect(onInterruptPlayback).not.toHaveBeenCalled();
    expect(onSpeechEnd).not.toHaveBeenCalled();
    vad.destroy();
  });
});
