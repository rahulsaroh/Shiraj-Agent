/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import type { OrgConversation, OrgHierarchy, OrgProject } from '@/types/organization';
import { org } from '@/common/adapter/ipcBridge';
import { applyCliSwitch, runAgentTurn, buildHistoryFallback } from '@/renderer/pages/organization/utils/agentTurn';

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
    vi.unstubAllGlobals();
  });

  it('shows activity for the current directive while its response is pending', async () => {
    const unsubscribe = vi.fn();
    let receiveActivity: (payload: unknown) => void = () => {};
    vi.stubGlobal('window', {
      electronAPI: {
        onOrgEvent: (callback: (payload: unknown) => void) => {
          receiveActivity = callback;
          return unsubscribe;
        },
      },
    });
    const pending = Promise.withResolvers<RunDirectiveResult>();
    runDirectiveSpy.mockReturnValue(pending.promise);
    const result = runAgentTurn({
      hierarchy,
      projects,
      threadId: 'live-chat',
      target: { type: 'ceo', id: 'root-ceo' },
      userText: 'Coordinate this work',
      agent: hierarchy.rootCeo.ceoAgent,
      workspacePath: '/root',
      systemContext: 'ctx',
      mainRun: { key: 'live-key', resume: false },
    });
    const events = result.events[Symbol.asyncIterator]();
    await events.next();
    receiveActivity('invalid JSON');
    receiveActivity(
      JSON.stringify({
        type: 'org.directiveActivity',
        payload: { runId: 'run-other-key', phase: 'delegating', target: 'Unrelated agent' },
      })
    );
    receiveActivity(
      JSON.stringify({
        type: 'org.directiveActivity',
        payload: { runId: 'run-live-key', phase: 'delegating', target: 'Project Lead' },
      })
    );
    expect(await events.next()).toMatchObject({
      value: { type: 'step', data: { text: 'Handing off to Project Lead…' } },
    });
    pending.resolve(successResult());
    for await (const _event of result.events) {
      // Drain the final reply.
    }
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it('merges command updates while the directive is still running', async () => {
    const pending = Promise.withResolvers<RunDirectiveResult>();
    runDirectiveSpy.mockReturnValue(pending.promise);
    let receiveActivity: Parameters<typeof org.onOrgEvent>[0] = () => {};
    vi.spyOn(org, 'onOrgEvent').mockImplementation((callback) => {
      receiveActivity = callback;
      return () => {};
    });
    const { events } = runAgentTurn({
      hierarchy,
      projects,
      threadId: 'live-chat',
      target: { type: 'ceo', id: 'root-ceo' },
      userText: 'Check the workspace',
      agent: hierarchy.rootCeo.ceoAgent,
      workspacePath: '/root',
      systemContext: 'ctx',
      mainRun: { key: 'live-key', resume: false },
    });
    const iterator = events[Symbol.asyncIterator]();
    await iterator.next();
    const sendCommand = (data: Record<string, unknown>) =>
      receiveActivity({
        type: 'org.directiveActivity',
        payload: {
          runId: 'run-live-key',
          phase: 'tool',
          toolFrame: { type: 'tool_call', msg_id: 'msg', data: { call_id: 'shell-1', ...data } },
        },
      });
    sendCommand({ name: 'exec_command', args: { command: 'git status --short' }, status: 'running' });
    expect((await iterator.next()).value?.data.toolMessages).toMatchObject([
      { content: { args: { command: 'git status --short' }, status: 'running' } },
    ]);
    await iterator.next();
    sendCommand({ status: 'completed' });
    expect((await iterator.next()).value?.data.toolMessages).toMatchObject([
      { content: { args: { command: 'git status --short' }, status: 'completed' } },
    ]);
    pending.resolve(successResult());
    for await (const _event of events) {
      // Drain the final reply.
    }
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
      files: [{ kind: 'upload', path: 'image-1(4).png' }],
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
        files: [{ kind: 'upload', path: 'image-1(4).png' }],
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

  it('starts a new CLI session with the previous task and reply after switching from the default', async () => {
    const previous: OrgConversation = {
      id: 'ceo-chat',
      title: 'CEO Chat',
      type: 'ceo_directive',
      sourceNodeId: 'root-ceo',
      targetNodeId: 'root-ceo',
      backendConversationId: 'old-session',
      summary: '',
      timestamp: 1,
      messages: [
        { id: 'task', role: 'user', sender: 'User', content: 'Plan the migration', timestamp: 1 },
        { id: 'reply', role: 'assistant', sender: 'CEO', content: 'Draft plan ready', timestamp: 2 },
      ],
    };
    const switched = applyCliSwitch(previous, { assistantId: 'codex', from: 'Agent default', to: 'Codex' });
    expect(switched.messages.at(-1)).toMatchObject({
      role: 'system',
      cliSwitch: { from: 'Agent default', to: 'Codex' },
    });

    const current = { id: 'follow-up', role: 'user', sender: 'User', content: 'Review the migration', timestamp: 3 };
    const result = runAgentTurn({
      hierarchy,
      projects,
      threadId: previous.id,
      target: { type: 'ceo', id: hierarchy.rootCeo.ceoAgent.id },
      agent: hierarchy.rootCeo.ceoAgent,
      workspacePath: '/workspace',
      systemContext: '',
      userText: current.content,
      userMessageId: current.id,
      conversation: {
        ...switched,
        assistantModel: { modelId: 'codex-model' },
        assistantThoughtLevel: 'high',
        messages: [...switched.messages, current],
      },
    });
    for await (const event of result.events) {
      if (event.type === 'done') break;
    }
    expect(runDirectiveSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        assistantId: 'codex',
        assistantModel: { modelId: 'codex-model' },
        assistantThoughtLevel: 'high',
        backendConversationId: undefined,
        historyFallback: expect.stringMatching(/Plan the migration[\s\S]*Draft plan ready/),
      })
    );
    expect(resumeSpy).not.toHaveBeenCalled();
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

describe('buildHistoryFallback', () => {
  const msg = (id: string, role: 'user' | 'assistant' | 'ceo' | 'system', content: string) =>
    ({ id, role, content, timestamp: 1 }) as never;

  it('excludes the current message by id and last-index fallback', () => {
    const messages = [msg('a', 'ceo', 'say flip 2'), msg('b', 'user', 'current'), msg('c', 'user', 'last')];
    expect(buildHistoryFallback(messages, 'CEO', 'b')).toBe('CEO: say flip 2\n\nUser: last');
    expect(buildHistoryFallback(messages, 'CEO')).toBe('CEO: say flip 2\n\nUser: current');
  });

  it('drops system and empty messages while retaining conversation roles', () => {
    const messages = [
      msg('a', 'system', 'private'),
      msg('b', 'user', ' '),
      msg('c', 'assistant', 'answer'),
      msg('d', 'user', 'current'),
    ];
    expect(buildHistoryFallback(messages, 'CEO', 'd')).toBe('CEO: answer');
  });

  it('bounds message count and length', () => {
    const messages = Array.from({ length: 32 }, (_, i) => msg(String(i), 'user', 'x'.repeat(2_100)));
    const history = buildHistoryFallback(messages, 'CEO');
    expect(history).toHaveLength(24_000);
    expect(history).not.toContain('x'.repeat(2_001));
    expect(messages).toHaveLength(32);
  });

  it('keeps the tail of a long agent reply so short replies still resolve', () => {
    const longReply = `${'a'.repeat(6_000)}\n\nNext: say \`flip 2\` if you want those 2 slots forced to Haiku too.`;
    const messages = [msg('a', 'assistant', longReply), msg('b', 'user', 'flip 2')];
    const history = buildHistoryFallback(messages, 'CEO', 'b');
    expect(history).toContain('say `flip 2` if you want those 2 slots forced to Haiku too.');
  });

  it('keeps the head of a long agent reply', () => {
    const longReply = `HEAD-MARKER ${'a'.repeat(6_000)}`;
    const messages = [msg('a', 'assistant', longReply), msg('b', 'user', 'next')];
    const history = buildHistoryFallback(messages, 'CEO', 'b');
    expect(history).toContain('HEAD-MARKER');
  });
});
