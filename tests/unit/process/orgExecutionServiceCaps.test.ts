/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Main-process Organization turn runaway limits (Phase R2): the tool-call
 * cap is enforced in main on distinct tool-call frames, and brokered
 * permission decisions resolve exactly the pending request they target.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ORG_AGENT_TIMEOUT_SECONDS,
  OrgTurnFrameTracker,
  _resetOrgDirectivePermissionsForTests,
  computeOrgInactivityLimitMs,
  executeCoreTurn,
  parseOrgAgentTimeoutSeconds,
  readAutoApproveMode,
  resolveOrgDirectivePermission,
  setOrgBackendPortProviderForTests,
} from '@/process/services/org/orgExecutionService';
import * as orgDispatchReconciliation from '@/process/services/org/orgDispatchReconciliation';
import { ORG_RUNAWAY_CAPS } from '@/process/services/org/orgExecutionEngine';
import { orgStorageService } from '@/process/services/org/orgStorageService';

afterEach(() => {
  vi.restoreAllMocks();
  _resetOrgDirectivePermissionsForTests();
});

describe('OrgTurnFrameTracker tool-call cap', () => {
  it('counts distinct tool-call msg_ids and exceeds only above the cap', () => {
    const tracker = new OrgTurnFrameTracker();
    for (let i = 1; i <= ORG_RUNAWAY_CAPS.MAX_TOOL_CALLS_PER_TURN; i += 1) {
      expect(tracker.note({ type: 'acp_tool_call', msg_id: `msg-${i}` })).toBe(false);
    }
    expect(tracker.toolCallCount).toBe(ORG_RUNAWAY_CAPS.MAX_TOOL_CALLS_PER_TURN);
    expect(tracker.exceeded).toBe(false);

    expect(tracker.note({ type: 'acp_tool_call', msg_id: `msg-${ORG_RUNAWAY_CAPS.MAX_TOOL_CALLS_PER_TURN + 1}` })).toBe(
      true
    );
    expect(tracker.exceeded).toBe(true);
  });

  it('does not double-count repeated frames for the same tool call', () => {
    const tracker = new OrgTurnFrameTracker(2);
    tracker.note({ type: 'tool_group', msg_id: 'call-1' });
    tracker.note({ type: 'tool_group', msg_id: 'call-1' });
    tracker.note({ type: 'tool_call', msg_id: 'call-1' });
    expect(tracker.toolCallCount).toBe(1);
    expect(tracker.exceeded).toBe(false);
  });

  it('ignores non-tool frames', () => {
    const tracker = new OrgTurnFrameTracker(1);
    tracker.note({ type: 'text', msg_id: 'a' });
    tracker.note({ type: 'content', msg_id: 'b' });
    tracker.note({ type: 'finish', msg_id: 'c' });
    tracker.note({ msg_id: 'd' });
    expect(tracker.toolCallCount).toBe(0);
    expect(tracker.exceeded).toBe(false);
  });

  it('counts frames without msg_id individually', () => {
    const tracker = new OrgTurnFrameTracker(2);
    tracker.note({ type: 'acp_tool_call' });
    tracker.note({ type: 'acp_tool_call' });
    expect(tracker.toolCallCount).toBe(2);
    expect(tracker.note({ type: 'acp_tool_call' })).toBe(true);
  });
});

describe('Organization auto-approval persistence', () => {
  it('honors the JSON-serialized all mode saved by the renderer', async () => {
    vi.spyOn(orgStorageService, 'loadData').mockResolvedValue(JSON.stringify('all'));

    await expect(readAutoApproveMode()).resolves.toBe('all');
  });

  it.each([
    ['legacy all', 'all', 'all'],
    ['legacy read-only', 'read_only', 'read_only'],
    ['plan', 'plan', 'plan'],
    ['json plan', JSON.stringify('plan'), 'plan'],
    ['json yolo', JSON.stringify('yolo'), 'yolo'],
    ['legacy boolean true', 'true', 'yolo'],
    ['off', JSON.stringify('off'), 'none'],
    ['invalid JSON', '{invalid', 'none'],
  ] as const)('reads %s without enabling unintended approvals', async (_name, stored, expected) => {
    vi.spyOn(orgStorageService, 'loadData').mockResolvedValue(stored);

    await expect(readAutoApproveMode()).resolves.toBe(expected);
  });

  it('falls back to manual approval when storage fails', async () => {
    vi.spyOn(orgStorageService, 'loadData').mockRejectedValue(new Error('storage unavailable'));

    await expect(readAutoApproveMode()).resolves.toBe('none');
  });
});

describe('resolveOrgDirectivePermission', () => {
  it('returns false for unknown or already-resolved requests', () => {
    expect(resolveOrgDirectivePermission('no-such-request', { allowed: true })).toBe(false);
  });
});

describe('Organization agent inactivity timeout parsing and limits', () => {
  it('honors 0 (disabled) instead of falling back to default timeout', () => {
    expect(parseOrgAgentTimeoutSeconds(0)).toBe(0);
    expect(parseOrgAgentTimeoutSeconds('0')).toBe(0);
    expect(parseOrgAgentTimeoutSeconds(JSON.stringify(0))).toBe(0);
    expect(computeOrgInactivityLimitMs(0, false)).toBeNull();
    expect(computeOrgInactivityLimitMs(0, true)).toBeNull();
  });

  it('defaults missing or invalid settings to 300s and preserves timeouts larger than 120s before content', () => {
    expect(parseOrgAgentTimeoutSeconds(null)).toBe(DEFAULT_ORG_AGENT_TIMEOUT_SECONDS);
    expect(parseOrgAgentTimeoutSeconds(undefined)).toBe(DEFAULT_ORG_AGENT_TIMEOUT_SECONDS);
    expect(parseOrgAgentTimeoutSeconds('')).toBe(DEFAULT_ORG_AGENT_TIMEOUT_SECONDS);
    expect(computeOrgInactivityLimitMs(300, false)).toBe(300_000);
    expect(computeOrgInactivityLimitMs(60, false)).toBe(120_000);
    expect(computeOrgInactivityLimitMs(60, true)).toBe(60_000);
  });
});

class FakeWebSocket extends EventTarget {
  static last: FakeWebSocket | null = null;
  readyState = 1;
  closed = false;

  constructor(_url: string) {
    super();
    FakeWebSocket.last = this;
    queueMicrotask(() => this.dispatchEvent(new Event('open')));
  }

  emitFrame(payload: unknown): void {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(payload) }));
  }

  close(): void {
    this.closed = true;
    this.dispatchEvent(new Event('close'));
  }
}

describe('executeCoreTurn turn.completed & watchdog REST reconciliation', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    setOrgBackendPortProviderForTests(null);
    FakeWebSocket.last = null;
  });

  function setupMockBackend(opts: {
    turnId?: string;
    timeoutSeconds?: number;
    beforeAck?: () => void;
    readConversation?: () => Promise<unknown>;
  }) {
    const turnId = opts.turnId ?? 'turn-1';
    setOrgBackendPortProviderForTests(() => 43210);
    vi.spyOn(orgStorageService, 'loadData').mockImplementation(async (key: string) => {
      if (key === 'aionui:org-agent-timeout-seconds') return String(opts.timeoutSeconds ?? 300);
      if (key === 'aionui:org-auto-approve-permissions') return JSON.stringify('yolo');
      return null;
    });
    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/messages') && init?.method === 'POST') {
        opts.beforeAck?.();
        return new Response(JSON.stringify({ turn_id: turnId }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/cancel')) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket);
    if (opts.readConversation) {
      vi.spyOn(orgDispatchReconciliation, 'readCoreConversation').mockImplementation(
        opts.readConversation as typeof orgDispatchReconciliation.readCoreConversation
      );
    }
    return { fetchMock };
  }

  it.each(['message.stream', 'turn.completed'])(
    'streams the matching Codex reply and finishes on %s',
    async (channel) => {
      setupMockBackend({ turnId: 'turn-codex-1' });
      const promise = executeCoreTurn({
        conversationId: 'conv-1',
        prompt: 'Deploy site',
        runId: 'run-1',
        agentName: 'Root CEO',
        signal: new AbortController().signal,
      });

      await vi.waitFor(() => expect(FakeWebSocket.last).not.toBeNull());
      await Promise.resolve();
      await Promise.resolve();

      FakeWebSocket.last!.emitFrame({
        name: 'message.stream',
        data: {
          conversation_id: 'conv-1',
          turn_id: 'turn-previous',
          backend_turn_id: 'turn-codex-1',
          type: 'content',
          msg_id: 'stale',
          data: { content: 'Previous reply.' },
        },
      });
      FakeWebSocket.last!.emitFrame({
        name: 'message.stream',
        data: {
          conversation_id: 'conv-1',
          turn_id: 'turn-codex-1',
          backend_turn_id: 'native-codex-turn',
          type: 'content',
          msg_id: 'm1',
          data: { content: 'Published live.' },
        },
      });
      FakeWebSocket.last!.emitFrame({
        name: channel,
        data: {
          conversation_id: 'conv-1',
          turn_id: 'turn-codex-1',
          backend_turn_id: 'native-codex-turn',
          ...(channel === 'message.stream' ? { type: 'finish' } : { status: 'finished' }),
        },
      });

      const result = await promise;
      expect(result.summary).toBe('Published live.');
      expect(result.turnId).toBe('turn-codex-1');
    }
  );

  it('replays pre-ack frames for the acknowledged turn, including a legacy stream ID', async () => {
    setupMockBackend({
      turnId: 'turn-current',
      beforeAck: () => {
        for (const turnId of ['turn-previous', undefined]) {
          FakeWebSocket.last!.emitFrame({
            name: 'turn.completed',
            data: {
              session_id: 'conv-queued',
              turn_id: turnId,
              status: 'finished',
              last_message: { content: 'Unmatched reply.' },
            },
          });
        }
        FakeWebSocket.last!.emitFrame({
          name: 'message.stream',
          data: {
            conversation_id: 'conv-queued',
            backend_turn_id: 'turn-current',
            type: 'content',
            msg_id: 'current',
            data: { content: 'Current reply.' },
          },
        });
        FakeWebSocket.last!.emitFrame({
          name: 'turn.completed',
          data: { session_id: 'conv-queued', turn_id: 'turn-current', status: 'finished' },
        });
      },
    });

    const result = await executeCoreTurn({
      conversationId: 'conv-queued',
      prompt: 'Status?',
      runId: 'run-queued',
      agentName: 'Root CEO',
      signal: new AbortController().signal,
    });

    expect(result.summary).toBe('Current reply.');
  });

  it('recovers last_message content on turn.completed when no stream content frames arrived', async () => {
    setupMockBackend({ turnId: 'turn-codex-2' });
    const promise = executeCoreTurn({
      conversationId: 'conv-2',
      prompt: 'Status?',
      runId: 'run-2',
      agentName: 'Root CEO',
      signal: new AbortController().signal,
    });

    await vi.waitFor(() => expect(FakeWebSocket.last).not.toBeNull());
    await Promise.resolve();
    await Promise.resolve();

    FakeWebSocket.last!.emitFrame({
      name: 'turn.completed',
      data: {
        conversation_id: 'conv-2',
        turn_id: 'turn-codex-2',
        status: 'finished',
        last_message: { id: 'msg-final', type: 'text', status: 'finish', content: 'Done from last_message.' },
        runtime: { state: 'idle', is_processing: false },
      },
    });

    const result = await promise;
    expect(result.summary).toBe('Done from last_message.');
  });

  it('fails properly on turn.completed with error or failed status', async () => {
    setupMockBackend({ turnId: 'turn-err-1' });
    const promise = executeCoreTurn({
      conversationId: 'conv-err',
      prompt: 'Run failing command',
      runId: 'run-err',
      agentName: 'Root CEO',
      signal: new AbortController().signal,
    });

    await vi.waitFor(() => expect(FakeWebSocket.last).not.toBeNull());
    await Promise.resolve();
    await Promise.resolve();

    FakeWebSocket.last!.emitFrame({
      name: 'turn.completed',
      data: {
        conversation_id: 'conv-err',
        turn_id: 'turn-err-1',
        status: 'failed',
        error: 'Codex exited with code 1',
      },
    });

    await expect(promise).rejects.toThrow('Codex exited with code 1');
  });

  it('recovers an already-finished/idle turn via REST reconciliation before firing watchdog timeout', async () => {
    vi.useFakeTimers();
    let reconcileCalls = 0;
    let resolveReconcile!: (val: unknown) => void;
    const { fetchMock } = setupMockBackend({
      turnId: 'turn-reconcile',
      timeoutSeconds: 120,
      readConversation: () => {
        reconcileCalls += 1;
        return new Promise((resolve) => {
          resolveReconcile = resolve;
        });
      },
    });

    const promise = executeCoreTurn({
      conversationId: 'conv-reconcile',
      prompt: 'Add Sahyadri website',
      runId: 'run-reconcile',
      agentName: 'Root CEO',
      signal: new AbortController().signal,
    });

    await vi.advanceTimersByTimeAsync(50);
    await vi.waitFor(() => expect(FakeWebSocket.last).not.toBeNull());
    await vi.advanceTimersByTimeAsync(121_000);
    expect(reconcileCalls).toBe(1);

    // Advance additional watchdog ticks while REST check is in flight: must not re-enter.
    await vi.advanceTimersByTimeAsync(3_000);
    expect(reconcileCalls).toBe(1);

    resolveReconcile({
      id: 'conv-reconcile',
      status: 'finished',
      isProcessing: false,
      messages: [
        {
          position: 'left',
          type: 'text',
          status: 'finish',
          turn_id: 'turn-reconcile',
          backend_turn_id: 'native-reconcile',
          content: 'Published https://shirajlife.com/sahyadri live.',
        },
      ],
    });

    const result = await promise;
    expect(result.summary).toBe('Published https://shirajlife.com/sahyadri live.');
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/cancel'))).toBe(false);
  });

  it('still throws inactivity timeout when REST reconciliation reports the turn is still processing', async () => {
    vi.useFakeTimers();
    let reconcileCalls = 0;
    const { fetchMock } = setupMockBackend({
      turnId: 'turn-stuck',
      timeoutSeconds: 120,
      readConversation: async () => {
        reconcileCalls += 1;
        return {
          id: 'conv-stuck',
          status: 'running',
          isProcessing: true,
          messages: [],
        };
      },
    });

    const promise = executeCoreTurn({
      conversationId: 'conv-stuck',
      prompt: 'Hang forever',
      runId: 'run-stuck',
      agentName: 'Root CEO',
      signal: new AbortController().signal,
    });
    const assertion = expect(promise).rejects.toThrow('Organization agent inactivity timeout after 120s');

    await vi.advanceTimersByTimeAsync(50);
    await vi.waitFor(() => expect(FakeWebSocket.last).not.toBeNull());
    await vi.advanceTimersByTimeAsync(125_000);
    expect(reconcileCalls).toBe(1);

    await assertion;
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/cancel'))).toBe(true);
  });

  it('still throws inactivity timeout when REST only contains a previous reply', async () => {
    vi.useFakeTimers();
    setupMockBackend({
      turnId: 'turn-current',
      timeoutSeconds: 120,
      readConversation: async () => ({
        id: 'conv-history',
        status: 'finished',
        isProcessing: false,
        messages: [
          {
            position: 'left',
            type: 'text',
            status: 'finish',
            turn_id: 'turn-previous',
            content: 'Previous reply.',
          },
        ],
      }),
    });

    const promise = executeCoreTurn({
      conversationId: 'conv-history',
      prompt: 'Status?',
      runId: 'run-history',
      agentName: 'Root CEO',
      signal: new AbortController().signal,
    });
    const assertion = expect(promise).rejects.toThrow('Organization agent inactivity timeout after 120s');

    await vi.advanceTimersByTimeAsync(50);
    await vi.waitFor(() => expect(FakeWebSocket.last).not.toBeNull());
    await vi.advanceTimersByTimeAsync(125_000);
    await assertion;
  });
});
