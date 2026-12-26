/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Migration v52: Unified Personal Data Layer + Daily Triage & Human-Approved Auto-Reply.
 *
 * Upgrades:
 * - `eco_health_daily_logs`: +4 nullable biometric columns (`resting_hr`, `hrv_ms`, `weight_kg`, `body_fat_pct`).
 * - `eco_social_channels`: idempotent table recreation adding `'facebook'` to `platform` CHECK.
 *
 * Adds 8 non-overlapping tables:
 * 1. `eco_connected_accounts` (multi-account registry incl. `web_notification_mirror` personal web providers)
 * 2. `eco_inbox_events` (normalized inbound messages, comments & notifications with dedup)
 * 3. `triage_policy_rules` (explicit whitelist / ask / never / VIP / mute rules)
 * 4. `triage_reply_outbox` (fail-closed outbound reply state machine + preview_binding_hash)
 * 5. `triage_rate_limits` (persistent per-account & per-recipient caps + anti-loop counters)
 * 6. `eco_account_daily_rollups` (per-account daily counts & highlights)
 * 7. `eco_daily_personal_digest` (unified <5ms daily Life/Briefing/Jarvis read model)
 * 8. `triage_audit_log` (queryable security & decision audit trail)
 */

import { createLogger } from '@/common/utils/logger';
import type { ISqliteDriver } from '../drivers/ISqliteDriver';
import type { IMigration } from '../migrations';

const logger = createLogger('migrationsV52');

function getTableColumns(db: ISqliteDriver, tableName: string): Set<string> {
  const cols = new Set<string>();
  const rows = db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
  for (const row of rows) {
    cols.add(row.name);
  }
  return cols;
}

function getTableSql(db: ISqliteDriver, tableName: string): string | null {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1").get(tableName) as
    | { sql?: string }
    | undefined;
  return typeof row?.sql === 'string' ? row.sql : null;
}

export const migration_v52: IMigration = {
  version: 52,
  name: 'Unified Personal Data Layer, Facebook channel support & Daily Triage/Outbox tables',
  up: (db: ISqliteDriver): void => {
    // 1. Upgrade eco_health_daily_logs (idempotent column guards)
    const healthCols = getTableColumns(db, 'eco_health_daily_logs');
    if (healthCols.size > 0) {
      if (!healthCols.has('resting_hr')) {
        db.exec('ALTER TABLE eco_health_daily_logs ADD COLUMN resting_hr REAL');
      }
      if (!healthCols.has('hrv_ms')) {
        db.exec('ALTER TABLE eco_health_daily_logs ADD COLUMN hrv_ms REAL');
      }
      if (!healthCols.has('weight_kg')) {
        db.exec('ALTER TABLE eco_health_daily_logs ADD COLUMN weight_kg REAL');
      }
      if (!healthCols.has('body_fat_pct')) {
        db.exec('ALTER TABLE eco_health_daily_logs ADD COLUMN body_fat_pct REAL');
      }
    }

    // 2. Upgrade eco_social_channels CHECK constraint to include 'facebook' (idempotent recreation)
    const socialChannelsSql = getTableSql(db, 'eco_social_channels');
    if (socialChannelsSql && !socialChannelsSql.includes("'facebook'")) {
      const fkWasOn = Number(db.pragma('foreign_keys', { simple: true }) ?? 0) !== 0;
      if (fkWasOn) {
        db.pragma('foreign_keys = OFF');
        const fkAfterOff = Number(db.pragma('foreign_keys', { simple: true }) ?? 0) !== 0;
        if (fkAfterOff) {
          throw new Error(
            '[Migration v52] Cannot safely recreate eco_social_channels while foreign_keys=ON inside an active transaction.'
          );
        }
      }
      const recreateSocialChannels = () => {
        db.exec(`
          DROP TABLE IF EXISTS eco_social_channels_v52;
          CREATE TABLE eco_social_channels_v52 (
            id TEXT PRIMARY KEY,
            department_id TEXT,
            project_id TEXT,
            platform TEXT NOT NULL CHECK(platform IN ('youtube', 'instagram', 'facebook', 'x', 'linkedin')),
            account_id TEXT NOT NULL,
            handle TEXT,
            display_name TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'unconnected',
            autonomy_policy TEXT NOT NULL DEFAULT 'approval_required',
            last_synced_at INTEGER,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
          );
          INSERT INTO eco_social_channels_v52 (
            id, department_id, project_id, platform, account_id, handle, display_name,
            status, autonomy_policy, last_synced_at, created_at, updated_at
          )
          SELECT
            id, department_id, project_id, platform, account_id, handle, display_name,
            status, autonomy_policy, last_synced_at, created_at, updated_at
          FROM eco_social_channels;
          DROP TABLE eco_social_channels;
          ALTER TABLE eco_social_channels_v52 RENAME TO eco_social_channels;
          CREATE INDEX IF NOT EXISTS idx_eco_social_channels_platform ON eco_social_channels(platform);
        `);
      };
      try {
        if (fkWasOn) {
          db.transaction(() => {
            recreateSocialChannels();
            const fkViolations = db.pragma('foreign_key_check') as unknown[];
            if (fkViolations.length > 0) {
              throw new Error(
                `[Migration v52] Foreign key check failed after eco_social_channels recreation (${fkViolations.length} violation(s)).`
              );
            }
          })();
        } else {
          recreateSocialChannels();
        }
      } finally {
        if (fkWasOn) {
          db.pragma('foreign_keys = ON');
        }
      }
    }

    // 3. Table 1: Unified Multi-Account Registry
    db.exec(`
      CREATE TABLE IF NOT EXISTS eco_connected_accounts (
        id TEXT PRIMARY KEY,
        domain TEXT NOT NULL CHECK(domain IN ('mail', 'messaging', 'social', 'health')),
        channel TEXT NOT NULL CHECK(channel IN ('mail', 'whatsapp', 'facebook', 'instagram', 'health')),
        provider TEXT NOT NULL CHECK(provider IN (
          'gmail', 'outlook', 'imap',
          'whatsapp_web', 'whatsapp_companion', 'whatsapp_mcp',
          'facebook_page', 'facebook_web', 'messenger_web', 'facebook_mirror',
          'instagram_business', 'instagram_creator', 'instagram_web', 'instagram_mirror',
          'health_connect', 'fitbit', 'oura', 'google_sheets'
        )),
        external_account_id TEXT NOT NULL,
        account_handle TEXT NOT NULL,
        display_name TEXT NOT NULL,
        ingestion_mode TEXT NOT NULL CHECK(ingestion_mode IN (
          'official_api', 'imap', 'companion_push', 'mail_mirror', 'web_notification_mirror', 'mcp_bridge'
        )),
        capabilities_json TEXT NOT NULL DEFAULT '["read_notifications"]',
        autonomy_mode TEXT NOT NULL DEFAULT 'read_only'
          CHECK(autonomy_mode IN ('read_only', 'ask_all', 'whitelisted_auto')),
        browser_autosend_consent_at INTEGER,
        credential_vault_id TEXT,
        connector_id TEXT NOT NULL,
        poll_interval_min INTEGER NOT NULL DEFAULT 15 CHECK(poll_interval_min >= 5),
        sync_cursor TEXT,
        enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0, 1)),
        status TEXT NOT NULL DEFAULT 'unconnected' CHECK(status IN (
          'live', 'cached_stale', 'unconnected', 'auth_required', 'degraded', 'rate_limited', 'offline'
        )),
        last_synced_at INTEGER,
        last_error TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE(provider, external_account_id)
      )
    `);
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_eco_connected_accounts_domain_enabled ON eco_connected_accounts(domain, enabled)'
    );
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_eco_connected_accounts_channel ON eco_connected_accounts(channel, enabled)'
    );

    // 4. Table 2: Normalized Inbound Messages, Comments & Notifications
    db.exec(`
      CREATE TABLE IF NOT EXISTS eco_inbox_events (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        domain TEXT NOT NULL CHECK(domain IN ('mail', 'messaging', 'social')),
        channel TEXT NOT NULL CHECK(channel IN ('mail', 'whatsapp', 'facebook', 'instagram')),
        provider TEXT NOT NULL CHECK(provider IN (
          'gmail', 'outlook', 'imap',
          'whatsapp_web', 'whatsapp_companion', 'whatsapp_mcp',
          'facebook_page', 'facebook_web', 'messenger_web', 'facebook_mirror',
          'instagram_business', 'instagram_creator', 'instagram_web', 'instagram_mirror'
        )),
        source TEXT NOT NULL DEFAULT 'official_api' CHECK(source IN (
          'official_api', 'imap', 'companion_push', 'mail_mirror', 'web_notification_mirror', 'mcp_bridge'
        )),
        item_kind TEXT NOT NULL CHECK(item_kind IN ('email', 'dm', 'comment', 'mention', 'notification', 'security_alert')),
        external_id TEXT NOT NULL,
        thread_id TEXT,
        sender_id TEXT,
        sender_name TEXT NOT NULL DEFAULT '',
        sender_handle TEXT,
        subject TEXT,
        body_snippet TEXT NOT NULL DEFAULT '',
        received_at INTEGER NOT NULL,
        date_key TEXT NOT NULL,
        reply_window_expires_at INTEGER,
        is_unread INTEGER NOT NULL DEFAULT 1 CHECK(is_unread IN (0, 1)),
        category TEXT NOT NULL DEFAULT 'pending'
          CHECK(category IN ('pending', 'urgent', 'needs_reply', 'useful', 'noise')),
        confidence REAL CHECK(confidence IS NULL OR (confidence >= 0.0 AND confidence <= 1.0)),
        intent_tag TEXT,
        summary TEXT,
        triage_reason TEXT,
        triaged_by TEXT NOT NULL DEFAULT 'pending' CHECK(triaged_by IN ('pending', 'rules', 'llm', 'user')),
        risk_flags TEXT NOT NULL DEFAULT '[]',
        user_feedback_category TEXT
          CHECK(user_feedback_category IS NULL OR user_feedback_category IN ('urgent', 'needs_reply', 'useful', 'noise')),
        deep_link_url TEXT,
        dismissed_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE(account_id, external_id),
        FOREIGN KEY (account_id) REFERENCES eco_connected_accounts(id) ON DELETE CASCADE
      )
    `);
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_eco_inbox_events_date_category ON eco_inbox_events(date_key DESC, channel, category)'
    );
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_eco_inbox_events_account_unread ON eco_inbox_events(account_id, is_unread, received_at DESC)'
    );
    db.exec(
      "CREATE INDEX IF NOT EXISTS idx_eco_inbox_events_pending ON eco_inbox_events(category, received_at DESC) WHERE category = 'pending'"
    );
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_eco_inbox_events_thread ON eco_inbox_events(account_id, thread_id, received_at DESC)'
    );

    // 5. Table 3: Policy / Whitelist / Mute / VIP Rules
    db.exec(`
      CREATE TABLE IF NOT EXISTS triage_policy_rules (
        id TEXT PRIMARY KEY,
        account_id TEXT,
        channel TEXT CHECK(channel IS NULL OR channel IN ('mail', 'whatsapp', 'facebook', 'instagram')),
        rule_kind TEXT NOT NULL CHECK(rule_kind IN ('whitelist_auto', 'always_ask', 'never_reply', 'vip_urgent', 'mute_noise')),
        triage_class TEXT CHECK(triage_class IS NULL OR triage_class IN ('urgent', 'needs_reply', 'useful', 'noise')),
        sender_pattern TEXT,
        intent_tag TEXT,
        min_confidence REAL NOT NULL DEFAULT 0.92 CHECK(min_confidence >= 0.90 AND min_confidence <= 1.0),
        reply_template TEXT,
        max_per_day INTEGER NOT NULL DEFAULT 10 CHECK(max_per_day >= 1 AND max_per_day <= 100),
        consecutive_rejections INTEGER NOT NULL DEFAULT 0,
        enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0, 1)),
        expires_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (account_id) REFERENCES eco_connected_accounts(id) ON DELETE CASCADE
      )
    `);
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_triage_policy_rules_lookup ON triage_policy_rules(enabled, account_id, channel, rule_kind)'
    );

    // 6. Table 4: Fail-Closed Approval & Outbound Reply Outbox
    db.exec(`
      CREATE TABLE IF NOT EXISTS triage_reply_outbox (
        id TEXT PRIMARY KEY,
        item_id TEXT NOT NULL,
        account_id TEXT NOT NULL,
        channel TEXT NOT NULL CHECK(channel IN ('mail', 'whatsapp', 'facebook', 'instagram')),
        send_channel TEXT NOT NULL DEFAULT 'official_api'
          CHECK(send_channel IN ('official_api', 'browser_automation', 'manual')),
        recipient_id TEXT NOT NULL,
        thread_id TEXT,
        idempotency_key TEXT UNIQUE NOT NULL,
        subject TEXT,
        draft_body TEXT NOT NULL,
        approved_body TEXT,
        preview_binding_hash TEXT NOT NULL,
        approved_binding_hash TEXT,
        policy_tier TEXT NOT NULL CHECK(policy_tier IN ('auto_send', 'needs_approval', 'never')),
        matched_rule_id TEXT,
        guardrail_checks TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN (
          'draft', 'pending_approval', 'approved', 'queued_auto',
          'sending', 'sent', 'unknown', 'retry_wait',
          'failed_permanent', 'rejected', 'cancelled'
        )),
        human_edited INTEGER NOT NULL DEFAULT 0 CHECK(human_edited IN (0, 1)),
        grace_until INTEGER,
        send_attempt INTEGER NOT NULL DEFAULT 0,
        side_effect_possible INTEGER NOT NULL DEFAULT 0 CHECK(side_effect_possible IN (0, 1)),
        next_retry_at INTEGER,
        external_sent_id TEXT,
        last_error TEXT,
        approved_by TEXT,
        approved_channel TEXT,
        approved_at INTEGER,
        sent_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (item_id) REFERENCES eco_inbox_events(id) ON DELETE CASCADE,
        FOREIGN KEY (account_id) REFERENCES eco_connected_accounts(id) ON DELETE CASCADE,
        FOREIGN KEY (matched_rule_id) REFERENCES triage_policy_rules(id) ON DELETE SET NULL
      )
    `);
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_triage_outbox_status_retry ON triage_reply_outbox(status, next_retry_at, grace_until)'
    );
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_triage_outbox_account_status ON triage_reply_outbox(account_id, status, created_at DESC)'
    );
    db.exec('CREATE INDEX IF NOT EXISTS idx_triage_outbox_item ON triage_reply_outbox(item_id)');

    // 7. Table 5: Persistent Rate Limits & Anti-Loop Counters
    db.exec(`
      CREATE TABLE IF NOT EXISTS triage_rate_limits (
        scope_key TEXT PRIMARY KEY,
        count INTEGER NOT NULL DEFAULT 0,
        last_sent_at INTEGER,
        consecutive_auto INTEGER NOT NULL DEFAULT 0,
        window_expires_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_triage_rate_limits_expiry ON triage_rate_limits(window_expires_at)');

    // 8. Table 6: Per-Account Daily Rollups
    db.exec(`
      CREATE TABLE IF NOT EXISTS eco_account_daily_rollups (
        date_key TEXT NOT NULL,
        account_id TEXT NOT NULL,
        domain TEXT NOT NULL CHECK(domain IN ('mail', 'messaging', 'social')),
        channel TEXT NOT NULL CHECK(channel IN ('mail', 'whatsapp', 'facebook', 'instagram')),
        provider TEXT NOT NULL,
        account_handle TEXT NOT NULL,
        display_name TEXT NOT NULL,
        messages_total INTEGER NOT NULL DEFAULT 0,
        messages_unread INTEGER NOT NULL DEFAULT 0,
        notifications_total INTEGER NOT NULL DEFAULT 0,
        urgent_count INTEGER NOT NULL DEFAULT 0,
        needs_reply_count INTEGER NOT NULL DEFAULT 0,
        useful_count INTEGER NOT NULL DEFAULT 0,
        noise_count INTEGER NOT NULL DEFAULT 0,
        auto_replied_count INTEGER NOT NULL DEFAULT 0,
        pending_approval_count INTEGER NOT NULL DEFAULT 0,
        failed_or_blocked_count INTEGER NOT NULL DEFAULT 0,
        top_highlights_json TEXT NOT NULL DEFAULT '[]',
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (date_key, account_id),
        FOREIGN KEY (account_id) REFERENCES eco_connected_accounts(id) ON DELETE CASCADE
      )
    `);
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_eco_account_rollups_date_domain ON eco_account_daily_rollups(date_key DESC, domain)'
    );

    // 9. Table 7: Unified Daily Personal Digest Read Model
    db.exec(`
      CREATE TABLE IF NOT EXISTS eco_daily_personal_digest (
        date_key TEXT PRIMARY KEY,
        generated_at INTEGER NOT NULL,
        health_snapshot_json TEXT NOT NULL DEFAULT '{}',
        mail_summary_json TEXT NOT NULL DEFAULT '{}',
        messaging_summary_json TEXT NOT NULL DEFAULT '{}',
        social_digest_json TEXT NOT NULL DEFAULT '{}',
        approvals_summary_json TEXT NOT NULL DEFAULT '{}',
        spoken_briefing_summary TEXT NOT NULL DEFAULT '',
        triage_cost_usd REAL NOT NULL DEFAULT 0,
        digest_pushed_at INTEGER,
        updated_at INTEGER NOT NULL
      )
    `);

    // 10. Table 8: Queryable Triage Audit Log
    db.exec(`
      CREATE TABLE IF NOT EXISTS triage_audit_log (
        id TEXT PRIMARY KEY,
        timestamp INTEGER NOT NULL,
        event_type TEXT NOT NULL CHECK(event_type IN (
          'ingest_batch', 'classified', 'draft_created', 'policy_evaluated',
          'approval_requested', 'approved', 'edited_and_approved', 'rejected',
          'auto_send_queued', 'auto_send_cancelled_in_grace',
          'send_started', 'send_succeeded', 'send_unknown', 'send_failed',
          'rate_limited', 'circuit_opened', 'kill_switch_toggled',
          'whitelist_rule_changed', 'whitelist_rule_auto_disabled'
        )),
        account_id TEXT,
        item_id TEXT,
        outbox_id TEXT,
        actor TEXT NOT NULL,
        decision TEXT,
        reason TEXT,
        meta_json TEXT NOT NULL DEFAULT '{}'
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_triage_audit_timestamp ON triage_audit_log(timestamp DESC)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_triage_audit_account ON triage_audit_log(account_id, timestamp DESC)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_triage_audit_outbox ON triage_audit_log(outbox_id)');

    // Idempotent additive guards if v52 tables were bootstrapped earlier without the browser-send columns
    const acctCols = getTableColumns(db, 'eco_connected_accounts');
    if (acctCols.size > 0 && !acctCols.has('browser_autosend_consent_at')) {
      db.exec('ALTER TABLE eco_connected_accounts ADD COLUMN browser_autosend_consent_at INTEGER');
    }
    const ruleCols = getTableColumns(db, 'triage_policy_rules');
    if (ruleCols.size > 0 && !ruleCols.has('triage_class')) {
      db.exec(
        "ALTER TABLE triage_policy_rules ADD COLUMN triage_class TEXT CHECK(triage_class IS NULL OR triage_class IN ('urgent', 'needs_reply', 'useful', 'noise'))"
      );
    }
    const outboxCols = getTableColumns(db, 'triage_reply_outbox');
    if (outboxCols.size > 0 && !outboxCols.has('send_channel')) {
      db.exec(
        "ALTER TABLE triage_reply_outbox ADD COLUMN send_channel TEXT NOT NULL DEFAULT 'official_api' CHECK(send_channel IN ('official_api', 'browser_automation', 'manual'))"
      );
    }

    logger.info('[Migration v52] Applied Unified Personal Data Layer & Daily Triage/Outbox tables');
  },
  down: (db: ISqliteDriver): void => {
    const tables = [
      'triage_audit_log',
      'eco_daily_personal_digest',
      'eco_account_daily_rollups',
      'triage_rate_limits',
      'triage_reply_outbox',
      'triage_policy_rules',
      'eco_inbox_events',
      'eco_connected_accounts',
    ];
    for (const table of tables) {
      db.exec(`DROP TABLE IF EXISTS ${table}`);
    }
    logger.warn('[Migration v52] Dropped personal data & triage tables; additive health columns kept');
  },
};

export const MIGRATIONS_V52: IMigration[] = [migration_v52];
