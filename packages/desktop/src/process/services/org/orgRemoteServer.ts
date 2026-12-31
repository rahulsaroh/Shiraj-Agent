/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import http, { type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { OrgDepartmentFolderRequest } from '@/common/types/platform/electron';
import type { OrgAgentMember, OrgProject, OrgStorageBundle } from '@/types/organization';
import type { OrgReportPeriod, OrgTaskFilter } from '@/types/orgTasks';
import { changeDepartmentFolder } from '../../bridge/orgBridge';
import { handleOrgToolRequest, type OrgRole } from '../../resources/builtinMcp/orgBridgeServer';
import { OrgFolderTools } from './folderTools';
import {
  authenticateSessionToken,
  canGrantAccessProject,
  canGrantPerformAction,
  checkGrantBudget,
  COMPANION_ALLOWED_ACTIONS,
  filterBundleForGrant,
  recordGrantTokenUsage,
  redeemPairingCode,
  resolveCrossOsSubpath,
  type OrgAccessGrant,
} from './orgAccessControl';
import {
  companionSyncService as defaultCompanionSyncService,
  type CompanionEventInput,
  type CompanionSyncService,
} from '../ecosystem/companionSyncService';
import {
  healthSyncConnector as defaultHealthSyncConnector,
  type GymMentorWatchMessage,
  type HealthConnectPayload,
  type HealthSyncConnector,
} from '../connectors/healthSyncConnector';
import { orgTelegramService } from './orgTelegramService';
import { getMasterRoot } from './orgScope';
import { assertWithinScope } from './pathGuard';
import {
  changeMemberClis,
  readBackendTeamMetadata,
  updateBackendTeamMetadata,
  type UpdateBackendTeamMetadataParams,
} from './confined/teamMetadata';
import type { TeamCliChange } from '@/common/team/teamAdmin';
import { isOrgStorageValueTooLarge, isValidOrgStorageKey, orgStorageService } from './orgStorageService';
import {
  orgTaskService,
  type CreateOrgGoalInput,
  type CreateOrgMilestoneInput,
  type CreateOrgTaskInput,
  type SyncBackendTasksInput,
  type UpdateOrgGoalInput,
  type UpdateOrgMilestoneInput,
  type UpdateOrgTaskInput,
} from './orgTaskService';

export type OrgRemoteServerOptions = {
  port?: number;
  host?: string;
  backendPort?: number;
  authenticateWebUi?: (req: IncomingMessage) => Promise<boolean>;
  getBundle?: () => Promise<OrgStorageBundle | null>;
  getMasterRoot?: () => Promise<string | null>;
  companionSyncService?: CompanionSyncService;
  healthSyncConnector?: HealthSyncConnector;
};

export type OrgRemoteServerHandle = {
  port: number;
  url: string;
  stop: () => Promise<void>;
};

const MAX_BODY_BYTES = 6 * 1024 * 1024; // 6 MB (covers 5 MB file write limit + JSON overhead)

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf-8') : (chunk as Buffer);
    totalBytes += buf.length;
    if (totalBytes > MAX_BODY_BYTES) {
      throw new Error('Request payload exceeds maximum allowed size.');
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString('utf-8').trim();
  if (!raw) return {};
  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Request body must be a JSON object.');
  }
  return parsed as Record<string, unknown>;
}

function extractBearerToken(req: IncomingMessage): string | null {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return header.slice('Bearer '.length).trim();
  }
  const alt = req.headers['x-org-session-token'];
  if (typeof alt === 'string' && alt.trim()) {
    return alt.trim();
  }
  return null;
}

const WEBUI_AUTH_CACHE_TTL_MS = 10_000;
const webUiAuthCache = new Map<string, number>();

/**
 * Verify that an incoming browser WebUI request carries a valid authenticated
 * session with the local `aioncore` backend (`/api/auth/user` returns 200).
 * Fails closed when `backendPort` is unavailable or the request is unauthenticated.
 */
async function verifyWebUiSessionWithBackend(req: IncomingMessage, backendPort?: number): Promise<boolean> {
  const port = backendPort ?? (globalThis as typeof globalThis & { __backendPort?: number }).__backendPort;
  if (!port) return false;
  const headers: Record<string, string> = {};
  if (typeof req.headers.cookie === 'string' && req.headers.cookie) {
    headers.cookie = req.headers.cookie;
  }
  if (typeof req.headers.authorization === 'string' && req.headers.authorization) {
    headers.authorization = req.headers.authorization;
  }
  const cacheKey = `${port}:${headers.cookie ?? ''}:${headers.authorization ?? ''}`;
  const now = Date.now();
  const cachedUntil = webUiAuthCache.get(cacheKey);
  if (cachedUntil && cachedUntil > now) {
    return true;
  }
  const ok = await new Promise<boolean>((resolve) => {
    const authReq = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: '/api/auth/user',
        method: 'GET',
        headers,
        timeout: 3000,
      },
      (authRes) => {
        authRes.resume();
        resolve(authRes.statusCode === 200);
      }
    );
    authReq.on('error', () => resolve(false));
    authReq.on('timeout', () => {
      authReq.destroy();
      resolve(false);
    });
    authReq.end();
  });
  if (ok && (headers.cookie || headers.authorization)) {
    webUiAuthCache.set(cacheKey, now + WEBUI_AUTH_CACHE_TTL_MS);
  }
  return ok;
}

async function handleWebUiOrgRequest(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  urlObj: URL,
  deps: {
    loadBundle: () => Promise<OrgStorageBundle | null>;
    loadMasterRoot: () => Promise<string | null>;
  }
): Promise<boolean> {
  const pathname = urlObj.pathname;
  if (!pathname.startsWith('/api/org-remote/webui/')) {
    return false;
  }

  if (method === 'GET' && pathname === '/api/org-remote/webui/master-root') {
    const masterRoot = await deps.loadMasterRoot();
    sendJson(res, 200, { masterRoot });
    return true;
  }

  if (method === 'POST' && pathname === '/api/org-remote/webui/assert-within-scope') {
    const body = await readJsonBody(req);
    const targetPath = typeof body.targetPath === 'string' ? body.targetPath : '';
    const allowedRoot = typeof body.allowedRoot === 'string' ? body.allowedRoot : undefined;
    if (!targetPath) {
      sendJson(res, 200, { allowed: false, reason: 'empty target path', resolved: targetPath });
      return true;
    }
    const result = await assertWithinScope(targetPath, allowedRoot);
    sendJson(res, 200, result);
    return true;
  }

  if (method === 'POST' && pathname === '/api/org-remote/webui/department-folder') {
    const body = await readJsonBody(req);
    if (typeof body.folder !== 'string' || !body.folder.trim()) {
      sendJson(res, 400, { success: false, error: 'Department folder path is required.' });
      return true;
    }
    const result = await changeDepartmentFolder(body as unknown as OrgDepartmentFolderRequest);
    sendJson(res, 200, result);
    return true;
  }

  if (method === 'POST' && pathname === '/api/org-remote/webui/execute-tool') {
    const body = await readJsonBody(req);
    if (typeof body.tool !== 'string' || !body.tool.trim()) {
      sendJson(res, 400, { success: false, error: 'Tool name is required.' });
      return true;
    }
    const args =
      body.args && typeof body.args === 'object' && !Array.isArray(body.args)
        ? (body.args as Record<string, unknown>)
        : {};
    const result = await handleOrgToolRequest({
      tool: body.tool.trim(),
      args,
      role: (typeof body.role === 'string' ? body.role : 'ceo') as OrgRole,
      deptId: typeof body.deptId === 'string' ? body.deptId : undefined,
      projectId: typeof body.projectId === 'string' ? body.projectId : undefined,
      deptWorkspacePath: typeof body.deptWorkspacePath === 'string' ? body.deptWorkspacePath : undefined,
    });
    sendJson(res, 200, result);
    return true;
  }

  if (method === 'GET' && pathname === '/api/org-remote/webui/bundle') {
    const bundle = await deps.loadBundle();
    sendJson(res, 200, { bundle });
    return true;
  }

  if (method === 'POST' && pathname === '/api/org-remote/webui/bundle') {
    const body = await readJsonBody(req);
    const bundle = body.bundle;
    if (!bundle || typeof bundle !== 'object') {
      sendJson(res, 400, { success: false, error: 'bundle object is required.' });
      return true;
    }
    const success = await orgStorageService.saveFullBundle(bundle as OrgStorageBundle);
    sendJson(res, 200, { success });
    return true;
  }

  if (method === 'GET' && pathname === '/api/org-remote/webui/data') {
    const key = urlObj.searchParams.get('key') ?? '';
    if (!key || key === 'master_root' || key === 'master_root_configured' || !isValidOrgStorageKey(key, false)) {
      sendJson(res, 400, { value: null, error: 'Invalid or restricted storage key.' });
      return true;
    }
    const value = await orgStorageService.loadData(key, false);
    sendJson(res, 200, { value });
    return true;
  }

  if (method === 'POST' && pathname === '/api/org-remote/webui/data') {
    const body = await readJsonBody(req);
    const key = typeof body.key === 'string' ? body.key : '';
    const value = typeof body.value === 'string' ? body.value : null;
    if (
      !key ||
      value === null ||
      key === 'master_root' ||
      key === 'master_root_configured' ||
      !isValidOrgStorageKey(key, false) ||
      isOrgStorageValueTooLarge(key, value)
    ) {
      sendJson(res, 400, { success: false, error: 'Invalid, restricted, or oversized storage payload.' });
      return true;
    }
    const deletedIds = Array.isArray(body.deletedIds)
      ? body.deletedIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0).slice(0, 500)
      : undefined;
    const replaceAll = body.replaceAll === true ? true : undefined;
    const saveOptions =
      deletedIds?.length || replaceAll
        ? { ...(deletedIds?.length ? { deletedIds } : {}), ...(replaceAll ? { replaceAll } : {}) }
        : undefined;
    const success = await orgStorageService.saveData(key, value, false, saveOptions);
    sendJson(res, 200, { success });
    return true;
  }

  if (method === 'GET' && pathname === '/api/org-remote/webui/members') {
    const members = await orgStorageService.getMembers();
    sendJson(res, 200, { members });
    return true;
  }

  if (method === 'POST' && pathname === '/api/org-remote/webui/members') {
    const body = await readJsonBody(req);
    if (!Array.isArray(body.members)) {
      sendJson(res, 400, { success: false, error: 'members array is required.' });
      return true;
    }
    const success = await orgStorageService.saveMembers(body.members as OrgAgentMember[]);
    sendJson(res, 200, { success });
    return true;
  }

  if (method === 'POST' && pathname === '/api/org-remote/webui/team-metadata') {
    const body = await readJsonBody(req);
    const ids = Array.isArray(body.ids) ? body.ids.filter((id): id is string => typeof id === 'string') : [];
    const metadata = await readBackendTeamMetadata(ids);
    sendJson(res, 200, { metadata });
    return true;
  }

  if (method === 'POST' && pathname === '/api/org-remote/webui/team-update') {
    const body = await readJsonBody(req);
    if (typeof body.id !== 'string' || !body.id.trim()) {
      sendJson(res, 400, { success: false, error: 'team id is required.' });
      return true;
    }
    await updateBackendTeamMetadata(body as unknown as UpdateBackendTeamMetadataParams);
    sendJson(res, 200, { success: true });
    return true;
  }

  if (method === 'POST' && pathname === '/api/org-remote/webui/team-change-member-clis') {
    const body = await readJsonBody(req);
    if (typeof body.id !== 'string' || !body.id.trim() || !Array.isArray(body.changes)) {
      sendJson(res, 400, { success: false, error: 'team id and changes array are required.' });
      return true;
    }
    await changeMemberClis(body.id, body.changes as TeamCliChange[]);
    sendJson(res, 200, { success: true });
    return true;
  }

  if (method === 'GET' && pathname === '/api/org-remote/webui/projects') {
    const modeParam = urlObj.searchParams.get('mode');
    const mode = modeParam === 'workplace' || modeParam === 'organization' ? modeParam : undefined;
    const projects = await orgStorageService.getProjects(mode);
    sendJson(res, 200, { projects });
    return true;
  }

  if (method === 'POST' && pathname === '/api/org-remote/webui/projects') {
    const body = await readJsonBody(req);
    if (!Array.isArray(body.projects)) {
      sendJson(res, 400, { success: false, error: 'projects array is required.' });
      return true;
    }
    const mode = body.mode === 'workplace' || body.mode === 'organization' ? body.mode : undefined;
    const deletedProjectId = typeof body.deletedProjectId === 'string' ? body.deletedProjectId : undefined;
    const success = await orgStorageService.saveProjects(body.projects as OrgProject[], mode, deletedProjectId);
    sendJson(res, 200, { success });
    return true;
  }

  if (method === 'POST' && pathname === '/api/org-remote/webui/tasks/list') {
    const body = await readJsonBody(req);
    const result = await orgTaskService.listTasks(body as OrgTaskFilter);
    sendJson(res, 200, result);
    return true;
  }

  if (method === 'POST' && pathname === '/api/org-remote/webui/tasks/get') {
    const body = await readJsonBody(req);
    if (typeof body.id !== 'string' || !body.id) {
      sendJson(res, 400, { error: 'Invalid task id' });
      return true;
    }
    const task = await orgTaskService.getTask(body.id);
    sendJson(res, 200, { task });
    return true;
  }

  if (method === 'POST' && pathname === '/api/org-remote/webui/tasks/events') {
    const body = await readJsonBody(req);
    if (typeof body.taskId !== 'string' || !body.taskId) {
      sendJson(res, 400, { error: 'Invalid task id' });
      return true;
    }
    const events = await orgTaskService.getTaskEvents(body.taskId);
    sendJson(res, 200, { events });
    return true;
  }

  if (method === 'POST' && pathname === '/api/org-remote/webui/tasks/create') {
    const body = await readJsonBody(req);
    const task = await orgTaskService.createTask(body as unknown as CreateOrgTaskInput);
    sendJson(res, 200, task);
    return true;
  }

  if (method === 'POST' && pathname === '/api/org-remote/webui/tasks/update') {
    const body = await readJsonBody(req);
    const task = await orgTaskService.updateTask(body as unknown as UpdateOrgTaskInput);
    sendJson(res, 200, task);
    return true;
  }

  if (method === 'POST' && pathname === '/api/org-remote/webui/tasks/delete') {
    const body = await readJsonBody(req);
    if (typeof body.id !== 'string' || !body.id) {
      sendJson(res, 400, { error: 'Invalid task id' });
      return true;
    }
    const success = await orgTaskService.deleteTask(body.id);
    sendJson(res, 200, { success });
    return true;
  }

  if (method === 'POST' && pathname === '/api/org-remote/webui/tasks/sync-backend') {
    const body = await readJsonBody(req);
    const tasks = await orgTaskService.syncBackendTasks(body as unknown as SyncBackendTasksInput);
    sendJson(res, 200, { tasks });
    return true;
  }

  if (method === 'POST' && pathname === '/api/org-remote/webui/tasks/report') {
    const body = await readJsonBody(req);
    const report = await orgTaskService.getDashboardReport(
      body as unknown as {
        period: OrgReportPeriod;
        customStart?: number;
        customEnd?: number;
        departmentId?: string;
        projectId?: string;
        teamId?: string;
        departmentNames?: Record<string, string>;
        projectNames?: Record<string, string>;
        memberNames?: Record<string, string>;
      }
    );
    sendJson(res, 200, report);
    return true;
  }

  if (method === 'GET' && pathname === '/api/org-remote/webui/goals') {
    const goals = await orgTaskService.listGoals();
    sendJson(res, 200, { goals });
    return true;
  }

  if (method === 'POST' && pathname === '/api/org-remote/webui/goals/create') {
    const body = await readJsonBody(req);
    const goal = await orgTaskService.createGoal(body as unknown as CreateOrgGoalInput);
    sendJson(res, 200, goal);
    return true;
  }

  if (method === 'POST' && pathname === '/api/org-remote/webui/goals/update') {
    const body = await readJsonBody(req);
    const goal = await orgTaskService.updateGoal(body as unknown as UpdateOrgGoalInput);
    sendJson(res, 200, goal);
    return true;
  }

  if (method === 'POST' && pathname === '/api/org-remote/webui/goals/delete') {
    const body = await readJsonBody(req);
    if (typeof body.id !== 'string' || !body.id) {
      sendJson(res, 400, { error: 'Invalid goal id' });
      return true;
    }
    const success = await orgTaskService.deleteGoal(body.id);
    sendJson(res, 200, { success });
    return true;
  }

  if (method === 'POST' && pathname === '/api/org-remote/webui/milestones/create') {
    const body = await readJsonBody(req);
    const milestone = await orgTaskService.createMilestone(body as unknown as CreateOrgMilestoneInput);
    sendJson(res, 200, milestone);
    return true;
  }

  if (method === 'POST' && pathname === '/api/org-remote/webui/milestones/update') {
    const body = await readJsonBody(req);
    const milestone = await orgTaskService.updateMilestone(body as unknown as UpdateOrgMilestoneInput);
    sendJson(res, 200, milestone);
    return true;
  }

  if (method === 'POST' && pathname === '/api/org-remote/webui/milestones/delete') {
    const body = await readJsonBody(req);
    if (typeof body.id !== 'string' || !body.id) {
      sendJson(res, 400, { error: 'Invalid milestone id' });
      return true;
    }
    const success = await orgTaskService.deleteMilestone(body.id);
    sendJson(res, 200, { success });
    return true;
  }

  if (method === 'POST' && pathname === '/api/org-remote/webui/telegram/send-digest') {
    const body = await readJsonBody(req);
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!text) {
      sendJson(res, 400, { delivered: false, error: 'Digest text is required.' });
      return true;
    }
    const delivered = await orgTelegramService.sendNotification(text);
    sendJson(res, 200, {
      delivered,
      ...(delivered ? {} : { error: 'Telegram bot is disabled, missing token, or has no authorized recipients.' }),
    });
    return true;
  }

  sendJson(res, 404, { error: 'NOT_FOUND' });
  return true;
}

function findProjectForGrant(
  bundle: OrgStorageBundle | null,
  grant: OrgAccessGrant,
  projectId: unknown
): { ok: true; project: OrgProject; workspacePath: string } | { ok: false; status: number; error: string } {
  if (typeof projectId !== 'string' || !projectId.trim()) {
    return { ok: false, status: 400, error: 'Missing or invalid projectId.' };
  }
  const projects = bundle?.projects ?? [];
  const project = projects.find((p) => p.id === projectId.trim());
  if (!project) {
    return { ok: false, status: 404, error: 'Project not found.' };
  }
  if (!canGrantAccessProject(grant, project)) {
    return { ok: false, status: 403, error: 'Access denied for this project.' };
  }
  if (!project.workspacePath || typeof project.workspacePath !== 'string') {
    return { ok: false, status: 400, error: 'Project has no workspace folder configured on host.' };
  }
  return { ok: true, project, workspacePath: project.workspacePath };
}

/**
 * Start the loopback HTTP server for Organization remote clients.
 * Exposed to LAN clients strictly via web-host's `/api/org-remote/*` proxy.
 */
export async function startOrgRemoteServer(opts: OrgRemoteServerOptions = {}): Promise<OrgRemoteServerHandle> {
  const loadBundle = opts.getBundle ?? (() => orgStorageService.getFullBundle());
  const loadMasterRoot = opts.getMasterRoot ?? (() => getMasterRoot());
  const companionSync = opts.companionSyncService ?? defaultCompanionSyncService;
  const healthSync = opts.healthSyncConnector ?? defaultHealthSyncConnector;
  const verifyWebUi =
    opts.authenticateWebUi ?? ((req: IncomingMessage) => verifyWebUiSessionWithBackend(req, opts.backendPort));

  const server: Server = http.createServer(async (req, res) => {
    try {
      const method = (req.method || 'GET').toUpperCase();
      const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = urlObj.pathname;

      if (method === 'GET' && pathname === '/api/org-remote/health') {
        sendJson(res, 200, { ok: true, hostPlatform: process.platform });
        return;
      }

      if (method === 'GET' && pathname === '/api/org-remote/companion/v1/health') {
        sendJson(res, 200, {
          ok: true,
          protocolVersion: 1,
          serverTime: Date.now(),
          hostPlatform: process.platform,
        });
        return;
      }

      // Authenticated WebUI owner bridge routes (validated against aioncore /api/auth/user)
      if (pathname.startsWith('/api/org-remote/webui/')) {
        const authed = await verifyWebUi(req);
        if (!authed) {
          sendJson(res, 401, { error: 'UNAUTHORIZED', message: 'Authenticated WebUI session required.' });
          return;
        }
        await handleWebUiOrgRequest(req, res, method, urlObj, { loadBundle, loadMasterRoot });
        return;
      }

      if (method === 'POST' && pathname === '/api/org-remote/pair') {
        const body = await readJsonBody(req);
        const code = typeof body.code === 'string' ? body.code : '';
        const deviceName = typeof body.deviceName === 'string' ? body.deviceName : undefined;
        const appId = typeof body.appId === 'string' ? body.appId : undefined;
        const deviceId = typeof body.deviceId === 'string' ? body.deviceId : undefined;
        const transport = typeof body.transport === 'string' ? body.transport : undefined;
        const result = await redeemPairingCode(code, deviceName);
        if (!result) {
          sendJson(res, 401, { error: 'INVALID_PAIRING_CODE', message: 'Pairing code is invalid or expired.' });
          return;
        }
        let pairedDevice: unknown = undefined;
        if (result.grant.role === 'companion') {
          pairedDevice = await companionSync
            .registerPairedDevice({
              deviceId,
              grantId: result.grant.id,
              appId: appId ?? 'companion',
              deviceName: deviceName ?? result.grant.name,
              transport: transport ?? 'tailscale_https',
              scopes: COMPANION_ALLOWED_ACTIONS,
              sessionToken: result.sessionToken,
            })
            .catch((err: unknown): undefined => {
              console.warn('[OrgRemoteServer] Failed to register paired companion device:', err);
              return undefined;
            });
        }
        sendJson(res, 200, {
          sessionToken: result.sessionToken,
          grant: result.grant,
          ...(pairedDevice ? { device: pairedDevice } : {}),
          hostPlatform: process.platform,
        });
        return;
      }

      // Authenticate all remaining routes
      const token = extractBearerToken(req);
      const grant = token ? await authenticateSessionToken(token) : null;
      if (!grant) {
        sendJson(res, 401, { error: 'UNAUTHORIZED', message: 'Valid organization session token required.' });
        return;
      }

      // --- Companion Sync Protocol v1 (least-privilege mobile/watch endpoints) ---
      if (method === 'POST' && pathname === '/api/org-remote/companion/v1/sync') {
        if (!canGrantPerformAction(grant, 'telemetry:write')) {
          sendJson(res, 403, { error: 'FORBIDDEN', message: 'Companion telemetry:write scope required.' });
          return;
        }
        const body = await readJsonBody(req);
        const deviceId = typeof body.deviceId === 'string' && body.deviceId.trim() ? body.deviceId.trim() : grant.id;
        const appId = typeof body.appId === 'string' && body.appId.trim() ? body.appId.trim() : 'companion';
        const events = Array.isArray(body.events) ? (body.events as CompanionEventInput[]) : [];
        const result = await companionSync.syncBatch({
          deviceId,
          appId,
          schemaVersion: typeof body.schemaVersion === 'number' ? body.schemaVersion : 1,
          sinceCursor: typeof body.sinceCursor === 'string' ? body.sinceCursor : null,
          events,
        });
        sendJson(res, 200, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/org-remote/companion/v1/events') {
        if (!canGrantPerformAction(grant, 'telemetry:write')) {
          sendJson(res, 403, { error: 'FORBIDDEN', message: 'Companion telemetry:write scope required.' });
          return;
        }
        const body = await readJsonBody(req);
        const deviceId = typeof body.deviceId === 'string' && body.deviceId.trim() ? body.deviceId.trim() : grant.id;
        const appId = typeof body.appId === 'string' && body.appId.trim() ? body.appId.trim() : 'companion';
        const events: CompanionEventInput[] = Array.isArray(body.events)
          ? (body.events as CompanionEventInput[])
          : typeof body.eventId === 'string'
            ? [body as unknown as CompanionEventInput]
            : [];
        const result = await companionSync.ingestEvents({ deviceId, appId, events });
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      if (method === 'POST' && pathname === '/api/org-remote/companion/v1/health-connect') {
        if (!canGrantPerformAction(grant, 'telemetry:write')) {
          sendJson(res, 403, { error: 'FORBIDDEN', message: 'Companion telemetry:write scope required.' });
          return;
        }
        const body = await readJsonBody(req);
        const payload = body as unknown as HealthConnectPayload;
        const ingested = await healthSync.ingestHealthConnectBatch(payload);
        const deviceId = typeof body.deviceId === 'string' && body.deviceId.trim() ? body.deviceId.trim() : grant.id;
        await companionSync
          .ingestEvents({
            deviceId,
            appId: 'android_health_connect',
            events: [
              {
                eventId: `hc:${deviceId}:${ingested.healthLog.dateKey}:${ingested.healthLog.steps}:${ingested.workoutsUpserted}`,
                entityType: 'health_daily',
                entityId: ingested.healthLog.dateKey,
                sourceDevice: 'phone',
                payload: {
                  dateKey: ingested.healthLog.dateKey,
                  steps: ingested.healthLog.steps,
                  sleepHours: ingested.healthLog.sleepHours,
                  restingHr: ingested.healthLog.restingHr,
                  workoutsUpserted: ingested.workoutsUpserted,
                },
              },
            ],
          })
          .catch((): null => null);
        sendJson(res, 200, { ok: true, ...ingested });
        return;
      }

      if (method === 'GET' && pathname === '/api/org-remote/companion/v1/briefing/summary') {
        if (!canGrantPerformAction(grant, 'briefing:read')) {
          sendJson(res, 403, { error: 'FORBIDDEN', message: 'Companion briefing:read scope required.' });
          return;
        }
        const dateParam = urlObj.searchParams.get('date') ?? undefined;
        const summary = await companionSync.getBriefingSummary(dateParam);
        sendJson(res, 200, { ok: true, summary });
        return;
      }

      if (method === 'GET' && pathname === '/api/org-remote/companion/v1/watch/tiles') {
        if (!canGrantPerformAction(grant, 'briefing:read')) {
          sendJson(res, 403, { error: 'FORBIDDEN', message: 'Companion briefing:read scope required.' });
          return;
        }
        const dateParam = urlObj.searchParams.get('date') ?? undefined;
        const tilesPayload = await healthSync.buildWearOsTilesPayload(dateParam);
        sendJson(res, 200, { ok: true, ...tilesPayload });
        return;
      }

      if (method === 'POST' && pathname === '/api/org-remote/companion/v1/watch/connectivity') {
        if (!canGrantPerformAction(grant, 'telemetry:write')) {
          sendJson(res, 403, { error: 'FORBIDDEN', message: 'Companion telemetry:write scope required.' });
          return;
        }
        const body = await readJsonBody(req);
        const msgType = typeof body.type === 'string' ? body.type.trim() : '';
        if (msgType !== 'hr_update' && msgType !== 'standalone_workout_dump' && msgType !== 'active_plan_sync') {
          sendJson(res, 400, {
            error: 'INVALID_WATCH_MESSAGE',
            message: 'type must be hr_update, standalone_workout_dump, or active_plan_sync.',
          });
          return;
        }

        const watchMessage = body as unknown as GymMentorWatchMessage;
        const result = await healthSync.ingestGymMentorWatchMessage(watchMessage);

        // Mirror hr_update / standalone_workout_dump into idempotent companion event log
        if (watchMessage.type === 'hr_update' || watchMessage.type === 'standalone_workout_dump') {
          const eventId =
            watchMessage.type === 'standalone_workout_dump'
              ? `watch_dump:${watchMessage.workoutSyncId}`
              : `watch_hr:${watchMessage.timestamp ?? Date.now()}`;
          await companionSync
            .ingestEvents({
              deviceId: typeof body.deviceId === 'string' && body.deviceId.trim() ? body.deviceId.trim() : grant.id,
              appId: typeof body.appId === 'string' && body.appId.trim() ? body.appId.trim() : 'gym_mentor_watch',
              events: [
                {
                  eventId,
                  entityType: watchMessage.type === 'standalone_workout_dump' ? 'workout' : 'health_metric',
                  entityId: watchMessage.workoutSyncId ?? eventId,
                  sourceDevice: 'watch',
                  payload: body,
                },
              ],
            })
            .catch((): undefined => undefined);
        }

        sendJson(res, 200, { ok: true, result });
        return;
      }

      // Hard-block companion role on external publish approvals (owner-only).
      if (method === 'POST' && pathname === '/api/org-remote/publish/approve') {
        if (grant.role !== 'owner') {
          sendJson(res, 403, {
            error: 'FORBIDDEN',
            message: 'Owner role is required to approve external publishing; companion devices are blocked.',
          });
          return;
        }
        const body = await readJsonBody(req);
        const idempotencyKey = typeof body.idempotencyKey === 'string' ? body.idempotencyKey.trim() : '';
        if (!idempotencyKey) {
          sendJson(res, 400, { error: 'BAD_REQUEST', message: 'idempotencyKey is required.' });
          return;
        }
        const { getPipelineServices } = await import('../pipeline');
        const { publishService } = await getPipelineServices();
        const result = await publishService.approvePublish(idempotencyKey, {
          auditUser: `remote_owner:${grant.id}`,
          previewPayload:
            body.previewPayload && typeof body.previewPayload === 'object'
              ? (body.previewPayload as import('@/common/types/pipeline/pipelineTypes').PublishPayload)
              : undefined,
        });
        sendJson(res, 200, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/org-remote/me') {
        const [budget, masterRoot] = await Promise.all([checkGrantBudget(grant), loadMasterRoot()]);
        sendJson(res, 200, {
          grant,
          budget,
          masterRootConfigured: Boolean(masterRoot),
          hostPlatform: process.platform,
        });
        return;
      }

      // Hard-block companion tokens on all org bundle, project, filesystem, shell, and usage routes.
      if (grant.role === 'companion') {
        sendJson(res, 403, {
          error: 'FORBIDDEN',
          message: 'Companion tokens are restricted to /api/org-remote/companion/v1/* endpoints.',
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/org-remote/bundle') {
        const bundle = await loadBundle();
        if (!bundle) {
          sendJson(res, 200, { bundle: null });
          return;
        }
        const filtered = filterBundleForGrant(bundle, grant);
        sendJson(res, 200, { bundle: filtered });
        return;
      }

      if (method === 'GET' && pathname === '/api/org-remote/projects') {
        const bundle = await loadBundle();
        const projects = (bundle?.projects ?? []).filter((p) => canGrantAccessProject(grant, p));
        sendJson(res, 200, { projects });
        return;
      }

      if (method === 'POST' && pathname === '/api/org-remote/fs/scan') {
        if (!canGrantPerformAction(grant, 'read')) {
          sendJson(res, 403, { error: 'FORBIDDEN', message: 'Read permission required.' });
          return;
        }
        const body = await readJsonBody(req);
        const bundle = await loadBundle();
        const found = findProjectForGrant(bundle, grant, body.projectId);
        if (found.ok === false) {
          sendJson(res, found.status, { error: found.error });
          return;
        }
        const rel = typeof body.relativePath === 'string' ? body.relativePath : '.';
        const sub = await resolveCrossOsSubpath(found.workspacePath, rel);
        if (!sub.allowed) {
          sendJson(res, 403, { error: 'SCOPE_VIOLATION', message: sub.reason || 'Path outside project scope.' });
          return;
        }
        const result = await OrgFolderTools.scanFolder(sub.resolved, found.workspacePath);
        sendJson(res, 200, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/org-remote/fs/list-dir') {
        if (!canGrantPerformAction(grant, 'read')) {
          sendJson(res, 403, { error: 'FORBIDDEN', message: 'Read permission required.' });
          return;
        }
        const body = await readJsonBody(req);
        const bundle = await loadBundle();
        const found = findProjectForGrant(bundle, grant, body.projectId);
        if (found.ok === false) {
          sendJson(res, found.status, { error: found.error });
          return;
        }
        const rel = typeof body.relativePath === 'string' ? body.relativePath : '.';
        const sub = await resolveCrossOsSubpath(found.workspacePath, rel);
        if (!sub.allowed) {
          sendJson(res, 403, { error: 'SCOPE_VIOLATION', message: sub.reason || 'Path outside project scope.' });
          return;
        }
        const entries = await OrgFolderTools.listDir(sub.resolved, found.workspacePath);
        sendJson(res, 200, { entries });
        return;
      }

      if (method === 'POST' && pathname === '/api/org-remote/fs/read') {
        if (!canGrantPerformAction(grant, 'read')) {
          sendJson(res, 403, { error: 'FORBIDDEN', message: 'Read permission required.' });
          return;
        }
        const body = await readJsonBody(req);
        if (typeof body.relativePath !== 'string' || !body.relativePath.trim()) {
          sendJson(res, 400, { error: 'relativePath is required.' });
          return;
        }
        const bundle = await loadBundle();
        const found = findProjectForGrant(bundle, grant, body.projectId);
        if (found.ok === false) {
          sendJson(res, found.status, { error: found.error });
          return;
        }
        const sub = await resolveCrossOsSubpath(found.workspacePath, body.relativePath);
        if (!sub.allowed) {
          sendJson(res, 403, { error: 'SCOPE_VIOLATION', message: sub.reason || 'Path outside project scope.' });
          return;
        }
        const maxBytes = typeof body.maxBytes === 'number' ? body.maxBytes : undefined;
        const result = await OrgFolderTools.readFile(sub.resolved, found.workspacePath, maxBytes);
        sendJson(res, 200, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/org-remote/fs/write') {
        if (!canGrantPerformAction(grant, 'write')) {
          sendJson(res, 403, { error: 'FORBIDDEN', message: 'Write permission required.' });
          return;
        }
        const body = await readJsonBody(req);
        if (typeof body.relativePath !== 'string' || !body.relativePath.trim()) {
          sendJson(res, 400, { error: 'relativePath is required.' });
          return;
        }
        if (typeof body.content !== 'string') {
          sendJson(res, 400, { error: 'content must be a string.' });
          return;
        }
        const bundle = await loadBundle();
        const found = findProjectForGrant(bundle, grant, body.projectId);
        if (found.ok === false) {
          sendJson(res, found.status, { error: found.error });
          return;
        }
        const sub = await resolveCrossOsSubpath(found.workspacePath, body.relativePath);
        if (!sub.allowed) {
          sendJson(res, 403, { error: 'SCOPE_VIOLATION', message: sub.reason || 'Path outside project scope.' });
          return;
        }
        const ok = await OrgFolderTools.writeFile(sub.resolved, body.content, found.workspacePath);
        sendJson(res, 200, { success: ok, relativePath: body.relativePath });
        return;
      }

      if (method === 'POST' && pathname === '/api/org-remote/shell') {
        if (!canGrantPerformAction(grant, 'shell')) {
          sendJson(res, 403, { error: 'FORBIDDEN', message: 'Lead or Owner role required to run shell commands.' });
          return;
        }
        const body = await readJsonBody(req);
        if (typeof body.command !== 'string' || !body.command.trim()) {
          sendJson(res, 400, { error: 'command is required.' });
          return;
        }
        const bundle = await loadBundle();
        const found = findProjectForGrant(bundle, grant, body.projectId);
        if (found.ok === false) {
          sendJson(res, found.status, { error: found.error });
          return;
        }
        const relCwd = typeof body.relativeCwd === 'string' ? body.relativeCwd : '.';
        const sub = await resolveCrossOsSubpath(found.workspacePath, relCwd);
        if (!sub.allowed) {
          sendJson(res, 403, { error: 'SCOPE_VIOLATION', message: sub.reason || 'CWD outside project scope.' });
          return;
        }
        const result = await OrgFolderTools.runShell(body.command, sub.resolved, found.workspacePath, {
          projectId: found.project.id,
        });
        sendJson(res, 200, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/org-remote/usage/record') {
        const body = await readJsonBody(req);
        const tokens = typeof body.tokens === 'number' ? body.tokens : 0;
        const budget = await checkGrantBudget(grant);
        if (!budget.allowed) {
          sendJson(res, 429, { error: 'DAILY_BUDGET_EXCEEDED', budget });
          return;
        }
        const usage = await recordGrantTokenUsage(grant.id, tokens);
        const updatedBudget = await checkGrantBudget(grant);
        sendJson(res, 200, { usage, budget: updatedBudget });
        return;
      }

      sendJson(res, 404, { error: 'NOT_FOUND' });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      sendJson(res, 400, { error: 'BAD_REQUEST', message });
    }
  });

  const listenHost = opts.host ?? '127.0.0.1';
  const listenPort = opts.port ?? 0;

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(listenPort, listenHost, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : listenPort;

  return {
    port: actualPort,
    url: `http://${listenHost}:${actualPort}`,
    stop: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
