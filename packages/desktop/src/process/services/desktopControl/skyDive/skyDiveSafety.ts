/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  DEFAULT_SKY_DIVE_SETTINGS,
  SKY_DIVE_MAX_CONSECUTIVE_ERRORS,
  SKY_DIVE_MAX_REPEATED_ACTION,
  SKY_DIVE_MAX_STEPS_LIMIT,
  type DesktopOverlayBounds,
  type SkyDiveAction,
  type SkyDiveApprovalMode,
  type SkyDiveRiskLevel,
  type SkyDiveSettings,
  type SkyDiveStopReason,
} from '@/common/desktopControl';
import { isAllowlistedAppName, validateSafeUrl } from '../windowsDriver';

export type SkyDiveSafetyContext = {
  activeWindowTitle?: string;
  activeProcessName?: string;
  overlayBounds?: DesktopOverlayBounds[];
  uiTreeHasPasswordFocus?: boolean;
};

export type SkyDiveRiskAssessment = {
  risk: SkyDiveRiskLevel;
  reason: string;
  summary: string;
  hardBlocked?: boolean;
};

export type RunawayCheckState = {
  stepCount: number;
  startedAt: number;
  consecutiveErrors: number;
  recentFingerprints: string[];
};

export type RunawayCheckResult =
  | { exceeded: false }
  | { exceeded: true; reason: SkyDiveStopReason | 'stuck' | 'consecutive_errors'; message: string };

const SENSITIVE_WINDOW_REGEX =
  /\b(?:1password|bitwarden|keepass|lastpass|dashlane|keeper|proton\s*pass|windows\s*security|user\s*account\s*control|credential\s*manager|registry\s*editor|disk\s*management|bitlocker|device\s*manager|local\s*security\s*policy)\b/i;

const HIGH_RISK_WINDOW_REGEX =
  /\b(?:powershell|command\s*prompt|cmd\.exe|terminal|administrator|bank|billing|checkout|payment|paypal|stripe|wire\s*transfer)\b/i;

const HIGH_RISK_TARGET_REGEX =
  /\b(?:delete|remove|erase|wipe|format|uninstall|destroy|send|submit|publish|post|pay|purchase|checkout|buy\s*now|confirm\s*order|transfer|wire|approve|sign\s*out|log\s*out|shutdown|restart|reset)\b/i;

const HARD_BLOCKED_APPS = new Set([
  'cmd',
  'cmd.exe',
  'powershell',
  'powershell.exe',
  'pwsh',
  'pwsh.exe',
  'wscript',
  'wscript.exe',
  'cscript',
  'cscript.exe',
  'mshta',
  'mshta.exe',
  'regedit',
  'regedit.exe',
  'format',
  'diskpart',
  'shutdown',
]);

function normalizeHotkeyCombo(keys: string[]): string {
  return keys
    .map((k) => {
      const lower = k.trim().toLowerCase();
      if (lower === 'control') return 'ctrl';
      if (
        lower === 'commandorcontrol' ||
        lower === 'meta' ||
        lower === 'lwin' ||
        lower === 'rwin' ||
        lower === 'super'
      ) {
        return 'win';
      }
      if (lower === 'del') return 'delete';
      if (lower === 'escape') return 'esc';
      return lower;
    })
    .toSorted()
    .join('+');
}

const HARD_BLOCKED_HOTKEYS = new Set([
  normalizeHotkeyCombo(['ctrl', 'alt', 'delete']),
  normalizeHotkeyCombo(['win', 'l']),
]);

const ALWAYS_CONFIRM_HOTKEYS = new Set([
  normalizeHotkeyCombo(['win', 'r']),
  normalizeHotkeyCombo(['alt', 'f4']),
  normalizeHotkeyCombo(['win', 'x']),
  normalizeHotkeyCombo(['ctrl', 'shift', 'esc']),
]);

/**
 * Strip all parenthetical, square-bracket, and curly-brace content for TTS compliance.
 */
export function sanitizeSpokenNarration(raw: string, maxLength = 160): string {
  if (!raw) return '';
  let text = raw;
  // Iteratively strip bracketed segments to handle shallow nesting
  for (let pass = 0; pass < 3; pass++) {
    const next = text
      .replace(/\([^()]*\)/g, ' ')
      .replace(/\[[^[\]]*\]/g, ' ')
      .replace(/\{[^{}]*\}/g, ' ');
    if (next === text) break;
    text = next;
  }
  text = text
    .replace(/[()[\]{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (text.length <= maxLength) {
    return text;
  }
  const sliced = text.slice(0, maxLength);
  const lastSpace = sliced.lastIndexOf(' ');
  return (lastSpace > 40 ? sliced.slice(0, lastSpace) : sliced).trim();
}

export function isPointInsideBounds(x: number, y: number, bounds: DesktopOverlayBounds): boolean {
  return x >= bounds.x && x <= bounds.x + bounds.width && y >= bounds.y && y <= bounds.y + bounds.height;
}

export function actionHitsOverlay(action: SkyDiveAction, overlayBounds?: DesktopOverlayBounds[]): boolean {
  if (!overlayBounds || overlayBounds.length === 0) return false;
  switch (action.type) {
    case 'click':
    case 'move':
      return overlayBounds.some((b) => isPointInsideBounds(action.x, action.y, b));
    case 'drag':
      return overlayBounds.some(
        (b) => isPointInsideBounds(action.fromX, action.fromY, b) || isPointInsideBounds(action.toX, action.toY, b)
      );
    case 'scroll':
      if (action.x !== undefined && action.y !== undefined) {
        return overlayBounds.some((b) => isPointInsideBounds(action.x as number, action.y as number, b));
      }
      return false;
    default:
      return false;
  }
}

export function summarizeSkyDiveAction(action: SkyDiveAction): string {
  switch (action.type) {
    case 'click': {
      const btn = action.button ?? 'left';
      const count = action.clickCount ?? 1;
      const prefix =
        count === 2 ? 'Double-click' : count === 3 ? 'Triple-click' : `${btn === 'right' ? 'Right-click' : 'Click'}`;
      return action.targetLabel ? `${prefix} ${action.targetLabel}` : `${prefix} at ${action.x}, ${action.y}`;
    }
    case 'move':
      return action.targetLabel ? `Move pointer to ${action.targetLabel}` : `Move pointer to ${action.x}, ${action.y}`;
    case 'drag':
      return `Drag from ${action.fromX}, ${action.fromY} to ${action.toX}, ${action.toY}`;
    case 'type': {
      const preview = action.text.length > 36 ? `${action.text.slice(0, 36)}...` : action.text;
      return `Type "${preview}"${action.pressEnter ? ' and press Enter' : ''}`;
    }
    case 'hotkey':
      return `Press ${action.keys.join(' + ')}`;
    case 'scroll':
      return action.deltaY >= 0 ? 'Scroll up' : 'Scroll down';
    case 'focus_window':
      return `Focus window ${action.title ?? action.hwnd ?? String(action.pid ?? '')}`.trim();
    case 'launch_app':
      return `Launch ${action.appName}`;
    case 'open_url':
      return `Open ${action.url}`;
    case 'wait':
      return action.reason ? `Wait: ${action.reason}` : `Wait ${action.ms}ms`;
    case 'ask_user':
      return `Ask user: ${action.question}`;
    case 'done':
      return action.summary;
  }
}

/**
 * Classify a Sky Dive action into one of 4 safety tiers with explicit guardrails.
 */
export function classifyActionRisk(action: SkyDiveAction, context: SkyDiveSafetyContext = {}): SkyDiveRiskAssessment {
  const summary = summarizeSkyDiveAction(action);

  // 1. Non-mutating / terminal actions
  if (action.type === 'wait' || action.type === 'ask_user' || action.type === 'done') {
    return { risk: 'safe_observe', reason: 'Non-mutating control action.', summary };
  }

  // 2. Hard-block clicks/moves/drags overlapping the floating mini-bot windows
  if (actionHitsOverlay(action, context.overlayBounds)) {
    return {
      risk: 'blocked',
      hardBlocked: true,
      reason: 'Target coordinates overlap the floating mini-bot overlay.',
      summary,
    };
  }

  // 3. URL protocol validation
  if (action.type === 'open_url') {
    try {
      validateSafeUrl(action.url);
      return { risk: 'low_risk_act', reason: 'Opening validated HTTP/HTTPS URL.', summary };
    } catch (err) {
      return {
        risk: 'blocked',
        hardBlocked: true,
        reason: err instanceof Error ? err.message : 'Invalid or disallowed URL protocol.',
        summary,
      };
    }
  }

  // 4. App launching safety
  if (action.type === 'launch_app') {
    const normalized = action.appName.trim().toLowerCase();
    if (!normalized || HARD_BLOCKED_APPS.has(normalized) || /[;&|`$<>]/.test(normalized)) {
      return {
        risk: 'blocked',
        hardBlocked: true,
        reason: `Launching "${action.appName}" is blocked to prevent arbitrary shell or system execution.`,
        summary,
      };
    }
    if (isAllowlistedAppName(action.appName)) {
      return { risk: 'low_risk_act', reason: 'Allowlisted desktop application.', summary };
    }
    return {
      risk: 'high_risk_act',
      reason: 'Launching a non-allowlisted Start Menu application requires confirmation.',
      summary,
    };
  }

  // 5. System & destructive hotkey checks
  if (action.type === 'hotkey') {
    const combo = normalizeHotkeyCombo(action.keys);
    if (HARD_BLOCKED_HOTKEYS.has(combo)) {
      return {
        risk: 'blocked',
        hardBlocked: true,
        reason: `System shortcut "${action.keys.join('+')}" is hard-blocked.`,
        summary,
      };
    }
    if (ALWAYS_CONFIRM_HOTKEYS.has(combo)) {
      return {
        risk: 'blocked',
        hardBlocked: false,
        reason: `Privileged or window-closing shortcut "${action.keys.join('+')}" requires explicit approval.`,
        summary,
      };
    }
    return { risk: 'high_risk_act', reason: 'Keyboard shortcut execution.', summary };
  }

  // 6. Sensitive credential / UAC / password context checks
  const windowLabel = `${context.activeWindowTitle ?? ''} ${context.activeProcessName ?? ''}`.trim();
  if (context.uiTreeHasPasswordFocus && (action.type === 'type' || action.type === 'click')) {
    return {
      risk: 'blocked',
      hardBlocked: false,
      reason: 'Active focus appears to be a password or credential field.',
      summary,
    };
  }
  if (windowLabel && SENSITIVE_WINDOW_REGEX.test(windowLabel)) {
    return {
      risk: 'blocked',
      hardBlocked: false,
      reason: `Active window "${context.activeWindowTitle ?? context.activeProcessName}" is a protected security or credential surface.`,
      summary,
    };
  }

  // 7. Drag is high risk (file moves, window/data manipulation)
  if (action.type === 'drag') {
    return { risk: 'high_risk_act', reason: 'Drag-and-drop operation can modify files or layout.', summary };
  }

  // 8. Click / Type high-risk heuristics (submit, delete, payment, admin/terminal windows)
  if (action.type === 'click' || action.type === 'type') {
    if (windowLabel && HIGH_RISK_WINDOW_REGEX.test(windowLabel)) {
      return {
        risk: 'high_risk_act',
        reason: `Interacting with high-risk window "${context.activeWindowTitle ?? context.activeProcessName}".`,
        summary,
      };
    }
    const targetText = action.targetLabel ?? '';
    if (targetText && HIGH_RISK_TARGET_REGEX.test(targetText)) {
      return {
        risk: 'high_risk_act',
        reason: `Action targets a state-committing or destructive control (${targetText.trim()}).`,
        summary,
      };
    }
    return { risk: 'low_risk_act', reason: 'Standard GUI interaction.', summary };
  }

  // 9. Low-risk navigation actions (move, scroll, focus_window)
  return { risk: 'low_risk_act', reason: 'Standard pointer or window navigation.', summary };
}

/**
 * Determine whether an action requires interactive user confirmation under the active approval mode.
 */
export function shouldRequireApproval(
  risk: SkyDiveRiskLevel,
  approvalMode: SkyDiveApprovalMode,
  sessionLowRiskApproved = false
): boolean {
  if (risk === 'safe_observe') return false;
  if (risk === 'blocked') return true;
  if (approvalMode === 'always_ask') {
    return !(risk === 'low_risk_act' && sessionLowRiskApproved);
  }
  if (approvalMode === 'smart_guard') {
    return risk === 'high_risk_act';
  }
  // autonomous mode still enforces 'blocked' (handled above)
  return false;
}

/**
 * Canonical action fingerprint with coarse coordinate bucketing (12px) for stuck-loop detection.
 */
export function actionFingerprint(action: SkyDiveAction): string {
  const bucket = (n: number): number => Math.round(n / 12) * 12;
  switch (action.type) {
    case 'click':
      return `click:${bucket(action.x)},${bucket(action.y)}:${action.button ?? 'left'}:${action.clickCount ?? 1}`;
    case 'move':
      return `move:${bucket(action.x)},${bucket(action.y)}`;
    case 'drag':
      return `drag:${bucket(action.fromX)},${bucket(action.fromY)}->${bucket(action.toX)},${bucket(action.toY)}`;
    case 'type':
      return `type:${action.text}:${Boolean(action.pressEnter)}`;
    case 'hotkey':
      return `hotkey:${normalizeHotkeyCombo(action.keys)}`;
    case 'scroll':
      return `scroll:${action.x !== undefined ? bucket(action.x) : '_'}:${action.y !== undefined ? bucket(action.y) : '_'}:${Math.sign(action.deltaX ?? 0)}:${Math.sign(action.deltaY)}`;
    case 'focus_window':
      return `focus:${(action.title ?? '').toLowerCase()}:${action.hwnd ?? ''}:${action.pid ?? ''}`;
    case 'launch_app':
      return `launch:${action.appName.trim().toLowerCase()}`;
    case 'open_url':
      return `url:${action.url.trim().toLowerCase()}`;
    case 'wait':
      return `wait:${action.ms}`;
    case 'ask_user':
      return `ask:${action.question.trim().toLowerCase()}`;
    case 'done':
      return `done:${action.summary.trim().toLowerCase()}`;
  }
}

export function checkRunawayLimits(
  state: RunawayCheckState,
  settings: Pick<SkyDiveSettings, 'maxSteps' | 'maxDurationMs'>,
  now = Date.now()
): RunawayCheckResult {
  const maxSteps = Math.max(1, Math.min(SKY_DIVE_MAX_STEPS_LIMIT, Math.round(settings.maxSteps)));
  if (state.stepCount >= maxSteps) {
    return {
      exceeded: true,
      reason: 'max_steps',
      message: `Reached maximum step limit of ${maxSteps} steps.`,
    };
  }
  if (now - state.startedAt >= settings.maxDurationMs) {
    return {
      exceeded: true,
      reason: 'timeout',
      message: `Session exceeded maximum duration of ${Math.round(settings.maxDurationMs / 1000)} seconds.`,
    };
  }
  if (state.consecutiveErrors >= SKY_DIVE_MAX_CONSECUTIVE_ERRORS) {
    return {
      exceeded: true,
      reason: 'consecutive_errors',
      message: `Stopped after ${state.consecutiveErrors} consecutive action errors.`,
    };
  }
  if (state.recentFingerprints.length >= SKY_DIVE_MAX_REPEATED_ACTION) {
    const tail = state.recentFingerprints.slice(-SKY_DIVE_MAX_REPEATED_ACTION);
    if (tail.every((fp) => fp === tail[0])) {
      return {
        exceeded: true,
        reason: 'stuck',
        message: 'Detected repeated identical actions with no progress.',
      };
    }
  }
  return { exceeded: false };
}

export function mergeSkyDiveSettings(current: SkyDiveSettings, patch: Partial<SkyDiveSettings>): SkyDiveSettings {
  const validModes = new Set<SkyDiveApprovalMode>(['always_ask', 'smart_guard', 'autonomous']);
  const approvalMode =
    patch.approvalMode && validModes.has(patch.approvalMode) ? patch.approvalMode : current.approvalMode;
  const maxStepsRaw =
    typeof patch.maxSteps === 'number' && Number.isFinite(patch.maxSteps) ? patch.maxSteps : current.maxSteps;
  const maxDurationRaw =
    typeof patch.maxDurationMs === 'number' && Number.isFinite(patch.maxDurationMs)
      ? patch.maxDurationMs
      : current.maxDurationMs;
  const screenshotMaxWidthRaw =
    typeof patch.screenshotMaxWidth === 'number' && Number.isFinite(patch.screenshotMaxWidth)
      ? patch.screenshotMaxWidth
      : current.screenshotMaxWidth;
  const displayIndexRaw =
    typeof patch.displayIndex === 'number' && Number.isFinite(patch.displayIndex)
      ? patch.displayIndex
      : current.displayIndex;

  return {
    approvalMode,
    visionModel:
      typeof patch.visionModel === 'string' && patch.visionModel.trim()
        ? patch.visionModel.trim()
        : current.visionModel || DEFAULT_SKY_DIVE_SETTINGS.visionModel,
    maxSteps: Math.max(1, Math.min(SKY_DIVE_MAX_STEPS_LIMIT, Math.round(maxStepsRaw))),
    maxDurationMs: Math.max(10_000, Math.min(600_000, Math.round(maxDurationRaw))),
    humanCursorGlide: typeof patch.humanCursorGlide === 'boolean' ? patch.humanCursorGlide : current.humanCursorGlide,
    detectUserTakeover:
      typeof patch.detectUserTakeover === 'boolean' ? patch.detectUserTakeover : current.detectUserTakeover,
    speakStepNarration:
      typeof patch.speakStepNarration === 'boolean' ? patch.speakStepNarration : current.speakStepNarration,
    shortcutEnabled: typeof patch.shortcutEnabled === 'boolean' ? patch.shortcutEnabled : current.shortcutEnabled,
    autoCompact: typeof patch.autoCompact === 'boolean' ? patch.autoCompact : current.autoCompact,
    summonHotkey: typeof patch.summonHotkey === 'string' ? patch.summonHotkey.trim() : current.summonHotkey,
    displayIndex: Math.max(0, Math.round(displayIndexRaw)),
    includeUiTree: typeof patch.includeUiTree === 'boolean' ? patch.includeUiTree : current.includeUiTree,
    screenshotMaxWidth: Math.max(640, Math.min(1920, Math.round(screenshotMaxWidthRaw))),
  };
}
