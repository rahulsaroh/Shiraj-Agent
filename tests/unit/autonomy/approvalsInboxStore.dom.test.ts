/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboxApprovalItem } from '@/common/autonomy/approvalsInboxStore';

const { decide, confirm, record, remembered, gate } = vi.hoisted(() => ({
  decide: vi.fn(),
  confirm: vi.fn(),
  record: vi.fn(),
  remembered: vi.fn(),
  gate: { on: vi.fn(), off: vi.fn(), approveGate: vi.fn(), denyGate: vi.fn() },
}));
let orgListener: ((event: { type: string; payload?: Record<string, unknown> }) => void) | undefined;
const unsubscribe = vi.fn();

vi.mock('@/common', () => ({
  ipcBridge: {
    org: {
      onOrgEvent: vi.fn((callback: typeof orgListener) => {
        orgListener = callback;
        return unsubscribe;
      }),
      decideDirectivePermission: decide,
    },
    conversation: {
      confirmation: {
        confirm: { invoke: confirm },
        remove: { on: vi.fn(() => vi.fn()) },
      },
    },
  },
}));
vi.mock('@/common/autonomy/headlessGateManager', () => ({ headlessGateManager: gate }));
vi.mock('@/common/autonomy/auditLogStore', () => ({ recordAuditLog: record }));
vi.mock('@/common/autonomy/rulesStore', () => ({ addRememberedRule: remembered }));

import { useApprovalsInbox } from '@/common/autonomy/approvalsInboxStore';

function request(overrides: Record<string, unknown> = {}) {
  return {
    type: 'org.approvalRequested',
    payload: {
      requestId: 'permission-1',
      runId: 'run-1',
      conversationId: 'conversation-1',
      callId: 'call-1',
      description: 'Run command',
      toolName: 'bash',
      options: [{ option_id: 'allow_once', kind: 'allow_once' }],
      timestamp: 123,
      ...overrides,
    },
  };
}

function emit(event: { type: string; payload?: Record<string, unknown> }): void {
  act(() => orgListener?.(event));
}

describe('org approvals in the shared inbox', () => {
  beforeEach(() => {
    localStorage.clear();
    decide.mockReset().mockResolvedValue({ ok: true });
    confirm.mockReset().mockResolvedValue(undefined);
    record.mockReset();
    remembered.mockReset();
    unsubscribe.mockClear();
    orgListener = undefined;
  });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('projects a real request without inventing expiry or persistent main-owned state', () => {
    const first = renderHook(() => useApprovalsInbox());
    const second = renderHook(() => useApprovalsInbox());
    emit(request());

    expect(second.result.current.items[0]).toMatchObject({
      id: 'permission-1',
      orgRunId: 'run-1',
      createdAt: 123,
      options: [{ value: 'allow_once' }, { value: 'cancel' }],
    });
    expect(second.result.current.items[0]?.expiresAt).toBeUndefined();
    expect(JSON.parse(localStorage.getItem('aionui:approvals-inbox') ?? '[]')).toEqual([]);
    first.unmount();
    expect(unsubscribe).not.toHaveBeenCalled();
    second.unmount();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it.each([
    ['missing identifier', { requestId: '  ' }],
    ['invalid options', { options: null }],
    ['invalid timestamp', { timestamp: Number.NaN }],
  ])('ignores malformed events: %s', (_name, payload) => {
    const { result, unmount } = renderHook(() => useApprovalsInbox());
    expect(() => emit(request(payload))).not.toThrow();
    expect(result.current.items).toEqual([]);
    unmount();
  });

  it('leaves a failed org decision pending without an audit record', async () => {
    decide.mockRejectedValue(new Error('main unavailable'));
    const { result, unmount } = renderHook(() => useApprovalsInbox());
    emit(request());

    await expect(act(() => result.current.approve(result.current.items[0]))).rejects.toThrow('main unavailable');
    expect(result.current.items).toHaveLength(1);
    expect(record).not.toHaveBeenCalled();
    unmount();
  });

  it('keeps an unacknowledged org decision pending', async () => {
    decide.mockResolvedValue({ ok: false });
    const { result, unmount } = renderHook(() => useApprovalsInbox());
    emit(request());

    await expect(act(() => result.current.deny(result.current.items[0]))).rejects.toThrow();
    expect(result.current.items).toHaveLength(1);
    expect(record).not.toHaveBeenCalled();
    unmount();
  });

  it('routes batch approval to main once, not normal confirmation', async () => {
    const { result, unmount } = renderHook(() => useApprovalsInbox());
    emit(request({ runId: 'run-1', callId: 'call-1' }));
    emit(request({ requestId: 'permission-2', runId: 'run-2', callId: 'call-2' }));

    await act(() => result.current.batchApprove(result.current.items));

    expect(decide.mock.calls.map(([params]) => params)).toEqual([
      { requestId: 'permission-1', allowed: true, optionId: 'allow_once', channel: 'inbox' },
      { requestId: 'permission-2', allowed: true, optionId: 'allow_once', channel: 'inbox' },
    ]);
    expect(confirm).not.toHaveBeenCalled();
    expect(record).toHaveBeenCalledTimes(2);
    unmount();
  });

  it('rejects persistent rules for org items before touching any backend', async () => {
    const { result, unmount } = renderHook(() => useApprovalsInbox());
    emit(request());
    await expect(act(() => result.current.approveAlways(result.current.items[0]))).rejects.toThrow();
    expect(remembered).not.toHaveBeenCalled();
    expect(decide).not.toHaveBeenCalled();
    unmount();
  });

  it('removes an item resolved by another view without removing other runs', () => {
    const { result, unmount } = renderHook(() => useApprovalsInbox());
    emit(request());
    emit(request({ requestId: 'permission-2', runId: 'run-2' }));

    emit({ type: 'org.directiveActivity', payload: { runId: 'run-1', phase: 'waitingForModel' } });

    expect(result.current.items.map(({ id }) => id)).toEqual(['permission-2']);
    unmount();
  });

  it('does not remove a persisted non-org item when a main request resolves', () => {
    const existing: InboxApprovalItem = {
      id: 'call-shared',
      callId: 'call-shared',
      conversationId: 'conversation-other',
      title: 'Normal confirmation',
      options: [],
      createdAt: 1,
    };
    localStorage.setItem('aionui:approvals-inbox', JSON.stringify([existing]));
    const { result, unmount } = renderHook(() => useApprovalsInbox());
    emit(request({ callId: 'call-shared' }));

    emit({ type: 'org.runProgress', payload: { runId: 'run-1', status: 'cancelled' } });

    expect(result.current.items.map(({ id }) => id)).toEqual(['call-shared']);
    unmount();
    expect(JSON.parse(localStorage.getItem('aionui:approvals-inbox') ?? '[]')).toEqual([existing]);
  });

  it('does not treat the old confirmation catch-up result as an approval', async () => {
    confirm.mockRejectedValue(new Error('ACP failed'));
    const item: InboxApprovalItem = {
      id: 'normal',
      callId: 'normal',
      conversationId: 'conversation-1',
      title: 'Normal',
      options: [],
      createdAt: 1,
    };
    const { result, unmount } = renderHook(() => useApprovalsInbox());

    await expect(act(() => result.current.approve(item))).rejects.toThrow('ACP failed');
    expect(record).not.toHaveBeenCalled();
    unmount();
  });
});
