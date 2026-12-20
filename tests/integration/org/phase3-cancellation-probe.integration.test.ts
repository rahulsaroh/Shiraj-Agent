/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Phase 3 DIAGNOSTIC PROBE — a test seam only. It changes no production
 * behaviour and asserts nothing the product ships with; it exists to answer one
 * question with a real backend: when the production stop path asks a live
 * AionCore turn to stop, does the turn actually stop, and does
 * `verifyTurnTerminated` see that from the backend's own state rather than from
 * the request that was sent?
 *
 * The assignment-deadline gate refuses to release a concurrency slot or to retry
 * until the stop is confirmed. If a real cancellation left the backend reporting
 * a running turn, every timed-out attempt would stay unconfirmed for ever, so
 * the evidence below decides whether that gate can ever open. It also proves the
 * opposite direction: a turn that is still running must never be reported as
 * terminated.
 *
 * Real here: the bundled aioncore binary, the production `assign_task` dispatch,
 * a real conversation holding a live turn streamed by a stub model, the
 * production `cancelCoreTurn`, and the production `verifyTurnTerminated`.
 * Disposable: a temporary data dir, a temporary SQLite file, a local SSE stub in
 * place of the model provider, and dummy keys. The only implementation detail
 * replaced is the SQLite driver, because better-sqlite3 cannot load under this
 * sandbox's Node ABI — the phase 2 probe uses the same harness.
 */

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ISqliteDriver } from '@/process/services/database/drivers/ISqliteDriver';

const harness = vi.hoisted(() => ({
  dataDir: '',
  dbPath: '',
  driver: null as unknown as ISqliteDriver,
  backendPort: 0,
  /** Model streams the stub opened, and how many the caller closed. */
  streamsOpened: 0,
  streamsClosedByCaller: 0,
  evidence: {} as Record<string, unknown>,
}));

vi.mock('electron', () => ({
  app: { getPath: () => harness.dataDir },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { on: () => undefined, handle: () => undefined, removeHandler: () => undefined },
}));

vi.mock('@process/utils', async (importOriginal) => {
  const original = await importOriginal<typeof import('@process/utils')>();
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  // Created while the mocks load, before any service resolves its database path:
  // orgRunManager computes `getDataPath()/aionui.db` at module scope, so a later
  // assignment would strand it on a relative path outside the temp dir.
  harness.dataDir = mkdtempSync(join(tmpdir(), 'aionui-phase3-stop-probe-'));
  return { ...original, getDataPath: () => harness.dataDir };
});

vi.mock('@/process/services/database/drivers/BetterSqlite3Driver', async () => {
  const { createTestDatabase } = await import('../../unit/pipeline/testDbHelper');
  const TestDriver = function (dbPath: string) {
    return createTestDatabase(dbPath);
  } as unknown as typeof import('@/process/services/database/drivers/BetterSqlite3Driver').BetterSqlite3Driver;
  return { BetterSqlite3Driver: TestDriver };
});

import { getGatewayService } from '@process/services/gateway';
import { getBuiltinMcpScriptPath } from '@process/utils/initStorage';
import { BUILTIN_ORG_SCRIPT } from '@process/resources/builtinMcp/constants';
import { migration_v42 } from '@process/services/database/migrations/migrationsV42';
import { migration_v43 } from '@process/services/database/migrations/migrationsV43';
import { migration_v47 } from '@process/services/database/migrations/migrationsV47';
import { executeOrgStateTool } from '@process/services/org/orgStateToolExecutor';
import {
  _setVerifiedConfinementBackendsForTests,
  ORG_SESSION_BACKEND_ID,
} from '@process/services/org/orgFolderBoundaryService';
import { orgStorageService } from '@process/services/org/orgStorageService';
import { orgRunManager } from '@process/services/org/orgRunManager';
import { cancelCoreTurn } from '@process/services/org/orgPermissionBroker';
import { orgBackendFetch } from '@process/services/org/orgBackendClient';
import { resolveAttemptTurn } from '@process/services/org/orgTimeoutRuntime';
import { probeCoreConversation, verifyTurnTerminated } from '@process/services/org/orgDispatchReconciliation';
import { resetMasterRoot, setMasterRootForTesting } from '@process/services/org/orgScope';
import { createTestDatabase } from '../../unit/pipeline/testDbHelper';

const backendBinary =
  process.env.AIONUI_BACKEND_BINARY || path.resolve('resources/bundled-aioncore/win32-x64/aioncore.exe');
const managedResourcesDir =
  process.env.AIONUI_BUNDLED_MANAGED_RESOURCES ||
  path.resolve('resources/bundled-aioncore/win32-x64/managed-resources');

const TEAM_ID = 'team-billing';
const DEPT_ID = 'dept-revenue';
const USAGE = 'Phase 3 probe: hold a turn open until the probe stops it';
/** A held turn still ends on its own eventually, so a hung probe cannot outlive the run. */
const TURN_HOLD_MS = 120_000;
const CHUNK_INTERVAL_MS = 250;

let backend: ChildProcess;
let stub: Server;
let stubUrl: string;
let teamFolder = '';
let stagedScript = '';
const stagedScriptPath = getBuiltinMcpScriptPath(BUILTIN_ORG_SCRIPT);
const builtScriptPath = path.resolve(process.cwd(), 'out/main/builtin-mcp-org.js');

function cleanupStagedScript(): void {
  if (!stagedScript) return;
  try {
    fs.rmSync(stagedScript, { force: true });
  } catch {
    // best effort
  }
  stagedScript = '';
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => resolve(body));
  });
}

function sseChunk(delta: Record<string, unknown>): Record<string, unknown> {
  return {
    id: 'chatcmpl-stop-probe',
    object: 'chat.completion.chunk',
    created: 0,
    model: 'test-model',
    choices: [{ index: 0, delta, finish_reason: null }],
  };
}

/**
 * Stub OpenAI-compatible model that never finishes its answer: it streams a token
 * every {@link CHUNK_INTERVAL_MS} and holds the response open, so the core turn
 * it belongs to stays live until something stops it. Whether the backend closes
 * this stream is itself part of the evidence.
 */
function startStub(port: number): Promise<void> {
  return new Promise((resolve) => {
    const timers = new Set<NodeJS.Timeout>();
    const server = createServer((req, res) => {
      void readBody(req).catch((): string => '');
      if (req.method !== 'POST') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [] }));
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      harness.streamsOpened += 1;
      let closed = false;
      res.on('close', () => {
        if (!closed) {
          closed = true;
          harness.streamsClosedByCaller += 1;
        }
      });
      res.write(`data: ${JSON.stringify(sseChunk({ role: 'assistant', content: '' }))}\n\n`);
      const tick = setInterval(() => {
        if (closed) return;
        res.write(`data: ${JSON.stringify(sseChunk({ content: 'still working. ' }))}\n\n`);
      }, CHUNK_INTERVAL_MS);
      const giveUp = setTimeout(() => {
        if (closed) return;
        res.write('data: [DONE]\n\n');
        res.end();
      }, TURN_HOLD_MS);
      timers.add(tick);
      timers.add(giveUp);
      res.on('close', () => {
        clearInterval(tick);
        clearTimeout(giveUp);
        timers.delete(tick);
        timers.delete(giveUp);
      });
    });
    stub = server;
    server.listen(port, '127.0.0.1', () => resolve());
  });
}

function backendEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  // aioncore forwards its environment to every stdio MCP server it spawns, and
  // the builtin Org bundle refuses to start under VITEST.
  delete env.VITEST;
  return env;
}

async function pollHealth(port: number, attempts = 150): Promise<void> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      // oxlint-disable-next-line eslint/no-await-in-loop -- health polling is sequential by design
      const response = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(500) });
      if (response.ok) return;
    } catch {
      // not up yet
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- health polling is sequential by design
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`AionCore did not become healthy on port ${port}`);
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      if (!address || typeof address === 'string') return reject(new Error('No free port'));
      const { port } = address;
      probe.close(() => resolve(port));
    });
  });
}

function seedHierarchy(): Promise<boolean> {
  return orgStorageService.saveData(
    'aionui:org-hierarchy',
    JSON.stringify({
      rootCeo: {
        id: 'root-ceo',
        name: 'Root CEO',
        parentId: null,
        status: 'idle',
        lastActiveAt: null,
        workspacePath: harness.dataDir,
        ceoAgent: { id: 'ceo-1', name: 'Root CEO', role: 'ceo', status: 'idle' },
      },
      departments: [
        {
          id: DEPT_ID,
          name: 'Revenue',
          parentDepartmentId: null,
          status: 'idle',
          lastActiveAt: null,
          workspacePath: harness.dataDir,
          linkedProjects: [],
          departmentCeoAgent: {
            id: 'revenue-head',
            name: 'Revenue Head',
            role: 'department_head',
            status: 'idle',
          },
          teams: [
            {
              id: TEAM_ID,
              name: 'Billing',
              departmentId: DEPT_ID,
              parentTeamId: null,
              status: 'idle',
              lastActiveAt: null,
              workspacePath: teamFolder,
              linkedProjects: [],
              teamLeadAgent: { id: 'billing-lead', name: 'Billing Lead', role: 'team_lead', status: 'idle' },
              specialistMembers: [],
            },
          ],
        },
      ],
    })
  );
}

type AssignResult = { success?: boolean; error?: string; runId?: string; taskId?: string; summary?: string };

function assign(): Promise<AssignResult> {
  return executeOrgStateTool(
    'assign_task',
    { text: USAGE, department_id: DEPT_ID },
    { agentId: 'revenue-head', role: 'department_head', deptId: DEPT_ID }
  ) as Promise<AssignResult>;
}

/** The task and checkpoint of the live attempt, as the deadline runtime would find them. */
async function liveAttempt(): Promise<{ taskId: string; stage: string } | undefined> {
  const task = harness.driver.prepare('SELECT id FROM org_tasks ORDER BY created_at DESC LIMIT 1').get() as
    | { id: string }
    | undefined;
  if (!task) return undefined;
  const run = await orgRunManager.getRun(`run-${task.id}`);
  let payload: unknown = run?.resultPayload;
  if (typeof payload === 'string') {
    try {
      payload = JSON.parse(payload);
    } catch {
      return undefined;
    }
  }
  const checkpoint = payload as { conversationId?: unknown; stage?: unknown } | undefined;
  if (typeof checkpoint?.conversationId !== 'string') return undefined;
  return { taskId: task.id, stage: typeof checkpoint.stage === 'string' ? checkpoint.stage : 'unknown' };
}

async function waitFor<T>(read: () => Promise<T | undefined>, timeoutMs: number): Promise<T | undefined> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- polling is sequential by design
    const value = await read();
    if (value !== undefined) return value;
    if (Date.now() >= deadline) return undefined;
    // oxlint-disable-next-line eslint/no-await-in-loop -- polling is sequential by design
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

const hasConfinedBinary =
  fs.existsSync(backendBinary) &&
  spawnSync(backendBinary, ['gateway-relay', '--help'], { stdio: 'ignore' }).status === 0;

describe.skipIf(!hasConfinedBinary || !fs.existsSync(builtScriptPath))(
  'Phase 3 probe: stopping a live AionCore turn',
  () => {
    beforeAll(async () => {
      teamFolder = path.join(harness.dataDir, 'billing');
      fs.mkdirSync(teamFolder, { recursive: true });
      setMasterRootForTesting(harness.dataDir);

      harness.dbPath = path.join(harness.dataDir, 'aionui.db');
      harness.driver = createTestDatabase(harness.dbPath);
      await migration_v42.up(harness.driver);
      await migration_v43.up(harness.driver);
      await migration_v47.up(harness.driver);

      // The source-based resolver looks for the Org MCP script beside initStorage.ts,
      // while the app ships it beside the built main bundle. Stage it, refusing to
      // overwrite anything that already exists.
      if (!fs.existsSync(stagedScriptPath)) {
        fs.copyFileSync(builtScriptPath, stagedScriptPath);
        stagedScript = stagedScriptPath;
      }

      const stubPort = await freePort();
      stubUrl = `http://127.0.0.1:${stubPort}`;
      await startStub(stubPort);

      const backendPort = await freePort();
      backend = spawn(
        backendBinary,
        [
          '--local',
          '--port',
          String(backendPort),
          '--data-dir',
          path.join(harness.dataDir, 'backend'),
          '--log-level',
          'warn',
          '--app-version',
          'test',
        ],
        {
          stdio: ['ignore', 'pipe', 'pipe'],
          env: {
            ...backendEnv(),
            // AionCore launches every stdio MCP server with its own managed Node
            // runtime. Point it at the runtime bundled with the app so the probe
            // never has to download anything and never touches a user install.
            AIONUI_BUNDLED_MANAGED_RESOURCES: managedResourcesDir,
          },
        }
      );
      backend.stdout?.resume();
      backend.stderr?.resume();
      await pollHealth(backendPort);
      harness.backendPort = backendPort;
      (globalThis as typeof globalThis & { __backendPort?: number }).__backendPort = backendPort;

      const gatewayPort = await getGatewayService().start();
      getGatewayService()
        .getStore()
        .saveAccount({
          id: 'openrouter-accounts',
          name: 'stub',
          baseUrl: `http://127.0.0.1:${gatewayPort}/v1`,
          apiKey: 'probe-dummy-key',
          models: ['test-model'],
          enabled: true,
          status: 'active',
          platform: 'openrouter',
        } as never);
      // A second account points the gateway's model traffic at the local stub.
      const account = getGatewayService().getStore().getAccount('openrouter-accounts') as Record<string, unknown>;
      getGatewayService()
        .getStore()
        .saveAccount({ ...account, baseUrl: stubUrl, apiKey: 'probe-dummy-key' } as never);
      await getGatewayService().syncWithBackend();

      expect(await seedHierarchy()).toBe(true);
      // Diagnostics-only seam, already used by the phase 2 probe: the production
      // confinement gate is untouched, and the probe states the same verified
      // backend the app records when its core session backend passes the check.
      _setVerifiedConfinementBackendsForTests([ORG_SESSION_BACKEND_ID]);
    }, 120_000);

    afterAll(async () => {
      _setVerifiedConfinementBackendsForTests([]);
      try {
        await getGatewayService().stop();
      } catch {
        // gateway may not have started
      }
      delete (globalThis as typeof globalThis & { __backendPort?: number }).__backendPort;
      await new Promise<void>((resolve) => {
        if (!stub) return resolve();
        stub.closeAllConnections();
        stub.close(() => resolve());
      });
      if (backend && backend.exitCode === null) {
        await new Promise<void>((resolve) => {
          const done = () => resolve();
          backend.once('exit', done);
          backend.kill();
          setTimeout(done, 5000);
        });
      }
      cleanupStagedScript();
      resetMasterRoot();
      harness.driver?.close();
      try {
        fs.rmSync(harness.dataDir, { recursive: true, force: true });
      } catch {
        // Windows keeps handles on the SQLite file briefly; the temp dir is disposable.
      }
    }, 60_000);

    it('stops a live turn and proves it from the backend, never from the request', async () => {
      const assignOutcome = assign().then(
        (result) => ({ settled: 'resolved' as const, result }),
        (error: unknown) => ({ settled: 'rejected' as const, error: String(error) })
      );

      // The live attempt is found the way the deadline runtime finds it: the
      // newest task, its run, the durable dispatch checkpoint.
      const attempt = await waitFor(liveAttempt, 90_000);
      expect(attempt, 'the dispatch checkpoint should carry the live conversation').toBeTruthy();
      const { taskId, stage } = attempt as { taskId: string; stage: string };

      const ref = await resolveAttemptTurn(taskId);
      expect(ref.conversationId, 'the checkpoint should name the live conversation').toBeTruthy();
      expect(ref.turnId, 'the checkpoint should name the live turn').toBeTruthy();
      const conversationId = ref.conversationId as string;
      expect(await probeCoreConversation(conversationId), 'the backend should know the conversation').toBe('exists');

      // A turn that is still streaming must never be reported as terminated, or
      // the deadline gate would release capacity for work that is still running.
      const beforeStop = await verifyTurnTerminated(conversationId, 3_000);

      // Diagnostic only, and the reason the turn id matters: the same endpoint
      // without a turn named. The backend refuses the request and the turn keeps
      // running, so a stop that does not name its turn can never be confirmed.
      const unnamedResponse = await orgBackendFetch(`/api/conversations/${encodeURIComponent(conversationId)}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ turn_id: undefined }),
      });
      const unnamedStatus = unnamedResponse.status;
      const unnamedBody = await unnamedResponse.text().catch((): string => '');
      const afterUnnamedCancel = await verifyTurnTerminated(conversationId, 6_000);

      // The production stop, composed exactly as the deadline runtime composes it.
      const productionCancelStartedAt = Date.now();
      await cancelCoreTurn(conversationId, ref.turnId as string);
      const afterProductionCancel = await verifyTurnTerminated(conversationId, 20_000);
      const productionStopMs = Date.now() - productionCancelStartedAt;

      const settlement = await Promise.race([
        assignOutcome,
        new Promise<{ settled: 'timeout' }>((resolve) => setTimeout(() => resolve({ settled: 'timeout' }), 30_000)),
      ]);

      // Diagnostic for the budget question: whether the conversation resource
      // carries the token usage a ceiling could be enforced from.
      const conversationJson = JSON.stringify(
        await (
          await orgBackendFetch(`/api/conversations/${encodeURIComponent(conversationId)}`)
        )
          .json()
          .catch(() => ({}))
      );
      const usageMatches = [
        ...conversationJson.matchAll(/"[^"]*(?:token|usage|cost)[^"]*":\s*("[^"]*"|[\d.]+|true|false|null)/gi),
      ]
        .map((match) => match[0])
        .slice(0, 20);

      harness.evidence = {
        injected: {
          driver:
            'BetterSqlite3Driver module mock -> bun:sqlite createTestDatabase (better-sqlite3 cannot load under this Node ABI); backend, dispatch, cancel and evidence reads are real',
          model: `local SSE stub that never finishes its answer at ${stubUrl}; the turn stays live until it is stopped`,
        },
        checkpointStage: stage,
        conversationId,
        turnId: ref.turnId,
        streamsOpened: harness.streamsOpened,
        streamsClosedByCaller: harness.streamsClosedByCaller,
        beforeStop,
        unnamedCancel: { status: unnamedStatus, body: unnamedBody, afterUnnamedCancel },
        afterProductionCancel,
        productionStopMs,
        settlement,
        conversationUsageFields: usageMatches,
      };
      console.log('[phase3 stop probe evidence]', JSON.stringify(harness.evidence, null, 2));

      expect(beforeStop).toBe('still_processing');
      expect(
        afterUnnamedCancel,
        'a cancel that does not name the turn is a no-op on a live turn — naming it is why the runtime resolves the checkpoint'
      ).toBe('still_processing');
      expect(
        afterProductionCancel,
        'the production stop path must reach a state the backend confirms, or the deadline gate can never open'
      ).toBe('terminated');
      expect(settlement.settled).not.toBe('timeout');
    }, 240_000);

    it('never reports a conversation it cannot see as terminated', async () => {
      expect(await verifyTurnTerminated('conversation-that-does-not-exist', 8_000)).toBe('unverifiable');
      expect(await verifyTurnTerminated(null, 1_000)).toBe('unverifiable');
    }, 30_000);
  }
);
