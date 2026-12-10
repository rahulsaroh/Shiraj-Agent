/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcMain } from 'electron';
import { createLogger } from '@/common/utils/logger';
const logger = createLogger('orgExecutionBridge');
import { bridge } from '@/common/platform/bridge';
import type { OrgEngineContext } from '../services/org/orgExecutionEngine';
import {
  cancelRun,
  executeDirective,
  recoverInFlightRuns,
  resumeRun,
  isEngineBusy,
} from '../services/org/orgExecutionEngine';
import { orgRunManager } from '../services/org/orgRunManager';
import { orgStorageService } from '../services/org/orgStorageService';
import { setOrgEventBroadcast, emitOrgEvent, type OrgEvent } from '../services/org/orgEventBus';
import { orgMobilePushService } from '../services/org/orgMobilePush';
import type { OrgStorageBundle } from '@/types/organization';

let registered = false;

/** True once the WebSocket (mobile/WebUI) providers below have been registered. */
let remoteProvidersRegistered = false;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseRunDirectiveParams(params: unknown): OrgEngineContext | null {
  if (!isRecord(params)) return null;
  const { directive, fromNodeId, toNodeId, idempotencyKey } = params;
  if (typeof directive !== 'string' || !directive.trim() || directive.length > 10000) return null;
  if (typeof fromNodeId !== 'string' || !fromNodeId || fromNodeId.length > 128) return null;
  if (typeof toNodeId !== 'string' || !toNodeId || toNodeId.length > 128) return null;
  if (typeof idempotencyKey !== 'string' || !idempotencyKey || idempotencyKey.length > 256) return null;
  const depthRaw = params.depth;
  const depth = typeof depthRaw === 'number' && Number.isFinite(depthRaw) ? Math.max(0, Math.floor(depthRaw)) : 0;
  const priority = params.priority;
  return {
    fromNodeId,
    toNodeId,
    directive,
    depth,
    idempotencyKey,
    ...(typeof params.projectId === 'string' ? { projectId: params.projectId } : {}),
    ...(typeof params.departmentId === 'string' ? { departmentId: params.departmentId } : {}),
    ...(typeof params.teamId === 'string' ? { teamId: params.teamId } : {}),
    ...(priority === 'low' || priority === 'normal' || priority === 'high' || priority === 'urgent'
      ? { priority }
      : {}),
  };
}

export function registerOrgExecutionBridge(): void {
  if (registered) return;
  registered = true;

  ipcMain.handle(
    'org:generateFinalReport',
    async (
      _event,
      params: {
        memberId: string;
        memberName: string;
        role: string;
        projectId: string;
        projectName: string;
        projectFolder: string;
        taskDescription: string;
        startedAt: number;
        toolExecutions: Array<{
          tool: string;
          args: Record<string, unknown>;
          success: boolean;
          error?: string;
          durationMs?: number;
          timestamp: number;
        }>;
      }
    ) => {
      if (!params || typeof params.memberId !== 'string') {
        throw new Error('Invalid arguments for org:generateFinalReport');
      }
      const { buildMemberFinalReport, formatReportAsMarkdown } = await import('../services/org/orgReporting');
      const report = await buildMemberFinalReport(params);
      return {
        report,
        markdown: formatReportAsMarkdown(report),
      };
    }
  );

  // --- Org execution commands (main-process-owned execution) ----------------
  ipcMain.handle(
    'org:runDirective',
    async (event, params: unknown): Promise<{ ok: boolean; data?: unknown; error?: string }> => {
      const ctx = parseRunDirectiveParams(params);
      if (!ctx) {
        return { ok: false, error: 'Invalid org:runDirective arguments' };
      }
      trackRenderer(event);
      try {
        const result = await executeDirective(ctx);
        return result.success ? { ok: true, data: result } : { ok: false, data: result, error: result.summary };
      } catch (err) {
        logger.error('[orgExecutionBridge] org:runDirective failed:', err);
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
  );

  ipcMain.handle('org:cancel', (_event, params: unknown): void => {
    if (!isRecord(params) || typeof params.runId !== 'string') {
      throw new Error('Invalid org:cancel arguments');
    }
    if (!cancelRun(params.runId)) {
      throw new Error('Organization run is no longer active');
    }
  });

  ipcMain.handle(
    'org:resumeRun',
    async (event, params: { runId: string }): Promise<{ ok: boolean; data?: unknown; error?: string }> => {
      if (!params || typeof params.runId !== 'string') {
        return { ok: false, error: 'Invalid org:resumeRun arguments' };
      }
      trackRenderer(event);
      try {
        const result = await resumeRun(params.runId);
        return {
          ok: result?.success ?? false,
          data: result ?? null,
          error: result?.success ? undefined : (result?.summary ?? 'Run not found'),
        };
      } catch (err) {
        logger.error('[orgExecutionBridge] org:resumeRun failed:', err);
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
  );

  ipcMain.handle(
    'org:recoverRuns',
    async (): Promise<{ ok: boolean; data?: { interrupted: number; resumed: number }; error?: string }> => {
      try {
        const result = await recoverInFlightRuns();
        return { ok: true, data: result };
      } catch (err) {
        logger.error('[orgExecutionBridge] org:recoverRuns failed:', err);
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
  );

  ipcMain.handle(
    'org:getRunState',
    async (event, params: { runId?: string }): Promise<{ ok: boolean; data?: unknown; error?: string }> => {
      trackRenderer(event);
      try {
        if (params?.runId) {
          const row = await orgRunManager.getRun(params.runId);
          return { ok: true, data: row ?? null };
        }
        const rows = await orgRunManager.listRunningRuns();
        return { ok: true, data: { running: rows, busy: isEngineBusy() } };
      } catch (err) {
        logger.error('[orgExecutionBridge] org:getRunState failed:', err);
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
  );

  ipcMain.handle(
    'org:exportLocalStorage',
    async (_event, params: { bundle: unknown }): Promise<{ ok: boolean; error?: string }> => {
      if (!params || typeof params.bundle !== 'object') {
        return { ok: false, error: 'Invalid org:exportLocalStorage arguments' };
      }
      try {
        const ok = await orgStorageService.saveFullBundle(params.bundle as OrgStorageBundle);
        return { ok };
      } catch (err) {
        logger.error('[orgExecutionBridge] org:exportLocalStorage failed:', err);
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
  );

  // --- Org execution event broadcast (main -> renderer) ---------------------
  const orgRenderers = new Set<Electron.WebContents>();
  const senderOf = (e: unknown): Electron.WebContents | undefined => (e as { sender?: Electron.WebContents })?.sender;
  const trackRenderer = (e: unknown): void => {
    const s = senderOf(e);
    if (s) orgRenderers.add(s);
  };
  const broadcastOrgEvent = (event: OrgEvent): void => {
    const payload = JSON.stringify(event);
    for (const wc of orgRenderers) {
      try {
        if (!wc.isDestroyed()) wc.send('org:event', payload);
      } catch {
        // Best-effort broadcast; individual renderer may be gone.
      }
    }
    // Relay to WebUI/mobile WebSocket clients via the bridge adapter.
    try {
      bridge.emit('org:event', event);
    } catch {
      // Best-effort relay; Electron delivery above is unaffected.
    }
    // Push to paired mobile devices on run completion/failure.
    if (event.type === 'org.runProgress' && isRecord(event.payload)) {
      const p = event.payload as { status?: unknown; message?: unknown; directiveId?: unknown };
      if (p.status === 'failed') {
        void orgMobilePushService.notifyTaskFailed(
          typeof p.directiveId === 'string' ? p.directiveId : 'org-run',
          typeof p.message === 'string' ? p.message : 'Organization task failed'
        );
      } else if (p.status === 'completed') {
        void orgMobilePushService.notifyTaskCompleted(
          typeof p.message === 'string' ? p.message : 'Organization task completed'
        );
      }
    }
  };
  setOrgEventBroadcast(broadcastOrgEvent);

  // --- Remote (WebUI/mobile) providers over the bridge WebSocket ------------
  // Authenticated WS clients call these as `subscribe-<name>`; results return
  // via `subscribe.callback-<name><id>`. Same main-process enforcement (depth
  // cap, idempotency, run-state) as the Electron IPC handlers above.
  if (!remoteProvidersRegistered) {
    remoteProvidersRegistered = true;

    bridge.subscribe('org:runDirective', async (params: unknown) => {
      const ctx = parseRunDirectiveParams(params);
      if (!ctx) return { ok: false, error: 'Invalid org:runDirective arguments' };
      try {
        const result = await executeDirective(ctx);
        return result.success ? { ok: true, data: result } : { ok: false, data: result, error: result.summary };
      } catch (err) {
        logger.error('[orgExecutionBridge] remote org:runDirective failed:', err);
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    });

    bridge.subscribe('org:getRunState', async (params: unknown) => {
      try {
        const runId = isRecord(params) && typeof params.runId === 'string' ? params.runId : undefined;
        if (runId) {
          const row = await orgRunManager.getRun(runId);
          return { ok: true, data: row ?? null };
        }
        const rows = await orgRunManager.listRunningRuns();
        return { ok: true, data: { running: rows, busy: isEngineBusy() } };
      } catch (err) {
        logger.error('[orgExecutionBridge] remote org:getRunState failed:', err);
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    });

    bridge.subscribe('org:resumeRun', async (params: unknown) => {
      const runId = isRecord(params) && typeof params.runId === 'string' ? params.runId : undefined;
      if (!runId) return { ok: false, error: 'Invalid org:resumeRun arguments' };
      try {
        const result = await resumeRun(runId);
        return {
          ok: result?.success ?? false,
          data: result ?? null,
          error: result?.success ? undefined : (result?.summary ?? 'Run not found'),
        };
      } catch (err) {
        logger.error('[orgExecutionBridge] remote org:resumeRun failed:', err);
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    });

    bridge.subscribe('org:getFullBundle', async () => {
      try {
        return await orgStorageService.getFullBundle();
      } catch (err) {
        logger.error('[orgExecutionBridge] remote org:getFullBundle failed:', err);
        return null;
      }
    });

    bridge.subscribe('org:registerMobilePushToken', async (params: unknown) => {
      const token = isRecord(params) ? params.token : undefined;
      const platform = isRecord(params) ? params.platform : undefined;
      const ok = await orgMobilePushService.registerToken(token, platform);
      return { ok };
    });

    bridge.subscribe('org:revokeMobilePushToken', async (params: unknown) => {
      const token = isRecord(params) ? params.token : undefined;
      const ok = await orgMobilePushService.revokeToken(token);
      return { ok };
    });
  }

  // Recover any runs left `running` by a prior crash/restart.
  void recoverInFlightRuns();
}
