/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Confined org-bridge transport. When the agent tree runs inside an
 * AppContainer the MCP child cannot reach loopback or the shared discovery
 * file, so the bridge is reached over a DACL-scoped named pipe
 * (AIONUI_ORG_BRIDGE_PIPE). These tests use a real named pipe plus a real
 * HTTP relay in front of the real bridge, so the round trip
 * (child -> pipe -> relay -> main loopback -> tool executor), the bearer
 * check and the fail-closed rule are all exercised for real.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  assertOrgBridgePipeReachable,
  getConfiguredOrgBridgePipe,
  setOrgToolExecutor,
  startOrgBridgeServer,
  stopOrgBridgeServer,
} from '@/process/resources/builtinMcp/orgBridgeServer';
import { callBridgeTool } from '@/process/resources/builtinMcp/orgServerBridge';
import { buildOrgSessionMcpServer } from '@/process/services/org/orgSessionMcp';
import { openRunBridge } from '@/process/services/org/confined/runBridge';
import { confinedRun } from '@/process/services/org/confined/pipeClient';
import { orgBackendUrl } from '@/process/services/org/orgBackendClient';
import {
  verifyDisposableAssignment,
  reserveVerification,
  assertVerification,
} from '@/process/services/org/confined/verification';
import { setMasterRootForTesting, resetMasterRoot } from '@/process/services/org/orgScope';

const MCP_SCRIPT = path.join(os.tmpdir(), `aionui-org-pipe-test-${process.pid}.js`);

describe('confined run channels', () => {
  it.runIf(process.platform === 'win32')(
    'binds single-use launch rights to one disposable root and revokes on failure',
    async () => {
      const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'aionui-p2-acceptance-'));
      const root = path.join(parent, 'team');
      fs.mkdirSync(root);
      try {
        await expect(verifyDisposableAssignment('team', parent, async () => undefined)).rejects.toThrow(/disposable/);
        expect(reserveVerification('team', 'one', root)).toBe(false);
        await expect(
          verifyDisposableAssignment('team', root, async () => {
            expect(reserveVerification('other', 'one', root)).toBe(false);
            expect(reserveVerification('team', 'one', parent)).toBe(false);
            expect(reserveVerification('team', 'one', root)).toBe(true);
            expect(reserveVerification('team', 'two', root)).toBe(false);
            expect(() => assertVerification('team', 'two', root)).toThrow();
            throw new Error('cancelled');
          })
        ).rejects.toThrow('cancelled');
        expect(() => assertVerification('team', 'one', root)).toThrow();
      } finally {
        fs.rmdirSync(root);
        fs.rmdirSync(parent);
      }
    }
  );
  it('binds team identity in the host and rejects invalid tokens and shell delegation', async () => {
    const execute = vi.fn(async () => ({ success: true }));
    const scope = { teamId: 'billing', runId: 'run', role: 'team_lead' as const };
    const { server, port } = await openRunBridge({ token: 'fixture', modelPort: 0, models: [], scope, execute }, 'org');
    const send = (tool: string, token: string) =>
      fetch(`http://127.0.0.1:${port}/api/org-tool`, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token },
        body: JSON.stringify({ role: 'ceo', teamId: 'other', tool, args: { path: 'bill.txt' } }),
      });
    try {
      expect((await send('read_file', 'invalid')).status).toBe(403);
      expect((await send('run_shell', 'fixture')).status).toBe(403);
      expect((await send('read_file', 'fixture')).status).toBe(200);
      expect(execute.mock.calls).toEqual([[{ ...scope, tool: 'read_file', args: { path: 'bill.txt' } }]]);
    } finally {
      server.close();
      server.closeAllConnections();
    }
  });

  it('rejects unlisted models and unrelated endpoints before forwarding', async () => {
    const { server, port } = await openRunBridge(
      { token: 'fixture', modelPort: 0, models: ['selected'], scope: {}, execute: async () => ({ success: false }) },
      'model'
    );
    const send = (route: string) =>
      fetch(`http://127.0.0.1:${port}${route}`, {
        method: 'POST',
        headers: { authorization: 'Bearer fixture' },
        body: JSON.stringify({ model: 'other' }),
      });
    try {
      expect((await send('/v1/chat/completions')).status).toBe(403);
      expect((await send('/api/org-tool')).status).toBe(404);
    } finally {
      server.close();
      server.closeAllConnections();
    }
  });

  it('keeps scoped MCP configuration out of other runs and refuses a global backend URL', async () => {
    const run = {
      teamId: 'billing',
      runId: 'r',
      agent: new http.Agent(),
      team: os.tmpdir(),
      pipe: 'control',
      orgPipe: 'private',
      script: __filename,
      node: 'private-node',
      token: 'fixture',
    };
    await confinedRun.run(run, async () => {
      expect(() => orgBackendUrl('/api/providers')).toThrow(/confined/);
      await expect(buildOrgSessionMcpServer({ teamId: 'other', runId: 'r' })).rejects.toThrow(/Mismatched/);
      const session = await buildOrgSessionMcpServer({ teamId: 'billing', runId: 'r', role: 'team_lead' });
      expect(session.transport).toMatchObject({
        command: 'private-node',
        env: { AIONUI_ORG_BRIDGE_PIPE: 'private', AIONUI_ORG_BRIDGE_TOKEN: 'fixture' },
      });
      expect(session.transport.env.AIONUI_ORG_BRIDGE_PORT).toBeUndefined();
    });
    expect(confinedRun.getStore()).toBeUndefined();
  });
});
vi.mock('@/process/utils/initStorage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/process/utils/initStorage')>()),
  getBuiltinMcpScriptPath: () => process.env.AIONUI_TEST_MCP_SCRIPT ?? '',
}));

const isWindows = process.platform === 'win32';
const envKeys = [
  'AIONUI_ORG_BRIDGE_PIPE',
  'AIONUI_ORG_BRIDGE_PORT',
  'AIONUI_ORG_BRIDGE_TOKEN',
  'AIONUI_ORG_BRIDGE_DISCOVERY_FILE',
  'AIONUI_ORG_ROLE',
  'AIONUI_TEST_MCP_SCRIPT',
];

function livePipeName(): string {
  return `\\\\.\\pipe\\aionui-org-pipe-test-${process.pid}-${Date.now()}`;
}

function deadEndpoint(): string {
  return isWindows
    ? `\\\\.\\pipe\\aionui-org-pipe-test-dead-${process.pid}-${Date.now()}`
    : path.join(os.tmpdir(), `aionui-org-pipe-test-dead-${process.pid}.sock`);
}

/** Stands in for the native org-bridge host: serves HTTP on the pipe, forwards to the bridge. */
function startPipeRelay(pipeName: string, targetPort: number): Promise<http.Server> {
  const relay = http.createServer((req, res) => {
    const upstream = http.request(
      {
        host: '127.0.0.1',
        port: targetPort,
        path: req.url,
        method: req.method,
        headers: req.headers,
      },
      (up) => {
        res.writeHead(up.statusCode ?? 502, up.headers);
        up.pipe(res);
      }
    );
    upstream.on('error', () => {
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'relay upstream failed' }));
    });
    req.pipe(upstream);
  });
  return new Promise((resolve) => relay.listen(pipeName, () => resolve(relay)));
}

async function closeServer(server: http.Server | null): Promise<void> {
  if (!server) return;
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

describe('confined org-bridge pipe transport', { skip: !isWindows }, () => {
  let savedEnv: Record<string, string | undefined>;
  let relay: http.Server | null = null;
  let tempBase: string;
  let executorCalls: number;

  beforeEach(() => {
    savedEnv = {};
    for (const key of envKeys) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
    tempBase = fs.mkdtempSync(path.join(os.tmpdir(), 'org-pipe-test-'));
    setMasterRootForTesting(path.join(tempBase, 'company-hq'));
    executorCalls = 0;
    setOrgToolExecutor(async (tool) => {
      executorCalls += 1;
      return { success: true, result: { tool, reached: 'main-process-bridge' } };
    });
  });

  afterEach(async () => {
    await closeServer(relay);
    relay = null;
    await stopOrgBridgeServer();
    setOrgToolExecutor(null);
    resetMasterRoot();
    for (const key of envKeys) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
    fs.rmSync(tempBase, { recursive: true, force: true });
  });

  it('round-trips a tool call over a real named pipe into the main bridge', async () => {
    const { port, token } = await startOrgBridgeServer();
    const pipeName = livePipeName();
    relay = await startPipeRelay(pipeName, port);

    process.env.AIONUI_ORG_BRIDGE_PIPE = pipeName;
    process.env.AIONUI_ORG_BRIDGE_TOKEN = token;
    process.env.AIONUI_ORG_ROLE = 'ceo';

    const res = await callBridgeTool('list_org', {});

    expect(res.success).toBe(true);
    expect(res.result).toEqual({ success: true, result: { tool: 'list_org', reached: 'main-process-bridge' } });
    expect(executorCalls).toBe(1);
  });

  it('rejects a wrong bearer token over the pipe with 403 and never reaches the executor', async () => {
    const { port } = await startOrgBridgeServer();
    const pipeName = livePipeName();
    relay = await startPipeRelay(pipeName, port);

    process.env.AIONUI_ORG_BRIDGE_PIPE = pipeName;
    process.env.AIONUI_ORG_BRIDGE_TOKEN = 'not-the-real-token';
    process.env.AIONUI_ORG_ROLE = 'ceo';

    const res = await callBridgeTool('list_tasks', {});

    expect(res.success).toBe(false);
    expect(res.error).toContain('403');
    expect(executorCalls).toBe(0);
  });

  it('fails closed when the pipe is configured but dead, even with a live loopback bridge available', async () => {
    const { port, token } = await startOrgBridgeServer();
    process.env.AIONUI_ORG_BRIDGE_PORT = String(port);
    process.env.AIONUI_ORG_BRIDGE_TOKEN = token;
    process.env.AIONUI_ORG_BRIDGE_PIPE = deadEndpoint();

    const res = await callBridgeTool('list_tasks', {});

    expect(res.success).toBe(false);
    expect(res.error).toContain('Bridge communication failed');
    expect(executorCalls).toBe(0);
  });

  it('does not consult the discovery file when a pipe is configured', async () => {
    const { port, token } = await startOrgBridgeServer();
    const discoveryFile = path.join(tempBase, 'org-bridge.json');
    fs.writeFileSync(discoveryFile, JSON.stringify({ port, token, pid: process.pid }));

    process.env.AIONUI_ORG_BRIDGE_DISCOVERY_FILE = discoveryFile;
    process.env.AIONUI_ORG_BRIDGE_PIPE = deadEndpoint();

    const res = await callBridgeTool('list_tasks', {});

    expect(res.success).toBe(false);
    expect(res.error).toContain('AIONUI_ORG_BRIDGE_TOKEN');
    expect(executorCalls).toBe(0);
  });

  it('reports a configured pipe through the shared accessor', async () => {
    const pipeName = livePipeName();
    process.env.AIONUI_ORG_BRIDGE_PIPE = `  ${pipeName}  `;
    expect(getConfiguredOrgBridgePipe()).toBe(pipeName);

    process.env.AIONUI_ORG_BRIDGE_PIPE = '   ';
    expect(getConfiguredOrgBridgePipe()).toBeNull();
  });
});

describe('org bridge pipe readiness gate', () => {
  let savedEnv: Record<string, string | undefined>;
  let relay: http.Server | null = null;

  beforeEach(() => {
    savedEnv = {};
    for (const key of envKeys) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(async () => {
    await closeServer(relay);
    relay = null;
    await stopOrgBridgeServer();
    for (const key of envKeys) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
    fs.rmSync(MCP_SCRIPT, { force: true });
  });

  it('resolves for a served endpoint and rejects for an unserved one', async () => {
    const pipeName = livePipeName();
    relay = await startPipeRelay(pipeName, 1);

    await expect(assertOrgBridgePipeReachable(pipeName, 2000)).resolves.toBeUndefined();
    await expect(assertOrgBridgePipeReachable(deadEndpoint(), 2000)).rejects.toThrow(/unreachable/);
  });

  it('gives the session MCP child the pipe and withholds the loopback port', async () => {
    if (!isWindows) return;
    const { port } = await startOrgBridgeServer();
    const pipeName = livePipeName();
    relay = await startPipeRelay(pipeName, port);
    fs.writeFileSync(MCP_SCRIPT, '// stand-in for the builtin org MCP bundle\n');
    process.env.AIONUI_TEST_MCP_SCRIPT = MCP_SCRIPT;
    process.env.AIONUI_ORG_BRIDGE_PIPE = pipeName;

    const server = await buildOrgSessionMcpServer({ role: 'ceo' });

    expect(server.transport.env.AIONUI_ORG_BRIDGE_PIPE).toBe(pipeName);
    expect(server.transport.env.AIONUI_ORG_BRIDGE_PORT).toBeUndefined();
    expect(server.transport.env.AIONUI_ORG_BRIDGE_TOKEN).toBeTruthy();
  });

  it('refuses to build a session when the configured pipe is dead', async () => {
    await startOrgBridgeServer();
    fs.writeFileSync(MCP_SCRIPT, '// stand-in for the builtin org MCP bundle\n');
    process.env.AIONUI_TEST_MCP_SCRIPT = MCP_SCRIPT;
    process.env.AIONUI_ORG_BRIDGE_PIPE = deadEndpoint();

    await expect(buildOrgSessionMcpServer({ role: 'ceo' })).rejects.toThrow(/unreachable/);
  });

  it('keeps the loopback port for non-confined sessions', async () => {
    const { port } = await startOrgBridgeServer();
    fs.writeFileSync(MCP_SCRIPT, '// stand-in for the builtin org MCP bundle\n');
    process.env.AIONUI_TEST_MCP_SCRIPT = MCP_SCRIPT;

    const server = await buildOrgSessionMcpServer({ role: 'ceo' });

    expect(server.transport.env.AIONUI_ORG_BRIDGE_PORT).toBe(String(port));
    expect(server.transport.env.AIONUI_ORG_BRIDGE_PIPE).toBeUndefined();
  });
});
