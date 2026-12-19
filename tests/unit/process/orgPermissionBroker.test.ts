/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Main-process Organization permission broker agent modes: plan allows only
 * read-only tools and denies writes/shell without an approval card, yolo
 * auto-approves tools and shell, manual mode waits for the renderer.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const backendJsonMock = vi.hoisted(() => vi.fn(async (_path: string, _init: RequestInit) => ({})));
const backendFetchMock = vi.hoisted(() => vi.fn(async () => new Response('{}', { status: 200 })));
const emitOrgEventMock = vi.hoisted(() => vi.fn<(event: string, payload: { requestId: string }) => void>());
const getMasterRootMock = vi.hoisted(() => vi.fn<() => Promise<string | null>>());

vi.mock('@/process/services/org/orgBackendClient', () => ({
  orgBackendFetch: backendFetchMock,
  orgBackendJson: backendJsonMock,
}));

vi.mock('@/process/services/org/orgEventBus', () => ({
  emitOrgEvent: emitOrgEventMock,
}));

vi.mock('@/process/services/org/orgScope', () => ({
  getMasterRoot: getMasterRootMock,
}));

import { readApprovalAuditLogs, readAuditLog } from '@/process/services/org/orgAuditLog';
import {
  _resetOrgDirectivePermissionsForTests,
  answerPermissionFrame,
  getPendingOrgPermissionsByRun,
  resolveOrgDirectivePermission,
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
    projectId: 'project-1',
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
  it.each([true, false])('audits the decision in the run project (allowed: %s)', async (allowed) => {
    const root = mkdtempSync(join(tmpdir(), 'org-permission-audit-'));
    getMasterRootMock.mockResolvedValue(root);
    try {
      const pending = answer('none', frame());
      const requestId = emitOrgEventMock.mock.calls[0][1].requestId;
      resolveOrgDirectivePermission(requestId, { allowed, channel: 'inbox' });
      await pending;

      expect(readAuditLog(root, 'project-1')).toMatchObject([
        {
          projectId: 'project-1',
          kind: 'approval',
          decision: allowed ? 'approved' : 'rejected',
          meta: { requestId, channel: 'inbox' },
        },
      ]);
      expect(readApprovalAuditLogs(root)).toHaveLength(1);
    } finally {
      getMasterRootMock.mockReset();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('asks the user instead of auto-approving read-only tools', async () => {
    const controller = new AbortController();
    const pending = answer('none', frame({ toolName: 'scan_folder', isShell: false }), controller.signal);
    await vi.waitFor(() => expect(emitOrgEventMock).toHaveBeenCalled());

    expect(confirmedOptionIds()).toEqual([]);
    controller.abort();
    await expect(pending).rejects.toThrow(/cancelled/);
  });

  it('snapshots pending permission tool and description by runId while waiting', async () => {
    const controller = new AbortController();
    const pending = answer(
      'none',
      frame({ toolName: 'write_file', description: 'Update config.json' }),
      controller.signal
    );
    await vi.waitFor(() => expect(emitOrgEventMock).toHaveBeenCalled());

    expect(getPendingOrgPermissionsByRun().get('run-1')).toEqual({
      tool: 'write_file',
      description: 'Update config.json',
    });

    controller.abort();
    await expect(pending).rejects.toThrow(/cancelled/);
    expect(getPendingOrgPermissionsByRun().has('run-1')).toBe(false);
  });
});

describe('AionCore {label, value, params} option shape', () => {
  const AION_CORE_OPTIONS = [
    { label: 'messages.confirmation.yesAllowOnce', value: 'proceed_once', params: {} },
    { label: 'messages.confirmation.yesAllowAlways', value: 'proceed_always', params: {} },
    { label: 'messages.confirmation.no', value: 'cancel', params: {} },
  ];

  it('auto-approves in yolo mode instead of falling back to a waiting approval card', async () => {
    await answer('yolo', frame({ options: AION_CORE_OPTIONS }));

    expect(confirmedOptionIds()).toEqual(['proceed_once']);
    expect(emitOrgEventMock).not.toHaveBeenCalled();
  });

  it('honors the legacy all alias for AionCore options', async () => {
    await answer('all', frame({ options: AION_CORE_OPTIONS }));

    expect(confirmedOptionIds()).toEqual(['proceed_once']);
  });

  it('plan mode denies writes with the cancel value when no ACP deny kind is present', async () => {
    await answer('plan', frame({ options: AION_CORE_OPTIONS, toolName: 'write_file', isShell: false }));

    expect(confirmedOptionIds()).toEqual(['cancel']);
    expect(emitOrgEventMock).not.toHaveBeenCalled();
  });

  it('honors an answer delivered synchronously during the approval event', async () => {
    emitOrgEventMock.mockImplementationOnce((_event, payload) => {
      // The renderer bridge can answer in the same tick as the event; the
      // pending entry must already exist when that happens.
      expect(resolveOrgDirectivePermission(payload.requestId, { allowed: true, optionId: 'proceed_once' })).toBe(true);
    });

    await answer('none', frame({ options: AION_CORE_OPTIONS }));

    expect(confirmedOptionIds()).toEqual(['proceed_once']);
  });
});
