/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { DictateShortcut, VoiceSettings } from '@/common/voice/types';
import { DEFAULT_VOICE_SETTINGS } from '@/common/voice/types';
import type { ManualAudioRecorder } from '@/renderer/services/voice/ManualAudioRecorder';
import { isElectronDesktop } from '@/renderer/utils/platform';
import {
  insertTextIntoFocusedElement,
  isEditableElement,
  triggerEnterSubmit,
} from '@/renderer/utils/voice/insertTextIntoFocusedElement';
import { useCallback, useEffect, useRef, useState } from 'react';

export type HandyDictateState = 'idle' | 'recording' | 'transcribing' | 'error';

function matchesShortcut(event: KeyboardEvent, shortcut: DictateShortcut): boolean {
  const code = event.code;
  const key = event.key.toLowerCase();

  switch (shortcut) {
    case 'Alt+Space':
      return event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && code === 'Space';
    case 'Ctrl+Shift+D':
      return (event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && key === 'd';
    case 'Ctrl+Shift+Space':
    default:
      return (event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && code === 'Space';
  }
}

export function useHandyDictation() {
  const [settings, setSettings] = useState<VoiceSettings>(DEFAULT_VOICE_SETTINGS);
  const [dictateState, setDictateState] = useState<HandyDictateState>('idle');
  const [audioLevel, setAudioLevel] = useState(0);
  const [lastTranscript, setLastTranscript] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lastTargetType, setLastTargetType] = useState<'textarea' | 'input' | 'contenteditable' | 'clipboard' | 'none'>(
    'none'
  );

  const recorderRef = useRef<ManualAudioRecorder | null>(null);
  const dictateStateRef = useRef<HandyDictateState>('idle');
  dictateStateRef.current = dictateState;
  const settingsRef = useRef<VoiceSettings>(settings);
  settingsRef.current = settings;
  const lastFocusedEditableRef = useRef<HTMLElement | null>(null);

  // Track the last focused editable element across the entire app
  useEffect(() => {
    const handleFocusIn = (event: FocusEvent) => {
      const target = event.target as Element | null;
      if (isEditableElement(target)) {
        lastFocusedEditableRef.current = target;
      }
    };
    document.addEventListener('focusin', handleFocusIn, true);
    return () => {
      document.removeEventListener('focusin', handleFocusIn, true);
    };
  }, []);

  // Load persisted voice settings
  useEffect(() => {
    if (!isElectronDesktop() || !window.electronAPI?.voiceGetSettings) {
      return;
    }
    void window.electronAPI.voiceGetSettings().then((res) => {
      if (res?.success && res.data) {
        setSettings(res.data);
      }
    });
  }, []);

  const updateSettings = useCallback(async (patch: Partial<VoiceSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    if (window.electronAPI?.voiceUpdateSettings) {
      const res = await window.electronAPI.voiceUpdateSettings(patch);
      if (res?.success && res.data) {
        setSettings(res.data);
      }
    }
  }, []);

  const startRecording = useCallback(async () => {
    if (dictateStateRef.current === 'recording' || dictateStateRef.current === 'transcribing') {
      return;
    }
    if (!isElectronDesktop() || !window.electronAPI?.voiceTranscribe) {
      setErrorMessage('Local Whisper transcription is only available in the desktop app.');
      setDictateState('error');
      return;
    }

    setErrorMessage(null);
    setAudioLevel(0);

    // Prewarm the local Whisper model while the user speaks to avoid cold-start lag after stop.
    if (settingsRef.current.sttEngine === 'local' && window.electronAPI?.voiceWarmup) {
      void window.electronAPI.voiceWarmup(settingsRef.current.whisperModel);
    }

    try {
      const { ManualAudioRecorder: RecorderClass } = await import('@/renderer/services/voice/ManualAudioRecorder');
      const recorder = new RecorderClass({
        onLevel: (level) => setAudioLevel(level),
      });
      recorderRef.current = recorder;
      await recorder.start();
      setDictateState('recording');
    } catch (err) {
      recorderRef.current = null;
      setErrorMessage(err instanceof Error ? err.message : String(err));
      setDictateState('error');
    }
  }, []);

  const stopAndTranscribe = useCallback(async () => {
    const recorder = recorderRef.current;
    if (!recorder || dictateStateRef.current !== 'recording') {
      return;
    }

    recorderRef.current = null;
    setAudioLevel(0);
    const audio16k = recorder.stop();

    if (audio16k.length < 1600) {
      setDictateState('idle');
      return;
    }

    setDictateState('transcribing');
    try {
      const res = await window.electronAPI?.voiceTranscribe?.({
        audio: audio16k,
        sampleRate: 16000,
        language: settingsRef.current.language,
      });

      if (!res?.success || !res.data) {
        throw new Error(res?.error || 'Transcription failed');
      }

      const transcript = res.data.text.trim();
      if (!transcript) {
        setDictateState('idle');
        return;
      }

      setLastTranscript(transcript);
      const insertResult = await insertTextIntoFocusedElement(transcript, lastFocusedEditableRef.current);
      setLastTargetType(insertResult.targetType);

      if (
        settingsRef.current.dictateAutoSend &&
        insertResult.inserted &&
        insertResult.targetElement &&
        (insertResult.targetType === 'textarea' || insertResult.targetType === 'contenteditable')
      ) {
        triggerEnterSubmit(insertResult.targetElement);
      }

      setDictateState('idle');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
      setDictateState('error');
    }
  }, []);

  const cancelRecording = useCallback(() => {
    if (recorderRef.current) {
      recorderRef.current.cancel();
      recorderRef.current = null;
    }
    setAudioLevel(0);
    setErrorMessage(null);
    setDictateState('idle');
  }, []);

  const toggleRecording = useCallback(() => {
    if (dictateStateRef.current === 'recording') {
      void stopAndTranscribe();
    } else if (dictateStateRef.current === 'idle' || dictateStateRef.current === 'error') {
      void startRecording();
    }
  }, [startRecording, stopAndTranscribe]);

  // In-app keyboard shortcut + Escape to cancel
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.repeat) {
        return;
      }
      if (event.key === 'Escape' && dictateStateRef.current === 'recording') {
        event.preventDefault();
        cancelRecording();
        return;
      }
      if (matchesShortcut(event, settingsRef.current.dictateShortcut)) {
        event.preventDefault();
        event.stopPropagation();
        toggleRecording();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [cancelRecording, toggleRecording]);

  // Electron globalShortcut trigger (when enabled)
  useEffect(() => {
    if (!isElectronDesktop() || !window.electronAPI?.onVoiceDictateTrigger) {
      return;
    }
    return window.electronAPI.onVoiceDictateTrigger(() => {
      toggleRecording();
    });
  }, [toggleRecording]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (recorderRef.current) {
        recorderRef.current.cancel();
        recorderRef.current = null;
      }
    };
  }, []);

  return {
    settings,
    dictateState,
    audioLevel,
    lastTranscript,
    errorMessage,
    lastTargetType,
    toggleRecording,
    cancelRecording,
    updateSettings,
  };
}
