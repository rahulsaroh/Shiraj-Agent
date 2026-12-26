/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { BrowserWindow, ipcMain } from 'electron';
import type {
  DesktopControlConfig,
  SkyDiveApprovalDecision,
  SkyDiveHotkeyEvent,
  SkyDiveSettings,
  SkyDiveStartRequest,
  SkyDiveStopReason,
  SkyDiveStreamEvent,
} from '@/common/desktopControl';
import type { PetState } from '@process/pet/petTypes';
import { getDesktopControlService, getSkyDiveLoopService } from '../services/desktopControl';
import { getPetOverlayBounds, openAssistant, setPetSkyDiveState } from '../pet/petManager';

function broadcastToWindows(channel: string, payload: unknown): void {
  try {
    const windows = BrowserWindow.getAllWindows();
    for (const win of windows) {
      if (!win.isDestroyed()) {
        win.webContents.send(channel, payload);
      }
    }
  } catch {
    // Ignore in headless/test environments
  }
}

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const DESKTOP_CONTROL_CHANNELS = [
  'desktopControl:getStatus',
  'desktopControl:updateConfig',
  'desktopControl:emergencyStop',
  'desktopControl:resume',
  'desktopControl:getAuditLogs',
  'desktopControl:clearAuditLogs',
  'desktopControl:capturePreview',
  'desktopControl:respondApproval',
  'skyDive:start',
  'skyDive:stop',
  'skyDive:pause',
  'skyDive:resume',
  'skyDive:respondApproval',
  'skyDive:getSession',
  'skyDive:getCapabilities',
  'skyDive:getSettings',
  'skyDive:updateSettings',
  'skyDive:listVisionModels',
];

const VALID_APPROVAL_DECISIONS = new Set<SkyDiveApprovalDecision['decision']>([
  'allow_once',
  'allow_session_low_risk',
  'deny',
]);

const VALID_STOP_REASONS = new Set<SkyDiveStopReason>([
  'user_ipc',
  'emergency_hotkey',
  'user_takeover',
  'voice_barge_in',
  'max_steps',
  'timeout',
  'window_closed',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

let bridgeListenersCleanup: (() => void) | null = null;

export function registerDesktopControlBridge(): void {
  const service = getDesktopControlService();
  const skyDive = getSkyDiveLoopService({
    desktopControl: service,
    setPetState: (state: PetState) => setPetSkyDiveState(state),
    getOverlayBounds: () => getPetOverlayBounds(),
  });

  for (const channel of DESKTOP_CONTROL_CHANNELS) {
    ipcMain.removeHandler?.(channel);
  }

  bridgeListenersCleanup?.();

  const onStatusChanged = (status: unknown) => {
    broadcastToWindows('desktopControl:statusChanged', status);
  };
  const onEmergencyStopped = (event: unknown) => {
    broadcastToWindows('desktopControl:emergencyStopped', event);
  };
  const onApprovalRequested = (req: unknown) => {
    broadcastToWindows('desktopControl:approvalRequested', req);
  };
  const onApprovalResolved = (payload: { id: string }) => {
    broadcastToWindows('desktopControl:approvalResolved', { id: payload.id });
  };
  const onSkyDiveEvent = (event: SkyDiveStreamEvent) => {
    broadcastToWindows('skyDive:event', event);
  };
  const onSkyDiveHotkey = (event: SkyDiveHotkeyEvent) => {
    if (event.action === 'summon_voice') {
      try {
        openAssistant({ mode: 'skydive', autoListen: true });
      } catch {
        // Ignore in headless environments
      }
    }
    broadcastToWindows('skyDive:hotkeyTriggered', event);
  };

  service.on('statusChanged', onStatusChanged);
  service.on('emergencyStopped', onEmergencyStopped);
  service.on('approvalRequested', onApprovalRequested);
  service.on('approvalResolved', onApprovalResolved);
  skyDive.on('event', onSkyDiveEvent);
  skyDive.on('hotkeyTriggered', onSkyDiveHotkey);

  bridgeListenersCleanup = () => {
    service.off('statusChanged', onStatusChanged);
    service.off('emergencyStopped', onEmergencyStopped);
    service.off('approvalRequested', onApprovalRequested);
    service.off('approvalResolved', onApprovalResolved);
    skyDive.off('event', onSkyDiveEvent);
    skyDive.off('hotkeyTriggered', onSkyDiveHotkey);
  };

  ipcMain.handle('desktopControl:getStatus', async () => {
    try {
      return { success: true, data: service.getStatus() };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('desktopControl:updateConfig', async (_event, patch: Partial<DesktopControlConfig>) => {
    try {
      if (patch !== undefined && !isPlainObject(patch)) {
        return { success: false, error: 'Invalid desktopControl config patch.' };
      }
      const status = service.updateConfig(patch || {});
      return { success: true, data: status };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('desktopControl:emergencyStop', async () => {
    try {
      return { success: true, data: service.triggerEmergencyStop('ui') };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('desktopControl:resume', async () => {
    try {
      return { success: true, data: service.resume() };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('desktopControl:getAuditLogs', async (_event, limit?: number) => {
    try {
      return { success: true, data: service.getAuditLogs(limit) };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('desktopControl:clearAuditLogs', async () => {
    try {
      service.clearAuditLogs();
      return { success: true };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('desktopControl:capturePreview', async (_event, displayIndex?: number) => {
    try {
      const data = await service.capturePreviewScreenshot(displayIndex ?? 0);
      return { success: true, data };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle(
    'desktopControl:respondApproval',
    async (_event, payload: { id: string; approved: boolean; alwaysAllow?: boolean }) => {
      try {
        if (!isPlainObject(payload) || typeof payload.id !== 'string' || !payload.id.trim()) {
          return { success: false, error: 'Invalid approval response payload.' };
        }
        const resolved = service.respondApproval(payload.id, Boolean(payload.approved), Boolean(payload.alwaysAllow));
        return { success: true, data: resolved };
      } catch (error) {
        return { success: false, error: toErrorMessage(error) };
      }
    }
  );

  // Sky Dive autonomous computer-control IPC handlers
  ipcMain.handle('skyDive:start', async (_event, request: SkyDiveStartRequest) => {
    try {
      if (!isPlainObject(request) || typeof request.goal !== 'string' || !request.goal.trim()) {
        return { success: false, error: 'A non-empty goal string is required.' };
      }
      if (request.goal.length > 4000) {
        return { success: false, error: 'Goal exceeds maximum length of 4000 characters.' };
      }
      const inputSource = request.inputSource === 'voice' ? 'voice' : 'text';
      const session = await skyDive.startSession({
        ...request,
        goal: request.goal.trim(),
        inputSource,
      });
      return { success: true, data: session };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('skyDive:stop', async (_event, req?: { sessionId?: string; reason?: SkyDiveStopReason }) => {
    try {
      if (req !== undefined && !isPlainObject(req)) {
        return { success: false, error: 'Invalid stop payload.' };
      }
      const sessionId = typeof req?.sessionId === 'string' ? req.sessionId : undefined;
      const reason = typeof req?.reason === 'string' && VALID_STOP_REASONS.has(req.reason) ? req.reason : 'user_ipc';
      const session = skyDive.stopSession({ sessionId, reason });
      return { success: true, data: session };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('skyDive:pause', async (_event, req?: { sessionId?: string }) => {
    try {
      if (req !== undefined && !isPlainObject(req)) {
        return { success: false, error: 'Invalid pause payload.' };
      }
      const sessionId = typeof req?.sessionId === 'string' ? req.sessionId : undefined;
      const session = skyDive.pauseSession(sessionId);
      return { success: true, data: session };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('skyDive:resume', async (_event, req?: { sessionId?: string; userGuidance?: string }) => {
    try {
      if (req !== undefined && !isPlainObject(req)) {
        return { success: false, error: 'Invalid resume payload.' };
      }
      const sessionId = typeof req?.sessionId === 'string' ? req.sessionId : undefined;
      const userGuidance = typeof req?.userGuidance === 'string' ? req.userGuidance.trim().slice(0, 4000) : undefined;
      const session = skyDive.resumeSession({ sessionId, userGuidance });
      return { success: true, data: session };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('skyDive:respondApproval', async (_event, decision: SkyDiveApprovalDecision) => {
    try {
      if (
        !isPlainObject(decision) ||
        typeof decision.approvalId !== 'string' ||
        !decision.approvalId.trim() ||
        typeof decision.decision !== 'string' ||
        !VALID_APPROVAL_DECISIONS.has(decision.decision)
      ) {
        return { success: false, error: 'Invalid Sky Dive approval decision payload.' };
      }
      const resolved = skyDive.respondApproval({
        approvalId: decision.approvalId.trim(),
        decision: decision.decision,
      });
      return { success: true, data: resolved };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('skyDive:getSession', async () => {
    try {
      return { success: true, data: skyDive.getSession() };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('skyDive:getCapabilities', async () => {
    try {
      const caps = await skyDive.getCapabilities();
      return { success: true, data: caps };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('skyDive:getSettings', async () => {
    try {
      return { success: true, data: skyDive.getSettings() };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('skyDive:updateSettings', async (_event, patch: Partial<SkyDiveSettings>) => {
    try {
      if (patch !== undefined && !isPlainObject(patch)) {
        return { success: false, error: 'Invalid Sky Dive settings patch.' };
      }
      const updated = skyDive.updateSettings(patch || {});
      return { success: true, data: updated };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });

  ipcMain.handle('skyDive:listVisionModels', async () => {
    try {
      const models = await skyDive.listVisionModels();
      return { success: true, data: models };
    } catch (error) {
      return { success: false, error: toErrorMessage(error) };
    }
  });
}
