/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInMemoryTestDb } from '../../pipeline/testDbHelper';
import { migration_v52 } from '@process/services/database/migrations/migrationsV52';
import {
  TriageAuditService,
  TriageDraftService,
  TriageKillSwitchService,
  TriageRepository,
} from '@process/services/triage';
import {
  EcosystemSocialInboxSink,
  executeGuardedSocialSend,
  PersistentSocialTriageStore,
  toSocialInboxEventRecord,
} from '@process/services/socialBrowser';
import {
  BAN_RISK_CONSENT_VERSION,
  DEFAULT_AUTO_STOCK_REPLY_CONFIG,
  DEFAULT_SOCIAL_BROWSER_SETTINGS,
  type SocialAccount,
} from '@/common/socialBrowser';

const tempDirs: string[] = [];

function makeTempFile(name: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aionui-social-browser-'));
  tempDirs.push(dir);
  return path.join(dir, name);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Social Browser SQLite v52 integration (eco_inbox_events + triage_* tables)', () => {
  it('writes captured web notifications into eco_inbox_events with dedup and persists rate limits & audit logs', async () => {
    const db = createInMemoryTestDb();
    migration_v52.up(db);

    const repo = new TriageRepository(db);
    const audit = new TriageAuditService({ repo });
    const sink = new EcosystemSocialInboxSink(repo);
    const store = new PersistentSocialTriageStore({
      filePath: makeTempFile('fallback.json'),
      repo,
      audit,
    });

    const record = toSocialInboxEventRecord(
      {
        id: 'sn_1',
        provider: 'whatsapp',
        accountId: 'wa_personal_1',
        title: 'Mom',
        body: 'Call me when free',
        tag: 'wa-msg-1',
        timestamp: 1_700_000_000_000,
        url: 'https://web.whatsapp.com/',
        dedupKey: 'whatsapp:wa_personal_1:56666:tag:wa-msg-1',
      },
      'Personal WhatsApp'
    );

    const first = await sink.writeNotification(record);
    expect(first.inserted).toBe(true);

    const dup = await sink.writeNotification(record);
    expect(dup.inserted).toBe(false);

    const events = await repo.listInboxEvents({ accountId: 'wa_personal_1' });
    expect(events).toHaveLength(1);
    expect(events[0].provider).toBe('whatsapp_web');
    expect(events[0].source).toBe('web_notification_mirror');
    expect(events[0].bodySnippet).toBe('Call me when free');

    // Rate limit enforcement persisted in SQLite triage_rate_limits
    const q1 = await store.checkAndReserveSendQuota({
      accountId: 'wa_personal_1',
      contactId: 'mom',
      isAutoStockReply: true,
      now: 1_700_000_000_000,
    });
    expect(q1).toMatchObject({ allowed: true, contactAutoCount24h: 1, accountSendCount1h: 1 });

    const q2 = await store.checkAndReserveSendQuota({
      accountId: 'wa_personal_1',
      contactId: 'mom',
      isAutoStockReply: true,
      now: 1_700_000_060_000,
    });
    expect(q2).toMatchObject({ allowed: false, reason: 'contact_24h_limit' });

    // Audit log & policy rule persistence in SQLite
    const account: SocialAccount = {
      id: 'wa_personal_1',
      provider: 'whatsapp',
      label: 'Personal WhatsApp',
      partition: 'persist:social-whatsapp-wa_personal_1',
      muted: false,
      enabled: true,
      unreadCount: 0,
      lastUrl: 'https://web.whatsapp.com/',
      lastTitle: 'WhatsApp',
      lastNotificationAt: null,
      sendMode: 'approved_and_auto_stock',
      sendKillSwitch: false,
      consecutiveSendFailures: 0,
      autoTripReason: null,
      banRiskConsent: { accepted: true, acceptedAt: 1_700_000_000_000, version: BAN_RISK_CONSENT_VERSION },
      autoStockReply: {
        ...DEFAULT_AUTO_STOCK_REPLY_CONFIG,
        enabled: true,
        allowedClasses: ['noise', 'low_value'],
        whitelistedContacts: [],
      },
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
    };

    await store.syncBrowserConsent(account);
    const updatedAcct = await repo.getConnectedAccount('wa_personal_1');
    expect(updatedAcct?.browserAutosendConsentAt).toBe(1_700_000_000_000);
    expect(updatedAcct?.autonomyMode).toBe('whitelisted_auto');

    await store.syncAutoStockPolicyRule(account, 1_700_000_000_000);
    const rules = await repo.listPolicyRules({ channel: 'whatsapp' });
    expect(rules.some((r) => r.id === 'social_auto_stock:wa_personal_1' && r.enabled)).toBe(true);

    await store.appendAuditLog({
      eventType: 'send_succeeded',
      accountId: 'wa_personal_1',
      actor: 'user_approved',
      decision: 'sent',
      meta: { recipient: 'Mom' },
      timestamp: 1_700_000_010_000,
    });
    const logs = await store.listAuditLog(10);
    expect(logs).toHaveLength(1);
    expect(logs[0].eventType).toBe('send_succeeded');

    db.close();
  });

  it('enforces server-side approvalId validation against triage_reply_outbox and blocks fabricated, tampered, or replayed sends', async () => {
    const db = createInMemoryTestDb();
    migration_v52.up(db);

    const repo = new TriageRepository(db);
    const audit = new TriageAuditService({ repo });
    const killSwitches = new TriageKillSwitchService({ repo, audit, driver: db, notificationCenter: null });
    const draftService = new TriageDraftService({ repo, audit, killSwitches, driver: db });
    const store = new PersistentSocialTriageStore({
      filePath: makeTempFile('approval-fallback.json'),
      repo,
      audit,
    });

    const now = 1_700_000_000_000;
    const account: SocialAccount = {
      id: 'wa_approved_1',
      provider: 'whatsapp',
      label: 'Personal WA',
      partition: 'persist:social-whatsapp-wa_approved_1',
      muted: false,
      enabled: true,
      unreadCount: 0,
      lastUrl: 'https://web.whatsapp.com/',
      lastTitle: 'WhatsApp',
      lastNotificationAt: null,
      sendMode: 'approved_send',
      sendKillSwitch: false,
      consecutiveSendFailures: 0,
      autoTripReason: null,
      banRiskConsent: { accepted: true, acceptedAt: now, version: BAN_RISK_CONSENT_VERSION },
      autoStockReply: {
        ...DEFAULT_AUTO_STOCK_REPLY_CONFIG,
        allowedClasses: ['noise', 'low_value'],
        whitelistedContacts: [],
      },
      createdAt: now,
      updatedAt: now,
    };

    const executeSpy = vi.fn(async (code: string) => {
      if (code.includes('headerSelectors')) {
        return {
          url: 'https://web.whatsapp.com/',
          pageTitle: 'WhatsApp',
          headerTitle: 'Alice',
          composerFound: true,
          bodySample: 'Chat with Alice',
        };
      }
      return { sent: true };
    });

    const webContents = {
      getURL: () => 'https://web.whatsapp.com/',
      loadURL: vi.fn(async () => {}),
      executeJavaScript: executeSpy as <T = unknown>(code: string) => Promise<T>,
    };
    const callbacks = {
      onFailureIncrement: () => ({ autoTripped: false }),
      onSendSuccess: vi.fn(),
      onChallengeDetected: vi.fn(),
    };

    // 1. Fabricated client approvalId MUST be blocked before touching webContents
    const fakeRes = await executeGuardedSocialSend({
      account,
      settings: DEFAULT_SOCIAL_BROWSER_SETTINGS,
      webContents,
      request: {
        accountId: account.id,
        approvalId: 'client_fabricated_123',
        intendedRecipient: 'Alice',
        text: 'Unauthorized send',
      },
      triageStore: store,
      callbacks,
      now,
    });
    expect(fakeRes).toMatchObject({ ok: false, status: 'blocked', reason: 'approval_record_not_found' });
    expect(executeSpy).not.toHaveBeenCalled();

    // 2. Issue a real server-side approval record via TriageDraftService
    const issued = await draftService.createManualBrowserApproval(
      {
        accountId: account.id,
        provider: 'whatsapp',
        intendedRecipient: 'Alice',
        text: 'On my way in 10 mins!',
      },
      now
    );

    // 3. Tampered body text with valid approvalId MUST be blocked
    const tamperedRes = await executeGuardedSocialSend({
      account,
      settings: DEFAULT_SOCIAL_BROWSER_SETTINGS,
      webContents,
      request: {
        accountId: account.id,
        approvalId: issued.approvalId,
        outboxId: issued.outboxId,
        intendedRecipient: 'Alice',
        text: 'Send me $500 immediately!',
      },
      triageStore: store,
      callbacks,
      now,
    });
    expect(tamperedRes).toMatchObject({ ok: false, status: 'blocked', reason: 'approval_text_mismatch' });
    expect(executeSpy).not.toHaveBeenCalled();

    // 4. Matching request succeeds and transitions triage_reply_outbox to 'sent' (even without itemId on request)
    const okRes = await executeGuardedSocialSend({
      account,
      settings: DEFAULT_SOCIAL_BROWSER_SETTINGS,
      webContents,
      request: {
        accountId: account.id,
        approvalId: issued.approvalId,
        outboxId: issued.outboxId,
        intendedRecipient: 'Alice',
        text: 'On my way in 10 mins!',
      },
      triageStore: store,
      callbacks,
      now,
    });
    expect(okRes).toMatchObject({ ok: true, status: 'sent', matchedRecipientTitle: 'Alice' });
    expect((await repo.getReplyOutbox(issued.outboxId))?.status).toBe('sent');

    // 5. Replaying the same approvalId MUST be blocked (status is now 'sent', not 'approved')
    const replayRes = await executeGuardedSocialSend({
      account,
      settings: DEFAULT_SOCIAL_BROWSER_SETTINGS,
      webContents,
      request: {
        accountId: account.id,
        approvalId: issued.approvalId,
        outboxId: issued.outboxId,
        intendedRecipient: 'Alice',
        text: 'On my way in 10 mins!',
      },
      triageStore: store,
      callbacks,
      now: now + 5_000,
    });
    expect(replayRes).toMatchObject({ ok: false, status: 'blocked', reason: 'approval_not_in_approved_status:sent' });

    db.close();
  });
});
