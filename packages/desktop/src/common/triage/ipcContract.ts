/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  AccountAutonomyMode,
  EcoConnectedAccount,
  EcoInboxEvent,
  TriageAuditRecord,
  TriageChannel,
  TriageOutboxStatus,
  TriagePolicyRule,
  TriageReplyOutbox,
} from './types';

export const TRIAGE_CHANNELS = {
  LIST_OUTBOX: 'triage:listOutbox',
  DRAFT_REPLY: 'triage:draftReply',
  APPROVE_OUTBOX: 'triage:approveOutbox',
  EDIT_AND_APPROVE_OUTBOX: 'triage:editAndApproveOutbox',
  REJECT_OUTBOX: 'triage:rejectOutbox',
  CANCEL_OUTBOX_IN_GRACE: 'triage:cancelOutboxInGrace',
  DISPATCH_OUTBOX: 'triage:dispatchOutbox',
  GET_KILL_SWITCH_STATE: 'triage:getKillSwitchState',
  SET_AUTOREPLY_KILL_SWITCH: 'triage:setAutoReplyKillSwitch',
  SET_ACCOUNT_AUTONOMY: 'triage:setAccountAutonomy',
  LIST_POLICY_RULES: 'triage:listPolicyRules',
  UPSERT_POLICY_RULE: 'triage:upsertPolicyRule',
  LIST_AUDIT_LOG: 'triage:listAuditLog',
  CREATE_BROWSER_APPROVAL: 'triage:createBrowserApproval',
  // Main -> Renderer push event
  OUTBOX_CHANGED: 'triage:outboxChanged',
} as const;

export type TriageIpcResult<T> =
  | { success: true; data: T; error?: string }
  | { success: false; error: string; data?: T };

export type TriageKillSwitchSnapshot = {
  /** L1: Global organization automation pause (`PAUSE_ALL_STATE_KEY`). */
  globalPauseAll: boolean;
  globalPauseReason: string | null;
  /** L2: Triage auto-reply kill switch (`aionui:triage-autoreply-kill-switch`). */
  triageAutoReplyPaused: boolean;
  triageAutoReplyReason: string | null;
  triageAutoReplyPausedAt: number | null;
  triageAutoReplyPausedBy: string | null;
  /** L3: Per-account read-only / muted summary. */
  pausedAccountIds: string[];
};

export type TriageApprovalQueueItem = {
  outbox: TriageReplyOutbox;
  event: Pick<
    EcoInboxEvent,
    | 'id'
    | 'senderName'
    | 'senderHandle'
    | 'subject'
    | 'bodySnippet'
    | 'category'
    | 'confidence'
    | 'intentTag'
    | 'riskFlags'
    | 'receivedAt'
    | 'replyWindowExpiresAt'
    | 'deepLinkUrl'
  > | null;
  account: Pick<
    EcoConnectedAccount,
    'id' | 'displayName' | 'accountHandle' | 'provider' | 'channel' | 'autonomyMode' | 'ingestionMode' | 'enabled'
  > | null;
};

export type TriageDraftRequest = {
  eventId: string;
  customDraftBody?: string;
  customSubject?: string;
  replyKind?: string;
};

export type TriageApproveRequest = {
  outboxId: string;
  expectedBindingHash?: string;
  approvedChannel?: 'desktop_ui' | 'life_card' | 'mobile_pwa' | 'telegram';
  dispatchNow?: boolean;
};

export type TriageEditAndApproveRequest = {
  outboxId: string;
  editedBody: string;
  editedSubject?: string | null;
  approvedChannel?: 'desktop_ui' | 'life_card' | 'mobile_pwa' | 'telegram';
  dispatchNow?: boolean;
};

export type TriageRejectRequest = {
  outboxId: string;
  reason?: string;
};

export type TriageCreateBrowserApprovalRequest = {
  accountId: string;
  provider: 'whatsapp' | 'instagram' | 'facebook' | 'messenger';
  intendedRecipient: string;
  contactId?: string;
  text: string;
  itemId?: string;
  approvedChannel?: 'desktop_ui' | 'life_card';
};

export type TriageCreateBrowserApprovalResult = {
  outboxId: string;
  approvalId: string;
  previewBindingHash: string;
  status: TriageOutboxStatus;
};

export type TriageDispatchResult = {
  ok: boolean;
  outboxId: string;
  status: TriageOutboxStatus;
  externalSentId?: string | null;
  reason?: string;
  autoTripped?: boolean;
};

export type TriageListOutboxFilter = {
  accountId?: string;
  status?: TriageOutboxStatus;
  statuses?: TriageOutboxStatus[];
  limit?: number;
};

export type TriageSetAutoReplyKillSwitchInput = {
  paused: boolean;
  reason?: string;
  actor?: string;
};

export type TriageSetAccountAutonomyInput = {
  accountId: string;
  autonomyMode?: AccountAutonomyMode;
  enabled?: boolean;
  reason?: string;
};

export type TriageListAuditFilter = {
  accountId?: string;
  outboxId?: string;
  limit?: number;
};

export type TriagePolicyRuleFilter = {
  accountId?: string;
  channel?: TriageChannel;
  enabledOnly?: boolean;
};

export type TriageOutboxChangedPayload = {
  outboxId?: string;
  reason: string;
  timestamp: number;
};

export type TriageUpsertPolicyRuleInput = Omit<
  TriagePolicyRule,
  'id' | 'triageClass' | 'consecutiveRejections' | 'createdAt' | 'updatedAt'
> & {
  id?: string;
  triageClass?: TriagePolicyRule['triageClass'];
};

export type TriageAuditListResult = TriageAuditRecord[];
