/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { OrgStorageBundle } from '@/types/organization';
import {
  clearOrgAccessControlMemoryStore,
  createAccessGrant,
  createPairingCode,
} from '@process/services/org/orgAccessControl';
import { startOrgRemoteServer, type OrgRemoteServerHandle } from '@process/services/org/orgRemoteServer';
import { setMasterRoot } from '@process/services/org/orgScope';

describe('orgRemoteServer', () => {
  let tempRoot: string;
  let engDir: string;
  let designDir: string;
  let server: OrgRemoteServerHandle | null = null;
  let bundle: OrgStorageBundle;

  beforeEach(async () => {
    clearOrgAccessControlMemoryStore();
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aionui-org-remote-'));
    engDir = path.join(tempRoot, 'engineering', 'app');
    designDir = path.join(tempRoot, 'design', 'brand');
    fs.mkdirSync(engDir, { recursive: true });
    fs.mkdirSync(designDir, { recursive: true });
    fs.writeFileSync(path.join(engDir, 'secret.txt'), 'eng-only', 'utf-8');
    fs.writeFileSync(path.join(designDir, 'readme.txt'), 'design-hello', 'utf-8');

    await setMasterRoot(tempRoot);

    bundle = {
      hierarchy: {
        rootCeo: { id: 'ceo', name: 'CEO', role: 'ceo' } as OrgStorageBundle['hierarchy']['rootCeo'],
        lastUpdated: Date.now(),
        departments: [
          {
            id: 'dept-eng',
            name: 'Engineering',
            workspacePath: path.join(tempRoot, 'engineering'),
            teams: [],
          } as OrgStorageBundle['hierarchy']['departments'][number],
          {
            id: 'dept-design',
            name: 'Design',
            workspacePath: path.join(tempRoot, 'design'),
            teams: [],
          } as OrgStorageBundle['hierarchy']['departments'][number],
        ],
      },
      projects: [
        {
          id: 'proj-eng',
          name: 'App',
          departmentId: 'dept-eng',
          workspacePath: engDir,
        } as OrgStorageBundle['projects'][number],
        {
          id: 'proj-design',
          name: 'Brand',
          departmentId: 'dept-design',
          workspacePath: designDir,
        } as OrgStorageBundle['projects'][number],
      ],
      members: [],
      cronJobs: [],
      conversations: [],
    };

    server = await startOrgRemoteServer({
      getBundle: async () => bundle,
      getMasterRoot: async () => tempRoot,
    });
  });

  afterEach(async () => {
    if (server) {
      await server.stop();
      server = null;
    }
    clearOrgAccessControlMemoryStore();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('pairs a laptop, filters bundle, enforces project scope, and writes files on host disk', async () => {
    const grant = await createAccessGrant({
      name: 'Maya',
      role: 'contributor',
      allowedProjectIds: ['proj-design'],
      dailyTokenLimit: 100,
    });
    const { code } = await createPairingCode(grant.id);

    // 1. Pair
    const pairRes = await fetch(`${server!.url}/api/org-remote/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, deviceName: 'Windows-Laptop' }),
    });
    expect(pairRes.status).toBe(200);
    const pairJson = (await pairRes.json()) as { sessionToken: string };
    expect(pairJson.sessionToken).toBeTruthy();

    const authHeaders = {
      authorization: `Bearer ${pairJson.sessionToken}`,
      'content-type': 'application/json',
    };

    // 2. Scoped bundle only returns Design
    const bundleRes = await fetch(`${server!.url}/api/org-remote/bundle`, { headers: authHeaders });
    expect(bundleRes.status).toBe(200);
    const bundleJson = (await bundleRes.json()) as { bundle: OrgStorageBundle };
    expect(bundleJson.bundle.projects.map((p) => p.id)).toEqual(['proj-design']);

    // 3. Ungranted project returns 403
    const deniedRes = await fetch(`${server!.url}/api/org-remote/fs/read`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ projectId: 'proj-eng', relativePath: 'secret.txt' }),
    });
    expect(deniedRes.status).toBe(403);

    // 4. Granted project read succeeds
    const okRead = await fetch(`${server!.url}/api/org-remote/fs/read`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ projectId: 'proj-design', relativePath: 'readme.txt' }),
    });
    expect(okRead.status).toBe(200);
    const readJson = (await okRead.json()) as { content: string };
    expect(readJson.content).toBe('design-hello');

    // 5. Windows-style relative path write succeeds on Host disk
    const okWrite = await fetch(`${server!.url}/api/org-remote/fs/write`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        projectId: 'proj-design',
        relativePath: 'notes\\draft.md',
        content: '# Remote Draft',
      }),
    });
    expect(okWrite.status).toBe(200);
    expect(fs.readFileSync(path.join(designDir, 'notes', 'draft.md'), 'utf-8')).toBe('# Remote Draft');

    // 6. Contributor cannot execute shell commands (403)
    const shellDenied = await fetch(`${server!.url}/api/org-remote/shell`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ projectId: 'proj-design', command: 'echo hi' }),
    });
    expect(shellDenied.status).toBe(403);

    // 7. Budget enforcement returns 429 once exhausted
    const usage1 = await fetch(`${server!.url}/api/org-remote/usage/record`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ tokens: 120 }),
    });
    expect(usage1.status).toBe(200);

    const usage2 = await fetch(`${server!.url}/api/org-remote/usage/record`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ tokens: 10 }),
    });
    expect(usage2.status).toBe(429);
  });

  it('blocks write operations for viewer role', async () => {
    const viewer = await createAccessGrant({
      name: 'Viewer',
      role: 'viewer',
      allowedProjectIds: ['proj-design'],
    });
    const { code } = await createPairingCode(viewer.id);
    const pairRes = await fetch(`${server!.url}/api/org-remote/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    const { sessionToken } = (await pairRes.json()) as { sessionToken: string };

    const writeRes = await fetch(`${server!.url}/api/org-remote/fs/write`, {
      method: 'POST',
      headers: { authorization: `Bearer ${sessionToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ projectId: 'proj-design', relativePath: 'x.txt', content: 'nope' }),
    });
    expect(writeRes.status).toBe(403);
  });

  it('rejects unauthenticated WebUI org bridge requests with 401', async () => {
    const res = await fetch(`${server!.url}/api/org-remote/webui/bundle`);
    expect(res.status).toBe(401);
  });

  it('serves full org bundle and master root to authenticated WebUI sessions and guards reserved keys', async () => {
    await server!.stop();
    server = await startOrgRemoteServer({
      getBundle: async () => bundle,
      getMasterRoot: async () => tempRoot,
      authenticateWebUi: async (req) => req.headers.cookie === 'aionui_session=valid',
    });

    const unauthed = await fetch(`${server.url}/api/org-remote/webui/bundle`);
    expect(unauthed.status).toBe(401);

    const cookieHeaders = { cookie: 'aionui_session=valid', 'content-type': 'application/json' };

    const bundleRes = await fetch(`${server.url}/api/org-remote/webui/bundle`, { headers: cookieHeaders });
    expect(bundleRes.status).toBe(200);
    const bundleJson = (await bundleRes.json()) as { bundle: OrgStorageBundle };
    expect(bundleJson.bundle.hierarchy.departments.map((d) => d.name)).toEqual(['Engineering', 'Design']);
    expect(bundleJson.bundle.projects.map((p) => p.id)).toEqual(['proj-eng', 'proj-design']);

    const rootRes = await fetch(`${server.url}/api/org-remote/webui/master-root`, { headers: cookieHeaders });
    expect(rootRes.status).toBe(200);
    const rootJson = (await rootRes.json()) as { masterRoot: string | null };
    expect(rootJson.masterRoot).toBe(tempRoot);

    const reservedRes = await fetch(`${server.url}/api/org-remote/webui/data?key=master_root`, {
      headers: cookieHeaders,
    });
    expect(reservedRes.status).toBe(400);
  });
});
