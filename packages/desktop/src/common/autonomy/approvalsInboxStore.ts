/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import i18n from 'i18next';
import { useCallback, useEffect, useState } from 'react';
import { ipcBridge } from '@/common';
import type { IConfirmation } from '@/common/chat/chatLib';
import { headlessGateManager } from './headlessGateManager';
import { addRememberedRule } from './rulesStore';
import { recordAuditLog } from './auditLogStore';
import type { AuditChannel, HeadlessGateItem } from './types';

export interface PublishPreviewData {
  platform: string;
  thumbnailUrl?: string;
  videoUrl?: string;
  title: string;
  description?: string;
  contentHash?: string;
}

export interface InboxApprovalItem {
  id: string; // unique ID
  callId: string; // IConfirmation call_id
  conversationId: string;
  msgId?: string;
  teamId?: string;
  teamName?: string;
  projectId?: string;
  projectName?: string;
  agentName?: string;
  agentAvatar?: string;
  title: string;
  description?: string;
  command?: string;
  diffPreview?: string;
  action?: string;
  commandType?: string;
  options: Array<{ label: string; value: string }>;
  isHeadless?: boolean;
  jobId?: string;
  publishPreview?: PublishPreviewData;
  createdAt: number;
  expiresAt?: number;
  orgRunId?: string;
}

type Listener = () => void;
const listeners = new Set<Listener>();

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

const STORAGE_KEY = 'aionui:approvals-inbox';
const inMemoryItems: Map<string, InboxApprovalItem> = new Map();

export function loadInboxItems(): InboxApprovalItem[] {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const arr = JSON.parse(raw) as InboxApprovalItem[];
        for (const [id, item] of inMemoryItems) {
          if (!item.orgRunId) inMemoryItems.delete(id);
        }
        for (const item of arr) {
          if (!item.orgRunId) inMemoryItems.set(item.id, item);
        }
      }
    }
  } catch (e) {
    console.warn('[approvalsInboxStore] Failed to read from localStorage:', e);
  }
  return Array.from(inMemoryItems.values());
}

export function saveInboxItems(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      const arr = Array.from(inMemoryItems.values()).filter((item) => !item.orgRunId);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(arr));
    }
  } catch (e) {
    console.warn('[approvalsInboxStore] Failed to write to localStorage:', e);
  }
  notify();
}

export function addInboxItem(item: InboxApprovalItem): void {
  inMemoryItems.set(item.id, item);
  saveInboxItems();
}

export function removeInboxItem(idOrCallId: string): void {
  let removed = false;
  if (inMemoryItems.has(idOrCallId)) {
    inMemoryItems.delete(idOrCallId);
    removed = true;
  } else {
    for (const [id, item] of inMemoryItems.entries()) {
      if (item.callId === idOrCallId || item.id === idOrCallId) {
        inMemoryItems.delete(id);
        removed = true;
        break;
      }
    }
  }
  if (removed) {
    saveInboxItems();
  }
}

export function clearInboxItems(): void {
  inMemoryItems.clear();
  saveInboxItems();
}

export function fromConfirmation(
  conversationId: string,
  conf: IConfirmation,
  extra?: { teamId?: string; teamName?: string; projectId?: string; projectName?: string; agentName?: string }
): InboxApprovalItem {
  const options = Array.isArray(conf.options)
    ? conf.options.map((o) => ({ label: o?.label || String(o?.value || ''), value: String(o?.value || '') }))
    : [
        { label: 'Allow', value: 'proceed_once' },
        { label: 'Always Allow', value: 'proceed_always' },
        { label: 'Deny', value: 'cancel' },
      ];

  return {
    id: `conf_${conversationId}_${conf.call_id || conf.id}`,
    callId: conf.call_id || conf.id,
    conversationId,
    teamId: extra?.teamId,
    teamName: extra?.teamName,
    projectId: extra?.projectId,
    projectName: extra?.projectName,
    agentName: extra?.agentName,
    title: conf.title || conf.description || 'Permission Request',
    description: conf.description,
    command: conf.command_type || conf.action,
    action: conf.action,
    commandType: conf.command_type,
    options,
    isHeadless: false,
    createdAt: Date.now(),
  };
}

export function fromHeadlessGate(gate: HeadlessGateItem): InboxApprovalItem {
  return {
    id: gate.id,
    callId: gate.callId,
    conversationId: gate.conversationId,
    teamId: gate.teamId,
    teamName: gate.teamId ? `Team ${gate.teamId}` : undefined,
    projectId: gate.projectId,
    agentName: gate.agentName || 'Headless Agent',
    title: gate.actionTitle || 'Headless Action Confirmation',
    description: gate.actionDescription,
    command: gate.commandPreview,
    diffPreview: gate.diffPreview,
    commandType: gate.commandType,
    options: [
      { label: 'Approve', value: 'proceed_once' },
      { label: 'Deny', value: 'cancel' },
    ],
    isHeadless: true,
    jobId: gate.jobId,
    createdAt: gate.createdAt,
    expiresAt: gate.expiresAt,
  };
}

async function decideOrgInboxItem(item: InboxApprovalItem, allowed: boolean, channel: AuditChannel): Promise<void> {
  const pending = inMemoryItems.get(item.id);
  if (!pending?.orgRunId) throw new Error('Org approval is no longer pending');
  const optionId = allowed ? pending.options.find(({ value }) => value !== 'cancel')?.value : undefined;
  if (allowed && !optionId) throw new Error('Org request has no one-time allow option');
  // Always pass an explicit allow option; the broker's default may be allow_always.
  const result = await ipcBridge.org.decideDirectivePermission({ requestId: pending.id, allowed, optionId, channel });
  if (result?.ok !== true) throw new Error('Main did not accept the org approval decision');
  recordAuditLog({
    confirmationId: pending.callId,
    conversationId: pending.conversationId,
    action: pending.title,
    actionType: pending.action,
    decision: allowed ? 'approved' : 'denied',
    decisionBy: 'user',
    channel,
  });
  removeInboxItem(pending.id);
}

/**
 * Approve a single item.
 */
export async function approveInboxItem(item: InboxApprovalItem, channel: AuditChannel = 'inbox'): Promise<void> {
  if (item.orgRunId) return decideOrgInboxItem(item, true, channel);
  // 1. Call backend IConfirmation endpoint
  await ipcBridge.conversation.confirmation.confirm.invoke({
    conversation_id: item.conversationId,
    call_id: item.callId,
    msg_id: item.msgId || '',
    data: { value: 'proceed_once' },
    always_allow: false,
  });

  // 2. Unblock headless gate if headless
  if (item.isHeadless) {
    headlessGateManager.approveGate(item.id, { channel, resolvedBy: 'user' });
  }

  // 3. Record audit log
  recordAuditLog({
    confirmationId: item.callId,
    conversationId: item.conversationId,
    projectId: item.projectId,
    teamId: item.teamId,
    action: item.title,
    actionType: item.action || item.commandType,
    decision: 'approved',
    decisionBy: 'user',
    channel,
    details: item.command || item.description,
  });

  // 4. Remove from inbox
  removeInboxItem(item.id);
}

/**
 * Deny a single item.
 */
export async function denyInboxItem(item: InboxApprovalItem, channel: AuditChannel = 'inbox'): Promise<void> {
  if (item.orgRunId) return decideOrgInboxItem(item, false, channel);
  await ipcBridge.conversation.confirmation.confirm.invoke({
    conversation_id: item.conversationId,
    call_id: item.callId,
    msg_id: item.msgId || '',
    data: { value: 'cancel' },
    always_allow: false,
  });

  if (item.isHeadless) {
    headlessGateManager.denyGate(item.id, { channel, resolvedBy: 'user' });
  }

  recordAuditLog({
    confirmationId: item.callId,
    conversationId: item.conversationId,
    projectId: item.projectId,
    teamId: item.teamId,
    action: item.title,
    actionType: item.action || item.commandType,
    decision: 'denied',
    decisionBy: 'user',
    channel,
    details: item.command || item.description,
  });

  removeInboxItem(item.id);
}

/**
 * Approve Always: saves remembered rule and approves.
 */
export async function approveAlwaysInboxItem(item: InboxApprovalItem, channel: AuditChannel = 'inbox'): Promise<void> {
  if (item.orgRunId) throw new Error('Org inbox approvals are one-time only');
  await ipcBridge.conversation.confirmation.confirm.invoke({
    conversation_id: item.conversationId,
    call_id: item.callId,
    msg_id: item.msgId || '',
    data: { value: 'proceed_always' },
    always_allow: true,
  });

  const projectId = item.projectId || 'default';
  const pattern = item.command || item.action || '*';
  addRememberedRule({
    projectId,
    tool: item.action || item.commandType || 'action',
    pattern,
    actionType: item.action,
  });

  if (item.isHeadless) {
    headlessGateManager.approveGate(item.id, { channel, resolvedBy: 'user' });
  }

  recordAuditLog({
    confirmationId: item.callId,
    conversationId: item.conversationId,
    projectId: item.projectId,
    teamId: item.teamId,
    action: item.title,
    actionType: item.action || item.commandType,
    decision: 'approved',
    decisionBy: 'user',
    channel,
    details: `Approve Always (rule saved for project ${projectId}: ${pattern})`,
  });

  removeInboxItem(item.id);
}

/**
 * Batch approve multiple items.
 */
export async function batchApproveItems(items: InboxApprovalItem[], channel: AuditChannel = 'inbox'): Promise<void> {
  for (const item of items) {
    await approveInboxItem(item, channel);
  }
}

/**
 * Batch deny multiple items.
 */
export async function batchDenyItems(items: InboxApprovalItem[], channel: AuditChannel = 'inbox'): Promise<void> {
  for (const item of items) {
    await denyInboxItem(item, channel);
  }
}

function removeMatchingItems(matches: (item: InboxApprovalItem) => boolean): void {
  let removed = false;
  for (const [id, item] of inMemoryItems) {
    if (matches(item)) removed = inMemoryItems.delete(id) || removed;
  }
  if (removed) saveInboxItems();
}

function isNonemptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function getAllowOnce(options: unknown[]): string | undefined {
  if (options.length === 0) return 'proceed_once';
  for (const option of options) {
    if (!option || typeof option !== 'object') continue;
    const { kind, option_id, value } = option as Record<string, unknown>;
    const id = option_id ?? value;
    if (
      isNonemptyString(id) &&
      id !== 'allow_always' &&
      id !== 'proceed_always' &&
      (kind === 'allow_once' || (kind === undefined && (id === 'allow_once' || id === 'proceed_once')))
    ) {
      return id;
    }
  }
  return undefined;
}

function onOrgEvent({ type, payload }: { type: string; payload?: Record<string, unknown> }): void {
  if (!payload) return;
  const { runId, requestId, conversationId, callId, msgId, description, toolName, agentName, options, timestamp } =
    payload;
  if (!isNonemptyString(runId)) return;
  if (type === 'org.approvalRequested') {
    if (
      !isNonemptyString(requestId) ||
      !isNonemptyString(conversationId) ||
      !isNonemptyString(callId) ||
      !isNonemptyString(description) ||
      !Array.isArray(options) ||
      typeof timestamp !== 'number' ||
      !Number.isFinite(timestamp) ||
      inMemoryItems.has(requestId)
    )
      return;
    const allowOnce = getAllowOnce(options);
    addInboxItem({
      id: requestId,
      orgRunId: runId,
      callId,
      conversationId,
      msgId: typeof msgId === 'string' ? msgId : undefined,
      title: description,
      action: typeof toolName === 'string' ? toolName : undefined,
      agentName: typeof agentName === 'string' ? agentName : undefined,
      options: [
        ...(allowOnce ? [{ label: i18n.t('approvals:approve'), value: allowOnce }] : []),
        { label: i18n.t('approvals:deny'), value: 'cancel' },
      ],
      createdAt: timestamp,
    });
  } else if (
    // The broker returns to waitingForModel after confirmation, denial, or timeout.
    (type === 'org.directiveActivity' && payload.phase === 'waitingForModel') ||
    (type === 'org.runProgress' &&
      ['completed', 'failed', 'cancelled', 'interrupted'].some((status) => status === payload.status))
  ) {
    removeMatchingItems((item) => item.orgRunId === runId);
  }
}

let stopListening: (() => void) | undefined;

function startInboxListeners(): () => void {
  // Listen to headless gate manager events
  const onGateParked = (gate: HeadlessGateItem) => {
    addInboxItem(fromHeadlessGate(gate));
  };
  const onGateResolved = ({ item }: { item: HeadlessGateItem }) => {
    removeInboxItem(item.id);
  };
  const onGateExpired = (item: HeadlessGateItem) => {
    removeInboxItem(item.id);
  };

  headlessGateManager.on('gate:parked', onGateParked);
  headlessGateManager.on('gate:resolved', onGateResolved);
  headlessGateManager.on('gate:expired', onGateExpired);

  // Listen to IPC confirmation removals
  let offIpc: (() => void) | undefined;
  try {
    offIpc = ipcBridge.conversation.confirmation.remove.on((data) => {
      removeMatchingItems(
        (item) => item.conversationId === data.conversation_id && (item.id === data.id || item.callId === data.id)
      );
    });
  } catch {
    // IPC not available in tests or web-only mode
  }
  const offOrg = ipcBridge.org?.onOrgEvent?.(onOrgEvent);
  return () => {
    headlessGateManager.off('gate:parked', onGateParked);
    headlessGateManager.off('gate:resolved', onGateResolved);
    headlessGateManager.off('gate:expired', onGateExpired);
    offIpc?.();
    offOrg?.();
  };
}

/**
 * React hook to access and manage the Approvals Inbox.
 */
export function useApprovalsInbox(): {
  items: InboxApprovalItem[];
  pendingCount: number;
  approve: (item: InboxApprovalItem, channel?: AuditChannel) => Promise<void>;
  deny: (item: InboxApprovalItem, channel?: AuditChannel) => Promise<void>;
  approveAlways: (item: InboxApprovalItem, channel?: AuditChannel) => Promise<void>;
  batchApprove: (items: InboxApprovalItem[], channel?: AuditChannel) => Promise<void>;
  batchDeny: (items: InboxApprovalItem[], channel?: AuditChannel) => Promise<void>;
  addItem: (item: InboxApprovalItem) => void;
  removeItem: (idOrCallId: string) => void;
} {
  const [items, setItems] = useState<InboxApprovalItem[]>(() => loadInboxItems());

  useEffect(() => {
    const handleUpdate = () => setItems(loadInboxItems());
    listeners.add(handleUpdate);
    stopListening ??= startInboxListeners();
    handleUpdate();
    return () => {
      listeners.delete(handleUpdate);
      if (listeners.size === 0) {
        stopListening?.();
        stopListening = undefined;
        // Main does not replay pending requests after we stop observing their lifecycle.
        removeMatchingItems((item) => Boolean(item.orgRunId));
      }
    };
  }, []);

  const approve = useCallback(async (item: InboxApprovalItem, channel?: AuditChannel) => {
    await approveInboxItem(item, channel);
  }, []);

  const deny = useCallback(async (item: InboxApprovalItem, channel?: AuditChannel) => {
    await denyInboxItem(item, channel);
  }, []);

  const approveAlways = useCallback(async (item: InboxApprovalItem, channel?: AuditChannel) => {
    await approveAlwaysInboxItem(item, channel);
  }, []);

  const batchApprove = useCallback(async (selectedItems: InboxApprovalItem[], channel?: AuditChannel) => {
    await batchApproveItems(selectedItems, channel);
  }, []);

  const batchDeny = useCallback(async (selectedItems: InboxApprovalItem[], channel?: AuditChannel) => {
    await batchDenyItems(selectedItems, channel);
  }, []);

  return {
    items,
    pendingCount: items.length,
    approve,
    deny,
    approveAlways,
    batchApprove,
    batchDeny,
    addItem: addInboxItem,
    removeItem: removeInboxItem,
  };
}
