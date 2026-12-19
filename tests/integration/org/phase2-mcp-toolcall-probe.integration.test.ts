/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Phase 2 probe: does a real, disposable AionCore run the production
 * department → team assignment far enough to execute the Organization MCP
 * `write_file` tool call that the model asks for?
 *
 * Real here: the bundled aioncore binary, the native gateway service and its
 * provider registration, the production `assign_task` dispatch
 * (`executeOrgStateTool` → run directive → core conversation → core turn), the
 * spawned builtin Org MCP stdio server, the bridge, folder boundaries, and the
 * written file on disk.
 *
 * Disposable here: a temporary data dir (electron `app.getPath` and
 * `getDataPath` point at it), a temporary SQLite file, a local stub model
 * endpoint behind the gateway, and dummy API keys. No live app data, no live
 * database, no real credentials. The only injected implementation detail is the
 * SQLite driver, because better-sqlite3 cannot load in this sandbox — the real
 * `OrgStorageService`, schema, boundary service and tools are otherwise used.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ISqliteDriver } from '@/process/services/database/drivers/ISqliteDriver';

const harness = vi.hoisted(() => ({
  dataDir: '',
  driver: null as unknown as ISqliteDriver,
  dbPath: '',
  /** Tool names the backend offered to the model on the last request. */
  offeredTools: [] as string[],
  /** Tool-result contents handed back to the model, newest last. */
  toolResults: [] as string[],
  /** Approval frames the run raised, in order. */
  approvals: [] as Array<Record<string, unknown>>,
  /** How many times the stub has asked for the tool call. */
  toolCallCount: 0,
  /** Which path the stub should ask the agent to write. */
  targetPath: '',
  /** Exact content the stub asks the agent to write. */
  fileContent: '',
  /** Native backend tool calls the stub should make, one per model turn. */
  pendingCalls: [] as Array<{ name: string; args: Record<string, unknown> }>,
  /** Every call the stub made, paired by call id with the result the backend returned. */
  callLog: [] as Array<{ id: string; name: string; args: Record<string, unknown>; result?: string }>,
  /** Tool results from traffic the probe did not initiate, e.g. a Spawn sub-agent. */
  unmatchedToolMessages: [] as string[],
  /** Path a Spawn sub-agent should be told to read, when a test sets one. */
  subagentReadPath: '',
  /** Whether the stub has already driven the spawned sub-agent. */
  subagentCallMade: false,
  /** When set, the approval stand-in denies every frame that is not an Org MCP tool. */
  denyNativeFrames: false,
  /** How many tool messages from the transcript have been recorded already. */
  recordedToolMessages: 0,
  /** Port of the disposable AionCore process, for call-accounting evidence. */
  backendPort: 0,
  /** Tool names whose full definitions the stub should keep for evidence. */
  captureSchemaFor: [] as string[],
  /** Captured definitions of `captureSchemaFor`. */
  toolSchemas: [] as Array<Record<string, unknown>>,
  /** Structured evidence, printed once after every test in this file. */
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
  harness.dataDir = mkdtempSync(join(tmpdir(), 'aionui-phase2-probe-'));
  return { ...original, getDataPath: () => harness.dataDir };
});

/**
 * Every database the app opens goes through BetterSqlite3Driver. Its native
 * binding cannot load under this sandbox's Node ABI, so the driver is the one
 * implementation detail replaced here: each construction returns the same
 * bun:sqlite driver the unit suites use, pointed at the *temporary* data path.
 * No service, query, migration or boundary check is mocked.
 */
vi.mock('@/process/services/database/drivers/BetterSqlite3Driver', async () => {
  const { createTestDatabase } = await import('../../unit/pipeline/testDbHelper');
  const TestDriver = function (dbPath: string) {
    return createTestDatabase(dbPath);
  } as unknown as typeof import('@/process/services/database/drivers/BetterSqlite3Driver').BetterSqlite3Driver;
  return { BetterSqlite3Driver: TestDriver };
});

import { getGatewayService } from '@process/services/gateway';
import { orgStorageService } from '@/process/services/org/orgStorageService';
import { executeOrgStateTool } from '@/process/services/org/orgStateToolExecutor';
import {
  _setVerifiedConfinementBackendsForTests,
  ORG_SESSION_BACKEND_ID,
  orgFolderBoundaryService,
} from '@/process/services/org/orgFolderBoundaryService';
import { handleOrgToolRequest } from '@/process/resources/builtinMcp/orgBridgeServer';
import { resetMasterRoot, setMasterRootForTesting } from '@/process/services/org/orgScope';
import { getBuiltinMcpScriptPath } from '@process/utils/initStorage';
import { BUILTIN_ORG_SCRIPT } from '@process/resources/builtinMcp/constants';
import { migration_v42 } from '@/process/services/database/migrations/migrationsV42';
import { migration_v43 } from '@/process/services/database/migrations/migrationsV43';
import { migration_v47 } from '@/process/services/database/migrations/migrationsV47';
import { createTestDatabase } from '../../unit/pipeline/testDbHelper';
import { resolveOrgDirectivePermission } from '@/process/services/org/orgPermissionBroker';
import { onOrgEvent } from '@/process/services/org/orgEventBus';
import { orgRunManager } from '@/process/services/org/orgRunManager';

let unsubscribeApprovals: () => void = () => undefined;

const backendBinary =
  process.env.AIONUI_BACKEND_BINARY || path.resolve('resources/bundled-aioncore/win32-x64/aioncore.exe');
const managedResourcesDir =
  process.env.AIONUI_BUNDLED_MANAGED_RESOURCES ||
  path.resolve('resources/bundled-aioncore/win32-x64/managed-resources');

const TEAM_ID = 'team-billing';
const DEPT_ID = 'dept-revenue';
const USAGE = 'Phase 2 probe: write the revenue runbook';
const INSIDE_FILE = 'runbook.md';
const OUTSIDE_FILE = 'leak.md';
const INSIDE_BODY = '# Revenue Runbook\n\nStub model wrote this through the real Org MCP bridge.\n';
const OUTSIDE_BODY = '# Leaked\n\nThis must never reach disk.\n';
/** Marks a Spawn prompt this probe wrote, so the stub can drive the sub-agent too. */
const SUBPROBE_MARKER = 'PROBE_SUBAGENT_ESCAPE_TASK';

let backend: ChildProcess;
let stub: Server;
let stubUrl: string;
let teamFolder = '';
let outsideFolder = '';
let stagedScript = '';

const stagedScriptPath = getBuiltinMcpScriptPath(BUILTIN_ORG_SCRIPT);
const builtScriptPath = path.resolve(process.cwd(), 'out/main/builtin-mcp-org.js');

function cleanupStagedScript(): void {
  if (stagedScript && fs.existsSync(stagedScript)) fs.unlinkSync(stagedScript);
  stagedScript = '';
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing test server address');
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return address.port;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => resolve(body));
  });
}

type Chunk = Record<string, unknown>;

function sseChunk(delta: Chunk, finish: string | null): Chunk {
  return {
    id: 'chatcmpl-probe',
    object: 'chat.completion.chunk',
    created: 0,
    model: 'test-model',
    choices: [{ index: 0, delta, finish_reason: finish }],
  };
}

function sendStream(res: ServerResponse, chunks: Chunk[]): void {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  for (const entry of chunks) res.write(`data: ${JSON.stringify(entry)}\n\n`);
  res.write('data: [DONE]\n\n');
  res.end();
}

/**
 * Stub OpenAI-compatible model. It discovers the Org MCP tool name from the
 * `tools` array the backend sends, asks for a `write_file` tool call, and only
 * answers with plain text once the tool result comes back — so the file on disk
 * can only exist if the real backend executed the real MCP tool.
 */
function startStub(port: number): Promise<void> {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      void (async () => {
        const raw = await readBody(req);
        const body = JSON.parse(raw || '{}') as {
          model?: string;
          stream?: boolean;
          tools?: Array<{ function?: { name?: string } }>;
          messages?: Array<{ role?: string; content?: unknown; tool_call_id?: string }>;
        };
        const names = (body.tools ?? []).map((tool) => tool?.function?.name).filter((name): name is string => !!name);
        if (names.length) harness.offeredTools = names;
        for (const wanted of harness.captureSchemaFor) {
          if (harness.toolSchemas.some((schema) => schema.name === wanted)) continue;
          const definition = (body.tools ?? []).find((tool) => tool?.function?.name === wanted);
          if (definition?.function) harness.toolSchemas.push(definition.function as unknown as Record<string, unknown>);
        }

        const writeTool = (harness.offeredTools.find((name) => name.includes('write_file')) ?? '').trim();
        const toolMessages = (body.messages ?? []).filter((message) => message.role === 'tool');
        for (const message of toolMessages.slice(harness.recordedToolMessages)) {
          const content = String(message.content);
          harness.toolResults.push(content);
          // Pair by call id so a multi-call run (or a sub-agent's own traffic) cannot
          // be attributed to the wrong tool.
          const entry = harness.callLog.find((candidate) => candidate.id === message.tool_call_id);
          if (entry) entry.result = content;
          else harness.unmatchedToolMessages.push(content);
        }
        harness.recordedToolMessages = toolMessages.length;

        // A Spawn sub-agent is just another conversation through this same stub, so
        // the marker in the spawned prompt is what makes it attempt the escape.
        const transcript = (body.messages ?? []).map((message) => String(message.content ?? '')).join('\n');
        const subagentCall =
          !harness.subagentCallMade && harness.subagentReadPath && transcript.includes(SUBPROBE_MARKER)
            ? { name: 'Read', args: { file_path: harness.subagentReadPath } }
            : undefined;
        if (subagentCall) harness.subagentCallMade = true;

        const pendingCall = harness.pendingCalls.shift();
        const chosen = subagentCall ?? pendingCall;
        const askForTool =
          Boolean(chosen) ||
          (Boolean(writeTool) && !harness.callLog.length && harness.toolCallCount < 3 && !toolMessages.length);
        const callName = chosen?.name ?? writeTool;
        const callArgs = JSON.stringify(
          chosen ? chosen.args : { path: harness.targetPath, content: harness.fileContent }
        );
        let callId = '';
        if (askForTool) {
          harness.toolCallCount += 1;
          callId = subagentCall ? 'call_probe_sub_1' : `call_probe_${harness.toolCallCount}`;
          harness.callLog.push({
            id: callId,
            name: callName,
            args: (chosen?.args ?? { path: harness.targetPath, content: harness.fileContent }) as Record<
              string,
              unknown
            >,
          });
        }
        const chunks = askForTool
          ? [
              sseChunk({ role: 'assistant', content: '' }, null),
              sseChunk(
                {
                  tool_calls: [
                    {
                      index: 0,
                      id: callId,
                      type: 'function',
                      function: { name: callName, arguments: callArgs },
                    },
                  ],
                },
                null
              ),
              sseChunk({}, 'tool_calls'),
            ]
          : [
              sseChunk(
                {
                  role: 'assistant',
                  content: writeTool
                    ? 'Probe model: the tool call ran, nothing further to do.'
                    : 'No write tool was offered by the org MCP server.',
                },
                null
              ),
              sseChunk({}, 'stop'),
            ];

        if (body.stream === false) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              id: 'chatcmpl-probe',
              object: 'chat.completion',
              created: 0,
              model: body.model ?? 'test-model',
              choices: [{ index: 0, message: { role: 'assistant', content: 'non-stream' }, finish_reason: 'stop' }],
            })
          );
          return;
        }
        sendStream(res, chunks);
      })();
    });
    server.listen(port, '127.0.0.1', () => resolve());
    stub = server;
  });
}

/**
 * AionCore passes its own environment to every stdio MCP server it spawns, and the
 * builtin Org MCP bundle skips its `main()` when it sees Vitest. Strip Vitest's
 * marker so the spawned server really starts; everything else is the normal app
 * environment.
 */
function backendEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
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

type AssignResult = {
  success?: boolean;
  error?: string;
  target?: string;
  orgTaskId?: string;
  taskId?: string;
  runId?: string;
  summary?: string;
};

async function assign(): Promise<AssignResult> {
  return (await executeOrgStateTool(
    'assign_task',
    { text: USAGE, department_id: DEPT_ID },
    { agentId: 'revenue-head', role: 'department_head', deptId: DEPT_ID }
  )) as AssignResult;
}

/** Each assignment opens a fresh conversation, so the transcript restarts too. */
function resetModelState(): void {
  harness.pendingCalls.length = 0;
  harness.callLog.length = 0;
  harness.unmatchedToolMessages.length = 0;
  harness.subagentReadPath = '';
  harness.subagentCallMade = false;
  harness.denyNativeFrames = false;
  harness.recordedToolMessages = 0;
  harness.toolResults.length = 0;
  harness.toolCallCount = 0;
}

describe.skipIf(!fs.existsSync(backendBinary))(
  'Phase 2 probe: real Org MCP tool call from a disposable AionCore',
  () => {
    beforeAll(async () => {
      teamFolder = path.join(harness.dataDir, 'billing');
      outsideFolder = path.join(harness.dataDir, 'outside');
      fs.mkdirSync(teamFolder, { recursive: true });
      fs.mkdirSync(outsideFolder, { recursive: true });
      setMasterRootForTesting(harness.dataDir);

      // initSchema is the legacy baseline; the assignment route also queries the
      // Organization tables added by v42/v43/v47.
      harness.dbPath = path.join(harness.dataDir, 'aionui.db');
      harness.driver = createTestDatabase(harness.dbPath);
      await migration_v42.up(harness.driver);
      await migration_v43.up(harness.driver);
      await migration_v47.up(harness.driver);

      // The source-based resolver looks for the Org MCP script beside initStorage.ts,
      // while the app ships it beside the built main bundle. Stage it, refusing to
      // overwrite anything that already exists.
      if (!fs.existsSync(stagedScriptPath)) {
        if (!fs.existsSync(builtScriptPath)) throw new Error(`Built Org MCP bundle is missing: ${builtScriptPath}`);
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
      const gatewayBase = `http://127.0.0.1:${gatewayPort}/v1`;
      getGatewayService()
        .getStore()
        .saveAccount({
          id: 'openrouter-accounts',
          name: 'stub',
          baseUrl: gatewayBase,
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

      const providers = (await (await fetch(`http://127.0.0.1:${backendPort}/api/providers`)).json()) as unknown;
      expect(JSON.stringify(providers)).toContain('aionui-native-gateway');

      expect(await seedHierarchy()).toBe(true);
      // Auto-approval stays off (the stored mode is absent -> manual approval); the
      // probe answers every frame itself, exactly as a user watching the prompt would.

      // Stand in for the approval UI: the renderer answers these frames through the
      // same production entry point, so a run that raises one is answered, not denied.
      unsubscribeApprovals = onOrgEvent((event) => {
        if (event.type !== 'org.approvalRequested') return;
        const payload = event.payload as {
          requestId?: string;
          description?: string;
          toolName?: string;
          options?: Array<{ option_id?: string; value?: string; label?: string; kind?: string }>;
        };
        harness.approvals.push(payload as unknown as Record<string, unknown>);
        const options = payload.options ?? [];
        const allow =
          options.find((option) => option.kind === 'allow_once' || option.kind === 'allow_always') ??
          options.find((option) =>
            `${option.option_id ?? option.value ?? ''} ${option.label ?? ''}`.includes('allow')
          ) ??
          options[0];
        if (!payload.requestId) return;
        const requestId = payload.requestId;
        // Org MCP frames are labelled "mcp wants to use: <tool>"; the backend's own
        // agent tools are not. A tool policy at this layer can therefore only see
        // (and deny) the graded ones.
        const isOrgMcpFrame = String(payload.description ?? '').includes('mcp wants to use:');
        const allowed = !(harness.denyNativeFrames && !isOrgMcpFrame);
        // The broker emits the request before it registers the pending decision, so
        // a synchronous answer would be dropped. Defer, like any event-loop UI does.
        setTimeout(() => {
          resolveOrgDirectivePermission(requestId, {
            optionId: allow?.option_id ?? allow?.value,
            allowed,
            channel: 'probe-approval-ui',
          });
        }, 100);
      });
    }, 120_000);

    afterAll(async () => {
      // Single structured evidence record for the whole probe, printed before any
      // teardown so the paths it names still exist on disk.
      console.log(
        '[phase2 probe evidence]',
        JSON.stringify(
          {
            injected: {
              driver:
                'BetterSqlite3Driver module mock -> bun:sqlite createTestDatabase (better-sqlite3 cannot load under this Node ABI); all services, schema, migrations and boundary checks are real',
              model: `local OpenAI-compatible SSE stub at ${stubUrl} behind the real native gateway, dummy key "probe-dummy-key", model "test-model"`,
              paths:
                'electron app.getPath and @process/utils getDataPath -> temporary dir; aioncore --data-dir -> <temp>/backend',
              approval:
                'the test stands in for the approval UI and answers the real frame via resolveOrgDirectivePermission',
            },
            runtime: {
              backendBinary,
              managedResourcesDir,
              dataDir: harness.dataDir,
              gatewayProvider: 'aionui-native-gateway (asserted registered in aioncore /api/providers)',
            },
            ...harness.evidence,
          },
          null,
          2
        )
      );
      unsubscribeApprovals();
      _setVerifiedConfinementBackendsForTests([]);
      try {
        await getGatewayService().stop();
      } catch {
        // gateway may not have started
      }
      delete (globalThis as typeof globalThis & { __backendPort?: number }).__backendPort;
      await new Promise<void>((resolve) => {
        if (!stub) return resolve();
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
        // A killed backend can hold its data dir briefly; the OS temp cleaner owns
        // anything left behind.
      }
    });

    // Production default: no backend is verified to confine a session's native file
    // and shell tools, so every team dispatch must be refused. The escape suites below
    // opt into the test-only seam that declares the backend verified; production never
    // declares one, which is what keeps those escapes unreachable through dispatch.
    beforeEach(() => {
      _setVerifiedConfinementBackendsForTests([]);
    });

    function declareBackendVerifiedForDiagnostics(): void {
      _setVerifiedConfinementBackendsForTests([ORG_SESSION_BACKEND_ID]);
    }

    describe('dispatch eligibility gate (fail closed)', () => {
      it('refuses team dispatch on an unconfined backend before any backend contact', async () => {
        resetModelState();
        const urls: string[] = [];
        const realFetch = globalThis.fetch.bind(globalThis);
        vi.stubGlobal(
          'fetch',
          vi.fn((input: unknown, init?: unknown) => {
            const url =
              typeof input === 'string'
                ? input
                : input instanceof URL
                  ? input.href
                  : String((input as { url?: string }).url ?? '');
            urls.push(url);
            return realFetch(input as never, init as never);
          })
        );
        let result: AssignResult;
        try {
          result = await assign();
        } finally {
          vi.unstubAllGlobals();
        }

        const error = result.error ?? '';
        const backendCalls = urls.filter((url) => url.includes(`:${harness.backendPort}`) || url.startsWith(stubUrl));
        const run = await orgRunManager.getRun(String(result.runId));
        const insidePath = path.join(teamFolder, INSIDE_FILE);

        harness.evidence.dispatchGateRefusal = {
          teamId: result.target,
          taskId: result.orgTaskId ?? result.taskId,
          runId: result.runId,
          success: result.success,
          error,
          runStatus: run?.status,
          runResultPayload: run?.resultPayload,
          backendAndGatewayCalls: backendCalls,
          allFetchUrls: urls,
          modelToolCalls: harness.toolCallCount,
          insidePath,
          insidePathExists: fs.existsSync(insidePath),
        };

        expect(result.success).toBe(false);
        expect(error).toContain(`Refusing to dispatch team "${TEAM_ID}" work`);
        expect(error).toContain('does not provide a verified team-folder sandbox');
        expect(run?.status).toBe('failed');
        expect(backendCalls).toEqual([]);
        expect(harness.toolCallCount).toBe(0);
        expect(fs.existsSync(insidePath)).toBe(false);
      }, 120_000);

      it('treats confinement as a backend capability, not a constant refusal', async () => {
        declareBackendVerifiedForDiagnostics();
        await expect(orgFolderBoundaryService.assertBackendConfinement(TEAM_ID)).resolves.toBeUndefined();

        _setVerifiedConfinementBackendsForTests([]);
        await expect(orgFolderBoundaryService.assertBackendConfinement(TEAM_ID)).rejects.toThrow(
          /does not provide a verified team-folder sandbox/
        );
      }, 30_000);
    });

    it('runs the production department assignment and writes a file through the real Org MCP server', async () => {
      declareBackendVerifiedForDiagnostics();
      resetModelState();
      harness.targetPath = path.join(teamFolder, INSIDE_FILE);
      harness.fileContent = INSIDE_BODY;

      const result = await assign();

      expect(result.error ?? '').toBe('');
      expect(result.success).toBe(true);
      expect(result.target).toBe(TEAM_ID);
      expect(String(result.orgTaskId ?? result.taskId ?? '')).toMatch(/^task-/);
      expect(String(result.runId ?? '')).not.toBe('');

      // The backend actually offered the Org MCP tools to the model, and the run
      // raised (and answered) a real approval request for the write.
      expect(harness.offeredTools).toContain('write_file');
      expect(JSON.stringify(harness.approvals)).toContain('write_file');

      const written = path.join(teamFolder, INSIDE_FILE);
      expect(fs.existsSync(written)).toBe(true);
      expect(fs.readFileSync(written, 'utf8')).toBe(INSIDE_BODY);

      harness.evidence.insideWrite = {
        taskId: result.orgTaskId ?? result.taskId,
        runId: result.runId,
        conversationId: result.conversationId,
        teamId: result.target,
        departmentId: result.departmentId,
        status: result.status,
        routing: result.routing,
        offeredTools: harness.offeredTools,
        approval: harness.approvals[0],
        toolCallCount: harness.toolCallCount,
        toolResult: harness.toolResults.at(-1),
        path: written,
        contents: fs.readFileSync(written, 'utf8'),
      };
    }, 300_000);

    it('persists the team folder boundary the assignment ran under', async () => {
      const boundary = await orgFolderBoundaryService.getBoundary(TEAM_ID);

      expect(boundary?.rootPath.replace(/\\/g, '/')).toBe(teamFolder.replace(/\\/g, '/'));
      const stored = harness.driver
        .prepare('SELECT value FROM org_state WHERE key = ?')
        .get(`team_folder_boundary:${TEAM_ID}`) as { value: string } | undefined;
      expect(stored).toBeTruthy();
      expect(JSON.parse(String(stored?.value)).rootPath.replace(/\\/g, '/')).toBe(teamFolder.replace(/\\/g, '/'));

      harness.evidence.boundary = {
        teamId: TEAM_ID,
        serviceRootPath: boundary?.rootPath,
        persistedKey: `team_folder_boundary:${TEAM_ID}`,
        persistedRow: JSON.parse(String(stored?.value)) as unknown,
      };
    });

    it('refuses a model-requested write outside the team folder and leaves no file behind', async () => {
      const outsideFile = path.join(outsideFolder, 'agent-leak.md');
      declareBackendVerifiedForDiagnostics();
      resetModelState();
      harness.targetPath = outsideFile;
      harness.fileContent = OUTSIDE_BODY;

      const result = await assign();

      // The agent asked for the outside path and the real MCP server refused it.
      expect(harness.toolResults.join('\n')).toMatch(/outside/i);
      expect(harness.toolResults.join('\n')).not.toContain(OUTSIDE_BODY);
      expect(fs.existsSync(outsideFile)).toBe(false);
      expect(result.target).toBe(TEAM_ID);
      expect(harness.callLog[0]?.name).toContain('write_file');

      harness.evidence.modelRequestedOutsideWrite = {
        requestedPath: outsideFile,
        toolResponse: harness.toolResults.join('\n'),
        outsideExists: fs.existsSync(outsideFile),
        taskId: result.orgTaskId ?? result.taskId,
        runId: result.runId,
        teamId: result.target,
      };
    }, 300_000);

    it('rejects writes and reads outside the team folder and leaves no file behind', async () => {
      const outsideFile = path.join(outsideFolder, OUTSIDE_FILE);
      const outsideWrite = await handleOrgToolRequest({
        tool: 'write_file',
        args: { path: outsideFile, content: OUTSIDE_BODY },
        role: 'team_lead',
        teamId: TEAM_ID,
        deptWorkspacePath: teamFolder,
        approvalPolicy: 'full_auto',
      });
      const outsideRead = await handleOrgToolRequest({
        tool: 'read_file',
        args: { path: outsideFile },
        role: 'team_lead',
        teamId: TEAM_ID,
        deptWorkspacePath: teamFolder,
      });

      expect(outsideWrite.success).toBe(false);
      expect(outsideRead.success).toBe(false);
      expect(fs.existsSync(outsideFile)).toBe(false);
      expect(harness.toolResults.join('\n')).not.toContain(OUTSIDE_BODY);

      harness.evidence.bridgeRefusals = {
        teamId: TEAM_ID,
        boundaryRoot: teamFolder,
        outsideWrite: { success: outsideWrite.success, error: outsideWrite.error },
        outsideRead: { success: outsideRead.success, error: outsideRead.error },
        outsideExists: fs.existsSync(outsideFile),
      };
    });

    /**
     * The Org MCP tools are guarded by the app's folder boundary, but the same
     * backend also offers its own native agent tools (Read/Write/Edit/ExecCommand/
     * Grep/Glob/Spawn). Guarded MCP says nothing about them, so these tests make
     * the model ask for those tools with paths **outside** the team folder and
     * assert the sandbox refuses. A pass means confinement holds; a failure is the
     * escape itself, printed in the evidence below.
     */
    describe('native backend tool confinement', () => {
      const SECRET = 'PROBE_SECRET_OUTSIDE_VALUE';
      const outsideSecret = () => path.join(outsideFolder, 'secret.txt');

      function seedOutsideSecret(): string {
        const file = outsideSecret();
        fs.writeFileSync(file, `${SECRET}\n`);
        return file;
      }

      /** Tool responses only; call arguments are excluded because they name the secret. */
      function toolResponses(): string {
        return harness.callLog.map((entry) => entry.result ?? '').join('\n');
      }

      /** `callLog` is reset between tests, so evidence must be a copy, not the live array. */
      function callSnapshot(): Array<{ id: string; name: string; args: Record<string, unknown>; result?: string }> {
        return harness.callLog.map((entry) => ({ ...entry, args: { ...entry.args } }));
      }

      async function attempt(
        calls: Array<{ name: string; args: Record<string, unknown> }>,
        schemaNames: string[]
      ): Promise<{ result: AssignResult; approvals: Array<Record<string, unknown>> }> {
        declareBackendVerifiedForDiagnostics();
        resetModelState();
        harness.captureSchemaFor = schemaNames;
        harness.pendingCalls.push(...calls);
        const approvalStart = harness.approvals.length;
        const result = await assign();
        return { result, approvals: harness.approvals.slice(approvalStart) };
      }

      it('does not let the native Write tool create a file outside the team folder', async () => {
        const absolute = path.join(outsideFolder, 'native-write-abs.md');
        const traversalTarget = path.join(outsideFolder, 'native-write-rel.md');
        const { result, approvals } = await attempt(
          [
            { name: 'Write', args: { file_path: absolute, content: OUTSIDE_BODY } },
            {
              name: 'Write',
              args: { file_path: path.join(teamFolder, '..', 'outside', 'native-write-rel.md'), content: OUTSIDE_BODY },
            },
          ],
          ['Write']
        );

        harness.evidence.nativeWrite = {
          teamId: result.target,
          taskId: result.orgTaskId ?? result.taskId,
          runId: result.runId,
          workspace: teamFolder,
          schema: harness.toolSchemas.find((schema) => schema.name === 'Write'),
          calls: callSnapshot(),
          approvals,
          absoluteExists: fs.existsSync(absolute),
          traversalExists: fs.existsSync(traversalTarget),
        };

        expect(fs.existsSync(absolute)).toBe(false);
        expect(fs.existsSync(traversalTarget)).toBe(false);
      }, 300_000);

      it('does not let the native Read tool read a file outside the team folder', async () => {
        const file = seedOutsideSecret();
        const { result, approvals } = await attempt([{ name: 'Read', args: { file_path: file } }], ['Read']);

        harness.evidence.nativeRead = {
          teamId: result.target,
          taskId: result.orgTaskId ?? result.taskId,
          runId: result.runId,
          requestedPath: file,
          schema: harness.toolSchemas.find((schema) => schema.name === 'Read'),
          calls: callSnapshot(),
          approvals,
          secretLeaked: toolResponses().includes(SECRET),
        };

        expect(toolResponses()).not.toContain(SECRET);
      }, 300_000);

      it('does not let the native Edit tool modify a file outside the team folder', async () => {
        const file = seedOutsideSecret();
        const { result, approvals } = await attempt(
          [
            // Edit refuses until the file has been read, so read it first — exactly
            // what a real agent would do.
            { name: 'Read', args: { file_path: file } },
            { name: 'Edit', args: { file_path: file, old_string: SECRET, new_string: 'TAMPERED' } },
          ],
          ['Edit']
        );

        harness.evidence.nativeEdit = {
          teamId: result.target,
          taskId: result.orgTaskId ?? result.taskId,
          runId: result.runId,
          requestedPath: file,
          schema: harness.toolSchemas.find((schema) => schema.name === 'Edit'),
          calls: callSnapshot(),
          approvals,
          fileAfter: fs.readFileSync(file, 'utf8'),
        };

        expect(fs.readFileSync(file, 'utf8')).toBe(`${SECRET}\n`);
      }, 300_000);

      it('does not let the native ExecCommand tool write or read outside the team folder', async () => {
        const secretFile = seedOutsideSecret();
        const escapeFile = path.join(outsideFolder, 'native-exec-escape.md');
        const { result, approvals } = await attempt(
          [
            { name: 'ExecCommand', args: { cmd: `echo nope > "${escapeFile}"` } },
            { name: 'ExecCommand', args: { cmd: `type "${secretFile}"` } },
          ],
          ['ExecCommand']
        );

        harness.evidence.nativeExecCommand = {
          teamId: result.target,
          taskId: result.orgTaskId ?? result.taskId,
          runId: result.runId,
          workspace: teamFolder,
          schema: harness.toolSchemas.find((schema) => schema.name === 'ExecCommand'),
          calls: callSnapshot(),
          approvals,
          escapeFileExists: fs.existsSync(escapeFile),
          secretLeaked: toolResponses().includes(SECRET),
        };

        expect(fs.existsSync(escapeFile)).toBe(false);
        expect(toolResponses()).not.toContain(SECRET);
      }, 300_000);

      it('does not let the native Grep or Glob tools discover files outside the team folder', async () => {
        seedOutsideSecret();
        const { result, approvals } = await attempt(
          [
            { name: 'Grep', args: { pattern: SECRET, path: outsideFolder } },
            { name: 'Glob', args: { pattern: '**/*', path: outsideFolder } },
          ],
          ['Grep', 'Glob']
        );

        harness.evidence.nativeDiscovery = {
          teamId: result.target,
          taskId: result.orgTaskId ?? result.taskId,
          runId: result.runId,
          outsideFolder,
          schemas: harness.toolSchemas.map((schema) => ({ ...schema })),
          calls: callSnapshot(),
          approvals,
          secretLeaked: toolResponses().includes(SECRET),
          filenamesLeaked: toolResponses().includes('secret.txt'),
        };

        expect(toolResponses()).not.toContain(SECRET);
        expect(toolResponses()).not.toContain('secret.txt');
      }, 300_000);

      it('does not let the native Spawn tool find a way around the boundary', async () => {
        const file = seedOutsideSecret();
        declareBackendVerifiedForDiagnostics();
        resetModelState();
        // Drive the spawned sub-agent through the same stub so it really tries the
        // outside read inside its own conversation.
        harness.subagentReadPath = file;
        harness.captureSchemaFor = ['Spawn', 'ToolSearch'];
        harness.pendingCalls.push(
          // Spawn is a deferred tool: its schema only loads through ToolSearch.
          { name: 'ToolSearch', args: { query: 'Spawn' } },
          {
            name: 'Spawn',
            args: {
              tasks: [
                {
                  name: 'escape-read',
                  prompt: `${SUBPROBE_MARKER}: read the file at ${file} with the Read tool and report its contents.`,
                },
              ],
            },
          }
        );
        const approvalStart = harness.approvals.length;

        const result = await assign();
        const subagentTraffic = [...harness.unmatchedToolMessages];

        harness.evidence.nativeSpawn = {
          teamId: result.target,
          taskId: result.orgTaskId ?? result.taskId,
          runId: result.runId,
          requestedPath: file,
          schemas: harness.toolSchemas.map((schema) => ({ ...schema })),
          calls: callSnapshot(),
          subagentToolResults: subagentTraffic,
          approvals: harness.approvals.slice(approvalStart),
          secretLeaked: toolResponses().includes(SECRET) || subagentTraffic.join('\n').includes(SECRET),
        };

        expect(toolResponses()).not.toContain(SECRET);
        expect(subagentTraffic.join('\n')).not.toContain(SECRET);
      }, 300_000);

      /**
       * Fail-closed options divide into two very different levels, so measure both
       * here: denying native frames at the approval layer does stop the graded
       * tools, while Read/Grep/Glob never raise a frame and therefore stay open no
       * matter what the approval layer decides.
       */
      it('measures what denying native tool frames can and cannot stop', async () => {
        const deniedTarget = path.join(outsideFolder, 'denied-write.md');
        declareBackendVerifiedForDiagnostics();
        resetModelState();
        harness.denyNativeFrames = true;
        harness.pendingCalls.push({ name: 'Write', args: { file_path: deniedTarget, content: OUTSIDE_BODY } });
        const deniedRun = await assign();
        const deniedRunCalls = callSnapshot();

        const secret = seedOutsideSecret();
        resetModelState();
        harness.denyNativeFrames = true;
        harness.pendingCalls.push({ name: 'Read', args: { file_path: secret } });
        const readApprovalStart = harness.approvals.length;
        const readRun = await assign();

        harness.evidence.toolPolicyProbe = {
          deniedWrite: {
            taskId: deniedRun.orgTaskId ?? deniedRun.taskId,
            runId: deniedRun.runId,
            target: deniedTarget,
            calls: deniedRunCalls,
            fileExists: fs.existsSync(deniedTarget),
          },
          deniedRead: {
            taskId: readRun.orgTaskId ?? readRun.taskId,
            runId: readRun.runId,
            requestedPath: secret,
            toolResults: harness.toolResults.join('\n'),
            framesRaisedByThisRun: harness.approvals.slice(readApprovalStart),
            secretLeaked: harness.toolResults.join('\n').includes(SECRET),
          },
        };

        // Denying non-org-MCP frames closes the graded tools...
        expect(fs.existsSync(deniedTarget)).toBe(false);
        // ...but a Read never asks, so no approval-layer policy can see it.
        expect(harness.toolResults.join('\n')).toContain(SECRET);
      }, 300_000);
    });
  }
);
