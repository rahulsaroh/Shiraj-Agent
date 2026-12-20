/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Evidence-based reconciliation of interrupted Organization dispatch
 * checkpoints (`dispatching` / `acknowledged`) against persisted backend
 * conversation history. Completion is never inferred: a run is replayed
 * only from recorded evidence, safely redispatched only when the backend
 * proves the directive never arrived, and otherwise left interrupted.
 * Extracted from orgExecutionService (Phase R2 file-size split).
 */

import { getOrgBackendPort, orgBackendFetch, orgBackendJson as backendJson } from './orgBackendClient';

const RECONCILE_POLL_TIMEOUT_MS = 120_000;
export function frameText(frame: Record<string, unknown>): string {
  if (typeof frame.content === 'string' && frame.content) return frame.content;
  if (typeof frame.text === 'string' && frame.text) return frame.text;
  if (typeof frame.data === 'string' && frame.data) return frame.data;
  const data = frame.data as { content?: unknown; text?: unknown } | undefined;
  if (typeof data?.content === 'string' && data.content) return data.content;
  if (typeof data?.text === 'string' && data.text) return data.text;
  return '';
}
export type CoreConversationProbe = 'exists' | 'missing' | 'unknown';

/**
 * Cheap existence check for a reusable backend conversation. Only a definitive
 * "not found" counts as missing. Timeouts, 5xx, a backend that is not ready yet,
 * or a long history must NEVER cause the session to be dropped.
 */
export async function probeCoreConversation(conversationId: string): Promise<CoreConversationProbe> {
  if (!getOrgBackendPort()) return 'unknown';
  try {
    const response = await orgBackendFetch(`/api/conversations/${encodeURIComponent(conversationId)}`);
    if (response.ok) return 'exists';
    if (response.status === 404 || response.status === 410) return 'missing';
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

export type DispatchCheckpoint = {
  confined?: boolean;
  stage: 'prepared' | 'dispatching' | 'acknowledged' | 'finished';
  conversationId: string;
  workspace: string;
  assistantId: string;
  pinnedRuntime?: {
    assistantId: string;
    assistantModel?: { modelId: string; providerId?: string };
    assistantThoughtLevel?: string;
  };
  turnId?: string;
  summary?: string;
  targetType?: string;
  targetId?: string;
};
type CoreConversation = {
  id: string;
  status?: string;
  isProcessing?: boolean;
  is_processing?: boolean;
  runtime?: { is_processing?: boolean };
  can_send_message?: boolean;
  has_more_before?: boolean;
  has_more_after?: boolean;
  messages?: Array<Record<string, unknown>>;
};

/**
 * Read a conversation plus its persisted messages page. The messages endpoint
 * must be complete (`has_more_before/has_more_after === false` with an items
 * array); a partial page is never treated as evidence for reconciliation.
 */
export async function readCoreConversation(conversationId: string): Promise<CoreConversation | undefined> {
  if (!getOrgBackendPort()) return undefined;
  try {
    const route = `/api/conversations/${encodeURIComponent(conversationId)}`;
    const conversation = await backendJson<CoreConversation>(route);
    if (!conversation || typeof conversation !== 'object') return undefined;
    const page = await backendJson<{
      items?: Array<Record<string, unknown>>;
      has_more_before?: boolean;
      has_more_after?: boolean;
    }>(`${route}/messages?limit=100&content_mode=full`);
    if (page?.has_more_before !== false || page?.has_more_after !== false || !Array.isArray(page.items)) {
      return undefined;
    }
    const processing = conversation.runtime?.is_processing ?? conversation.is_processing ?? conversation.isProcessing;
    return { ...conversation, messages: page.items, is_processing: processing, isProcessing: processing };
  } catch {
    return undefined;
  }
}

export type TurnStopEvidence = 'terminated' | 'still_processing' | 'unverifiable';

const STOP_POLL_INTERVAL_MS = 2000;
/** Reads with no backend answer tolerated before a stop counts as unverifiable. */
const MAX_UNKNOWN_STOP_READS = 3;

/**
 * Cheap read of a conversation's runtime activity. The message page is
 * deliberately not fetched: confirming that a turn stopped only needs the
 * conversation's processing flag, and a long history must not make that
 * unavailable.
 */
async function readConversationActivity(
  conversationId: string
): Promise<{ id: string; processing: boolean } | undefined> {
  if (!getOrgBackendPort()) return undefined;
  try {
    const conversation = await backendJson<CoreConversation>(
      `/api/conversations/${encodeURIComponent(conversationId)}`
    );
    if (!conversation || typeof conversation !== 'object') return undefined;
    const processing = conversation.runtime?.is_processing ?? conversation.is_processing ?? conversation.isProcessing;
    return { id: conversation.id, processing: processing === true };
  } catch {
    return undefined;
  }
}

/**
 * Evidence that a backend turn has actually stopped, polled from the backend
 * itself. Aborting the in-process run is not proof — the core turn can outlive
 * it, and the cancel call is fire-and-forget. Only a conversation the backend
 * reports as no longer processing counts as `terminated`; an unreachable or
 * missing backend is `unverifiable`, and a conversation still processing at the
 * end of the window is `still_processing`. Callers must treat anything but
 * `terminated` as "the work may still be running" and keep its capacity.
 */
export async function verifyTurnTerminated(conversationId: string | null, windowMs: number): Promise<TurnStopEvidence> {
  if (!conversationId) return 'unverifiable';
  const deadline = Date.now() + windowMs;
  let unknownReads = 0;
  for (;;) {
    const activity = await readConversationActivity(conversationId);
    if (activity) {
      unknownReads = 0;
      if (!activity.processing) return 'terminated';
    } else if (++unknownReads >= MAX_UNKNOWN_STOP_READS) {
      // A backend that answers nothing across several attempts is not evidence
      // that its turn ended, and waiting the whole window would prove no more.
      return 'unverifiable';
    }
    if (Date.now() >= deadline) return unknownReads === 0 ? 'still_processing' : 'unverifiable';
    await new Promise((resolve) => setTimeout(resolve, STOP_POLL_INTERVAL_MS));
  }
}

export function frameTurnId(frame: Record<string, unknown>): string | undefined {
  return typeof frame.backend_turn_id === 'string' && frame.backend_turn_id ? frame.backend_turn_id : undefined;
}

function extractFinishedTurn(
  conversation: CoreConversation,
  afterUserIndex = -1
): { turnId?: string; summary: string } | undefined {
  const messages = conversation.messages ?? [];
  const finished = messages
    .map((frame, index) => ({ frame, index }))
    .filter(
      ({ frame, index }) =>
        frame.position === 'left' &&
        index > afterUserIndex &&
        (frame.status === 'finish' || frame.type === 'finish') &&
        frameText(frame).trim()
    );
  const last = finished[finished.length - 1];
  if (!last) return undefined;
  return { turnId: frameTurnId(last.frame), summary: frameText(last.frame) };
}

export async function reconcileAcknowledgedTurn(
  value: DispatchCheckpoint
): Promise<{ conversationId: string; turnId?: string; summary: string } | undefined> {
  if (!value.turnId) return undefined;
  const conversation = await readCoreConversation(value.conversationId);
  if (!conversation) return undefined;
  if (
    conversation.id !== value.conversationId ||
    conversation.status !== 'finished' ||
    conversation.isProcessing !== false
  ) {
    return undefined;
  }
  const turn = (conversation.messages ?? []).filter((frame) => frameTurnId(frame) === value.turnId);
  if (turn.some((frame) => frame.status === 'error' || frame.type === 'error')) return undefined;
  const answers = turn
    .filter(
      (frame) =>
        frame.position === 'left' && frame.status === 'finish' && (frame.type === 'text' || frame.type === 'content')
    )
    .map((frame) => frameText(frame))
    .filter(Boolean);
  return answers.length
    ? { conversationId: value.conversationId, turnId: value.turnId, summary: answers.join('\n\n') }
    : undefined;
}

export type DispatchReconciliation =
  | { kind: 'finished'; conversationId: string; turnId?: string; summary: string }
  | { kind: 'redispatch'; conversationId: string }
  | { kind: 'unresolvable' };

/**
 * Reconcile a run whose process died in the `dispatching` window (after the
 * checkpoint, around the backend POST). Evidence-based only:
 * - matching user message exists + turn finished → finished (never re-send)
 * - matching user message exists + still processing → wait, then extract
 * - no matching user message + conversation idle → safe to dispatch again
 * - anything else (missing conversation, ambiguous state) → unresolvable;
 *   the run stays interrupted instead of inferring success or duplicating work.
 */
export async function reconcileDispatchingTurn(
  value: DispatchCheckpoint,
  directive: string
): Promise<DispatchReconciliation> {
  const conversation = await readCoreConversation(value.conversationId);
  if (!conversation) return { kind: 'unresolvable' };
  const messages = conversation.messages ?? [];
  const userIndex = messages.findIndex(
    (frame) => frame.position === 'right' && frameText(frame).trim() === directive.trim()
  );
  const processing = conversation.isProcessing === true || conversation.is_processing === true;
  if (userIndex === -1) {
    return processing ? { kind: 'unresolvable' } : { kind: 'redispatch', conversationId: value.conversationId };
  }
  const finished = extractFinishedTurn(conversation, userIndex);
  if (finished) return { kind: 'finished', conversationId: value.conversationId, ...finished };
  if (!processing) return { kind: 'unresolvable' };

  const deadline = Date.now() + RECONCILE_POLL_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    const polled = await readCoreConversation(value.conversationId);
    if (!polled) return { kind: 'unresolvable' };
    const done = extractFinishedTurn(polled, userIndex);
    if (done) return { kind: 'finished', conversationId: value.conversationId, ...done };
    if (!(polled.isProcessing === true || polled.is_processing === true)) return { kind: 'unresolvable' };
  }
  return { kind: 'unresolvable' };
}
