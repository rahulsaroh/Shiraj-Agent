/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Main-process brokering of ACP permission frames for Organization turns:
 * the per-turn tool-call runaway cap, agent mode policy (plan /
 * read-only / yolo / manual), typed decisions from the renderer, and the
 * 120s wait timeout.
 * Extracted from orgExecutionService (Phase R2 file-size split); behavior is
 * unchanged.
 */

import { randomUUID } from 'node:crypto';
import { orgBackendFetch as backendFetch, orgBackendJson as backendJson } from './orgBackendClient';
import { emitOrgEvent } from './orgEventBus';
import { ORG_RUNAWAY_CAPS } from './orgExecutionEngine';

const PERMISSION_WAIT_TIMEOUT_MS = 120_000;
/**
 * Counts distinct tool frames in one agent turn and enforces the
 * `MAX_TOOL_CALLS_PER_TURN` runaway cap (SECURITY.md). Exported for tests.
 */
export class OrgTurnFrameTracker {
  private toolFrameIds = new Set<string>();
  private counter = 0;

  constructor(private readonly maxToolCalls: number = ORG_RUNAWAY_CAPS.MAX_TOOL_CALLS_PER_TURN) {}

  get toolCallCount(): number {
    return this.toolFrameIds.size;
  }

  get exceeded(): boolean {
    return this.toolFrameIds.size > this.maxToolCalls;
  }

  /** Returns true when this frame pushed the turn over the cap. */
  note(frame: { type?: unknown; msg_id?: unknown }): boolean {
    const type = typeof frame.type === 'string' ? frame.type : '';
    if (type !== 'tool_group' && type !== 'acp_tool_call' && type !== 'tool_call') return false;
    const id = typeof frame.msg_id === 'string' && frame.msg_id ? frame.msg_id : `tool-${++this.counter}`;
    this.toolFrameIds.add(id);
    return this.exceeded;
  }
}

export type OrgPermissionOption = { option_id?: string; value?: string; name?: string; kind?: string };

type PendingPermission = {
  resolve: (decision: { optionId?: string; allowed: boolean }) => void;
  timer: ReturnType<typeof setTimeout>;
};

const pendingPermissions = new Map<string, PendingPermission>();

/** Resolve a brokered ACP permission request (called from the bridge IPC). */
export function resolveOrgDirectivePermission(
  requestId: string,
  decision: { optionId?: string; allowed: boolean }
): boolean {
  const pending = pendingPermissions.get(requestId);
  if (!pending) return false;
  pendingPermissions.delete(requestId);
  clearTimeout(pending.timer);
  pending.resolve(decision);
  return true;
}

export function _resetOrgDirectivePermissionsForTests(): void {
  for (const pending of pendingPermissions.values()) clearTimeout(pending.timer);
  pendingPermissions.clear();
}
export async function cancelCoreTurn(conversationId: string, turnId?: string): Promise<void> {
  try {
    await backendFetch(`/api/conversations/${encodeURIComponent(conversationId)}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ turn_id: turnId }),
    });
  } catch {
    // best-effort
  }
}

const READ_ONLY_PERMISSION_TOOLS = new Set([
  'scan_folder',
  'list_org',
  'find_owner',
  'get_org_directory',
  'get_status',
  'list_project_tasks',
  'get_project_status',
  'list_dir',
  'read_file',
]);

export type PermissionFrameInfo = {
  callId: string;
  msgId: string;
  description: string;
  toolName: string;
  isShell: boolean;
  options: OrgPermissionOption[];
};

export function parsePermissionFrame(frame: Record<string, unknown>): PermissionFrameInfo | undefined {
  const rawData = (frame.data ?? {}) as Record<string, unknown>;
  const toolCall = rawData.tool_call as Record<string, unknown> | undefined;
  const rawInput = toolCall?.raw_input as Record<string, unknown> | undefined;
  const callId =
    (toolCall?.tool_call_id as string) ||
    (rawData.call_id as string) ||
    (rawData.id as string) ||
    (rawData.request_id as string) ||
    '';
  if (frame.type === 'ask' || !callId) return undefined;
  const desc = String(
    toolCall?.title ||
      rawInput?.command ||
      toolCall?.description ||
      rawData.title ||
      rawData.description ||
      rawData.command ||
      rawData.question ||
      (typeof frame.data === 'string' ? frame.data : JSON.stringify(frame.data ?? ''))
  );
  const rawTool = String(
    toolCall?.tool_name || toolCall?.name || rawData.tool || rawData.tool_name || toolCall?.title || ''
  );
  const toolName = rawTool.toLowerCase().trim();
  const isShell = Boolean(
    rawInput?.command ||
    rawData.command ||
    toolName.includes('bash') ||
    toolName.includes('shell') ||
    toolName.includes('terminal') ||
    toolName.includes('exec')
  );
  const options = (Array.isArray(rawData.options) ? rawData.options : []) as OrgPermissionOption[];
  return {
    callId,
    msgId: typeof frame.msg_id === 'string' ? frame.msg_id : '',
    description: desc,
    toolName,
    isShell,
    options,
  };
}

async function confirmPermission(
  conversationId: string,
  info: PermissionFrameInfo,
  data: unknown,
  alwaysAllow: boolean
): Promise<void> {
  await backendJson(
    `/api/conversations/${encodeURIComponent(conversationId)}/confirmations/${encodeURIComponent(info.callId)}/confirm`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ msg_id: info.msgId, data, always_allow: alwaysAllow }),
    }
  );
}

export async function answerPermissionFrame(params: {
  conversationId: string;
  info: PermissionFrameInfo;
  runId: string;
  agentName: string;
  signal: AbortSignal;
  autoApproveMode: 'plan' | 'read_only' | 'yolo' | 'all' | 'none';
  markWaiting: (waiting: boolean) => void;
}): Promise<void> {
  const { conversationId, info, runId, agentName, signal, autoApproveMode, markWaiting } = params;
  const options = info.options.filter((o) => o.option_id || o.value);
  const allowOption =
    options.find((o) => o.kind === 'allow_once' || o.kind === 'allow_always') ||
    options.find((o) => o.option_id?.includes('allow') || o.name?.toLowerCase().includes('allow'));

  const isReadOnlyTool =
    !info.isShell && READ_ONLY_PERMISSION_TOOLS.has(info.toolName.split(/[:/]|__/).pop() || info.toolName);
  let shouldAutoApprove = false;
  if (info.toolName !== 'ask_user') {
    if (autoApproveMode === 'yolo' || autoApproveMode === 'all') {
      shouldAutoApprove = true;
    } else if (autoApproveMode === 'read_only' || autoApproveMode === 'plan') {
      shouldAutoApprove = isReadOnlyTool;
    }
  }
  if (options.length > 0 && !allowOption) shouldAutoApprove = false;

  const confirmWith = async (optionId: string | undefined, allowed: boolean) => {
    let data: unknown = allowed ? { value: 'proceed_once' } : { value: 'proceed_never' };
    let alwaysAllow = false;
    if (optionId) {
      const selected = options.find((o) => o.option_id === optionId || o.value === optionId);
      data = selected?.option_id ? { option_id: selected.option_id } : { value: optionId };
      alwaysAllow = optionId === 'proceed_always' || optionId === 'allow_always' || selected?.kind === 'allow_always';
    } else if (allowed && allowOption?.option_id) {
      data = { option_id: allowOption.option_id };
      alwaysAllow = allowOption.kind === 'allow_always';
    }
    await confirmPermission(conversationId, info, data, alwaysAllow);
  };

  if (shouldAutoApprove) {
    await confirmWith(allowOption?.option_id, true);
    return;
  }

  // Plan mode: read-only tools auto-approved above; every write/shell request
  // is denied outright — no approval card, agent keeps planning.
  if (autoApproveMode === 'plan' && info.toolName !== 'ask_user') {
    const denyOption = options.find(
      (o) =>
        o.kind === 'reject_once' ||
        !!o.kind?.includes('reject') ||
        !!o.kind?.includes('deny') ||
        o.option_id?.includes('reject') ||
        o.option_id?.includes('deny') ||
        o.name?.toLowerCase().includes('reject') ||
        o.name?.toLowerCase().includes('decline')
    );
    if (denyOption) {
      await confirmWith(denyOption.option_id ?? denyOption.value, false);
      return;
    }
    await cancelCoreTurn(conversationId);
    throw new Error(`Plan mode blocked "${info.description || info.toolName || 'agent tool'}"`);
  }

  const requestId = `org-perm-${randomUUID()}`;
  markWaiting(true);
  emitOrgEvent('org.approvalRequested', {
    requestId,
    runId,
    conversationId,
    callId: info.callId,
    msgId: info.msgId,
    description: info.description || 'Permission requested by agent',
    toolName: info.toolName || undefined,
    agentName,
    options: info.options,
    timestamp: Date.now(),
  });
  try {
    const decision = await new Promise<{ optionId?: string; allowed: boolean }>((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingPermissions.delete(requestId);
        resolve({ allowed: false });
      }, PERMISSION_WAIT_TIMEOUT_MS);
      pendingPermissions.set(requestId, { resolve, timer });
      signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          pendingPermissions.delete(requestId);
          reject(new Error('Organization run cancelled while waiting for approval'));
        },
        { once: true }
      );
    });
    if (decision.allowed) {
      await confirmWith(decision.optionId ?? allowOption?.option_id, true);
    } else {
      const denyOption = options.find(
        (o) =>
          o.kind?.includes('reject') ||
          o.kind?.includes('deny') ||
          o.option_id?.includes('reject') ||
          o.option_id?.includes('deny') ||
          o.name?.toLowerCase().includes('reject') ||
          o.name?.toLowerCase().includes('decline')
      );
      if (denyOption) {
        await confirmWith(denyOption.option_id ?? denyOption.value, false);
      } else {
        await cancelCoreTurn(conversationId);
        throw new Error(`Permission denied for "${info.description || info.toolName || 'agent tool'}"`);
      }
    }
  } finally {
    markWaiting(false);
  }
}
