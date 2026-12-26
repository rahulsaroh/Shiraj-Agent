/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { app, globalShortcut, systemPreferences } from 'electron';
import {
  DEFAULT_SKY_DIVE_SETTINGS,
  SKY_DIVE_APPROVAL_TIMEOUT_MS,
  type DesktopOverlayBounds,
  type DesktopToolName,
  type DesktopUiElement,
  type DesktopWindowInfo,
  type SkyDiveAction,
  type SkyDiveApprovalDecision,
  type SkyDiveCapabilities,
  type SkyDiveHotkeyEvent,
  type SkyDivePendingApproval,
  type SkyDivePhase,
  type SkyDiveSessionSnapshot,
  type SkyDiveSettings,
  type SkyDiveStartRequest,
  type SkyDiveStepRecord,
  type SkyDiveStopReason,
  type SkyDiveStreamEvent,
  type SkyDiveVisionModelOption,
} from '@/common/desktopControl';
import type { PetState } from '@process/pet/petTypes';
import {
  getDesktopControlService,
  type DesktopControlService,
  type DesktopHotkeyRegistrar,
} from '../DesktopControlService';
import { UserTakeoverError } from '../windowsDriver';
import { SkyDivePlanner, prepareScreenshotForPlanner, type PlannerHistoryFrame } from './skyDivePlanner';
import {
  actionFingerprint,
  checkRunawayLimits,
  classifyActionRisk,
  mergeSkyDiveSettings,
  sanitizeSpokenNarration,
  shouldRequireApproval,
} from './skyDiveSafety';

const SETTINGS_FILE_NAME = 'skydive.config.json';
const VERIFY_SETTLE_DELAY_MS = 280;

type PendingApprovalWaiter = {
  approval: SkyDivePendingApproval;
  resolve: (decision: SkyDiveApprovalDecision['decision']) => void;
  timer: ReturnType<typeof setTimeout>;
};

type PauseWaiter = {
  resolve: (guidance?: string) => void;
  reject: (err: Error) => void;
};

export type SkyDiveLoopServiceDeps = {
  desktopControl?: DesktopControlService;
  planner?: SkyDivePlanner;
  hotkeyRegistrar?: DesktopHotkeyRegistrar;
  setPetState?: (state: PetState) => void;
  getOverlayBounds?: () => DesktopOverlayBounds[];
  configPath?: string;
  approvalTimeoutMs?: number;
  verifyDelayMs?: number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
};

const defaultHotkeyRegistrar: DesktopHotkeyRegistrar = {
  register: (accelerator, callback) => {
    try {
      if (typeof app?.isReady === 'function' && !app.isReady()) {
        return false;
      }
      return globalShortcut.register(accelerator, callback);
    } catch {
      return false;
    }
  },
  unregister: (accelerator) => {
    try {
      globalShortcut.unregister(accelerator);
    } catch {
      // Ignore during shutdown/tests
    }
  },
};

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      const err = new Error('Aborted');
      err.name = 'AbortError';
      reject(err);
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      const err = new Error('Aborted');
      err.name = 'AbortError';
      reject(err);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function uiTreeHasPasswordNode(node: DesktopUiElement | null | undefined): boolean {
  if (!node) return false;
  if (node.value === '[REDACTED]') return true;
  if (node.children) {
    for (const child of node.children) {
      if (uiTreeHasPasswordNode(child)) return true;
    }
  }
  return false;
}

function mapActionToAuditTool(action: SkyDiveAction): DesktopToolName {
  switch (action.type) {
    case 'click':
      return 'desktop_click';
    case 'move':
      return 'desktop_move';
    case 'drag':
      return 'desktop_drag';
    case 'type':
      return 'desktop_type';
    case 'hotkey':
      return 'desktop_hotkey';
    case 'scroll':
      return 'desktop_scroll';
    case 'focus_window':
      return 'desktop_focus_window';
    default:
      return 'desktop_screenshot';
  }
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

export class SkyDiveLoopService extends EventEmitter {
  private readonly desktopControl: DesktopControlService;
  private readonly planner: SkyDivePlanner;
  private readonly hotkeyRegistrar: DesktopHotkeyRegistrar;
  private readonly setPetState: (state: PetState) => void;
  private readonly getOverlayBounds: () => DesktopOverlayBounds[];
  private readonly configPath: string;
  private readonly approvalTimeoutMs: number;
  private readonly verifyDelayMs: number;
  private readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;

  private settings: SkyDiveSettings;
  private summonHotkeyRegistered = false;
  private registeredSummonHotkey: string | null = null;

  private activeSession: SkyDiveSessionSnapshot | null = null;
  private activeAbortController: AbortController | null = null;
  private activeStopReason: SkyDiveStopReason | null = null;
  private sessionLowRiskApproved = false;
  private pendingApprovalWaiter: PendingApprovalWaiter | null = null;
  private pauseRequested = false;
  private pauseWaiter: PauseWaiter | null = null;
  private pendingGuidance: string | undefined;
  private unsubscribeEmergency: (() => void) | null = null;

  constructor(deps?: SkyDiveLoopServiceDeps) {
    super();
    this.desktopControl = deps?.desktopControl ?? getDesktopControlService();
    this.planner = deps?.planner ?? new SkyDivePlanner();
    this.hotkeyRegistrar = deps?.hotkeyRegistrar ?? defaultHotkeyRegistrar;
    this.setPetState = deps?.setPetState ?? (() => {});
    this.getOverlayBounds = deps?.getOverlayBounds ?? (() => []);
    this.configPath = deps?.configPath ?? this.resolveConfigPath();
    this.approvalTimeoutMs = deps?.approvalTimeoutMs ?? SKY_DIVE_APPROVAL_TIMEOUT_MS;
    this.verifyDelayMs = deps?.verifyDelayMs ?? VERIFY_SETTLE_DELAY_MS;
    this.sleep = deps?.sleep ?? abortableSleep;

    this.settings = this.loadSettings();

    this.unsubscribeEmergency = this.desktopControl.onEmergencyStop((event) => {
      const reason: SkyDiveStopReason = event.source === 'hotkey' ? 'emergency_hotkey' : 'user_ipc';
      if (event.source === 'hotkey') {
        const payload: SkyDiveHotkeyEvent = { action: 'emergency_stop', timestamp: Date.now() };
        this.emit('hotkeyTriggered', payload);
      }
      if (this.activeSession && this.isSessionRunning(this.activeSession.phase)) {
        this.abortActiveSession(reason);
      }
    });
  }

  private resolveConfigPath(): string {
    try {
      if (app && typeof app.getPath === 'function') {
        return path.join(app.getPath('userData'), SETTINGS_FILE_NAME);
      }
    } catch {
      // Unit tests without Electron app
    }
    return path.join(process.cwd(), SETTINGS_FILE_NAME);
  }

  private loadSettings(): SkyDiveSettings {
    try {
      if (fs.existsSync(this.configPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.configPath, 'utf-8')) as Partial<SkyDiveSettings>;
        return mergeSkyDiveSettings(DEFAULT_SKY_DIVE_SETTINGS, parsed);
      }
    } catch {
      // Use safe defaults on malformed settings file
    }
    return { ...DEFAULT_SKY_DIVE_SETTINGS };
  }

  private saveSettings(): void {
    try {
      const dir = path.dirname(this.configPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(this.configPath, JSON.stringify(this.settings, null, 2), 'utf-8');
    } catch (err) {
      console.warn('[SkyDive] Failed to persist settings:', err);
    }
  }

  private isSessionRunning(phase: SkyDivePhase): boolean {
    return (
      phase === 'observing' ||
      phase === 'planning' ||
      phase === 'awaiting_approval' ||
      phase === 'acting' ||
      phase === 'verifying' ||
      phase === 'paused'
    );
  }

  private cloneSnapshot(): SkyDiveSessionSnapshot | null {
    if (!this.activeSession) return null;
    return {
      ...this.activeSession,
      pendingApproval: this.activeSession.pendingApproval ? { ...this.activeSession.pendingApproval } : null,
      steps: this.activeSession.steps.map((s) => ({ ...s })),
    };
  }

  private emitStreamEvent(event: SkyDiveStreamEvent): void {
    this.emit('event', event);
  }

  private updatePhase(phase: SkyDivePhase, stepIndex: number, message?: string): void {
    if (!this.activeSession) return;
    this.activeSession.phase = phase;
    this.syncPetForPhase(phase);
    this.emitStreamEvent({
      type: 'phase_changed',
      sessionId: this.activeSession.sessionId,
      phase,
      stepIndex,
      ...(message ? { message } : {}),
    });
  }

  private syncPetForPhase(phase: SkyDivePhase): void {
    let petState: PetState;
    switch (phase) {
      case 'observing':
      case 'planning':
        petState = 'thinking';
        break;
      case 'acting':
      case 'verifying':
        petState = 'working';
        break;
      case 'awaiting_approval':
      case 'paused':
        petState = 'notification';
        break;
      case 'completed':
        petState = 'done';
        break;
      case 'failed':
      case 'aborted':
        petState = 'error';
        break;
      default:
        petState = 'idle';
        break;
    }
    try {
      this.setPetState(petState);
    } catch {
      // Never allow pet UI failures to interrupt automation
    }
  }

  public getSettings(): SkyDiveSettings {
    return { ...this.settings };
  }

  public updateSettings(patch: Partial<SkyDiveSettings>): SkyDiveSettings {
    this.settings = mergeSkyDiveSettings(this.settings, patch);
    this.saveSettings();
    this.syncSummonHotkey();
    return this.getSettings();
  }

  public syncSummonHotkey(): boolean {
    if (this.registeredSummonHotkey) {
      this.hotkeyRegistrar.unregister(this.registeredSummonHotkey);
      this.registeredSummonHotkey = null;
      this.summonHotkeyRegistered = false;
    }

    if (!this.settings.shortcutEnabled || !this.settings.summonHotkey) {
      return false;
    }

    const emergencyHotkey = this.desktopControl.getStatus().emergencyHotkey.trim().toLowerCase();
    if (this.settings.summonHotkey.trim().toLowerCase() === emergencyHotkey) {
      return false;
    }

    const ok = this.hotkeyRegistrar.register(this.settings.summonHotkey, () => {
      const payload: SkyDiveHotkeyEvent = { action: 'summon_voice', timestamp: Date.now() };
      this.emit('hotkeyTriggered', payload);
    });

    this.summonHotkeyRegistered = ok;
    if (ok) {
      this.registeredSummonHotkey = this.settings.summonHotkey;
    }
    return ok;
  }

  public dispose(): void {
    if (this.activeSession && this.isSessionRunning(this.activeSession.phase)) {
      this.abortActiveSession('window_closed');
    }
    if (this.registeredSummonHotkey) {
      this.hotkeyRegistrar.unregister(this.registeredSummonHotkey);
      this.registeredSummonHotkey = null;
      this.summonHotkeyRegistered = false;
    }
    if (this.unsubscribeEmergency) {
      this.unsubscribeEmergency();
      this.unsubscribeEmergency = null;
    }
  }

  public getSession(): SkyDiveSessionSnapshot | null {
    return this.cloneSnapshot();
  }

  public async listVisionModels(): Promise<SkyDiveVisionModelOption[]> {
    return await this.planner.listVisionModels();
  }

  public async getCapabilities(): Promise<SkyDiveCapabilities> {
    const dcStatus = this.desktopControl.getStatus();
    const models = await this.planner.listVisionModels();

    let accessibilityGranted = true;
    let screenRecordingGranted = true;
    if (process.platform === 'darwin') {
      try {
        accessibilityGranted = systemPreferences.isTrustedAccessibilityClient(false);
        screenRecordingGranted = systemPreferences.getMediaAccessStatus('screen') === 'granted';
      } catch {
        // Ignore in non-Electron test environments
      }
    }

    const defaultVisionModel =
      this.settings.visionModel !== 'auto' ? this.settings.visionModel : (models[0]?.id ?? null);

    return {
      supported: dcStatus.supported,
      platform: dcStatus.platform,
      desktopControlEnabled: dcStatus.enabled,
      emergencyAborted: dcStatus.emergencyAborted,
      emergencyHotkey: dcStatus.emergencyHotkey,
      emergencyHotkeyRegistered: dcStatus.hotkeyRegistered,
      summonHotkey: this.settings.summonHotkey,
      summonHotkeyRegistered: this.summonHotkeyRegistered,
      hasVisionModel: models.length > 0,
      defaultVisionModel,
      accessibilityGranted,
      screenRecordingGranted,
    };
  }

  public async startSession(request: SkyDiveStartRequest): Promise<SkyDiveSessionSnapshot> {
    const goal = (request.goal || '').trim();
    if (!goal) {
      throw new Error('A goal is required to start Sky Dive.');
    }

    if (this.activeSession && this.isSessionRunning(this.activeSession.phase)) {
      throw new Error('A Sky Dive session is already running. Stop it before starting a new one.');
    }

    const dcStatus = this.desktopControl.getStatus();
    if (!dcStatus.supported) {
      throw new Error(`OS-level desktop control is not supported on platform "${dcStatus.platform}".`);
    }
    if (!dcStatus.enabled) {
      throw new Error('Desktop Control is disabled. Enable Desktop Control before starting Sky Dive.');
    }
    if (dcStatus.emergencyAborted) {
      throw new Error('Desktop Control is paused by Emergency Stop. Resume Desktop Control before starting Sky Dive.');
    }

    const mergedSettings = mergeSkyDiveSettings(this.settings, {
      ...(request.displayIndex !== undefined ? { displayIndex: request.displayIndex } : {}),
      ...(request.visionModel !== undefined ? { visionModel: request.visionModel } : {}),
      ...(request.approvalMode !== undefined ? { approvalMode: request.approvalMode } : {}),
      ...(request.maxSteps !== undefined ? { maxSteps: request.maxSteps } : {}),
    });

    const sessionId = `sd_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const snapshot: SkyDiveSessionSnapshot = {
      sessionId,
      goal,
      inputSource: request.inputSource ?? 'text',
      phase: 'observing',
      stepCount: 0,
      maxSteps: mergedSettings.maxSteps,
      startedAt: Date.now(),
      pendingApproval: null,
      steps: [],
    };

    this.activeSession = snapshot;
    this.activeAbortController = new AbortController();
    this.activeStopReason = null;
    this.sessionLowRiskApproved = false;
    this.pauseRequested = false;
    this.pauseWaiter = null;
    this.pendingGuidance = undefined;

    this.syncPetForPhase('observing');
    const initialClone = this.cloneSnapshot() as SkyDiveSessionSnapshot;
    this.emitStreamEvent({ type: 'session_started', session: initialClone });

    void this.runLoop(snapshot, mergedSettings, this.activeAbortController.signal);

    return initialClone;
  }

  public stopSession(options?: { sessionId?: string; reason?: SkyDiveStopReason }): SkyDiveSessionSnapshot | null {
    if (!this.activeSession) return null;
    if (options?.sessionId && this.activeSession.sessionId !== options.sessionId) {
      return this.cloneSnapshot();
    }
    if (this.isSessionRunning(this.activeSession.phase)) {
      this.abortActiveSession(options?.reason ?? 'user_ipc');
    }
    return this.cloneSnapshot();
  }

  public pauseSession(sessionId?: string): SkyDiveSessionSnapshot | null {
    if (!this.activeSession || !this.isSessionRunning(this.activeSession.phase)) {
      return this.cloneSnapshot();
    }
    if (sessionId && this.activeSession.sessionId !== sessionId) {
      return this.cloneSnapshot();
    }
    this.pauseRequested = true;
    if (this.activeSession.phase !== 'paused') {
      this.updatePhase('paused', this.activeSession.stepCount, 'Paused by user.');
      this.emitStreamEvent({
        type: 'paused',
        sessionId: this.activeSession.sessionId,
        reason: 'Paused by user.',
      });
    }
    return this.cloneSnapshot();
  }

  public resumeSession(options?: { sessionId?: string; userGuidance?: string }): SkyDiveSessionSnapshot | null {
    if (!this.activeSession) return null;
    if (options?.sessionId && this.activeSession.sessionId !== options.sessionId) {
      return this.cloneSnapshot();
    }
    if (this.activeSession.phase !== 'paused' && !this.pauseRequested) {
      return this.cloneSnapshot();
    }
    this.pauseRequested = false;
    if (options?.userGuidance?.trim()) {
      this.pendingGuidance = options.userGuidance.trim();
    }
    if (this.pauseWaiter) {
      const waiter = this.pauseWaiter;
      this.pauseWaiter = null;
      waiter.resolve(this.pendingGuidance);
    }
    return this.cloneSnapshot();
  }

  public respondApproval(decision: SkyDiveApprovalDecision): boolean {
    if (!this.pendingApprovalWaiter || this.pendingApprovalWaiter.approval.approvalId !== decision.approvalId) {
      return false;
    }
    const waiter = this.pendingApprovalWaiter;
    this.pendingApprovalWaiter = null;
    clearTimeout(waiter.timer);
    if (this.activeSession) {
      this.activeSession.pendingApproval = null;
    }
    this.emitStreamEvent({
      type: 'approval_resolved',
      sessionId: waiter.approval.sessionId,
      approvalId: decision.approvalId,
      decision: decision.decision,
    });
    waiter.resolve(decision.decision);
    return true;
  }

  private abortActiveSession(reason: SkyDiveStopReason): void {
    if (!this.activeSession || !this.isSessionRunning(this.activeSession.phase)) {
      return;
    }
    this.activeStopReason = reason;
    this.pauseRequested = false;

    if (this.pendingApprovalWaiter) {
      const waiter = this.pendingApprovalWaiter;
      this.pendingApprovalWaiter = null;
      clearTimeout(waiter.timer);
      this.activeSession.pendingApproval = null;
      this.emitStreamEvent({
        type: 'approval_resolved',
        sessionId: waiter.approval.sessionId,
        approvalId: waiter.approval.approvalId,
        decision: 'deny',
      });
      waiter.resolve('deny');
    }

    if (this.pauseWaiter) {
      const waiter = this.pauseWaiter;
      this.pauseWaiter = null;
      const err = new Error('Session aborted while paused.');
      err.name = 'AbortError';
      waiter.reject(err);
    }

    this.activeAbortController?.abort();

    this.activeSession.phase = 'aborted';
    this.activeSession.endedAt = Date.now();
    this.activeSession.stopReason = reason;
    this.syncPetForPhase('aborted');

    const snapshot = this.cloneSnapshot() as SkyDiveSessionSnapshot;
    this.emitStreamEvent({
      type: 'aborted',
      session: snapshot,
      reason,
    });
  }

  private waitForResume(signal: AbortSignal): Promise<string | undefined> {
    if (signal.aborted) {
      const err = new Error('Aborted');
      err.name = 'AbortError';
      return Promise.reject(err);
    }
    return new Promise<string | undefined>((resolve, reject) => {
      const onAbort = () => {
        this.pauseWaiter = null;
        const err = new Error('Aborted');
        err.name = 'AbortError';
        reject(err);
      };
      signal.addEventListener('abort', onAbort, { once: true });
      this.pauseWaiter = {
        resolve: (guidance) => {
          signal.removeEventListener('abort', onAbort);
          resolve(guidance);
        },
        reject: (err) => {
          signal.removeEventListener('abort', onAbort);
          reject(err);
        },
      };
    });
  }

  private waitForApproval(
    session: SkyDiveSessionSnapshot,
    stepIndex: number,
    action: SkyDiveAction,
    risk: SkyDivePendingApproval['risk'],
    summary: string,
    reason: string,
    signal: AbortSignal
  ): Promise<SkyDiveApprovalDecision['decision']> {
    const approval: SkyDivePendingApproval = {
      approvalId: `sdappr_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      sessionId: session.sessionId,
      stepIndex,
      action,
      risk,
      summary,
      reason,
      expiresAt: Date.now() + this.approvalTimeoutMs,
    };

    session.pendingApproval = approval;

    return new Promise<SkyDiveApprovalDecision['decision']>((resolve) => {
      if (signal.aborted) {
        session.pendingApproval = null;
        resolve('deny');
        return;
      }

      const timer = setTimeout(() => {
        if (this.pendingApprovalWaiter?.approval.approvalId === approval.approvalId) {
          this.pendingApprovalWaiter = null;
          session.pendingApproval = null;
          this.emitStreamEvent({
            type: 'approval_resolved',
            sessionId: session.sessionId,
            approvalId: approval.approvalId,
            decision: 'deny',
          });
          resolve('deny');
        }
      }, this.approvalTimeoutMs);

      this.pendingApprovalWaiter = { approval, resolve, timer };
      this.updatePhase('awaiting_approval', stepIndex, summary);
      this.emitStreamEvent({
        type: 'approval_requested',
        sessionId: session.sessionId,
        approval,
      });
    });
  }

  private async runLoop(
    session: SkyDiveSessionSnapshot,
    settings: SkyDiveSettings,
    signal: AbortSignal
  ): Promise<void> {
    const recentFrames: PlannerHistoryFrame[] = [];
    const recentFingerprints: string[] = [];
    let consecutiveErrors = 0;

    try {
      while (!signal.aborted) {
        if (this.pauseRequested) {
          if (session.phase !== 'paused') {
            this.updatePhase('paused', session.stepCount, 'Paused by user.');
            this.emitStreamEvent({
              type: 'paused',
              sessionId: session.sessionId,
              reason: 'Paused by user.',
            });
          }
          await this.waitForResume(signal);
          if (signal.aborted) break;
        }

        const runaway = checkRunawayLimits(
          {
            stepCount: session.stepCount,
            startedAt: session.startedAt,
            consecutiveErrors,
            recentFingerprints,
          },
          settings
        );

        if (runaway.exceeded) {
          if (runaway.reason === 'max_steps' || runaway.reason === 'timeout') {
            this.abortActiveSession(runaway.reason);
            return;
          }
          if (runaway.reason === 'stuck') {
            this.pauseRequested = true;
            this.updatePhase('paused', session.stepCount, runaway.message);
            const spoken = sanitizeSpokenNarration('I seem stuck repeating the same action. Please guide me or stop.');
            this.emitStreamEvent({
              type: 'paused',
              sessionId: session.sessionId,
              reason: runaway.message,
              question: spoken,
            });
            if (settings.speakStepNarration) {
              this.emitStreamEvent({
                type: 'narration',
                sessionId: session.sessionId,
                stepIndex: session.stepCount,
                spokenText: spoken,
              });
            }
            recentFingerprints.length = 0;
            await this.waitForResume(signal);
            if (signal.aborted) break;
            continue;
          }
          throw new Error(runaway.message);
        }

        const stepIndex = session.stepCount + 1;
        const stepStartedAt = Date.now();

        // 1. OBSERVE
        this.updatePhase('observing', stepIndex);
        const driver = this.desktopControl.getDriver();
        if (!driver) {
          throw new Error('Desktop OS driver is unavailable.');
        }

        const rawScreenshot = await this.desktopControl.captureScreen(settings.displayIndex);
        if (signal.aborted) break;

        let windows: DesktopWindowInfo[] = [];
        try {
          windows = await driver.listWindows();
        } catch {
          windows = [];
        }
        const fgWindow = windows.find((w) => w.isForeground);

        let uiTree: DesktopUiElement | null = null;
        if (settings.includeUiTree) {
          try {
            uiTree = await driver.getUiTree({ maxDepth: 3, maxNodes: 80 });
          } catch {
            uiTree = null;
          }
        }
        if (signal.aborted) break;

        const prepared = await prepareScreenshotForPlanner(rawScreenshot, settings.screenshotMaxWidth);
        if (signal.aborted) break;

        this.emitStreamEvent({
          type: 'observation_captured',
          sessionId: session.sessionId,
          stepIndex,
          width: prepared.physicalWidth,
          height: prepared.physicalHeight,
          activeWindowTitle: fgWindow?.title,
          thumbnailBase64: prepared.thumbnailBase64,
        });

        // 2. PLAN
        this.updatePhase('planning', stepIndex);
        const overlayBounds = this.getOverlayBounds();
        const guidance = this.pendingGuidance;
        this.pendingGuidance = undefined;

        const plan = await this.planner.planNextStep({
          goal: session.goal,
          stepIndex,
          maxSteps: settings.maxSteps,
          screenshot: prepared,
          windows,
          uiTree,
          overlayBounds,
          priorSteps: session.steps,
          recentFrames,
          userGuidance: guidance,
          visionModel: settings.visionModel,
          signal,
        });
        if (signal.aborted) break;

        // Retain sliding frame history (max 2)
        recentFrames.push({
          stepIndex,
          imageBase64: prepared.imageBase64,
          mimeType: prepared.mimeType,
        });
        if (recentFrames.length > 2) {
          recentFrames.shift();
        }

        const safety = classifyActionRisk(plan.action, {
          activeWindowTitle: fgWindow?.title,
          activeProcessName: fgWindow?.processName,
          overlayBounds,
          uiTreeHasPasswordFocus: uiTreeHasPasswordNode(uiTree),
        });

        const stepRecord: SkyDiveStepRecord = {
          stepIndex,
          startedAt: stepStartedAt,
          thought: plan.thought,
          narration: plan.narration,
          action: plan.action,
          risk: safety.risk,
          status: 'planned',
          thumbnailBase64: prepared.thumbnailBase64,
        };
        session.steps.push(stepRecord);
        session.stepCount = stepIndex;

        this.emitStreamEvent({
          type: 'plan_ready',
          sessionId: session.sessionId,
          step: { ...stepRecord },
        });

        if (settings.speakStepNarration && plan.narration && plan.action.type !== 'done') {
          this.emitStreamEvent({
            type: 'narration',
            sessionId: session.sessionId,
            stepIndex,
            spokenText: plan.narration,
          });
        }

        // Handle terminal / conversational actions
        if (plan.action.type === 'done') {
          stepRecord.status = 'succeeded';
          stepRecord.finishedAt = Date.now();
          const spokenSummary = sanitizeSpokenNarration(plan.action.summary || plan.narration || 'Task completed.');
          session.phase = 'completed';
          session.endedAt = Date.now();
          session.finalSummary = plan.action.summary;
          this.syncPetForPhase('completed');
          this.emitStreamEvent({
            type: 'action_completed',
            sessionId: session.sessionId,
            step: { ...stepRecord },
          });
          this.emitStreamEvent({
            type: 'completed',
            session: this.cloneSnapshot() as SkyDiveSessionSnapshot,
            spokenSummary,
          });
          return;
        }

        if (plan.action.type === 'ask_user') {
          stepRecord.status = 'succeeded';
          stepRecord.finishedAt = Date.now();
          const spokenQuestion = sanitizeSpokenNarration(plan.action.question);
          this.pauseRequested = true;
          this.updatePhase('paused', stepIndex, plan.action.question);
          this.emitStreamEvent({
            type: 'paused',
            sessionId: session.sessionId,
            reason: 'Waiting for user clarification.',
            question: plan.action.question,
          });
          if (settings.speakStepNarration && spokenQuestion) {
            this.emitStreamEvent({
              type: 'narration',
              sessionId: session.sessionId,
              stepIndex,
              spokenText: spokenQuestion,
            });
          }
          await this.waitForResume(signal);
          continue;
        }

        // 3. SAFETY GUARD & APPROVAL
        if (safety.hardBlocked) {
          stepRecord.status = 'denied';
          stepRecord.error = safety.reason;
          stepRecord.finishedAt = Date.now();
          consecutiveErrors++;
          this.desktopControl.recordExternalAudit({
            tool: mapActionToAuditTool(plan.action),
            summary: `[SkyDive] ${safety.summary}`,
            status: 'blocked',
            error: safety.reason,
            durationMs: Date.now() - stepStartedAt,
          });
          this.emitStreamEvent({
            type: 'action_completed',
            sessionId: session.sessionId,
            step: { ...stepRecord },
          });
          continue;
        }

        if (shouldRequireApproval(safety.risk, settings.approvalMode, this.sessionLowRiskApproved)) {
          stepRecord.status = 'awaiting_approval';
          const decision = await this.waitForApproval(
            session,
            stepIndex,
            plan.action,
            safety.risk,
            safety.summary,
            safety.reason,
            signal
          );
          if (signal.aborted) {
            stepRecord.status = 'aborted';
            stepRecord.finishedAt = Date.now();
            break;
          }
          if (decision === 'allow_session_low_risk') {
            this.sessionLowRiskApproved = true;
          } else if (decision === 'deny') {
            stepRecord.status = 'denied';
            stepRecord.error = 'Action denied by user.';
            stepRecord.finishedAt = Date.now();
            consecutiveErrors++;
            this.desktopControl.recordExternalAudit({
              tool: mapActionToAuditTool(plan.action),
              summary: `[SkyDive] ${safety.summary}`,
              status: 'blocked',
              error: 'Action denied by user.',
              durationMs: Date.now() - stepStartedAt,
            });
            this.emitStreamEvent({
              type: 'action_completed',
              sessionId: session.sessionId,
              step: { ...stepRecord },
            });
            continue;
          }
        }

        // Re-check emergency stop before mutating the OS
        if (signal.aborted || this.desktopControl.getStatus().emergencyAborted) {
          stepRecord.status = 'aborted';
          stepRecord.finishedAt = Date.now();
          break;
        }

        // 4. ACT
        stepRecord.status = 'running';
        this.updatePhase('acting', stepIndex, safety.summary);
        this.emitStreamEvent({
          type: 'action_started',
          sessionId: session.sessionId,
          stepIndex,
          action: plan.action,
        });

        try {
          await this.executeAction(plan.action, settings, signal);
          stepRecord.status = 'succeeded';
          stepRecord.finishedAt = Date.now();
          consecutiveErrors = 0;
          recentFingerprints.push(actionFingerprint(plan.action));

          this.desktopControl.recordExternalAudit({
            tool: mapActionToAuditTool(plan.action),
            summary: `[SkyDive] ${safety.summary}`,
            status: 'success',
            durationMs: Date.now() - stepStartedAt,
          });
        } catch (actionErr) {
          if (actionErr instanceof UserTakeoverError) {
            stepRecord.status = 'aborted';
            stepRecord.error = actionErr.message;
            stepRecord.finishedAt = Date.now();
            this.emitStreamEvent({
              type: 'action_completed',
              sessionId: session.sessionId,
              step: { ...stepRecord },
            });
            if (settings.speakStepNarration) {
              this.emitStreamEvent({
                type: 'narration',
                sessionId: session.sessionId,
                stepIndex,
                spokenText: 'Stopped because you moved the mouse.',
                isFinal: true,
              });
            }
            this.abortActiveSession('user_takeover');
            return;
          }
          if (isAbortError(actionErr) || signal.aborted) {
            stepRecord.status = 'aborted';
            stepRecord.finishedAt = Date.now();
            break;
          }
          const errMsg = actionErr instanceof Error ? actionErr.message : String(actionErr);
          stepRecord.status = 'failed';
          stepRecord.error = errMsg;
          stepRecord.finishedAt = Date.now();
          consecutiveErrors++;
          this.desktopControl.recordExternalAudit({
            tool: mapActionToAuditTool(plan.action),
            summary: `[SkyDive] ${safety.summary}`,
            status: 'failed',
            error: errMsg,
            durationMs: Date.now() - stepStartedAt,
          });
        }

        this.emitStreamEvent({
          type: 'action_completed',
          sessionId: session.sessionId,
          step: { ...stepRecord },
        });

        // 5. VERIFY (brief settle delay before next observation)
        if (!signal.aborted && plan.action.type !== 'wait') {
          this.updatePhase('verifying', stepIndex);
          await this.sleep(this.verifyDelayMs, signal);
        }
      }
    } catch (err) {
      if (isAbortError(err) || signal.aborted) {
        if (session.phase !== 'aborted') {
          this.abortActiveSession(this.activeStopReason ?? 'user_ipc');
        }
        return;
      }
      const errorMessage = err instanceof Error ? err.message : String(err);
      session.phase = 'failed';
      session.endedAt = Date.now();
      session.lastError = errorMessage;
      session.pendingApproval = null;
      this.syncPetForPhase('failed');
      this.emitStreamEvent({
        type: 'failed',
        session: this.cloneSnapshot() as SkyDiveSessionSnapshot,
        error: errorMessage,
      });
    }
  }

  private async executeAction(action: SkyDiveAction, settings: SkyDiveSettings, signal: AbortSignal): Promise<void> {
    const driver = this.desktopControl.getDriver();
    if (!driver) {
      throw new Error('Desktop OS driver is unavailable.');
    }

    const glideTo = async (x: number, y: number) => {
      if (settings.humanCursorGlide && driver.moveSmooth) {
        await driver.moveSmooth({
          x,
          y,
          detectUserTakeover: settings.detectUserTakeover,
          signal,
        });
      }
    };

    switch (action.type) {
      case 'click':
        await glideTo(action.x, action.y);
        if (signal.aborted) return;
        await driver.click({
          x: action.x,
          y: action.y,
          button: action.button ?? 'left',
          clickCount: action.clickCount ?? 1,
        });
        return;
      case 'move':
        if (settings.humanCursorGlide && driver.moveSmooth) {
          await driver.moveSmooth({
            x: action.x,
            y: action.y,
            detectUserTakeover: settings.detectUserTakeover,
            signal,
          });
        } else {
          await driver.move({ x: action.x, y: action.y });
        }
        return;
      case 'drag':
        await glideTo(action.fromX, action.fromY);
        if (signal.aborted) return;
        await driver.drag({
          fromX: action.fromX,
          fromY: action.fromY,
          toX: action.toX,
          toY: action.toY,
          button: action.button ?? 'left',
          durationMs: action.durationMs ?? 240,
        });
        return;
      case 'type':
        await driver.typeText({ text: action.text });
        if (action.pressEnter && !signal.aborted) {
          await driver.hotkey({ keys: ['Enter'] });
        }
        return;
      case 'hotkey':
        await driver.hotkey({ keys: action.keys });
        return;
      case 'scroll':
        if (action.x !== undefined && action.y !== undefined) {
          await glideTo(action.x, action.y);
          if (signal.aborted) return;
        }
        await driver.scroll({
          x: action.x,
          y: action.y,
          deltaX: action.deltaX ?? 0,
          deltaY: action.deltaY,
        });
        return;
      case 'focus_window':
        await driver.focusWindow({
          title: action.title,
          hwnd: action.hwnd,
          pid: action.pid,
        });
        return;
      case 'launch_app':
        if (!driver.launchApp) {
          throw new Error('Launching applications is not supported by the current OS driver.');
        }
        await driver.launchApp({ appName: action.appName, args: action.args });
        return;
      case 'open_url':
        if (!driver.openUrl) {
          throw new Error('Opening URLs is not supported by the current OS driver.');
        }
        await driver.openUrl({ url: action.url });
        return;
      case 'wait':
        await this.sleep(Math.max(100, Math.min(5000, action.ms)), signal);
        return;
      case 'ask_user':
      case 'done':
        return;
    }
  }
}

let skyDiveLoopServiceInstance: SkyDiveLoopService | null = null;

export function getSkyDiveLoopService(deps?: SkyDiveLoopServiceDeps): SkyDiveLoopService {
  if (!skyDiveLoopServiceInstance) {
    skyDiveLoopServiceInstance = new SkyDiveLoopService(deps);
  }
  return skyDiveLoopServiceInstance;
}

export function resetSkyDiveLoopServiceForTests(): void {
  skyDiveLoopServiceInstance?.dispose();
  skyDiveLoopServiceInstance = null;
}
