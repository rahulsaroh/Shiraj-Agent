/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'node:crypto';
import {
  ALWAYS_READ_ONLY_INGESTION_MODES,
  MAX_INBOX_SNIPPET_LENGTH,
  MAX_INBOX_SUBJECT_LENGTH,
  MAX_TRIAGE_SUMMARY_LENGTH,
  READ_ONLY_INGESTION_MODES,
  READ_ONLY_PROVIDERS,
  RULE_AUTO_DISABLE_REJECTIONS,
  WEB_BROWSER_MIRROR_PROVIDERS,
  type AccountAutonomyMode,
  type AccountCapability,
  type AccountDailyHighlight,
  type ConnectedAccountStatus,
  type EcoAccountDailyRollup,
  type EcoConnectedAccount,
  type EcoDailyPersonalDigest,
  type EcoInboxEvent,
  type EnsureConnectedAccountInput,
  type InboxEventProvider,
  type InboxIngestionMode,
  type InboxItemKind,
  type InsertInboxEventInput,
  type InsertInboxEventResult,
  type PersonalAccountChannel,
  type PersonalAccountDomain,
  type PersonalAccountProvider,
  type PersonalDigestApprovalsSummary,
  type PersonalDigestDomainSummary,
  type PersonalDigestHealthSummary,
  type TriageCategory,
  type TriageChannel,
  type TriageGuardrailCheck,
  type TriageOutboxStatus,
  type TriagePolicyRule,
  type TriagePolicyTier,
  type TriageRateLimitRecord,
  type TriageReplyOutbox,
  type TriageRiskFlag,
  type TriageRuleKind,
  type TriageSendChannel,
  type TriageTriagedBy,
} from '@/common/triage/types';
import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import { MIGRATIONS_V50 } from '@process/services/database/migrations/migrationsV50';
import { MIGRATIONS_V51 } from '@process/services/database/migrations/migrationsV51';
import { MIGRATIONS_V52 } from '@process/services/database/migrations/migrationsV52';
import { orgStorageService } from '@process/services/org/orgStorageService';

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function dateKeyFromMs(ts: number): string {
  return new Date(ts).toISOString().slice(0, 10);
}

function inferInboxDomain(
  channel: TriageChannel,
  provider: InboxEventProvider
): Exclude<PersonalAccountDomain, 'health'> {
  if (channel === 'mail') return 'mail';
  if (channel === 'whatsapp' || provider === 'messenger_web') return 'messaging';
  return 'social';
}

function defaultCapabilitiesFor(
  domain: PersonalAccountDomain,
  ingestionMode: InboxIngestionMode,
  provider: PersonalAccountProvider
): AccountCapability[] {
  if (domain === 'health') return ['read_health'];
  if (READ_ONLY_INGESTION_MODES.has(ingestionMode) || READ_ONLY_PROVIDERS.has(provider)) {
    return ['read_notifications', 'read_messages'];
  }
  return ['read_notifications', 'read_messages'];
}

function enforceReadOnlySafety(
  ingestionMode: InboxIngestionMode,
  provider: PersonalAccountProvider,
  requestedAutonomy: AccountAutonomyMode | undefined,
  requestedCapabilities: AccountCapability[] | undefined,
  domain: PersonalAccountDomain,
  browserAutosendConsentAt: number | null
): { autonomyMode: AccountAutonomyMode; capabilities: AccountCapability[] } {
  const isWebBrowserMirror = ingestionMode === 'web_notification_mirror' || WEB_BROWSER_MIRROR_PROVIDERS.has(provider);
  const hasBrowserConsent = typeof browserAutosendConsentAt === 'number' && browserAutosendConsentAt > 0;
  const mustBeReadOnly =
    ALWAYS_READ_ONLY_INGESTION_MODES.has(ingestionMode) ||
    (isWebBrowserMirror && !hasBrowserConsent) ||
    (!isWebBrowserMirror && (READ_ONLY_INGESTION_MODES.has(ingestionMode) || READ_ONLY_PROVIDERS.has(provider)));

  const baseCaps = requestedCapabilities?.length
    ? [...requestedCapabilities]
    : defaultCapabilitiesFor(domain, ingestionMode, provider);

  if (mustBeReadOnly) {
    return {
      autonomyMode: 'read_only',
      capabilities: baseCaps.filter((cap) => cap !== 'send_reply'),
    };
  }
  return {
    autonomyMode: requestedAutonomy ?? (isWebBrowserMirror ? 'read_only' : 'ask_all'),
    capabilities: baseCaps,
  };
}

/** Deterministic dedup ID for mirror/notification events lacking a stable platform message ID. */
export function computeInboxEventDedupId(params: {
  channel: TriageChannel;
  accountId: string;
  senderKey: string;
  receivedAt: number;
  bodySnippet: string;
}): string {
  const minuteBucket = Math.floor(params.receivedAt / 60_000);
  const normalizedSender = params.senderKey.trim().toLowerCase();
  const normalizedSnippet = params.bodySnippet.trim().slice(0, 64).toLowerCase();
  const seed = `${params.channel}|${params.accountId}|${normalizedSender}|${minuteBucket}|${normalizedSnippet}`;
  return `mirror_${crypto.createHash('sha256').update(seed).digest('hex').slice(0, 24)}`;
}

/** Canonical preview-binding hash for TOCTOU outbound reply approval verification. */
export function computeReplyPreviewBindingHash(payload: {
  channel: TriageChannel;
  accountId: string;
  recipientId: string;
  threadId: string | null;
  inReplyToExternalId: string;
  subject: string | null;
  bodyText: string;
}): string {
  const canonical = JSON.stringify({
    channel: payload.channel,
    accountId: payload.accountId,
    recipientId: payload.recipientId,
    threadId: payload.threadId ?? '',
    inReplyToExternalId: payload.inReplyToExternalId,
    subject: (payload.subject ?? '').trim(),
    bodyText: payload.bodyText.trim(),
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export class TriageRepository {
  private static instance: TriageRepository | null = null;
  private customDriver: ISqliteDriver | null = null;
  private initializedDrivers = new WeakSet<ISqliteDriver>();

  constructor(driver?: ISqliteDriver) {
    if (driver) {
      this.customDriver = driver;
    }
  }

  public static getInstance(): TriageRepository {
    if (!TriageRepository.instance) {
      TriageRepository.instance = new TriageRepository();
    }
    return TriageRepository.instance;
  }

  public static setInstance(instance: TriageRepository | null): void {
    TriageRepository.instance = instance;
  }

  public async getDriver(): Promise<ISqliteDriver> {
    const db = this.customDriver ?? (await orgStorageService.getDriver());
    this.ensureSchema(db);
    return db;
  }

  public ensureSchema(db: ISqliteDriver): void {
    if (this.initializedDrivers.has(db)) return;
    const fkWasOn = Number(db.pragma('foreign_keys', { simple: true }) ?? 0) !== 0;
    if (fkWasOn) {
      db.pragma('foreign_keys = OFF');
    }
    try {
      db.transaction(() => {
        for (const m of MIGRATIONS_V50) m.up(db);
        for (const m of MIGRATIONS_V51) m.up(db);
        for (const m of MIGRATIONS_V52) m.up(db);
        const fkViolations = db.pragma('foreign_key_check') as unknown[];
        if (fkViolations.length > 0) {
          throw new Error(`[TriageRepository] Foreign key check failed (${fkViolations.length} violation(s)).`);
        }
      })();
      this.initializedDrivers.add(db);
    } finally {
      if (fkWasOn) {
        db.pragma('foreign_keys = ON');
      }
    }
  }

  // ─── Connected Accounts (eco_connected_accounts) ──────────────────────────

  public async ensureConnectedAccount(input: EnsureConnectedAccountInput): Promise<EcoConnectedAccount> {
    const db = await this.getDriver();
    const now = Date.now();
    const id = input.id?.trim() || `${input.provider}:${input.externalAccountId.trim()}`;
    const connectorId = input.connectorId?.trim() || `${input.provider}:${input.externalAccountId.trim()}`;

    const existing = db
      .prepare(
        'SELECT * FROM eco_connected_accounts WHERE id = ? OR (provider = ? AND external_account_id = ?) LIMIT 1'
      )
      .get(id, input.provider, input.externalAccountId.trim()) as Record<string, unknown> | undefined;

    const browserAutosendConsentAt =
      input.browserAutosendConsentAt !== undefined
        ? input.browserAutosendConsentAt
        : existing && existing.browser_autosend_consent_at != null
          ? Number(existing.browser_autosend_consent_at)
          : null;

    const { autonomyMode, capabilities } = enforceReadOnlySafety(
      input.ingestionMode,
      input.provider,
      input.autonomyMode ?? (existing ? (String(existing.autonomy_mode) as AccountAutonomyMode) : undefined),
      input.capabilities ??
        (existing ? parseJson<AccountCapability[]>(existing.capabilities_json as string, []) : undefined),
      input.domain,
      browserAutosendConsentAt
    );

    const record: EcoConnectedAccount = {
      id: existing ? String(existing.id) : id,
      domain: input.domain,
      channel: input.channel,
      provider: input.provider,
      externalAccountId: input.externalAccountId.trim(),
      accountHandle: input.accountHandle.trim(),
      displayName: input.displayName.trim() || input.accountHandle.trim(),
      ingestionMode: input.ingestionMode,
      capabilities,
      autonomyMode,
      browserAutosendConsentAt,
      credentialVaultId:
        input.credentialVaultId !== undefined
          ? input.credentialVaultId
          : existing
            ? ((existing.credential_vault_id as string | null) ?? null)
            : null,
      connectorId,
      pollIntervalMin: Math.max(
        5,
        Math.round(input.pollIntervalMin ?? (existing ? Number(existing.poll_interval_min) : 15))
      ),
      syncCursor:
        input.syncCursor !== undefined
          ? input.syncCursor
          : existing
            ? ((existing.sync_cursor as string | null) ?? null)
            : null,
      enabled: input.enabled !== undefined ? input.enabled : existing ? Boolean(existing.enabled) : true,
      status: input.status ?? (existing ? (String(existing.status) as ConnectedAccountStatus) : 'live'),
      lastSyncedAt:
        input.lastSyncedAt !== undefined
          ? input.lastSyncedAt
          : existing && existing.last_synced_at != null
            ? Number(existing.last_synced_at)
            : null,
      lastError:
        input.lastError !== undefined
          ? input.lastError
          : existing
            ? ((existing.last_error as string | null) ?? null)
            : null,
      createdAt: existing ? Number(existing.created_at) : now,
      updatedAt: now,
    };

    db.prepare(
      `INSERT INTO eco_connected_accounts (
         id, domain, channel, provider, external_account_id, account_handle, display_name,
         ingestion_mode, capabilities_json, autonomy_mode, browser_autosend_consent_at,
         credential_vault_id, connector_id, poll_interval_min, sync_cursor, enabled, status,
         last_synced_at, last_error, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         domain = excluded.domain,
         channel = excluded.channel,
         account_handle = excluded.account_handle,
         display_name = excluded.display_name,
         ingestion_mode = excluded.ingestion_mode,
         capabilities_json = excluded.capabilities_json,
         autonomy_mode = excluded.autonomy_mode,
         browser_autosend_consent_at = excluded.browser_autosend_consent_at,
         credential_vault_id = excluded.credential_vault_id,
         connector_id = excluded.connector_id,
         poll_interval_min = excluded.poll_interval_min,
         sync_cursor = excluded.sync_cursor,
         enabled = excluded.enabled,
         status = excluded.status,
         last_synced_at = excluded.last_synced_at,
         last_error = excluded.last_error,
         updated_at = excluded.updated_at`
    ).run(
      record.id,
      record.domain,
      record.channel,
      record.provider,
      record.externalAccountId,
      record.accountHandle,
      record.displayName,
      record.ingestionMode,
      JSON.stringify(record.capabilities),
      record.autonomyMode,
      record.browserAutosendConsentAt,
      record.credentialVaultId,
      record.connectorId,
      record.pollIntervalMin,
      record.syncCursor,
      record.enabled ? 1 : 0,
      record.status,
      record.lastSyncedAt,
      record.lastError,
      record.createdAt,
      record.updatedAt
    );

    return record;
  }

  /**
   * Record or revoke explicit user ban-risk consent for browser-based outbound sends
   * on a `web_notification_mirror` account (`whatsapp_web` / `instagram_web` / `facebook_web` / `messenger_web`).
   * Revoking consent (`consentedAt = null`) immediately reverts the account to `read_only`.
   */
  public async setBrowserAutoSendConsent(
    accountId: string,
    consentedAt: number | null,
    autonomyMode?: AccountAutonomyMode
  ): Promise<EcoConnectedAccount | null> {
    const existing = await this.getConnectedAccount(accountId);
    if (!existing) return null;
    const nextCaps = new Set<AccountCapability>(existing.capabilities);
    if (consentedAt !== null && consentedAt > 0) {
      nextCaps.add('send_reply');
    } else {
      nextCaps.delete('send_reply');
    }
    return this.ensureConnectedAccount({
      ...existing,
      browserAutosendConsentAt: consentedAt,
      autonomyMode: consentedAt !== null && consentedAt > 0 ? (autonomyMode ?? 'ask_all') : 'read_only',
      capabilities: Array.from(nextCaps),
    });
  }

  public async getConnectedAccount(id: string): Promise<EcoConnectedAccount | null> {
    const db = await this.getDriver();
    const row = db.prepare('SELECT * FROM eco_connected_accounts WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? mapConnectedAccountRow(row) : null;
  }

  public async listConnectedAccounts(filter?: {
    domain?: PersonalAccountDomain;
    channel?: PersonalAccountChannel;
    provider?: PersonalAccountProvider;
    enabledOnly?: boolean;
  }): Promise<EcoConnectedAccount[]> {
    const db = await this.getDriver();
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filter?.domain) {
      clauses.push('domain = ?');
      params.push(filter.domain);
    }
    if (filter?.channel) {
      clauses.push('channel = ?');
      params.push(filter.channel);
    }
    if (filter?.provider) {
      clauses.push('provider = ?');
      params.push(filter.provider);
    }
    if (filter?.enabledOnly) {
      clauses.push('enabled = 1');
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db
      .prepare(`SELECT * FROM eco_connected_accounts ${where} ORDER BY domain ASC, display_name ASC`)
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map(mapConnectedAccountRow);
  }

  public async updateAccountSyncState(
    accountId: string,
    patch: {
      status?: ConnectedAccountStatus;
      syncCursor?: string | null;
      lastSyncedAt?: number | null;
      lastError?: string | null;
    }
  ): Promise<boolean> {
    const db = await this.getDriver();
    const existing = await this.getConnectedAccount(accountId);
    if (!existing) return false;
    const res = db
      .prepare(
        `UPDATE eco_connected_accounts
         SET status = ?, sync_cursor = ?, last_synced_at = ?, last_error = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        patch.status ?? existing.status,
        patch.syncCursor !== undefined ? patch.syncCursor : existing.syncCursor,
        patch.lastSyncedAt !== undefined ? patch.lastSyncedAt : existing.lastSyncedAt,
        patch.lastError !== undefined ? patch.lastError : existing.lastError,
        Date.now(),
        accountId
      );
    return (res.changes ?? 0) > 0;
  }

  public async deleteConnectedAccount(accountId: string): Promise<boolean> {
    const db = await this.getDriver();
    const res = db.prepare('DELETE FROM eco_connected_accounts WHERE id = ?').run(accountId);
    return (res.changes ?? 0) > 0;
  }

  // ─── Inbound Inbox Events (eco_inbox_events) ──────────────────────────────

  /**
   * Insert a normalized inbound message/notification/comment into `eco_inbox_events`
   * with idempotent deduplication on `UNIQUE(account_id, external_id)`.
   *
   * Used by both API adapters and the in-app Social Browser (`source: 'web_notification_mirror'`,
   * providers `'whatsapp_web' | 'instagram_web' | 'facebook_web' | 'messenger_web'`).
   */
  public async insertInboxEvent(input: InsertInboxEventInput): Promise<InsertInboxEventResult> {
    const db = await this.getDriver();
    const now = Date.now();
    const receivedAt =
      typeof input.receivedAt === 'number' && Number.isFinite(input.receivedAt) ? input.receivedAt : now;
    const dateKey = input.dateKey?.trim().slice(0, 10) || dateKeyFromMs(receivedAt);
    const domain = input.domain ?? inferInboxDomain(input.channel, input.provider);
    const source: InboxIngestionMode =
      input.source ?? (READ_ONLY_PROVIDERS.has(input.provider) ? 'web_notification_mirror' : 'official_api');

    if (input.autoEnsureAccount) {
      const existingAcct = await this.getConnectedAccount(input.accountId);
      if (!existingAcct) {
        await this.ensureConnectedAccount({
          id: input.accountId,
          domain,
          channel: input.channel,
          provider: input.provider,
          externalAccountId: input.autoEnsureAccount.externalAccountId,
          accountHandle: input.autoEnsureAccount.accountHandle,
          displayName: input.autoEnsureAccount.displayName,
          ingestionMode: source,
          status: 'live',
          lastSyncedAt: now,
        });
      }
    }

    const bodySnippet = (input.bodySnippet ?? '').slice(0, MAX_INBOX_SNIPPET_LENGTH);
    const subject = input.subject != null ? input.subject.slice(0, MAX_INBOX_SUBJECT_LENGTH) : null;
    const summary = input.summary != null ? input.summary.slice(0, MAX_TRIAGE_SUMMARY_LENGTH) : null;
    const senderName = (input.senderName ?? '').trim();
    const senderHandle = input.senderHandle?.trim() || null;
    const senderId = input.senderId?.trim() || null;

    const externalId =
      input.externalId?.trim() ||
      computeInboxEventDedupId({
        channel: input.channel,
        accountId: input.accountId,
        senderKey: senderId || senderHandle || senderName || 'unknown',
        receivedAt,
        bodySnippet,
      });

    const id = input.id?.trim() || `inbox_${crypto.randomUUID().slice(0, 16)}`;
    const res = db
      .prepare(
        `INSERT OR IGNORE INTO eco_inbox_events (
           id, account_id, domain, channel, provider, source, item_kind, external_id,
           thread_id, sender_id, sender_name, sender_handle, subject, body_snippet,
           received_at, date_key, reply_window_expires_at, is_unread, category,
           confidence, intent_tag, summary, triage_reason, triaged_by, risk_flags,
           user_feedback_category, deep_link_url, dismissed_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL, ?, ?)`
      )
      .run(
        id,
        input.accountId,
        domain,
        input.channel,
        input.provider,
        source,
        input.itemKind,
        externalId,
        input.threadId ?? null,
        senderId,
        senderName,
        senderHandle,
        subject,
        bodySnippet,
        receivedAt,
        dateKey,
        input.replyWindowExpiresAt ?? null,
        input.isUnread === false ? 0 : 1,
        input.category ?? 'pending',
        input.confidence ?? null,
        input.intentTag ?? null,
        summary,
        input.triageReason ?? null,
        input.triagedBy ?? 'pending',
        JSON.stringify(input.riskFlags ?? []),
        input.deepLinkUrl ?? null,
        now,
        now
      );

    const row = db
      .prepare('SELECT * FROM eco_inbox_events WHERE account_id = ? AND external_id = ? LIMIT 1')
      .get(input.accountId, externalId) as Record<string, unknown>;

    return {
      event: mapInboxEventRow(row),
      inserted: (res.changes ?? 0) > 0,
    };
  }

  public async getInboxEvent(id: string): Promise<EcoInboxEvent | null> {
    const db = await this.getDriver();
    const row = db.prepare('SELECT * FROM eco_inbox_events WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? mapInboxEventRow(row) : null;
  }

  public async listInboxEvents(filter?: {
    accountId?: string;
    channel?: TriageChannel;
    dateKey?: string;
    category?: TriageCategory;
    unreadOnly?: boolean;
    limit?: number;
  }): Promise<EcoInboxEvent[]> {
    const db = await this.getDriver();
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filter?.accountId) {
      clauses.push('account_id = ?');
      params.push(filter.accountId);
    }
    if (filter?.channel) {
      clauses.push('channel = ?');
      params.push(filter.channel);
    }
    if (filter?.dateKey) {
      clauses.push('date_key = ?');
      params.push(filter.dateKey);
    }
    if (filter?.category) {
      clauses.push('category = ?');
      params.push(filter.category);
    }
    if (filter?.unreadOnly) {
      clauses.push('is_unread = 1');
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.max(1, Math.min(1000, filter?.limit ?? 200));
    const rows = db
      .prepare(`SELECT * FROM eco_inbox_events ${where} ORDER BY received_at DESC LIMIT ?`)
      .all(...params, limit) as Array<Record<string, unknown>>;
    return rows.map(mapInboxEventRow);
  }

  public async updateInboxEventTriage(
    eventId: string,
    patch: {
      category: TriageCategory;
      confidence: number | null;
      intentTag?: string | null;
      summary?: string | null;
      triageReason?: string | null;
      triagedBy: TriageTriagedBy;
      riskFlags?: TriageRiskFlag[];
    }
  ): Promise<boolean> {
    const db = await this.getDriver();
    const res = db
      .prepare(
        `UPDATE eco_inbox_events
         SET category = ?, confidence = ?, intent_tag = ?, summary = ?,
             triage_reason = ?, triaged_by = ?, risk_flags = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        patch.category,
        patch.confidence,
        patch.intentTag ?? null,
        patch.summary != null ? patch.summary.slice(0, MAX_TRIAGE_SUMMARY_LENGTH) : null,
        patch.triageReason ?? null,
        patch.triagedBy,
        JSON.stringify(patch.riskFlags ?? []),
        Date.now(),
        eventId
      );
    return (res.changes ?? 0) > 0;
  }

  public async recordUserTriageFeedback(
    eventId: string,
    feedbackCategory: Exclude<TriageCategory, 'pending'>
  ): Promise<boolean> {
    const db = await this.getDriver();
    const res = db
      .prepare(
        `UPDATE eco_inbox_events
         SET user_feedback_category = ?, category = ?, triaged_by = 'user', updated_at = ?
         WHERE id = ?`
      )
      .run(feedbackCategory, feedbackCategory, Date.now(), eventId);
    return (res.changes ?? 0) > 0;
  }

  public async pruneOldInboxEvents(olderThanMs: number): Promise<number> {
    const db = await this.getDriver();
    const res = db.prepare('DELETE FROM eco_inbox_events WHERE received_at < ?').run(olderThanMs);
    return Number(res.changes ?? 0);
  }

  // ─── Policy Rules (triage_policy_rules) ───────────────────────────────────

  public async upsertPolicyRule(
    input: Omit<TriagePolicyRule, 'id' | 'triageClass' | 'consecutiveRejections' | 'createdAt' | 'updatedAt'> & {
      id?: string;
      triageClass?: Exclude<TriageCategory, 'pending'> | null;
      consecutiveRejections?: number;
      createdAt?: number;
      updatedAt?: number;
    }
  ): Promise<TriagePolicyRule> {
    if (
      input.ruleKind === 'whitelist_auto' &&
      (input.triageClass === 'urgent' || input.triageClass === 'needs_reply')
    ) {
      throw new Error(
        `Policy violation: whitelist_auto rules cannot target "${input.triageClass}" messages (auto-send is forbidden for urgent and needs_reply).`
      );
    }
    const db = await this.getDriver();
    const now = Date.now();
    const record: TriagePolicyRule = {
      id: input.id?.trim() || `rule_${crypto.randomUUID().slice(0, 12)}`,
      accountId: input.accountId ?? null,
      channel: input.channel ?? null,
      ruleKind: input.ruleKind,
      triageClass: input.triageClass ?? null,
      senderPattern: input.senderPattern?.trim() || null,
      intentTag: input.intentTag?.trim() || null,
      minConfidence: Math.max(0.9, Math.min(1.0, input.minConfidence ?? 0.92)),
      replyTemplate: input.replyTemplate ?? null,
      maxPerDay: Math.max(1, Math.min(100, Math.round(input.maxPerDay ?? 10))),
      consecutiveRejections: input.consecutiveRejections ?? 0,
      enabled: input.enabled,
      expiresAt: input.expiresAt ?? null,
      createdAt: input.createdAt ?? now,
      updatedAt: input.updatedAt ?? now,
    };

    db.prepare(
      `INSERT INTO triage_policy_rules (
         id, account_id, channel, rule_kind, triage_class, sender_pattern, intent_tag,
         min_confidence, reply_template, max_per_day, consecutive_rejections,
         enabled, expires_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         account_id = excluded.account_id,
         channel = excluded.channel,
         rule_kind = excluded.rule_kind,
         triage_class = excluded.triage_class,
         sender_pattern = excluded.sender_pattern,
         intent_tag = excluded.intent_tag,
         min_confidence = excluded.min_confidence,
         reply_template = excluded.reply_template,
         max_per_day = excluded.max_per_day,
         consecutive_rejections = excluded.consecutive_rejections,
         enabled = excluded.enabled,
         expires_at = excluded.expires_at,
         updated_at = excluded.updated_at`
    ).run(
      record.id,
      record.accountId,
      record.channel,
      record.ruleKind,
      record.triageClass,
      record.senderPattern,
      record.intentTag,
      record.minConfidence,
      record.replyTemplate,
      record.maxPerDay,
      record.consecutiveRejections,
      record.enabled ? 1 : 0,
      record.expiresAt,
      record.createdAt,
      record.updatedAt
    );

    return record;
  }

  public async listPolicyRules(filter?: {
    accountId?: string;
    channel?: TriageChannel;
    enabledOnly?: boolean;
  }): Promise<TriagePolicyRule[]> {
    const db = await this.getDriver();
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filter?.accountId) {
      clauses.push('(account_id IS NULL OR account_id = ?)');
      params.push(filter.accountId);
    }
    if (filter?.channel) {
      clauses.push('(channel IS NULL OR channel = ?)');
      params.push(filter.channel);
    }
    if (filter?.enabledOnly) {
      clauses.push('enabled = 1');
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db
      .prepare(`SELECT * FROM triage_policy_rules ${where} ORDER BY created_at DESC`)
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map(mapPolicyRuleRow);
  }

  /** Increment rule rejection count; auto-disables rule at 3 consecutive rejections (L4 anomaly tripwire). */
  public async incrementRuleRejection(ruleId: string): Promise<{ count: number; autoDisabled: boolean }> {
    const db = await this.getDriver();
    const row = db.prepare('SELECT consecutive_rejections FROM triage_policy_rules WHERE id = ?').get(ruleId) as
      | { consecutive_rejections: number }
      | undefined;
    if (!row) return { count: 0, autoDisabled: false };
    const nextCount = Number(row.consecutive_rejections) + 1;
    const autoDisabled = nextCount >= RULE_AUTO_DISABLE_REJECTIONS;
    db.prepare(
      `UPDATE triage_policy_rules
       SET consecutive_rejections = ?, enabled = CASE WHEN ? THEN 0 ELSE enabled END, updated_at = ?
       WHERE id = ?`
    ).run(nextCount, autoDisabled ? 1 : 0, Date.now(), ruleId);
    return { count: nextCount, autoDisabled };
  }

  // ─── Reply Outbox (triage_reply_outbox) ───────────────────────────────────

  public async enqueueReplyOutbox(input: {
    id?: string;
    itemId: string;
    accountId: string;
    channel: TriageChannel;
    sendChannel?: TriageSendChannel;
    recipientId: string;
    threadId?: string | null;
    idempotencyKey: string;
    subject?: string | null;
    draftBody: string;
    previewBindingHash: string;
    policyTier: TriagePolicyTier;
    matchedRuleId?: string | null;
    guardrailChecks?: TriageGuardrailCheck[];
    status?: TriageOutboxStatus;
    graceUntil?: number | null;
  }): Promise<{ record: TriageReplyOutbox; inserted: boolean }> {
    const db = await this.getDriver();
    const now = Date.now();
    const id = input.id?.trim() || `outbox_${crypto.randomUUID().slice(0, 14)}`;
    const sendChannel: TriageSendChannel = input.sendChannel ?? 'official_api';
    const status: TriageOutboxStatus =
      input.status ??
      (input.policyTier === 'auto_send' ? 'queued_auto' : input.policyTier === 'never' ? 'draft' : 'pending_approval');

    const res = db
      .prepare(
        `INSERT OR IGNORE INTO triage_reply_outbox (
           id, item_id, account_id, channel, send_channel, recipient_id, thread_id, idempotency_key,
           subject, draft_body, approved_body, preview_binding_hash, approved_binding_hash,
           policy_tier, matched_rule_id, guardrail_checks, status, human_edited, grace_until,
           send_attempt, side_effect_possible, next_retry_at, external_sent_id, last_error,
           approved_by, approved_channel, approved_at, sent_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL, ?, ?, ?, ?, 0, ?, 0, 0, NULL, NULL, NULL, NULL, NULL, NULL, NULL, ?, ?)`
      )
      .run(
        id,
        input.itemId,
        input.accountId,
        input.channel,
        sendChannel,
        input.recipientId,
        input.threadId ?? null,
        input.idempotencyKey,
        input.subject ?? null,
        input.draftBody,
        input.previewBindingHash,
        input.policyTier,
        input.matchedRuleId ?? null,
        JSON.stringify(input.guardrailChecks ?? []),
        status,
        input.graceUntil ?? null,
        now,
        now
      );

    const row = db
      .prepare('SELECT * FROM triage_reply_outbox WHERE idempotency_key = ? LIMIT 1')
      .get(input.idempotencyKey) as Record<string, unknown>;

    return {
      record: mapReplyOutboxRow(row),
      inserted: (res.changes ?? 0) > 0,
    };
  }

  public async getReplyOutbox(outboxId: string): Promise<TriageReplyOutbox | null> {
    const db = await this.getDriver();
    const row = db.prepare('SELECT * FROM triage_reply_outbox WHERE id = ?').get(outboxId) as
      | Record<string, unknown>
      | undefined;
    return row ? mapReplyOutboxRow(row) : null;
  }

  public async markOutboxOutcome(
    outboxId: string,
    status: 'unknown' | 'retry_wait' | 'failed_permanent' | 'rejected' | 'cancelled',
    opts?: { lastError?: string | null; nextRetryAt?: number | null; nowMs?: number }
  ): Promise<boolean> {
    const db = await this.getDriver();
    const now = opts?.nowMs ?? Date.now();
    const res = db
      .prepare(
        `UPDATE triage_reply_outbox
         SET status = ?, last_error = COALESCE(?, last_error), next_retry_at = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(status, opts?.lastError ?? null, opts?.nextRetryAt ?? null, now, outboxId);
    return (res.changes ?? 0) > 0;
  }

  public async approveReplyOutbox(params: {
    outboxId: string;
    approvedBody: string;
    approvedBindingHash: string;
    humanEdited: boolean;
    approvedBy: string;
    approvedChannel: string;
    nowMs?: number;
  }): Promise<boolean> {
    const db = await this.getDriver();
    const now = params.nowMs ?? Date.now();
    const res = db
      .prepare(
        `UPDATE triage_reply_outbox
         SET approved_body = ?, preview_binding_hash = ?, approved_binding_hash = ?,
             human_edited = ?, approved_by = ?, approved_channel = ?, approved_at = ?,
             status = 'approved', updated_at = ?
         WHERE id = ? AND status IN ('draft', 'pending_approval')`
      )
      .run(
        params.approvedBody,
        params.approvedBindingHash,
        params.approvedBindingHash,
        params.humanEdited ? 1 : 0,
        params.approvedBy,
        params.approvedChannel,
        now,
        now,
        params.outboxId
      );
    return (res.changes ?? 0) > 0;
  }

  /**
   * Atomic Compare-And-Swap lock for outbound dispatch:
   * prevents concurrent double-sends, enforces exact `preview_binding_hash` match,
   * honors `grace_until`, and supports `retry_wait` reclaim for `auto_send` rows.
   */
  public async tryClaimOutboxForSend(
    outboxId: string,
    expectedBindingHash: string,
    nowMs = Date.now()
  ): Promise<boolean> {
    const db = await this.getDriver();
    const res = db
      .prepare(
        `UPDATE triage_reply_outbox
         SET status = 'sending', send_attempt = send_attempt + 1,
             side_effect_possible = 1, updated_at = ?
         WHERE id = ?
           AND status IN ('approved', 'queued_auto', 'retry_wait')
           AND preview_binding_hash = ?
           AND (policy_tier = 'auto_send' OR approved_binding_hash = ?)
           AND (grace_until IS NULL OR grace_until <= ?)`
      )
      .run(nowMs, outboxId, expectedBindingHash, expectedBindingHash, nowMs);
    return (res.changes ?? 0) > 0;
  }

  public async markOutboxSent(outboxId: string, externalSentId: string, nowMs = Date.now()): Promise<boolean> {
    const db = await this.getDriver();
    const res = db
      .prepare(
        `UPDATE triage_reply_outbox
         SET status = 'sent', external_sent_id = ?, sent_at = ?, last_error = NULL, updated_at = ?
         WHERE id = ? AND status = 'sending'`
      )
      .run(externalSentId, nowMs, nowMs, outboxId);
    return (res.changes ?? 0) > 0;
  }

  /** Startup crash recovery: transition any in-flight `sending` records to `unknown` (never blind-retry). */
  public async recoverStuckSendingRecords(nowMs = Date.now()): Promise<number> {
    const db = await this.getDriver();
    const res = db
      .prepare(
        `UPDATE triage_reply_outbox
         SET status = 'unknown',
             last_error = COALESCE(last_error, 'Process restarted during send; verify in native app before resending.'),
             updated_at = ?
         WHERE status = 'sending'`
      )
      .run(nowMs);
    return Number(res.changes ?? 0);
  }

  public async listReplyOutbox(filter?: {
    accountId?: string;
    status?: TriageOutboxStatus;
    limit?: number;
  }): Promise<TriageReplyOutbox[]> {
    const db = await this.getDriver();
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filter?.accountId) {
      clauses.push('account_id = ?');
      params.push(filter.accountId);
    }
    if (filter?.status) {
      clauses.push('status = ?');
      params.push(filter.status);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.max(1, Math.min(500, filter?.limit ?? 100));
    const rows = db
      .prepare(`SELECT * FROM triage_reply_outbox ${where} ORDER BY created_at DESC LIMIT ?`)
      .all(...params, limit) as Array<Record<string, unknown>>;
    return rows.map(mapReplyOutboxRow);
  }

  // ─── Persistent Rate Limits (triage_rate_limits) ──────────────────────────

  public async getRateLimit(scopeKey: string): Promise<TriageRateLimitRecord | null> {
    const db = await this.getDriver();
    const row = db.prepare('SELECT * FROM triage_rate_limits WHERE scope_key = ?').get(scopeKey) as
      | Record<string, unknown>
      | undefined;
    return row ? mapRateLimitRow(row) : null;
  }

  public async incrementRateLimit(params: {
    scopeKey: string;
    windowExpiresAt: number;
    incrementConsecutiveAuto?: boolean;
    nowMs?: number;
  }): Promise<TriageRateLimitRecord> {
    const db = await this.getDriver();
    const now = params.nowMs ?? Date.now();
    const existing = await this.getRateLimit(params.scopeKey);
    const expired = !existing || existing.windowExpiresAt <= now;
    const nextCount = expired ? 1 : existing.count + 1;
    const nextConsec = params.incrementConsecutiveAuto
      ? expired
        ? 1
        : existing.consecutiveAuto + 1
      : expired
        ? 0
        : existing.consecutiveAuto;
    const nextExpiry = expired ? params.windowExpiresAt : Math.max(existing.windowExpiresAt, params.windowExpiresAt);

    db.prepare(
      `INSERT INTO triage_rate_limits (scope_key, count, last_sent_at, consecutive_auto, window_expires_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(scope_key) DO UPDATE SET
         count = excluded.count,
         last_sent_at = excluded.last_sent_at,
         consecutive_auto = excluded.consecutive_auto,
         window_expires_at = excluded.window_expires_at,
         updated_at = excluded.updated_at`
    ).run(params.scopeKey, nextCount, now, nextConsec, nextExpiry, now);

    return {
      scopeKey: params.scopeKey,
      count: nextCount,
      lastSentAt: now,
      consecutiveAuto: nextConsec,
      windowExpiresAt: nextExpiry,
      updatedAt: now,
    };
  }

  /**
   * Check and atomically reserve persistent per-account hourly send cap (default 10/hr)
   * and per-contact 24h auto-reply cap (default 1/24h) in `triage_rate_limits` inside a single SQLite transaction.
   */
  public async checkAndReserveSendQuota(params: {
    accountId: string;
    recipientId: string;
    isAutoReply: boolean;
    maxPerAccountPerHour?: number;
    maxAutoPerContactPer24h?: number;
    nowMs?: number;
  }): Promise<{
    allowed: boolean;
    reason?: string;
    accountHourlyCount: number;
    contactDailyAutoCount: number;
  }> {
    const db = await this.getDriver();
    const now = params.nowMs ?? Date.now();
    const maxPerHr = Math.max(1, params.maxPerAccountPerHour ?? 10);
    const maxPerContact24h = Math.max(1, params.maxAutoPerContactPer24h ?? 1);
    const hourBucket = new Date(now).toISOString().slice(0, 13).replace(/[-T:]/g, '');
    const accountScope = `acct:${params.accountId}:hr:${hourBucket}`;
    const contactScope = `rcpt:${params.accountId}:${params.recipientId.trim().toLowerCase()}:24h`;

    const reserveTx = db.transaction(() => {
      const readLimit = (scopeKey: string): TriageRateLimitRecord | null => {
        const row = db.prepare('SELECT * FROM triage_rate_limits WHERE scope_key = ?').get(scopeKey) as
          | Record<string, unknown>
          | undefined;
        return row ? mapRateLimitRow(row) : null;
      };

      const upsertLimit = (
        scopeKey: string,
        existing: TriageRateLimitRecord | null,
        windowExpiresAt: number,
        incrementConsecutiveAuto: boolean
      ): TriageRateLimitRecord => {
        const expired = !existing || existing.windowExpiresAt <= now;
        const nextCount = expired ? 1 : existing.count + 1;
        const nextConsec = incrementConsecutiveAuto
          ? expired
            ? 1
            : existing.consecutiveAuto + 1
          : expired
            ? 0
            : existing.consecutiveAuto;
        const nextExpiry = expired ? windowExpiresAt : Math.max(existing.windowExpiresAt, windowExpiresAt);

        db.prepare(
          `INSERT INTO triage_rate_limits (scope_key, count, last_sent_at, consecutive_auto, window_expires_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(scope_key) DO UPDATE SET
             count = excluded.count,
             last_sent_at = excluded.last_sent_at,
             consecutive_auto = excluded.consecutive_auto,
             window_expires_at = excluded.window_expires_at,
             updated_at = excluded.updated_at`
        ).run(scopeKey, nextCount, now, nextConsec, nextExpiry, now);

        return {
          scopeKey,
          count: nextCount,
          lastSentAt: now,
          consecutiveAuto: nextConsec,
          windowExpiresAt: nextExpiry,
          updatedAt: now,
        };
      };

      const acctRow = readLimit(accountScope);
      const currentAcctCount = acctRow && acctRow.windowExpiresAt > now ? acctRow.count : 0;
      const contactRow = readLimit(contactScope);
      const currentContactAuto = contactRow && contactRow.windowExpiresAt > now ? contactRow.count : 0;

      if (currentAcctCount >= maxPerHr) {
        return {
          allowed: false,
          reason: `Per-account hourly send cap reached (${currentAcctCount}/${maxPerHr}).`,
          accountHourlyCount: currentAcctCount,
          contactDailyAutoCount: currentContactAuto,
        };
      }

      if (params.isAutoReply && currentContactAuto >= maxPerContact24h) {
        return {
          allowed: false,
          reason: `Per-contact 24h auto-reply cap reached (${currentContactAuto}/${maxPerContact24h}).`,
          accountHourlyCount: currentAcctCount,
          contactDailyAutoCount: currentContactAuto,
        };
      }

      const updatedAcct = upsertLimit(accountScope, acctRow, now + 60 * 60 * 1000, params.isAutoReply);
      const updatedContact = params.isAutoReply
        ? upsertLimit(contactScope, contactRow, now + 24 * 60 * 60 * 1000, true)
        : null;

      return {
        allowed: true,
        accountHourlyCount: updatedAcct.count,
        contactDailyAutoCount: updatedContact ? updatedContact.count : currentContactAuto,
      };
    });

    return reserveTx();
  }

  // ─── Daily Account Rollups & Personal Digest ──────────────────────────────

  public async upsertAccountDailyRollup(rollup: EcoAccountDailyRollup): Promise<EcoAccountDailyRollup> {
    const db = await this.getDriver();
    db.prepare(
      `INSERT INTO eco_account_daily_rollups (
         date_key, account_id, domain, channel, provider, account_handle, display_name,
         messages_total, messages_unread, notifications_total, urgent_count, needs_reply_count,
         useful_count, noise_count, auto_replied_count, pending_approval_count,
         failed_or_blocked_count, top_highlights_json, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(date_key, account_id) DO UPDATE SET
         domain = excluded.domain,
         channel = excluded.channel,
         provider = excluded.provider,
         account_handle = excluded.account_handle,
         display_name = excluded.display_name,
         messages_total = excluded.messages_total,
         messages_unread = excluded.messages_unread,
         notifications_total = excluded.notifications_total,
         urgent_count = excluded.urgent_count,
         needs_reply_count = excluded.needs_reply_count,
         useful_count = excluded.useful_count,
         noise_count = excluded.noise_count,
         auto_replied_count = excluded.auto_replied_count,
         pending_approval_count = excluded.pending_approval_count,
         failed_or_blocked_count = excluded.failed_or_blocked_count,
         top_highlights_json = excluded.top_highlights_json,
         updated_at = excluded.updated_at`
    ).run(
      rollup.dateKey,
      rollup.accountId,
      rollup.domain,
      rollup.channel,
      rollup.provider,
      rollup.accountHandle,
      rollup.displayName,
      rollup.messagesTotal,
      rollup.messagesUnread,
      rollup.notificationsTotal,
      rollup.urgentCount,
      rollup.needsReplyCount,
      rollup.usefulCount,
      rollup.noiseCount,
      rollup.autoRepliedCount,
      rollup.pendingApprovalCount,
      rollup.failedOrBlockedCount,
      JSON.stringify(rollup.topHighlights),
      rollup.updatedAt
    );
    return rollup;
  }

  public async listAccountDailyRollups(dateKey: string): Promise<EcoAccountDailyRollup[]> {
    const db = await this.getDriver();
    const rows = db
      .prepare('SELECT * FROM eco_account_daily_rollups WHERE date_key = ? ORDER BY domain ASC, display_name ASC')
      .all(dateKey) as Array<Record<string, unknown>>;
    return rows.map(mapAccountRollupRow);
  }

  public async upsertDailyPersonalDigest(digest: EcoDailyPersonalDigest): Promise<EcoDailyPersonalDigest> {
    const db = await this.getDriver();
    db.prepare(
      `INSERT INTO eco_daily_personal_digest (
         date_key, generated_at, health_snapshot_json, mail_summary_json,
         messaging_summary_json, social_digest_json, approvals_summary_json,
         spoken_briefing_summary, triage_cost_usd, digest_pushed_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(date_key) DO UPDATE SET
         generated_at = excluded.generated_at,
         health_snapshot_json = excluded.health_snapshot_json,
         mail_summary_json = excluded.mail_summary_json,
         messaging_summary_json = excluded.messaging_summary_json,
         social_digest_json = excluded.social_digest_json,
         approvals_summary_json = excluded.approvals_summary_json,
         spoken_briefing_summary = excluded.spoken_briefing_summary,
         triage_cost_usd = excluded.triage_cost_usd,
         digest_pushed_at = COALESCE(excluded.digest_pushed_at, eco_daily_personal_digest.digest_pushed_at),
         updated_at = excluded.updated_at`
    ).run(
      digest.dateKey,
      digest.generatedAt,
      JSON.stringify(digest.healthSnapshot),
      JSON.stringify(digest.mailSummary),
      JSON.stringify(digest.messagingSummary),
      JSON.stringify(digest.socialDigest),
      JSON.stringify(digest.approvalsSummary),
      digest.spokenBriefingSummary,
      digest.triageCostUsd,
      digest.digestPushedAt,
      digest.updatedAt
    );
    return digest;
  }

  public async getDailyPersonalDigest(dateKey: string): Promise<EcoDailyPersonalDigest | null> {
    const db = await this.getDriver();
    const row = db.prepare('SELECT * FROM eco_daily_personal_digest WHERE date_key = ?').get(dateKey) as
      | Record<string, unknown>
      | undefined;
    return row ? mapDailyPersonalDigestRow(row) : null;
  }
}

function mapConnectedAccountRow(r: Record<string, unknown>): EcoConnectedAccount {
  return {
    id: String(r.id),
    domain: String(r.domain) as PersonalAccountDomain,
    channel: String(r.channel) as PersonalAccountChannel,
    provider: String(r.provider) as PersonalAccountProvider,
    externalAccountId: String(r.external_account_id),
    accountHandle: String(r.account_handle),
    displayName: String(r.display_name),
    ingestionMode: String(r.ingestion_mode) as InboxIngestionMode,
    capabilities: parseJson<AccountCapability[]>(r.capabilities_json as string, []),
    autonomyMode: String(r.autonomy_mode) as AccountAutonomyMode,
    browserAutosendConsentAt: r.browser_autosend_consent_at != null ? Number(r.browser_autosend_consent_at) : null,
    credentialVaultId: (r.credential_vault_id as string | null) ?? null,
    connectorId: String(r.connector_id),
    pollIntervalMin: Number(r.poll_interval_min ?? 15),
    syncCursor: (r.sync_cursor as string | null) ?? null,
    enabled: Boolean(r.enabled),
    status: String(r.status) as ConnectedAccountStatus,
    lastSyncedAt: r.last_synced_at != null ? Number(r.last_synced_at) : null,
    lastError: (r.last_error as string | null) ?? null,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

function mapInboxEventRow(r: Record<string, unknown>): EcoInboxEvent {
  return {
    id: String(r.id),
    accountId: String(r.account_id),
    domain: String(r.domain) as Exclude<PersonalAccountDomain, 'health'>,
    channel: String(r.channel) as TriageChannel,
    provider: String(r.provider) as InboxEventProvider,
    source: String(r.source) as InboxIngestionMode,
    itemKind: String(r.item_kind) as InboxItemKind,
    externalId: String(r.external_id),
    threadId: (r.thread_id as string | null) ?? null,
    senderId: (r.sender_id as string | null) ?? null,
    senderName: String(r.sender_name ?? ''),
    senderHandle: (r.sender_handle as string | null) ?? null,
    subject: (r.subject as string | null) ?? null,
    bodySnippet: String(r.body_snippet ?? ''),
    receivedAt: Number(r.received_at),
    dateKey: String(r.date_key),
    replyWindowExpiresAt: r.reply_window_expires_at != null ? Number(r.reply_window_expires_at) : null,
    isUnread: Boolean(r.is_unread),
    category: String(r.category) as TriageCategory,
    confidence: r.confidence != null ? Number(r.confidence) : null,
    intentTag: (r.intent_tag as string | null) ?? null,
    summary: (r.summary as string | null) ?? null,
    triageReason: (r.triage_reason as string | null) ?? null,
    triagedBy: String(r.triaged_by) as TriageTriagedBy,
    riskFlags: parseJson<TriageRiskFlag[]>(r.risk_flags as string, []),
    userFeedbackCategory: (r.user_feedback_category as Exclude<TriageCategory, 'pending'> | null) ?? null,
    deepLinkUrl: (r.deep_link_url as string | null) ?? null,
    dismissedAt: r.dismissed_at != null ? Number(r.dismissed_at) : null,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

function mapPolicyRuleRow(r: Record<string, unknown>): TriagePolicyRule {
  return {
    id: String(r.id),
    accountId: (r.account_id as string | null) ?? null,
    channel: (r.channel as TriageChannel | null) ?? null,
    ruleKind: String(r.rule_kind) as TriageRuleKind,
    triageClass: (r.triage_class as Exclude<TriageCategory, 'pending'> | null) ?? null,
    senderPattern: (r.sender_pattern as string | null) ?? null,
    intentTag: (r.intent_tag as string | null) ?? null,
    minConfidence: Number(r.min_confidence ?? 0.92),
    replyTemplate: (r.reply_template as string | null) ?? null,
    maxPerDay: Number(r.max_per_day ?? 10),
    consecutiveRejections: Number(r.consecutive_rejections ?? 0),
    enabled: Boolean(r.enabled),
    expiresAt: r.expires_at != null ? Number(r.expires_at) : null,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

function mapReplyOutboxRow(r: Record<string, unknown>): TriageReplyOutbox {
  return {
    id: String(r.id),
    itemId: String(r.item_id),
    accountId: String(r.account_id),
    channel: String(r.channel) as TriageChannel,
    sendChannel: String(r.send_channel || 'official_api') as TriageSendChannel,
    recipientId: String(r.recipient_id),
    threadId: (r.thread_id as string | null) ?? null,
    idempotencyKey: String(r.idempotency_key),
    subject: (r.subject as string | null) ?? null,
    draftBody: String(r.draft_body),
    approvedBody: (r.approved_body as string | null) ?? null,
    previewBindingHash: String(r.preview_binding_hash),
    approvedBindingHash: (r.approved_binding_hash as string | null) ?? null,
    policyTier: String(r.policy_tier) as TriagePolicyTier,
    matchedRuleId: (r.matched_rule_id as string | null) ?? null,
    guardrailChecks: parseJson<TriageGuardrailCheck[]>(r.guardrail_checks as string, []),
    status: String(r.status) as TriageOutboxStatus,
    humanEdited: Boolean(r.human_edited),
    graceUntil: r.grace_until != null ? Number(r.grace_until) : null,
    sendAttempt: Number(r.send_attempt ?? 0),
    sideEffectPossible: Boolean(r.side_effect_possible),
    nextRetryAt: r.next_retry_at != null ? Number(r.next_retry_at) : null,
    externalSentId: (r.external_sent_id as string | null) ?? null,
    lastError: (r.last_error as string | null) ?? null,
    approvedBy: (r.approved_by as string | null) ?? null,
    approvedChannel: (r.approved_channel as string | null) ?? null,
    approvedAt: r.approved_at != null ? Number(r.approved_at) : null,
    sentAt: r.sent_at != null ? Number(r.sent_at) : null,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

function mapRateLimitRow(r: Record<string, unknown>): TriageRateLimitRecord {
  return {
    scopeKey: String(r.scope_key),
    count: Number(r.count ?? 0),
    lastSentAt: r.last_sent_at != null ? Number(r.last_sent_at) : null,
    consecutiveAuto: Number(r.consecutive_auto ?? 0),
    windowExpiresAt: Number(r.window_expires_at),
    updatedAt: Number(r.updated_at),
  };
}

function mapAccountRollupRow(r: Record<string, unknown>): EcoAccountDailyRollup {
  return {
    dateKey: String(r.date_key),
    accountId: String(r.account_id),
    domain: String(r.domain) as Exclude<PersonalAccountDomain, 'health'>,
    channel: String(r.channel) as TriageChannel,
    provider: String(r.provider) as InboxEventProvider,
    accountHandle: String(r.account_handle),
    displayName: String(r.display_name),
    messagesTotal: Number(r.messages_total ?? 0),
    messagesUnread: Number(r.messages_unread ?? 0),
    notificationsTotal: Number(r.notifications_total ?? 0),
    urgentCount: Number(r.urgent_count ?? 0),
    needsReplyCount: Number(r.needs_reply_count ?? 0),
    usefulCount: Number(r.useful_count ?? 0),
    noiseCount: Number(r.noise_count ?? 0),
    autoRepliedCount: Number(r.auto_replied_count ?? 0),
    pendingApprovalCount: Number(r.pending_approval_count ?? 0),
    failedOrBlockedCount: Number(r.failed_or_blocked_count ?? 0),
    topHighlights: parseJson<AccountDailyHighlight[]>(r.top_highlights_json as string, []),
    updatedAt: Number(r.updated_at),
  };
}

function mapDailyPersonalDigestRow(r: Record<string, unknown>): EcoDailyPersonalDigest {
  return {
    dateKey: String(r.date_key),
    generatedAt: Number(r.generated_at),
    healthSnapshot: parseJson<PersonalDigestHealthSummary>(r.health_snapshot_json as string, {
      steps: 0,
      stepsGoal: 8000,
      exerciseMinutes: 0,
      sleepHours: null,
      restingHr: null,
      hrvMs: null,
      weightKg: null,
      readinessScore: null,
      habitsCompleted: 0,
      habitsTotal: 0,
      moodScore: null,
      sourceStatus: 'unconnected',
    }),
    mailSummary: parseJson<PersonalDigestDomainSummary>(r.mail_summary_json as string, emptyDomainSummary()),
    messagingSummary: parseJson<PersonalDigestDomainSummary>(r.messaging_summary_json as string, emptyDomainSummary()),
    socialDigest: parseJson<PersonalDigestDomainSummary>(r.social_digest_json as string, emptyDomainSummary()),
    approvalsSummary: parseJson<PersonalDigestApprovalsSummary>(r.approvals_summary_json as string, {
      pendingApprovalCount: 0,
      autoRepliedTodayCount: 0,
      failedOrUnknownCount: 0,
    }),
    spokenBriefingSummary: String(r.spoken_briefing_summary ?? ''),
    triageCostUsd: Number(r.triage_cost_usd ?? 0),
    digestPushedAt: r.digest_pushed_at != null ? Number(r.digest_pushed_at) : null,
    updatedAt: Number(r.updated_at),
  };
}

function emptyDomainSummary(): PersonalDigestDomainSummary {
  return {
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
  };
}

export const triageRepository = TriageRepository.getInstance();
