/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import type { VoiceMemoryEntry, VoiceModeState, VoiceSettings } from '@/common/voice/types';
import { DEFAULT_VOICE_SETTINGS } from '@/common/voice/types';
import { kokoroTtsService } from '@/renderer/services/voice/KokoroTtsService';
import { WebAudioVad } from '@/renderer/services/voice/WebAudioVad';
import { isElectronDesktop } from '@/renderer/utils/platform';
import { useCallback, useEffect, useRef, useState } from 'react';

type UseJarvisVoiceOptions = {
  /** Opt in for this window only, without changing saved chat voice settings. */
  sessionEnabled?: boolean;
  conversationId?: string;
  latestAssistantMessage?: { id: string; content: string } | null;
  onSendPrompt: (prompt: string) => Promise<void | false> | void;
};

type VoiceCaptureSession = {
  active: boolean;
  waitForOver: boolean;
  bufferedText: string[];
};

const OVER_CUE = /^[\p{P}\s]*over[\p{P}\s]*$/iu;

function extractStreamTextChunk(data: unknown): string {
  if (typeof data === 'string') {
    return data;
  }
  if (typeof data === 'object' && data !== null && 'content' in data) {
    const content = (data as { content?: unknown }).content;
    return typeof content === 'string' ? content : '';
  }
  return '';
}

let cachedVoiceSettings: VoiceSettings = DEFAULT_VOICE_SETTINGS;

export function useJarvisVoice({
  conversationId,
  latestAssistantMessage,
  onSendPrompt,
  sessionEnabled,
}: UseJarvisVoiceOptions) {
  const [savedSettings, setSettings] = useState<VoiceSettings>(cachedVoiceSettings);
  const settings =
    sessionEnabled === undefined ? savedSettings : { ...savedSettings, enabled: sessionEnabled, handsFree: true };
  const [voiceState, setVoiceState] = useState<VoiceModeState>('idle');
  const [memories, setMemories] = useState<VoiceMemoryEntry[]>([]);
  const [lastTranscript, setLastTranscript] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isUserSpeaking, setIsUserSpeaking] = useState(false);

  const settingsRef = useRef<VoiceSettings>(settings);
  settingsRef.current = settings;
  const onSendPromptRef = useRef(onSendPrompt);
  onSendPromptRef.current = onSendPrompt;

  // Buffers incomplete sentence text per msg_id for streaming TTS
  const streamSentenceBufferRef = useRef<Map<string, string>>(new Map());
  const interruptedStreamIdsRef = useRef<Set<string>>(new Set());
  const spokenMessageIdsRef = useRef<Set<string>>(new Set());

  const stopSpeaking = useCallback(() => {
    for (const id of streamSentenceBufferRef.current.keys()) {
      interruptedStreamIdsRef.current.add(id);
      spokenMessageIdsRef.current.add(id);
    }
    streamSentenceBufferRef.current.clear();
    kokoroTtsService.stop();
  }, []);

  // Speak completed assistant messages in non-responseStream views (e.g., Organization Mode)
  useEffect(() => {
    if (!latestAssistantMessage?.id || !latestAssistantMessage.content?.trim()) {
      return;
    }
    if (spokenMessageIdsRef.current.has(latestAssistantMessage.id)) {
      return;
    }
    spokenMessageIdsRef.current.add(latestAssistantMessage.id);
    if (!settingsRef.current.enabled || !settingsRef.current.autoSpeak) {
      return;
    }
    kokoroTtsService.enqueue(
      latestAssistantMessage.content,
      settingsRef.current.kokoroVoice,
      settingsRef.current.kokoroDtype,
      settingsRef.current.localComputePreference
    );
  }, [latestAssistantMessage?.id, latestAssistantMessage?.content]);

  const refreshMemories = useCallback(async () => {
    if (!isElectronDesktop() || !window.electronAPI?.voiceListMemories) {
      return;
    }
    const res = await window.electronAPI.voiceListMemories(100);
    if (res?.success && res.data) {
      setMemories(res.data);
    }
  }, []);

  useEffect(() => {
    if (!isElectronDesktop()) {
      return;
    }
    void window.electronAPI?.voiceGetSettings?.().then((res) => {
      if (res?.success && res.data) {
        cachedVoiceSettings = res.data;
        setSettings(res.data);
      }
    });
    void refreshMemories();
  }, [refreshMemories]);

  useEffect(() => {
    return kokoroTtsService.onSpeakingChange((speaking) => {
      setIsSpeaking(speaking);
      setVoiceState((prev) => {
        if (speaking) {
          return 'speaking';
        }
        if (prev === 'speaking') {
          return settingsRef.current.enabled ? 'listening' : 'idle';
        }
        return prev;
      });
    });
  }, []);

  // Stream assistant replies into TTS sentence-by-sentence when enabled
  useEffect(() => {
    if (!conversationId) {
      return;
    }

    const handleStreamMessage = (message: {
      conversation_id?: string;
      msg_id?: string;
      type?: string;
      position?: string;
      data?: unknown;
    }) => {
      if (message.conversation_id !== conversationId) {
        return;
      }
      if (!settingsRef.current.enabled || !settingsRef.current.autoSpeak) {
        return;
      }
      if (message.position === 'right') {
        return;
      }

      const msgId = message.msg_id || 'default';
      if (interruptedStreamIdsRef.current.has(msgId)) {
        if (message.type === 'finish') {
          interruptedStreamIdsRef.current.delete(msgId);
        }
        return;
      }

      if (message.type === 'content' || message.type === 'text') {
        const chunk = extractStreamTextChunk(message.data);
        if (!chunk) {
          return;
        }
        const combined = (streamSentenceBufferRef.current.get(msgId) ?? '') + chunk;
        const lastBoundary = Math.max(
          combined.lastIndexOf('. '),
          combined.lastIndexOf('! '),
          combined.lastIndexOf('? '),
          combined.lastIndexOf('\n')
        );
        if (lastBoundary >= 0) {
          const speakable = combined.slice(0, lastBoundary + 1);
          const remainder = combined.slice(lastBoundary + 1);
          streamSentenceBufferRef.current.set(msgId, remainder);
          kokoroTtsService.enqueue(
            speakable,
            settingsRef.current.kokoroVoice,
            settingsRef.current.kokoroDtype,
            settingsRef.current.localComputePreference
          );
        } else {
          streamSentenceBufferRef.current.set(msgId, combined);
        }
      } else if (message.type === 'finish') {
        const trailing = streamSentenceBufferRef.current.get(msgId);
        streamSentenceBufferRef.current.delete(msgId);
        if (trailing?.trim()) {
          kokoroTtsService.enqueue(
            trailing,
            settingsRef.current.kokoroVoice,
            settingsRef.current.kokoroDtype,
            settingsRef.current.localComputePreference
          );
        }
      }
    };

    const unsubMain = ipcBridge.conversation.responseStream.on(handleStreamMessage);
    const unsubAcp = ipcBridge.acpConversation.responseStream.on(handleStreamMessage);

    return () => {
      unsubMain();
      unsubAcp();
      streamSentenceBufferRef.current.clear();
      interruptedStreamIdsRef.current.clear();
    };
  }, [conversationId]);

  const handleSpeechAudio = useCallback(
    async (audio: Float32Array, capture: VoiceCaptureSession) => {
      if (!capture.active || !window.electronAPI?.voiceTranscribe) {
        return;
      }

      setVoiceState('transcribing');
      setErrorMessage(null);

      try {
        const res = await window.electronAPI.voiceTranscribe({
          audio: Array.from(audio),
          sampleRate: 16000,
          language: settingsRef.current.language,
        });
        if (!capture.active) {
          return;
        }

        if (!res?.success || !res.data) {
          throw new Error(res?.error || 'Transcription failed');
        }

        let transcript = res.data.text.trim();
        if (capture.waitForOver && transcript) {
          if (!OVER_CUE.test(transcript)) {
            capture.bufferedText.push(transcript);
            setLastTranscript(capture.bufferedText.join(' '));
            setVoiceState('listening');
            return;
          }
          transcript = capture.bufferedText.join(' ');
          capture.bufferedText.length = 0;
        }
        if (!transcript) {
          setVoiceState(settingsRef.current.enabled ? 'listening' : 'idle');
          return;
        }

        setLastTranscript(transcript);
        setVoiceState('thinking');

        let finalPrompt = transcript;
        if (settingsRef.current.adaptiveMemoryEnabled) {
          if (window.electronAPI.voiceLearnFromTurn) {
            await window.electronAPI.voiceLearnFromTurn({ userText: transcript });
            if (!capture.active) {
              return;
            }
            void refreshMemories();
          }
          if (window.electronAPI.voiceBuildPromptContext) {
            const ctxRes = await window.electronAPI.voiceBuildPromptContext(transcript);
            if (ctxRes?.success && ctxRes.data) {
              finalPrompt = `${ctxRes.data}\n\n${transcript}`;
            }
          }
        }

        if (!capture.active) {
          return;
        }
        await onSendPromptRef.current(finalPrompt);
        if (capture.active) {
          setVoiceState((prev) => (prev === 'thinking' && settingsRef.current.enabled ? 'listening' : prev));
        }
      } catch (err) {
        if (capture.active) {
          setErrorMessage(err instanceof Error ? err.message : String(err));
          setVoiceState('error');
        }
      }
    },
    [refreshMemories]
  );

  useEffect(() => {
    if (!isElectronDesktop()) {
      return;
    }
    setErrorMessage(null);
    setLastTranscript('');
    setIsUserSpeaking(false);
    setVoiceState('idle');
    if (!settings.enabled || !settings.handsFree) {
      kokoroTtsService.stop();
      return;
    }

    const capture: VoiceCaptureSession = { active: true, waitForOver: settings.waitForOver === true, bufferedText: [] };
    let transcriptionQueue = Promise.resolve();
    const vad = new WebAudioVad({
      silenceTimeoutMs: () =>
        capture.waitForOver ? 1100 : (settingsRef.current.turnPauseMs ?? DEFAULT_VOICE_SETTINGS.turnPauseMs),
      shouldIgnoreAudio: () => kokoroTtsService.isMicrophoneSuppressed(),
      interruptionThreshold: () =>
        settingsRef.current.bargeIn ? kokoroTtsService.getInterruptionThreshold() : undefined,
      onInterruptPlayback: stopSpeaking,
      onSpeechStart: () => {
        setIsUserSpeaking(true);
        setVoiceState('listening');
      },
      onVADMisfire: () => setIsUserSpeaking(false),
      onSpeechEnd: (audio) => {
        setIsUserSpeaking(false);
        if (capture.waitForOver) {
          transcriptionQueue = transcriptionQueue.then(() => handleSpeechAudio(audio, capture));
        } else {
          void handleSpeechAudio(audio, capture);
        }
      },
    });
    void vad.start().then(
      () => {
        if (capture.active) {
          setVoiceState((prev) => (prev === 'speaking' ? prev : 'listening'));
        }
      },
      (error: unknown) => {
        if (!capture.active) {
          return;
        }
        vad.destroy();
        console.error('[JarvisVoice] Failed to start VAD:', error);
        setErrorMessage(error instanceof Error ? error.message : String(error));
        setVoiceState('error');
      }
    );
    return () => {
      capture.active = false;
      capture.bufferedText.length = 0;
      vad.destroy();
      kokoroTtsService.stop();
    };
  }, [conversationId, settings.enabled, settings.handsFree, settings.waitForOver, handleSpeechAudio, stopSpeaking]);

  const updateSettings = useCallback(async (patch: Partial<VoiceSettings>) => {
    cachedVoiceSettings = { ...cachedVoiceSettings, ...patch };
    setSettings((prev) => ({ ...prev, ...patch }));
    if (window.electronAPI?.voiceUpdateSettings) {
      const res = await window.electronAPI.voiceUpdateSettings(patch);
      if (res?.success && res.data) {
        cachedVoiceSettings = res.data;
        setSettings(res.data);
      }
    }
  }, []);

  const toggleVoiceMode = useCallback(async () => {
    await updateSettings({ enabled: !settingsRef.current.enabled });
  }, [updateSettings]);

  const deleteMemory = useCallback(async (id: string) => {
    if (!window.electronAPI?.voiceDeleteMemory) {
      return;
    }
    const res = await window.electronAPI.voiceDeleteMemory(id);
    if (res?.success) {
      setMemories((prev) => prev.filter((m) => m.id !== id));
    }
  }, []);

  const clearMemories = useCallback(async () => {
    if (!window.electronAPI?.voiceClearMemories) {
      return;
    }
    const res = await window.electronAPI.voiceClearMemories();
    if (res?.success) {
      setMemories([]);
    }
  }, []);

  return {
    settings,
    voiceState,
    memories,
    lastTranscript,
    errorMessage,
    isSpeaking,
    isUserSpeaking,
    toggleVoiceMode,
    updateSettings,
    stopSpeaking,
    deleteMemory,
    clearMemories,
    refreshMemories,
  };
}
