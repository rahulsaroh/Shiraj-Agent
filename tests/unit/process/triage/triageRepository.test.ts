/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import { runMigrations } from '@process/services/database/migrations';
import { migration_v52 } from '@process/services/database/migrations/migrationsV52';
import { CURRENT_DB_VERSION } from '@process/services/database/schema';
import { EcosystemRepository } from '@process/services/ecosystem/ecosystemRepository';
import { computeReplyPreviewBindingHash, TriageAuditService, TriageRepository } from '@process/services/triage';
import { createInMemoryTestDb } from '../../pipeline/testDbHelper';

describe('Migration v52 & TriageRepository', () => {
  let db: ISqliteDriver;
  let ecoRepo: EcosystemRepository;
  let triageRepo: TriageRepository;

  beforeEach(() => {
    db = createInMemoryTestDb();
    runMigrations(db, 49, CURRENT_DB_VERSION);
    ecoRepo = new EcosystemRepository(db);
    triageRepo = new TriageRepository(db);
  });

  afterEach(() => {
    db.close();
  });

  it('upgrades eco_health_daily_logs with biometric columns and allows facebook in eco_social_channels', async () => {
    expect(CURRENT_DB_VERSION).toBe(52);

    // 1. Health biometrics persist cleanly
    const health = await ecoRepo.upsertHealthDailyLog({
      dateKey: '2026-12-26',
      steps: 9100,
      sleepHours: 7.6,
      restingHr: 56,
      hrvMs: 71,
      weightKg: 73.2,
      bodyFatPct: 14.5,
      source: 'android_health_connect',
    });
    expect(health.restingHr).toBe(56);
    expect(health.hrvMs).toBe(71);
    expect(health.weightKg).toBe(73.2);
    expect(health.bodyFatPct).toBe(14.5);

    const fetchedHealth = await ecoRepo.getHealthDailyLog('2026-12-26');
    expect(fetchedHealth?.restingHr).toBe(56);
    expect(fetchedHealth?.bodyFatPct).toBe(14.5);

    // 2. Facebook platform accepted by eco_social_channels CHECK constraint
    const fbChannel = await ecoRepo.upsertSocialChannel({
      id: 'fb:page-101',
      departmentId: null,
      projectId: null,
      platform: 'facebook',
      accountId: 'page-101',
      handle: 'BrandPage',
      displayName: 'Brand Facebook Page',
      status: 'live',
      autonomyPolicy: 'approval_required',
      lastSyncedAt: null,
    });
    expect(fbChannel.platform).toBe('facebook');
    const allChannels = await ecoRepo.listSocialChannels();
    expect(allChannels.some((c) => c.platform === 'facebook' && c.id === 'fb:page-101')).toBe(true);
  });

  it('enforces read_only on web_notification_mirror providers and deduplicates insertInboxEvent', async () => {
    const now = 1_760_000_000_000;

    // Even if caller requests whitelisted_auto + send_reply, whatsapp_web is forced read_only
    const acct = await triageRepo.ensureConnectedAccount({
      id: 'whatsapp_web:personal',
      domain: 'messaging',
      channel: 'whatsapp',
      provider: 'whatsapp_web',
      externalAccountId: 'personal',
      accountHandle: 'Personal WhatsApp',
      displayName: 'WhatsApp Web (Personal)',
      ingestionMode: 'web_notification_mirror',
      autonomyMode: 'whitelisted_auto',
      capabilities: ['read_notifications', 'read_messages', 'send_reply'],
    });
    expect(acct.autonomyMode).toBe('read_only');
    expect(acct.capabilities).not.toContain('send_reply');

    // Insert with autoEnsureAccount for instagram_web and no externalId -> deterministic dedup
    const first = await triageRepo.insertInboxEvent({
      accountId: 'instagram_web:brand_personal',
      channel: 'instagram',
      provider: 'instagram_web',
      source: 'web_notification_mirror',
      itemKind: 'dm',
      senderName: 'Sam',
      bodySnippet: 'x'.repeat(350),
      receivedAt: now,
      autoEnsureAccount: {
        externalAccountId: 'brand_personal',
        accountHandle: '@brand_personal',
        displayName: 'Instagram Web',
      },
    });
    expect(first.inserted).toBe(true);
    expect(first.event.source).toBe('web_notification_mirror');
    expect(first.event.bodySnippet.length).toBe(280);

    // Identical event within same 1-min bucket deduplicates cleanly
    const duplicate = await triageRepo.insertInboxEvent({
      accountId: 'instagram_web:brand_personal',
      channel: 'instagram',
      provider: 'instagram_web',
      source: 'web_notification_mirror',
      itemKind: 'dm',
      senderName: 'Sam',
      bodySnippet: 'x'.repeat(350),
      receivedAt: now + 5_000,
    });
    expect(duplicate.inserted).toBe(false);
    expect(duplicate.event.id).toBe(first.event.id);

    // Auto-ensured web mirror account is strictly read_only until explicit browser consent
    const igAcct = await triageRepo.getConnectedAccount('instagram_web:brand_personal');
    expect(igAcct?.autonomyMode).toBe('read_only');
    expect(igAcct?.browserAutosendConsentAt).toBeNull();
    expect(igAcct?.ingestionMode).toBe('web_notification_mirror');

    // Recording explicit ban-risk consent unlocks ask_all/whitelisted_auto + browser_automation outbox & rate caps
    const consentedAcct = await triageRepo.setBrowserAutoSendConsent('whatsapp_web:personal', now, 'whitelisted_auto');
    expect(consentedAcct?.browserAutosendConsentAt).toBe(now);
    expect(consentedAcct?.autonomyMode).toBe('whitelisted_auto');
    expect(consentedAcct?.capabilities).toContain('send_reply');

    const stockRule = await triageRepo.upsertPolicyRule({
      accountId: 'whatsapp_web:personal',
      channel: 'whatsapp',
      ruleKind: 'whitelist_auto',
      triageClass: 'useful',
      senderPattern: null,
      intentTag: null,
      minConfidence: 0.92,
      replyTemplate: 'Thanks! Will check soon.',
      maxPerDay: 10,
      enabled: true,
      expiresAt: null,
    });
    expect(stockRule.triageClass).toBe('useful');

    const waEvent = await triageRepo.insertInboxEvent({
      accountId: 'whatsapp_web:personal',
      channel: 'whatsapp',
      provider: 'whatsapp_web',
      source: 'web_notification_mirror',
      itemKind: 'dm',
      externalId: 'wa-dm-1',
      senderName: 'Alex',
      bodySnippet: 'Sending you the link!',
      receivedAt: now,
    });
    const browserOutbox = await triageRepo.enqueueReplyOutbox({
      itemId: waEvent.event.id,
      accountId: 'whatsapp_web:personal',
      channel: 'whatsapp',
      sendChannel: 'browser_automation',
      recipientId: 'alex',
      idempotencyKey: 'idem-wa-browser-1',
      draftBody: 'Thanks! Will check soon.',
      previewBindingHash: 'hash-wa-1',
      policyTier: 'auto_send',
      matchedRuleId: stockRule.id,
    });
    expect(browserOutbox.record.sendChannel).toBe('browser_automation');

    // Persistent rate limit: 1 auto-reply/contact/24h & 10 sends/account/hr
    const q1 = await triageRepo.checkAndReserveSendQuota({
      accountId: 'whatsapp_web:personal',
      recipientId: 'alex',
      isAutoReply: true,
      nowMs: now,
    });
    expect(q1.allowed).toBe(true);
    const q2 = await triageRepo.checkAndReserveSendQuota({
      accountId: 'whatsapp_web:personal',
      recipientId: 'alex',
      isAutoReply: true,
      nowMs: now + 60_000,
    });
    expect(q2.allowed).toBe(false);
    expect(q2.reason).toMatch(/24h/i);

    // Revoking consent reverts account immediately to read_only
    const revokedAcct = await triageRepo.setBrowserAutoSendConsent('whatsapp_web:personal', null);
    expect(revokedAcct?.autonomyMode).toBe('read_only');
    expect(revokedAcct?.browserAutosendConsentAt).toBeNull();
  });

  it('enforces outbox idempotency, atomic CAS hash verification, crash recovery, and L4 rule auto-disable', async () => {
    const acct = await triageRepo.ensureConnectedAccount({
      id: 'gmail:work@example.com',
      domain: 'mail',
      channel: 'mail',
      provider: 'gmail',
      externalAccountId: 'work@example.com',
      accountHandle: 'work@example.com',
      displayName: 'Work Gmail',
      ingestionMode: 'official_api',
      autonomyMode: 'ask_all',
      capabilities: ['read_messages', 'send_reply'],
    });

    const { event } = await triageRepo.insertInboxEvent({
      accountId: acct.id,
      channel: 'mail',
      provider: 'gmail',
      itemKind: 'email',
      externalId: 'msg-100',
      senderHandle: 'client@acme.com',
      subject: 'Invoice question',
      bodySnippet: 'Can you confirm Friday?',
    });

    const rule = await triageRepo.upsertPolicyRule({
      accountId: acct.id,
      channel: 'mail',
      ruleKind: 'whitelist_auto',
      senderPattern: 'client@acme.com',
      intentTag: 'meeting_request',
      minConfidence: 0.94,
      replyTemplate: null,
      maxPerDay: 5,
      enabled: true,
      expiresAt: null,
    });

    // 3 consecutive rejections auto-disable the rule (L4 anomaly tripwire)
    expect((await triageRepo.incrementRuleRejection(rule.id)).autoDisabled).toBe(false);
    expect((await triageRepo.incrementRuleRejection(rule.id)).autoDisabled).toBe(false);
    expect((await triageRepo.incrementRuleRejection(rule.id)).autoDisabled).toBe(true);
    const activeRules = await triageRepo.listPolicyRules({ accountId: acct.id, enabledOnly: true });
    expect(activeRules.some((r) => r.id === rule.id)).toBe(false);

    const bindingHash = computeReplyPreviewBindingHash({
      channel: 'mail',
      accountId: acct.id,
      recipientId: 'client@acme.com',
      threadId: null,
      inReplyToExternalId: 'msg-100',
      subject: 'Re: Invoice question',
      bodyText: 'Yes, Friday works!',
    });

    const enq1 = await triageRepo.enqueueReplyOutbox({
      itemId: event.id,
      accountId: acct.id,
      channel: 'mail',
      recipientId: 'client@acme.com',
      idempotencyKey: 'idem-mail-100',
      subject: 'Re: Invoice question',
      draftBody: 'Yes, Friday works!',
      previewBindingHash: bindingHash,
      policyTier: 'needs_approval',
    });
    expect(enq1.inserted).toBe(true);
    expect(enq1.record.status).toBe('pending_approval');

    // Duplicate idempotencyKey is ignored
    const enq2 = await triageRepo.enqueueReplyOutbox({
      itemId: event.id,
      accountId: acct.id,
      channel: 'mail',
      recipientId: 'client@acme.com',
      idempotencyKey: 'idem-mail-100',
      draftBody: 'Duplicate draft',
      previewBindingHash: bindingHash,
      policyTier: 'needs_approval',
    });
    expect(enq2.inserted).toBe(false);

    // Approve & claim with atomic CAS
    await triageRepo.approveReplyOutbox({
      outboxId: enq1.record.id,
      approvedBody: 'Yes, Friday works!',
      approvedBindingHash: bindingHash,
      humanEdited: false,
      approvedBy: 'user',
      approvedChannel: 'desktop_ui',
    });

    // Tampered hash rejected
    expect(await triageRepo.tryClaimOutboxForSend(enq1.record.id, 'tampered_hash')).toBe(false);
    // Exact hash succeeds once; concurrent second claim fails
    expect(await triageRepo.tryClaimOutboxForSend(enq1.record.id, bindingHash)).toBe(true);
    expect(await triageRepo.tryClaimOutboxForSend(enq1.record.id, bindingHash)).toBe(false);

    // Crash recovery transitions in-flight 'sending' -> 'unknown'
    expect(await triageRepo.recoverStuckSendingRecords()).toBe(1);
    const unknownRows = await triageRepo.listReplyOutbox({ status: 'unknown' });
    expect(unknownRows).toHaveLength(1);
    expect(unknownRows[0].id).toBe(enq1.record.id);

    // Audit service redacts secrets in reason and metadata
    const audit = new TriageAuditService({ driver: db });
    const entry = await audit.appendEvent({
      eventType: 'send_unknown',
      accountId: acct.id,
      outboxId: enq1.record.id,
      actor: 'system',
      reason: 'Failed with Bearer secret_token_12345',
      meta: { accessToken: 'ya29.leak', detail: 'token=my_secret_val' },
    });
    expect(entry.reason).not.toContain('secret_token_12345');
    expect(entry.meta.accessToken).toBe('[REDACTED]');
    expect(String(entry.meta.detail)).not.toContain('my_secret_val');
  });

  it('upgrades safely from v51 with existing health logs, social channels, and FK-linked metric snapshots, and is idempotent on re-run', () => {
    const v51Db = createInMemoryTestDb();
    try {
      runMigrations(v51Db, 49, 51);
      v51Db
        .prepare(
          `INSERT INTO eco_health_daily_logs (date_key, steps, exercise_minutes, source, sync_id, updated_at)
           VALUES ('2026-12-25', 8200, 40, 'aionui', 'health:2026-12-25', 1000)`
        )
        .run();
      v51Db
        .prepare(
          `INSERT INTO eco_social_channels (id, platform, account_id, handle, display_name, created_at, updated_at)
           VALUES ('yt:main', 'youtube', 'UC123', '@main', 'Main Channel', 1000, 1000)`
        )
        .run();
      v51Db
        .prepare(
          `INSERT INTO eco_social_metric_snapshots (id, channel_id, date_key, window_days, views, recorded_at)
           VALUES ('snap:1', 'yt:main', '2026-12-25', 30, 15000, 1000)`
        )
        .run();

      // Upgrade v51 -> v52 through runMigrations (with FK handling)
      runMigrations(v51Db, 51, 52);

      // Existing data preserved across recreated eco_social_channels + child FK snapshots + extended health table
      const healthRow = v51Db
        .prepare(
          'SELECT steps, resting_hr, hrv_ms, weight_kg, body_fat_pct FROM eco_health_daily_logs WHERE date_key = ?'
        )
        .get('2026-12-25') as Record<string, unknown>;
      expect(healthRow.steps).toBe(8200);
      expect(healthRow.resting_hr).toBeNull();
      expect(healthRow.body_fat_pct).toBeNull();

      const snapCount = (
        v51Db
          .prepare('SELECT COUNT(*) AS cnt FROM eco_social_metric_snapshots WHERE channel_id = ?')
          .get('yt:main') as {
          cnt: number;
        }
      ).cnt;
      expect(snapCount).toBe(1);

      // New 'facebook' platform now accepted
      v51Db
        .prepare(
          `INSERT INTO eco_social_channels (id, platform, account_id, display_name, created_at, updated_at)
           VALUES ('fb:page', 'facebook', 'pg-1', 'FB Page', 2000, 2000)`
        )
        .run();

      // Re-running migration_v52.up(db) is idempotent and preserves all rows
      expect(() => migration_v52.up(v51Db)).not.toThrow();
      const chCount = (v51Db.prepare('SELECT COUNT(*) AS cnt FROM eco_social_channels').get() as { cnt: number }).cnt;
      expect(chCount).toBe(2);
    } finally {
      v51Db.close();
    }
  });

  it('enforces 10/account/hr hourly cap, resets 1/contact/24h cooldown after 24h, and exempts manual sends from 24h auto cap', async () => {
    const baseMs = Date.parse('2026-12-26T10:00:00.000Z');
    const acctId = 'whatsapp_web:cap_test';

    // 10 distinct contacts succeed within the hour
    for (let i = 1; i <= 10; i++) {
      const res = await triageRepo.checkAndReserveSendQuota({
        accountId: acctId,
        recipientId: `contact_${i}`,
        isAutoReply: true,
        nowMs: baseMs + i * 1_000,
      });
      expect(res.allowed).toBe(true);
    }

    // 11th send in the same hour is rejected
    const eleventh = await triageRepo.checkAndReserveSendQuota({
      accountId: acctId,
      recipientId: 'contact_11',
      isAutoReply: true,
      nowMs: baseMs + 20_000,
    });
    expect(eleventh.allowed).toBe(false);
    expect(eleventh.reason).toMatch(/hourly/i);

    // Same contact is blocked within 24h on next hour, then allowed after 24h
    const stillIn24h = await triageRepo.checkAndReserveSendQuota({
      accountId: acctId,
      recipientId: 'contact_1',
      isAutoReply: true,
      nowMs: baseMs + 2 * 60 * 60 * 1000,
    });
    expect(stillIn24h.allowed).toBe(false);
    expect(stillIn24h.reason).toMatch(/24h/i);

    // Manual (non-auto) send to the same contact is still permitted when hourly headroom is available
    const manualSend = await triageRepo.checkAndReserveSendQuota({
      accountId: acctId,
      recipientId: 'contact_1',
      isAutoReply: false,
      nowMs: baseMs + 2 * 60 * 60 * 1000,
    });
    expect(manualSend.allowed).toBe(true);

    // Auto-reply allowed again once 24h window expires
    const after24h = await triageRepo.checkAndReserveSendQuota({
      accountId: acctId,
      recipientId: 'contact_1',
      isAutoReply: true,
      nowMs: baseMs + 24 * 60 * 60 * 1000 + 5_000,
    });
    expect(after24h.allowed).toBe(true);
  });

  it('keeps always-read-only providers strictly read_only even if browser consent is attempted', async () => {
    const now = 1_760_000_000_000;
    await triageRepo.ensureConnectedAccount({
      id: 'whatsapp_companion:phone1',
      domain: 'messaging',
      channel: 'whatsapp',
      provider: 'whatsapp_companion',
      externalAccountId: 'phone1',
      accountHandle: 'Phone Companion',
      displayName: 'WhatsApp Companion',
      ingestionMode: 'companion_push',
      autonomyMode: 'whitelisted_auto',
      capabilities: ['read_notifications', 'send_reply'],
    });

    const afterConsent = await triageRepo.setBrowserAutoSendConsent(
      'whatsapp_companion:phone1',
      now,
      'whitelisted_auto'
    );
    expect(afterConsent?.autonomyMode).toBe('read_only');
    expect(afterConsent?.capabilities).not.toContain('send_reply');
  });

  it('preserves eco_social_metric_snapshots when ensureSchema upgrades a v51 DB with foreign_keys=ON', () => {
    const v51Db = createInMemoryTestDb();
    try {
      runMigrations(v51Db, 49, 51);
      v51Db.pragma('foreign_keys = ON');
      v51Db
        .prepare(
          `INSERT INTO eco_social_channels (id, platform, account_id, display_name, created_at, updated_at)
           VALUES ('yt:1', 'youtube', 'UC999', 'YT One', 1000, 1000)`
        )
        .run();
      v51Db
        .prepare(
          `INSERT INTO eco_social_metric_snapshots (id, channel_id, date_key, window_days, views, recorded_at)
           VALUES ('snap:fk1', 'yt:1', '2026-12-25', 30, 5000, 1000)`
        )
        .run();

      const repoFromV51 = new EcosystemRepository(v51Db);
      repoFromV51.ensureSchema(v51Db);

      const snapCount = (
        v51Db.prepare('SELECT COUNT(*) AS cnt FROM eco_social_metric_snapshots').get() as { cnt: number }
      ).cnt;
      expect(snapCount).toBe(1);
      expect(v51Db.pragma('foreign_keys', { simple: true })).toBe(1);
    } finally {
      v51Db.close();
    }
  });

  it('rejects whitelist_auto rules targeting urgent or needs_reply triageClass', async () => {
    await expect(
      triageRepo.upsertPolicyRule({
        accountId: null,
        channel: 'mail',
        ruleKind: 'whitelist_auto',
        triageClass: 'urgent',
        senderPattern: null,
        intentTag: null,
        minConfidence: 0.95,
        replyTemplate: 'Auto',
        maxPerDay: 5,
        enabled: true,
        expiresAt: null,
      })
    ).rejects.toThrow(/forbidden/i);

    await expect(
      triageRepo.upsertPolicyRule({
        accountId: null,
        channel: 'mail',
        ruleKind: 'whitelist_auto',
        triageClass: 'needs_reply',
        senderPattern: null,
        intentTag: null,
        minConfidence: 0.95,
        replyTemplate: 'Auto',
        maxPerDay: 5,
        enabled: true,
        expiresAt: null,
      })
    ).rejects.toThrow(/forbidden/i);
  });

  it('allows tryClaimOutboxForSend to reclaim queued_auto rows from retry_wait and enforces grace_until', async () => {
    const baseMs = 1_760_000_000_000;
    const acct = await triageRepo.ensureConnectedAccount({
      id: 'instagram:reclaim1',
      domain: 'social',
      channel: 'instagram',
      provider: 'instagram_creator',
      externalAccountId: 'reclaim1',
      accountHandle: '@reclaim1',
      displayName: 'Reclaim Test',
      ingestionMode: 'official_api',
      autonomyMode: 'whitelisted_auto',
      capabilities: ['read_messages', 'send_reply'],
    });
    const { event } = await triageRepo.insertInboxEvent({
      accountId: acct.id,
      channel: 'instagram',
      provider: 'instagram_creator',
      itemKind: 'dm',
      externalId: 'dm-reclaim-1',
      bodySnippet: 'Thanks!',
    });

    const { record } = await triageRepo.enqueueReplyOutbox({
      itemId: event.id,
      accountId: acct.id,
      channel: 'instagram',
      recipientId: 'fan_1',
      idempotencyKey: 'idem-reclaim-1',
      draftBody: 'You are welcome!',
      previewBindingHash: 'hash-reclaim-1',
      policyTier: 'auto_send',
      graceUntil: baseMs + 30_000,
    });

    // Cannot claim before grace_until expires
    expect(await triageRepo.tryClaimOutboxForSend(record.id, 'hash-reclaim-1', baseMs + 10_000)).toBe(false);

    // Claim succeeds once grace period elapses
    expect(await triageRepo.tryClaimOutboxForSend(record.id, 'hash-reclaim-1', baseMs + 30_000)).toBe(true);

    // Transient failure -> retry_wait -> reclaim succeeds
    await triageRepo.markOutboxOutcome(record.id, 'retry_wait', { lastError: 'HTTP 503' });
    expect(await triageRepo.tryClaimOutboxForSend(record.id, 'hash-reclaim-1', baseMs + 45_000)).toBe(true);
  });
});
