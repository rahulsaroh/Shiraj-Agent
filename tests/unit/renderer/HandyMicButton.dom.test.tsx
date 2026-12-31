/**
 * @vitest-environment jsdom
 */

import { Message } from '@arco-design/web-react';
import '@testing-library/jest-dom/vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import HandyMicButton from '@/renderer/components/chat/HandyMicButton';
import { resetHandyAutoSendCacheForTest } from '@/renderer/hooks/system/useHandyMicInput';

const mockIsElectronDesktop = vi.hoisted(() => ({ value: true }));
vi.mock('@/renderer/utils/platform', () => ({
  isElectronDesktop: () => mockIsElectronDesktop.value,
}));

const mockTrackStop = vi.fn();
const mockGetUserMedia = vi.fn();
const mockStreamStart = vi.fn();
const mockStreamChunk = vi.fn();
const mockStreamFinalize = vi.fn();
const mockStreamCancel = vi.fn();
const mockVoiceGetSettings = vi.fn();
const mockVoiceUpdateSettings = vi.fn();
let streamEventListener: ((event: Record<string, unknown>) => void) | null = null;

class FakeAudioContext {
  state = 'running';
  sampleRate = 16_000;
  destination = {};
  resume = vi.fn().mockResolvedValue(undefined);
  close = vi.fn().mockResolvedValue(undefined);
  createMediaStreamSource = vi.fn(() => ({ connect: vi.fn(), disconnect: vi.fn() }));
  createScriptProcessor = vi.fn(() => {
    const node = {
      connect: vi.fn(),
      disconnect: vi.fn(),
      onaudioprocess: null as ((event: unknown) => void) | null,
    };
    setTimeout(() => {
      node.onaudioprocess?.({
        inputBuffer: { getChannelData: () => new Float32Array(3200).fill(0.1) },
      });
      node.onaudioprocess?.({
        inputBuffer: { getChannelData: () => new Float32Array(3200).fill(0.1) },
      });
    }, 0);
    return node;
  });
}

describe('HandyMicButton (live streaming)', () => {
  const originalAudioContext = globalThis.AudioContext;
  const originalElectronApi = (window as unknown as { electronAPI?: unknown }).electronAPI;

  beforeEach(() => {
    vi.clearAllMocks();
    mockIsElectronDesktop.value = true;
    resetHandyAutoSendCacheForTest(true);
    window.localStorage.clear();
    streamEventListener = null;
    mockGetUserMedia.mockResolvedValue({ getTracks: () => [{ stop: mockTrackStop }] });
    mockStreamStart.mockImplementation(async ({ sessionId }: { sessionId: string }) => ({
      success: true,
      data: { sessionId, model: 'nemotron.gguf', modelPath: '/models/nemotron.gguf', language: 'en' },
    }));
    mockStreamChunk.mockResolvedValue({ success: true, data: true });
    mockStreamCancel.mockResolvedValue({ success: true, data: true });
    mockVoiceGetSettings.mockResolvedValue({ success: true, data: { dictateAutoSend: true } });
    mockVoiceUpdateSettings.mockImplementation(async (patch: Record<string, unknown>) => ({
      success: true,
      data: { ...patch },
    }));
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: mockGetUserMedia },
    });
    (globalThis as unknown as { AudioContext: unknown }).AudioContext = FakeAudioContext;
    (window as unknown as { electronAPI: unknown }).electronAPI = {
      handyStreamStart: mockStreamStart,
      handyStreamChunk: mockStreamChunk,
      handyStreamFinalize: mockStreamFinalize,
      handyStreamCancel: mockStreamCancel,
      voiceGetSettings: mockVoiceGetSettings,
      voiceUpdateSettings: mockVoiceUpdateSettings,
      onHandyStreamEvent: (cb: (event: Record<string, unknown>) => void) => {
        streamEventListener = cb;
        return () => {
          streamEventListener = null;
        };
      },
    };
  });

  afterEach(() => {
    (globalThis as unknown as { AudioContext: unknown }).AudioContext = originalAudioContext;
    (window as unknown as { electronAPI?: unknown }).electronAPI = originalElectronApi;
  });

  it('streams chunks, displays live partial text while speaking, and auto-sends finalized text once', async () => {
    mockStreamFinalize.mockImplementation(async ({ sessionId }: { sessionId: string }) => ({
      success: true,
      data: { sessionId, text: 'Hello live streaming world', model: 'nemotron.gguf', durationMs: 400 },
    }));
    const onSend = vi.fn().mockResolvedValue(undefined);
    render(<HandyMicButton conversationId='conv-1' onSend={onSend} />);

    fireEvent.click(screen.getByTestId('handy-mic-button'));
    await waitFor(() => expect(screen.getByTestId('handy-mic-cancel-button')).toBeInTheDocument());
    await waitFor(() => expect(mockStreamChunk).toHaveBeenCalled());

    const sessionId = mockStreamStart.mock.calls[0][0].sessionId as string;
    expect(mockStreamChunk.mock.calls[0][0].seq).toBe(0);
    expect(mockGetUserMedia).toHaveBeenCalledWith({
      audio: {
        channelCount: 1,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });

    act(() => {
      streamEventListener?.({ sessionId, type: 'partial', text: 'Hello live' });
    });
    expect(screen.getByTestId('handy-mic-live-text')).toHaveTextContent('Hello live');

    fireEvent.click(screen.getByTestId('handy-mic-button'));
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
    expect(onSend).toHaveBeenCalledWith('Hello live streaming world');
    expect(mockTrackStop).toHaveBeenCalledTimes(1);
  });

  it('cancels on Escape without finalizing or sending', async () => {
    const onSend = vi.fn();
    render(<HandyMicButton conversationId='conv-esc' onSend={onSend} />);

    fireEvent.click(screen.getByTestId('handy-mic-button'));
    await waitFor(() => expect(screen.getByTestId('handy-mic-cancel-button')).toBeInTheDocument());

    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('handy-mic-cancel-button')).not.toBeInTheDocument());
    expect(mockStreamFinalize).not.toHaveBeenCalled();
    expect(mockStreamCancel).toHaveBeenCalledTimes(1);
    expect(onSend).not.toHaveBeenCalled();
  });

  it('discards stale finalized result when conversationId changes mid-flight', async () => {
    let resolveFinalize!: (val: unknown) => void;
    mockStreamFinalize.mockReturnValue(
      new Promise((resolve) => {
        resolveFinalize = resolve;
      })
    );
    const onSend = vi.fn();
    const { rerender } = render(<HandyMicButton conversationId='conv-a' onSend={onSend} />);

    fireEvent.click(screen.getByTestId('handy-mic-button'));
    await waitFor(() => expect(screen.getByTestId('handy-mic-cancel-button')).toBeInTheDocument());
    await waitFor(() => expect(mockStreamChunk).toHaveBeenCalled());

    fireEvent.click(screen.getByTestId('handy-mic-button'));
    await waitFor(() => expect(mockStreamFinalize).toHaveBeenCalledTimes(1));

    rerender(<HandyMicButton conversationId='conv-b' onSend={onSend} />);
    resolveFinalize({
      success: true,
      data: { sessionId: 'old', text: 'stale transcript', model: 'nemotron.gguf', durationMs: 500 },
    });
    await new Promise((resolve) => setTimeout(resolve, 15));

    expect(mockStreamCancel).toHaveBeenCalledTimes(1);
    expect(onSend).not.toHaveBeenCalled();
  });

  it('surfaces explicit error when Handy selected model does not support streaming', async () => {
    const errorSpy = vi.spyOn(Message, 'error').mockImplementation(() => (() => {}) as never);
    mockStreamStart.mockResolvedValue({
      success: false,
      error: 'Handy selected model does not support live streaming.',
    });
    const onSend = vi.fn();
    render(<HandyMicButton conversationId='conv-err' onSend={onSend} />);

    fireEvent.click(screen.getByTestId('handy-mic-button'));
    await waitFor(() => expect(errorSpy).toHaveBeenCalledWith('Handy selected model does not support live streaming.'));
    expect(mockStreamCancel).toHaveBeenCalled();
    expect(mockStreamFinalize).not.toHaveBeenCalled();
    expect(onSend).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('auto-writes live partials into the chat input and clears back to prior draft when auto-send is ON', async () => {
    mockStreamFinalize.mockImplementation(async ({ sessionId }: { sessionId: string }) => ({
      success: true,
      data: { sessionId, text: 'deploy now', model: 'nemotron.gguf', durationMs: 300 },
    }));
    const onSend = vi.fn().mockResolvedValue(undefined);
    const onDraftChange = vi.fn();
    render(
      <HandyMicButton
        conversationId='conv-draft-on'
        getDraft={() => 'Please'}
        onDraftChange={onDraftChange}
        onSend={onSend}
      />
    );

    fireEvent.click(screen.getByTestId('handy-mic-button'));
    await waitFor(() => expect(screen.getByTestId('handy-mic-cancel-button')).toBeInTheDocument());
    await waitFor(() => expect(mockStreamChunk).toHaveBeenCalled());

    const sessionId = mockStreamStart.mock.calls[0][0].sessionId as string;
    act(() => {
      streamEventListener?.({ sessionId, type: 'partial', text: 'deploy' });
    });
    expect(onDraftChange).toHaveBeenCalledWith('Please deploy');

    fireEvent.click(screen.getByTestId('handy-mic-button'));
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
    expect(onSend).toHaveBeenCalledWith('deploy now');
    expect(onDraftChange).toHaveBeenLastCalledWith('Please');
  });

  it('persists auto-send OFF toggle and keeps finalized transcript in the input without sending', async () => {
    mockStreamFinalize.mockImplementation(async ({ sessionId }: { sessionId: string }) => ({
      success: true,
      data: { sessionId, text: 'review before sending', model: 'nemotron.gguf', durationMs: 350 },
    }));
    const onSend = vi.fn();
    const onDraftChange = vi.fn();
    render(
      <HandyMicButton
        conversationId='conv-draft-off'
        getDraft={() => ''}
        onDraftChange={onDraftChange}
        onSend={onSend}
      />
    );

    // Open Handy dictation options popover and toggle auto-send OFF
    fireEvent.click(screen.getByTestId('handy-mic-settings-button'));
    const autoSendSwitch = await waitFor(() => screen.getByTestId('handy-mic-autosend-switch'));
    expect(autoSendSwitch).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(autoSendSwitch);
    await waitFor(() => expect(mockVoiceUpdateSettings).toHaveBeenCalledWith({ dictateAutoSend: false }));
    expect(window.localStorage.getItem('aionui.handy.autoSend')).toBe('false');

    // Start dictation, emit live partial, finish — should write into input and NOT call onSend
    fireEvent.click(screen.getByTestId('handy-mic-button'));
    await waitFor(() => expect(screen.getByTestId('handy-mic-cancel-button')).toBeInTheDocument());
    await waitFor(() => expect(mockStreamChunk).toHaveBeenCalled());

    const sessionId = mockStreamStart.mock.calls[0][0].sessionId as string;
    act(() => {
      streamEventListener?.({ sessionId, type: 'partial', text: 'review before' });
    });
    expect(onDraftChange).toHaveBeenCalledWith('review before');

    fireEvent.click(screen.getByTestId('handy-mic-button'));
    await waitFor(() => expect(mockStreamFinalize).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onDraftChange).toHaveBeenLastCalledWith('review before sending'));
    expect(onSend).not.toHaveBeenCalled();
  });

  it('loads persisted auto-send OFF preference from voiceGetSettings on mount', async () => {
    mockVoiceGetSettings.mockResolvedValue({ success: true, data: { dictateAutoSend: false } });
    render(<HandyMicButton conversationId='conv-persist' onSend={vi.fn()} />);

    await waitFor(() => expect(mockVoiceGetSettings).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId('handy-mic-settings-button'));
    const autoSendSwitch = await waitFor(() => screen.getByTestId('handy-mic-autosend-switch'));
    expect(autoSendSwitch).toHaveAttribute('aria-checked', 'false');
  });

  it('restores the pre-dictation draft when cancelled via Escape', async () => {
    const onDraftChange = vi.fn();
    render(
      <HandyMicButton
        conversationId='conv-esc-draft'
        getDraft={() => 'Existing draft'}
        onDraftChange={onDraftChange}
        onSend={vi.fn()}
      />
    );

    fireEvent.click(screen.getByTestId('handy-mic-button'));
    await waitFor(() => expect(screen.getByTestId('handy-mic-cancel-button')).toBeInTheDocument());

    const sessionId = mockStreamStart.mock.calls[0][0].sessionId as string;
    act(() => {
      streamEventListener?.({ sessionId, type: 'partial', text: 'temporary speech' });
    });
    expect(onDraftChange).toHaveBeenCalledWith('Existing draft temporary speech');

    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(onDraftChange).toHaveBeenLastCalledWith('Existing draft'));
  });

  it('stays visible in Electron when handyStreamStart is missing, does NOT use Web Speech fallback, and shows restart warning', async () => {
    const warningSpy = vi.spyOn(Message, 'warning').mockImplementation(() => (() => {}) as never);
    const mockSpeechStart = vi.fn();
    class FakeSpeechRecognition {
      start = mockSpeechStart;
      stop = vi.fn();
      abort = vi.fn();
    }
    (window as unknown as { electronAPI?: unknown }).electronAPI = {};
    (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition = FakeSpeechRecognition;

    render(<HandyMicButton conversationId='conv-no-bridge' onSend={vi.fn()} />);

    const micButton = screen.getByTestId('handy-mic-button');
    expect(micButton).toBeInTheDocument();
    expect(screen.getByTestId('handy-mic-settings-button')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('handy-mic-settings-button'));
    await waitFor(() => expect(screen.getByTestId('handy-mic-backend-warning')).toBeInTheDocument());

    fireEvent.click(micButton);
    await waitFor(() =>
      expect(warningSpy).toHaveBeenCalledWith(expect.stringContaining('restarted to load the updated preload bridge'))
    );
    expect(mockSpeechStart).not.toHaveBeenCalled();

    delete (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition;
    warningSpy.mockRestore();
  });

  it('falls back to Web Speech API only in non-Electron browsers when handyStreamStart bridge is missing', async () => {
    mockIsElectronDesktop.value = false;
    const mockStart = vi.fn();
    const mockStop = vi.fn();
    const mockAbort = vi.fn();
    const createdInstances: Array<{
      onresult: ((e: unknown) => void) | null;
      onend: (() => void) | null;
      onerror: ((e: unknown) => void) | null;
    }> = [];

    class FakeSpeechRecognition {
      continuous = false;
      interimResults = false;
      lang = 'en-US';
      onresult: ((e: unknown) => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      start = () => {
        createdInstances.push(this);
        mockStart();
      };
      stop = mockStop;
      abort = mockAbort;
    }

    (window as unknown as { electronAPI?: unknown }).electronAPI = {};
    (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition = FakeSpeechRecognition;

    const onSend = vi.fn().mockResolvedValue(undefined);
    const onDraftChange = vi.fn();
    render(
      <HandyMicButton
        conversationId='conv-fallback'
        getDraft={() => ''}
        onDraftChange={onDraftChange}
        onSend={onSend}
      />
    );

    fireEvent.click(screen.getByTestId('handy-mic-button'));
    expect(mockStart).toHaveBeenCalledTimes(1);

    const active = createdInstances[0];
    act(() => {
      active?.onresult?.({ results: [{ 0: { transcript: 'hello from fallback' }, length: 1 }] });
    });
    expect(onDraftChange).toHaveBeenCalledWith('hello from fallback');

    act(() => {
      active?.onend?.();
    });
    await waitFor(() => expect(onSend).toHaveBeenCalledWith('hello from fallback'));
    expect(onDraftChange).toHaveBeenLastCalledWith('');

    delete (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition;
  });
});
