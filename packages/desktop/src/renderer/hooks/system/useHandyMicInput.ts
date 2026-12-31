/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { isElectronDesktop } from '@/renderer/utils/platform';
import { useCallback, useEffect, useRef, useState } from 'react';

export type HandyMicState = 'idle' | 'recording' | 'transcribing' | 'error';

export type HandyMicBackendMode = 'handy' | 'browser' | 'unavailable';

type SpeechRecognitionAlternativeLike = {
  transcript?: string;
};

type SpeechRecognitionResultLike = {
  isFinal?: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
};

type SpeechRecognitionEventLike = {
  results: ArrayLike<SpeechRecognitionResultLike>;
};

type SpeechRecognitionErrorEventLike = {
  error?: string;
  message?: string;
};

type SpeechRecognitionLike = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionConstructor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

function hasHandyStreamBridge(): boolean {
  const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
  return Boolean(isElectronDesktop() && api?.handyStreamStart && api?.handyStreamChunk && api?.handyStreamFinalize);
}

/**
 * Detect which dictation backend is available in the current window.
 */
export function detectHandyMicBackendMode(): HandyMicBackendMode {
  if (hasHandyStreamBridge()) {
    return 'handy';
  }
  if (!isElectronDesktop() && getSpeechRecognitionConstructor()) {
    return 'browser';
  }
  return 'unavailable';
}

const AUTO_SEND_STORAGE_KEY = 'aionui.handy.autoSend';
let cachedAutoSend = true;
let hasLoadedAutoSend = false;
const autoSendListeners = new Set<(value: boolean) => void>();

function notifyAutoSendListeners(): void {
  for (const listener of autoSendListeners) {
    listener(cachedAutoSend);
  }
}

function readStoredAutoSend(): boolean | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return null;
    }
    const raw = window.localStorage.getItem(AUTO_SEND_STORAGE_KEY);
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    return null;
  } catch {
    return null;
  }
}

function writeStoredAutoSend(value: boolean): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(AUTO_SEND_STORAGE_KEY, String(value));
    }
  } catch {
    // Ignore storage quota/access errors
  }
}

/**
 * Reset the in-memory Handy auto-send cache (for unit tests).
 */
export function resetHandyAutoSendCacheForTest(initialValue = true): void {
  cachedAutoSend = initialValue;
  hasLoadedAutoSend = false;
  autoSendListeners.clear();
}

/**
 * Shared, persisted Handy auto-send preference synchronized across all mounted
 * chat composers. Reads `dictateAutoSend` from `voiceGetSettings` when
 * available, falling back to `localStorage`, and persists updates via
 * `voiceUpdateSettings`.
 */
export function useHandyAutoSendSetting(): [boolean, (next: boolean) => void] {
  const [autoSend, setAutoSendState] = useState<boolean>(() => {
    if (!hasLoadedAutoSend) {
      const stored = readStoredAutoSend();
      if (stored !== null) {
        cachedAutoSend = stored;
      }
    }
    return cachedAutoSend;
  });

  useEffect(() => {
    const listener = (value: boolean) => setAutoSendState(value);
    autoSendListeners.add(listener);

    if (!hasLoadedAutoSend) {
      hasLoadedAutoSend = true;
      const stored = readStoredAutoSend();
      if (stored !== null && stored !== cachedAutoSend) {
        cachedAutoSend = stored;
        notifyAutoSendListeners();
      }
      const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
      if (api?.voiceGetSettings) {
        void api
          .voiceGetSettings()
          .then((res) => {
            if (res?.success && res.data && typeof res.data.dictateAutoSend === 'boolean') {
              cachedAutoSend = res.data.dictateAutoSend;
              writeStoredAutoSend(cachedAutoSend);
              notifyAutoSendListeners();
            }
          })
          .catch(() => {});
      }
    }

    return () => {
      autoSendListeners.delete(listener);
    };
  }, []);

  const updateAutoSend = useCallback((next: boolean) => {
    const normalized = Boolean(next);
    cachedAutoSend = normalized;
    hasLoadedAutoSend = true;
    writeStoredAutoSend(normalized);
    notifyAutoSendListeners();
    const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
    if (api?.voiceUpdateSettings) {
      void api.voiceUpdateSettings({ dictateAutoSend: normalized }).catch(() => {});
    }
  }, []);

  return [autoSend, updateAutoSend];
}

function joinDraftWithTranscript(baseDraft: string, transcript: string): string {
  const trimmedBase = baseDraft.replace(/\s+$/, '');
  const trimmedTranscript = transcript.trim();
  if (!trimmedBase) {
    return trimmedTranscript;
  }
  if (!trimmedTranscript) {
    return baseDraft;
  }
  return `${trimmedBase} ${trimmedTranscript}`;
}

const TARGET_SAMPLE_RATE = 16_000;
const BUFFER_SIZE = 4096;
const SPEECH_RMS_THRESHOLD = 0.015;
const MIN_SPEECH_FRAMES = 2;
const PAUSE_AUTO_FINISH_MS = 1_800;
const PRE_SPEECH_TIMEOUT_MS = 10_000;
const MAX_RECORDING_MS = 120_000;

function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i];
  }
  return Math.sqrt(sum / samples.length);
}

function downsampleTo16k(samples: Float32Array, fromRate: number): Float32Array {
  if (fromRate === TARGET_SAMPLE_RATE || samples.length === 0) {
    return samples;
  }
  if (fromRate < TARGET_SAMPLE_RATE) {
    const outLength = Math.max(1, Math.round((samples.length * TARGET_SAMPLE_RATE) / fromRate));
    const out = new Float32Array(outLength);
    const ratio = fromRate / TARGET_SAMPLE_RATE;
    for (let i = 0; i < outLength; i++) {
      const idx = i * ratio;
      const lo = Math.floor(idx);
      const hi = Math.min(samples.length - 1, lo + 1);
      const frac = idx - lo;
      out[i] = samples[lo] * (1 - frac) + samples[hi] * frac;
    }
    return out;
  }
  const ratio = fromRate / TARGET_SAMPLE_RATE;
  const outLength = Math.floor(samples.length / ratio);
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(samples.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += samples[j];
      count += 1;
    }
    out[i] = count > 0 ? sum / count : 0;
  }
  return out;
}

export type UseHandyMicInputOptions = {
  /** Session scoping key; changing it cancels any active capture or stream. */
  conversationId?: string;
  /** Whether to automatically submit the finalized transcript via `onSend` (default `true`). */
  autoSend?: boolean;
  /** Returns the current chat input draft so spoken text appends cleanly without overwriting it. */
  getDraft?: () => string;
  /** Writes live partial and finalized spoken text directly into the chat input box. */
  onDraftChange?: (value: string) => void;
  /** Normal async chat send callback invoked once per finalized transcript when `autoSend` is enabled. */
  onSend: (transcript: string) => Promise<unknown> | unknown;
  /** Optional error callback (e.g., to surface a toast). */
  onError?: (message: string) => void;
};

/**
 * In-app microphone capture bound to a single chat session that streams raw
 * 16kHz mono PCM chunks incrementally to Handy's selected streaming GGUF model
 * via `transcribe-cpp`, auto-writes live partial words into the chat input
 * (preserving any existing draft prefix), and either auto-submits once via
 * `onSend` when `autoSend` is enabled or leaves the finalized text in the
 * input for manual review/editing when disabled.
 *
 * Fails explicitly when Handy's selected model is missing or non-streaming
 * (no silent fallback). Cancels cleanly on Escape, Cancel, unmount, or
 * conversation change, restoring the pre-dictation draft.
 */
export function useHandyMicInput({
  conversationId,
  autoSend = true,
  getDraft,
  onDraftChange,
  onSend,
  onError,
}: UseHandyMicInputOptions) {
  const [state, setState] = useState<HandyMicState>('idle');
  const [liveText, setLiveText] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const stateRef = useRef<HandyMicState>('idle');
  stateRef.current = state;
  const autoSendRef = useRef<boolean>(autoSend);
  autoSendRef.current = autoSend;
  const getDraftRef = useRef(getDraft);
  getDraftRef.current = getDraft;
  const onDraftChangeRef = useRef(onDraftChange);
  onDraftChangeRef.current = onDraftChange;
  const onSendRef = useRef(onSend);
  onSendRef.current = onSend;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const baseDraftRef = useRef<string>('');
  const wroteDraftRef = useRef<boolean>(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const recognitionCancelledRef = useRef<boolean>(false);
  const recognitionTranscriptRef = useRef<string>('');
  const backendMode: HandyMicBackendMode = detectHandyMicBackendMode();

  const activeSessionIdRef = useRef<string | null>(null);
  const sentSessionsRef = useRef<Set<string>>(new Set());
  const streamReadyRef = useRef<boolean>(false);
  const streamFailedRef = useRef<boolean>(false);
  const streamUnsubscribeRef = useRef<(() => void) | null>(null);
  const pendingChunksRef = useRef<Array<{ seq: number; pcm: Float32Array }>>([]);
  const nextSeqRef = useRef<number>(0);

  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const sampleRateRef = useRef<number>(48_000);
  const speechFramesRef = useRef<number>(0);
  const hasSpeechRef = useRef<boolean>(false);
  const lastSpeechAtRef = useRef<number>(0);
  const recordingStartedAtRef = useRef<number>(0);

  const stopCaptureNodes = useCallback(() => {
    if (processorRef.current) {
      processorRef.current.onaudioprocess = null;
      try {
        processorRef.current.disconnect();
      } catch {
        // Ignore disconnect errors during teardown
      }
      processorRef.current = null;
    }
    if (sourceRef.current) {
      try {
        sourceRef.current.disconnect();
      } catch {
        // Ignore disconnect errors during teardown
      }
      sourceRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
  }, []);

  const cleanupStreamSubscription = useCallback(() => {
    streamUnsubscribeRef.current?.();
    streamUnsubscribeRef.current = null;
    streamReadyRef.current = false;
    pendingChunksRef.current = [];
  }, []);

  const failSession = useCallback(
    (sessionId: string, message: string) => {
      if (activeSessionIdRef.current !== sessionId) {
        return;
      }
      streamFailedRef.current = true;
      activeSessionIdRef.current = null;
      stopCaptureNodes();
      cleanupStreamSubscription();
      if (window.electronAPI?.handyStreamCancel) {
        void window.electronAPI.handyStreamCancel({ sessionId }).catch(() => {});
      }
      if (wroteDraftRef.current) {
        wroteDraftRef.current = false;
        onDraftChangeRef.current?.(baseDraftRef.current);
      }
      if (mountedRef.current) {
        setLiveText('');
        setErrorMessage(message);
        setState('error');
        onErrorRef.current?.(message);
      }
    },
    [cleanupStreamSubscription, stopCaptureNodes]
  );

  const stopRecognition = useCallback((abort: boolean) => {
    const recognition = recognitionRef.current;
    if (!recognition) {
      return;
    }
    recognitionRef.current = null;
    recognition.onresult = null;
    recognition.onerror = null;
    recognition.onend = null;
    try {
      if (abort) {
        recognition.abort();
      } else {
        recognition.stop();
      }
    } catch {
      // Ignore teardown errors
    }
  }, []);

  const cancel = useCallback(() => {
    const sessionId = activeSessionIdRef.current;
    activeSessionIdRef.current = null;
    streamFailedRef.current = false;
    recognitionCancelledRef.current = true;
    recognitionTranscriptRef.current = '';
    speechFramesRef.current = 0;
    hasSpeechRef.current = false;
    lastSpeechAtRef.current = 0;
    recordingStartedAtRef.current = 0;
    stopCaptureNodes();
    stopRecognition(true);
    cleanupStreamSubscription();
    if (sessionId && window.electronAPI?.handyStreamCancel) {
      void window.electronAPI.handyStreamCancel({ sessionId }).catch(() => {});
    }
    if (wroteDraftRef.current) {
      wroteDraftRef.current = false;
      onDraftChangeRef.current?.(baseDraftRef.current);
    }
    if (mountedRef.current) {
      setLiveText('');
      setErrorMessage(null);
      setState('idle');
    }
  }, [cleanupStreamSubscription, stopCaptureNodes, stopRecognition]);

  const stopAndSendRef = useRef<() => Promise<void>>(async () => {});

  const startBrowserFallback = useCallback(() => {
    const Ctor = !isElectronDesktop() ? getSpeechRecognitionConstructor() : null;
    if (!Ctor) {
      const msg = isElectronDesktop()
        ? 'Handy live streaming is unavailable until the desktop app is restarted to load the updated preload bridge.'
        : 'Voice dictation is not supported in this browser environment.';
      setErrorMessage(msg);
      setState('error');
      onErrorRef.current?.(msg);
      return;
    }

    const sessionId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `speech-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

    activeSessionIdRef.current = sessionId;
    recognitionCancelledRef.current = false;
    recognitionTranscriptRef.current = '';
    baseDraftRef.current = getDraftRef.current?.() ?? '';
    wroteDraftRef.current = false;
    setLiveText('');
    setErrorMessage(null);

    const recognition = new Ctor();
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.lang = (typeof navigator !== 'undefined' && navigator.language) || 'en-US';
    recognitionRef.current = recognition;

    recognition.onresult = (event) => {
      if (activeSessionIdRef.current !== sessionId || recognitionCancelledRef.current) {
        return;
      }
      const parts: string[] = [];
      for (let i = 0; i < event.results.length; i++) {
        const transcript = event.results[i]?.[0]?.transcript;
        if (transcript) {
          parts.push(transcript);
        }
      }
      const text = parts.join(' ').trim();
      recognitionTranscriptRef.current = text;
      if (mountedRef.current) {
        setLiveText(text);
        if (onDraftChangeRef.current && text) {
          wroteDraftRef.current = true;
          onDraftChangeRef.current(joinDraftWithTranscript(baseDraftRef.current, text));
        }
      }
    };

    recognition.onerror = (event) => {
      if (activeSessionIdRef.current !== sessionId || recognitionCancelledRef.current) {
        return;
      }
      activeSessionIdRef.current = null;
      stopRecognition(true);
      if (wroteDraftRef.current) {
        wroteDraftRef.current = false;
        onDraftChangeRef.current?.(baseDraftRef.current);
      }
      const msg = event.message || event.error || 'Voice dictation failed.';
      if (mountedRef.current) {
        setLiveText('');
        setErrorMessage(msg);
        setState('error');
        onErrorRef.current?.(msg);
      }
    };

    recognition.onend = () => {
      if (activeSessionIdRef.current !== sessionId || recognitionCancelledRef.current) {
        return;
      }
      const transcript = recognitionTranscriptRef.current.trim();
      recognitionRef.current = null;
      activeSessionIdRef.current = null;
      recognitionTranscriptRef.current = '';

      void (async () => {
        if (transcript && !sentSessionsRef.current.has(sessionId)) {
          sentSessionsRef.current.add(sessionId);
          if (autoSendRef.current) {
            if (wroteDraftRef.current) {
              wroteDraftRef.current = false;
              onDraftChangeRef.current?.(baseDraftRef.current);
            }
            await onSendRef.current(transcript);
          } else {
            wroteDraftRef.current = false;
            onDraftChangeRef.current?.(joinDraftWithTranscript(baseDraftRef.current, transcript));
          }
        } else if (wroteDraftRef.current) {
          wroteDraftRef.current = false;
          onDraftChangeRef.current?.(baseDraftRef.current);
        }
        if (mountedRef.current) {
          setLiveText('');
          setErrorMessage(null);
          setState('idle');
        }
      })();
    };

    try {
      recognition.start();
      if (mountedRef.current) {
        setState('recording');
      }
    } catch (err) {
      recognitionRef.current = null;
      activeSessionIdRef.current = null;
      const msg = err instanceof Error ? err.message : String(err);
      if (mountedRef.current) {
        setErrorMessage(msg);
        setState('error');
        onErrorRef.current?.(msg);
      }
    }
  }, [stopRecognition]);

  const start = useCallback(async () => {
    if (stateRef.current === 'recording' || stateRef.current === 'transcribing') {
      return;
    }
    const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
    if (!hasHandyStreamBridge() || !api?.handyStreamStart || !api?.handyStreamChunk || !api?.handyStreamFinalize) {
      startBrowserFallback();
      return;
    }

    const sessionId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `handy-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

    activeSessionIdRef.current = sessionId;
    streamReadyRef.current = false;
    streamFailedRef.current = false;
    pendingChunksRef.current = [];
    nextSeqRef.current = 0;
    speechFramesRef.current = 0;
    hasSpeechRef.current = false;
    lastSpeechAtRef.current = 0;
    recordingStartedAtRef.current = Date.now();
    baseDraftRef.current = getDraftRef.current?.() ?? '';
    wroteDraftRef.current = false;
    setLiveText('');
    setErrorMessage(null);

    if (api.onHandyStreamEvent) {
      streamUnsubscribeRef.current = api.onHandyStreamEvent((event) => {
        if (activeSessionIdRef.current !== sessionId || event.sessionId !== sessionId) {
          return;
        }
        if (event.type === 'partial' && typeof event.text === 'string') {
          if (mountedRef.current) {
            setLiveText(event.text);
            if (onDraftChangeRef.current && event.text.trim()) {
              wroteDraftRef.current = true;
              onDraftChangeRef.current(joinDraftWithTranscript(baseDraftRef.current, event.text));
            }
          }
        } else if (event.type === 'final' && typeof event.text === 'string') {
          if (mountedRef.current) {
            setLiveText(event.text);
            if (onDraftChangeRef.current && event.text.trim()) {
              wroteDraftRef.current = true;
              onDraftChangeRef.current(joinDraftWithTranscript(baseDraftRef.current, event.text));
            }
          }
        } else if (event.type === 'error') {
          failSession(sessionId, event.message || 'Handy live streaming failed.');
        }
      });
    }

    try {
      const [mediaStream, startRes] = await Promise.all([
        navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          },
        }),
        api.handyStreamStart({ sessionId }),
      ]);

      if (!mountedRef.current || activeSessionIdRef.current !== sessionId) {
        for (const track of mediaStream.getTracks()) {
          track.stop();
        }
        void api.handyStreamCancel?.({ sessionId })?.catch(() => {});
        return;
      }

      if (!startRes?.success) {
        for (const track of mediaStream.getTracks()) {
          track.stop();
        }
        failSession(sessionId, startRes?.error || 'Could not start Handy live streaming.');
        return;
      }

      const ctx = new AudioContext();
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      if (!mountedRef.current || activeSessionIdRef.current !== sessionId) {
        void ctx.close().catch(() => {});
        for (const track of mediaStream.getTracks()) {
          track.stop();
        }
        void api.handyStreamCancel?.({ sessionId })?.catch(() => {});
        return;
      }

      streamRef.current = mediaStream;
      audioCtxRef.current = ctx;
      sampleRateRef.current = ctx.sampleRate;
      streamReadyRef.current = true;
      recordingStartedAtRef.current = Date.now();

      for (const buffered of pendingChunksRef.current.splice(0)) {
        void api.handyStreamChunk({ sessionId, seq: buffered.seq, pcm: buffered.pcm })?.catch(() => {});
      }

      const source = ctx.createMediaStreamSource(mediaStream);
      const processor = ctx.createScriptProcessor(BUFFER_SIZE, 1, 1);
      processor.onaudioprocess = (event: AudioProcessingEvent) => {
        if (activeSessionIdRef.current !== sessionId || streamFailedRef.current) {
          return;
        }
        const channel = event.inputBuffer.getChannelData(0);
        const raw = new Float32Array(channel.length);
        raw.set(channel);
        const pcm16k = downsampleTo16k(raw, sampleRateRef.current);
        const seq = nextSeqRef.current++;

        if (streamReadyRef.current) {
          void api.handyStreamChunk?.({ sessionId, seq, pcm: pcm16k })?.catch(() => {});
        } else {
          pendingChunksRef.current.push({ seq, pcm: pcm16k });
        }

        const now = Date.now();
        const rms = computeRms(raw);
        if (rms >= SPEECH_RMS_THRESHOLD) {
          speechFramesRef.current += 1;
          lastSpeechAtRef.current = now;
          if (speechFramesRef.current >= MIN_SPEECH_FRAMES) {
            hasSpeechRef.current = true;
          }
        }

        const elapsed = now - recordingStartedAtRef.current;
        if (!hasSpeechRef.current && elapsed >= PRE_SPEECH_TIMEOUT_MS) {
          cancel();
          return;
        }
        const pausedAfterSpeech = hasSpeechRef.current && now - lastSpeechAtRef.current >= PAUSE_AUTO_FINISH_MS;
        if (pausedAfterSpeech || elapsed >= MAX_RECORDING_MS) {
          if (hasSpeechRef.current) {
            void stopAndSendRef.current();
          } else {
            cancel();
          }
        }
      };
      source.connect(processor);
      processor.connect(ctx.destination);
      sourceRef.current = source;
      processorRef.current = processor;

      setState('recording');
    } catch (err) {
      if (activeSessionIdRef.current !== sessionId) {
        return;
      }
      failSession(sessionId, err instanceof Error ? err.message : String(err));
    }
  }, [cancel, failSession]);

  const stopAndSend = useCallback(async () => {
    const sessionId = activeSessionIdRef.current;
    if (!sessionId || stateRef.current !== 'recording') {
      return;
    }

    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        cancel();
      }
      return;
    }

    const hadSpeech = hasSpeechRef.current;
    speechFramesRef.current = 0;
    hasSpeechRef.current = false;
    lastSpeechAtRef.current = 0;
    recordingStartedAtRef.current = 0;
    stopCaptureNodes();

    if (!hadSpeech && !liveText.trim()) {
      cancel();
      return;
    }

    if (mountedRef.current) {
      setState('transcribing');
    }

    try {
      const res = await window.electronAPI?.handyStreamFinalize?.({ sessionId });

      if (!mountedRef.current || activeSessionIdRef.current !== sessionId) {
        return;
      }

      if (!res?.success || !res.data) {
        throw new Error(res?.error || 'Handy streaming finalization failed.');
      }

      const transcript = res.data.text.trim();
      activeSessionIdRef.current = null;
      cleanupStreamSubscription();

      if (transcript && !sentSessionsRef.current.has(sessionId)) {
        sentSessionsRef.current.add(sessionId);
        if (autoSendRef.current) {
          if (wroteDraftRef.current) {
            wroteDraftRef.current = false;
            onDraftChangeRef.current?.(baseDraftRef.current);
          }
          await onSendRef.current(transcript);
        } else {
          wroteDraftRef.current = false;
          onDraftChangeRef.current?.(joinDraftWithTranscript(baseDraftRef.current, transcript));
        }
      } else if (wroteDraftRef.current) {
        wroteDraftRef.current = false;
        onDraftChangeRef.current?.(baseDraftRef.current);
      }

      if (mountedRef.current) {
        setLiveText('');
        setErrorMessage(null);
        setState('idle');
      }
    } catch (err) {
      if (!mountedRef.current || activeSessionIdRef.current !== sessionId) {
        return;
      }
      failSession(sessionId, err instanceof Error ? err.message : String(err));
    }
  }, [cancel, cleanupStreamSubscription, failSession, liveText, stopCaptureNodes]);

  stopAndSendRef.current = stopAndSend;

  const toggle = useCallback(() => {
    if (stateRef.current === 'recording') {
      void stopAndSend();
    } else if (stateRef.current === 'idle' || stateRef.current === 'error') {
      void start();
    }
  }, [start, stopAndSend]);

  useEffect(() => {
    if (state !== 'recording' && state !== 'transcribing') {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        cancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [state, cancel]);

  useEffect(() => {
    return () => {
      cancel();
    };
  }, [conversationId, cancel]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancel();
    };
  }, [cancel]);

  return {
    state,
    backendMode,
    liveText,
    errorMessage,
    toggle,
    start,
    stopAndSend,
    cancel,
  };
}
