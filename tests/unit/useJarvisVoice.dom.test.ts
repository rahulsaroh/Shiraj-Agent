/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_VOICE_SETTINGS } from '@/common/voice/types';
import { resetJarvisVoiceOwnerForTesting, useJarvisVoice } from '@/renderer/hooks/system/useJarvisVoice';

const stream = vi.hoisted(() => ({ handler: undefined as ((msg: Record<string, unknown>) => void) | undefined }));
const tts = vi.hoisted(() => ({ enqueue: vi.fn(), stop: vi.fn() }));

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

describe('Jarvis voice output (TTS-only)', () => {
  afterEach(() => {
    resetJarvisVoiceOwnerForTesting();
    stream.handler = undefined;
    tts.enqueue.mockClear();
    tts.stop.mockClear();
    vi.unstubAllGlobals();
  });

  async function startJarvis(conversationId = 'first-chat') {
    const settings = {
      ...DEFAULT_VOICE_SETTINGS,
      enabled: true,
      autoSpeak: true,
      adaptiveMemoryEnabled: false,
    };
    vi.stubGlobal('electronAPI', {
      voiceGetSettings: async () => ({ success: true, data: settings }),
    });
    const hook = renderHook(({ id }) => useJarvisVoice({ conversationId: id }), {
      initialProps: { id: conversationId },
    });
    await waitFor(() => expect(hook.result.current.settings.enabled).toBe(true));
    await waitFor(() => expect(stream.handler).toBeDefined());
    return hook;
  }

  it('keeps desktop voice output opt-in even when chat voice is saved as enabled', async () => {
    const voiceUpdateSettings = vi.fn();
    const voiceGetSettings = vi.fn(async () => ({
      success: true,
      data: { ...DEFAULT_VOICE_SETTINGS, enabled: true, autoSpeak: true },
    }));
    vi.stubGlobal('electronAPI', { voiceGetSettings, voiceUpdateSettings });
    const { result, rerender } = renderHook(
      (sessionEnabled: boolean) => useJarvisVoice({ sessionEnabled, conversationId: 'opt-in-chat' }),
      { initialProps: false }
    );
    await act(async () => {});
    expect(result.current.settings.enabled).toBe(false);
    expect(stream.handler).toBeUndefined();

    rerender(true);
    await waitFor(() => expect(result.current.settings.enabled).toBe(true));
    expect(stream.handler).toBeDefined();

    rerender(false);
    expect(result.current.settings.enabled).toBe(false);
    expect(result.current.voiceState).toBe('idle');
    expect(voiceUpdateSettings).not.toHaveBeenCalled();
  });

  it('silences speaker for inactive teammates and ignores other conversation streams', async () => {
    const settings = {
      ...DEFAULT_VOICE_SETTINGS,
      enabled: true,
      autoSpeak: true,
      adaptiveMemoryEnabled: false,
    };
    vi.stubGlobal('electronAPI', {
      voiceGetSettings: async () => ({ success: true, data: settings }),
    });

    tts.enqueue.mockClear();
    tts.stop.mockClear();
    const inactive = renderHook(
      ({ msg }) =>
        useJarvisVoice({
          active: false,
          conversationId: 'teammate-conv',
          latestAssistantMessage: msg,
        }),
      { initialProps: { msg: { id: 'tm-1', content: 'Background teammate update.' } } }
    );
    await act(async () => {});
    expect(stream.handler).toBeUndefined();
    expect(tts.enqueue).not.toHaveBeenCalled();
    expect(tts.stop).not.toHaveBeenCalled();
    inactive.unmount();

    const active = renderHook(() =>
      useJarvisVoice({
        active: true,
        conversationId: 'head-conv',
      })
    );
    await waitFor(() => expect(active.result.current.settings.enabled).toBe(true));
    await waitFor(() => expect(stream.handler).toBeDefined());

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
    });

    const { rerender } = renderHook(
      ({ msg }: { msg: { id: string; content: string } | null }) =>
        useJarvisVoice({
          active: true,
          conversationId: 'head-conv',
          latestAssistantMessage: msg,
        }),
      { initialProps: { msg: null as { id: string; content: string } | null } }
    );
    await waitFor(() => expect(stream.handler).toBeDefined());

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

    rerender({ msg: { id: 'ui-msg-99', content: 'Here is your summary.' } });
    await act(async () => {});
    expect(tts.enqueue).toHaveBeenCalledTimes(1);
  });

  it('prewarms Edge TTS when voice output mode is enabled and autoSpeak is on', async () => {
    const voiceWarmup = vi.fn(async () => ({ success: true, data: { state: 'ready', model: 'edge' } }));
    vi.stubGlobal('electronAPI', {
      voiceGetSettings: async () => ({
        success: true,
        data: { ...DEFAULT_VOICE_SETTINGS, enabled: true, autoSpeak: true, ttsEngine: 'edge' },
      }),
      voiceWarmup,
    });

    const { result } = renderHook(() => useJarvisVoice({ conversationId: 'fast-chat' }));
    await waitFor(() => expect(result.current.settings.enabled).toBe(true));
    await waitFor(() => expect(voiceWarmup).toHaveBeenCalledTimes(1));
  });

  it('does not split a streamed sentence on commas and waits for a sentence boundary', async () => {
    await startJarvis('first-chat');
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

  it('grants exclusive speaking to one chat and auto-stops the previous chat on switch', async () => {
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
    });

    const chatA = renderHook(({ active }) => useJarvisVoice({ active, conversationId: 'chat-a' }), {
      initialProps: { active: true },
    });
    await waitFor(() => expect(chatA.result.current.settings.enabled).toBe(true));

    const chatB = renderHook(({ active }) => useJarvisVoice({ active, conversationId: 'chat-b' }), {
      initialProps: { active: true },
    });
    await act(async () => {});
    expect(chatB.result.current.settings.enabled).toBe(false);
    expect(chatB.result.current.voiceState).toBe('idle');

    const chatC = renderHook(() => useJarvisVoice({ active: false, conversationId: 'chat-c' }));
    await act(async () => {});
    expect(chatC.result.current.settings.enabled).toBe(false);
    expect(chatC.result.current.voiceState).toBe('idle');

    tts.stop.mockClear();
    await act(async () => {
      await chatB.result.current.toggleVoiceMode();
    });

    await waitFor(() => expect(chatB.result.current.settings.enabled).toBe(true));
    expect(chatA.result.current.settings.enabled).toBe(false);
    expect(chatA.result.current.voiceState).toBe('idle');
    expect(chatC.result.current.settings.enabled).toBe(false);
    expect(chatC.result.current.voiceState).toBe('idle');
    expect(tts.stop).toHaveBeenCalled();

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
    });

    const normalChat = renderHook(() => useJarvisVoice({ active: true, conversationId: 'normal-chat' }));
    await waitFor(() => expect(normalChat.result.current.settings.enabled).toBe(true));

    const jarvisChat = renderHook(
      ({ sessionEnabled }) => useJarvisVoice({ active: true, sessionEnabled, conversationId: 'jarvis-chat' }),
      { initialProps: { sessionEnabled: false } }
    );
    await act(async () => {});
    expect(jarvisChat.result.current.settings.enabled).toBe(false);
    expect(normalChat.result.current.settings.enabled).toBe(true);

    tts.stop.mockClear();
    jarvisChat.rerender({ sessionEnabled: true });

    await waitFor(() => expect(jarvisChat.result.current.settings.enabled).toBe(true));
    expect(normalChat.result.current.settings.enabled).toBe(false);
    expect(normalChat.result.current.voiceState).toBe('idle');
    expect(tts.stop).toHaveBeenCalled();

    normalChat.unmount();
    jarvisChat.unmount();
  });
});
