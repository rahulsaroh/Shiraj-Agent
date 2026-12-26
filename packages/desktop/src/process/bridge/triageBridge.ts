/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { BrowserWindow, ipcMain } from 'electron';
import {
  TRIAGE_CHANNELS,
  type TriageApprovalQueueItem,
  type TriageApproveRequest,
  type TriageCreateBrowserApprovalRequest,
  type TriageDraftRequest,
  type TriageEditAndApproveRequest,
  type TriageIpcResult,
  type TriageListAuditFilter,
  type TriageListOutboxFilter,
  type TriageOutboxChangedPayload,
  type TriagePolicyRuleFilter,
  type TriageRejectRequest,
  type TriageSetAccountAutonomyInput,
  type TriageSetAutoReplyKillSwitchInput,
  type TriageUpsertPolicyRuleInput,
} from '@/common/triage';
import { createLogger } from '@/common/utils/logger';
import { getSocialBrowserManager } from '../services/socialBrowser';
import {
  triageAuditService,
  triageDraftService,
  triageKillSwitchService,
  triageRepository,
  triageSendService,
  type TriageAuditService,
  type TriageDraftService,
  type TriageKillSwitchService,
  type TriageRepository,
  type TriageSendService,
} from '../services/triage';

const logger = createLogger('triageBridge');

function ok<T>(data: T): TriageIpcResult<T> {
  return { success: true, data };
}

function fail(err: unknown): TriageIpcResult<never> {
  return {
    success: false,
    error: err instanceof Error ? err.message : String(err),
  };
}

function broadcastOutboxChanged(payload: TriageOutboxChangedPayload): void {
  try {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
        win.webContents.send(TRIAGE_CHANNELS.OUTBOX_CHANGED, payload);
      }
    }
  } catch (err) {
    logger.warn('[triageBridge] Failed to broadcast outboxChanged:', err);
  }
}

export type TriageBridgeDeps = {
  repo?: TriageRepository;
  audit?: TriageAuditService;
  killSwitches?: TriageKillSwitchService;
  draftService?: TriageDraftService;
  sendService?: TriageSendService;
  isPartitionWebContents?: (webContentsId: number) => boolean;
};

let registered = false;

/**
 * Register main-process IPC handlers for Phase 4 Triage approval queue, drafting,
 * kill switches, policy rules, audit log, and unified Social Browser approvals.
 * Zero credentials/tokens ever cross IPC.
 */
export function registerTriageBridge(deps?: TriageBridgeDeps): void {
  if (registered && !deps) return;
  registered = true;

  const repo = deps?.repo ?? triageRepository;
  const audit = deps?.audit ?? triageAuditService;
  const killSwitches = deps?.killSwitches ?? triageKillSwitchService;
  const draftService = deps?.draftService ?? triageDraftService;
  const sendService = deps?.sendService ?? triageSendService;
  const isPartitionWc =
    deps?.isPartitionWebContents ??
    ((webContentsId: number) => {
      try {
        return getSocialBrowserManager().isPartitionWebContents(webContentsId);
      } catch {
        return false;
      }
    });

  // Wire bidirectional unified kill-switch sync with Social Browser when running with default singletons
  if (!deps) {
    try {
      const socialMgr = getSocialBrowserManager();
      let syncingGlobalPause = false;
      killSwitches.setSocialBrowserSyncHook({
        getGlobalPaused: () => socialMgr.getState().settings.globalPaused,
        setGlobalPaused: (paused) => {
          if (syncingGlobalPause) return;
          if (socialMgr.getState().settings.globalPaused !== paused) {
            syncingGlobalPause = true;
            try {
              socialMgr.updateSettings({ globalPaused: paused });
            } finally {
              syncingGlobalPause = false;
            }
          }
        },
        setAccountKillSwitch: async (accountId, active, reason) => {
          await socialMgr.setAccountSendKillSwitch({ accountId, active, reason });
        },
      });
      socialMgr.setEventHooks({
        checkExternalKillSwitch: ({ accountId, isAutoSend }) =>
          killSwitches.checkOutboundAllowed({ accountId, isAutoSend }),
        onGlobalPausedChanged: async (paused) => {
          if (syncingGlobalPause) return;
          syncingGlobalPause = true;
          try {
            await killSwitches.setGlobalPauseAll(paused, {
              reason: paused ? 'Paused from Social Browser global pause' : 'Resumed from Social Browser',
              actor: 'social_browser',
            });
            broadcastOutboxChanged({ reason: 'kill_switch_toggled', timestamp: Date.now() });
          } finally {
            syncingGlobalPause = false;
          }
        },
      });
    } catch (err) {
      logger.warn('[triageBridge] Deferred Social Browser kill-switch sync wiring:', err);
    }

    // Startup crash recovery: transition any orphaned `sending` records to `unknown` (never blind-retry)
    void sendService.recoverStuckSendingRecords().catch((err) => {
      logger.warn('[triageBridge] Startup recoverStuckSendingRecords failed:', err);
    });
  }

  const safeHandle = (channel: string, handler: (...args: unknown[]) => Promise<unknown> | unknown): void => {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async (event, ...args: unknown[]) => {
      try {
        if (typeof event.sender?.id === 'number' && isPartitionWc(event.sender.id)) {
          return fail('Social partition webContents cannot invoke triage control channels.');
        }
        return await handler(...args);
      } catch (err) {
        return fail(err);
      }
    });
  };

  safeHandle(TRIAGE_CHANNELS.LIST_OUTBOX, async (rawFilter) => {
    const filter = (rawFilter ?? {}) as TriageListOutboxFilter;
    const limit = Math.max(1, Math.min(200, filter.limit ?? 100));
    const allRows = await repo.listReplyOutbox({
      accountId: filter.accountId,
      status: filter.status,
      limit,
    });
    const filtered =
      Array.isArray(filter.statuses) && filter.statuses.length > 0
        ? allRows.filter((r) => filter.statuses!.includes(r.status))
        : allRows;

    const accounts = await repo.listConnectedAccounts();
    const acctMap = new Map(accounts.map((a) => [a.id, a]));
    const items: TriageApprovalQueueItem[] = await Promise.all(
      filtered.map(async (outbox) => {
        const ev = await repo.getInboxEvent(outbox.itemId).catch((): null => null);
        const acct = acctMap.get(outbox.accountId) ?? null;
        return {
          outbox,
          event: ev
            ? {
                id: ev.id,
                senderName: ev.senderName,
                senderHandle: ev.senderHandle,
                subject: ev.subject,
                bodySnippet: ev.bodySnippet,
                category: ev.category,
                confidence: ev.confidence,
                intentTag: ev.intentTag,
                riskFlags: ev.riskFlags,
                receivedAt: ev.receivedAt,
                replyWindowExpiresAt: ev.replyWindowExpiresAt,
                deepLinkUrl: ev.deepLinkUrl,
              }
            : null,
          account: acct
            ? {
                id: acct.id,
                displayName: acct.displayName,
                accountHandle: acct.accountHandle,
                provider: acct.provider,
                channel: acct.channel,
                autonomyMode: acct.autonomyMode,
                ingestionMode: acct.ingestionMode,
                enabled: acct.enabled,
              }
            : null,
        };
      })
    );
    return ok(items);
  });

  safeHandle(TRIAGE_CHANNELS.DRAFT_REPLY, async (rawReq) => {
    const req = (rawReq ?? {}) as TriageDraftRequest;
    if (!req.eventId?.trim()) return fail('eventId is required.');
    const res = await draftService.draftReplyForEvent({
      eventId: req.eventId.trim(),
      customDraftBody: req.customDraftBody,
      customSubject: req.customSubject,
      replyKind: req.replyKind,
    });
    broadcastOutboxChanged({ outboxId: res.outbox.id, reason: 'draft_created', timestamp: Date.now() });
    return ok(res);
  });

  safeHandle(TRIAGE_CHANNELS.APPROVE_OUTBOX, async (rawReq) => {
    const req = (rawReq ?? {}) as TriageApproveRequest;
    if (!req.outboxId?.trim()) return fail('outboxId is required.');
    const res = await sendService.approveOutbox({
      outboxId: req.outboxId.trim(),
      expectedBindingHash: req.expectedBindingHash,
      approvedBy: 'user',
      approvedChannel: req.approvedChannel ?? 'desktop_ui',
      dispatchNow: req.dispatchNow !== false,
    });
    broadcastOutboxChanged({ outboxId: req.outboxId.trim(), reason: 'approved', timestamp: Date.now() });
    return res.ok ? ok(res) : fail(res.error ?? res.dispatchResult?.reason ?? 'Approval failed.');
  });

  safeHandle(TRIAGE_CHANNELS.EDIT_AND_APPROVE_OUTBOX, async (rawReq) => {
    const req = (rawReq ?? {}) as TriageEditAndApproveRequest;
    if (!req.outboxId?.trim()) return fail('outboxId is required.');
    const res = await sendService.editAndApproveOutbox({
      outboxId: req.outboxId.trim(),
      editedBody: String(req.editedBody ?? ''),
      editedSubject: req.editedSubject,
      approvedBy: 'user',
      approvedChannel: req.approvedChannel ?? 'desktop_ui',
      dispatchNow: req.dispatchNow !== false,
    });
    broadcastOutboxChanged({ outboxId: req.outboxId.trim(), reason: 'edited_and_approved', timestamp: Date.now() });
    return res.ok ? ok(res) : fail(res.error ?? res.dispatchResult?.reason ?? 'Edit and approve failed.');
  });

  safeHandle(TRIAGE_CHANNELS.REJECT_OUTBOX, async (rawReq) => {
    const req = (rawReq ?? {}) as TriageRejectRequest;
    if (!req.outboxId?.trim()) return fail('outboxId is required.');
    const res = await sendService.rejectOutbox({
      outboxId: req.outboxId.trim(),
      reason: req.reason,
      actor: 'user',
    });
    broadcastOutboxChanged({ outboxId: req.outboxId.trim(), reason: 'rejected', timestamp: Date.now() });
    return res.ok ? ok(res) : fail(res.error ?? 'Reject failed.');
  });

  safeHandle(TRIAGE_CHANNELS.CANCEL_OUTBOX_IN_GRACE, async (rawOutboxId) => {
    const outboxId = String(rawOutboxId ?? '').trim();
    if (!outboxId) return fail('outboxId is required.');
    const res = await sendService.cancelOutboxInGrace({ outboxId, actor: 'user' });
    broadcastOutboxChanged({ outboxId, reason: 'cancelled_in_grace', timestamp: Date.now() });
    return res.ok ? ok(res) : fail(res.error ?? 'Cancel in grace failed.');
  });

  safeHandle(TRIAGE_CHANNELS.DISPATCH_OUTBOX, async (rawOutboxId) => {
    const outboxId = String(rawOutboxId ?? '').trim();
    if (!outboxId) return fail('outboxId is required.');
    const res = await sendService.dispatchOutbox(outboxId);
    broadcastOutboxChanged({ outboxId, reason: 'dispatched', timestamp: Date.now() });
    return ok(res);
  });

  safeHandle(TRIAGE_CHANNELS.GET_KILL_SWITCH_STATE, async () => {
    return ok(await killSwitches.getSnapshot());
  });

  safeHandle(TRIAGE_CHANNELS.SET_AUTOREPLY_KILL_SWITCH, async (rawInput) => {
    const input = (rawInput ?? {}) as TriageSetAutoReplyKillSwitchInput;
    if (typeof input.paused !== 'boolean') return fail('INVALID_PAUSED_FLAG');
    const res = await killSwitches.setAutoReplyKillSwitch({
      paused: input.paused,
      reason: input.reason,
      actor: 'user',
    });
    broadcastOutboxChanged({ reason: 'kill_switch_toggled', timestamp: Date.now() });
    return ok(res.snapshot);
  });

  safeHandle(TRIAGE_CHANNELS.SET_ACCOUNT_AUTONOMY, async (rawInput) => {
    const input = (rawInput ?? {}) as TriageSetAccountAutonomyInput;
    if (!input.accountId?.trim()) return fail('accountId is required.');
    const res = await killSwitches.setAccountAutonomy({
      accountId: input.accountId.trim(),
      autonomyMode: input.autonomyMode,
      enabled: input.enabled,
      reason: input.reason,
      actor: 'user',
    });
    if (!res.ok) return fail(res.error ?? 'Failed to update account autonomy.');
    broadcastOutboxChanged({ reason: 'account_autonomy_changed', timestamp: Date.now() });
    return ok(await killSwitches.getSnapshot());
  });

  safeHandle(TRIAGE_CHANNELS.LIST_POLICY_RULES, async (rawFilter) => {
    const filter = (rawFilter ?? {}) as TriagePolicyRuleFilter;
    return ok(await repo.listPolicyRules(filter));
  });

  safeHandle(TRIAGE_CHANNELS.UPSERT_POLICY_RULE, async (rawInput) => {
    const input = (rawInput ?? {}) as TriageUpsertPolicyRuleInput;
    const rule = await repo.upsertPolicyRule(input);
    await audit.appendEvent({
      eventType: 'whitelist_rule_changed',
      accountId: rule.accountId,
      actor: 'user',
      decision: rule.enabled ? `rule_enabled:${rule.ruleKind}` : `rule_disabled:${rule.ruleKind}`,
      meta: { ruleId: rule.id, ruleKind: rule.ruleKind, channel: rule.channel },
    });
    return ok(rule);
  });

  safeHandle(TRIAGE_CHANNELS.LIST_AUDIT_LOG, async (rawFilter) => {
    const filter = (rawFilter ?? {}) as TriageListAuditFilter;
    return ok(await audit.listEvents(filter));
  });

  safeHandle(TRIAGE_CHANNELS.CREATE_BROWSER_APPROVAL, async (rawReq) => {
    const req = (rawReq ?? {}) as TriageCreateBrowserApprovalRequest;
    const res = await draftService.createManualBrowserApproval(req);
    broadcastOutboxChanged({ outboxId: res.outboxId, reason: 'browser_approval_created', timestamp: Date.now() });
    return ok(res);
  });
}
