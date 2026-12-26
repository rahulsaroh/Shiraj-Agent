/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SKY_DIVE_SETTINGS,
  DEFAULT_SKY_DIVE_SUMMON_HOTKEY,
  type DesktopOverlayBounds,
} from '@/common/desktopControl';
import {
  actionFingerprint,
  checkRunawayLimits,
  classifyActionRisk,
  mergeSkyDiveSettings,
  sanitizeSpokenNarration,
  shouldRequireApproval,
} from '@process/services/desktopControl/skyDive/skyDiveSafety';

describe('skyDiveSafety', () => {
  const overlayBounds: DesktopOverlayBounds[] = [{ x: 1500, y: 500, width: 398, height: 554 }];

  it('classifies safe_observe actions correctly', () => {
    expect(classifyActionRisk({ type: 'wait', ms: 500 }).risk).toBe('safe_observe');
    expect(classifyActionRisk({ type: 'ask_user', question: 'Which file?' }).risk).toBe('safe_observe');
    expect(classifyActionRisk({ type: 'done', summary: 'Finished' }).risk).toBe('safe_observe');
  });

  it('hard-blocks clicks, moves, drags, and scrolls overlapping the mini-bot overlay', () => {
    const clickHit = classifyActionRisk({ type: 'click', x: 1600, y: 700 }, { overlayBounds });
    expect(clickHit.risk).toBe('blocked');
    expect(clickHit.hardBlocked).toBe(true);

    const dragHit = classifyActionRisk(
      { type: 'drag', fromX: 100, fromY: 100, toX: 1650, toY: 800 },
      { overlayBounds }
    );
    expect(dragHit.risk).toBe('blocked');
    expect(dragHit.hardBlocked).toBe(true);

    const safeClick = classifyActionRisk({ type: 'click', x: 300, y: 300 }, { overlayBounds });
    expect(safeClick.risk).toBe('low_risk_act');
    expect(safeClick.hardBlocked).toBeUndefined();
  });

  it('guards password fields, sensitive windows, and destructive hotkeys', () => {
    const pwType = classifyActionRisk({ type: 'type', text: 'secret' }, { uiTreeHasPasswordFocus: true });
    expect(pwType.risk).toBe('blocked');
    expect(pwType.hardBlocked).toBe(false);

    const uacClick = classifyActionRisk(
      { type: 'click', x: 500, y: 500 },
      { activeWindowTitle: 'User Account Control' }
    );
    expect(uacClick.risk).toBe('blocked');

    const ctrlAltDel = classifyActionRisk({ type: 'hotkey', keys: ['Ctrl', 'Alt', 'Delete'] });
    expect(ctrlAltDel.risk).toBe('blocked');
    expect(ctrlAltDel.hardBlocked).toBe(true);

    const altF4 = classifyActionRisk({ type: 'hotkey', keys: ['Alt', 'F4'] });
    expect(altF4.risk).toBe('blocked');
    expect(altF4.hardBlocked).toBe(false);
  });

  it('classifies high-risk targets, terminal windows, and app/url launches safely', () => {
    expect(classifyActionRisk({ type: 'click', x: 100, y: 100, targetLabel: 'Delete Account' }).risk).toBe(
      'high_risk_act'
    );
    expect(classifyActionRisk({ type: 'type', text: 'ls' }, { activeWindowTitle: 'Windows PowerShell' }).risk).toBe(
      'high_risk_act'
    );

    const allowedApp = classifyActionRisk({ type: 'launch_app', appName: 'Notepad' });
    expect(allowedApp.risk).toBe('low_risk_act');

    const unknownApp = classifyActionRisk({ type: 'launch_app', appName: 'CustomAccountingApp' });
    expect(unknownApp.risk).toBe('high_risk_act');

    const blockedShell = classifyActionRisk({ type: 'launch_app', appName: 'powershell.exe' });
    expect(blockedShell.risk).toBe('blocked');
    expect(blockedShell.hardBlocked).toBe(true);

    expect(classifyActionRisk({ type: 'open_url', url: 'https://example.com' }).risk).toBe('low_risk_act');
    const badUrl = classifyActionRisk({ type: 'open_url', url: 'file:///C:/Windows/System32/cmd.exe' });
    expect(badUrl.risk).toBe('blocked');
    expect(badUrl.hardBlocked).toBe(true);
  });

  it('enforces approval policy across always_ask, smart_guard, and autonomous modes', () => {
    expect(shouldRequireApproval('safe_observe', 'always_ask')).toBe(false);
    expect(shouldRequireApproval('low_risk_act', 'always_ask', false)).toBe(true);
    expect(shouldRequireApproval('low_risk_act', 'always_ask', true)).toBe(false);

    expect(shouldRequireApproval('low_risk_act', 'smart_guard')).toBe(false);
    expect(shouldRequireApproval('high_risk_act', 'smart_guard')).toBe(true);
    expect(shouldRequireApproval('blocked', 'smart_guard')).toBe(true);

    expect(shouldRequireApproval('high_risk_act', 'autonomous')).toBe(false);
    expect(shouldRequireApproval('blocked', 'autonomous')).toBe(true);
  });

  it('sanitizes spoken narration to be strictly bracket-free for TTS', () => {
    expect(sanitizeSpokenNarration('Clicking Submit (at 420, 310) [step 1] {ok}')).toBe('Clicking Submit');
    expect(sanitizeSpokenNarration('Opening Chrome (nested (info)) now [fast]')).toBe('Opening Chrome now');
    expect(sanitizeSpokenNarration('Stray ) bracket [ test } here')).toBe('Stray bracket test here');
  });

  it('detects maxSteps, timeout, consecutive errors, and repeated/stuck actions', () => {
    const settings = { maxSteps: 5, maxDurationMs: 60_000 };
    const start = 1_000_000;

    expect(
      checkRunawayLimits(
        { stepCount: 5, startedAt: start, consecutiveErrors: 0, recentFingerprints: [] },
        settings,
        start + 1000
      )
    ).toMatchObject({ exceeded: true, reason: 'max_steps' });

    expect(
      checkRunawayLimits(
        { stepCount: 2, startedAt: start, consecutiveErrors: 0, recentFingerprints: [] },
        settings,
        start + 61_000
      )
    ).toMatchObject({ exceeded: true, reason: 'timeout' });

    expect(
      checkRunawayLimits(
        { stepCount: 2, startedAt: start, consecutiveErrors: 3, recentFingerprints: [] },
        settings,
        start + 1000
      )
    ).toMatchObject({ exceeded: true, reason: 'consecutive_errors' });

    // Coarse 12px bucketing groups near-identical clicks together as stuck
    const fp1 = actionFingerprint({ type: 'click', x: 500, y: 300 });
    const fp2 = actionFingerprint({ type: 'click', x: 503, y: 298 });
    const fp3 = actionFingerprint({ type: 'click', x: 501, y: 301 });
    expect(fp1).toBe(fp2);
    expect(
      checkRunawayLimits(
        { stepCount: 3, startedAt: start, consecutiveErrors: 0, recentFingerprints: [fp1, fp2, fp3] },
        settings,
        start + 5000
      )
    ).toMatchObject({ exceeded: true, reason: 'stuck' });
  });

  it('merges and clamps SkyDiveSettings including mini-bot shortcut fields', () => {
    expect(DEFAULT_SKY_DIVE_SETTINGS.shortcutEnabled).toBe(true);
    expect(DEFAULT_SKY_DIVE_SETTINGS.autoCompact).toBe(true);
    expect(DEFAULT_SKY_DIVE_SETTINGS.summonHotkey).toBe(DEFAULT_SKY_DIVE_SUMMON_HOTKEY);

    const updated = mergeSkyDiveSettings(DEFAULT_SKY_DIVE_SETTINGS, {
      maxSteps: 999,
      screenshotMaxWidth: 200,
      shortcutEnabled: false,
      autoCompact: false,
      summonHotkey: 'Ctrl+Alt+S',
    });
    expect(updated.maxSteps).toBe(40);
    expect(updated.screenshotMaxWidth).toBe(640);
    expect(updated.shortcutEnabled).toBe(false);
    expect(updated.autoCompact).toBe(false);
    expect(updated.summonHotkey).toBe('Ctrl+Alt+S');
  });
});
