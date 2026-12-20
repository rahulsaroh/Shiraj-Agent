/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_VOICE_SETTINGS } from '@/common/voice/types';
import type { WebAudioVadOptions } from '@/renderer/services/voice/WebAudioVad';
import { useJarvisVoice } from '@/renderer/hooks/system/useJarvisVoice';

const vad = vi.hoisted(() => ({ options: undefined as WebAudioVadOptions | undefined }));

vi.mock('@/common', () => {
  const responseStream = { on: () => () => {} };
  return { ipcBridge: { conversation: { responseStream }, acpConversation: { responseStream } } };
});
vi.mock('@/renderer/utils/platform', () => ({ isElectronDesktop: () => true }));
vi.mock('@/renderer/services/voice/KokoroTtsService', () => ({
  kokoroTtsService: { onSpeakingChange: () => () => {}, stop: vi.fn() },
}));
vi.mock('@/renderer/services/voice/WebAudioVad', () => ({
  WebAudioVad: class {
    constructor(options: WebAudioVadOptions) {
      vad.options = options;
    }
    async start() {}
    destroy() {}
  },
}));

describe('Jarvis voice turn submission', () => {
  afterEach(() => {
    vad.options = undefined;
    vi.unstubAllGlobals();
  });

  async function startJarvis(waitForOver: boolean) {
    const settings = {
      ...DEFAULT_VOICE_SETTINGS,
      enabled: true,
      adaptiveMemoryEnabled: false,
      waitForOver,
    };
    const voiceTranscribe = vi.fn();
    const onSendPrompt = vi.fn();
    vi.stubGlobal('electronAPI', {
      voiceGetSettings: async () => ({ success: true, data: settings }),
      voiceTranscribe,
    });
    const hook = renderHook(({ conversationId }) => useJarvisVoice({ conversationId, onSendPrompt }), {
      initialProps: { conversationId: 'first-chat' },
    });
    await waitFor(() => expect(hook.result.current.voiceState).toBe('listening'));
    return { ...hook, voiceTranscribe, onSendPrompt };
  }

  function hearSpeech() {
    vad.options?.onSpeechEnd(new Float32Array([0.2]));
  }

  it('keeps the desktop microphone opt-in even when chat voice is saved as enabled', async () => {
    const voiceUpdateSettings = vi.fn();
    const voiceGetSettings = vi.fn(async () => ({
      success: true,
      data: { ...DEFAULT_VOICE_SETTINGS, enabled: true, handsFree: false },
    }));
    vi.stubGlobal('electronAPI', { voiceGetSettings, voiceUpdateSettings });
    const { result, rerender } = renderHook(
      (sessionEnabled: boolean) => useJarvisVoice({ sessionEnabled, onSendPrompt: vi.fn() }),
      { initialProps: false }
    );
    await act(async () => {});
    expect(vad.options).toBeUndefined();
    rerender(true);
    await waitFor(() => expect(result.current.voiceState).toBe('listening'));
    rerender(false);
    expect(result.current.voiceState).toBe('idle');
    expect(voiceUpdateSettings).not.toHaveBeenCalled();
  });

  it('holds speech across pauses and submits it once on a standalone Over', async () => {
    const { result, voiceTranscribe, onSendPrompt } = await startJarvis(true);
    for (const text of ['Look over this report.', 'Focus on the totals.', '“OVER!”', 'Over.']) {
      voiceTranscribe.mockResolvedValueOnce({ success: true, data: { text } });
    }

    await act(async () => hearSpeech());
    expect(result.current.lastTranscript).toBe('Look over this report.');
    expect(onSendPrompt).not.toHaveBeenCalled();

    await act(async () => {
      hearSpeech();
      hearSpeech();
      hearSpeech();
    });
    expect(onSendPrompt.mock.calls).toEqual([['Look over this report. Focus on the totals.']]);
  });

  it('uses the saved pause and sends without a cue when wait mode is off', async () => {
    const { voiceTranscribe, onSendPrompt } = await startJarvis(false);
    const pause = vad.options?.silenceTimeoutMs;
    expect(typeof pause === 'function' ? pause() : pause).toBe(2500);
    voiceTranscribe.mockResolvedValueOnce({ success: true, data: { text: 'Read the report.' } });

    await act(async () => hearSpeech());
    expect(onSendPrompt.mock.calls).toEqual([['Read the report.']]);
  });

  it('discards a pending turn when moving to another conversation', async () => {
    const { rerender, voiceTranscribe, onSendPrompt } = await startJarvis(true);
    voiceTranscribe.mockResolvedValueOnce({ success: true, data: { text: 'Only for this chat.' } });
    voiceTranscribe.mockResolvedValueOnce({ success: true, data: { text: 'Over.' } });

    await act(async () => hearSpeech());
    rerender({ conversationId: 'second-chat' });
    await act(async () => hearSpeech());

    expect(onSendPrompt).not.toHaveBeenCalled();
  });

  it('does not submit held speech when switching back to automatic sending', async () => {
    const { result, voiceTranscribe, onSendPrompt } = await startJarvis(true);
    voiceTranscribe.mockResolvedValueOnce({ success: true, data: { text: 'Unfinished thought.' } });
    voiceTranscribe.mockResolvedValueOnce({ success: true, data: { text: 'New instruction.' } });

    await act(async () => hearSpeech());
    await act(async () => result.current.updateSettings({ waitForOver: false }));
    await act(async () => hearSpeech());

    expect(onSendPrompt.mock.calls).toEqual([['New instruction.']]);
  });
});
