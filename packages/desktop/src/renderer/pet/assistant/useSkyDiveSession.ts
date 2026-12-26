/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  DEFAULT_SKY_DIVE_SETTINGS,
  type SkyDiveApprovalDecision,
  type SkyDiveCapabilities,
  type SkyDivePhase,
  type SkyDiveSessionSnapshot,
  type SkyDiveSettings,
  type SkyDiveStepRecord,
  type SkyDiveStopReason,
  type SkyDiveStreamEvent,
  type SkyDiveVisionModelOption,
} from '@/common/desktopControl';
import { useDesktopControlStatus } from '@/renderer/components/desktopControl/useDesktopControlStatus';
import { kokoroTtsService } from '@/renderer/services/voice/KokoroTtsService';
import { getLiveMicAudioLevel } from '@/renderer/services/voice/WebAudioVad';
import { useJarvisVoice } from '@renderer/hooks/system/useJarvisVoice';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const ACTIVE_PHASES: ReadonlySet<SkyDivePhase> = new Set([
  'observing',
  'planning',
  'awaiting_approval',
  'acting',
  'verifying',
]);

const STOP_VOICE_CMD = /^(?:stop|cancel|abort|freeze|ruko|halt|band\s+karo|रुक[ोओ]|रोक[ोओ])[\p{P}\s]*$/iu;
const APPROVE_SESSION_VOICE_CMD =
  /^(?:allow\s+always|approve\s+always|always\s+allow|allow\s+session|allow\s+low[\s-]?risk)[\p{P}\s]*$/iu;
const APPROVE_ONCE_VOICE_CMD = /^(?:approve|allow|yes|go\s+ahead|confirm|proceed|ok(?:ay)?|haan|हाँ)[\p{P}\s]*$/iu;
const DENY_VOICE_CMD = /^(?:deny|reject|decline|no|don'?t|refuse|nahi|नहीं)[\p{P}\s]*$/iu;

type UseSkyDiveSessionOptions = {
  active: boolean;
  initialListening?: boolean;
  armListenSignal?: number;
  onActivityChange?: (state: { isRunning: boolean; needsAttention: boolean; isBusy: boolean }) => void;
};

function upsertStep(steps: SkyDiveStepRecord[], next: SkyDiveStepRecord): SkyDiveStepRecord[] {
  const index = steps.findIndex((item) => item.stepIndex === next.stepIndex);
  if (index < 0) return [...steps, next];
  const copy = [...steps];
  copy[index] = { ...copy[index], ...next };
  return copy;
}

function reduceSkyDiveEvent(
  prev: SkyDiveSessionSnapshot | null,
  event: SkyDiveStreamEvent
): SkyDiveSessionSnapshot | null {
  switch (event.type) {
    case 'session_started':
    case 'completed':
    case 'failed':
    case 'aborted':
      return event.session;
    case 'phase_changed':
      if (!prev || prev.sessionId !== event.sessionId) return prev;
      return { ...prev, phase: event.phase };
    case 'observation_captured':
      if (!prev || prev.sessionId !== event.sessionId) return prev;
      if (!event.thumbnailBase64) return prev;
      return {
        ...prev,
        steps: prev.steps.map((step) =>
          step.stepIndex === event.stepIndex ? { ...step, thumbnailBase64: event.thumbnailBase64 } : step
        ),
      };
    case 'plan_ready':
    case 'action_completed':
      if (!prev || prev.sessionId !== event.sessionId) return prev;
      return {
        ...prev,
        stepCount: Math.max(prev.stepCount, event.step.stepIndex),
        steps: upsertStep(prev.steps, event.step),
      };
    case 'action_started':
      if (!prev || prev.sessionId !== event.sessionId) return prev;
      return {
        ...prev,
        phase: 'acting',
        steps: prev.steps.map((step) => (step.stepIndex === event.stepIndex ? { ...step, status: 'running' } : step)),
      };
    case 'approval_requested':
      if (!prev || prev.sessionId !== event.sessionId) return prev;
      return {
        ...prev,
        phase: 'awaiting_approval',
        pendingApproval: event.approval,
      };
    case 'approval_resolved':
      if (!prev || prev.sessionId !== event.sessionId) return prev;
      return {
        ...prev,
        pendingApproval: prev.pendingApproval?.approvalId === event.approvalId ? null : prev.pendingApproval,
      };
    case 'paused':
      if (!prev || prev.sessionId !== event.sessionId) return prev;
      return {
        ...prev,
        phase: 'paused',
      };
    case 'narration':
    default:
      return prev;
  }
}

export function useSkyDiveSession({
  active,
  initialListening = false,
  armListenSignal = 0,
  onActivityChange,
}: UseSkyDiveSessionOptions) {
  const desktopControl = useDesktopControlStatus();
  const [capabilities, setCapabilities] = useState<SkyDiveCapabilities | null>(null);
  const [settings, setSettings] = useState<SkyDiveSettings>(DEFAULT_SKY_DIVE_SETTINGS);
  const [visionModels, setVisionModels] = useState<SkyDiveVisionModelOption[]>([]);
  const [session, setSession] = useState<SkyDiveSessionSnapshot | null>(null);
  const [pausedQuestion, setPausedQuestion] = useState<string | null>(null);
  const [lastThumbnail, setLastThumbnail] = useState<string | null>(null);
  const [listening, setListening] = useState<boolean>(initialListening);
  const [liveTranscript, setLiveTranscript] = useState<string>('');
  const [draft, setDraft] = useState<string>('');
  const [cancelAutoSendSignal, setCancelAutoSendSignal] = useState<number>(0);
  const [micLevel, setMicLevel] = useState<number>(0);
  const [error, setError] = useState<string | null>(null);

  const sessionRef = useRef<SkyDiveSessionSnapshot | null>(session);
  sessionRef.current = session;
  const settingsRef = useRef<SkyDiveSettings>(settings);
  settingsRef.current = settings;
  const voiceSettingsRef = useRef({
    kokoroVoice: 'bm_george',
    kokoroDtype: 'q8' as 'q8' | 'q4' | 'fp32',
    localComputePreference: 'cpu' as 'auto' | 'gpu' | 'cpu',
    ttsEngine: 'edge' as 'edge' | 'kokoro',
    edgeVoice: 'en-US-AndrewMultilingualNeural',
  });
  const lastPetStateRef = useRef<string>('');
  const lastArmSignalRef = useRef<number>(armListenSignal);

  const refreshSkyDive = useCallback(async () => {
    const api = window.electronAPI;
    if (!api) return;
    const [capsRes, settingsRes, sessionRes, modelsRes] = await Promise.all([
      api.skyDiveGetCapabilities?.().catch((): null => null),
      api.skyDiveGetSettings?.().catch((): null => null),
      api.skyDiveGetSession?.().catch((): null => null),
      api.skyDiveListVisionModels?.().catch((): null => null),
    ]);
    if (capsRes?.success && capsRes.data) setCapabilities(capsRes.data);
    if (settingsRes?.success && settingsRes.data) setSettings(settingsRes.data);
    if (sessionRes?.success) setSession(sessionRes.data ?? null);
    if (modelsRes?.success && Array.isArray(modelsRes.data)) setVisionModels(modelsRes.data);
  }, []);

  useEffect(() => {
    void refreshSkyDive();
  }, [refreshSkyDive]);

  // Arm listening whenever parent triggers a summon/open-mode signal
  useEffect(() => {
    if (armListenSignal !== lastArmSignalRef.current) {
      lastArmSignalRef.current = armListenSignal;
      setListening(true);
    }
  }, [armListenSignal]);

  // Stop listening when the mini-bot is minimized and stop narration TTS on unmount
  useEffect(() => {
    const unsub = window.electronAPI?.onPetMinimized?.(() => {
      setListening(false);
    });
    return () => {
      unsub?.();
      kokoroTtsService.stop();
    };
  }, []);

  const speakNarration = useCallback((text: string) => {
    const trimmed = text.trim();
    if (!trimmed || !settingsRef.current.speakStepNarration) return;
    const vs = voiceSettingsRef.current;
    kokoroTtsService.enqueue(
      trimmed,
      vs.kokoroVoice,
      vs.kokoroDtype,
      vs.localComputePreference,
      vs.ttsEngine,
      vs.edgeVoice
    );
  }, []);

  // Subscribe to Sky Dive streaming events
  useEffect(() => {
    const unsubEvent = window.electronAPI?.onSkyDiveEvent?.((event: SkyDiveStreamEvent) => {
      setSession((prev) => reduceSkyDiveEvent(prev, event));
      if (event.type === 'session_started') {
        setError(null);
        setPausedQuestion(null);
        setLastThumbnail(null);
      } else if (event.type === 'observation_captured' && event.thumbnailBase64) {
        setLastThumbnail(event.thumbnailBase64);
      } else if (event.type === 'paused') {
        setPausedQuestion(event.question || event.reason);
      } else if (event.type === 'phase_changed' && event.phase !== 'paused') {
        setPausedQuestion(null);
      } else if (event.type === 'narration') {
        speakNarration(event.spokenText);
      } else if (event.type === 'completed') {
        setPausedQuestion(null);
        if (event.spokenSummary) speakNarration(event.spokenSummary);
      } else if (event.type === 'failed') {
        setPausedQuestion(null);
        setError(event.error);
      } else if (event.type === 'aborted') {
        setPausedQuestion(null);
      }
    });

    const unsubHotkey = window.electronAPI?.onSkyDiveHotkeyTriggered?.((evt) => {
      if (evt.action === 'summon_voice') {
        setListening(true);
      } else if (evt.action === 'emergency_stop') {
        setListening(false);
        kokoroTtsService.stop();
      }
    });

    return () => {
      unsubEvent?.();
      unsubHotkey?.();
    };
  }, [speakNarration]);

  const startSession = useCallback(async (goal: string, inputSource: 'voice' | 'text' = 'text') => {
    const trimmed = goal.trim();
    if (!trimmed) return false;
    const api = window.electronAPI;
    if (!api?.skyDiveStart) {
      setError('Sky Dive IPC unavailable');
      return false;
    }
    setError(null);
    setPausedQuestion(null);
    const res = await api.skyDiveStart({
      goal: trimmed,
      inputSource,
      approvalMode: settingsRef.current.approvalMode,
      visionModel: settingsRef.current.visionModel,
      maxSteps: settingsRef.current.maxSteps,
    });
    if (!res?.success || !res.data) {
      setError(res?.error || 'Failed to start Sky Dive');
      return false;
    }
    setSession(res.data);
    return true;
  }, []);

  const stopSession = useCallback(async (reason: SkyDiveStopReason = 'user_ipc') => {
    kokoroTtsService.stop();
    const api = window.electronAPI;
    const current = sessionRef.current;
    if (!api?.skyDiveStop) return;
    const res = await api.skyDiveStop({ sessionId: current?.sessionId, reason });
    if (res?.success && res.data !== undefined) {
      setSession(res.data);
    }
  }, []);

  const emergencyStopAll = useCallback(async () => {
    setListening(false);
    kokoroTtsService.stop();
    const current = sessionRef.current;
    await Promise.allSettled([
      window.electronAPI?.skyDiveStop?.({ sessionId: current?.sessionId, reason: 'user_ipc' }),
      desktopControl.status?.enabled && !desktopControl.status.emergencyAborted
        ? desktopControl.emergencyStop()
        : Promise.resolve(null),
    ]);
    await refreshSkyDive();
  }, [desktopControl, refreshSkyDive]);

  const pauseSession = useCallback(async () => {
    const current = sessionRef.current;
    if (!current || !window.electronAPI?.skyDivePause) return;
    const res = await window.electronAPI.skyDivePause({ sessionId: current.sessionId });
    if (res?.success && res.data !== undefined) setSession(res.data);
  }, []);

  const resumeSession = useCallback(async (userGuidance?: string) => {
    const current = sessionRef.current;
    if (!current || !window.electronAPI?.skyDiveResume) return;
    setError(null);
    setPausedQuestion(null);
    const res = await window.electronAPI.skyDiveResume({
      sessionId: current.sessionId,
      userGuidance: userGuidance?.trim() || undefined,
    });
    if (res?.success && res.data !== undefined) {
      setSession(res.data);
    } else if (res && !res.success) {
      setError(res.error || 'Failed to resume Sky Dive');
    }
  }, []);

  const respondApproval = useCallback(async (decision: SkyDiveApprovalDecision['decision']) => {
    const pending = sessionRef.current?.pendingApproval;
    if (!pending || !window.electronAPI?.skyDiveRespondApproval) return;
    const res = await window.electronAPI.skyDiveRespondApproval({
      approvalId: pending.approvalId,
      decision,
    });
    if (res?.success) {
      setSession((prev) =>
        prev && prev.pendingApproval?.approvalId === pending.approvalId ? { ...prev, pendingApproval: null } : prev
      );
    } else if (res && !res.success) {
      setError(res.error || 'Failed to submit approval');
    }
  }, []);

  const updateSettings = useCallback(async (patch: Partial<SkyDiveSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    const res = await window.electronAPI?.skyDiveUpdateSettings?.(patch);
    if (res?.success && res.data) {
      setSettings(res.data);
      return res.data;
    }
    return null;
  }, []);

  const enableDesktopControl = useCallback(async () => {
    const updated = await desktopControl.updateConfig({ enabled: true });
    if (updated) {
      await refreshSkyDive();
    }
    return updated;
  }, [desktopControl, refreshSkyDive]);

  const resumeDesktopControl = useCallback(async () => {
    const updated = await desktopControl.resume();
    if (updated) {
      await refreshSkyDive();
    }
    return updated;
  }, [desktopControl, refreshSkyDive]);

  const handleVoicePrompt = useCallback(
    async (transcript: string): Promise<void | false> => {
      const cleaned = transcript.trim();
      if (!cleaned) return false;
      setLiveTranscript('');

      if (STOP_VOICE_CMD.test(cleaned)) {
        await stopSession('voice_barge_in');
        return;
      }

      const current = sessionRef.current;
      if (current?.pendingApproval) {
        if (APPROVE_SESSION_VOICE_CMD.test(cleaned)) {
          await respondApproval('allow_session_low_risk');
          return;
        }
        if (APPROVE_ONCE_VOICE_CMD.test(cleaned)) {
          await respondApproval('allow_once');
          return;
        }
        if (DENY_VOICE_CMD.test(cleaned)) {
          await respondApproval('deny');
          return;
        }
      }

      if (current?.phase === 'paused') {
        await resumeSession(cleaned);
        return;
      }

      if (current && ACTIVE_PHASES.has(current.phase)) {
        return false;
      }

      await startSession(cleaned, 'voice');
    },
    [respondApproval, resumeSession, startSession, stopSession]
  );

  const handleLiveTranscript = useCallback((text: string | null) => {
    setLiveTranscript(text ?? '');
  }, []);

  const handleCommitTranscript = useCallback((text: string) => {
    setDraft((prev) => (prev.trim() ? `${prev.trim()} ${text}` : text));
  }, []);

  const voice = useJarvisVoice({
    active,
    sessionEnabled: active && listening,
    rawTranscript: true,
    onLiveTranscript: handleLiveTranscript,
    onCommitTranscript: handleCommitTranscript,
    cancelAutoSendSignal,
    onSendPrompt: handleVoicePrompt,
  });

  if (voice.settings) {
    voiceSettingsRef.current = {
      kokoroVoice: voice.settings.kokoroVoice,
      kokoroDtype: voice.settings.kokoroDtype,
      localComputePreference: voice.settings.localComputePreference,
      ttsEngine: voice.settings.ttsEngine ?? 'edge',
      edgeVoice: voice.settings.edgeVoice ?? 'en-US-AndrewMultilingualNeural',
    };
  }

  // Smooth mic RMS sampler for 5-bar waveform meter
  useEffect(() => {
    if (!active || !listening) {
      setMicLevel(0);
      return;
    }
    const timer = window.setInterval(() => {
      setMicLevel(getLiveMicAudioLevel());
    }, 80);
    return () => {
      window.clearInterval(timer);
    };
  }, [active, listening]);

  const isRunning = Boolean(session && ACTIVE_PHASES.has(session.phase));
  const isPaused = session?.phase === 'paused';
  const pendingApproval = session?.pendingApproval ?? null;
  const needsAttention = Boolean(pendingApproval || isPaused);

  useEffect(() => {
    onActivityChange?.({
      isRunning,
      needsAttention,
      isBusy: isRunning || listening,
    });
  }, [isRunning, listening, needsAttention, onActivityChange]);

  // Sync pet sprite state while Sky Dive tab is active
  useEffect(() => {
    if (!active) return;
    let nextState = 'idle';
    if (pendingApproval || isPaused) {
      nextState = 'notification';
    } else if (session?.phase === 'acting' || session?.phase === 'verifying') {
      nextState = 'working';
    } else if (
      session?.phase === 'observing' ||
      session?.phase === 'planning' ||
      voice.voiceState === 'transcribing' ||
      voice.voiceState === 'thinking'
    ) {
      nextState = 'thinking';
    } else if (session?.phase === 'completed') {
      nextState = 'done';
    } else if (session?.phase === 'failed' || session?.phase === 'aborted' || desktopControl.status?.emergencyAborted) {
      nextState = 'error';
    } else if (listening) {
      nextState = 'attention';
    }

    if (nextState !== lastPetStateRef.current) {
      lastPetStateRef.current = nextState;
      window.electronAPI?.setPetState?.(nextState);
    }
  }, [
    active,
    desktopControl.status?.emergencyAborted,
    isPaused,
    listening,
    pendingApproval,
    session?.phase,
    voice.voiceState,
  ]);

  const updateDraft = useCallback((value: string) => {
    setDraft(value);
    setCancelAutoSendSignal((n) => n + 1);
  }, []);

  const submitDraft = useCallback(async () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    setCancelAutoSendSignal((n) => n + 1);
    setDraft('');
    if (sessionRef.current?.phase === 'paused') {
      await resumeSession(trimmed);
      return;
    }
    await startSession(trimmed, 'text');
  }, [draft, resumeSession, startSession]);

  const isDesktopControlEnabled = useMemo(
    () => Boolean(desktopControl.status?.enabled ?? capabilities?.desktopControlEnabled),
    [capabilities?.desktopControlEnabled, desktopControl.status?.enabled]
  );

  const isSupported = useMemo(
    () => desktopControl.status?.supported ?? capabilities?.supported ?? true,
    [capabilities?.supported, desktopControl.status?.supported]
  );

  const emergencyAborted = Boolean(desktopControl.status?.emergencyAborted ?? capabilities?.emergencyAborted);
  const emergencyHotkey =
    desktopControl.status?.emergencyHotkey ?? capabilities?.emergencyHotkey ?? 'CommandOrControl+Shift+X';

  return {
    capabilities,
    desktopControlStatus: desktopControl.status,
    isDesktopControlEnabled,
    isSupported,
    emergencyAborted,
    emergencyHotkey,
    settings,
    visionModels,
    session,
    pausedQuestion,
    lastThumbnail,
    pendingApproval,
    isRunning,
    isPaused,
    needsAttention,
    listening,
    setListening,
    liveTranscript,
    draft,
    updateDraft,
    submitDraft,
    micLevel,
    error: error || voice.errorMessage || null,
    voiceState: voice.voiceState ?? 'idle',
    isUserSpeaking: Boolean(voice.isUserSpeaking),
    isSpeaking: Boolean(voice.isSpeaking),
    autoSendRemainingMs: voice.autoSendRemainingMs ?? null,
    cancelAutoSend: voice.cancelAutoSend,
    stopSpeaking: () => {
      kokoroTtsService.stop();
      voice.stopSpeaking?.();
    },
    startSession,
    stopSession,
    emergencyStopAll,
    pauseSession,
    resumeSession,
    respondApproval,
    updateSettings,
    updateDesktopControlConfig: desktopControl.updateConfig,
    enableDesktopControl,
    resumeDesktopControl,
    refreshSkyDive,
  };
}
