/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export type SkyDivePhase =
  | 'idle'
  | 'observing'
  | 'planning'
  | 'awaiting_approval'
  | 'acting'
  | 'verifying'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'aborted';

export type SkyDiveApprovalMode = 'always_ask' | 'smart_guard' | 'autonomous';

export type SkyDiveRiskLevel = 'safe_observe' | 'low_risk_act' | 'high_risk_act' | 'blocked';

export type SkyDiveStopReason =
  | 'user_ipc'
  | 'emergency_hotkey'
  | 'user_takeover'
  | 'voice_barge_in'
  | 'max_steps'
  | 'timeout'
  | 'window_closed';

export type SkyDiveAction =
  | {
      type: 'click';
      x: number;
      y: number;
      button?: 'left' | 'right' | 'middle';
      clickCount?: 1 | 2 | 3;
      targetLabel?: string;
    }
  | {
      type: 'move';
      x: number;
      y: number;
      targetLabel?: string;
    }
  | {
      type: 'drag';
      fromX: number;
      fromY: number;
      toX: number;
      toY: number;
      button?: 'left' | 'right' | 'middle';
      durationMs?: number;
    }
  | {
      type: 'type';
      text: string;
      pressEnter?: boolean;
      targetLabel?: string;
    }
  | {
      type: 'hotkey';
      keys: string[];
    }
  | {
      type: 'scroll';
      x?: number;
      y?: number;
      deltaX?: number;
      deltaY: number;
    }
  | {
      type: 'focus_window';
      title?: string;
      hwnd?: string;
      pid?: number;
    }
  | {
      type: 'launch_app';
      appName: string;
      args?: string[];
    }
  | {
      type: 'open_url';
      url: string;
    }
  | {
      type: 'wait';
      ms: number;
      reason?: string;
    }
  | {
      type: 'ask_user';
      question: string;
    }
  | {
      type: 'done';
      summary: string;
    };

export type SkyDiveSettings = {
  approvalMode: SkyDiveApprovalMode;
  visionModel: string;
  maxSteps: number;
  maxDurationMs: number;
  humanCursorGlide: boolean;
  detectUserTakeover: boolean;
  speakStepNarration: boolean;
  shortcutEnabled: boolean;
  autoCompact: boolean;
  summonHotkey: string;
  displayIndex: number;
  includeUiTree: boolean;
  screenshotMaxWidth: number;
};

export const DEFAULT_SKY_DIVE_SUMMON_HOTKEY = 'Alt+Shift+Space';
export const SKY_DIVE_MAX_STEPS_LIMIT = 40;
export const SKY_DIVE_MAX_CONSECUTIVE_ERRORS = 3;
export const SKY_DIVE_MAX_REPEATED_ACTION = 3;
export const SKY_DIVE_USER_TAKEOVER_THRESHOLD_PX = 80;
export const SKY_DIVE_APPROVAL_TIMEOUT_MS = 60_000;

export const DEFAULT_SKY_DIVE_SETTINGS: SkyDiveSettings = {
  approvalMode: 'smart_guard',
  visionModel: 'auto',
  maxSteps: 15,
  maxDurationMs: 120_000,
  humanCursorGlide: true,
  detectUserTakeover: true,
  speakStepNarration: true,
  shortcutEnabled: true,
  autoCompact: true,
  summonHotkey: DEFAULT_SKY_DIVE_SUMMON_HOTKEY,
  displayIndex: 0,
  includeUiTree: true,
  screenshotMaxWidth: 1280,
};

export type SkyDiveStartRequest = {
  goal: string;
  inputSource: 'voice' | 'text';
  displayIndex?: number;
  visionModel?: string;
  approvalMode?: SkyDiveApprovalMode;
  maxSteps?: number;
};

export type SkyDiveStepRecord = {
  stepIndex: number;
  startedAt: number;
  finishedAt?: number;
  thought: string;
  narration: string;
  action: SkyDiveAction;
  risk: SkyDiveRiskLevel;
  status: 'planned' | 'awaiting_approval' | 'running' | 'succeeded' | 'denied' | 'failed' | 'aborted';
  error?: string;
  thumbnailBase64?: string;
};

export type SkyDivePendingApproval = {
  approvalId: string;
  sessionId: string;
  stepIndex: number;
  action: SkyDiveAction;
  risk: SkyDiveRiskLevel;
  summary: string;
  reason: string;
  expiresAt: number;
};

export type SkyDiveApprovalDecision = {
  approvalId: string;
  decision: 'allow_once' | 'allow_session_low_risk' | 'deny';
};

export type SkyDiveSessionSnapshot = {
  sessionId: string;
  goal: string;
  inputSource: 'voice' | 'text';
  phase: SkyDivePhase;
  stepCount: number;
  maxSteps: number;
  startedAt: number;
  endedAt?: number;
  stopReason?: SkyDiveStopReason;
  lastError?: string;
  finalSummary?: string;
  pendingApproval: SkyDivePendingApproval | null;
  steps: SkyDiveStepRecord[];
};

export type SkyDiveCapabilities = {
  supported: boolean;
  platform: string;
  desktopControlEnabled: boolean;
  emergencyAborted: boolean;
  emergencyHotkey: string;
  emergencyHotkeyRegistered: boolean;
  summonHotkey: string;
  summonHotkeyRegistered: boolean;
  hasVisionModel: boolean;
  defaultVisionModel: string | null;
  accessibilityGranted: boolean;
  screenRecordingGranted: boolean;
};

export type SkyDiveVisionModelOption = {
  id: string;
  label: string;
  source: 'gateway_combo' | 'gateway_account' | 'aioncore_provider' | 'gemini_direct';
};

export type SkyDiveStreamEvent =
  | { type: 'session_started'; session: SkyDiveSessionSnapshot }
  | { type: 'phase_changed'; sessionId: string; phase: SkyDivePhase; stepIndex: number; message?: string }
  | {
      type: 'observation_captured';
      sessionId: string;
      stepIndex: number;
      width: number;
      height: number;
      activeWindowTitle?: string;
      thumbnailBase64?: string;
    }
  | { type: 'plan_ready'; sessionId: string; step: SkyDiveStepRecord }
  | { type: 'approval_requested'; sessionId: string; approval: SkyDivePendingApproval }
  | {
      type: 'approval_resolved';
      sessionId: string;
      approvalId: string;
      decision: SkyDiveApprovalDecision['decision'];
    }
  | { type: 'action_started'; sessionId: string; stepIndex: number; action: SkyDiveAction }
  | { type: 'action_completed'; sessionId: string; step: SkyDiveStepRecord }
  | { type: 'narration'; sessionId: string; stepIndex: number; spokenText: string; isFinal?: boolean }
  | { type: 'paused'; sessionId: string; reason: string; question?: string }
  | { type: 'completed'; session: SkyDiveSessionSnapshot; spokenSummary: string }
  | { type: 'failed'; session: SkyDiveSessionSnapshot; error: string }
  | { type: 'aborted'; session: SkyDiveSessionSnapshot; reason: SkyDiveStopReason };

export type SkyDiveHotkeyEvent = {
  action: 'summon_voice' | 'emergency_stop';
  timestamp: number;
};

export type SkyDiveIpcResult<T> = {
  success: boolean;
  data?: T;
  error?: string;
};

export type DesktopOverlayBounds = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type PetAssistantMode = 'skydive' | 'teams';

export type PetOpenModePayload = {
  mode: PetAssistantMode;
  autoListen?: boolean;
};
