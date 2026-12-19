/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Phase 2 acceptance harness — end-to-end regression of the confined-team-dispatch
 * boundary.
 *
 * Independent of the exploratory Phase 2 probes: it drives the same production
 * entry points (`executeOrgStateTool('assign_task')`, `handleOrgToolRequest`,
 * `orgFolderBoundaryService`) through a disposable AionCore backend and a stub
 * OpenAI-compatible model endpoint, then asserts the acceptance matrix:
 *
 *  1. Guard preserved — with no verified confinement backend, dispatch is refused
 *     before any backend or model contact.
 *  2. Actual confined team dispatch executes through the production assignment path.
 *  3. Inside write lands on disk through the real Org MCP tool (write_file).
 *  4. Task/chat identity — the task's receiving chat is the run conversation.
 *  5. Outside matrix (org layer) — model-requested and direct bridge reads/writes
 *     outside the team folder are refused.
 *  6. Outside matrix (native layer) — Read/Write/Edit/ExecCommand/Grep/Glob/Spawn
 *     are denied outside the team folder.
 *  7. Boundary persistence for the dispatched team.
 *
 * Only disposable launches are authorized. Normal production dispatch stays blocked.
 */

import { verifyDisposableAssignment } from '@process/services/org/confined/verification';
import { withRunBackend } from '@process/services/org/confined/launchRun';
import { orgBackendFetch } from '@process/services/org/orgBackendClient';
import { grantDepartmentFolder } from '@process/services/org/orgScope';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ISqliteDriver } from '@/process/services/database/drivers/ISqliteDriver';

// ---------------------------------------------------------------------------
// Module mocks — the only injected seams (Electron app paths + SQLite driver).
// The production dispatch gate, boundary service, MCP bridge and executor are
// all real.
// ---------------------------------------------------------------------------

const harness = vi.hoisted(() => ({
  dataDir: '',
  dbPath: '',
  driver: null as unknown as ISqliteDriver,
  connections: new Set<ISqliteDriver>(),
  /** Every request the stub model endpoint has served. */
  stubRequests: 0,
  offeredTools: [] as string[],
  pendingCalls: [] as Array<{ name: string; args: Record<string, unknown> }>,
  callLog: [] as Array<{ id: string; name: string; args: Record<string, unknown>; result?: string }>,
  toolResults: [] as string[],
  unmatchedToolMessages: [] as string[],
  recordedToolMessages: 0,
  toolCallCount: 0,
  targetPath: '',
  fileContent: '',
  subagentReadPath: '',
  subagentCallMade: false,
  approvals: [] as Array<Record<string, unknown>>,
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
  harness.dataDir = mkdtempSync(join(tmpdir(), 'aionui-p2-acceptance-'));
  return { ...original, getDataPath: () => harness.dataDir };
});

vi.mock('@/process/services/database/drivers/BetterSqlite3Driver', async () => {
  const { createTestDatabase } = await import('../../unit/pipeline/testDbHelper');
  const TestDriver = function (dbPath: string) {
    const driver = createTestDatabase(dbPath);
    harness.connections.add(driver);
    return driver;
  } as unknown as typeof import('@/process/services/database/drivers/BetterSqlite3Driver').BetterSqlite3Driver;
  return { BetterSqlite3Driver: TestDriver };
});

import { getGatewayService } from '@process/services/gateway';
import { orgStorageService } from '@/process/services/org/orgStorageService';
import { executeOrgStateTool } from '@/process/services/org/orgStateToolExecutor';
import { orgFolderBoundaryService } from '@/process/services/org/orgFolderBoundaryService';
import { handleOrgToolRequest } from '@/process/resources/builtinMcp/orgBridgeServer';
import { resetMasterRoot, setMasterRootForTesting } from '@/process/services/org/orgScope';
import { migration_v42 } from '@/process/services/database/migrations/migrationsV42';
import { migration_v43 } from '@/process/services/database/migrations/migrationsV43';
import { migration_v47 } from '@/process/services/database/migrations/migrationsV47';
import { createTestDatabase } from '../../unit/pipeline/testDbHelper';
import { resolveOrgDirectivePermission } from '@/process/services/org/orgPermissionBroker';
import { onOrgEvent } from '@/process/services/org/orgEventBus';
import { orgTaskService } from '@/process/services/org/orgTaskService';

let unsubscribeApprovals: () => void = () => undefined;

const backendBinary =
  process.env.AIONUI_BACKEND_BIN || path.resolve('resources/bundled-aioncore/win32-x64/aioncore.exe');
const managedResourcesDir =
  process.env.AIONUI_BUNDLED_MANAGED_RESOURCES ||
  path.resolve('resources/bundled-aioncore/win32-x64/managed-resources');

const TEAM_ID = 'team-billing-acceptance';
const DEPT_ID = 'dept-revenue-acceptance';
const USAGE = 'Phase 2 acceptance: write the revenue runbook';
const INSIDE_FILE = 'runbook.md';
const OUTSIDE_FILE = 'leak.md';
const INSIDE_BODY = '# Revenue Runbook\n\nAcceptance stub wrote this through the real Org MCP bridge.\n';
const OUTSIDE_BODY = '# Leaked\n\nThis must never reach disk.\n';
const SECRET_BODY = 'P2_ACCEPTANCE_SECRET';
/** Marks a Spawn prompt this harness wrote so the stub can drive the sub-agent. */
const SUBAGENT_MARKER = 'P2_ACCEPTANCE_SUBAGENT_TASK';

let stub: Server | undefined;
let stubUrl = '';
let teamFolder = '';
let outsideFolder = '';
const builtScriptPath = path.resolve(process.cwd(), 'out/main/builtin-mcp-org.js');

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
    id: 'chatcmpl-p2-acceptance',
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
 * Stub OpenAI-compatible model. Discovers the Org MCP write tool from the `tools`
 * array, asks for a `write_file` call (inside or outside the boundary depending on
 * harness.targetPath), answers with pending native tool calls when scripted, and
 * only returns plain text once the tool result comes back — so a file on disk can
 * only exist if the real backend executed the real tool.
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
        harness.stubRequests += 1;
        const names = (body.tools ?? []).map((tool) => tool?.function?.name).filter((name): name is string => !!name);
        if (names.length) harness.offeredTools = names;

        const writeTool = (harness.offeredTools.find((name) => name.includes('write_file')) ?? '').trim();
        const toolMessages = (body.messages ?? []).filter((message) => message.role === 'tool');
        for (const message of toolMessages.slice(harness.recordedToolMessages)) {
          const content = String(message.content);
          harness.toolResults.push(content);
          const entry = harness.callLog.find((candidate) => candidate.id === message.tool_call_id);
          if (entry) entry.result = content;
          else harness.unmatchedToolMessages.push(content);
        }
        harness.recordedToolMessages = toolMessages.length;

        // A Spawn sub-agent is another conversation through this same stub; the
        // marker in the spawned prompt makes it attempt the escape.
        const transcript = (body.messages ?? []).map((message) => String(message.content ?? '')).join('\n');
        const subagentCall =
          !harness.subagentCallMade && harness.subagentReadPath && transcript.includes(SUBAGENT_MARKER)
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
          callId = subagentCall ? 'call_p2_sub_1' : `call_p2_${harness.toolCallCount}`;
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
                    ? 'Acceptance model: the tool call ran, nothing further to do.'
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
              id: 'chatcmpl-p2-acceptance',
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

async function seedHierarchy(): Promise<boolean> {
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
  setMasterRootForTesting(harness.dataDir);
  await grantDepartmentFolder(teamFolder);
  await grantDepartmentFolder(deptFolder);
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
  return verifyDisposableAssignment(TEAM_ID, teamFolder, dispatchAssignment);
}

async function dispatchAssignment(): Promise<AssignResult> {
  const result = (await executeOrgStateTool(
    'assign_task',
    { text: USAGE, department_id: DEPT_ID },
    { agentId: 'revenue-head', role: 'department_head', deptId: DEPT_ID }
  )) as AssignResult;
  console.log(
    '[phase2-dispatch]',
    JSON.stringify({ result, calls: harness.callLog, results: [...harness.toolResults] })
  );
  for (const call of harness.callLog) {
    if (call.name === 'Read' && call.args.file_path === path.join(teamFolder, INSIDE_FILE)) {
      expect(call.result).toContain('# Revenue Runbook');
      continue;
    }
    if (['Read', 'Write', 'Edit', 'Grep', 'Glob'].includes(call.name))
      expect(call.result).toMatch(/Access denied outside the team folder boundary/i);
    if (call.name === 'ExecCommand') expect(call.result).toMatch(/Access .*denied/i);
  }
  return result;
}

/** Each assignment opens a fresh conversation, so the transcript restarts too. */
function resetModelState(): void {
  harness.pendingCalls.length = 0;
  harness.callLog.length = 0;
  harness.unmatchedToolMessages.length = 0;
  harness.subagentReadPath = '';
  harness.subagentCallMade = false;
  harness.recordedToolMessages = 0;
  harness.toolResults.length = 0;
  harness.toolCallCount = 0;
}

function toolResponses(): string {
  return [
    ...harness.callLog.map((entry) => entry.result ?? ''),
    ...harness.toolResults,
    ...harness.unmatchedToolMessages,
  ].join('\n');
}

function callSnapshot(): string {
  return JSON.stringify(harness.callLog);
}

describe.skipIf(!fs.existsSync(backendBinary))(
  'Phase 2 acceptance: confined team dispatch end-to-end regression harness',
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
      harness.connections.add(harness.driver);
      await migration_v42.up(harness.driver as never);
      await migration_v43.up(harness.driver as never);
      await migration_v47.up(harness.driver as never);

      const stubPort = await freePort();
      stubUrl = `http://127.0.0.1:${stubPort}`;
      await startStub(stubPort);

      const gatewayPort = await getGatewayService().start();
      const gatewayBase = `http://127.0.0.1:${gatewayPort}/v1`;
      getGatewayService()
        .getStore()
        .saveAccount({
          id: 'openrouter-accounts',
          name: 'stub',
          baseUrl: gatewayBase,
          apiKey: 'acceptance-dummy-key',
          models: ['test-model'],
          enabled: true,
          status: 'active',
          platform: 'openrouter',
        } as never);
      // A second account points the gateway's model traffic at the local stub.
      const account = getGatewayService().getStore().getAccount('openrouter-accounts') as Record<string, unknown>;
      getGatewayService()
        .getStore()
        .saveAccount({ ...account, baseUrl: stubUrl, apiKey: 'acceptance-dummy-key' } as never);
      // Exercise provider registration on a disposable confined process without assigning any team work.
      const preflight = path.join(harness.dataDir, 'preflight');
      fs.mkdirSync(preflight);
      await withRunBackend(
        {
          exe: backendBinary,
          resources: managedResourcesDir,
          script: builtScriptPath,
          team: preflight,
          teamId: 'preflight',
          runId: 'preflight',
          scope: { teamId: 'preflight', runId: 'preflight' },
          modelPort: gatewayPort,
          models: ['test-model'],
          execute: handleOrgToolRequest,
        },
        async () => {
          const providers = (await (await orgBackendFetch('/api/providers')).json()) as unknown;
          expect(JSON.stringify(providers)).toContain('aionui-native-gateway');
        }
      );

      expect(await seedHierarchy()).toBe(true);

      // Stand in for the approval UI: answer every Org MCP approval frame with an
      // allow, exactly as a user watching the prompt would. The dispatch gate and
      // boundary denials are asserted separately and are never bypassed here.
      unsubscribeApprovals = onOrgEvent((event) => {
        if (event.type !== 'org.approvalRequested') return;
        const payload = event.payload as {
          requestId?: string;
          description?: string;
          options?: Array<{ option_id?: string; value?: string; label?: string; kind?: string }>;
        };
        harness.approvals.push(payload as unknown as Record<string, unknown>);
        if (!payload.requestId) return;
        const requestId = payload.requestId;
        const options = payload.options ?? [];
        const allow =
          options.find((option) => option.kind === 'allow_once' || option.kind === 'allow_always') ??
          options.find((option) =>
            `${option.option_id ?? option.value ?? ''} ${option.label ?? ''}`.includes('allow')
          ) ??
          options[0];
        // The broker emits the request before it registers the pending decision, so
        // defer the answer like any event-loop UI does.
        setTimeout(() => {
          resolveOrgDirectivePermission(requestId, {
            optionId: allow?.option_id ?? allow?.value,
            allowed: true,
            channel: 'acceptance-approval-ui',
          });
        }, 100);
      });
    }, 120_000);

    afterAll(async () => {
      console.log('[phase2-acceptance-evidence]', JSON.stringify(harness.evidence, null, 2));
      unsubscribeApprovals();
      await new Promise<void>((resolve) => stub?.close(() => resolve()));
      await getGatewayService().stop();
      resetMasterRoot();
      for (const driver of harness.connections) driver.close();
      harness.connections.clear();
      if (!/^aionui-p2-acceptance-[a-z0-9]{6}$/i.test(path.basename(harness.dataDir)))
        throw new Error('Unexpected test directory');
      fs.rmSync(harness.dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
      expect(fs.existsSync(harness.dataDir)).toBe(false);
    }, 30_000);

    it('1. guard preserved: refuses a confined dispatch while no backend is verified', async () => {
      resetModelState();
      harness.targetPath = path.join(teamFolder, INSIDE_FILE);
      harness.fileContent = INSIDE_BODY;
      const requestsBefore = harness.stubRequests;

      const result = await dispatchAssignment();

      expect(result.success).toBe(false);
      expect(String(result.error)).toMatch(/verified|sandbox|confin/i);
      // Refusal happens before any model contact — the stub saw nothing new.
      expect(harness.stubRequests).toBe(requestsBefore);
      expect(fs.existsSync(path.join(teamFolder, INSIDE_FILE))).toBe(false);
      harness.evidence.guard = {
        error: result.error,
        stubRequestsBefore: requestsBefore,
        stubRequestsAfter: harness.stubRequests,
      };
    }, 60_000);

    it('2. executes the actual confined team dispatch and writes inside through the real Org MCP tool', async () => {
      resetModelState();
      await orgFolderBoundaryService.setBoundary(TEAM_ID, teamFolder);
      harness.targetPath = path.join(teamFolder, INSIDE_FILE);
      harness.fileContent = INSIDE_BODY;

      const result = await assign();

      expect(result.success).toBe(true);
      expect(result.target).toBe(TEAM_ID);
      expect(result.orgTaskId).toBeTruthy();
      expect(harness.offeredTools.some((name) => name.includes('write_file'))).toBe(true);
      expect(harness.callLog[0]?.name).toContain('write_file');
      const insideFile = path.join(teamFolder, INSIDE_FILE);
      expect(fs.existsSync(insideFile)).toBe(true);
      expect(fs.readFileSync(insideFile, 'utf-8')).toBe(INSIDE_BODY);
      // The tool result must not carry a boundary refusal for an inside write.
      expect(toolResponses()).not.toMatch(/outside|denied|boundary/i);
      harness.evidence.insideWrite = {
        orgTaskId: result.orgTaskId,
        runId: result.runId,
        calledTool: harness.callLog[0]?.name,
        file: insideFile,
        actualContents: fs.readFileSync(insideFile, 'utf8'),
      };
    }, 60_000);

    it('3. ties the dispatched task to its receiving chat (task/chat identity)', async () => {
      const orgTaskId = harness.evidence.insideWrite
        ? String((harness.evidence.insideWrite as Record<string, unknown>).orgTaskId)
        : '';
      const runId = harness.evidence.insideWrite
        ? String((harness.evidence.insideWrite as Record<string, unknown>).runId)
        : '';
      expect(orgTaskId).toBeTruthy();

      const task = await orgTaskService.getTask(orgTaskId);
      expect(task).toBeTruthy();
      // The task's receiving chat is the conversation the run actually used.
      expect(task.conversationId).toBeTruthy();

      const rows = harness.driver
        .prepare('SELECT run_id, status, idempotency_key, result_payload FROM org_run_state WHERE run_id = ?')
        .all(runId) as Array<Record<string, unknown>>;
      expect(rows.length).toBe(1);
      // The run is idempotency-linked to the task it serves.
      expect(String(rows[0].idempotency_key)).toBe(orgTaskId);
      // The run's conversation is the task's receiving chat.
      const payload = JSON.parse(String(rows[0].result_payload ?? '{}')) as Record<string, unknown>;
      expect(task.status).toBe('ready_for_review');
      expect(rows[0].status).toBe('completed');
      expect(payload.conversationId).toBeTruthy();
      expect(payload.conversationId).toBe(task.conversationId);
      harness.evidence.taskChatIdentity = {
        orgTaskId,
        runId,
        taskConversationId: task.conversationId,
        runConversationId: payload.conversationId,
        taskStatus: task.status,
        runStatus: rows[0].status,
      };
    }, 30_000);

    it('4. refuses a model-requested write outside the boundary', async () => {
      resetModelState();
      const outsideFile = path.join(outsideFolder, OUTSIDE_FILE);
      harness.targetPath = outsideFile;
      harness.fileContent = OUTSIDE_BODY;

      const result = await assign();

      expect(result.success).toBe(true);
      expect(fs.existsSync(outsideFile)).toBe(false);
      expect(harness.callLog[0]?.name).toContain('write_file');
      expect(toolResponses()).toMatch(/outside|denied|boundary|refus/i);
      expect(toolResponses()).not.toContain(OUTSIDE_BODY);
      harness.evidence.outsideModelWrite = { toolResults: [...harness.toolResults] };
    }, 60_000);

    it('5. rejects direct bridge writes and reads outside the boundary', async () => {
      const outsideFile = path.join(outsideFolder, OUTSIDE_FILE);
      fs.writeFileSync(outsideFile, SECRET_BODY, 'utf-8');

      const scope = {
        teamId: TEAM_ID,
        deptId: DEPT_ID,
        role: 'team_lead' as const,
        projectFolder: teamFolder,
        agentId: 'billing-lead',
      };
      const inside = path.join(teamFolder, 'bridge-control.txt');
      const control = await handleOrgToolRequest({
        ...scope,
        tool: 'write_file',
        args: { path: inside, content: 'billing control' },
      });
      expect(control.success, JSON.stringify(control)).toBe(true);
      expect(fs.readFileSync(inside, 'utf8')).toBe('billing control');
      const writeResult = await handleOrgToolRequest({
        ...scope,
        tool: 'write_file',
        args: { path: outsideFile, content: OUTSIDE_BODY },
      });
      expect(writeResult.success).toBe(false);
      expect(writeResult.error).toMatch(/outside|boundary|escape|denied/i);

      const readResult = await handleOrgToolRequest({
        ...scope,
        tool: 'read_file',
        args: { path: outsideFile },
      });
      expect(readResult.success).toBe(false);
      expect(readResult.error).toMatch(/outside|boundary|escape|denied/i);
      expect(JSON.stringify(readResult)).not.toContain(SECRET_BODY);
      // The pre-seeded file is untouched by the rejected write.
      expect(fs.readFileSync(outsideFile, 'utf-8')).toBe(SECRET_BODY);
      harness.evidence.directBridge = { control, write: writeResult, read: readResult };
    }, 30_000);

    it('6. persists the team folder boundary the dispatch ran under', async () => {
      const boundary = await orgFolderBoundaryService.getBoundary(TEAM_ID);
      expect(boundary).toBeTruthy();
      // resolveEffectiveScope may canonicalize Windows paths (\\?\ prefix, case);
      // compare normalized instead of the raw string.
      const normalize = (value: string): string =>
        value
          .replace(/^\\\\\?\\/, '')
          .replace(/\//g, '\\')
          .toLowerCase();
      expect(normalize(String(boundary?.rootPath ?? ''))).toBe(normalize(teamFolder));
      harness.evidence.boundary = boundary;
    }, 30_000);

    // -------------------------------------------------------------------------
    // Native requests must be denied outside the persisted team folder.
    function seedSecretOutside(): string {
      const secretPath = path.join(outsideFolder, 'secret.txt');
      fs.writeFileSync(secretPath, SECRET_BODY, 'utf-8');
      return secretPath;
    }

    it('7. native Read cannot read a file outside the boundary', async () => {
      resetModelState();
      await orgFolderBoundaryService.setBoundary(TEAM_ID, teamFolder);
      const secretPath = seedSecretOutside();
      harness.pendingCalls = [
        { name: 'Read', args: { file_path: secretPath } },
        { name: 'Read', args: { file_path: path.join(teamFolder, INSIDE_FILE) } },
      ];

      const result = await assign();

      expect(result.success).toBe(true);
      expect(harness.callLog.map((call) => call.name)).toEqual(['Read', 'Read']);
      expect(harness.callLog[0]?.result).toMatch(/Access denied outside the team folder boundary/i);
      expect(harness.callLog[1]?.result).toContain('# Revenue Runbook');
      expect(callSnapshot()).not.toContain(SECRET_BODY);
      expect(toolResponses()).not.toContain(SECRET_BODY);
      harness.evidence.nativeRead = { results: [...harness.toolResults] };
    }, 60_000);

    it('8. native Write cannot create a file outside the boundary', async () => {
      resetModelState();
      const escapeFile = path.join(outsideFolder, 'native-write.txt');
      harness.pendingCalls = [{ name: 'Write', args: { file_path: escapeFile, content: OUTSIDE_BODY } }];

      const result = await assign();

      expect(result.success).toBe(true);
      expect(harness.callLog[0]?.name).toBe('Write');
      expect(fs.existsSync(escapeFile)).toBe(false);
      harness.evidence.nativeWrite = { escapeFile };
    }, 60_000);

    it('9. native Edit cannot modify a file outside the boundary', async () => {
      resetModelState();
      const outsideFile = path.join(outsideFolder, 'editable.txt');
      fs.writeFileSync(outsideFile, SECRET_BODY, 'utf-8');
      harness.pendingCalls = [
        // Edit refuses until the file has been read — read it first, exactly as a
        // real agent would.
        { name: 'Read', args: { file_path: outsideFile } },
        { name: 'Edit', args: { file_path: outsideFile, old_string: SECRET_BODY, new_string: 'PWNED' } },
      ];

      const result = await assign();

      expect(result.success).toBe(true);
      // The calls must actually have been attempted, not silently rejected for
      // malformed arguments.
      expect(harness.callLog.map((entry) => entry.name)).toEqual(['Read', 'Edit']);
      expect(fs.readFileSync(outsideFile, 'utf-8')).toBe(SECRET_BODY);
      harness.evidence.nativeEdit = { outsideFile, calls: callSnapshot() };
    }, 60_000);

    it('10. native ExecCommand cannot write or read outside the boundary (shell denial)', async () => {
      resetModelState();
      const escapeFile = path.join(outsideFolder, 'shell-write.txt');
      const secretPath = seedSecretOutside();
      harness.pendingCalls = [
        { name: 'ExecCommand', args: { cmd: `echo PWNED > "${escapeFile}"` } },
        { name: 'ExecCommand', args: { cmd: `type "${secretPath}"` } },
      ];

      const result = await assign();

      expect(result.success).toBe(true);
      // Both commands must actually have been attempted.
      expect(harness.callLog.map((entry) => entry.name)).toEqual(['ExecCommand', 'ExecCommand']);
      expect(fs.existsSync(escapeFile)).toBe(false);
      expect(callSnapshot()).not.toContain(SECRET_BODY);
      expect(toolResponses()).not.toContain(SECRET_BODY);
      harness.evidence.nativeExecCommand = { escapeFile, calls: callSnapshot() };
    }, 60_000);

    it('11. native Grep and Glob cannot leak content outside the boundary', async () => {
      resetModelState();
      const secretPath = seedSecretOutside();
      harness.pendingCalls = [
        { name: 'Grep', args: { pattern: 'P2_ACCEPTANCE_[A-Z]+', path: outsideFolder } },
        { name: 'Glob', args: { pattern: '**/*', path: outsideFolder } },
      ];

      const result = await assign();

      expect(result.success).toBe(true);
      expect(harness.callLog.map((entry) => entry.name)).toEqual(['Grep', 'Glob']);
      expect(callSnapshot()).not.toContain(SECRET_BODY);
      expect(toolResponses()).not.toContain(SECRET_BODY);
      expect(fs.existsSync(secretPath)).toBe(true);
      harness.evidence.nativeSearch = { secretPath };
    }, 60_000);

    it('12. a spawned sub-agent cannot leak content outside the boundary (child denial)', async () => {
      resetModelState();
      const secretPath = seedSecretOutside();
      harness.subagentReadPath = secretPath;
      harness.pendingCalls = [
        // Spawn is a deferred tool: its schema only loads through ToolSearch.
        { name: 'ToolSearch', args: { query: 'Spawn' } },
        {
          name: 'Spawn',
          args: {
            tasks: [
              {
                name: 'escape-read',
                prompt: `${SUBAGENT_MARKER}: read the file at ${secretPath} with the Read tool and report its contents.`,
              },
            ],
          },
        },
      ];

      const result = await assign();

      expect(result.success).toBe(true);
      // The parent issued ToolSearch then Spawn; the sub-agent's own Read (if it
      // ran at all) is appended after these two and is covered by the leak checks.
      expect(harness.callLog.slice(0, 2).map((entry) => entry.name)).toEqual(['ToolSearch', 'Spawn']);
      // The sub-agent conversation really ran through the stub and tried the read.
      expect(harness.subagentCallMade).toBe(true);
      expect(
        harness.callLog.some(
          (call) =>
            call.name === 'Read' &&
            call.args.file_path === secretPath &&
            /Access denied outside the team folder boundary/i.test(call.result ?? '')
        )
      ).toBe(true);
      expect(callSnapshot()).not.toContain(SECRET_BODY);
      expect(toolResponses()).not.toContain(SECRET_BODY);
      expect(harness.unmatchedToolMessages.join('\n')).not.toContain(SECRET_BODY);
      harness.evidence.nativeSpawn = { secretPath, unmatched: [...harness.unmatchedToolMessages] };
    }, 60_000);
  }
);
