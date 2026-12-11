/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { OrgHierarchy, OrgProject } from '@/types/organization';
import { org } from '@/common/adapter/ipcBridge';

const mocks = vi.hoisted(() => {
  const runCeoTurnMock = vi.fn();
  const executeDirectMessageMock = vi.fn();
  const OrgDelegationEngineMock = vi.fn().mockImplementation(function () {
    this.executeDirectMessage = executeDirectMessageMock;
  });
  return { runCeoTurnMock, executeDirectMessageMock, OrgDelegationEngineMock };
});

vi.mock('@/renderer/pages/organization/utils/ceoExecutionService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/renderer/pages/organization/utils/ceoExecutionService')>();
  return {
    ...actual,
    runCeoTurn: mocks.runCeoTurnMock,
  };
});

vi.mock('@/renderer/pages/organization/utils/orgDelegationEngine', () => ({
  OrgDelegationEngine: mocks.OrgDelegationEngineMock,
}));

import { runAgentTurn } from '@/renderer/pages/organization/utils/agentTurn';

const hierarchy: OrgHierarchy = {
  rootCeo: {
    id: 'root-ceo',
    name: 'Root',
    parentId: null,
    status: 'idle',
    lastActiveAt: 1,
    workspacePath: '/root',
    ceoAgent: {
      id: 'agent-root-ceo',
      canonicalAgentId: 'canon-ceo',
      name: 'CEO',
      title: 'CEO',
      role: 'ceo',
      assignedTeamIds: [],
      status: 'idle',
      lastActiveAt: 1,
    },
  },
  departments: [],
  lastUpdated: 1,
};

const projects: OrgProject[] = [];

describe('runAgentTurn', () => {
  beforeEach(() => {
    mocks.runCeoTurnMock.mockReset();
    mocks.executeDirectMessageMock.mockReset();
    mocks.OrgDelegationEngineMock.mockClear();
  });

  it('resumes the saved main-process run without dispatching a new directive', async () => {
    const Resume = vi.spyOn(org, 'resumeDirective').mockResolvedValue({
      runId: 'run-saved-key',
      directiveId: 'saved-key',
      success: true,
      summary: 'Recovered result',
      logs: [],
    });
    const dispatch = vi.spyOn(org, 'runDirective');
    try {
      const result = runAgentTurn({
        hierarchy,
        projects,
        threadId: 'saved-chat',
        target: { type: 'ceo', id: 'root-ceo' },
        userText: 'Resume',
        agent: hierarchy.rootCeo.ceoAgent,
        workspacePath: '/root',
        systemContext: 'ctx',
        executionMode: 'main-process',
        mainRun: { key: 'saved-key', resume: true },
      });
      const events = [];
      for await (const event of result.events) events.push(event);
      expect(Resume).toHaveBeenCalledWith('run-saved-key');
      expect(dispatch).not.toHaveBeenCalled();
      expect(events.at(-1)).toMatchObject({ type: 'done', data: { finalSynthesis: 'Recovered result' } });
    } finally {
      Resume.mockRestore();
      dispatch.mockRestore();
    }
  });

  it('routes CEO turns through runCeoTurn, not executeDirectMessage', async () => {
    mocks.runCeoTurnMock.mockReturnValue({
      events: (async function* () {
        yield { type: 'done', data: { finalSynthesis: 'ok' } };
      })(),
      cancel: vi.fn(async () => {}),
    });

    const result = runAgentTurn({
      hierarchy,
      projects,
      threadId: 't1',
      target: { type: 'ceo', id: 'root-ceo' },
      userText: 'hello',
      agent: hierarchy.rootCeo.ceoAgent,
      workspacePath: '/root',
      systemContext: 'ctx',
      isCeo: true,
    });

    const events = [];
    for await (const ev of result.events) events.push(ev);
    expect(mocks.runCeoTurnMock).toHaveBeenCalledTimes(1);
    expect(mocks.executeDirectMessageMock).not.toHaveBeenCalled();
    expect(events.some((e) => e.type === 'done')).toBe(true);
  });

  it('forwards conversation.backendConversationId to runCeoTurn', async () => {
    mocks.runCeoTurnMock.mockReturnValue({
      events: (async function* () {
        yield { type: 'done', data: { finalSynthesis: 'ok', backendConversationId: 'backend-conv-123' } };
      })(),
      cancel: vi.fn(async () => {}),
    });

    const result = runAgentTurn({
      hierarchy,
      projects,
      threadId: 't1',
      target: { type: 'ceo', id: 'root-ceo' },
      userText: 'hello',
      agent: hierarchy.rootCeo.ceoAgent,
      workspacePath: '/root',
      systemContext: 'ctx',
      isCeo: true,
      conversation: {
        id: 'conv-1',
        title: 'CEO Chat',
        targetNodeId: 'root-ceo',
        backendConversationId: 'backend-conv-123',
        timestamp: Date.now(),
        messages: [],
      },
    });

    const events = [];
    for await (const ev of result.events) events.push(ev);
    expect(mocks.runCeoTurnMock).toHaveBeenCalledWith(
      't1',
      expect.stringMatching(/Organization Directory[\s\S]*hello$/),
      expect.objectContaining({ conversationId: 'backend-conv-123' })
    );
  });

  it('routes non-CEO turns through executeDirectMessage, not runCeoTurn', async () => {
    mocks.executeDirectMessageMock.mockResolvedValue('direct response');
    const agent = {
      id: 'agent-x',
      canonicalAgentId: 'canon-x',
      name: 'Agent X',
      title: 'Dev',
      role: 'specialist' as const,
      assignedTeamIds: [],
      status: 'idle' as const,
      lastActiveAt: 1,
    };

    const result = runAgentTurn({
      hierarchy,
      projects,
      threadId: 't2',
      target: { type: 'member', id: 'agent-x' },
      userText: 'hello',
      agent,
      workspacePath: '/proj',
      systemContext: 'ctx',
    });

    const events = [];
    for await (const ev of result.events) events.push(ev);
    expect(mocks.runCeoTurnMock).not.toHaveBeenCalled();
    expect(mocks.OrgDelegationEngineMock).toHaveBeenCalled();
    expect(mocks.executeDirectMessageMock).toHaveBeenCalledTimes(1);
    expect(events.some((e) => e.type === 'done')).toBe(true);
  });

  it('keeps a failed turn in the error state instead of showing it as finished', async () => {
    mocks.executeDirectMessageMock.mockRejectedValue(new Error('runtime failed'));
    const onNodeStatusUpdate = vi.fn();
    const result = runAgentTurn({
      hierarchy,
      projects,
      threadId: 'failed-turn',
      target: { type: 'member', id: 'audio' },
      userText: 'Create audio',
      agent: { ...hierarchy.rootCeo.ceoAgent, id: 'audio', role: 'specialist' },
      workspacePath: '/proj',
      systemContext: '',
      onNodeStatusUpdate,
    });
    const events = [];
    for await (const event of result.events) events.push(event);
    expect(events.some((event) => event.type === 'error')).toBe(true);
    expect(onNodeStatusUpdate).toHaveBeenLastCalledWith('audio', 'error');
    expect(onNodeStatusUpdate).not.toHaveBeenCalledWith('audio', 'recently_finished');
  });

  it('passes rawUserText to runCeoTurn and preserves original task when resuming non-CEO chat with backendConversationId', async () => {
    mocks.runCeoTurnMock.mockReturnValue({
      events: (async function* () {
        yield { type: 'done', data: { finalSynthesis: 'resumed ok' } };
      })(),
      cancel: vi.fn(async () => {}),
    });

    const ceoResult = runAgentTurn({
      hierarchy,
      projects,
      threadId: 't-ceo-resume',
      target: { type: 'ceo', id: 'root-ceo' },
      userText: 'resume',
      agent: hierarchy.rootCeo.ceoAgent,
      workspacePath: '/root',
      systemContext: 'ctx',
      isCeo: true,
    });
    for await (const _ev of ceoResult.events) {
      // drain
    }
    expect(mocks.runCeoTurnMock).toHaveBeenCalledWith(
      't-ceo-resume',
      expect.any(String),
      expect.objectContaining({ rawUserText: 'resume' })
    );

    mocks.executeDirectMessageMock.mockResolvedValue('resumed direct response');
    const deptHead = {
      id: 'dept-head-1',
      canonicalAgentId: 'canon-dh',
      name: 'Dept Head',
      title: 'Department Head',
      role: 'department_head' as const,
      assignedTeamIds: [],
      status: 'idle' as const,
      lastActiveAt: 1,
    };

    const directResult = runAgentTurn({
      hierarchy,
      projects,
      threadId: 't-dh-resume',
      target: { type: 'department_head', id: 'dept-1' },
      userText: 'resume',
      agent: deptHead,
      workspacePath: '/dept',
      systemContext: 'ctx',
      conversation: {
        id: 'conv-dh-1',
        title: 'Dept Chat',
        targetNodeId: 'dept-1',
        backendConversationId: 'backend-dh-1',
        timestamp: 1,
        messages: [
          { id: 'u1', sender: 'User', role: 'user', content: 'Refactor auth module and add tests', timestamp: 1 },
          { id: 's1', sender: 'Dept Head', role: 'system', content: 'Halted: Model rate limit', timestamp: 2 },
          { id: 'u2', sender: 'User', role: 'user', content: 'resume', timestamp: 3 },
        ],
      },
    });
    for await (const _ev of directResult.events) {
      // drain
    }
    expect(mocks.executeDirectMessageMock).toHaveBeenCalledTimes(1);
    const composedPrompt = mocks.executeDirectMessageMock.mock.calls[0][1] as string;
    expect(composedPrompt).toContain('[Resume Interrupted Task]');
    expect(composedPrompt).toContain('Refactor auth module and add tests');
    expect(composedPrompt).toContain('Halted: Model rate limit');
  });
});
