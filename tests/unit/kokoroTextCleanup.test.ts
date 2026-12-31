/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cleanTextForSpeech,
  kokoroTtsService,
  splitIntoSentences,
  trimAudioBufferSilence,
} from '../../packages/desktop/src/renderer/services/voice/KokoroTtsService';

describe('KokoroTtsService text utilities', () => {
  it('strips code fences, markdown links, and URLs for natural speech', () => {
    const raw = 'Check [the docs](https://example.com) and run:\n```ts\nconsole.log(1)\n```\nDone!';
    const cleaned = cleanTextForSpeech(raw);
    expect(cleaned).not.toContain('```');
    expect(cleaned).not.toContain('https://example.com');
    expect(cleaned).toContain('Check the docs and run:');
    expect(cleaned).toContain('Code block omitted.');
    expect(cleaned).toContain('Done!');
  });

  it('splits cleaned text into sentences', () => {
    const sentences = splitIntoSentences('Hello sir. Systems are online! Ready when you are?');
    expect(sentences).toEqual(['Hello sir.', 'Systems are online!', 'Ready when you are?']);
  });

  it('strips markdown headings, slashes, backslashes, and stray symbols without speaking punctuation', () => {
    const raw = '### Report\nSee C:\\Users\\test\\app/src/index.ts | **done** #tag ??? ... ---';
    const cleaned = cleanTextForSpeech(raw);
    expect(cleaned).not.toMatch(/[#\\/|*`]/);
    expect(cleaned).not.toContain('???');
    expect(cleaned).not.toContain('...');
    expect(cleaned).not.toContain('---');
    expect(cleaned).toContain('Report');
    expect(cleaned).toContain('done');
  });

  it('drops punctuation-only chunks when splitting into sentences', () => {
    expect(splitIntoSentences('? . --- # / \\')).toEqual([]);
  });

  it('trims excessive leading and trailing silence from decoded TTS buffers', () => {
    const sampleRate = 1000;
    const samples = new Float32Array(1000); // 1000ms
    // 200ms leading silence, 200ms speech, 600ms trailing silence
    samples.fill(0.5, 200, 400);
    const input = {
      length: samples.length,
      numberOfChannels: 1,
      sampleRate,
      getChannelData: () => samples,
    } as unknown as AudioBuffer;
    const copied: Float32Array[] = [];
    const ctx = {
      createBuffer: (_channels: number, length: number, rate: number) => ({
        length,
        numberOfChannels: 1,
        sampleRate: rate,
        copyToChannel: (data: Float32Array) => {
          copied.push(data);
        },
      }),
    } as unknown as AudioContext;

    const out = trimAudioBufferSilence(ctx, input);
    // Expected ~20ms leading + 200ms speech + 80ms trailing = 300ms (samples 180..480)
    expect(out.length).toBe(300);
    expect(copied[0]?.length).toBe(300);
  });
});

const { load } = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock('kokoro-js', () => ({ KokoroTTS: { from_pretrained: load } }));

function mockSystemSpeech() {
  const speak = vi.fn((utterance: { onend: () => void }) => utterance.onend());
  vi.stubGlobal('window', { speechSynthesis: { getVoices: () => [], speak, cancel: vi.fn() } });
  vi.stubGlobal('SpeechSynthesisUtterance', class {});
  return speak;
}

afterEach(() => {
  kokoroTtsService.stop();
  vi.unstubAllGlobals();
  load.mockReset();
});

it('never probes an adapter in CPU mode', async () => {
  const requestAdapter = vi.fn();
  vi.stubGlobal('navigator', { gpu: { requestAdapter } });
  mockSystemSpeech();
  load.mockResolvedValue({});
  kokoroTtsService.enqueue('First sentence.', undefined, 'q4', 'cpu');
  await vi.waitFor(() => expect(load).toHaveBeenCalledWith(expect.any(String), { device: 'wasm', dtype: 'q4' }));
  expect(requestAdapter).not.toHaveBeenCalled();
});

it('falls back to WASM if adapter acquisition rejects', async () => {
  vi.stubGlobal('navigator', { gpu: { requestAdapter: vi.fn().mockRejectedValue(new Error('Unavailable')) } });
  mockSystemSpeech();
  load.mockResolvedValue({});
  kokoroTtsService.enqueue('Next sentence.', undefined, 'q8', 'gpu');
  await vi.waitFor(() => expect(load).toHaveBeenCalledWith(expect.any(String), { device: 'wasm', dtype: 'q8' }));
});

it('retries failed GPU generation on WASM without replaying the warmup sentence', async () => {
  vi.stubGlobal('navigator', { gpu: { requestAdapter: vi.fn().mockResolvedValue({}) } });
  const speak = mockSystemSpeech();
  const generateGpu = vi.fn().mockRejectedValue(new Error('Device lost'));
  const generateWasm = vi.fn().mockResolvedValue({ audio: new Float32Array(), sampling_rate: 24000 });
  load.mockImplementation((_model, { device }) =>
    Promise.resolve({ generate: device === 'webgpu' ? generateGpu : generateWasm })
  );
  kokoroTtsService.enqueue('Warmup sentence.', undefined, 'q8', 'auto');
  await vi.waitFor(() => expect(load).toHaveBeenCalledWith(expect.any(String), { device: 'webgpu', dtype: 'fp32' }));
  kokoroTtsService.enqueue('Retry this sentence.', undefined, 'q8', 'auto');
  await vi.waitFor(() => expect(kokoroTtsService.getBackend()).toBe('fallback'));
  expect(generateWasm.mock.calls.map(([text]) => text)).toEqual(['Retry this sentence.']);
  expect(speak).toHaveBeenCalledTimes(1);
});

it('keeps Edge mode on the configured Edge voice, retries once, and never falls back to Kokoro or system speech', async () => {
  const voiceSynthesizeEdge = vi.fn().mockRejectedValue(new Error('Edge timeout'));
  const speak = vi.fn();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubGlobal('window', {
    electronAPI: { voiceSynthesizeEdge },
    speechSynthesis: { getVoices: () => [], speak, cancel: vi.fn() },
  });
  vi.stubGlobal('SpeechSynthesisUtterance', class {});

  kokoroTtsService.enqueue('नमस्ते, checking status.', 'bm_george', 'q8', 'cpu', 'edge', 'en-US-OliverNeural');
  await vi.waitFor(() => expect(voiceSynthesizeEdge).toHaveBeenCalledTimes(2));
  await vi.waitFor(() => expect(warn).toHaveBeenCalled());

  expect(voiceSynthesizeEdge.mock.calls.map(([req]) => req.voice)).toEqual([
    'en-US-OliverNeural',
    'en-US-OliverNeural',
  ]);
  expect(load).not.toHaveBeenCalled();
  expect(speak).not.toHaveBeenCalled();
  warn.mockRestore();
});

it('prioritizes the first unprefetched Edge sentence before starting lookahead prefetch', async () => {
  const resolvers: Array<() => void> = [];
  const voiceSynthesizeEdge = vi.fn().mockImplementation(
    () =>
      new Promise((resolve) => {
        resolvers.push(() => resolve({ success: true, data: { audioBase64: 'AA==' } }));
      })
  );
  const start = vi.fn();
  const fakeBuffer = {
    length: 10,
    duration: 0.1,
    numberOfChannels: 1,
    sampleRate: 24000,
    getChannelData: () => new Float32Array(10),
  };
  let triggerEnded: (() => void) | undefined;
  const fakeSource = {
    buffer: null,
    connect: vi.fn(),
    disconnect: vi.fn(),
    stop: vi.fn(),
    start,
    set onended(fn: () => void) {
      triggerEnded = fn;
    },
  };
  vi.stubGlobal('atob', () => '\x00');
  const audioCtxState = { state: 'running' };
  vi.stubGlobal(
    'AudioContext',
    class {
      get state() {
        return audioCtxState.state;
      }
      currentTime = 0;
      destination = {};
      resume = vi.fn();
      decodeAudioData = vi.fn().mockResolvedValue(fakeBuffer);
      createBufferSource = () => fakeSource;
    }
  );
  vi.stubGlobal('window', {
    electronAPI: { voiceSynthesizeEdge },
  });

  kokoroTtsService.enqueue(
    'First sentence. Second sentence. Third sentence.',
    'bm_george',
    'q8',
    'cpu',
    'edge',
    'en-US-AndrewMultilingualNeural'
  );

  // Only sentence 1 should be requested before it finishes synthesizing.
  await vi.waitFor(() => expect(voiceSynthesizeEdge).toHaveBeenCalledTimes(1));
  expect(voiceSynthesizeEdge.mock.calls[0]?.[0]?.text).toBe('First sentence.');

  // Once sentence 1 resolves, it starts playing and triggers lookahead prefetch for 2 and 3.
  resolvers[0]?.();
  await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
  await vi.waitFor(() => expect(voiceSynthesizeEdge).toHaveBeenCalledTimes(3));
  expect(voiceSynthesizeEdge.mock.calls.slice(1).map(([req]) => req.text)).toEqual([
    'Second sentence.',
    'Third sentence.',
  ]);

  // Clean up remaining pending promises so drainQueue exits cleanly.
  resolvers[1]?.();
  resolvers[2]?.();
  triggerEnded?.();
  await Promise.resolve();
  kokoroTtsService.stop();
  audioCtxState.state = 'closed';
});

it('caps concurrent Edge prefetch to 2 sentences while playing a full multi-sentence reply without bracketed text', async () => {
  const resolvers: Array<() => void> = [];
  const requestedTexts: string[] = [];
  const voiceSynthesizeEdge = vi.fn().mockImplementation((req: { text: string }) => {
    requestedTexts.push(req.text);
    return new Promise((resolve) => {
      resolvers.push(() => resolve({ success: true, data: { audioBase64: 'AA==' } }));
    });
  });
  const start = vi.fn();
  const fakeBuffer = {
    length: 10,
    duration: 0.1,
    numberOfChannels: 1,
    sampleRate: 24000,
    getChannelData: () => new Float32Array(10),
  };
  let triggerEnded: (() => void) | undefined;
  const fakeSource = {
    buffer: null,
    connect: vi.fn(),
    disconnect: vi.fn(),
    stop: vi.fn(),
    start,
    set onended(fn: () => void) {
      triggerEnded = fn;
    },
  };
  vi.stubGlobal('atob', () => '\x00');
  const audioCtxState = { state: 'running' };
  vi.stubGlobal(
    'AudioContext',
    class {
      get state() {
        return audioCtxState.state;
      }
      currentTime = 0;
      destination = {};
      resume = vi.fn();
      decodeAudioData = vi.fn().mockResolvedValue(fakeBuffer);
      createBufferSource = () => fakeSource;
    }
  );
  vi.stubGlobal('window', {
    electronAPI: { voiceSynthesizeEdge },
  });

  kokoroTtsService.enqueue(
    'One (skip me). Two [hidden]. Three {debug}. Four done.',
    'bm_george',
    'q8',
    'cpu',
    'edge',
    'en-US-AndrewMultilingualNeural'
  );

  // Sentence 1 resolves first; prefetch launches only sentences 2 and 3 (lookahead = 2).
  await vi.waitFor(() => expect(voiceSynthesizeEdge).toHaveBeenCalledTimes(1));
  resolvers[0]?.();
  await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
  await vi.waitFor(() => expect(voiceSynthesizeEdge).toHaveBeenCalledTimes(3));
  expect(requestedTexts).toEqual(['One.', 'Two.', 'Three.']);

  // Finishing sentence 1 shifts sentence 2 and prefetches sentence 4.
  resolvers[1]?.();
  resolvers[2]?.();
  triggerEnded?.();
  await vi.waitFor(() => expect(voiceSynthesizeEdge).toHaveBeenCalledTimes(4));
  expect(requestedTexts[3]).toBe('Four done.');

  resolvers[3]?.();
  await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(2));
  triggerEnded?.();
  await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(3));
  triggerEnded?.();
  await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(4));
  triggerEnded?.();
  audioCtxState.state = 'closed';
});
