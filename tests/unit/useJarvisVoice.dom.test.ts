/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_VOICE_SETTINGS } from '@/common/voice/types';
import type { WebAudioVadOptions } from '@/renderer/services/voice/WebAudioVad';
import { resetJarvisVoiceOwnerForTesting, useJarvisVoice } from '@/renderer/hooks/system/useJarvisVoice';

const stream = vi.hoisted(() => ({ handler: undefined as ((msg: Record<string, unknown>) => void) | undefined }));
const tts = vi.hoisted(() => ({ enqueue: vi.fn(), stop: vi.fn() }));
const vad = vi.hoisted(() => ({ options: undefined as WebAudioVadOptions | undefined }));

vi.mock('@/common', () => {
  const responseStream = {
    on: (handler: (msg: Record<string, unknown>) => void) => {
      stream.handler = handler;
      return () => {
        stream.handler = undefined;
      };
    },
  };
  return { ipcBridge: { conversation: { responseStream }, acpConversation: { responseStream } } };
});
vi.mock('@/renderer/utils/platform', () => ({ isElectronDesktop: () => true }));
vi.mock('@/renderer/services/voice/KokoroTtsService', () => ({
  kokoroTtsService: { onSpeakingChange: () => () => {}, stop: tts.stop, enqueue: tts.enqueue },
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
    resetJarvisVoiceOwnerForTesting();
    vad.options = undefined;
    stream.handler = undefined;
    tts.enqueue.mockClear();
    tts.stop.mockClear();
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
    expect(result.current.listenHint).toBe('Say "Over" to send');
    expect(onSendPrompt).not.toHaveBeenCalled();

    await act(async () => {
      hearSpeech();
      hearSpeech();
    });
    expect(result.current.listenHint).toBeNull();
    await act(async () => hearSpeech());
    expect(result.current.listenHint).toBe('No speech detected');
    expect(onSendPrompt.mock.calls).toEqual([['Look over this report. Focus on the totals.']]);
  });

  it('reports clear listenHint when wakeWordEnabled rejects speech or transcript is empty', async () => {
    const voiceTranscribe = vi.fn();
    const onSendPrompt = vi.fn();
    vi.stubGlobal('electronAPI', {
      voiceGetSettings: async () => ({
        success: true,
        data: { ...DEFAULT_VOICE_SETTINGS, enabled: true, adaptiveMemoryEnabled: false, wakeWordEnabled: true },
      }),
      voiceTranscribe,
    });
    const { result } = renderHook(() => useJarvisVoice({ conversationId: 'wake-chat', onSendPrompt }));
    await waitFor(() => expect(result.current.voiceState).toBe('listening'));

    voiceTranscribe.mockResolvedValueOnce({ success: true, data: { text: 'Hello there.' } });
    await act(async () => hearSpeech());
    expect(result.current.listenHint).toBe('Say "Hey Jarvis" first');
    expect(onSendPrompt).not.toHaveBeenCalled();

    voiceTranscribe.mockResolvedValueOnce({ success: true, data: { text: '   ' } });
    await act(async () => hearSpeech());
    expect(result.current.listenHint).toBe('No speech detected');
    expect(onSendPrompt).not.toHaveBeenCalled();
  });

  it('uses the saved pause and sends without a cue when wait mode is off', async () => {
    const { voiceTranscribe, onSendPrompt } = await startJarvis(false);
    const pause = vad.options?.silenceTimeoutMs;
    expect(typeof pause === 'function' ? pause() : pause).toBe(1500);
    voiceTranscribe.mockResolvedValueOnce({ success: true, data: { text: 'Read the report.' } });

    await act(async () => hearSpeech());
    expect(voiceTranscribe).toHaveBeenCalledTimes(1);
    const sentRequest = voiceTranscribe.mock.calls[0]?.[0] as { audio?: unknown };
    expect(sentRequest?.audio).toBeInstanceOf(Float32Array);
    expect(onSendPrompt.mock.calls).toEqual([['Read the report.']]);
  });

  it('stops speaking and ignores stale streamed chunks from older turns when a new prompt is sent', async () => {
    const { voiceTranscribe, onSendPrompt } = await startJarvis(false);

    // Start streaming an old reply
    act(() => {
      stream.handler?.({
        conversation_id: 'first-chat',
        msg_id: 'old-msg',
        type: 'content',
        position: 'left',
        data: 'Old answer first sentence. ',
      });
    });
    expect(tts.enqueue).toHaveBeenCalledTimes(1);

    // User speaks a new prompt
    tts.stop.mockClear();
    tts.enqueue.mockClear();
    voiceTranscribe.mockResolvedValueOnce({ success: true, data: { text: 'New question.' } });
    await act(async () => hearSpeech());

    expect(tts.stop).toHaveBeenCalled();
    expect(onSendPrompt).toHaveBeenCalledWith('New question.');

    // Late chunk from old-msg must be ignored
    act(() => {
      stream.handler?.({
        conversation_id: 'first-chat',
        msg_id: 'old-msg',
        type: 'content',
        position: 'left',
        data: 'Stale leftover sentence. ',
      });
    });
    expect(tts.enqueue).not.toHaveBeenCalled();

    // Chunk from new-msg must be spoken
    act(() => {
      stream.handler?.({
        conversation_id: 'first-chat',
        msg_id: 'new-msg',
        type: 'content',
        position: 'left',
        data: 'Fresh reply sentence. ',
      });
    });
    expect(tts.enqueue).toHaveBeenCalledTimes(1);
    expect(tts.enqueue.mock.calls[0]?.[0]).toContain('Fresh reply sentence.');
  });

  it('immediately stops TTS playback when VAD detects speech start with barge-in enabled', async () => {
    await startJarvis(false);
    tts.stop.mockClear();

    act(() => {
      vad.options?.onSpeechStart();
    });
    expect(tts.stop).toHaveBeenCalledTimes(1);
  });

  it('silences mic and speaker for inactive teammates and ignores other conversation streams', async () => {
    const settings = {
      ...DEFAULT_VOICE_SETTINGS,
      enabled: true,
      autoSpeak: true,
      adaptiveMemoryEnabled: false,
    };
    const voiceTranscribe = vi.fn();
    vi.stubGlobal('electronAPI', {
      voiceGetSettings: async () => ({ success: true, data: settings }),
      voiceTranscribe,
    });

    // Inactive teammate must NOT start VAD, must NOT enqueue latestAssistantMessage, and must NOT stop active TTS
    tts.enqueue.mockClear();
    tts.stop.mockClear();
    const inactive = renderHook(
      ({ msg }) =>
        useJarvisVoice({
          active: false,
          conversationId: 'teammate-conv',
          latestAssistantMessage: msg,
          onSendPrompt: vi.fn(),
        }),
      { initialProps: { msg: { id: 'tm-1', content: 'Background teammate update.' } } }
    );
    await act(async () => {});
    expect(vad.options).toBeUndefined();
    expect(tts.enqueue).not.toHaveBeenCalled();
    expect(tts.stop).not.toHaveBeenCalled();
    inactive.unmount();

    // Active team head captures mic and ONLY speaks its own conversation_id
    const active = renderHook(() =>
      useJarvisVoice({
        active: true,
        conversationId: 'head-conv',
        onSendPrompt: vi.fn(),
      })
    );
    await waitFor(() => expect(active.result.current.voiceState).toBe('listening'));
    expect(vad.options).toBeDefined();

    // Stream event from background teammate conversation is ignored
    act(() => {
      stream.handler?.({
        conversation_id: 'teammate-conv',
        msg_id: 'tm-stream',
        type: 'content',
        position: 'left',
        data: 'Teammate finished a background task. ',
      });
    });
    expect(tts.enqueue).not.toHaveBeenCalled();

    // Stream event from active team head conversation IS spoken
    act(() => {
      stream.handler?.({
        conversation_id: 'head-conv',
        msg_id: 'head-stream',
        type: 'content',
        position: 'left',
        data: 'Team head replying to you now. ',
      });
    });
    expect(tts.enqueue).toHaveBeenCalledTimes(1);
    expect(tts.enqueue.mock.calls[0]?.[0]).toContain('Team head replying to you now.');
    active.unmount();
  });

  it('does not speak the same reply twice when latestAssistantMessage arrives after responseStream', async () => {
    const settings = {
      ...DEFAULT_VOICE_SETTINGS,
      enabled: true,
      autoSpeak: true,
      adaptiveMemoryEnabled: false,
    };
    vi.stubGlobal('electronAPI', {
      voiceGetSettings: async () => ({ success: true, data: settings }),
      voiceTranscribe: vi.fn(),
    });

    const { rerender } = renderHook(
      ({ msg }: { msg: { id: string; content: string } | null }) =>
        useJarvisVoice({
          active: true,
          conversationId: 'head-conv',
          latestAssistantMessage: msg,
          onSendPrompt: vi.fn(),
        }),
      { initialProps: { msg: null as { id: string; content: string } | null } }
    );
    await waitFor(() => expect(vad.options).toBeDefined());

    // Stream speaks the reply under backend msg_id
    act(() => {
      stream.handler?.({
        conversation_id: 'head-conv',
        msg_id: 'backend-msg-1',
        type: 'content',
        position: 'left',
        data: 'Here is your summary. ',
      });
      stream.handler?.({
        conversation_id: 'head-conv',
        msg_id: 'backend-msg-1',
        type: 'finish',
        position: 'left',
        data: '',
      });
    });
    expect(tts.enqueue).toHaveBeenCalledTimes(1);

    // Duplicate finish/content after finish is ignored
    act(() => {
      stream.handler?.({
        conversation_id: 'head-conv',
        msg_id: 'backend-msg-1',
        type: 'content',
        position: 'left',
        data: 'Here is your summary. ',
      });
    });
    expect(tts.enqueue).toHaveBeenCalledTimes(1);

    // UI message arrives with a different local id & slightly different formatting
    rerender({ msg: { id: 'ui-msg-99', content: 'Here is your summary.' } });
    await act(async () => {});
    expect(tts.enqueue).toHaveBeenCalledTimes(1);
  });

  it('prewarms STT when voice mode is enabled and does not block send on voiceLearnFromTurn', async () => {
    const voiceWarmup = vi.fn(async () => ({ success: true, data: { state: 'ready', model: 'small' } }));
    const voiceTranscribe = vi.fn(async () => ({ success: true, data: { text: 'Check my calendar' } }));
    const voiceBuildPromptContext = vi.fn(async () => ({ success: true, data: '' }));
    const voiceLearnFromTurn = vi.fn(() => new Promise(() => {})); // never resolves
    const onSendPrompt = vi.fn();

    vi.stubGlobal('electronAPI', {
      voiceGetSettings: async () => ({
        success: true,
        data: { ...DEFAULT_VOICE_SETTINGS, enabled: true, adaptiveMemoryEnabled: true, sttEngine: 'local' },
      }),
      voiceWarmup,
      voiceTranscribe,
      voiceBuildPromptContext,
      voiceLearnFromTurn,
    });

    const { result } = renderHook(() => useJarvisVoice({ conversationId: 'fast-chat', onSendPrompt }));
    await waitFor(() => expect(result.current.voiceState).toBe('listening'));
    expect(voiceWarmup).toHaveBeenCalledTimes(1);

    await act(async () => hearSpeech());
    expect(onSendPrompt).toHaveBeenCalledWith('Check my calendar');
    expect(voiceLearnFromTurn).toHaveBeenCalledWith({ userText: 'Check my calendar' });
  });

  it('does not split a streamed sentence on commas and waits for a sentence boundary', async () => {
    await startJarvis(false);
    act(() => {
      stream.handler?.({
        conversation_id: 'first-chat',
        msg_id: 'm1',
        type: 'content',
        position: 'left',
        data: 'Sure, let me check that carefully for you right now, and then share more',
      });
    });
    expect(tts.enqueue).not.toHaveBeenCalled();

    act(() => {
      stream.handler?.({
        conversation_id: 'first-chat',
        msg_id: 'm1',
        type: 'content',
        position: 'left',
        data: ' details about every single step. Next sentence.',
      });
    });
    expect(tts.enqueue).toHaveBeenCalledTimes(1);
    expect(tts.enqueue.mock.calls[0]?.[0]).toBe(
      'Sure, let me check that carefully for you right now, and then share more details about every single step.'
    );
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

  it('serializes overlapping transcriptions in auto-send mode so IPC calls do not pile up', async () => {
    const { voiceTranscribe, onSendPrompt } = await startJarvis(false);
    let resolveFirst: ((value: { success: boolean; data: { text: string } }) => void) | undefined;
    voiceTranscribe
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          })
      )
      .mockResolvedValueOnce({ success: true, data: { text: 'Second turn.' } });

    await act(async () => {
      hearSpeech();
      hearSpeech();
    });
    expect(voiceTranscribe).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveFirst?.({ success: true, data: { text: 'First turn.' } });
    });
    await waitFor(() => expect(voiceTranscribe).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(onSendPrompt.mock.calls).toEqual([['First turn.'], ['Second turn.']]));
  });

  it('recovers to listening with a hint instead of getting stuck on error when transcription fails', async () => {
    const { result, voiceTranscribe, onSendPrompt } = await startJarvis(false);
    voiceTranscribe.mockResolvedValueOnce({ success: false, error: 'Whisper crashed' });
    voiceTranscribe.mockResolvedValueOnce({ success: true, data: { text: 'Recovered.' } });

    await act(async () => hearSpeech());
    expect(result.current.errorMessage).toBe('Whisper crashed');
    expect(result.current.listenHint).toBe('Try speaking again');
    expect(result.current.voiceState).toBe('listening');

    await act(async () => hearSpeech());
    expect(result.current.errorMessage).toBeNull();
    expect(result.current.listenHint).toBeNull();
    expect(onSendPrompt.mock.calls).toEqual([['Recovered.']]);
  });

  it('streams buffered segments into onLiveTranscript and uses a cancelable pause-to-send countdown', async () => {
    vi.useFakeTimers();
    try {
      const settings = {
        ...DEFAULT_VOICE_SETTINGS,
        enabled: true,
        adaptiveMemoryEnabled: false,
        turnPauseMs: 1000,
        waitForOver: false,
      };
      const voiceTranscribe = vi.fn();
      const onSendPrompt = vi.fn();
      const onLiveTranscript = vi.fn();
      const onCommitTranscript = vi.fn();
      vi.stubGlobal('electronAPI', {
        voiceGetSettings: async () => ({ success: true, data: settings }),
        voiceTranscribe,
      });

      const { result, rerender } = renderHook(
        ({ conversationId, cancelAutoSendSignal }) =>
          useJarvisVoice({
            conversationId,
            onSendPrompt,
            onLiveTranscript,
            onCommitTranscript,
            cancelAutoSendSignal,
          }),
        { initialProps: { conversationId: 'live-chat', cancelAutoSendSignal: 0 } }
      );
      await act(async () => {
        await Promise.resolve();
      });
      expect(result.current.voiceState).toBe('listening');

      // 1. max-duration commits segment to live buffer without starting countdown or sending
      voiceTranscribe.mockResolvedValueOnce({ success: true, data: { text: 'First long thought' } });
      await act(async () => {
        vad.options?.onSpeechEnd(new Float32Array([0.2]), { reason: 'max-duration' });
        await Promise.resolve();
      });
      expect(onLiveTranscript).toHaveBeenCalledWith('First long thought');
      expect(result.current.autoSendRemainingMs).toBeNull();
      expect(onSendPrompt).not.toHaveBeenCalled();

      // 2. silence after second segment shows combined draft and starts countdown
      voiceTranscribe.mockResolvedValueOnce({ success: true, data: { text: 'continued here.' } });
      await act(async () => {
        vad.options?.onSpeechEnd(new Float32Array([0.2]), { reason: 'silence' });
        await Promise.resolve();
      });
      expect(onLiveTranscript).toHaveBeenLastCalledWith('First long thought continued here.');
      expect(result.current.autoSendRemainingMs).toBeGreaterThan(0);
      expect(onSendPrompt).not.toHaveBeenCalled();

      // 3. Cancel keeps draft via onCommitTranscript and stops timer
      act(() => {
        result.current.cancelAutoSend(true);
      });
      expect(result.current.autoSendRemainingMs).toBeNull();
      expect(onLiveTranscript).toHaveBeenLastCalledWith(null);
      expect(onCommitTranscript).toHaveBeenCalledWith('First long thought continued here.');
      expect(onSendPrompt).not.toHaveBeenCalled();

      // 4. Typing signal cancels without calling onCommitTranscript
      onCommitTranscript.mockClear();
      voiceTranscribe.mockResolvedValueOnce({ success: true, data: { text: 'Draft edited' } });
      await act(async () => {
        vad.options?.onSpeechEnd(new Float32Array([0.2]), { reason: 'silence' });
        await Promise.resolve();
      });
      expect(result.current.autoSendRemainingMs).toBeGreaterThan(0);
      rerender({ conversationId: 'live-chat', cancelAutoSendSignal: 1 });
      expect(result.current.autoSendRemainingMs).toBeNull();
      expect(onCommitTranscript).not.toHaveBeenCalled();

      // 5. Countdown finishing clears live region and sends once
      voiceTranscribe.mockResolvedValueOnce({ success: true, data: { text: 'Ship it.' } });
      await act(async () => {
        vad.options?.onSpeechEnd(new Float32Array([0.2]), { reason: 'silence' });
        await Promise.resolve();
      });
      expect(result.current.autoSendRemainingMs).toBeGreaterThan(0);
      await act(async () => {
        vi.advanceTimersByTime(1100);
        await Promise.resolve();
      });
      expect(result.current.autoSendRemainingMs).toBeNull();
      expect(onLiveTranscript).toHaveBeenLastCalledWith(null);
      expect(onSendPrompt).toHaveBeenCalledWith('Ship it.');
    } finally {
      vi.useRealTimers();
    }
  });

  it('streams audio chunks via voiceStream*, renders live partials filtered by sessionId, uses final event, and aborts on cancel/change', async () => {
    vi.useFakeTimers();
    try {
      const settings = {
        ...DEFAULT_VOICE_SETTINGS,
        enabled: true,
        adaptiveMemoryEnabled: false,
        turnPauseMs: 1000,
        waitForOver: false,
      };
      let emitStreamEvent: ((event: { sessionId: string; type: string; text?: string }) => void) | undefined;
      const unsubscribe = vi.fn();
      const voiceStreamStart = vi.fn(async () => ({ success: true, data: { sessionId: 'sess-1' } }));
      const voiceStreamChunk = vi.fn(async () => ({ success: true, data: true }));
      const voiceStreamStop = vi.fn(async () => ({ success: true, data: true }));
      const voiceStreamAbort = vi.fn(async () => ({ success: true, data: true }));
      const onVoiceStreamEvent = vi.fn((cb: (event: { sessionId: string; type: string; text?: string }) => void) => {
        emitStreamEvent = cb;
        return unsubscribe;
      });
      const voiceTranscribe = vi.fn();
      const onSendPrompt = vi.fn();
      const onLiveTranscript = vi.fn();
      const onCommitTranscript = vi.fn();

      vi.stubGlobal('electronAPI', {
        voiceGetSettings: async () => ({ success: true, data: settings }),
        voiceTranscribe,
        voiceStreamStart,
        voiceStreamChunk,
        voiceStreamStop,
        voiceStreamAbort,
        onVoiceStreamEvent,
      });

      const { result, rerender } = renderHook(
        ({ conversationId }) => useJarvisVoice({ conversationId, onSendPrompt, onLiveTranscript, onCommitTranscript }),
        { initialProps: { conversationId: 'stream-chat' } }
      );
      await act(async () => {
        await Promise.resolve();
      });
      expect(result.current.voiceState).toBe('listening');

      // 1. Speech start opens stream and queues early chunk before sessionId resolves
      const earlyChunk = new Float32Array([0.1, 0.2]);
      await act(async () => {
        vad.options?.onSpeechStart();
        vad.options?.onAudioChunk?.(earlyChunk);
        await Promise.resolve();
      });
      expect(voiceStreamStart).toHaveBeenCalledWith({ sampleRate: 16000, language: settings.language });
      expect(onVoiceStreamEvent).toHaveBeenCalledTimes(1);
      expect(voiceStreamChunk).toHaveBeenCalledWith({ sessionId: 'sess-1', pcm: earlyChunk });

      // 2. Partial from foreign sessionId is ignored; matching partial emits live transcript immediately
      act(() => {
        emitStreamEvent?.({ sessionId: 'other-sess', type: 'partial', text: 'WRONG' });
        emitStreamEvent?.({ sessionId: 'sess-1', type: 'partial', text: 'Hello live' });
      });
      expect(onLiveTranscript).not.toHaveBeenCalledWith('WRONG');
      expect(onLiveTranscript).toHaveBeenCalledWith('Hello live');

      // 3. Speech end stops stream and uses authoritative final event (no batch fallback)
      await act(async () => {
        vad.options?.onSpeechEnd(new Float32Array([0.3]), { reason: 'silence' });
        await Promise.resolve();
        emitStreamEvent?.({ sessionId: 'sess-1', type: 'final', text: 'Hello live world.' });
        await Promise.resolve();
      });
      expect(voiceStreamStop).toHaveBeenCalledWith({ sessionId: 'sess-1' });
      expect(voiceTranscribe).not.toHaveBeenCalled();
      expect(onLiveTranscript).toHaveBeenLastCalledWith('Hello live world.');
      expect(result.current.autoSendRemainingMs).toBeGreaterThan(0);

      // 4. Countdown completion sends once
      await act(async () => {
        vi.advanceTimersByTime(1100);
        await Promise.resolve();
      });
      expect(onSendPrompt).toHaveBeenCalledWith('Hello live world.');

      // 5. Conversation change while streaming aborts and unsubscribes
      voiceStreamStart.mockResolvedValueOnce({ success: true, data: { sessionId: 'sess-2' } });
      await act(async () => {
        vad.options?.onSpeechStart();
        await Promise.resolve();
      });
      unsubscribe.mockClear();
      voiceStreamAbort.mockClear();
      rerender({ conversationId: 'stream-chat-2' });
      expect(voiceStreamAbort).toHaveBeenCalledWith({ sessionId: 'sess-2' });
      expect(unsubscribe).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('falls back to voiceTranscribe when the voice stream emits an error event', async () => {
    const settings = {
      ...DEFAULT_VOICE_SETTINGS,
      enabled: true,
      adaptiveMemoryEnabled: false,
      waitForOver: false,
    };
    let emitStreamEvent: ((event: { sessionId: string; type: string; text?: string }) => void) | undefined;
    const voiceTranscribe = vi.fn(async () => ({ success: true, data: { text: 'Fallback transcript.' } }));
    const onLiveTranscript = vi.fn();

    vi.stubGlobal('electronAPI', {
      voiceGetSettings: async () => ({ success: true, data: settings }),
      voiceTranscribe,
      voiceStreamStart: vi.fn(async () => ({ success: true, data: { sessionId: 'sess-err' } })),
      voiceStreamChunk: vi.fn(async () => ({ success: true, data: true })),
      voiceStreamStop: vi.fn(async () => ({ success: true, data: true })),
      voiceStreamAbort: vi.fn(async () => ({ success: true, data: true })),
      onVoiceStreamEvent: (cb: (event: { sessionId: string; type: string; text?: string }) => void) => {
        emitStreamEvent = cb;
        return () => {};
      },
    });

    const { result } = renderHook(() =>
      useJarvisVoice({ conversationId: 'fallback-chat', onSendPrompt: vi.fn(), onLiveTranscript })
    );
    await waitFor(() => expect(result.current.voiceState).toBe('listening'));

    await act(async () => {
      vad.options?.onSpeechStart();
      await Promise.resolve();
      emitStreamEvent?.({ sessionId: 'sess-err', type: 'error' });
      vad.options?.onSpeechEnd(new Float32Array([0.2]), { reason: 'silence' });
      await Promise.resolve();
    });

    await waitFor(() => expect(voiceTranscribe).toHaveBeenCalledTimes(1));
    expect(onLiveTranscript).toHaveBeenCalledWith('Fallback transcript.');
  });

  it('grants exclusive listening and speaking to one chat and auto-stops the previous chat on switch', async () => {
    const saved = {
      ...DEFAULT_VOICE_SETTINGS,
      enabled: true,
      autoSpeak: true,
      adaptiveMemoryEnabled: false,
    };
    vi.stubGlobal('electronAPI', {
      voiceGetSettings: async () => ({ success: true, data: saved }),
      voiceUpdateSettings: async (patch: Partial<typeof saved>) => ({
        success: true,
        data: { ...saved, ...patch },
      }),
      voiceTranscribe: vi.fn(),
    });

    const chatA = renderHook(
      ({ active }) => useJarvisVoice({ active, conversationId: 'chat-a', onSendPrompt: vi.fn() }),
      {
        initialProps: { active: true },
      }
    );
    await waitFor(() => expect(chatA.result.current.voiceState).toBe('listening'));
    expect(chatA.result.current.settings.enabled).toBe(true);

    // Second mounted chat (e.g. another team member in parallel view) must stay OFF
    const chatB = renderHook(
      ({ active }) => useJarvisVoice({ active, conversationId: 'chat-b', onSendPrompt: vi.fn() }),
      {
        initialProps: { active: true },
      }
    );
    await act(async () => {});
    expect(chatB.result.current.settings.enabled).toBe(false);
    expect(chatB.result.current.voiceState).toBe('idle');

    // Inactive teammate must also stay OFF
    const chatC = renderHook(() => useJarvisVoice({ active: false, conversationId: 'chat-c', onSendPrompt: vi.fn() }));
    await act(async () => {});
    expect(chatC.result.current.settings.enabled).toBe(false);
    expect(chatC.result.current.voiceState).toBe('idle');

    // Switching voice to chat B immediately stops chat A's listening and TTS
    tts.stop.mockClear();
    await act(async () => {
      await chatB.result.current.toggleVoiceMode();
    });

    await waitFor(() => expect(chatB.result.current.voiceState).toBe('listening'));
    expect(chatB.result.current.settings.enabled).toBe(true);
    expect(chatA.result.current.settings.enabled).toBe(false);
    expect(chatA.result.current.voiceState).toBe('idle');
    expect(chatC.result.current.settings.enabled).toBe(false);
    expect(chatC.result.current.voiceState).toBe('idle');
    expect(tts.stop).toHaveBeenCalled();

    // Streaming TTS from chat A is now ignored while chat B speaks
    tts.enqueue.mockClear();
    act(() => {
      stream.handler?.({
        conversation_id: 'chat-a',
        msg_id: 'a-late',
        type: 'content',
        position: 'left',
        data: 'Old chat reply should not speak. ',
      });
    });
    expect(tts.enqueue).not.toHaveBeenCalled();

    act(() => {
      stream.handler?.({
        conversation_id: 'chat-b',
        msg_id: 'b-reply',
        type: 'content',
        position: 'left',
        data: 'New chat reply speaks now. ',
      });
    });
    expect(tts.enqueue).toHaveBeenCalledTimes(1);
    expect(tts.enqueue.mock.calls[0]?.[0]).toContain('New chat reply speaks now.');

    chatA.unmount();
    chatB.unmount();
    chatC.unmount();
  });

  it('auto-stops the previous chat when a controlled sessionEnabled voice chat turns on', async () => {
    const saved = {
      ...DEFAULT_VOICE_SETTINGS,
      enabled: true,
      autoSpeak: true,
      adaptiveMemoryEnabled: false,
    };
    vi.stubGlobal('electronAPI', {
      voiceGetSettings: async () => ({ success: true, data: saved }),
      voiceTranscribe: vi.fn(),
    });

    const normalChat = renderHook(() =>
      useJarvisVoice({ active: true, conversationId: 'normal-chat', onSendPrompt: vi.fn() })
    );
    await waitFor(() => expect(normalChat.result.current.voiceState).toBe('listening'));
    expect(normalChat.result.current.settings.enabled).toBe(true);

    const jarvisChat = renderHook(
      ({ sessionEnabled }) =>
        useJarvisVoice({ active: true, sessionEnabled, conversationId: 'jarvis-chat', onSendPrompt: vi.fn() }),
      { initialProps: { sessionEnabled: false } }
    );
    await act(async () => {});
    expect(jarvisChat.result.current.settings.enabled).toBe(false);
    expect(normalChat.result.current.settings.enabled).toBe(true);

    tts.stop.mockClear();
    jarvisChat.rerender({ sessionEnabled: true });

    await waitFor(() => expect(jarvisChat.result.current.voiceState).toBe('listening'));
    expect(jarvisChat.result.current.settings.enabled).toBe(true);
    expect(normalChat.result.current.settings.enabled).toBe(false);
    expect(normalChat.result.current.voiceState).toBe('idle');
    expect(tts.stop).toHaveBeenCalled();

    normalChat.unmount();
    jarvisChat.unmount();
  });

  it('stops TTS and enters listening mode on standalone wake word without sending a prompt', async () => {
    const voiceTranscribe = vi.fn().mockResolvedValueOnce({ success: true, data: { text: 'Hey Jarvis!' } });
    const onSendPrompt = vi.fn();
    vi.stubGlobal('electronAPI', {
      voiceGetSettings: async () => ({
        success: true,
        data: { ...DEFAULT_VOICE_SETTINGS, enabled: true, bargeIn: true, wakeWordEnabled: true },
      }),
      voiceTranscribe,
    });
    const { result } = renderHook(() => useJarvisVoice({ conversationId: 'wake-barge-in', onSendPrompt }));
    await waitFor(() => expect(result.current.voiceState).toBe('listening'));

    tts.stop.mockClear();
    await act(async () => hearSpeech());
    expect(tts.stop).toHaveBeenCalled();
    expect(result.current.listenHint).toBe('Listening...');
    expect(result.current.voiceState).toBe('listening');
    expect(onSendPrompt).not.toHaveBeenCalled();
  });

  it('stops TTS immediately when a streaming partial contains the wake word', async () => {
    let emitStreamEvent: ((event: { sessionId: string; type: string; text?: string }) => void) | undefined;
    const onSendPrompt = vi.fn();
    vi.stubGlobal('electronAPI', {
      voiceGetSettings: async () => ({
        success: true,
        data: { ...DEFAULT_VOICE_SETTINGS, enabled: true, bargeIn: true, adaptiveMemoryEnabled: false },
      }),
      voiceStreamStart: vi.fn().mockResolvedValue({ success: true, data: { sessionId: 's-wake' } }),
      voiceStreamChunk: vi.fn().mockResolvedValue({ success: true, data: true }),
      voiceStreamStop: vi.fn().mockResolvedValue({ success: true, data: true }),
      voiceStreamAbort: vi.fn().mockResolvedValue({ success: true, data: true }),
      onVoiceStreamEvent: (cb: (event: { sessionId: string; type: string; text?: string }) => void) => {
        emitStreamEvent = cb;
        return () => {
          emitStreamEvent = undefined;
        };
      },
      voiceTranscribe: vi.fn(),
    });
    const { result } = renderHook(() =>
      useJarvisVoice({
        conversationId: 'partial-wake-barge-in',
        onSendPrompt,
        onLiveTranscript: vi.fn(),
      })
    );
    await waitFor(() => expect(result.current.voiceState).toBe('listening'));

    act(() => vad.options?.onSpeechStart());
    await waitFor(() => expect(emitStreamEvent).toBeDefined());
    await act(async () => {});

    tts.stop.mockClear();
    act(() => emitStreamEvent?.({ sessionId: 's-wake', type: 'partial', text: 'Jarvis stop talking' }));
    expect(tts.stop).toHaveBeenCalled();
  });
});
