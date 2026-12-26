/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TRIAGE_CHANNELS } from '@/common/triage';
import { validateRemoteTriageApproval } from '@/common/autonomy/remoteApprovalValidator';
import { createInMemoryTestDb } from '../../pipeline/testDbHelper';
import { TriageAuditService } from '@process/services/triage/triageAuditService';
import { TriageDraftService } from '@process/services/triage/triageDraftService';
import { TriageKillSwitchService } from '@process/services/triage/triageKillSwitchService';
import { TriageRepository } from '@process/services/triage/triageRepository';
import { TriageSendService } from '@process/services/triage/triageSendService';
import { executeTriageTelegramCommand } from '@process/services/org/orgTelegramService';

const registeredHandlers = new Map<
  string,
  (event: { sender?: { id?: number } }, ...args: unknown[]) => Promise<unknown>
>();

vi.mock('electron', () => ({
  ipcMain: {
    removeHandler: (channel: string) => {
      registeredHandlers.delete(channel);
    },
    handle: (channel: string, fn: (event: { sender?: { id?: number } }, ...args: unknown[]) => Promise<unknown>) => {
      registeredHandlers.set(channel, fn);
    },
  },
  BrowserWindow: {
    getAllWindows: () => [],
  },
}));

import { registerTriageBridge } from '@process/bridge/triageBridge';

describe('Phase 4 — triageBridge IPC, Remote Approval Validator & Telegram /triage', () => {
  beforeEach(() => {
    registeredHandlers.clear();
  });

  function setupAll() {
    const db = createInMemoryTestDb();
    const repo = new TriageRepository(db);
    const audit = new TriageAuditService({ repo });
    const killSwitches = new TriageKillSwitchService({ repo, audit, driver: db });
    const draftService = new TriageDraftService({ repo, audit, killSwitches, driver: db });
    const sent: string[] = [];
    const sendService = new TriageSendService({
      repo,
      audit,
      killSwitches,
      transport: async (p) => {
        sent.push(p.bodyText);
        return { outcome: 'sent', externalSentId: `ext_${sent.length}` };
      },
    });
    return { db, repo, audit, killSwitches, draftService, sendService, sent };
  }

  it('requires a boolean and attributes local pause changes to the user', async () => {
    const deps = setupAll();
    registerTriageBridge({ ...deps, isPartitionWebContents: () => false });
    const set = vi.spyOn(deps.killSwitches, 'setAutoReplyKillSwitch');
    const handler = registeredHandlers.get(TRIAGE_CHANNELS.SET_AUTOREPLY_KILL_SWITCH);
    if (!handler) throw new Error('missing handler');
    const event = { sender: { id: 1 } };
    const invalid = [undefined, {}, { paused: 'false' }, { paused: 0 }, { paused: null }];
    const results = await Promise.all(invalid.map((payload) => handler(event, payload)));
    for (const result of results) expect(result).toMatchObject({ success: false });
    expect(set).not.toHaveBeenCalled();
    const toggle = async (paused: boolean) => {
      expect(await handler(event, { paused, actor: 'telegram' })).toMatchObject({ success: true });
      expect(set).toHaveBeenLastCalledWith(expect.objectContaining({ paused, actor: 'user' }));
    };
    await toggle(true);
    await toggle(false);
  });

  it('handles triageBridge approval lifecycle, server-issued browser approval, and blocks partition WebContents', async () => {
    const { repo, audit, killSwitches, draftService, sendService, sent } = setupAll();
    const partitionWcId = 777;

    registerTriageBridge({
      repo,
      audit,
      killSwitches,
      draftService,
      sendService,
      isPartitionWebContents: (id) => id === partitionWcId,
    });

    const hostEvent = { sender: { id: 1 } };
    const partitionEvent = { sender: { id: partitionWcId } };

    // Partition webContents must be blocked from all triage control channels
    const blockedRes = (await registeredHandlers.get(TRIAGE_CHANNELS.LIST_OUTBOX)!(partitionEvent)) as {
      success: boolean;
      error?: string;
    };
    expect(blockedRes.success).toBe(false);
    expect(blockedRes.error).toContain('Social partition webContents');

    // Seed account + event
    const acct = await repo.ensureConnectedAccount({
      id: 'gmail:ipc@example.com',
      domain: 'mail',
      channel: 'mail',
      provider: 'gmail',
      externalAccountId: 'ipc@example.com',
      accountHandle: 'ipc@example.com',
      displayName: 'IPC Gmail',
      ingestionMode: 'official_api',
      capabilities: ['read_messages', 'send_reply'],
      autonomyMode: 'ask_all',
    });
    const { event } = await repo.insertInboxEvent({
      accountId: acct.id,
      channel: 'mail',
      provider: 'gmail',
      itemKind: 'email',
      externalId: 'ipc_msg_1',
      senderId: 'bob@example.com',
      senderName: 'Bob',
      senderHandle: 'bob@example.com',
      subject: 'Invoice question',
      bodySnippet: 'Could you share the updated schedule?',
      category: 'needs_reply',
    });

    // Draft via IPC
    const draftRes = (await registeredHandlers.get(TRIAGE_CHANNELS.DRAFT_REPLY)!(hostEvent, {
      eventId: event.id,
      customDraftBody: 'Draft v1',
    })) as { success: boolean; data: { outbox: { id: string } } };
    expect(draftRes.success).toBe(true);
    const outboxId = draftRes.data.outbox.id;

    // List outbox via IPC (verify no secrets exposed)
    const listRes = (await registeredHandlers.get(TRIAGE_CHANNELS.LIST_OUTBOX)!(hostEvent, {
      statuses: ['pending_approval'],
    })) as { success: boolean; data: Array<{ outbox: { id: string }; account: Record<string, unknown> }> };
    expect(listRes.success).toBe(true);
    expect(listRes.data).toHaveLength(1);
    expect(listRes.data[0].outbox.id).toBe(outboxId);
    expect(JSON.stringify(listRes.data[0])).not.toContain('accessToken');
    expect(JSON.stringify(listRes.data[0])).not.toContain('refreshToken');

    // Edit and approve via IPC
    const editRes = (await registeredHandlers.get(TRIAGE_CHANNELS.EDIT_AND_APPROVE_OUTBOX)!(hostEvent, {
      outboxId,
      editedBody: 'Edited schedule attached!',
      dispatchNow: true,
    })) as { success: boolean };
    expect(editRes.success).toBe(true);
    expect(sent).toEqual(['Edited schedule attached!']);

    // Issue server-side browser approval record (never fabricated client-side)
    const browserApprovalRes = (await registeredHandlers.get(TRIAGE_CHANNELS.CREATE_BROWSER_APPROVAL)!(hostEvent, {
      accountId: 'wa_personal_1',
      provider: 'whatsapp',
      intendedRecipient: 'Alice',
      text: 'See you at 5pm!',
    })) as { success: boolean; data: { outboxId: string; approvalId: string; previewBindingHash: string } };
    expect(browserApprovalRes.success).toBe(true);
    expect(browserApprovalRes.data.approvalId).toBe(browserApprovalRes.data.outboxId);
    expect(browserApprovalRes.data.outboxId).toMatch(/^outbox_/);
    const storedBrowserOutbox = await repo.getReplyOutbox(browserApprovalRes.data.outboxId);
    expect(storedBrowserOutbox?.sendChannel).toBe('browser_automation');
    expect(storedBrowserOutbox?.status).toBe('approved');
  });

  it('validates remote triage approvals (watch always blocked, remote requires opt-in + binding hash)', () => {
    const watchRes = validateRemoteTriageApproval({
      sourceChannel: 'watch',
      remoteTriageApprovalOptIn: true,
      submittedBindingHash: 'abc',
      expectedBindingHash: 'abc',
      killSwitches: { globalPauseAll: false, triageAutoReplyPaused: false },
    });
    expect(watchRes.allowed).toBe(false);
    expect(watchRes.statusCode).toBe(403);

    const optOutRes = validateRemoteTriageApproval({
      sourceChannel: 'telegram',
      remoteTriageApprovalOptIn: false,
      submittedBindingHash: 'abc',
      expectedBindingHash: 'abc',
      killSwitches: { globalPauseAll: false, triageAutoReplyPaused: false },
    });
    expect(optOutRes.allowed).toBe(false);

    const mismatchRes = validateRemoteTriageApproval({
      sourceChannel: 'mobile_pwa',
      remoteTriageApprovalOptIn: true,
      submittedBindingHash: 'wrong',
      expectedBindingHash: 'abc',
      killSwitches: { globalPauseAll: false, triageAutoReplyPaused: false },
    });
    expect(mismatchRes.allowed).toBe(false);
    expect(mismatchRes.statusCode).toBe(409);

    const validRes = validateRemoteTriageApproval({
      sourceChannel: 'mobile_pwa',
      remoteTriageApprovalOptIn: true,
      submittedBindingHash: 'abc',
      expectedBindingHash: 'abc',
      killSwitches: { globalPauseAll: false, triageAutoReplyPaused: false },
    });
    expect(validRes.allowed).toBe(true);
  });

  it('executes Telegram /triage digest, pending, pause, approve, reject respecting pause state', async () => {
    const { repo, killSwitches, draftService, sendService, sent } = setupAll();

    const acct = await repo.ensureConnectedAccount({
      id: 'gmail:tg@example.com',
      domain: 'mail',
      channel: 'mail',
      provider: 'gmail',
      externalAccountId: 'tg@example.com',
      accountHandle: 'tg@example.com',
      displayName: 'TG Gmail',
      ingestionMode: 'official_api',
      capabilities: ['read_messages', 'send_reply'],
      autonomyMode: 'ask_all',
    });

    const { event: e1 } = await repo.insertInboxEvent({
      accountId: acct.id,
      channel: 'mail',
      provider: 'gmail',
      itemKind: 'email',
      externalId: 'tg_ev_1',
      senderId: 'carol@example.com',
      senderName: 'Carol',
      senderHandle: 'carol@example.com',
      bodySnippet: 'Confirm Friday call?',
      category: 'needs_reply',
    });
    const { event: e2 } = await repo.insertInboxEvent({
      accountId: acct.id,
      channel: 'mail',
      provider: 'gmail',
      itemKind: 'email',
      externalId: 'tg_ev_2',
      senderId: 'dave@example.com',
      senderName: 'Dave',
      senderHandle: 'dave@example.com',
      bodySnippet: 'Random pitch',
      category: 'needs_reply',
    });

    const d1 = await draftService.draftReplyForEvent({ eventId: e1.id, customDraftBody: 'Yes, Friday works!' });
    const d2 = await draftService.draftReplyForEvent({ eventId: e2.id, customDraftBody: 'Not interested.' });

    const deps = {
      repo,
      killSwitches,
      sendService,
      digestService: {
        getCachedDailyDigest: async () => ({
          dateKey: '2026-12-26',
          generatedAt: Date.now(),
          healthSnapshot: {
            steps: 5000,
            stepsGoal: 8000,
            exerciseMinutes: 30,
            sleepHours: 7.5,
            restingHr: null,
            hrvMs: null,
            weightKg: null,
            readinessScore: 80,
            habitsCompleted: 3,
            habitsTotal: 4,
            moodScore: 4,
            sourceStatus: 'live' as const,
          },
          mailSummary: {
            accountsCount: 1,
            totalMessages: 5,
            totalUnread: 2,
            totalNotifications: 0,
            urgentCount: 0,
            needsReplyCount: 2,
            usefulCount: 1,
            noiseCount: 2,
            noiseRatioPct: 40,
            byAccount: [],
          },
          messagingSummary: {
            accountsCount: 0,
            totalMessages: 0,
            totalUnread: 0,
            totalNotifications: 0,
            urgentCount: 0,
            needsReplyCount: 0,
            usefulCount: 0,
            noiseCount: 0,
            noiseRatioPct: 0,
            byAccount: [],
          },
          socialDigest: {
            accountsCount: 0,
            totalMessages: 0,
            totalUnread: 0,
            totalNotifications: 0,
            urgentCount: 0,
            needsReplyCount: 0,
            usefulCount: 0,
            noiseCount: 0,
            noiseRatioPct: 0,
            byAccount: [],
          },
          approvalsSummary: { pendingApprovalCount: 2, autoRepliedTodayCount: 0, failedOrUnknownCount: 0 },
          spokenBriefingSummary: 'You have 2 replies waiting for approval (internal note [hidden]).',
          triageCostUsd: 0,
          digestPushedAt: null,
          updatedAt: Date.now(),
        }),
        buildAndSaveDailyDigest: vi.fn(),
      },
    };

    const digestCmd = await executeTriageTelegramCommand('/triage digest', 'Rahul', deps);
    expect(digestCmd.handled).toBe(true);
    if (digestCmd.handled) {
      expect(digestCmd.reply).toContain('Daily Triage Digest');
      expect(digestCmd.reply).not.toMatch(/[()[\]{}]/);
      expect(digestCmd.reply).not.toContain('internal note');
      expect(digestCmd.reply).not.toContain('hidden');
    }

    const pendingCmd = await executeTriageTelegramCommand('/triage pending', 'Rahul', deps);
    expect(pendingCmd.handled).toBe(true);
    if (pendingCmd.handled) {
      expect(pendingCmd.reply).toContain(d1.outbox.id);
      expect(pendingCmd.reply).toContain(d2.outbox.id);
    }

    // Pause -> approve MUST be blocked!
    const pauseCmd = await executeTriageTelegramCommand('/triage pause travel', 'Rahul', deps);
    expect(pauseCmd.handled).toBe(true);
    const blockedApprove = await executeTriageTelegramCommand(`/triage approve ${d1.outbox.id}`, 'Rahul', deps);
    expect(blockedApprove.handled).toBe(true);
    if (blockedApprove.handled) {
      expect(blockedApprove.reply).toContain('Cannot approve/send while triage auto-reply pause is active');
    }
    expect(sent).toHaveLength(0);

    // Resume L2, then activate L1 globalPauseAll -> approve MUST also be blocked!
    await executeTriageTelegramCommand('/triage resume', 'Rahul', deps);
    await killSwitches.setGlobalPauseAll(true, { reason: 'Emergency stop' });
    const l1BlockedApprove = await executeTriageTelegramCommand(`/triage approve ${d1.outbox.id}`, 'Rahul', deps);
    expect(l1BlockedApprove.handled).toBe(true);
    if (l1BlockedApprove.handled) {
      expect(l1BlockedApprove.reply).toContain('global PAUSE_ALL is active');
    }
    expect(sent).toHaveLength(0);

    // Clear L1 -> approve succeeds and sends
    await killSwitches.setGlobalPauseAll(false);
    const approveCmd = await executeTriageTelegramCommand(`/triage approve ${d1.outbox.id}`, 'Rahul', deps);
    expect(approveCmd.handled).toBe(true);
    if (approveCmd.handled) {
      expect(approveCmd.reply).toContain('Approved');
      expect(approveCmd.reply).toContain('sent');
    }
    expect(sent).toEqual(['Yes, Friday works!']);

    // Reject second item
    const rejectCmd = await executeTriageTelegramCommand(`/triage reject ${d2.outbox.id} spam`, 'Rahul', deps);
    expect(rejectCmd.handled).toBe(true);
    expect((await repo.getReplyOutbox(d2.outbox.id))?.status).toBe('rejected');
  });
});
