/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import type { OrgHierarchy, OrgProject } from '@/types/organization';
import { org } from '@/common/adapter/ipcBridge';
import { runAgentTurn } from '@/renderer/pages/organization/utils/agentTurn';

type RunDirectiveResult = Awaited<ReturnType<typeof org.runDirective>>;

function successResult(overrides: Partial<RunDirectiveResult> = {}): RunDirectiveResult {
  return {
    runId: 'run-test',
    directiveId: 'test-key',
    success: true,
    summary: 'ok',
    logs: [],
    ...overrides,
  } as RunDirectiveResult;
}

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
  let runDirectiveSpy: ReturnType<typeof vi.spyOn<typeof org, 'runDirective'>>;
  let resumeSpy: ReturnType<typeof vi.spyOn<typeof org, 'resumeDirective'>>;

  beforeEach(() => {
    runDirectiveSpy = vi.spyOn(org, 'runDirective').mockResolvedValue(successResult());
    resumeSpy = vi.spyOn(org, 'resumeDirective').mockResolvedValue(successResult({ summary: 'Recovered result' }));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('resumes the saved main-process run without dispatching a new directive', async () => {
    const result = runAgentTurn({
      hierarchy,
      projects,
      threadId: 'saved-chat',
      target: { type: 'ceo', id: 'root-ceo' },
      userText: 'Resume',
      agent: hierarchy.rootCeo.ceoAgent,
      workspacePath: '/root',
      systemContext: 'ctx',
      mainRun: { key: 'saved-key', resume: true },
    });
    const events = [];
    for await (const event of result.events) events.push(event);
    expect(resumeSpy).toHaveBeenCalledWith('run-saved-key');
    expect(runDirectiveSpy).not.toHaveBeenCalled();
    expect(events.at(-1)).toMatchObject({ type: 'done', data: { finalSynthesis: 'Recovered result' } });
  });

  it('dispatches CEO turns to the main process with the ceo target type', async () => {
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
    expect(runDirectiveSpy).toHaveBeenCalledTimes(1);
    expect(runDirectiveSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        targetType: 'ceo',
        targetId: 'agent-root-ceo',
        fromNodeId: 'root-ceo',
        directive: expect.stringContaining('hello'),
      })
    );
    expect(resumeSpy).not.toHaveBeenCalled();
    expect(events.some((e) => e.type === 'done')).toBe(true);
  });

  it('forwards conversation.backendConversationId to the main-process directive', async () => {
    runDirectiveSpy.mockResolvedValue(successResult({ conversationId: 'backend-conv-123' }));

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
    expect(runDirectiveSpy).toHaveBeenCalledWith(
      expect.objectContaining({ backendConversationId: 'backend-conv-123', targetType: 'ceo' })
    );
    expect(events.at(-1)).toMatchObject({ type: 'done', data: { backendConversationId: 'backend-conv-123' } });
  });

  it('dispatches non-CEO member turns with the member target type', async () => {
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
    expect(runDirectiveSpy).toHaveBeenCalledWith(
      expect.objectContaining({ targetType: 'member', targetId: 'agent-x' })
    );
    expect(events.some((e) => e.type === 'done')).toBe(true);
  });

  it('keeps a failed turn in the error state instead of showing it as finished', async () => {
    runDirectiveSpy.mockResolvedValue(successResult({ success: false, summary: 'runtime failed' }));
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

  it('preserves the original task when resuming a non-CEO chat with backendConversationId', async () => {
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
    expect(runDirectiveSpy).toHaveBeenCalledTimes(1);
    const directive = runDirectiveSpy.mock.calls[0][0].directive as string;
    expect(directive).toContain('[Resume Interrupted Task]');
    expect(directive).toContain('Refactor auth module and add tests');
    expect(directive).toContain('Halted: Model rate limit');
    expect(runDirectiveSpy).toHaveBeenCalledWith(
      expect.objectContaining({ targetType: 'department_head', backendConversationId: 'backend-dh-1' })
    );
  });
});
