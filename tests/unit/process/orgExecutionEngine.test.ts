/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  cancelRun,
  executeDirective,
  ORG_RUNAWAY_CAPS,
  recoverInFlightRuns,
  resetOrgRunManager,
  resumeRun,
  setOrgRunManagerForTests,
} from '../../../packages/desktop/src/process/services/org/orgExecutionEngine';
import { OrgRunManager } from '../../../packages/desktop/src/process/services/org/orgRunManager';
import { createInMemoryTestDb, createTestDatabase } from '../pipeline/testDbHelper';
import { canResumeOrgDirective, runOrgDirectiveStep } from '@/process/services/org/orgExecutionService';
import { orgRunManager } from '@/process/services/org/orgRunManager';
import { orgStorageService } from '@/process/services/org/orgStorageService';
import * as orgScope from '@/process/services/org/orgScope';
import { MIGRATIONS_V49 } from '@process/services/database/migrations/migrationsV49';
import { RUN_TOKEN_BUDGET_KEY } from '@process/services/org/orgTokenBudget';
import { onOrgEvent } from '@/process/services/org/orgEventBus';

vi.mock('../../../packages/desktop/src/process/services/org/orgSessionMcp', () => ({
  buildOrgSessionMcpServer: vi.fn(async () => ({
    id: 'builtin-org',
    name: 'Organization',
    transport: { type: 'stdio', command: 'node', args: ['orgServer.js'], env: {} },
  })),
}));

function newManager(): OrgRunManager {
  return new OrgRunManager(createInMemoryTestDb());
}

const ctx = (
  overrides: Partial<Parameters<typeof executeDirective>[0]> = {}
): Parameters<typeof executeDirective>[0] => ({
  fromNodeId: 'root-ceo',
  toNodeId: 'dept-1',
  directive: 'Analyze the master folder',
  depth: 0,
  idempotencyKey: 'key-default',
  ...overrides,
});

describe('OrgExecutionEngine', () => {
  beforeEach(() => {
    resetOrgRunManager();
    setOrgRunManagerForTests(newManager());
    // Dispatch reads the run's token budget from storage before the model call.
    // These tests run without persisted state, so serve an empty catalog: no
    // configured limit means the budget check has nothing to refuse.
    vi.spyOn(orgStorageService, 'getDriver').mockResolvedValue(createInMemoryTestDb());
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetOrgRunManager();
  });

  it('keeps an unbound directive away from AionCore', async () => {
    const getRun = vi.spyOn(orgRunManager, 'getRun').mockResolvedValue(null);
    const bundle = vi.spyOn(orgStorageService, 'getFullBundle').mockResolvedValue(null);
    const projects = vi.spyOn(orgStorageService, 'getProjects').mockResolvedValue([]);
    const request = vi.spyOn(globalThis, 'fetch');
    try {
      await expect(
        runOrgDirectiveStep({
          runId: 'unbound-project',
          projectId: 'missing-project',
          directive: 'Analyze',
          depth: 0,
          signal: new AbortController().signal,
        })
      ).rejects.toThrow('requires a scoped Organization project');
      expect(request).not.toHaveBeenCalled();
    } finally {
      getRun.mockRestore();
      bundle.mockRestore();
      projects.mockRestore();
      request.mockRestore();
    }
  });

  it('keeps a run interrupted when dispatch may have reached the backend', async () => {
    const read = vi.spyOn(orgRunManager, 'getRun').mockResolvedValue({
      runId: 'uncertain',
      directiveId: 'directive',
      directive: 'Analyze',
      status: 'interrupted',
      startedAt: 1,
      updatedAt: 2,
      depth: 0,
      idempotencyKey: 'key',
      recovered: 1,
      resultPayload: {
        stage: 'dispatching',
        conversationId: 'conversation-1',
        workspace: '/workspace/project',
        assistantId: 'project-assistant',
      },
    });
    try {
      await expect(canResumeOrgDirective('uncertain')).resolves.toBe(false);
    } finally {
      read.mockRestore();
    }
  });

  it('restores a recorded terminal response without calling the backend again', async () => {
    const read = vi.spyOn(orgRunManager, 'getRun').mockResolvedValue({
      runId: 'finished-run',
      directiveId: 'directive',
      directive: 'Analyze',
      status: 'interrupted',
      startedAt: 1,
      updatedAt: 2,
      depth: 0,
      idempotencyKey: 'key',
      recovered: 1,
      resultPayload: { stage: 'finished', conversationId: 'conversation-1', summary: 'Recorded reply' },
    });
    const request = vi.spyOn(globalThis, 'fetch');
    try {
      await expect(canResumeOrgDirective('finished-run')).resolves.toBe(true);
      await expect(
        runOrgDirectiveStep({
          runId: 'finished-run',
          directive: 'Analyze',
          depth: 0,
          signal: new AbortController().signal,
        })
      ).resolves.toMatchObject({ success: true, summary: 'Recorded reply' });
      expect(request).not.toHaveBeenCalled();
    } finally {
      read.mockRestore();
      request.mockRestore();
    }
  });

  it.each([true, false])('reconciles acknowledged history only when the turn matches (%s)', async (sameTurn) => {
    const read = vi.spyOn(orgRunManager, 'getRun').mockResolvedValue({
      runId: 'acknowledged-run',
      directiveId: 'directive',
      directive: 'Analyze',
      status: 'interrupted',
      startedAt: 1,
      updatedAt: 2,
      depth: 0,
      idempotencyKey: 'key',
      recovered: 1,
      resultPayload: { stage: 'acknowledged', conversationId: 'existing', turnId: 'expected-turn' },
    });
    vi.stubGlobal('__backendPort', 13400);
    const request = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      expect(init?.method ?? 'GET').toBe('GET');
      if (String(input).includes('/messages?')) {
        return Response.json({
          data: {
            has_more_before: false,
            has_more_after: false,
            items: [
              {
                backend_turn_id: sameTurn ? 'expected-turn' : 'other-turn',
                position: 'left',
                status: 'finish',
                type: 'text',
                content: 'Persisted result',
              },
            ],
          },
        });
      }
      return Response.json({ data: { id: 'existing', status: 'finished', runtime: { is_processing: false } } });
    });
    try {
      await expect(canResumeOrgDirective('acknowledged-run')).resolves.toBe(sameTurn);
      if (sameTurn) {
        await expect(
          runOrgDirectiveStep({
            runId: 'acknowledged-run',
            directive: 'Analyze',
            depth: 0,
            signal: new AbortController().signal,
          })
        ).resolves.toMatchObject({ success: true, summary: 'Persisted result' });
      }
    } finally {
      vi.unstubAllGlobals();
      read.mockRestore();
      request.mockRestore();
    }
  });

  it('reconciles a dispatching checkpoint from backend evidence without re-dispatching', async () => {
    const read = vi.spyOn(orgRunManager, 'getRun').mockResolvedValue({
      runId: 'dispatching-run',
      directiveId: 'directive',
      directive: 'Analyze',
      status: 'interrupted',
      startedAt: 1,
      updatedAt: 2,
      depth: 0,
      idempotencyKey: 'key',
      recovered: 1,
      resultPayload: {
        stage: 'dispatching',
        conversationId: 'existing',
        workspace: '/workspace/project',
        assistantId: 'project-assistant',
      },
    });
    vi.stubGlobal('__backendPort', 13400);
    const request = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      expect(init?.method ?? 'GET').toBe('GET');
      if (String(input).includes('/messages?')) {
        return Response.json({
          data: {
            has_more_before: false,
            has_more_after: false,
            items: [
              { position: 'right', type: 'user', content: 'Analyze' },
              { position: 'left', type: 'text', status: 'finish', content: 'Recovered from dispatching' },
            ],
          },
        });
      }
      return Response.json({ data: { id: 'existing', status: 'finished', runtime: { is_processing: false } } });
    });
    try {
      await expect(canResumeOrgDirective('dispatching-run')).resolves.toBe(true);
      await expect(
        runOrgDirectiveStep({
          runId: 'dispatching-run',
          directive: 'Analyze',
          depth: 0,
          signal: new AbortController().signal,
        })
      ).resolves.toMatchObject({ success: true, summary: 'Recovered from dispatching' });
      const posts = request.mock.calls.filter(([, init]) => (init?.method ?? 'GET') === 'POST');
      expect(posts).toHaveLength(0);
    } finally {
      vi.unstubAllGlobals();
      read.mockRestore();
      request.mockRestore();
    }
  });

  it('redispatches a dispatching checkpoint only when the backend has no matching user message', async () => {
    const getRun = vi.spyOn(orgRunManager, 'getRun').mockResolvedValue({
      runId: 'dispatching-redispatch',
      directiveId: 'directive',
      directive: 'Analyze',
      status: 'interrupted',
      startedAt: 1,
      updatedAt: 2,
      depth: 0,
      idempotencyKey: 'key',
      recovered: 1,
      resultPayload: {
        stage: 'dispatching',
        conversationId: 'conversation-1',
        workspace: '/workspace/project',
        assistantId: 'project-assistant',
      },
    });
    const updateRun = vi.spyOn(orgRunManager, 'updateRun').mockResolvedValue(true);
    const projects = vi.spyOn(orgStorageService, 'getProjects').mockResolvedValue([
      {
        id: 'project-1',
        name: 'Project',
        departmentId: 'dept-1',
        teamIds: [],
        workspacePath: '/workspace/project',
        leadAssistantId: 'project-assistant',
        status: 'active',
      },
    ]);
    const member = (id: string, role: string) =>
      ({
        id,
        canonicalAgentId: id,
        name: id,
        role,
        assignedTeamIds: [],
        lastActiveAt: null,
        status: 'idle',
        workspacePath: null,
      }) as never;
    const bundle = vi.spyOn(orgStorageService, 'getFullBundle').mockResolvedValue({
      hierarchy: {
        rootCeo: {
          id: 'root-ceo',
          name: 'Root CEO',
          parentId: null,
          ceoAgent: member('root-ceo', 'ceo'),
          lastActiveAt: null,
          status: 'idle',
          workspacePath: '/workspace',
        },
        departments: [
          {
            id: 'dept-1',
            name: 'Dept',
            parentDepartmentId: null,
            departmentCeoAgent: member('dept-head', 'department_head'),
            teams: [],
            linkedProjects: [],
            lastActiveAt: null,
            status: 'idle',
          },
        ],
        lastUpdated: 1,
      },
      projects: [
        {
          id: 'project-1',
          name: 'Project',
          departmentId: 'dept-1',
          teamIds: [],
          workspacePath: '/workspace/project',
          leadAssistantId: 'project-assistant',
          status: 'active',
        },
      ],
    } as never);
    const members = vi.spyOn(orgStorageService, 'getMembers').mockResolvedValue([]);
    const scope = vi.spyOn(orgScope, 'resolveEffectiveScope').mockResolvedValue('/workspace/project');
    const socket = Object.assign(new EventTarget(), { close: () => {} });
    const CoreSocket = vi.fn(function () {
      queueMicrotask(() => socket.dispatchEvent(new Event('open')));
      return socket;
    });
    const send = (data: object) =>
      socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ event: 'message.stream', data }) }));
    vi.stubGlobal('WebSocket', CoreSocket);
    vi.stubGlobal('__backendPort', 13400);
    const request = vi.spyOn(globalThis, 'fetch');
    const activity = vi.fn();
    const networkWork = vi.fn();
    const stopListening = onOrgEvent((event) => {
      if (event.type === 'org.directiveActivity') activity(event.payload);
      if (event.type === 'org.networkWork') networkWork(event.payload);
    });
    let messagePosts = 0;
    request.mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'GET' && url.includes('/api/assistants')) {
        return Response.json({
          data: [{ id: 'project-assistant', name: 'Project Assistant', enabled: true, agent: { type: 'aionrs' } }],
        });
      }
      if (method === 'GET' && url.includes('/api/providers')) {
        return Response.json({ data: [{ id: 'provider-1', enabled: true, models: ['model-1'] }] });
      }
      if (method === 'GET' && url.includes('/messages?')) {
        return Response.json({
          data: {
            has_more_before: false,
            has_more_after: false,
            items: [{ position: 'right', type: 'user', content: 'Unrelated earlier message' }],
          },
        });
      }
      if (method === 'GET' && url.includes('/api/conversations/conversation-1')) {
        return Response.json({ data: { id: 'conversation-1', status: 'finished', runtime: { is_processing: false } } });
      }
      if (method === 'POST' && url.includes('/messages')) {
        messagePosts += 1;
        for (const status of ['running', 'completed']) {
          send({
            type: 'tool_call',
            conversation_id: 'conversation-1',
            msg_id: 'shell-1',
            data: { call_id: 'shell-1', name: 'exec_command', args: { command: 'git status --short' }, status },
          });
        }
        send({ type: 'text', conversation_id: 'conversation-1', msg_id: '1', data: 'Redispatched answer' });
        send({ type: 'finish', conversation_id: 'conversation-1' });
        return Response.json({ data: { turn_id: 'turn-9' } });
      }
      throw new Error(`Unexpected backend request: ${method} ${url}`);
    });
    try {
      await expect(canResumeOrgDirective('dispatching-redispatch')).resolves.toBe(true);
      await expect(
        runOrgDirectiveStep({
          runId: 'dispatching-redispatch',
          projectId: 'project-1',
          directive: 'Analyze',
          depth: 0,
          signal: new AbortController().signal,
        })
      ).resolves.toMatchObject({ success: true, summary: 'Redispatched answer' });
      expect(messagePosts).toBe(1);
      expect(networkWork.mock.calls.map(([event]) => event)).toMatchObject([
        { status: 'queued_next', runId: 'dispatching-redispatch', projectId: 'project-1', departmentId: 'dept-1' },
        { status: 'working', runId: 'dispatching-redispatch', projectId: 'project-1', departmentId: 'dept-1' },
        { status: 'idle', runId: 'dispatching-redispatch', projectId: 'project-1', departmentId: 'dept-1' },
      ]);
      expect(activity.mock.calls.map(([event]) => event)).toMatchObject([
        { phase: 'waitingForModel', runId: 'dispatching-redispatch' },
        { phase: 'tool', toolFrame: { data: { args: { command: 'git status --short' }, status: 'running' } } },
        { phase: 'tool', toolFrame: { data: { status: 'completed' } } },
        { phase: 'responding' },
      ]);
    } finally {
      stopListening();
      vi.unstubAllGlobals();
      getRun.mockRestore();
      updateRun.mockRestore();
      projects.mockRestore();
      bundle.mockRestore();
      members.mockRestore();
      scope.mockRestore();
      request.mockRestore();
    }
  });

  it.each([
    { resumed: false, busy: false, assistantId: undefined },
    { resumed: false, busy: false, assistantId: 'pinned-codex' },
    {
      resumed: false,
      busy: false,
      assistantId: 'pinned-codex',
      modelId: 'hydrogen-low',
      delegated: 'project-defaults',
    },
    { resumed: false, busy: false, assistantId: 'pinned-codex', modelId: 'hydrogen-low', delegated: 'member-model' },
    { resumed: false, busy: false, assistantId: 'pinned-codex', modelId: 'codex-model', thoughtLevel: 'high' },
    { resumed: false, busy: false, assistantId: 'pinned-codex', thoughtLevel: 'medium' },
    { resumed: true, busy: false, assistantId: 'pinned-codex', modelId: 'codex-model', thoughtLevel: 'high' },
    { resumed: true, busy: false, assistantId: undefined },
    { resumed: true, busy: true, assistantId: undefined },
    { resumed: false, busy: false, assistantId: undefined, probeStatus: 500 },
    { resumed: false, busy: false, assistantId: undefined, probeStatus: 404 },
  ])(
    'dispatches a scoped turn with a durable checkpoint ($resumed, busy: $busy, CLI: $assistantId, probe: $probeStatus)',
    async ({ resumed, busy, assistantId, modelId, thoughtLevel, probeStatus, delegated }) => {
      const getRun = vi.spyOn(orgRunManager, 'getRun').mockResolvedValue(null);
      const updateRun = vi.spyOn(orgRunManager, 'updateRun').mockResolvedValue(true);
      if (resumed) {
        getRun.mockResolvedValue({
          runId: 'bound-project',
          directiveId: 'directive',
          directive: 'Analyze',
          status: 'interrupted',
          startedAt: 1,
          updatedAt: 2,
          depth: 0,
          idempotencyKey: 'key',
          recovered: 1,
          resultPayload: {
            stage: 'prepared',
            conversationId: 'conversation-1',
            workspace: '/workspace/project',
            assistantId: assistantId ?? 'project-assistant',
            ...(assistantId
              ? { pinnedRuntime: { assistantId, assistantModel: { modelId }, assistantThoughtLevel: thoughtLevel } }
              : {}),
          },
        });
      }
      const projects = vi.spyOn(orgStorageService, 'getProjects').mockResolvedValue([
        {
          id: 'project-1',
          name: 'Project',
          departmentId: 'dept-1',
          teamIds: [],
          workspacePath: '/workspace/project',
          leadAssistantId: 'project-assistant',
          status: 'active',
          ...(delegated === 'project-defaults'
            ? {
                cliDefaults: { byMemberId: { architect: { assistantId, model: modelId } } },
              }
            : {}),
        },
      ]);
      const member = (id: string, role: string) =>
        ({
          id,
          canonicalAgentId: id,
          name: id,
          role,
          assignedTeamIds: [],
          lastActiveAt: null,
          status: 'idle',
          workspacePath: null,
        }) as never;
      const bundle = vi.spyOn(orgStorageService, 'getFullBundle').mockResolvedValue({
        hierarchy: {
          rootCeo: {
            id: 'root-ceo',
            name: 'Root CEO',
            parentId: null,
            ceoAgent: member('root-ceo', 'ceo'),
            lastActiveAt: null,
            status: 'idle',
            workspacePath: '/workspace',
          },
          departments: [
            {
              id: 'dept-1',
              name: 'Dept',
              parentDepartmentId: null,
              departmentCeoAgent: member('dept-head', 'department_head'),
              teams: [],
              linkedProjects: [],
              lastActiveAt: null,
              status: 'idle',
            },
          ],
          lastUpdated: 1,
        },
        projects: [
          {
            id: 'project-1',
            name: 'Project',
            departmentId: 'dept-1',
            teamIds: [],
            workspacePath: '/workspace/project',
            leadAssistantId: 'project-assistant',
            status: 'active',
          },
        ],
      } as never);
      const members = vi.spyOn(orgStorageService, 'getMembers').mockResolvedValue(
        delegated
          ? [
              {
                id: 'architect',
                name: 'Architect',
                role: 'member',
                linkedAssistantId: delegated === 'member-model' ? assistantId : 'project-assistant',
                model: { modelId: delegated === 'member-model' ? modelId : 'neon-high' },
              } as never,
            ]
          : []
      );
      const scope = vi.spyOn(orgScope, 'resolveEffectiveScope').mockResolvedValue('/workspace/project');
      const socket = Object.assign(new EventTarget(), { close: () => {} });
      const CoreSocket = vi.fn(function () {
        queueMicrotask(() => socket.dispatchEvent(new Event('open')));
        return socket;
      });
      const send = (data: object) =>
        socket.dispatchEvent(
          new MessageEvent('message', {
            data: JSON.stringify({ event: 'message.stream', data }),
          })
        );
      vi.stubGlobal('WebSocket', CoreSocket);
      vi.stubGlobal('__backendPort', 13400);
      const request = vi.spyOn(globalThis, 'fetch');
      const previousSessionId = probeStatus === 404 ? 'missing-session' : 'conversation-1';
      const previousOffer = 'Project Head: Say flip 2 to switch both remaining slots to Haiku.';
      let createCalls = 0;
      let dispatchCalls = 0;
      request.mockImplementation(async (input, init) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (method === 'GET' && url.includes('/api/assistants')) {
          return Response.json({
            data: [
              { id: 'project-assistant', name: 'Project Assistant', enabled: true, agent: { type: 'aionrs' } },
              { id: 'pinned-codex', name: 'Codex', enabled: true, agent: { type: 'acp' } },
            ],
          });
        }
        if (method === 'GET' && url.includes('/api/providers')) {
          return Response.json({ data: [{ id: 'provider-1', enabled: true, models: ['model-1'] }] });
        }
        if (method === 'POST' && url.endsWith('/api/conversations')) {
          createCalls += 1;
          const body = JSON.parse(String(init?.body));
          expect(body.assistant).toEqual({
            id: assistantId ?? 'project-assistant',
            ...(modelId || thoughtLevel
              ? { conversation_overrides: { model: modelId, thought_level: thoughtLevel } }
              : {}),
          });
          if (assistantId) expect(body.extra.current_model_id).toBe(modelId);
          return Response.json({ data: { id: 'conversation-1' } });
        }
        if (method === 'GET' && url.endsWith(`/api/conversations/${previousSessionId}`) && probeStatus) {
          return Response.json({}, { status: probeStatus });
        }
        if (method === 'POST' && url.includes('/messages')) {
          expect(url).toContain('/api/conversations/conversation-1/messages');
          const body = String(init?.body);
          const replaysHistory = !resumed && probeStatus !== 500;
          expect(body.includes(previousOffer)).toBe(replaysHistory);
          if (probeStatus === 404)
            expect(body).toMatch(/Say flip 2 to switch both remaining slots to Haiku\.[\s\S]*flip 2/);
          expect(updateRun).toHaveBeenLastCalledWith('bound-project', {
            status: 'running',
            resultPayload: expect.stringContaining('"stage":"dispatching"'),
          });
          dispatchCalls += 1;
          if (busy && dispatchCalls === 1) {
            send({ type: 'text', conversation_id: 'conversation-1', msg_id: 'old', data: 'Previous answer' });
            send({ type: 'finish', conversation_id: 'conversation-1' });
            return Response.json(
              { code: 'CONFLICT', error: 'conversation conversation-1 is already running' },
              { status: 409 }
            );
          }
          send({ type: 'text', conversation_id: 'conversation-1', msg_id: '1', data: 'Answer' });
          send({ type: 'finish', conversation_id: 'conversation-1' });
          return Response.json({ data: { turn_id: 'turn-1' } });
        }
        throw new Error(`Unexpected backend request: ${method} ${url}`);
      });
      try {
        await expect(canResumeOrgDirective('bound-project')).resolves.toBe(resumed);
        await expect(
          runOrgDirectiveStep({
            runId: 'bound-project',
            projectId: 'project-1',
            ...(delegated
              ? { targetType: 'member' as const, targetId: 'architect', workerProfile: 'worker' as const }
              : {}),
            assistantId: resumed || delegated ? undefined : assistantId,
            backendConversationId: probeStatus ? previousSessionId : undefined,
            historyFallback: previousOffer,
            assistantModel: !resumed && !delegated && modelId ? { modelId } : undefined,
            assistantThoughtLevel: resumed ? undefined : thoughtLevel,
            directive: probeStatus === 404 ? 'flip 2' : 'Analyze',
            depth: 0,
            signal: new AbortController().signal,
          })
        ).resolves.toMatchObject({ success: true, summary: 'Answer' });
        if (assistantId && modelId) {
          expect(updateRun).toHaveBeenCalledWith(
            'bound-project',
            expect.objectContaining({
              resultPayload: expect.stringContaining(
                JSON.stringify({ assistantId, assistantModel: { modelId }, assistantThoughtLevel: thoughtLevel })
              ),
            })
          );
        }
        expect(createCalls).toBe(resumed || probeStatus === 500 ? 0 : 1);
        // assistants + providers (+ conversation create when fresh) + message dispatch
        expect(request).toHaveBeenCalledTimes(
          3 - Number(Boolean(assistantId)) + createCalls + Number(busy) + Number(Boolean(probeStatus))
        );
        expect(updateRun).toHaveBeenLastCalledWith('bound-project', {
          status: 'running',
          resultPayload: expect.stringContaining('"turnId":"turn-1"'),
        });
      } finally {
        vi.unstubAllGlobals();
        getRun.mockRestore();
        updateRun.mockRestore();
        projects.mockRestore();
        bundle.mockRestore();
        members.mockRestore();
        scope.mockRestore();
        request.mockRestore();
      }
    }
  );

  it('refuses to dispatch a run that has spent exactly its configured token budget', async () => {
    const getRun = vi.spyOn(orgRunManager, 'getRun').mockResolvedValue(null);
    const updateRun = vi.spyOn(orgRunManager, 'updateRun').mockResolvedValue(true);
    const projects = vi.spyOn(orgStorageService, 'getProjects').mockResolvedValue([
      {
        id: 'project-1',
        name: 'Project',
        departmentId: 'dept-1',
        teamIds: [],
        workspacePath: '/workspace/project',
        leadAssistantId: 'project-assistant',
        status: 'active',
      },
    ]);
    const member = (id: string, role: string) =>
      ({
        id,
        canonicalAgentId: id,
        name: id,
        role,
        assignedTeamIds: [],
        lastActiveAt: null,
        status: 'idle',
        workspacePath: null,
      }) as never;
    const bundle = vi.spyOn(orgStorageService, 'getFullBundle').mockResolvedValue({
      hierarchy: {
        rootCeo: {
          id: 'root-ceo',
          name: 'Root CEO',
          parentId: null,
          ceoAgent: member('root-ceo', 'ceo'),
          lastActiveAt: null,
          status: 'idle',
          workspacePath: '/workspace',
        },
        departments: [
          {
            id: 'dept-1',
            name: 'Dept',
            parentDepartmentId: null,
            departmentCeoAgent: member('dept-head', 'department_head'),
            teams: [],
            linkedProjects: [],
            lastActiveAt: null,
            status: 'idle',
          },
        ],
        lastUpdated: 1,
      },
      projects: [
        {
          id: 'project-1',
          name: 'Project',
          departmentId: 'dept-1',
          teamIds: [],
          workspacePath: '/workspace/project',
          leadAssistantId: 'project-assistant',
          status: 'active',
        },
      ],
    } as never);
    const members = vi.spyOn(orgStorageService, 'getMembers').mockResolvedValue([]);
    const scope = vi.spyOn(orgScope, 'resolveEffectiveScope').mockResolvedValue('/workspace/project');
    // Disposable catalog with exactly one run budget of 1000 tokens and a
    // matching (run, turn) that already spent precisely that many.
    const driver = createInMemoryTestDb();
    for (const migration of MIGRATIONS_V49) migration.up(driver);
    driver
      .prepare('INSERT INTO org_state (key, value, updated_at) VALUES (?, ?, ?)')
      .run(RUN_TOKEN_BUDGET_KEY, '1000', 1);
    driver
      .prepare(
        'INSERT INTO org_run_token_usage (run_id, turn_id, input_tokens, output_tokens, recorded_at) VALUES (?, ?, ?, ?, ?)'
      )
      .run('exhausted-run', 'turn-1', 640, 360, 1);
    vi.mocked(orgStorageService.getDriver).mockResolvedValue(driver);
    const CoreSocket = vi.fn();
    vi.stubGlobal('WebSocket', CoreSocket);
    vi.stubGlobal('__backendPort', 13400);
    const request = vi.spyOn(globalThis, 'fetch');
    try {
      await expect(
        runOrgDirectiveStep({
          runId: 'exhausted-run',
          projectId: 'project-1',
          directive: 'Analyze',
          depth: 0,
          signal: new AbortController().signal,
        })
      ).rejects.toThrow(
        'Organization run exhausted-run has spent 1000 of its 1000-token budget; refusing the next model call.'
      );
      expect(request).not.toHaveBeenCalled();
      expect(CoreSocket).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      getRun.mockRestore();
      updateRun.mockRestore();
      projects.mockRestore();
      bundle.mockRestore();
      members.mockRestore();
      scope.mockRestore();
      request.mockRestore();
    }
  });

  it('recovers a SQLite run after its process dies and calls its resumed step once', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'org-crash-resume-'));
    const filename = join(directory, 'aionui.db');
    const worker = spawn(
      process.execPath,
      [
        '--import',
        'tsx',
        '--input-type=module',
        '--eval',
        `
      import dbHelpers from './tests/unit/pipeline/testDbHelper.ts';
      import runModule from './packages/desktop/src/process/services/org/orgRunManager.ts';
      import engine from './packages/desktop/src/process/services/org/orgExecutionEngine.ts';
      engine.setOrgRunManagerForTests(new runModule.OrgRunManager(dbHelpers.createTestDatabase(process.env.ORG_CRASH_DB)));
      await engine.executeDirective({
        fromNodeId: 'root-ceo', toNodeId: 'dept-1', directive: 'Verify crash recovery',
        depth: 0, idempotencyKey: 'process-crash', runStep: () => {
          process.stdout.write('ready-to-kill\\n');
          setInterval(() => {}, 1000);
          return new Promise(() => {});
        },
      });
    `,
      ],
      { env: { ...process.env, ORG_CRASH_DB: filename }, stdio: ['ignore', 'pipe', 'pipe'] }
    );
    const exit = once(worker, 'exit');
    let db: ReturnType<typeof createTestDatabase> | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        let output = '';
        let errors = '';
        worker.stderr.on('data', (chunk: Buffer) => {
          errors += chunk.toString();
        });
        worker.stdout.on('data', (chunk: Buffer) => {
          output += chunk.toString();
          if (output.includes('ready-to-kill')) resolve();
        });
        worker.once('error', reject);
        worker.once('exit', (code) => reject(new Error(`Recovery worker exited with ${code}: ${errors}`)));
      });
      worker.kill('SIGKILL');
      await exit;
      db = createTestDatabase(filename);
      const manager = new OrgRunManager(db);
      setOrgRunManagerForTests(manager);
      await expect(recoverInFlightRuns()).resolves.toMatchObject({ interrupted: 1 });
      await expect(manager.getRun('run-process-crash')).resolves.toMatchObject({ status: 'interrupted' });
      const step = vi.fn().mockResolvedValue({ success: true, summary: 'resumed' });
      const attempts = await Promise.all([resumeRun('run-process-crash', step), resumeRun('run-process-crash', step)]);
      expect(attempts.map((result) => result?.status)).toEqual(['completed', 'completed']);
      expect(step).toHaveBeenCalledTimes(1);
    } finally {
      if (worker.exitCode === null && worker.signalCode === null) worker.kill('SIGKILL');
      await exit.catch(() => {});
      db?.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('executes a directive through a runStep and marks the run completed', async () => {
    const runStep = vi.fn().mockResolvedValue({ success: true, summary: 'done' });
    const result = await executeDirective(ctx({ idempotencyKey: 'key-1', runStep }));

    expect(result.success).toBe(true);
    expect(result.status).toBe('completed');
    expect(result.stoppedByDepthLimit).toBe(false);
    expect(result.summary).toBe('done');
    expect(runStep).toHaveBeenCalledTimes(1);
    expect(runStep).toHaveBeenCalledWith({
      runId: 'run-key-1',
      signal: expect.any(AbortSignal),
      directive: 'Analyze the master folder',
      depth: 0,
      projectId: undefined,
      departmentId: undefined,
      teamId: undefined,
      targetType: undefined,
      targetId: undefined,
      backendConversationId: undefined,
      files: undefined,
      systemPrompt: undefined,
      fromNodeId: 'root-ceo',
      toNodeId: 'dept-1',
    });
  });

  it('carries the bounded worker identity from the spawn into runStep', async () => {
    const runStep = vi.fn().mockResolvedValue({ success: true, summary: 'done' });
    const result = await executeDirective(ctx({ idempotencyKey: 'key-worker', runStep, workerProfile: 'worker' }));

    expect(result.success).toBe(true);
    expect(runStep).toHaveBeenCalledWith(expect.objectContaining({ workerProfile: 'worker' }));
  });

  it('restores the bounded worker identity when resuming a child directive', async () => {
    const runStep = vi.fn().mockResolvedValue({ success: true, summary: 'resumed worker' });
    const mgr = new OrgRunManager(createInMemoryTestDb());
    setOrgRunManagerForTests(mgr);
    const runId = 'run-key-worker-resume';
    await mgr.createDirective({
      directiveId: 'key-worker-resume',
      fromNodeId: 'a',
      toNodeId: 'b',
      directive: 'resume a worker',
      depth: 1,
      parentDirectiveId: 'key-parent',
    });
    await mgr.startRun({
      runId,
      directiveId: 'key-worker-resume',
      directive: 'resume a worker',
      depth: 1,
      idempotencyKey: 'key-worker-resume',
    });
    await mgr.updateRun(runId, { status: 'interrupted' });

    const result = await resumeRun(runId, runStep);

    expect(result).toMatchObject({ success: true, status: 'completed' });
    expect(runStep).toHaveBeenCalledWith(expect.objectContaining({ workerProfile: 'worker' }));
  });

  it('aborts the active executor and persists cancellation for duplicate delivery', async () => {
    const manager = newManager();
    setOrgRunManagerForTests(manager);
    const idempotencyKey = 'key-cancel';
    const runId = `run-${idempotencyKey}`;
    const started = Promise.withResolvers<void>();
    const runStep = vi.fn<NonNullable<Parameters<typeof executeDirective>[0]['runStep']>>(({ signal }) => {
      started.resolve();
      return new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    });
    const input = ctx({ idempotencyKey, runStep });
    const pending = executeDirective(input);
    await started.promise;
    expect(cancelRun(runId)).toBe(true);
    await expect(pending).resolves.toMatchObject({ success: false, status: 'cancelled' });
    await expect(manager.getRun(runId)).resolves.toMatchObject({ status: 'cancelled' });
    await expect(manager.getDirective(idempotencyKey)).resolves.toMatchObject({ status: 'cancelled' });
    await expect(executeDirective(input)).resolves.toMatchObject({ status: 'cancelled' });
    expect(runStep).toHaveBeenCalledTimes(1);
    expect(cancelRun(runId)).toBe(false);
  });

  it('holds excess work outside the executor until a slot is available', async () => {
    const release = Promise.withResolvers<{ success: boolean; summary: string }>();
    const runStep = vi.fn(() => release.promise);
    const active = Array.from({ length: ORG_RUNAWAY_CAPS.MAX_CONCURRENT_RUNS }, (_, index) =>
      executeDirective(ctx({ idempotencyKey: `key-slot-${index}`, runStep }))
    );
    const extra = ctx({
      idempotencyKey: 'key-extra',
      runStep: vi.fn().mockResolvedValue({ success: true, summary: 'done' }),
    });

    try {
      await expect(executeDirective(extra)).resolves.toMatchObject({ status: 'queued', success: false });
      expect(extra.runStep).not.toHaveBeenCalled();
    } finally {
      release.resolve({ success: true, summary: 'done' });
      await Promise.all(active);
    }

    await expect(executeDirective(extra)).resolves.toMatchObject({ status: 'completed', success: true });
  });

  it('enforces MAX_DELEGATION_DEPTH (6): deeper directives halt', async () => {
    const runStep = vi.fn().mockResolvedValue({ success: true, summary: 'should not run' });
    const result = await executeDirective(
      ctx({ depth: ORG_RUNAWAY_CAPS.MAX_DELEGATION_DEPTH + 1, idempotencyKey: 'key-deep', runStep })
    );

    expect(result.success).toBe(false);
    expect(result.stoppedByDepthLimit).toBe(true);
    expect(runStep).not.toHaveBeenCalled();
  });

  it('is idempotent: same idempotencyKey returns the existing result and does not re-run', async () => {
    const runStep = vi.fn().mockResolvedValue({ success: true, summary: 'first' });
    const first = await executeDirective(ctx({ idempotencyKey: 'key-idem', runStep }));
    const second = await executeDirective(ctx({ idempotencyKey: 'key-idem', runStep }));

    expect(first.success).toBe(true);
    expect(second.success).toBe(true);
    expect(second.runId).toBe(first.runId);
    expect(runStep).toHaveBeenCalledTimes(1);
  });

  it('rejects a changed directive under an existing delivery key', async () => {
    const runStep = vi.fn().mockResolvedValue({ success: true, summary: 'first' });
    const input = ctx({ idempotencyKey: 'key-conflict', runStep });
    await executeDirective(input);
    await expect(executeDirective({ ...input, toNodeId: 'different-target' })).rejects.toThrow('different work');
    expect(runStep).toHaveBeenCalledTimes(1);
  });

  it('restores a persisted team run for a replay and still refuses stated disagreements', async () => {
    const manager = newManager();
    setOrgRunManagerForTests(manager);
    const directive = 'Write the revenue runbook';
    const persisted = {
      fromNodeId: 'root-ceo',
      toNodeId: 'team-1',
      teamId: 'team-1',
      targetType: 'team_lead' as const,
      targetId: 'head-1',
      directive,
      depth: 1,
    };
    await manager.createDirective({
      directiveId: 'key-persisted',
      fromNodeId: persisted.fromNodeId,
      toNodeId: persisted.toNodeId,
      directive,
      depth: persisted.depth,
      targetType: persisted.targetType,
      targetId: persisted.targetId,
    });
    await manager.startRun({
      runId: 'run-key-persisted',
      directiveId: 'key-persisted',
      directive,
      targetNodeId: persisted.toNodeId,
      teamId: persisted.teamId,
      depth: persisted.depth,
      idempotencyKey: 'key-persisted',
    });
    const runStep = vi.fn().mockResolvedValue({ success: true, summary: 'unreachable' });
    const replay = { ...persisted, idempotencyKey: 'key-persisted', runStep };

    // Team dispatch always states its target, and the stored target is the one
    // it states: the replay is the stored work, so it is restored, not refused.
    await expect(executeDirective(ctx(replay))).resolves.toMatchObject({
      status: 'running',
      summary: 'Existing directive state restored.',
    });
    // A stated disagreement still collides.
    await expect(executeDirective(ctx({ ...replay, targetId: 'head-2' }))).rejects.toThrow('different work');
    await expect(executeDirective(ctx({ ...replay, directive: 'Publish the pricing page' }))).rejects.toThrow(
      'different work'
    );
    expect(runStep).not.toHaveBeenCalled();
  });

  it('records a failed run when runStep throws', async () => {
    const runStep = vi.fn().mockRejectedValue(new Error('boom'));
    const result = await executeDirective(ctx({ idempotencyKey: 'key-fail', runStep }));

    expect(result.success).toBe(false);
    expect(result.status).toBe('failed');
    expect(result.summary).toBe('boom');
  });

  it('records a failure when no agent-turn executor is registered', async () => {
    const result = await executeDirective(ctx({ idempotencyKey: 'key-no-executor' }));

    expect(result).toMatchObject({
      success: false,
      status: 'failed',
      summary: 'No Organization directive executor is registered.',
    });
  });

  it('shares an in-flight result when two callers deliver the same directive concurrently', async () => {
    const runStep = vi.fn().mockResolvedValue({ success: true, summary: 'finished once' });
    const input = ctx({ idempotencyKey: 'key-concurrent', runStep });

    const [first, second] = await Promise.all([executeDirective(input), executeDirective(input)]);

    expect(first.status).toBe('completed');
    expect(second).toEqual(first);
    expect(runStep).toHaveBeenCalledTimes(1);
  });

  it('resumeRun re-executes an interrupted run idempotently', async () => {
    const runStep = vi.fn().mockResolvedValue({ success: true, summary: 'resumed' });
    const mgr = new OrgRunManager(createInMemoryTestDb());
    setOrgRunManagerForTests(mgr);
    const runId = 'run-key-resume';
    await mgr.createDirective({
      directiveId: 'key-resume',
      fromNodeId: 'a',
      toNodeId: 'b',
      directive: 'resume me',
      depth: 0,
    });
    await mgr.startRun({
      runId,
      directiveId: 'key-resume',
      directive: 'resume me',
      depth: 0,
      idempotencyKey: 'key-resume',
    });
    await mgr.updateRun(runId, { status: 'interrupted' });

    const withoutExecutor = await resumeRun(runId);
    expect(withoutExecutor).toMatchObject({ success: false, status: 'interrupted' });
    expect((await mgr.getRun(runId))?.status).toBe('interrupted');

    const [result, duplicate] = await Promise.all([resumeRun(runId, runStep), resumeRun(runId, runStep)]);
    expect(result).toMatchObject({
      success: true,
      status: 'completed',
      logs: [{ fromNodeId: 'a', toNodeId: 'b' }],
    });
    expect(duplicate).toEqual(result);
    expect(runStep).toHaveBeenCalledTimes(1);
  });

  it('exposes ORG_RUNAWAY_CAPS with MAX_DELEGATION_DEPTH 6', () => {
    expect(ORG_RUNAWAY_CAPS.MAX_DELEGATION_DEPTH).toBe(6);
  });
});
