/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import type { VoiceMemoryEntry, VoiceModeState, VoiceSettings } from '@/common/voice/types';
import { DEFAULT_VOICE_SETTINGS } from '@/common/voice/types';
import { kokoroTtsService } from '@/renderer/services/voice/KokoroTtsService';
import { isElectronDesktop } from '@/renderer/utils/platform';
import { useCallback, useEffect, useRef, useState } from 'react';

type UseJarvisVoiceOptions = {
  /** Only active/focused conversations may play TTS replies. */
  active?: boolean;
  /** Opt in for this window only, without changing saved chat voice settings. */
  sessionEnabled?: boolean;
  /** Retained for caller compatibility; speech input is handled externally by Handy. */
  rawTranscript?: boolean;
  /** Retained for caller compatibility; speech input is handled externally by Handy. */
  onLiveTranscript?: (text: string | null) => void;
  /** Retained for caller compatibility; speech input is handled externally by Handy. */
  onCommitTranscript?: (transcript: string) => void;
  /** Retained for caller compatibility; speech input is handled externally by Handy. */
  cancelAutoSendSignal?: number;
  conversationId?: string;
  latestAssistantMessage?: { id: string; content: string } | null;
  onSendPrompt?: (prompt: string, memoryContext?: string) => Promise<void | false> | void;
  onStateChange?: (state: {
    voiceState: VoiceModeState;
    isUserSpeaking: boolean;
    isSpeaking: boolean;
    lastTranscript: string;
  }) => void;
};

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

// Exclusive active voice-output owner across all mounted chats and team member slots.
// Only this owner may play auto-spoken TTS replies.
let activeVoiceOwner: symbol | null = null;
const voiceOwnerListeners = new Set<(owner: symbol | null) => void>();

function notifyVoiceOwnerChange() {
  for (const listener of voiceOwnerListeners) {
    listener(activeVoiceOwner);
  }
}

function claimVoiceOwner(owner: symbol) {
  if (activeVoiceOwner === owner) {
    return;
  }
  activeVoiceOwner = owner;
  notifyVoiceOwnerChange();
}

function releaseVoiceOwner(owner: symbol) {
  if (activeVoiceOwner !== owner) {
    return;
  }
  activeVoiceOwner = null;
  notifyVoiceOwnerChange();
}

/** Reset exclusive voice ownership (for unit tests). */
export function resetJarvisVoiceOwnerForTesting() {
  activeVoiceOwner = null;
  cachedVoiceSettings = DEFAULT_VOICE_SETTINGS;
  notifyVoiceOwnerChange();
}

/**
 * Output-only TTS hook for auto-spoken assistant replies.
 * All microphone capture and speech-to-text input is handled externally by the
 * official Handy desktop application.
 */
export function useJarvisVoice({
  active = true,
  conversationId,
  latestAssistantMessage,
  onStateChange,
  sessionEnabled,
}: UseJarvisVoiceOptions) {
  const ownerIdRef = useRef<symbol>(Symbol('jarvis-voice-owner'));
  const wasOwnerRef = useRef(false);
  const [voiceOwner, setVoiceOwner] = useState<symbol | null>(() => activeVoiceOwner);
  const [savedSettings, setSettings] = useState<VoiceSettings>(cachedVoiceSettings);
  const rawEnabled = sessionEnabled === undefined ? savedSettings.enabled : sessionEnabled;
  const isVoiceOwner = voiceOwner === ownerIdRef.current;
  const isEffectiveEnabled = active && rawEnabled && isVoiceOwner;
  const settings =
    sessionEnabled === undefined
      ? { ...savedSettings, enabled: isEffectiveEnabled, handsFree: false }
      : { ...savedSettings, enabled: isEffectiveEnabled, handsFree: false };
  wasOwnerRef.current = isVoiceOwner;

  const [voiceState, setVoiceState] = useState<VoiceModeState>('idle');
  const [memories, setMemories] = useState<VoiceMemoryEntry[]>([]);
  const [lastTranscript] = useState<string>('');
  const [listenHint] = useState<string | null>(null);
  const [errorMessage] = useState<string | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);

  const settingsRef = useRef<VoiceSettings>(settings);
  settingsRef.current = settings;
  const onStateChangeRef = useRef(onStateChange);
  onStateChangeRef.current = onStateChange;
  const isEffectiveEnabledRef = useRef(isEffectiveEnabled);
  isEffectiveEnabledRef.current = isEffectiveEnabled;

  useEffect(() => {
    onStateChangeRef.current?.({ voiceState, isUserSpeaking: false, isSpeaking, lastTranscript });
  }, [voiceState, isSpeaking, lastTranscript]);

  // Buffers incomplete sentence text per msg_id for streaming TTS
  const streamSentenceBufferRef = useRef<Map<string, string>>(new Map());
  const streamMessageTurnRef = useRef<Map<string, number>>(new Map());
  const promptTurnRef = useRef(0);
  const latestAssistantMessageIdRef = useRef<string | undefined>(undefined);
  latestAssistantMessageIdRef.current = latestAssistantMessage?.id;
  const interruptedStreamIdsRef = useRef<Set<string>>(new Set());
  const spokenMessageIdsRef = useRef<Set<string>>(new Set());
  const finishedStreamIdsRef = useRef<Set<string>>(new Set());
  const streamedTurnRef = useRef<number>(-1);
  const streamSpokenTextRef = useRef<string>('');

  const stopSpeaking = useCallback(() => {
    for (const id of streamSentenceBufferRef.current.keys()) {
      interruptedStreamIdsRef.current.add(id);
      spokenMessageIdsRef.current.add(id);
    }
    streamSentenceBufferRef.current.clear();
    streamSpokenTextRef.current = '';
    kokoroTtsService.stop();
  }, []);

  // Speak completed assistant messages in non-responseStream views (e.g., Organization Mode)
  // or when Turn 1 streaming TTS missed the initial response before subscribing.
  useEffect(() => {
    if (!latestAssistantMessage?.id || !latestAssistantMessage.content?.trim()) {
      return;
    }
    if (spokenMessageIdsRef.current.has(latestAssistantMessage.id)) {
      return;
    }
    spokenMessageIdsRef.current.add(latestAssistantMessage.id);
    if (!isEffectiveEnabledRef.current || !settingsRef.current.autoSpeak) {
      return;
    }
    if (streamedTurnRef.current === promptTurnRef.current) {
      streamSpokenTextRef.current = '';
      return;
    }
    const normalizedMsg = latestAssistantMessage.content.replace(/\s+/g, ' ').trim();
    const normalizedStreamed = streamSpokenTextRef.current.replace(/\s+/g, ' ').trim();
    if (
      normalizedStreamed &&
      (normalizedStreamed === normalizedMsg ||
        normalizedStreamed.includes(normalizedMsg) ||
        normalizedMsg.startsWith(normalizedStreamed))
    ) {
      streamSpokenTextRef.current = '';
      return;
    }
    streamSpokenTextRef.current = '';
    kokoroTtsService.enqueue(
      latestAssistantMessage.content,
      settingsRef.current.kokoroVoice,
      settingsRef.current.kokoroDtype,
      settingsRef.current.localComputePreference,
      settingsRef.current.ttsEngine,
      settingsRef.current.edgeVoice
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

  // Prewarm TTS engine only (Edge TTS) when voice output mode turns on.
  useEffect(() => {
    if (!isElectronDesktop() || !isEffectiveEnabled || !window.electronAPI?.voiceWarmup) {
      return;
    }
    if (settings.autoSpeak && settings.ttsEngine === 'edge') {
      void window.electronAPI.voiceWarmup().catch(() => {});
    }
  }, [isEffectiveEnabled, settings.autoSpeak, settings.ttsEngine]);

  useEffect(() => {
    if (!isEffectiveEnabled) {
      setIsSpeaking(false);
      setVoiceState('idle');
      return;
    }
    return kokoroTtsService.onSpeakingChange((speaking) => {
      setIsSpeaking(speaking);
      setVoiceState(speaking ? 'speaking' : 'idle');
    });
  }, [isEffectiveEnabled]);

  // Stream assistant replies into TTS sentence-by-sentence when enabled (active voice owner only)
  useEffect(() => {
    if (!isEffectiveEnabled || !conversationId) {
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
      if (!streamMessageTurnRef.current.has(msgId)) {
        streamMessageTurnRef.current.set(msgId, promptTurnRef.current);
      }
      if (streamMessageTurnRef.current.get(msgId) !== promptTurnRef.current) {
        if (message.type === 'finish') {
          streamMessageTurnRef.current.delete(msgId);
        }
        return;
      }
      if (finishedStreamIdsRef.current.has(msgId)) {
        return;
      }
      if (interruptedStreamIdsRef.current.has(msgId)) {
        if (message.type === 'finish') {
          interruptedStreamIdsRef.current.delete(msgId);
          streamMessageTurnRef.current.delete(msgId);
          finishedStreamIdsRef.current.add(msgId);
        }
        return;
      }

      if (message.type === 'content' || message.type === 'text') {
        const chunk = extractStreamTextChunk(message.data);
        if (!chunk) {
          return;
        }
        const combined = (streamSentenceBufferRef.current.get(msgId) ?? '') + chunk;
        const lastSentenceBoundary = Math.max(
          combined.lastIndexOf('. '),
          combined.lastIndexOf('! '),
          combined.lastIndexOf('? '),
          combined.lastIndexOf('\n')
        );
        if (lastSentenceBoundary >= 0) {
          const candidate = combined.slice(0, lastSentenceBoundary + 1);
          const isBareMarker = /^\s*(?:\d+[.)]|[-*•])\s*$/.test(candidate.trim());
          if (!isBareMarker && /[\p{L}\p{N}]{2,}/u.test(candidate)) {
            const remainder = combined.slice(lastSentenceBoundary + 1);
            streamSentenceBufferRef.current.set(msgId, remainder);
            streamSpokenTextRef.current += ` ${candidate}`;
            streamedTurnRef.current = promptTurnRef.current;
            spokenMessageIdsRef.current.add(msgId);
            kokoroTtsService.enqueue(
              candidate,
              settingsRef.current.kokoroVoice,
              settingsRef.current.kokoroDtype,
              settingsRef.current.localComputePreference,
              settingsRef.current.ttsEngine,
              settingsRef.current.edgeVoice
            );
          } else {
            streamSentenceBufferRef.current.set(msgId, combined);
          }
        } else {
          streamSentenceBufferRef.current.set(msgId, combined);
        }
      } else if (message.type === 'finish') {
        const trailing = streamSentenceBufferRef.current.get(msgId);
        streamSentenceBufferRef.current.delete(msgId);
        streamMessageTurnRef.current.delete(msgId);
        finishedStreamIdsRef.current.add(msgId);
        if (trailing?.trim()) {
          streamSpokenTextRef.current += ` ${trailing}`;
          streamedTurnRef.current = promptTurnRef.current;
          spokenMessageIdsRef.current.add(msgId);
          kokoroTtsService.enqueue(
            trailing,
            settingsRef.current.kokoroVoice,
            settingsRef.current.kokoroDtype,
            settingsRef.current.localComputePreference,
            settingsRef.current.ttsEngine,
            settingsRef.current.edgeVoice
          );
        }
      }
    };

    const unsubMain = ipcBridge.conversation.responseStream.on(handleStreamMessage);
    const acpStream = ipcBridge.acpConversation?.responseStream;
    const unsubAcp =
      acpStream && acpStream !== ipcBridge.conversation.responseStream ? acpStream.on(handleStreamMessage) : undefined;

    return () => {
      unsubMain();
      unsubAcp?.();
      streamSentenceBufferRef.current.clear();
      streamMessageTurnRef.current.clear();
      finishedStreamIdsRef.current.clear();
      interruptedStreamIdsRef.current.clear();
      streamSpokenTextRef.current = '';
    };
  }, [isEffectiveEnabled, conversationId]);

  const prevSessionEnabledRef = useRef<boolean | undefined>(sessionEnabled);

  useEffect(() => {
    const owner = ownerIdRef.current;
    const handleOwnerChange = (nextOwner: symbol | null) => {
      if (nextOwner !== owner && wasOwnerRef.current) {
        wasOwnerRef.current = false;
        stopSpeaking();
        setIsSpeaking(false);
        setVoiceState('idle');
      }
      setVoiceOwner(nextOwner);
    };
    voiceOwnerListeners.add(handleOwnerChange);
    setVoiceOwner(activeVoiceOwner);
    return () => {
      voiceOwnerListeners.delete(handleOwnerChange);
      if (activeVoiceOwner === owner) {
        releaseVoiceOwner(owner);
      }
    };
  }, [stopSpeaking]);

  useEffect(() => {
    const owner = ownerIdRef.current;
    const sessionJustTurnedOn = sessionEnabled === true && prevSessionEnabledRef.current !== true;
    prevSessionEnabledRef.current = sessionEnabled;

    if (!active || !rawEnabled) {
      if (activeVoiceOwner === owner) {
        releaseVoiceOwner(owner);
      }
      return;
    }
    if (sessionJustTurnedOn || activeVoiceOwner === null) {
      claimVoiceOwner(owner);
    }
  }, [active, rawEnabled, sessionEnabled]);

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

  const cancelAutoSend = useCallback((_preserveDraft = true) => {
    // No-op: speech input auto-send is retired; Handy handles dictation externally.
  }, []);

  const toggleVoiceMode = useCallback(async () => {
    const owner = ownerIdRef.current;
    if (isEffectiveEnabledRef.current) {
      stopSpeaking();
      releaseVoiceOwner(owner);
      await updateSettings({ enabled: false });
      return;
    }
    claimVoiceOwner(owner);
    await updateSettings({ enabled: true });
  }, [stopSpeaking, updateSettings]);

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
    listenHint,
    errorMessage,
    isSpeaking,
    isUserSpeaking: false,
    autoSendRemainingMs: null as number | null,
    cancelAutoSend,
    toggleVoiceMode,
    updateSettings,
    stopSpeaking,
    deleteMemory,
    clearMemories,
    refreshMemories,
  };
}
