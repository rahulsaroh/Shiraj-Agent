/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import http, { type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { OrgProject, OrgStorageBundle } from '@/types/organization';
import { OrgFolderTools } from './folderTools';
import {
  authenticateSessionToken,
  canGrantAccessProject,
  canGrantPerformAction,
  checkGrantBudget,
  filterBundleForGrant,
  recordGrantTokenUsage,
  redeemPairingCode,
  resolveCrossOsSubpath,
  type OrgAccessGrant,
} from './orgAccessControl';
import { getMasterRoot } from './orgScope';
import { orgStorageService } from './orgStorageService';

export type OrgRemoteServerOptions = {
  port?: number;
  host?: string;
  getBundle?: () => Promise<OrgStorageBundle | null>;
  getMasterRoot?: () => Promise<string | null>;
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

  const server: Server = http.createServer(async (req, res) => {
    try {
      const method = (req.method || 'GET').toUpperCase();
      const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = urlObj.pathname;

      if (method === 'GET' && pathname === '/api/org-remote/health') {
        sendJson(res, 200, { ok: true, hostPlatform: process.platform });
        return;
      }

      if (method === 'POST' && pathname === '/api/org-remote/pair') {
        const body = await readJsonBody(req);
        const code = typeof body.code === 'string' ? body.code : '';
        const deviceName = typeof body.deviceName === 'string' ? body.deviceName : undefined;
        const result = await redeemPairingCode(code, deviceName);
        if (!result) {
          sendJson(res, 401, { error: 'INVALID_PAIRING_CODE', message: 'Pairing code is invalid or expired.' });
          return;
        }
        sendJson(res, 200, {
          sessionToken: result.sessionToken,
          grant: result.grant,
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
