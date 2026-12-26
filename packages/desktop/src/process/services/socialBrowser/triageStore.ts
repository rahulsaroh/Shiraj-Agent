/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_ACCOUNT_HOURLY_SEND_LIMIT,
  DEFAULT_ACCOUNT_HOURLY_WINDOW_MS,
  DEFAULT_CONTACT_AUTO_REPLY_LIMIT_24H,
  DEFAULT_CONTACT_AUTO_REPLY_WINDOW_MS,
  sanitizeDraftText,
  type SocialAccount,
  type SocialRateLimitCheck,
  type SocialTriageAuditEntry,
  type SocialTriageAuditEventType,
} from '@/common/socialBrowser';
import { getDataPath } from '@process/utils';
import { createLogger } from '@/common/utils/logger';
import { redactSecrets } from '../org/orgAuditLog';
import {
  computeReplyPreviewBindingHash,
  triageAuditService,
  triageRepository,
  type TriageAuditService,
  type TriageRepository,
} from '../triage';

const logger = createLogger('socialBrowserTriageStore');

const MAX_AUDIT_ENTRIES_IN_MEMORY = 500;

export type RecordSendAuditInput = {
  eventType: SocialTriageAuditEventType;
  accountId: string;
  itemId?: string | null;
  outboxId?: string | null;
  actor: string;
  decision?: string | null;
  reason?: string | null;
  meta?: Record<string, unknown>;
  timestamp?: number;
};

export type UpsertOutboxRecordInput = {
  id: string;
  itemId?: string | null;
  accountId: string;
  provider: SocialAccount['provider'];
  recipientId: string;
  idempotencyKey: string;
  body: string;
  policyTier: 'auto_send' | 'needs_approval';
  status: 'approved' | 'sending' | 'sent' | 'failed_permanent' | 'cancelled';
  approvedBy?: string | null;
  lastError?: string | null;
  sentAt?: number | null;
  now?: number;
};

export type RateLimitRecord = {
  scopeKey: string;
  count: number;
  lastSentAt: number | null;
  consecutiveAuto: number;
  windowExpiresAt: number;
  updatedAt: number;
};

export type VerifyApprovedOutboxParams = {
  approvalId: string;
  outboxId?: string;
  accountId: string;
  intendedRecipient: string;
  contactId?: string;
  text: string;
};

export type VerifyApprovedOutboxResult = {
  valid: boolean;
  reason?: string;
  outboxId?: string;
  itemId?: string | null;
};

/**
 * Persistence boundary for `triage_policy_rules`, `triage_reply_outbox`,
 * `triage_rate_limits`, and `triage_audit_log`.
 */
export type SocialTriageStore = {
  checkAndReserveSendQuota: (params: {
    accountId: string;
    contactId: string;
    isAutoStockReply: boolean;
    maxAccountPerHour?: number;
    maxContactAutoPer24h?: number;
    now?: number;
  }) => Promise<SocialRateLimitCheck>;
  appendAuditLog: (input: RecordSendAuditInput) => Promise<SocialTriageAuditEntry>;
  listAuditLog: (limit?: number) => Promise<SocialTriageAuditEntry[]>;
  syncAutoStockPolicyRule: (account: SocialAccount, now?: number) => Promise<void>;
  syncBrowserConsent?: (account: SocialAccount) => Promise<void>;
  recordOutboxTransition: (input: UpsertOutboxRecordInput) => Promise<void>;
  /** Server-side verification of a human-approved `triage_reply_outbox` record before browser send. */
  verifyApprovedOutbox?: (params: VerifyApprovedOutboxParams) => Promise<VerifyApprovedOutboxResult>;
};

function normalizeContactScope(contactId: string): string {
  return contactId.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 120) || 'unknown';
}

function accountHourlyScopeKey(accountId: string, now: number): string {
  const hourBucket = Math.floor(now / DEFAULT_ACCOUNT_HOURLY_WINDOW_MS);
  return `social:acct:${accountId}:hr:${hourBucket}`;
}

function contact24hScopeKey(accountId: string, contactId: string): string {
  return `social:rcpt:${accountId}:${normalizeContactScope(contactId)}`;
}

function sanitizeMeta(meta?: Record<string, unknown>): Record<string, unknown> {
  if (!meta) return {};
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (typeof v === 'string') {
      clean[k] = redactSecrets(v);
    } else {
      clean[k] = v;
    }
  }
  return clean;
}

/**
 * Deterministic in-memory store for fast unit tests.
 */
export class InMemorySocialTriageStore implements SocialTriageStore {
  public readonly rateLimits = new Map<string, RateLimitRecord>();
  public readonly auditEntries: SocialTriageAuditEntry[] = [];
  public readonly outboxRecords = new Map<string, UpsertOutboxRecordInput>();
  public readonly policyRules = new Map<string, Record<string, unknown>>();

  public async checkAndReserveSendQuota(params: {
    accountId: string;
    contactId: string;
    isAutoStockReply: boolean;
    maxAccountPerHour?: number;
    maxContactAutoPer24h?: number;
    now?: number;
  }): Promise<SocialRateLimitCheck> {
    const now = params.now ?? Date.now();
    const maxPerHour = params.maxAccountPerHour ?? DEFAULT_ACCOUNT_HOURLY_SEND_LIMIT;
    const maxContactAuto = params.maxContactAutoPer24h ?? DEFAULT_CONTACT_AUTO_REPLY_LIMIT_24H;

    const acctKey = accountHourlyScopeKey(params.accountId, now);
    const existingAcct = this.rateLimits.get(acctKey);
    const acctCount = existingAcct && existingAcct.windowExpiresAt > now ? existingAcct.count : 0;

    const rcptKey = contact24hScopeKey(params.accountId, params.contactId);
    const existingRcpt = this.rateLimits.get(rcptKey);
    const rcptActive = Boolean(existingRcpt && existingRcpt.windowExpiresAt > now);
    const rcptCount = rcptActive ? existingRcpt!.count : 0;

    if (params.isAutoStockReply && rcptCount >= maxContactAuto) {
      return {
        allowed: false,
        reason: 'contact_24h_limit',
        contactAutoCount24h: rcptCount,
        accountSendCount1h: acctCount,
      };
    }

    if (acctCount >= maxPerHour) {
      return {
        allowed: false,
        reason: 'account_hourly_limit',
        contactAutoCount24h: rcptCount,
        accountSendCount1h: acctCount,
      };
    }

    const nextAcctCount = acctCount + 1;
    this.rateLimits.set(acctKey, {
      scopeKey: acctKey,
      count: nextAcctCount,
      lastSentAt: now,
      consecutiveAuto: 0,
      windowExpiresAt: (Math.floor(now / DEFAULT_ACCOUNT_HOURLY_WINDOW_MS) + 1) * DEFAULT_ACCOUNT_HOURLY_WINDOW_MS,
      updatedAt: now,
    });

    let nextRcptCount = rcptCount;
    if (params.isAutoStockReply) {
      nextRcptCount = rcptCount + 1;
      this.rateLimits.set(rcptKey, {
        scopeKey: rcptKey,
        count: nextRcptCount,
        lastSentAt: now,
        consecutiveAuto: (rcptActive ? existingRcpt!.consecutiveAuto : 0) + 1,
        windowExpiresAt: rcptActive ? existingRcpt!.windowExpiresAt : now + DEFAULT_CONTACT_AUTO_REPLY_WINDOW_MS,
        updatedAt: now,
      });
    }

    return {
      allowed: true,
      contactAutoCount24h: nextRcptCount,
      accountSendCount1h: nextAcctCount,
    };
  }

  public async appendAuditLog(input: RecordSendAuditInput): Promise<SocialTriageAuditEntry> {
    const entry: SocialTriageAuditEntry = {
      id: `saud_${crypto.randomUUID()}`,
      timestamp: input.timestamp ?? Date.now(),
      eventType: input.eventType,
      accountId: input.accountId,
      itemId: input.itemId ?? null,
      outboxId: input.outboxId ?? null,
      actor: input.actor,
      decision: input.decision ?? null,
      reason: input.reason ? redactSecrets(input.reason) : null,
      meta: sanitizeMeta(input.meta),
    };
    this.auditEntries.unshift(entry);
    if (this.auditEntries.length > MAX_AUDIT_ENTRIES_IN_MEMORY) {
      this.auditEntries.length = MAX_AUDIT_ENTRIES_IN_MEMORY;
    }
    return { ...entry };
  }

  public async listAuditLog(limit = 100): Promise<SocialTriageAuditEntry[]> {
    return this.auditEntries.slice(0, Math.max(0, limit)).map((e) => Object.assign({}, e));
  }

  public async syncAutoStockPolicyRule(account: SocialAccount, now = Date.now()): Promise<void> {
    const ruleId = `social_auto_stock:${account.id}`;
    this.policyRules.set(ruleId, {
      id: ruleId,
      accountId: account.id,
      channel: account.provider === 'messenger' ? 'facebook' : account.provider,
      ruleKind: 'whitelist_auto',
      intentTag: account.autoStockReply.allowedClasses.join(','),
      replyTemplate: account.autoStockReply.template,
      enabled:
        account.sendMode === 'approved_and_auto_stock' && account.autoStockReply.enabled && !account.sendKillSwitch,
      updatedAt: now,
    });
  }

  public async recordOutboxTransition(input: UpsertOutboxRecordInput): Promise<void> {
    this.outboxRecords.set(input.id, { ...input });
  }
}

type PersistedFallbackTriageData = {
  version: 1;
  rateLimits: RateLimitRecord[];
  auditEntries: SocialTriageAuditEntry[];
};

/**
 * Production store backed directly by System Architect's `TriageRepository` & `TriageAuditService`
 * (`triage_rate_limits`, `triage_audit_log`, `triage_policy_rules`, `triage_reply_outbox`),
 * with local JSON persistence fallback if SQLite is unavailable in headless/test runs.
 */
export class PersistentSocialTriageStore implements SocialTriageStore {
  private readonly filePath: string;
  private readonly repo: Pick<
    TriageRepository,
    | 'checkAndReserveSendQuota'
    | 'upsertPolicyRule'
    | 'setBrowserAutoSendConsent'
    | 'getDriver'
    | 'getReplyOutbox'
    | 'getInboxEvent'
  >;
  private readonly audit: Pick<TriageAuditService, 'appendEvent' | 'listEvents'>;
  private readonly memory = new InMemorySocialTriageStore();
  private loadedFromDisk = false;

  constructor(options?: {
    filePath?: string;
    repo?: Pick<
      TriageRepository,
      | 'checkAndReserveSendQuota'
      | 'upsertPolicyRule'
      | 'setBrowserAutoSendConsent'
      | 'getDriver'
      | 'getReplyOutbox'
      | 'getInboxEvent'
    >;
    audit?: Pick<TriageAuditService, 'appendEvent' | 'listEvents'>;
  }) {
    this.filePath = options?.filePath ?? path.join(getDataPath(), 'social-browser-triage.json');
    this.repo = options?.repo ?? triageRepository;
    this.audit = options?.audit ?? triageAuditService;
  }

  private ensureDiskLoaded(): void {
    if (this.loadedFromDisk) return;
    this.loadedFromDisk = true;
    try {
      if (!fs.existsSync(this.filePath)) return;
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<PersistedFallbackTriageData>;
      if (Array.isArray(parsed.rateLimits)) {
        for (const rec of parsed.rateLimits) {
          if (rec && typeof rec.scopeKey === 'string') {
            this.memory.rateLimits.set(rec.scopeKey, rec);
          }
        }
      }
      if (Array.isArray(parsed.auditEntries)) {
        this.memory.auditEntries.push(...parsed.auditEntries.slice(0, MAX_AUDIT_ENTRIES_IN_MEMORY));
      }
    } catch (err) {
      logger.warn('[PersistentSocialTriageStore] Failed to load fallback triage state:', err);
    }
  }

  private saveDiskSnapshot(now = Date.now()): void {
    try {
      const activeLimits = Array.from(this.memory.rateLimits.values()).filter((r) => r.windowExpiresAt > now);
      const data: PersistedFallbackTriageData = {
        version: 1,
        rateLimits: activeLimits,
        auditEntries: this.memory.auditEntries.slice(0, MAX_AUDIT_ENTRIES_IN_MEMORY),
      };
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
      fs.renameSync(tmp, this.filePath);
    } catch (err) {
      logger.warn('[PersistentSocialTriageStore] Failed to save fallback triage state:', err);
    }
  }

  public async checkAndReserveSendQuota(params: {
    accountId: string;
    contactId: string;
    isAutoStockReply: boolean;
    maxAccountPerHour?: number;
    maxContactAutoPer24h?: number;
    now?: number;
  }): Promise<SocialRateLimitCheck> {
    this.ensureDiskLoaded();
    const now = params.now ?? Date.now();
    const maxPerHour = params.maxAccountPerHour ?? DEFAULT_ACCOUNT_HOURLY_SEND_LIMIT;
    const maxContactAuto = params.maxContactAutoPer24h ?? DEFAULT_CONTACT_AUTO_REPLY_LIMIT_24H;

    try {
      const res = await this.repo.checkAndReserveSendQuota({
        accountId: params.accountId,
        recipientId: params.contactId,
        isAutoReply: params.isAutoStockReply,
        maxPerAccountPerHour: maxPerHour,
        maxAutoPerContactPer24h: maxContactAuto,
        nowMs: now,
      });

      if (!res.allowed) {
        const isContactCap =
          (params.isAutoStockReply && res.contactDailyAutoCount >= maxContactAuto) ||
          /contact|24h/i.test(res.reason ?? '');
        return {
          allowed: false,
          reason: isContactCap ? 'contact_24h_limit' : 'account_hourly_limit',
          contactAutoCount24h: res.contactDailyAutoCount,
          accountSendCount1h: res.accountHourlyCount,
        };
      }

      return {
        allowed: true,
        contactAutoCount24h: res.contactDailyAutoCount,
        accountSendCount1h: res.accountHourlyCount,
      };
    } catch (err) {
      logger.warn('[PersistentSocialTriageStore] TriageRepository rate-limit failed; using disk fallback:', err);
      const res = await this.memory.checkAndReserveSendQuota(params);
      if (res.allowed) {
        this.saveDiskSnapshot(now);
      }
      return res;
    }
  }

  public async appendAuditLog(input: RecordSendAuditInput): Promise<SocialTriageAuditEntry> {
    this.ensureDiskLoaded();
    try {
      const record = await this.audit.appendEvent({
        eventType: input.eventType,
        accountId: input.accountId,
        itemId: input.itemId,
        outboxId: input.outboxId,
        actor: input.actor,
        decision: input.decision,
        reason: input.reason,
        meta: input.meta,
        timestamp: input.timestamp,
      });
      const mapped: SocialTriageAuditEntry = {
        id: record.id,
        timestamp: record.timestamp,
        eventType: record.eventType as SocialTriageAuditEventType,
        accountId: record.accountId ?? input.accountId,
        itemId: record.itemId,
        outboxId: record.outboxId,
        actor: record.actor,
        decision: record.decision,
        reason: record.reason,
        meta: record.meta,
      };
      this.memory.auditEntries.unshift(mapped);
      if (this.memory.auditEntries.length > MAX_AUDIT_ENTRIES_IN_MEMORY) {
        this.memory.auditEntries.length = MAX_AUDIT_ENTRIES_IN_MEMORY;
      }
      return mapped;
    } catch (err) {
      logger.warn('[PersistentSocialTriageStore] TriageAuditService.appendEvent failed; using disk fallback:', err);
      const entry = await this.memory.appendAuditLog(input);
      this.saveDiskSnapshot(entry.timestamp);
      return entry;
    }
  }

  public async listAuditLog(limit = 100): Promise<SocialTriageAuditEntry[]> {
    this.ensureDiskLoaded();
    try {
      const records = await this.audit.listEvents({ limit });
      return records.map((r) => ({
        id: r.id,
        timestamp: r.timestamp,
        eventType: r.eventType as SocialTriageAuditEventType,
        accountId: r.accountId ?? '',
        itemId: r.itemId,
        outboxId: r.outboxId,
        actor: r.actor,
        decision: r.decision,
        reason: r.reason,
        meta: r.meta,
      }));
    } catch {
      return this.memory.listAuditLog(limit);
    }
  }

  public async syncAutoStockPolicyRule(account: SocialAccount, now = Date.now()): Promise<void> {
    await this.memory.syncAutoStockPolicyRule(account, now);
    try {
      const ruleId = `social_auto_stock:${account.id}`;
      const channel = account.provider === 'messenger' ? 'facebook' : account.provider;
      const enabled =
        account.sendMode === 'approved_and_auto_stock' &&
        account.autoStockReply.enabled &&
        account.banRiskConsent.accepted &&
        !account.sendKillSwitch;

      await this.repo.upsertPolicyRule({
        id: ruleId,
        accountId: null,
        channel,
        ruleKind: 'whitelist_auto',
        triageClass: account.autoStockReply.allowedClasses.includes('noise') ? 'noise' : null,
        senderPattern: null,
        intentTag: account.autoStockReply.allowedClasses.join(','),
        minConfidence: 0.92,
        replyTemplate: account.autoStockReply.template,
        maxPerDay: 10,
        enabled,
        expiresAt: null,
        updatedAt: now,
      });
    } catch (err) {
      logger.warn('[PersistentSocialTriageStore] Failed to sync triage_policy_rules:', err);
    }
  }

  public async syncBrowserConsent(account: SocialAccount): Promise<void> {
    try {
      const autonomyMode =
        !account.banRiskConsent.accepted || account.sendKillSwitch
          ? 'read_only'
          : account.sendMode === 'approved_and_auto_stock'
            ? 'whitelisted_auto'
            : account.sendMode === 'approved_send'
              ? 'ask_all'
              : 'read_only';
      await this.repo.setBrowserAutoSendConsent(
        account.id,
        account.banRiskConsent.accepted ? account.banRiskConsent.acceptedAt : null,
        autonomyMode
      );
    } catch (err) {
      logger.warn('[PersistentSocialTriageStore] Failed to sync browser consent to eco_connected_accounts:', err);
    }
  }

  /**
   * Fail-closed server-side validation of a human-approved Social Browser send against `triage_reply_outbox`.
   * Rejects fabricated approvalIds, non-approved/already-sent records (replay protection),
   * account/channel/recipient/body mismatches, and tampered `previewBindingHash` values.
   */
  public async verifyApprovedOutbox(params: VerifyApprovedOutboxParams): Promise<VerifyApprovedOutboxResult> {
    const approvalId = params.approvalId.trim();
    if (!approvalId) {
      return { valid: false, reason: 'approval_id_missing' };
    }
    if (params.outboxId?.trim() && params.outboxId.trim() !== approvalId) {
      return { valid: false, reason: 'approval_outbox_id_mismatch' };
    }

    let outbox: Awaited<ReturnType<TriageRepository['getReplyOutbox']>>;
    try {
      outbox = await this.repo.getReplyOutbox(approvalId);
    } catch (err) {
      logger.warn('[PersistentSocialTriageStore] Failed looking up approval record; failing closed:', err);
      return { valid: false, reason: 'approval_lookup_failed' };
    }

    if (!outbox) {
      return { valid: false, reason: 'approval_record_not_found' };
    }
    if (outbox.status !== 'approved') {
      return { valid: false, reason: `approval_not_in_approved_status:${outbox.status}` };
    }
    if (outbox.accountId !== params.accountId) {
      return { valid: false, reason: 'approval_account_mismatch' };
    }
    if (outbox.sendChannel !== 'browser_automation') {
      return { valid: false, reason: 'approval_channel_mismatch' };
    }

    const approvedBody = sanitizeDraftText(outbox.approvedBody ?? outbox.draftBody);
    const requestedBody = sanitizeDraftText(params.text);
    if (!approvedBody || approvedBody !== requestedBody) {
      return { valid: false, reason: 'approval_text_mismatch' };
    }

    const storedRecipient = outbox.recipientId.trim().toLowerCase();
    const reqContact = (params.contactId?.trim() || params.intendedRecipient.trim()).toLowerCase();
    const reqIntended = params.intendedRecipient.trim().toLowerCase();
    if (storedRecipient !== reqContact && storedRecipient !== reqIntended) {
      return { valid: false, reason: 'approval_recipient_mismatch' };
    }

    const parentEvent = await this.repo.getInboxEvent(outbox.itemId).catch((): null => null);
    if (parentEvent) {
      const recomputed = computeReplyPreviewBindingHash({
        channel: outbox.channel,
        accountId: outbox.accountId,
        recipientId: outbox.recipientId,
        threadId: outbox.threadId,
        inReplyToExternalId: parentEvent.externalId,
        subject: outbox.subject,
        bodyText: approvedBody,
      });
      if (recomputed !== outbox.previewBindingHash || outbox.approvedBindingHash !== recomputed) {
        return { valid: false, reason: 'preview_binding_hash_mismatch' };
      }
    }

    return {
      valid: true,
      outboxId: outbox.id,
      itemId: outbox.itemId,
    };
  }

  public async recordOutboxTransition(input: UpsertOutboxRecordInput): Promise<void> {
    await this.memory.recordOutboxTransition(input);
    try {
      const db = await this.repo.getDriver();
      const now = input.now ?? Date.now();
      const existing = db.prepare('SELECT 1 FROM triage_reply_outbox WHERE id = ? LIMIT 1').get(input.id);
      if (existing) {
        db.prepare(
          `UPDATE triage_reply_outbox
           SET status = ?,
               last_error = ?,
               sent_at = COALESCE(?, sent_at),
               updated_at = ?
           WHERE id = ?`
        ).run(input.status, input.lastError ?? null, input.sentAt ?? null, now, input.id);
        return;
      }

      if (!input.itemId) return;
      const parentExists = db.prepare('SELECT 1 FROM eco_inbox_events WHERE id = ? LIMIT 1').get(input.itemId);
      if (!parentExists) return;
      const channel = input.provider === 'messenger' ? 'facebook' : input.provider;
      const bindingHash = crypto
        .createHash('sha256')
        .update(JSON.stringify([input.accountId, input.recipientId, input.body]))
        .digest('hex');

      db.prepare(
        `INSERT INTO triage_reply_outbox (
          id, item_id, account_id, channel, send_channel, recipient_id, idempotency_key,
          draft_body, approved_body, preview_binding_hash, approved_binding_hash,
          policy_tier, status, approved_by, last_error, sent_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'browser_automation', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          status = excluded.status,
          last_error = excluded.last_error,
          sent_at = COALESCE(excluded.sent_at, triage_reply_outbox.sent_at),
          updated_at = excluded.updated_at`
      ).run(
        input.id,
        input.itemId,
        input.accountId,
        channel,
        input.recipientId,
        input.idempotencyKey,
        input.body,
        input.body,
        bindingHash,
        bindingHash,
        input.policyTier,
        input.status,
        input.approvedBy ?? null,
        input.lastError ?? null,
        input.sentAt ?? null,
        now,
        now
      );
    } catch (err) {
      logger.warn('[PersistentSocialTriageStore] Failed to persist triage_reply_outbox transition:', err);
    }
  }
}
