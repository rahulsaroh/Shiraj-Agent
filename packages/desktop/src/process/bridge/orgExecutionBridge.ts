/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { OrgTurnSnapshot } from '@/types/organization';
import type { IResponseMessage } from '@/common/adapter/ipcBridge';
import { BrowserWindow, ipcMain } from 'electron';
import { createLogger } from '@/common/utils/logger';
const logger = createLogger('orgExecutionBridge');
import { projectOrgRun, sortRunsForInbox } from '@/common/types/run/durableRun';
import { bridge } from '@/common/platform/bridge';
import type { OrgEngineContext } from '../services/org/orgExecutionEngine';
import {
  parseOrgAttachments,
  cancelRun,
  executeDirective,
  recoverInFlightRuns,
  resumeRun,
  isEngineBusy,
} from '../services/org/orgExecutionEngine';
import {
  canResumeOrgDirective,
  resolveOrgDirectivePermission,
  runOrgDirectiveStep,
} from '../services/org/orgExecutionService';
import { registerOrgRunNotifications } from '../services/org/orgRunNotificationService';
import { startOrgMainScheduler } from '../services/org/orgMainScheduler';
import { executeOrgStateTool, triggerReadyDependentTasksInMain } from '../services/org/orgStateToolExecutor';
import { orgRunManager } from '../services/org/orgRunManager';
import { getPendingOrgPermissionsByRun } from '../services/org/orgPermissionBroker';
import { orgTaskService } from '../services/org/orgTaskService';
import { getTeamScopingManager } from '../services/teamwork/scopingManager';
import { orgFolderGrantService } from '../services/org/orgFolderGrantService';
import type { FolderGrantInput } from '@/common/types/run/folderGrant';
import { orgStorageService } from '../services/org/orgStorageService';
import { emitOrgEvent, setOrgEventBroadcast, type OrgEvent } from '../services/org/orgEventBus';
import { orgMobilePushService } from '../services/org/orgMobilePush';

let registered = false;

/** True once the WebSocket (mobile/WebUI) providers below have been registered. */
let remoteProvidersRegistered = false;

const APPROVED_SCOPING_STATUSES = new Set(['executing', 'auditing', 'verified']);

/** Derive approved-plan milestone names per team from active scoping state or durable milestone tasks. */
export async function resolvePlanMilestonesByTeam(teamIds: Iterable<string>): Promise<Map<string, string[]>> {
  const byTeam = new Map<string, string[]>();
  const scopingManager = getTeamScopingManager();
  const missingTeamIds: string[] = [];
  for (const teamId of teamIds) {
    const state = scopingManager.getState(teamId);
    if (state) {
      if (APPROVED_SCOPING_STATUSES.has(state.status) && state.plan?.milestones?.length) {
        const titles = state.plan.milestones.map((m) => m.title.trim()).filter(Boolean);
        if (titles.length > 0) byTeam.set(teamId, titles);
      }
      continue;
    }
    missingTeamIds.push(teamId);
  }
  await Promise.all(
    missingTeamIds.map(async (teamId) => {
      try {
        const { tasks } = await orgTaskService.listTasks({
          teamId,
          limit: -1,
          sortBy: 'recent_activity',
          sortDir: 'asc',
        });
        const titles = tasks
          .filter((task) => Boolean(task.milestoneId) && task.id === `${teamId}:m:${task.milestoneId}`)
          .map((task) => task.title.trim())
          .filter(Boolean);
        if (titles.length > 0) byTeam.set(teamId, titles);
      } catch {
        // Best-effort read-model enrichment; never fail org:listRuns.
      }
    })
  );
  return byTeam;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function parseRunDirectiveParams(params: unknown): OrgEngineContext | null {
  if (!isRecord(params)) return null;
  const { directive, fromNodeId, toNodeId, idempotencyKey } = params;
  if (typeof directive !== 'string' || !directive.trim() || directive.length > 10000) return null;
  if (typeof fromNodeId !== 'string' || !fromNodeId || fromNodeId.length > 128) return null;
  if (typeof toNodeId !== 'string' || !toNodeId || toNodeId.length > 128) return null;
  if (typeof idempotencyKey !== 'string' || !idempotencyKey || idempotencyKey.length > 256) return null;
  const depthRaw = params.depth;
  const depth = typeof depthRaw === 'number' && Number.isFinite(depthRaw) ? Math.max(0, Math.floor(depthRaw)) : 0;
  const priority = params.priority;
  const targetType = params.targetType;
  const files = parseOrgAttachments(params.files);
  return {
    fromNodeId,
    toNodeId,
    directive,
    depth,
    idempotencyKey,
    ...(typeof params.projectId === 'string' ? { projectId: params.projectId } : {}),
    ...(typeof params.departmentId === 'string' ? { departmentId: params.departmentId } : {}),
    ...(typeof params.teamId === 'string' ? { teamId: params.teamId } : {}),
    ...(targetType === 'ceo' ||
    targetType === 'department_head' ||
    targetType === 'project_head' ||
    targetType === 'team_lead' ||
    targetType === 'member'
      ? { targetType }
      : {}),
    ...(typeof params.targetId === 'string' && params.targetId ? { targetId: params.targetId } : {}),
    ...(typeof params.backendConversationId === 'string' && params.backendConversationId
      ? { backendConversationId: params.backendConversationId }
      : {}),
    ...(typeof params.assistantId === 'string' && params.assistantId.length <= 256
      ? { assistantId: params.assistantId }
      : {}),
    ...(isRecord(params.assistantModel) &&
    typeof params.assistantModel.modelId === 'string' &&
    params.assistantModel.modelId.trim() &&
    params.assistantModel.modelId.length <= 512
      ? {
          assistantModel: {
            modelId: params.assistantModel.modelId,
            ...(typeof params.assistantModel.providerId === 'string' && params.assistantModel.providerId.length <= 256
              ? { providerId: params.assistantModel.providerId }
              : {}),
          },
        }
      : {}),
    ...(typeof params.assistantThoughtLevel === 'string' &&
    params.assistantThoughtLevel.trim() &&
    params.assistantThoughtLevel.length <= 128
      ? { assistantThoughtLevel: params.assistantThoughtLevel }
      : {}),
    ...(files?.length ? { files } : {}),
    ...(typeof params.systemPrompt === 'string' && params.systemPrompt.length <= 20000
      ? { systemPrompt: params.systemPrompt }
      : {}),
    ...(typeof params.sessionContext === 'string' &&
    params.sessionContext.trim() &&
    params.sessionContext.length <= 20000
      ? { sessionContext: params.sessionContext }
      : {}),
    ...(typeof params.historyFallback === 'string' && params.historyFallback.trim()
      ? { historyFallback: params.historyFallback.slice(-24_000) }
      : {}),
    ...(priority === 'low' || priority === 'normal' || priority === 'high' || priority === 'urgent'
      ? { priority }
      : {}),
  };
}

export function registerOrgExecutionBridge(): void {
  if (registered) return;
  registered = true;
  // Keep the startup scan single-shot. A renderer querying recovery later must
  // not mark work started by this process as interrupted.
  const startupRecovery = recoverInFlightRuns();
  void startupRecovery.catch((error: unknown) => logger.error('[orgExecutionBridge] Startup recovery failed:', error));
  // Automation (cron jobs + recurring tasks) runs in main, windows or not.
  startOrgMainScheduler();
  registerOrgRunNotifications();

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
      const stopTracking = trackDirectiveRenderer(event, `run-${ctx.idempotencyKey}`);
      try {
        await startupRecovery;
        const result = await executeDirective({ ...ctx, runStep: runOrgDirectiveStep });
        return result.success ? { ok: true, data: result } : { ok: false, data: result, error: result.summary };
      } catch (err) {
        logger.error('[orgExecutionBridge] org:runDirective failed:', err);
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      } finally {
        stopTracking();
      }
    }
  );

  ipcMain.handle(
    'org:executeStateTool',
    async (_event, params: unknown): Promise<{ ok: boolean; data?: unknown; error?: string }> => {
      if (!isRecord(params) || typeof params.tool !== 'string' || !isRecord(params.args)) {
        return { ok: false, error: 'Invalid org:executeStateTool arguments' };
      }
      try {
        // User-initiated UI actions (proposal approval, task dispatch) run
        // with Root CEO authority in main; per-role MCP sessions keep their
        // own role checks inside the bridge server.
        const result = await executeOrgStateTool(params.tool, params.args, {
          role: 'ceo',
          agentId: typeof params.agentId === 'string' ? params.agentId : undefined,
          deptId: typeof params.deptId === 'string' ? params.deptId : undefined,
          projectId: typeof params.projectId === 'string' ? params.projectId : undefined,
        });
        return { ok: true, data: result };
      } catch (err) {
        logger.error('[orgExecutionBridge] org:executeStateTool failed:', err);
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
  );

  ipcMain.handle('org:decideDirectivePermission', (_event, params: unknown): { ok: boolean } => {
    if (!isRecord(params) || typeof params.requestId !== 'string' || typeof params.allowed !== 'boolean') {
      return { ok: false };
    }
    const ok = resolveOrgDirectivePermission(params.requestId, {
      allowed: params.allowed,
      optionId: typeof params.optionId === 'string' ? params.optionId : undefined,
      channel: typeof params.channel === 'string' ? params.channel : undefined,
    });
    return { ok };
  });

  ipcMain.handle(
    'org:triggerReadyDependentTasks',
    async (_event, params: unknown): Promise<{ ok: boolean; data?: string[]; error?: string }> => {
      if (!isRecord(params) || typeof params.completedTaskId !== 'string') {
        return { ok: false, error: 'Invalid org:triggerReadyDependentTasks arguments' };
      }
      try {
        const dispatched = await triggerReadyDependentTasksInMain(params.completedTaskId);
        return { ok: true, data: dispatched };
      } catch (err) {
        logger.error('[orgExecutionBridge] org:triggerReadyDependentTasks failed:', err);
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
      const stopTracking = trackDirectiveRenderer(event, params.runId);
      try {
        await startupRecovery;
        const executor = (await canResumeOrgDirective(params.runId)) ? runOrgDirectiveStep : undefined;
        const result = await resumeRun(params.runId, executor);
        return {
          ok: result?.success ?? false,
          data: result ?? null,
          error: result?.success ? undefined : (result?.summary ?? 'Run not found'),
        };
      } catch (err) {
        logger.error('[orgExecutionBridge] org:resumeRun failed:', err);
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      } finally {
        stopTracking();
      }
    }
  );

  ipcMain.handle(
    'org:recoverRuns',
    async (): Promise<{ ok: boolean; data?: { interrupted: number; resumed: number }; error?: string }> => {
      try {
        const result = await startupRecovery;
        return { ok: true, data: result };
      } catch (err) {
        logger.error('[orgExecutionBridge] org:recoverRuns failed:', err);
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
  );

  ipcMain.handle('org:listFolderGrants', async (_event, projectId: unknown) => {
    if (typeof projectId !== 'string' || !projectId) throw new Error('Folder grants require a project id');
    return orgFolderGrantService.list(projectId);
  });

  ipcMain.handle('org:createFolderGrant', async (_event, input: unknown) => {
    const grantInput = input as FolderGrantInput;
    if (!grantInput || typeof grantInput.projectId !== 'string' || typeof grantInput.rootPath !== 'string') {
      throw new Error('Invalid folder grant request');
    }
    return orgFolderGrantService.create({
      projectId: grantInput.projectId,
      rootPath: grantInput.rootPath,
      scope: grantInput.scope === 'read' ? 'read' : 'write',
      ttlMinutes: typeof grantInput.ttlMinutes === 'number' ? grantInput.ttlMinutes : undefined,
    });
  });

  // org:revokeFolderGrant is handled in orgBridge.ts (supports both grant IDs and department folder paths).

  ipcMain.handle('org:listRuns', async () => {
    await startupRecovery;
    const [rows, parents] = await Promise.all([orgRunManager.listRuns(), orgRunManager.listDirectiveParents()]);
    const pendingByRun = getPendingOrgPermissionsByRun();
    const teamIds = new Set(rows.map((row) => row.teamId).filter((id): id is string => Boolean(id)));
    const planByTeam = await resolvePlanMilestonesByTeam(teamIds);
    return sortRunsForInbox(
      rows.map((row) =>
        projectOrgRun({
          ...row,
          parentDirectiveId: parents.get(row.directiveId),
          pendingPermission: pendingByRun.get(row.runId),
          planSummary: row.teamId ? planByTeam.get(row.teamId) : undefined,
        })
      )
    );
  });

  ipcMain.handle(
    'org:getRunState',
    async (event, params: { runId?: string }): Promise<{ ok: boolean; data?: unknown; error?: string }> => {
      trackRenderer(event);
      try {
        await startupRecovery;
        if (params?.runId) {
          const row = await orgRunManager.getRun(params.runId);
          return { ok: true, data: row ?? null };
        }
        const [running, interrupted] = await Promise.all([
          orgRunManager.listRunningRuns(),
          orgRunManager.listRunsByStatus('interrupted'),
        ]);
        return { ok: true, data: { running, interrupted, busy: isEngineBusy() } };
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
        await orgStorageService.importLegacyBundle(params.bundle, {
          verifyWorkspaces: async ({ hierarchy, projects, members, cronJobs, conversations }) => {
            const { resolveEffectiveScope } = await import('../services/org/orgScope');
            const paths = new Set<string>();
            const pending: unknown[] = [hierarchy, projects, members, cronJobs, conversations];
            while (pending.length > 0) {
              const value = pending.pop();
              if (Array.isArray(value)) {
                for (const item of value) pending.push(item);
              } else if (isRecord(value)) {
                if (typeof value.workspacePath === 'string' && value.workspacePath.trim())
                  paths.add(value.workspacePath);
                if (Array.isArray(value.workspacePaths)) {
                  for (const item of value.workspacePaths) {
                    if (typeof item === 'string' && item.trim()) paths.add(item);
                  }
                }
                for (const item of Object.values(value)) pending.push(item);
              }
            }
            for (const workspace of paths) await resolveEffectiveScope(workspace);
          },
        });
        return { ok: true };
      } catch (err) {
        logger.error('[orgExecutionBridge] org:exportLocalStorage failed:', err);
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
  );

  // --- Org execution event broadcast (main -> renderer) ---------------------
  const orgRenderers = new Set<Electron.WebContents>();
  type LiveSnapshot = Extract<OrgTurnSnapshot, { status: 'running' }>;
  const directiveRenderers = new Set<{ sender: Electron.WebContents; runId: string; snapshot: LiveSnapshot }>();
  const activeWorkingByConvId = new Map<string, { senderWebContentsId?: number; updatedAt: number }>();
  const watchedWorkingSenders = new Map<number, () => void>();

  const clearWorkingForSender = (senderId: number, unregister = false): void => {
    if (unregister) {
      const cleanup = watchedWorkingSenders.get(senderId);
      watchedWorkingSenders.delete(senderId);
      cleanup?.();
    }
    const removed: string[] = [];
    for (const [convId, entry] of activeWorkingByConvId.entries()) {
      if (entry.senderWebContentsId === senderId) {
        activeWorkingByConvId.delete(convId);
        removed.push(convId);
      }
    }
    if (removed.length > 0) {
      const remaining = [...activeWorkingByConvId.keys()];
      for (const conversationId of removed) {
        emitOrgEvent('org.workingStateChanged', {
          conversationId,
          working: false,
          workingConversationIds: remaining,
          senderWebContentsId: senderId,
          timestamp: Date.now(),
        });
      }
    }
  };

  ipcMain.handle('org:setWorkingState', (event, params: unknown): boolean => {
    trackRenderer(event);
    if (!isRecord(params) || typeof params.conversationId !== 'string' || typeof params.working !== 'boolean') {
      return false;
    }
    const conversationId = params.conversationId.trim();
    if (!conversationId || conversationId.length > 256) return false;
    const sender = senderOf(event);
    const senderId = typeof sender?.id === 'number' ? sender.id : undefined;

    if (params.working) {
      activeWorkingByConvId.set(conversationId, { senderWebContentsId: senderId, updatedAt: Date.now() });
      if (sender && senderId !== undefined && !watchedWorkingSenders.has(senderId) && !sender.isDestroyed()) {
        const handleReload = (_navEvent: unknown, _url: string, isInPlace: boolean, isMainFrame: boolean) => {
          if (isMainFrame && !isInPlace) clearWorkingForSender(senderId, false);
        };
        const handleDestroyed = () => clearWorkingForSender(senderId, true);
        sender.on('did-start-navigation', handleReload);
        sender.once('destroyed', handleDestroyed);
        watchedWorkingSenders.set(senderId, () => {
          if (!sender.isDestroyed()) {
            sender.removeListener('did-start-navigation', handleReload);
          }
        });
      }
    } else {
      activeWorkingByConvId.delete(conversationId);
    }

    emitOrgEvent('org.workingStateChanged', {
      conversationId,
      working: params.working,
      workingConversationIds: [...activeWorkingByConvId.keys()],
      ...(senderId !== undefined ? { senderWebContentsId: senderId } : {}),
      timestamp: Date.now(),
    });
    return true;
  });

  ipcMain.handle('org:getActiveWorking', (event): { conversationIds: string[]; runIds: string[] } => {
    trackRenderer(event);
    return {
      conversationIds: [...activeWorkingByConvId.keys()],
      runIds: [...new Set([...directiveRenderers].map((entry) => entry.runId))],
    };
  });

  ipcMain.handle('org:readTurn', async (event, runId: unknown): Promise<OrgTurnSnapshot | null> => {
    trackRenderer(event);
    if (typeof runId !== 'string' || !runId.startsWith('run-') || runId.length > 256) return null;
    // Allow any open app window (main window or pop-out card) to observe live running turns.
    const active = [...directiveRenderers].find((entry) => entry.runId === runId);
    if (active) return active.snapshot;
    const row = await orgRunManager.getRun(runId);
    if (row?.status !== 'completed' || !isRecord(row.resultPayload)) return null;
    const result = row.resultPayload;
    if (typeof result.summary !== 'string' || !result.summary) return null;
    return {
      status: 'completed',
      completedAt: row.completedAt ?? row.updatedAt,
      summary: result.summary,
      conversationId: typeof result.conversationId === 'string' ? result.conversationId : undefined,
      tokenUsage: isRecord(result.tokenUsage)
        ? (result.tokenUsage as unknown as import('@/common/config/storage').TokenUsageData)
        : undefined,
      contextLimit: typeof result.contextLimit === 'number' ? result.contextLimit : undefined,
    };
  });
  const senderOf = (e: unknown): Electron.WebContents | undefined => (e as { sender?: Electron.WebContents })?.sender;
  const trackRenderer = (e: unknown): void => {
    const s = senderOf(e);
    if (s) orgRenderers.add(s);
  };
  const collectLiveAppWebContents = (): Set<Electron.WebContents> => {
    const targets = new Set<Electron.WebContents>();
    for (const wc of orgRenderers) {
      if (!wc.isDestroyed()) targets.add(wc);
      else orgRenderers.delete(wc);
    }
    for (const { sender } of directiveRenderers) {
      if (!sender.isDestroyed()) targets.add(sender);
    }
    if (typeof BrowserWindow?.getAllWindows === 'function') {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
          targets.add(win.webContents);
        }
      }
    }
    return targets;
  };
  const trackDirectiveRenderer = (event: unknown, runId: string): (() => void) => {
    const sender = senderOf(event);
    if (!sender) return () => {};
    const snapshot: LiveSnapshot = { status: 'running', seq: 0, tools: [], thought: '', content: '' };
    const subscription = { sender, runId, snapshot };
    directiveRenderers.add(subscription);
    return () => {
      directiveRenderers.delete(subscription);
      const endedPayload = JSON.stringify({ type: 'org.directiveEnded', payload: { runId } });
      for (const wc of collectLiveAppWebContents()) {
        try {
          if (!wc.isDestroyed()) wc.send('org:event', endedPayload);
        } catch {
          // A closing window must not change the directive's outcome.
        }
      }
    };
  };
  const broadcastOrgEvent = (event: OrgEvent): void => {
    if (event.type === 'org.directiveActivity' && isRecord(event.payload)) {
      const activity = event.payload;
      for (const { runId, snapshot } of directiveRenderers) {
        if (runId !== activity.runId) continue;
        snapshot.seq = event.seq;
        if (activity.phase === 'tool' && isRecord(activity.toolFrame)) {
          snapshot.tools.push(activity.toolFrame as unknown as IResponseMessage);
          if (snapshot.tools.length > 128) snapshot.tools.shift();
        } else if (activity.phase === 'thought' && typeof activity.text === 'string') {
          snapshot.thought = activity.text;
        } else if (activity.phase === 'responding' && typeof activity.text === 'string') {
          snapshot.content = (activity.replace ? '' : snapshot.content) + activity.text;
        } else if (activity.phase === 'usage' && isRecord(activity.tokenUsage)) {
          snapshot.tokenUsage = activity.tokenUsage as unknown as import('@/common/config/storage').TokenUsageData;
          if (typeof activity.contextLimit === 'number') {
            snapshot.contextLimit = activity.contextLimit;
          }
        }
      }
    }
    const senderWebContentsId =
      isRecord(event.payload) && typeof event.payload.senderWebContentsId === 'number'
        ? event.payload.senderWebContentsId
        : undefined;
    const recipients = collectLiveAppWebContents();
    const payload = JSON.stringify(event);
    for (const wc of recipients) {
      if (senderWebContentsId !== undefined && wc.id === senderWebContentsId) continue;
      try {
        if (!wc.isDestroyed()) wc.send('org:event', payload);
      } catch {
        // Best-effort broadcast; individual renderer may be gone.
      }
    }
    const toolActivity =
      event.type === 'org.directiveActivity' && isRecord(event.payload) && event.payload.phase === 'tool';
    if (toolActivity) return;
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
        await startupRecovery;
        const result = await executeDirective({ ...ctx, runStep: runOrgDirectiveStep });
        return result.success ? { ok: true, data: result } : { ok: false, data: result, error: result.summary };
      } catch (err) {
        logger.error('[orgExecutionBridge] remote org:runDirective failed:', err);
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    });

    bridge.subscribe('org:getRunState', async (params: unknown) => {
      try {
        await startupRecovery;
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
      if (!runId) return { ok: false, error: 'Invalid org:runDirective arguments' };
      try {
        await startupRecovery;
        const executor = (await canResumeOrgDirective(runId)) ? runOrgDirectiveStep : undefined;
        const result = await resumeRun(runId, executor);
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
}
