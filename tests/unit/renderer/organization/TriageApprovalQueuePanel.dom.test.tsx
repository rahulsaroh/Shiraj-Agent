/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { TriageApprovalQueueItem, TriageKillSwitchSnapshot } from '@/common/triage';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? _key,
  }),
}));

import { TriageApprovalQueuePanel } from '@/renderer/pages/organization/triage/TriageApprovalQueuePanel';

const SAMPLE_ITEMS: TriageApprovalQueueItem[] = [
  {
    outbox: {
      id: 'outbox_pending_1',
      itemId: 'ev_1',
      accountId: 'gmail:work@example.com',
      channel: 'mail',
      sendChannel: 'official_api',
      recipientId: 'alice@client.com',
      threadId: 'thr_1',
      idempotencyKey: 'idem_1',
      subject: 'Re: Contract',
      draftBody: 'Thanks Alice, looks good!',
      approvedBody: null,
      previewBindingHash: 'hash_pending_1',
      approvedBindingHash: null,
      policyTier: 'needs_approval',
      matchedRuleId: null,
      guardrailChecks: [{ name: 'Official send API enabled', passed: true, detail: 'OK' }],
      status: 'pending_approval',
      humanEdited: false,
      graceUntil: null,
      sendAttempt: 0,
      sideEffectPossible: false,
      nextRetryAt: null,
      externalSentId: null,
      lastError: null,
      approvedBy: null,
      approvedChannel: null,
      approvedAt: null,
      sentAt: null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    },
    event: {
      id: 'ev_1',
      senderName: 'Alice',
      senderHandle: 'alice@client.com',
      subject: 'Contract',
      bodySnippet: 'Please confirm the contract.',
      category: 'needs_reply',
      confidence: 0.95,
      intentTag: 'client_inquiry',
      riskFlags: [],
      receivedAt: Date.now(),
      replyWindowExpiresAt: null,
      deepLinkUrl: null,
    },
    account: {
      id: 'gmail:work@example.com',
      displayName: 'Work Gmail',
      accountHandle: 'work@example.com',
      provider: 'gmail',
      channel: 'mail',
      autonomyMode: 'ask_all',
      ingestionMode: 'official_api',
      enabled: true,
    },
  },
  {
    outbox: {
      id: 'outbox_grace_2',
      itemId: 'ev_2',
      accountId: 'instagram_business:123',
      channel: 'instagram',
      sendChannel: 'official_api',
      recipientId: '@partner',
      threadId: 'thr_2',
      idempotencyKey: 'idem_2',
      subject: null,
      draftBody: 'Thanks for sharing!',
      approvedBody: null,
      previewBindingHash: 'hash_grace_2',
      approvedBindingHash: null,
      policyTier: 'auto_send',
      matchedRuleId: 'rule_1',
      guardrailChecks: [],
      status: 'queued_auto',
      humanEdited: false,
      graceUntil: Date.now() + 45_000,
      sendAttempt: 0,
      sideEffectPossible: false,
      nextRetryAt: null,
      externalSentId: null,
      lastError: null,
      approvedBy: null,
      approvedChannel: null,
      approvedAt: null,
      sentAt: null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    },
    event: null,
    account: {
      id: 'instagram_business:123',
      displayName: 'IG Brand',
      accountHandle: '@brand',
      provider: 'instagram_business',
      channel: 'instagram',
      autonomyMode: 'whitelisted_auto',
      ingestionMode: 'official_api',
      enabled: true,
    },
  },
];

describe('TriageApprovalQueuePanel (Phase 4 UI)', () => {
  const listOutbox = vi.fn();
  const getKillSwitchState = vi.fn();
  const approveOutbox = vi.fn();
  const editAndApproveOutbox = vi.fn();
  const rejectOutbox = vi.fn();
  const cancelOutboxInGrace = vi.fn();
  const setAutoReplyKillSwitch = vi.fn();

  beforeEach(() => {
    const ks: TriageKillSwitchSnapshot = {
      globalPauseAll: false,
      globalPauseReason: null,
      triageAutoReplyPaused: false,
      triageAutoReplyReason: null,
      triageAutoReplyPausedAt: null,
      triageAutoReplyPausedBy: null,
      pausedAccountIds: [],
    };
    listOutbox.mockResolvedValue({ success: true, data: SAMPLE_ITEMS });
    getKillSwitchState.mockResolvedValue({ success: true, data: ks });
    approveOutbox.mockResolvedValue({ success: true, data: { ok: true } });
    editAndApproveOutbox.mockResolvedValue({ success: true, data: { ok: true } });
    rejectOutbox.mockResolvedValue({ success: true, data: { ok: true } });
    cancelOutboxInGrace.mockResolvedValue({ success: true, data: { ok: true } });
    setAutoReplyKillSwitch.mockResolvedValue({
      success: true,
      data: { ...ks, triageAutoReplyPaused: true },
    });

    (window as { electronAPI?: Record<string, unknown> }).electronAPI = {
      triageListOutbox: listOutbox,
      triageGetKillSwitchState: getKillSwitchState,
      triageApproveOutbox: approveOutbox,
      triageEditAndApproveOutbox: editAndApproveOutbox,
      triageRejectOutbox: rejectOutbox,
      triageCancelOutboxInGrace: cancelOutboxInGrace,
      triageSetAutoReplyKillSwitch: setAutoReplyKillSwitch,
      onTriageOutboxChanged: () => () => {},
    };
  });

  it('renders pending + queued_auto items and invokes approve, edit-and-rehash, undo-in-grace, and kill-switch IPC', async () => {
    render(<TriageApprovalQueuePanel compact approvedChannel='life_card' />);

    await waitFor(() => {
      expect(screen.getByTestId('triage-outbox-card-outbox_pending_1')).toBeTruthy();
      expect(screen.getByTestId('triage-outbox-card-outbox_grace_2')).toBeTruthy();
    });

    // Unedited Approve & Send passes previewBindingHash
    fireEvent.click(screen.getByTestId('triage-approve-btn-outbox_pending_1'));
    await waitFor(() => {
      expect(approveOutbox).toHaveBeenCalledWith({
        outboxId: 'outbox_pending_1',
        expectedBindingHash: 'hash_pending_1',
        approvedChannel: 'life_card',
        dispatchNow: true,
      });
    });

    // Edit textarea -> button switches to Save Edit & Send and calls editAndApproveOutbox
    const textarea = screen.getByTestId('triage-draft-input-outbox_pending_1');
    fireEvent.change(textarea, { target: { value: 'Updated contract confirmation!' } });
    fireEvent.click(screen.getByTestId('triage-approve-btn-outbox_pending_1'));
    await waitFor(() => {
      expect(editAndApproveOutbox).toHaveBeenCalledWith({
        outboxId: 'outbox_pending_1',
        editedBody: 'Updated contract confirmation!',
        approvedChannel: 'life_card',
        dispatchNow: true,
      });
    });

    // Undo in grace calls cancelOutboxInGrace
    fireEvent.click(screen.getByTestId('triage-undo-grace-btn-outbox_grace_2'));
    await waitFor(() => {
      expect(cancelOutboxInGrace).toHaveBeenCalledWith('outbox_grace_2');
    });

    // Reject calls rejectOutbox
    fireEvent.click(screen.getByTestId('triage-reject-btn-outbox_pending_1'));
    await waitFor(() => {
      expect(rejectOutbox).toHaveBeenCalledWith({
        outboxId: 'outbox_pending_1',
        reason: 'Rejected from approval queue',
      });
    });

    // Toggle L2 kill switch
    fireEvent.click(screen.getByTestId('triage-l2-kill-switch'));
    await waitFor(() => {
      expect(setAutoReplyKillSwitch).toHaveBeenCalledWith({
        paused: true,
        reason: 'Paused from Triage Approval Queue',
        actor: 'user',
      });
    });
  });
});
