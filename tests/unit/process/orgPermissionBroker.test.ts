/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Main-process Organization permission broker agent modes: plan allows only
 * read-only tools and denies writes/shell without an approval card, yolo
 * auto-approves tools and shell, manual mode waits for the renderer.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const backendJsonMock = vi.hoisted(() => vi.fn(async () => ({})));
const backendFetchMock = vi.hoisted(() => vi.fn(async () => new Response('{}', { status: 200 })));
const emitOrgEventMock = vi.hoisted(() => vi.fn());

vi.mock('@/process/services/org/orgBackendClient', () => ({
  orgBackendFetch: backendFetchMock,
  orgBackendJson: backendJsonMock,
}));

vi.mock('@/process/services/org/orgEventBus', () => ({
  emitOrgEvent: emitOrgEventMock,
}));

import {
  _resetOrgDirectivePermissionsForTests,
  answerPermissionFrame,
  type PermissionFrameInfo,
} from '@/process/services/org/orgPermissionBroker';

const OPTIONS = [
  { option_id: 'allow-once', kind: 'allow_once', name: 'Allow once' },
  { option_id: 'deny-once', kind: 'reject_once', name: 'Reject' },
];

function frame(overrides: Partial<PermissionFrameInfo> = {}): PermissionFrameInfo {
  return {
    callId: 'call-1',
    msgId: 'msg-1',
    description: 'Run it',
    toolName: 'bash',
    isShell: true,
    options: OPTIONS,
    ...overrides,
  };
}

function answer(
  mode: 'plan' | 'read_only' | 'yolo' | 'all' | 'none',
  info: PermissionFrameInfo,
  signal: AbortSignal = new AbortController().signal
) {
  return answerPermissionFrame({
    conversationId: 'conv-1',
    info,
    runId: 'run-1',
    agentName: 'Root CEO',
    signal,
    autoApproveMode: mode,
    markWaiting: vi.fn(),
  });
}

function confirmedOptionIds(): string[] {
  return backendJsonMock.mock.calls.map((call) => {
    const body = JSON.parse((call[1] as RequestInit).body as string) as {
      data: { option_id?: string; value?: string };
    };
    return body.data.option_id ?? body.data.value ?? '';
  });
}

beforeEach(() => {
  backendJsonMock.mockClear();
  backendFetchMock.mockClear();
  emitOrgEventMock.mockClear();
});

afterEach(() => {
  _resetOrgDirectivePermissionsForTests();
  vi.restoreAllMocks();
});

describe('plan mode', () => {
  it('denies shell commands without asking the user', async () => {
    await answer('plan', frame());

    expect(confirmedOptionIds()).toEqual(['deny-once']);
    expect(emitOrgEventMock).not.toHaveBeenCalled();
  });

  it('denies file-write tools without asking the user', async () => {
    await answer('plan', frame({ toolName: 'write_file', isShell: false, description: 'Write file' }));

    expect(confirmedOptionIds()).toEqual(['deny-once']);
    expect(emitOrgEventMock).not.toHaveBeenCalled();
  });

  it('auto-approves read-only tools', async () => {
    await answer('plan', frame({ toolName: 'scan_folder', isShell: false, description: 'Scan folder' }));

    expect(confirmedOptionIds()).toEqual(['allow-once']);
    expect(emitOrgEventMock).not.toHaveBeenCalled();
  });

  it('cancels the turn when the backend offers no deny option', async () => {
    await expect(answer('plan', frame({ options: [{ option_id: 'allow-once', kind: 'allow_once' }] }))).rejects.toThrow(
      /Plan mode blocked/
    );
    expect(backendFetchMock).toHaveBeenCalled();
  });
});

describe('yolo mode', () => {
  it('auto-approves shell commands', async () => {
    await answer('yolo', frame());

    expect(confirmedOptionIds()).toEqual(['allow-once']);
    expect(emitOrgEventMock).not.toHaveBeenCalled();
  });

  it('honors the legacy all alias', async () => {
    await answer('all', frame());

    expect(confirmedOptionIds()).toEqual(['allow-once']);
  });
});

describe('manual mode', () => {
  it('asks the user instead of auto-approving read-only tools', async () => {
    const controller = new AbortController();
    const pending = answer('none', frame({ toolName: 'scan_folder', isShell: false }), controller.signal);
    await vi.waitFor(() => expect(emitOrgEventMock).toHaveBeenCalled());

    expect(confirmedOptionIds()).toEqual([]);
    controller.abort();
    await expect(pending).rejects.toThrow(/cancelled/);
  });
});
