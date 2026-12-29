/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import type { VoiceMemoryEntry, VoiceModeState, VoiceSettings, VoiceStreamEvent } from '@/common/voice/types';
import { DEFAULT_VOICE_SETTINGS } from '@/common/voice/types';
import { stripWakeWord } from '@/renderer/pages/jarvis/capabilities';
import { kokoroTtsService } from '@/renderer/services/voice/KokoroTtsService';
import { WebAudioVad } from '@/renderer/services/voice/WebAudioVad';
import { isElectronDesktop } from '@/renderer/utils/platform';
import { useCallback, useEffect, useRef, useState } from 'react';

type UseJarvisVoiceOptions = {
  /** Only active/focused conversations may capture mic input or play TTS replies. */
  active?: boolean;
  /** Opt in for this window only, without changing saved chat voice settings. */
  sessionEnabled?: boolean;
  /** Send the original transcription to a structured command resolver. */
  rawTranscript?: boolean;
  /**
   * Live/buffered draft text displayed in the composer input box while speaking.
   * Called with `null` to clear/restore the live region before committing or sending.
   */
  onLiveTranscript?: (text: string | null) => void;
  /**
   * Commits buffered text into the composer as normal editable draft text when
   * auto-send is cancelled (keeps the text instead of wiping it).
   */
  onCommitTranscript?: (transcript: string) => void;
  /**
   * Increment this counter from the composer (e.g. on user typing or manual send)
   * to immediately cancel a pending pause-to-send countdown.
   */
  cancelAutoSendSignal?: number;
  conversationId?: string;
  latestAssistantMessage?: { id: string; content: string } | null;
  onSendPrompt: (prompt: string, memoryContext?: string) => Promise<void | false> | void;
  onStateChange?: (state: {
    voiceState: VoiceModeState;
    isUserSpeaking: boolean;
    isSpeaking: boolean;
    lastTranscript: string;
  }) => void;
};

type VoiceCaptureSession = {
  active: boolean;
  waitForOver: boolean;
  bufferedText: string[];
};

type ActiveVoiceStream = {
  sessionId: string | null;
  pendingChunks: Float32Array[];
  unsubscribe: (() => void) | null;
  starting: Promise<boolean>;
  stopped: boolean;
  aborted: boolean;
  failed: boolean;
  partialText: string;
  finalText: string;
  donePromise: Promise<string | null>;
  resolveDone: (text: string | null) => void;
  doneSettled: boolean;
};

const OVER_CUE = /^[\p{P}\s]*over[\p{P}\s]*$/iu;
const WAKE_WORD_BYPASS = /^(?:stop|cancel|abort|approve|allow|deny|reject)[\p{P}\s]*$/iu;
const TRANSCRIBE_TIMEOUT_MS = 60_000;
const STREAM_FINAL_TIMEOUT_MS = 30_000;
const AUTO_SEND_TICK_MS = 100;

function hasVoiceStreamApi(): boolean {
  if (typeof window === 'undefined' || !window.electronAPI) {
    return false;
  }
  const api = window.electronAPI;
  return (
    typeof api.voiceStreamStart === 'function' &&
    typeof api.voiceStreamChunk === 'function' &&
    typeof api.voiceStreamStop === 'function' &&
    typeof api.voiceStreamAbort === 'function' &&
    typeof api.onVoiceStreamEvent === 'function'
  );
}

function joinTranscriptParts(parts: string[], trailing?: string): string {
  const cleaned = parts.map((p) => p.trim()).filter(Boolean);
  const tail = trailing?.trim();
  if (tail) {
    cleaned.push(tail);
  }
  return cleaned.join(' ');
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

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

// Exclusive active voice owner across all mounted chats and team member slots.
// Only this owner may hold the microphone, display the listening indicator, or play TTS.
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

export function useJarvisVoice({
  active = true,
  conversationId,
  latestAssistantMessage,
  onSendPrompt,
  onLiveTranscript,
  onCommitTranscript,
  cancelAutoSendSignal,
  onStateChange,
  sessionEnabled,
  rawTranscript = false,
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
      ? { ...savedSettings, enabled: isEffectiveEnabled }
      : { ...savedSettings, enabled: isEffectiveEnabled, handsFree: true };
  wasOwnerRef.current = isVoiceOwner;
  const [voiceState, setVoiceState] = useState<VoiceModeState>('idle');
  const [memories, setMemories] = useState<VoiceMemoryEntry[]>([]);
  const [lastTranscript, setLastTranscript] = useState<string>('');
  const [listenHint, setListenHint] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isUserSpeaking, setIsUserSpeaking] = useState(false);
  const [autoSendRemainingMs, setAutoSendRemainingMs] = useState<number | null>(null);

  const settingsRef = useRef<VoiceSettings>(settings);
  settingsRef.current = settings;
  const onSendPromptRef = useRef(onSendPrompt);
  onSendPromptRef.current = onSendPrompt;
  const onLiveTranscriptRef = useRef(onLiveTranscript);
  onLiveTranscriptRef.current = onLiveTranscript;
  const onCommitTranscriptRef = useRef(onCommitTranscript);
  onCommitTranscriptRef.current = onCommitTranscript;
  const onStateChangeRef = useRef(onStateChange);
  onStateChangeRef.current = onStateChange;
  const rawTranscriptRef = useRef(rawTranscript);
  rawTranscriptRef.current = rawTranscript;
  const activeRef = useRef(active);
  activeRef.current = active;
  const rawEnabledRef = useRef(rawEnabled);
  rawEnabledRef.current = rawEnabled;
  const isEffectiveEnabledRef = useRef(isEffectiveEnabled);
  isEffectiveEnabledRef.current = isEffectiveEnabled;
  const captureRef = useRef<VoiceCaptureSession | null>(null);
  const activeStreamRef = useRef<ActiveVoiceStream | null>(null);
  const isUserSpeakingRef = useRef(false);
  const autoSendTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const autoSendDeadlineRef = useRef<number | null>(null);
  const lastCancelSignalRef = useRef<number | undefined>(cancelAutoSendSignal);

  useEffect(() => {
    onStateChangeRef.current?.({ voiceState, isUserSpeaking, isSpeaking, lastTranscript });
  }, [voiceState, isUserSpeaking, isSpeaking, lastTranscript]);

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
  const lastWarmedModelRef = useRef<string | null>(null);

  const stopSpeaking = useCallback(() => {
    for (const id of streamSentenceBufferRef.current.keys()) {
      interruptedStreamIdsRef.current.add(id);
      spokenMessageIdsRef.current.add(id);
    }
    streamSentenceBufferRef.current.clear();
    streamSpokenTextRef.current = '';
    kokoroTtsService.stop();
  }, []);

  const interruptForNewPrompt = useCallback(() => {
    promptTurnRef.current += 1;
    if (latestAssistantMessageIdRef.current) {
      spokenMessageIdsRef.current.add(latestAssistantMessageIdRef.current);
    }
    stopSpeaking();
  }, [stopSpeaking]);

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
    // Never re-speak a reply that streaming TTS already handled for this turn,
    // even if the UI message id or formatting differs from the stream msg_id.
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

  // Prewarm STT worker (and Edge TTS worker in main) when voice mode turns on for the active chat
  useEffect(() => {
    if (!isElectronDesktop() || !isEffectiveEnabled || !window.electronAPI?.voiceWarmup) {
      return;
    }
    if (
      (settings.sttEngine === 'local' || settings.sttEngine === 'handy') &&
      lastWarmedModelRef.current !== settings.whisperModel
    ) {
      lastWarmedModelRef.current = settings.whisperModel;
      void window.electronAPI.voiceWarmup(settings.whisperModel).catch(() => {});
    }
  }, [isEffectiveEnabled, settings.sttEngine, settings.whisperModel]);

  useEffect(() => {
    if (!isEffectiveEnabled) {
      setIsSpeaking(false);
      return;
    }
    return kokoroTtsService.onSpeakingChange((speaking) => {
      setIsSpeaking(speaking);
      setVoiceState((prev) => {
        if (speaking) {
          return 'speaking';
        }
        if (prev === 'speaking') {
          return isEffectiveEnabledRef.current ? 'listening' : 'idle';
        }
        return prev;
      });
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
        // Split only on real sentence endings or newlines containing speakable text,
        // avoiding bare list markers like "1. " or "• ".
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

  const settleStream = useCallback((stream: ActiveVoiceStream, text: string | null) => {
    if (stream.doneSettled) {
      return;
    }
    stream.doneSettled = true;
    stream.resolveDone(text);
  }, []);

  const abortVoiceStream = useCallback(
    (target?: ActiveVoiceStream | null) => {
      const stream = target ?? activeStreamRef.current;
      if (!stream) {
        return;
      }
      if (activeStreamRef.current === stream) {
        activeStreamRef.current = null;
      }
      stream.aborted = true;
      stream.pendingChunks.length = 0;
      stream.unsubscribe?.();
      stream.unsubscribe = null;
      settleStream(stream, null);
      if (stream.sessionId) {
        void window.electronAPI?.voiceStreamAbort?.({ sessionId: stream.sessionId })?.catch(() => {});
      }
    },
    [settleStream]
  );

  const startVoiceStream = useCallback(
    (capture: VoiceCaptureSession): ActiveVoiceStream | null => {
      if (!hasVoiceStreamApi() || !onLiveTranscriptRef.current) {
        return null;
      }
      abortVoiceStream();

      let resolveDone: (text: string | null) => void = () => {};
      const donePromise = new Promise<string | null>((resolve) => {
        resolveDone = resolve;
      });

      const stream: ActiveVoiceStream = {
        sessionId: null,
        pendingChunks: [],
        unsubscribe: null,
        starting: Promise.resolve(false),
        stopped: false,
        aborted: false,
        failed: false,
        partialText: '',
        finalText: '',
        donePromise,
        resolveDone,
        doneSettled: false,
      };
      activeStreamRef.current = stream;

      const handleEvent = (event: VoiceStreamEvent) => {
        if (stream.aborted || !capture.active) {
          return;
        }
        if (!stream.sessionId || event.sessionId !== stream.sessionId) {
          return;
        }
        switch (event.type) {
          case 'partial': {
            const partial = (event.text ?? '').trim();
            if (!partial) {
              return;
            }
            if (settingsRef.current.bargeIn && stripWakeWord(partial).matched) {
              stopSpeaking();
            }
            stream.partialText = partial;
            const combined = joinTranscriptParts(capture.bufferedText, partial);
            setLastTranscript(combined);
            onLiveTranscriptRef.current?.(combined);
            break;
          }
          case 'final': {
            stream.finalText = (event.text ?? '').trim();
            stream.partialText = '';
            settleStream(stream, stream.finalText);
            stream.unsubscribe?.();
            stream.unsubscribe = null;
            break;
          }
          case 'done': {
            const resolved = stream.finalText || stream.partialText;
            settleStream(stream, resolved);
            stream.unsubscribe?.();
            stream.unsubscribe = null;
            break;
          }
          case 'error': {
            stream.failed = true;
            settleStream(stream, null);
            stream.unsubscribe?.();
            stream.unsubscribe = null;
            break;
          }
          default:
            break;
        }
      };

      const unsubscribe = window.electronAPI?.onVoiceStreamEvent?.(handleEvent) ?? null;
      stream.unsubscribe = unsubscribe;

      stream.starting = (async () => {
        try {
          const res = await window.electronAPI?.voiceStreamStart?.({
            sampleRate: 16000,
            language: settingsRef.current.language,
          });
          if (stream.aborted || !capture.active) {
            if (res?.success && res.data?.sessionId) {
              void window.electronAPI?.voiceStreamAbort?.({ sessionId: res.data.sessionId })?.catch(() => {});
            }
            stream.unsubscribe?.();
            stream.unsubscribe = null;
            return false;
          }
          if (!res?.success || !res.data?.sessionId) {
            stream.failed = true;
            stream.unsubscribe?.();
            stream.unsubscribe = null;
            settleStream(stream, null);
            return false;
          }
          const sessionId = res.data.sessionId;
          stream.sessionId = sessionId;
          for (const chunk of stream.pendingChunks.splice(0)) {
            void window.electronAPI?.voiceStreamChunk?.({ sessionId, pcm: chunk })?.catch(() => {});
          }
          if (stream.stopped) {
            void window.electronAPI?.voiceStreamStop?.({ sessionId })?.catch(() => {});
          }
          return true;
        } catch {
          stream.failed = true;
          stream.unsubscribe?.();
          stream.unsubscribe = null;
          settleStream(stream, null);
          return false;
        }
      })();

      return stream;
    },
    [abortVoiceStream, settleStream, stopSpeaking]
  );

  const clearAutoSendTimer = useCallback(() => {
    if (autoSendTimerRef.current !== null) {
      clearInterval(autoSendTimerRef.current);
      autoSendTimerRef.current = null;
    }
    autoSendDeadlineRef.current = null;
    setAutoSendRemainingMs(null);
  }, []);

  /**
   * Cancel a pending pause-to-send countdown.
   * - `preserveDraft: true` (Cancel button / Esc / Stop): keeps the spoken draft
   *   in the composer as normal editable text so the user can edit or send manually.
   * - `preserveDraft: false` (user typed or submitted manually): clears only the
   *   pending timer and buffered text without overwriting the composer.
   */
  const cancelAutoSend = useCallback(
    (preserveDraft = true) => {
      const hadTimer = autoSendTimerRef.current !== null || autoSendDeadlineRef.current !== null;
      abortVoiceStream();
      clearAutoSendTimer();
      const capture = captureRef.current;
      const buffered = capture?.bufferedText.join(' ').trim() ?? '';
      if (capture) {
        capture.bufferedText.length = 0;
      }
      if (preserveDraft && buffered && onLiveTranscriptRef.current) {
        onLiveTranscriptRef.current(null);
        onCommitTranscriptRef.current?.(buffered);
      }
      if (hadTimer) {
        setListenHint('Auto-send cancelled');
        setVoiceState((prev) => (prev === 'thinking' && settingsRef.current.enabled ? 'listening' : prev));
      }
    },
    [abortVoiceStream, clearAutoSendTimer]
  );

  // Cancel countdown when composer notifies user typing or manual send
  useEffect(() => {
    if (cancelAutoSendSignal === undefined || cancelAutoSendSignal === lastCancelSignalRef.current) {
      return;
    }
    lastCancelSignalRef.current = cancelAutoSendSignal;
    cancelAutoSend(false);
  }, [cancelAutoSend, cancelAutoSendSignal]);

  // Cancel any pending auto-send countdown if user switches to Manual Submit
  useEffect(() => {
    if (settings.autoSubmit === false && autoSendTimerRef.current !== null) {
      cancelAutoSend(true);
    }
  }, [cancelAutoSend, settings.autoSubmit]);

  // Cancel countdown on Escape key
  useEffect(() => {
    if (autoSendRemainingMs === null) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        cancelAutoSend(true);
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [autoSendRemainingMs, cancelAutoSend]);

  const submitTranscript = useCallback(
    async (transcript: string, capture: VoiceCaptureSession) => {
      if (!capture.active || !transcript.trim()) {
        return;
      }
      clearAutoSendTimer();
      onLiveTranscriptRef.current?.(null);
      setListenHint(null);
      setLastTranscript(transcript);
      setVoiceState('thinking');

      let finalPrompt = transcript;
      let memoryContext: string | undefined;
      if (settingsRef.current.adaptiveMemoryEnabled && window.electronAPI?.voiceBuildPromptContext) {
        const ctxRes = await window.electronAPI.voiceBuildPromptContext(transcript);
        if (ctxRes?.success && ctxRes.data) {
          memoryContext = ctxRes.data;
          if (!rawTranscriptRef.current) finalPrompt = `${memoryContext}\n\n${transcript}`;
        }
      }

      if (!capture.active) {
        return;
      }
      // Immediately stop any active/queued TTS and invalidate stale responses from prior turns
      interruptForNewPrompt();
      const sendPromise = rawTranscriptRef.current
        ? onSendPromptRef.current(transcript, memoryContext)
        : onSendPromptRef.current(finalPrompt);
      if (settingsRef.current.adaptiveMemoryEnabled && window.electronAPI?.voiceLearnFromTurn) {
        void window.electronAPI
          .voiceLearnFromTurn({ userText: transcript })
          .then(() => {
            if (capture.active) {
              void refreshMemories();
            }
          })
          .catch(() => {});
      }
      await sendPromise;
      if (capture.active) {
        setVoiceState((prev) => (prev === 'thinking' && settingsRef.current.enabled ? 'listening' : prev));
      }
    },
    [clearAutoSendTimer, interruptForNewPrompt, refreshMemories]
  );

  const scheduleAutoSend = useCallback(
    (capture: VoiceCaptureSession, delayMs: number) => {
      clearAutoSendTimer();
      const durationMs = Math.max(AUTO_SEND_TICK_MS, delayMs);
      const deadline = Date.now() + durationMs;
      autoSendDeadlineRef.current = deadline;
      setAutoSendRemainingMs(durationMs);

      autoSendTimerRef.current = setInterval(() => {
        if (!capture.active || autoSendDeadlineRef.current === null) {
          clearAutoSendTimer();
          return;
        }
        // Never auto-send a partial command if the user has resumed speaking.
        if (isUserSpeakingRef.current || activeStreamRef.current !== null) {
          clearAutoSendTimer();
          return;
        }
        const remaining = autoSendDeadlineRef.current - Date.now();
        if (remaining <= 0) {
          const text = capture.bufferedText.join(' ').trim();
          capture.bufferedText.length = 0;
          clearAutoSendTimer();
          if (text) {
            void submitTranscript(text, capture);
          }
          return;
        }
        setAutoSendRemainingMs(remaining);
      }, AUTO_SEND_TICK_MS);
    },
    [clearAutoSendTimer, submitTranscript]
  );

  const handleSpeechAudio = useCallback(
    async (
      audio: Float32Array,
      capture: VoiceCaptureSession,
      meta?: { reason: 'silence' | 'max-duration' },
      stream?: ActiveVoiceStream | null
    ) => {
      if (!capture.active || !activeRef.current) {
        return;
      }
      if (!stream && !window.electronAPI?.voiceTranscribe) {
        return;
      }

      setVoiceState('transcribing');
      setErrorMessage(null);

      try {
        let transcript: string | null = null;

        if (stream && !stream.aborted) {
          stream.stopped = true;
          const started = await stream.starting;
          if (!capture.active) {
            abortVoiceStream(stream);
            return;
          }
          if (started && !stream.failed && stream.sessionId) {
            void window.electronAPI?.voiceStreamStop?.({ sessionId: stream.sessionId })?.catch(() => {});
            try {
              transcript = await withTimeout(
                stream.donePromise,
                STREAM_FINAL_TIMEOUT_MS,
                'Stream finalization timed out'
              );
            } catch {
              // If finalization times out, prefer batch transcription of the full audio
              // buffer over keeping a truncated early partial.
              void window.electronAPI?.voiceStreamAbort?.({ sessionId: stream.sessionId })?.catch(() => {});
              transcript = window.electronAPI?.voiceTranscribe ? null : stream.partialText.trim() || null;
            }
            stream.unsubscribe?.();
            stream.unsubscribe = null;
          }
        }

        // Graceful fallback to whole-blob voiceTranscribe when streaming is unavailable or failed.
        if (transcript === null) {
          if (!window.electronAPI?.voiceTranscribe) {
            throw new Error('Transcription service unavailable');
          }
          const res = await withTimeout(
            window.electronAPI.voiceTranscribe({
              audio,
              sampleRate: 16000,
              language: settingsRef.current.language,
            }),
            TRANSCRIBE_TIMEOUT_MS,
            'Transcription timed out — please try again'
          );
          if (!capture.active) {
            return;
          }
          if (!res?.success || !res.data) {
            throw new Error(res?.error || 'Transcription failed');
          }
          transcript = res.data.text;
        }

        if (!capture.active) {
          return;
        }

        transcript = transcript.trim();
        if (capture.waitForOver && transcript) {
          if (!OVER_CUE.test(transcript)) {
            capture.bufferedText.push(transcript);
            const joined = capture.bufferedText.join(' ');
            setLastTranscript(joined);
            onLiveTranscriptRef.current?.(joined);
            setListenHint('Say "Over" to send');
            setVoiceState('listening');
            return;
          }
          transcript = capture.bufferedText.join(' ');
          capture.bufferedText.length = 0;
        }
        if (!transcript) {
          // Empty/noise segment: never start or reset a countdown.
          if (capture.bufferedText.length === 0) {
            clearAutoSendTimer();
          }
          setListenHint('No speech detected');
          setVoiceState(settingsRef.current.enabled ? 'listening' : 'idle');
          return;
        }

        if (settingsRef.current.bargeIn || settingsRef.current.wakeWordEnabled) {
          const standaloneWake = stripWakeWord(transcript);
          if (standaloneWake.matched && !standaloneWake.command) {
            if (settingsRef.current.bargeIn) {
              stopSpeaking();
            }
            clearAutoSendTimer();
            setLastTranscript(transcript);
            setListenHint('Listening...');
            setVoiceState(settingsRef.current.enabled ? 'listening' : 'idle');
            return;
          }
        }

        if (settingsRef.current.wakeWordEnabled && !WAKE_WORD_BYPASS.test(transcript)) {
          const wake = stripWakeWord(transcript);
          if (!wake.matched || !wake.command) {
            setLastTranscript(transcript);
            setListenHint('Say "Hey Jarvis" first');
            setVoiceState(settingsRef.current.enabled ? 'listening' : 'idle');
            return;
          }
          transcript = wake.command;
        }

        // Hitting maxSpeechMs commits the segment into the live input buffer without auto-sending mid-sentence.
        if (meta?.reason === 'max-duration' && onLiveTranscriptRef.current) {
          capture.bufferedText.push(transcript);
          const joined = capture.bufferedText.join(' ');
          setLastTranscript(joined);
          onLiveTranscriptRef.current(joined);
          setListenHint('Added to draft — keep speaking');
          setVoiceState('listening');
          return;
        }

        // Manual submit mode: commit spoken text directly into the composer without auto-sending.
        if (settingsRef.current.autoSubmit === false) {
          if (onCommitTranscriptRef.current) {
            const joined = joinTranscriptParts(capture.bufferedText, transcript);
            capture.bufferedText.length = 0;
            clearAutoSendTimer();
            onLiveTranscriptRef.current?.(null);
            onCommitTranscriptRef.current(joined);
            setLastTranscript(joined);
            setListenHint(null);
            setVoiceState('listening');
            return;
          }
          if (onLiveTranscriptRef.current) {
            capture.bufferedText.push(transcript);
            const joined = capture.bufferedText.join(' ');
            clearAutoSendTimer();
            setLastTranscript(joined);
            setListenHint(null);
            onLiveTranscriptRef.current(joined);
            setVoiceState('listening');
            return;
          }
        }

        // Composer-first live draft mode: show text in input box and start a cancelable pause-to-send countdown
        // only if the user is not already speaking their next clause.
        if (onLiveTranscriptRef.current && !capture.waitForOver) {
          capture.bufferedText.push(transcript);
          const joined = capture.bufferedText.join(' ');
          setLastTranscript(joined);
          setListenHint(null);
          onLiveTranscriptRef.current(joined);
          setVoiceState('listening');
          if (!isUserSpeakingRef.current && activeStreamRef.current === null) {
            const pauseMs = settingsRef.current.turnPauseMs ?? DEFAULT_VOICE_SETTINGS.turnPauseMs;
            scheduleAutoSend(capture, pauseMs);
          }
          return;
        }

        await submitTranscript(transcript, capture);
      } catch (err) {
        if (capture.active) {
          setErrorMessage(err instanceof Error ? err.message : String(err));
          setListenHint('Try speaking again');
          setVoiceState(settingsRef.current.enabled ? 'listening' : 'error');
        }
      }
    },
    [abortVoiceStream, clearAutoSendTimer, scheduleAutoSend, stopSpeaking, submitTranscript]
  );

  const prevSessionEnabledRef = useRef<boolean | undefined>(sessionEnabled);

  // Subscribe to global exclusive voice ownership changes so another chat/team member
  // claiming voice immediately stops this instance's listening and speaking/TTS.
  useEffect(() => {
    const owner = ownerIdRef.current;
    const handleOwnerChange = (nextOwner: symbol | null) => {
      if (nextOwner !== owner && wasOwnerRef.current) {
        wasOwnerRef.current = false;
        isUserSpeakingRef.current = false;
        abortVoiceStream();
        clearAutoSendTimer();
        stopSpeaking();
        setIsUserSpeaking(false);
        setIsSpeaking(false);
        setVoiceState('idle');
      }
      setVoiceOwner(nextOwner);
    };
    voiceOwnerListeners.add(handleOwnerChange);
    // Sync in case ownership changed before the effect attached
    setVoiceOwner(activeVoiceOwner);
    return () => {
      voiceOwnerListeners.delete(handleOwnerChange);
      if (activeVoiceOwner === owner) {
        releaseVoiceOwner(owner);
      }
    };
  }, [abortVoiceStream, clearAutoSendTimer, stopSpeaking]);

  // Claim exclusive ownership when this active chat has voice enabled and no other chat owns it,
  // or when controlled sessionEnabled transitions to true. Release when deactivated or disabled.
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

  useEffect(() => {
    if (!isElectronDesktop()) {
      return;
    }
    abortVoiceStream();
    clearAutoSendTimer();
    setErrorMessage(null);
    setLastTranscript('');
    setListenHint(null);
    isUserSpeakingRef.current = false;
    setIsUserSpeaking(false);
    setVoiceState('idle');
    if (!isEffectiveEnabled || !settings.handsFree) {
      captureRef.current = null;
      return;
    }

    const capture: VoiceCaptureSession = { active: true, waitForOver: settings.waitForOver === true, bufferedText: [] };
    captureRef.current = capture;
    let transcriptionQueue = Promise.resolve();
    const vad = new WebAudioVad({
      silenceTimeoutMs: () =>
        capture.waitForOver ? 1100 : (settingsRef.current.turnPauseMs ?? DEFAULT_VOICE_SETTINGS.turnPauseMs),
      shouldIgnoreAudio: () => kokoroTtsService.isMicrophoneSuppressed(),
      interruptionThreshold: () =>
        settingsRef.current.bargeIn ? kokoroTtsService.getInterruptionThreshold() : undefined,
      onInterruptPlayback: stopSpeaking,
      onSpeechStart: () => {
        if (settingsRef.current.bargeIn) {
          stopSpeaking();
        }
        // Speaking again pauses/cancels the countdown while preserving buffered text.
        isUserSpeakingRef.current = true;
        if (autoSendTimerRef.current !== null) {
          clearAutoSendTimer();
        }
        setIsUserSpeaking(true);
        setListenHint(null);
        setVoiceState('listening');
        startVoiceStream(capture);
      },
      onAudioChunk: (chunk16k) => {
        const stream = activeStreamRef.current;
        if (!stream || stream.aborted || stream.failed) {
          return;
        }
        if (stream.sessionId) {
          void window.electronAPI?.voiceStreamChunk?.({ sessionId: stream.sessionId, pcm: chunk16k })?.catch(() => {});
        } else {
          stream.pendingChunks.push(chunk16k);
        }
      },
      onVADMisfire: () => {
        isUserSpeakingRef.current = false;
        setIsUserSpeaking(false);
        abortVoiceStream();
      },
      onSpeechEnd: (audio, meta) => {
        isUserSpeakingRef.current = false;
        setIsUserSpeaking(false);
        const stream = activeStreamRef.current;
        if (activeStreamRef.current === stream) {
          activeStreamRef.current = null;
        }
        transcriptionQueue = transcriptionQueue.then(
          () => handleSpeechAudio(audio, capture, meta, stream),
          () => handleSpeechAudio(audio, capture, meta, stream)
        );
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
        abortVoiceStream();
        vad.destroy();
        console.error('[JarvisVoice] Failed to start VAD:', error);
        setErrorMessage(error instanceof Error ? error.message : String(error));
        setVoiceState('error');
      }
    );
    return () => {
      capture.active = false;
      capture.bufferedText.length = 0;
      isUserSpeakingRef.current = false;
      if (captureRef.current === capture) {
        captureRef.current = null;
      }
      abortVoiceStream();
      clearAutoSendTimer();
      onLiveTranscriptRef.current?.(null);
      vad.destroy();
      kokoroTtsService.stop();
    };
  }, [
    abortVoiceStream,
    clearAutoSendTimer,
    conversationId,
    isEffectiveEnabled,
    settings.handsFree,
    settings.waitForOver,
    handleSpeechAudio,
    startVoiceStream,
    stopSpeaking,
  ]);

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
    const owner = ownerIdRef.current;
    if (isEffectiveEnabledRef.current) {
      cancelAutoSend(true);
      releaseVoiceOwner(owner);
      await updateSettings({ enabled: false });
      return;
    }
    // Claim exclusive voice ownership before enabling so any previously active chat
    // immediately stops listening and speaking/TTS.
    claimVoiceOwner(owner);
    await updateSettings({ enabled: true });
  }, [cancelAutoSend, updateSettings]);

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
    isUserSpeaking,
    autoSendRemainingMs,
    cancelAutoSend,
    toggleVoiceMode,
    updateSettings,
    stopSpeaking,
    deleteMemory,
    clearMemories,
    refreshMemories,
  };
}
