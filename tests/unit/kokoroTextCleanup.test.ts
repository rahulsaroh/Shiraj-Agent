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
