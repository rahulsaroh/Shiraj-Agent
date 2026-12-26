/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  DesktopControlStatus,
  PetOpenModePayload,
  SkyDiveCapabilities,
  SkyDiveSessionSnapshot,
  SkyDiveSettings,
  SkyDiveStreamEvent,
} from '@/common/desktopControl';
import { DEFAULT_SKY_DIVE_SETTINGS } from '@/common/desktopControl';
import PetAssistant from '@renderer/pet/assistant/PetAssistant';

const mocks = vi.hoisted(() => ({
  voiceCalls: [] as Array<Record<string, unknown>>,
  ttsEnqueue: vi.fn(),
  ttsStop: vi.fn(),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    org: {
      getFullBundle: vi.fn().mockResolvedValue({ hierarchy: { departments: [] } }),
      onOrgEvent: vi.fn(() => () => {}),
      runDirective: vi.fn(),
      decideDirectivePermission: vi.fn(),
      cancel: vi.fn(),
    },
    orgTasks: {
      list: vi.fn().mockResolvedValue({ tasks: [], hasMore: false, total: 0 }),
    },
  },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@renderer/hooks/system/useJarvisVoice', () => ({
  useJarvisVoice: (options: Record<string, unknown>) => {
    mocks.voiceCalls.push(options);
    return {
      voiceState: 'idle',
      isUserSpeaking: false,
      isSpeaking: false,
      autoSendRemainingMs: null,
      cancelAutoSend: vi.fn(),
      stopSpeaking: vi.fn(),
      errorMessage: null,
      settings: {
        kokoroVoice: 'bm_george',
        kokoroDtype: 'q8',
        localComputePreference: 'cpu',
        ttsEngine: 'edge',
        edgeVoice: 'en-US-AndrewMultilingualNeural',
      },
    };
  },
}));

vi.mock('@/renderer/services/voice/KokoroTtsService', () => ({
  kokoroTtsService: {
    enqueue: mocks.ttsEnqueue,
    stop: mocks.ttsStop,
  },
}));

vi.mock('@/renderer/services/voice/WebAudioVad', () => ({
  getLiveMicAudioLevel: () => 0.4,
}));

function buildElectronApi(overrides: Partial<Record<string, unknown>> = {}) {
  let skyDiveListener: ((event: SkyDiveStreamEvent) => void) | null = null;
  let openModeListener: ((payload: PetOpenModePayload) => void) | null = null;
  let statusListener: ((status: DesktopControlStatus) => void) | null = null;

  const status: DesktopControlStatus = {
    enabled: true,
    requireConfirmation: true,
    emergencyHotkey: 'CommandOrControl+Shift+X',
    hotkeyRegistered: true,
    emergencyAborted: false,
    supported: true,
    platform: 'win32',
    bridgePort: 45123,
  };

  const capabilities: SkyDiveCapabilities = {
    supported: true,
    platform: 'win32',
    desktopControlEnabled: true,
    emergencyAborted: false,
    emergencyHotkey: 'CommandOrControl+Shift+X',
    emergencyHotkeyRegistered: true,
    summonHotkey: 'Alt+Shift+Space',
    summonHotkeyRegistered: true,
    hasVisionModel: true,
    defaultVisionModel: 'gemini-2.5-flash',
    accessibilityGranted: true,
    screenRecordingGranted: true,
  };

  const settings: SkyDiveSettings = { ...DEFAULT_SKY_DIVE_SETTINGS };

  const api = {
    minimizePet: vi.fn(),
    onPetMinimized: vi.fn(() => () => {}),
    setPetAssistantCompact: vi.fn(),
    setPetState: vi.fn(),
    onPetOpenMode: vi.fn((cb: (payload: PetOpenModePayload) => void) => {
      openModeListener = cb;
      return () => {
        openModeListener = null;
      };
    }),
    desktopControlGetStatus: vi.fn().mockResolvedValue({ success: true, data: status }),
    desktopControlGetAuditLogs: vi.fn().mockResolvedValue({ success: true, data: [] }),
    desktopControlUpdateConfig: vi.fn(async (patch: Partial<DesktopControlStatus>) => {
      Object.assign(status, patch);
      statusListener?.({ ...status });
      return { success: true, data: { ...status } };
    }),
    desktopControlEmergencyStop: vi.fn(async () => {
      status.emergencyAborted = true;
      statusListener?.({ ...status });
      return { success: true, data: { ...status } };
    }),
    desktopControlResume: vi.fn(async () => {
      status.emergencyAborted = false;
      statusListener?.({ ...status });
      return { success: true, data: { ...status } };
    }),
    onDesktopControlStatusChanged: vi.fn((cb: (next: DesktopControlStatus) => void) => {
      statusListener = cb;
      return () => {
        statusListener = null;
      };
    }),
    skyDiveGetCapabilities: vi.fn().mockResolvedValue({ success: true, data: capabilities }),
    skyDiveGetSettings: vi.fn().mockResolvedValue({ success: true, data: settings }),
    skyDiveGetSession: vi.fn().mockResolvedValue({ success: true, data: null }),
    skyDiveListVisionModels: vi.fn().mockResolvedValue({
      success: true,
      data: [{ id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', source: 'gemini_direct' }],
    }),
    skyDiveStart: vi.fn(async ({ goal, inputSource }: { goal: string; inputSource: 'voice' | 'text' }) => {
      const snap: SkyDiveSessionSnapshot = {
        sessionId: 'sess-1',
        goal,
        inputSource,
        phase: 'observing',
        stepCount: 0,
        maxSteps: 15,
        startedAt: Date.now(),
        pendingApproval: null,
        steps: [],
      };
      return { success: true, data: snap };
    }),
    skyDiveStop: vi.fn().mockResolvedValue({
      success: true,
      data: {
        sessionId: 'sess-1',
        goal: 'Open Notepad',
        inputSource: 'text',
        phase: 'aborted',
        stepCount: 1,
        maxSteps: 15,
        startedAt: Date.now(),
        stopReason: 'user_ipc',
        pendingApproval: null,
        steps: [],
      },
    }),
    skyDivePause: vi.fn().mockResolvedValue({ success: true, data: null }),
    skyDiveResume: vi.fn(async (req?: { sessionId?: string }) => ({
      success: true,
      data: {
        sessionId: req?.sessionId ?? 'sess-1',
        goal: 'Open Notepad',
        inputSource: 'text' as const,
        phase: 'observing' as const,
        stepCount: 1,
        maxSteps: 15,
        startedAt: Date.now(),
        pendingApproval: null,
        steps: [],
      },
    })),
    skyDiveRespondApproval: vi.fn().mockResolvedValue({ success: true, data: true }),
    skyDiveUpdateSettings: vi.fn(async (patch: Partial<SkyDiveSettings>) => {
      Object.assign(settings, patch);
      return { success: true, data: { ...settings } };
    }),
    onSkyDiveEvent: vi.fn((cb: (event: SkyDiveStreamEvent) => void) => {
      skyDiveListener = cb;
      return () => {
        skyDiveListener = null;
      };
    }),
    onSkyDiveHotkeyTriggered: vi.fn(() => () => {}),
    ...overrides,
  };

  return {
    api,
    emitSkyDiveEvent: (event: SkyDiveStreamEvent) => {
      act(() => {
        skyDiveListener?.(event);
      });
    },
    emitOpenMode: (payload: PetOpenModePayload) => {
      act(() => {
        openModeListener?.(payload);
      });
    },
  };
}

describe('SkyDivePanel & PetAssistant Sky Dive integration', () => {
  beforeEach(() => {
    mocks.voiceCalls.length = 0;
    mocks.ttsEnqueue.mockReset();
    mocks.ttsStop.mockReset();
    window.history.replaceState({}, '', '/');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('boots directly in Sky Dive mode and arms voice when ?mode=skydive&listen=1 is present', async () => {
    window.history.replaceState({}, '', '/?pet=jarvis&mode=skydive&listen=1');
    const { api } = buildElectronApi();
    vi.stubGlobal('electronAPI', api);

    const view = render(<PetAssistant />);
    expect(await screen.findByTestId('skydive-panel')).toBeTruthy();

    const lastVoiceCall = mocks.voiceCalls.at(-1);
    expect(lastVoiceCall?.sessionEnabled).toBe(true);
    expect(lastVoiceCall?.active).toBe(true);
    expect(api.setPetState).toHaveBeenCalledWith('attention');
    view.unmount();
  });

  it('switches from Teams to Sky Dive via onPetOpenMode and arms listening', async () => {
    const { api, emitOpenMode } = buildElectronApi();
    vi.stubGlobal('electronAPI', api);

    const view = render(<PetAssistant />);
    expect(screen.queryByTestId('skydive-panel')).toBeNull();

    emitOpenMode({ mode: 'skydive', autoListen: true });
    expect(await screen.findByTestId('skydive-panel')).toBeTruthy();

    await waitFor(() => {
      expect(mocks.voiceCalls.at(-1)?.sessionEnabled).toBe(true);
    });
    view.unmount();
  });

  it('starts a command, auto-compacts while running, expands on approval, and handles approval + emergency stop', async () => {
    window.history.replaceState({}, '', '/?pet=jarvis&mode=skydive');
    const { api, emitSkyDiveEvent } = buildElectronApi();
    vi.stubGlobal('electronAPI', api);

    const view = render(<PetAssistant />);
    await screen.findByTestId('skydive-panel');

    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'Open Notepad' } });
    fireEvent.click(screen.getByTestId('skydive-send-button'));

    await waitFor(() => {
      expect(api.skyDiveStart).toHaveBeenCalledWith(
        expect.objectContaining({ goal: 'Open Notepad', inputSource: 'text' })
      );
    });

    // Auto-compact should have triggered once the session started running
    await waitFor(() => {
      expect(api.setPetAssistantCompact).toHaveBeenCalledWith(true);
    });
    expect(screen.getByTestId('skydive-compact-hud')).toBeTruthy();

    // Streaming a step + narration updates state and speaks narration
    emitSkyDiveEvent({
      type: 'plan_ready',
      sessionId: 'sess-1',
      step: {
        stepIndex: 1,
        startedAt: Date.now(),
        thought: 'Launch Notepad',
        narration: 'Opening Notepad now',
        action: { type: 'launch_app', appName: 'notepad' },
        risk: 'low_risk_act',
        status: 'awaiting_approval',
      },
    });
    emitSkyDiveEvent({
      type: 'narration',
      sessionId: 'sess-1',
      stepIndex: 1,
      spokenText: 'Opening Notepad now',
    });
    expect(mocks.ttsEnqueue).toHaveBeenCalledWith(
      'Opening Notepad now',
      'bm_george',
      'q8',
      'cpu',
      'edge',
      'en-US-AndrewMultilingualNeural'
    );

    // Receiving approval_requested auto-expands HUD so user can approve
    emitSkyDiveEvent({
      type: 'approval_requested',
      sessionId: 'sess-1',
      approval: {
        approvalId: 'appr-1',
        sessionId: 'sess-1',
        stepIndex: 1,
        action: { type: 'launch_app', appName: 'notepad' },
        risk: 'high_risk_act',
        summary: 'Launch notepad.exe',
        reason: 'App launch requires approval',
        expiresAt: Date.now() + 60_000,
      },
    });

    await waitFor(() => {
      expect(api.setPetAssistantCompact).toHaveBeenLastCalledWith(false);
    });
    expect(await screen.findByTestId('skydive-approval-card')).toBeTruthy();
    expect(screen.getByTestId('skydive-step-1')).toBeTruthy();

    // Click Allow Once
    fireEvent.click(screen.getByText('pet.skyDive.allowOnce'));
    await waitFor(() => {
      expect(api.skyDiveRespondApproval).toHaveBeenCalledWith({
        approvalId: 'appr-1',
        decision: 'allow_once',
      });
    });

    // Click Emergency Stop
    fireEvent.click(screen.getByTestId('skydive-emergency-stop'));
    await waitFor(() => {
      expect(api.skyDiveStop).toHaveBeenCalledWith({ sessionId: 'sess-1', reason: 'user_ipc' });
      expect(api.desktopControlEmergencyStop).toHaveBeenCalledTimes(1);
    });
    expect(mocks.ttsStop).toHaveBeenCalled();
    view.unmount();
  });

  it('supports voice barge-in stop, paused guidance resume, manual compact toggle, and settings popover', async () => {
    window.history.replaceState({}, '', '/?pet=jarvis&mode=skydive&listen=1');
    const { api, emitSkyDiveEvent } = buildElectronApi();
    vi.stubGlobal('electronAPI', api);

    const view = render(<PetAssistant />);
    await screen.findByTestId('skydive-panel');

    // Manual compact toggle button
    fireEvent.click(screen.getByTestId('pet-compact-toggle'));
    expect(api.setPetAssistantCompact).toHaveBeenCalledWith(true);
    expect(screen.getByTestId('skydive-compact-hud')).toBeTruthy();
    fireEvent.click(screen.getByTestId('pet-compact-toggle'));
    expect(api.setPetAssistantCompact).toHaveBeenLastCalledWith(false);

    // Open settings popover and toggle auto-compact
    fireEvent.click(screen.getByLabelText('pet.skyDive.settingsTitle'));
    const autoCompactSwitch = await screen.findByLabelText('pet.skyDive.autoCompact');
    fireEvent.click(autoCompactSwitch);
    await waitFor(() => {
      expect(api.skyDiveUpdateSettings).toHaveBeenCalledWith({ autoCompact: false });
    });

    // Emit session started + paused event, then submit user guidance
    emitSkyDiveEvent({
      type: 'session_started',
      session: {
        sessionId: 'sess-2',
        goal: 'Fill form',
        inputSource: 'voice',
        phase: 'observing',
        stepCount: 0,
        maxSteps: 15,
        startedAt: Date.now(),
        pendingApproval: null,
        steps: [],
      },
    });
    emitSkyDiveEvent({
      type: 'paused',
      sessionId: 'sess-2',
      reason: 'ask_user',
      question: 'Which email address should I enter?',
    });
    expect(await screen.findByText('Which email address should I enter?')).toBeTruthy();

    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Use work@example.com' } });
    fireEvent.click(screen.getByTestId('skydive-send-button'));
    await waitFor(() => {
      expect(api.skyDiveResume).toHaveBeenCalledWith({
        sessionId: 'sess-2',
        userGuidance: 'Use work@example.com',
      });
    });

    // Voice barge-in ("ruko") triggers skyDiveStop with voice_barge_in
    const onSendPrompt = mocks.voiceCalls.at(-1)?.onSendPrompt as ((text: string) => Promise<void>) | undefined;
    expect(onSendPrompt).toBeTypeOf('function');
    await act(async () => {
      await onSendPrompt?.('ruko');
    });
    expect(api.skyDiveStop).toHaveBeenCalledWith({ sessionId: 'sess-2', reason: 'voice_barge_in' });

    view.unmount();
  });
});
