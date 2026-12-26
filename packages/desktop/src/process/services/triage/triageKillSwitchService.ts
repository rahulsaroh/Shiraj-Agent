/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  TRIAGE_AUTOREPLY_KILL_SWITCH_KEY,
  type AccountAutonomyMode,
  type TriageKillSwitchSnapshot,
} from '@/common/triage';
import { createLogger } from '@/common/utils/logger';
import type { ISqliteDriver } from '../database/drivers/ISqliteDriver';
import { PAUSE_ALL_STATE_KEY } from '../ecosystem/orgJobQueueService';
import type { OrgNotificationCenter } from '../org/orgNotificationCenter';
import { TriageAuditService } from './triageAuditService';
import { TriageRepository } from './triageRepository';

const logger = createLogger('triageKillSwitchService');

export const L4_CONSECUTIVE_SEND_FAILURE_THRESHOLD = 3;

type PersistedAutoReplyKillSwitch = {
  paused: boolean;
  reason: string | null;
  pausedAt: number | null;
  pausedBy: string | null;
};

type PersistedPauseAllState = {
  paused?: boolean;
  reason?: string | null;
  pausedAt?: number | null;
  pausedBy?: string | null;
};

/** Optional bridge hook so L1/L3 kill switch changes stay synchronized with the Social Browser manager. */
export type SocialBrowserKillSwitchSyncHook = {
  setGlobalPaused?: (paused: boolean) => void;
  getGlobalPaused?: () => boolean;
  setAccountKillSwitch?: (accountId: string, active: boolean, reason?: string) => Promise<void> | void;
};

/**
 * Unified L1–L4 Kill Switch Service for all outbound messaging (official APIs + Social Browser):
 * - L1: Global organization pause (`PAUSE_ALL_STATE_KEY` / `aionui:org-pause-all`)
 * - L2: Triage auto-reply kill switch (`aionui:triage-autoreply-kill-switch`) — cancels all `queued_auto` rows while keeping read-only ingest & digest alive
 * - L3: Per-account read-only / mute switch (`eco_connected_accounts.autonomy_mode` / `enabled`)
 * - L4: Automatic anomaly tripwires (3 consecutive send failures -> L3 read_only; 3 rule rejections -> rule auto-disabled)
 */
export class TriageKillSwitchService {
  private static instance: TriageKillSwitchService | null = null;
  private readonly repo: TriageRepository;
  private readonly audit: TriageAuditService;
  private readonly customDriver?: ISqliteDriver;
  private readonly notificationCenter?: OrgNotificationCenter | null;
  private socialBrowserSyncHook: SocialBrowserKillSwitchSyncHook | null = null;
  private readonly consecutiveFailuresByAccount = new Map<string, number>();

  constructor(options?: {
    repo?: TriageRepository;
    audit?: TriageAuditService;
    driver?: ISqliteDriver;
    notificationCenter?: OrgNotificationCenter | null;
    socialBrowserSyncHook?: SocialBrowserKillSwitchSyncHook | null;
  }) {
    this.customDriver = options?.driver;
    this.repo =
      options?.repo ?? (options?.driver ? new TriageRepository(options.driver) : TriageRepository.getInstance());
    this.audit = options?.audit ?? new TriageAuditService({ repo: this.repo });
    this.notificationCenter = options?.notificationCenter;
    this.socialBrowserSyncHook = options?.socialBrowserSyncHook ?? null;
  }

  private async resolveNotificationCenter(): Promise<OrgNotificationCenter | null> {
    if (this.notificationCenter === null) return null;
    if (this.notificationCenter) return this.notificationCenter;
    try {
      const mod = await import('../org/orgRunNotificationService');
      return mod.orgRunNotificationCenter;
    } catch {
      return null;
    }
  }

  public static getInstance(): TriageKillSwitchService {
    if (!TriageKillSwitchService.instance) {
      TriageKillSwitchService.instance = new TriageKillSwitchService();
    }
    return TriageKillSwitchService.instance;
  }

  public static setInstance(instance: TriageKillSwitchService | null): void {
    TriageKillSwitchService.instance = instance;
  }

  public setSocialBrowserSyncHook(hook: SocialBrowserKillSwitchSyncHook | null): void {
    this.socialBrowserSyncHook = hook;
  }

  private async getDb(): Promise<ISqliteDriver> {
    const db = this.customDriver ?? (await this.repo.getDriver());
    db.exec(`
      CREATE TABLE IF NOT EXISTS org_state (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
    return db;
  }

  /** Read L1 Global Pause state from SQLite `org_state` (plus optional Social Browser globalPaused). */
  public async getGlobalPauseState(): Promise<{ paused: boolean; reason: string | null }> {
    const db = await this.getDb();
    try {
      const row = db.prepare('SELECT value FROM org_state WHERE key = ?').get(PAUSE_ALL_STATE_KEY) as
        | { value: string }
        | undefined;
      if (row?.value) {
        const parsed = JSON.parse(row.value) as PersistedPauseAllState;
        if (parsed.paused) {
          return { paused: true, reason: typeof parsed.reason === 'string' ? parsed.reason : 'Global pause active' };
        }
      }
      const ecoRow = db.prepare("SELECT value FROM org_state WHERE key = 'aionui:org-pause-all'").get() as
        | { value: string }
        | undefined;
      if (ecoRow?.value === 'true') {
        return { paused: true, reason: 'Paused via Organization Pause All' };
      }
    } catch (err) {
      logger.warn('[TriageKillSwitchService] Failed reading global pause state; failing closed (paused):', err);
      return { paused: true, reason: 'Pause state unreadable (fail-closed)' };
    }

    if (this.socialBrowserSyncHook?.getGlobalPaused?.()) {
      return { paused: true, reason: 'Social Browser global pause active' };
    }
    return { paused: false, reason: null };
  }

  /** Set L1 Global Pause state and synchronize with Social Browser. */
  public async setGlobalPauseAll(
    paused: boolean,
    opts?: { reason?: string; actor?: string; nowMs?: number }
  ): Promise<TriageKillSwitchSnapshot> {
    const db = await this.getDb();
    const now = opts?.nowMs ?? Date.now();
    const actor = opts?.actor ?? 'user';
    const reason = paused ? opts?.reason?.trim() || 'Global pause enabled' : null;
    const payload: PersistedPauseAllState = {
      paused,
      reason,
      pausedAt: paused ? now : null,
      pausedBy: paused ? actor : null,
    };

    db.prepare(
      `INSERT INTO org_state (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(PAUSE_ALL_STATE_KEY, JSON.stringify(payload), now);

    db.prepare(
      `INSERT INTO org_state (key, value, updated_at) VALUES ('aionui:org-pause-all', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(paused ? 'true' : 'false', now);

    if (paused) {
      await this.cancelAllQueuedAutoOutbox('L1 global PAUSE_ALL activated', now);
    }

    try {
      this.socialBrowserSyncHook?.setGlobalPaused?.(paused);
    } catch (err) {
      logger.warn('[TriageKillSwitchService] Failed syncing L1 pause to Social Browser:', err);
    }

    await this.audit.appendEvent({
      eventType: 'kill_switch_toggled',
      actor,
      decision: paused ? 'l1_paused' : 'l1_resumed',
      reason: reason ?? 'L1 global pause resumed',
      meta: { layer: 'L1', paused },
      timestamp: now,
    });

    return this.getSnapshot();
  }

  /** Read L2 Triage Auto-Reply kill switch from SQLite `org_state`. */
  public async getAutoReplyKillSwitch(): Promise<PersistedAutoReplyKillSwitch> {
    const db = await this.getDb();
    try {
      const row = db.prepare('SELECT value FROM org_state WHERE key = ?').get(TRIAGE_AUTOREPLY_KILL_SWITCH_KEY) as
        | { value: string }
        | undefined;
      if (!row?.value) {
        return { paused: false, reason: null, pausedAt: null, pausedBy: null };
      }
      const parsed = JSON.parse(row.value) as Partial<PersistedAutoReplyKillSwitch>;
      return {
        paused: Boolean(parsed.paused),
        reason: typeof parsed.reason === 'string' ? parsed.reason : null,
        pausedAt: typeof parsed.pausedAt === 'number' ? parsed.pausedAt : null,
        pausedBy: typeof parsed.pausedBy === 'string' ? parsed.pausedBy : null,
      };
    } catch (err) {
      logger.warn('[TriageKillSwitchService] Failed reading L2 kill switch; failing closed (paused):', err);
      return {
        paused: true,
        reason: 'Kill switch state unreadable (fail-closed)',
        pausedAt: Date.now(),
        pausedBy: 'system',
      };
    }
  }

  /**
   * Toggle L2 Triage Auto-Reply kill switch.
   * When paused, immediately cancels all `queued_auto` replies while keeping read-only ingest & digest running.
   */
  public async setAutoReplyKillSwitch(params: {
    paused: boolean;
    reason?: string;
    actor?: string;
    nowMs?: number;
  }): Promise<{ snapshot: TriageKillSwitchSnapshot; cancelledAutoCount: number }> {
    const db = await this.getDb();
    const now = params.nowMs ?? Date.now();
    const actor = params.actor ?? 'user';
    const reason = params.paused ? params.reason?.trim() || 'Triage auto-reply paused' : null;
    const state: PersistedAutoReplyKillSwitch = {
      paused: params.paused,
      reason,
      pausedAt: params.paused ? now : null,
      pausedBy: params.paused ? actor : null,
    };

    db.prepare(
      `INSERT INTO org_state (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(TRIAGE_AUTOREPLY_KILL_SWITCH_KEY, JSON.stringify(state), now);

    let cancelledAutoCount = 0;
    if (params.paused) {
      cancelledAutoCount = await this.cancelAllQueuedAutoOutbox(reason ?? 'L2 auto-reply kill switch active', now);
    }

    await this.audit.appendEvent({
      eventType: 'kill_switch_toggled',
      actor,
      decision: params.paused ? 'l2_autoreply_paused' : 'l2_autoreply_resumed',
      reason: reason ?? 'L2 triage auto-reply resumed',
      meta: { layer: 'L2', paused: params.paused, cancelledAutoCount },
      timestamp: now,
    });

    return {
      snapshot: await this.getSnapshot(),
      cancelledAutoCount,
    };
  }

  /** Cancel every currently `queued_auto` outbox record (optionally scoped to one account). */
  public async cancelAllQueuedAutoOutbox(reason: string, nowMs = Date.now(), accountId?: string): Promise<number> {
    const db = await this.repo.getDriver();
    const res = accountId
      ? db
          .prepare(
            `UPDATE triage_reply_outbox
             SET status = 'cancelled', last_error = ?, updated_at = ?
             WHERE status = 'queued_auto' AND account_id = ?`
          )
          .run(reason, nowMs, accountId)
      : db
          .prepare(
            `UPDATE triage_reply_outbox
             SET status = 'cancelled', last_error = ?, updated_at = ?
             WHERE status = 'queued_auto'`
          )
          .run(reason, nowMs);
    return Number(res.changes ?? 0);
  }

  /**
   * L3: Per-account autonomy / mute switch (`read_only`, `ask_all`, `whitelisted_auto`, or `enabled = false`).
   * Cancels any `queued_auto` replies for that account when downgraded away from `whitelisted_auto` or disabled.
   */
  public async setAccountAutonomy(params: {
    accountId: string;
    autonomyMode?: AccountAutonomyMode;
    enabled?: boolean;
    reason?: string;
    actor?: string;
    nowMs?: number;
  }): Promise<{ ok: boolean; cancelledAutoCount: number; error?: string }> {
    const now = params.nowMs ?? Date.now();
    const actor = params.actor ?? 'user';
    const existing = await this.repo.getConnectedAccount(params.accountId);
    if (!existing) {
      return { ok: false, cancelledAutoCount: 0, error: `Account not found: ${params.accountId}` };
    }

    const nextAutonomy = params.autonomyMode ?? existing.autonomyMode;
    const nextEnabled = params.enabled !== undefined ? params.enabled : existing.enabled;

    await this.repo.ensureConnectedAccount({
      ...existing,
      autonomyMode: nextAutonomy,
      enabled: nextEnabled,
    });

    let cancelledAutoCount = 0;
    const restricted = !nextEnabled || nextAutonomy !== 'whitelisted_auto';
    if (restricted) {
      cancelledAutoCount = await this.cancelAllQueuedAutoOutbox(
        params.reason?.trim() || `Account set to ${nextEnabled ? nextAutonomy : 'disabled'}`,
        now,
        params.accountId
      );
    }

    if (nextAutonomy !== 'read_only' && nextEnabled) {
      this.consecutiveFailuresByAccount.set(params.accountId, 0);
    }

    try {
      await this.socialBrowserSyncHook?.setAccountKillSwitch?.(
        params.accountId,
        !nextEnabled || nextAutonomy === 'read_only',
        params.reason
      );
    } catch (err) {
      logger.warn('[TriageKillSwitchService] Failed syncing L3 switch to Social Browser:', err);
    }

    await this.audit.appendEvent({
      eventType: 'kill_switch_toggled',
      accountId: params.accountId,
      actor,
      decision: !nextEnabled ? 'l3_account_disabled' : `l3_account_${nextAutonomy}`,
      reason: params.reason ?? `Updated account autonomy to ${nextAutonomy} (enabled=${String(nextEnabled)})`,
      meta: { layer: 'L3', autonomyMode: nextAutonomy, enabled: nextEnabled, cancelledAutoCount },
      timestamp: now,
    });

    return { ok: true, cancelledAutoCount };
  }

  /**
   * L4 Anomaly Tripwire (Send Failures):
   * Tracks consecutive send failures/429s per account and auto-trips L3 (`read_only`) at threshold (3).
   */
  public async recordSendFailure(params: {
    accountId: string;
    reason: string;
    outboxId?: string | null;
    nowMs?: number;
  }): Promise<{ consecutiveFailures: number; autoTripped: boolean }> {
    const now = params.nowMs ?? Date.now();
    const nextCount = (this.consecutiveFailuresByAccount.get(params.accountId) ?? 0) + 1;
    this.consecutiveFailuresByAccount.set(params.accountId, nextCount);

    if (nextCount < L4_CONSECUTIVE_SEND_FAILURE_THRESHOLD) {
      return { consecutiveFailures: nextCount, autoTripped: false };
    }

    const tripReason = `Auto-tripped L3 read-only after ${nextCount} consecutive send failures: ${params.reason}`;
    await this.setAccountAutonomy({
      accountId: params.accountId,
      autonomyMode: 'read_only',
      reason: tripReason,
      actor: 'system:l4_tripwire',
      nowMs: now,
    });

    await this.audit.appendEvent({
      eventType: 'circuit_opened',
      accountId: params.accountId,
      outboxId: params.outboxId ?? null,
      actor: 'system:l4_tripwire',
      decision: 'l4_auto_tripped_read_only',
      reason: tripReason,
      meta: { layer: 'L4', consecutiveFailures: nextCount, threshold: L4_CONSECUTIVE_SEND_FAILURE_THRESHOLD },
      timestamp: now,
    });

    const notifier = await this.resolveNotificationCenter();
    if (notifier) {
      await notifier.notify('triage_auth_expired', 'Account outbound sending auto-paused', tripReason).catch(() => {});
    }

    return { consecutiveFailures: nextCount, autoTripped: true };
  }

  /** Reset consecutive L4 send-failure counter after a successful send. */
  public recordSendSuccess(accountId: string): void {
    this.consecutiveFailuresByAccount.set(accountId, 0);
  }

  /**
   * L4 Anomaly Tripwire (Rule Rejections):
   * Increments `consecutive_rejections` on a matched whitelist rule and auto-disables it at 3 rejections.
   */
  public async recordRuleRejection(params: {
    ruleId: string;
    accountId?: string | null;
    outboxId?: string | null;
    actor?: string;
    nowMs?: number;
  }): Promise<{ count: number; autoDisabled: boolean }> {
    const now = params.nowMs ?? Date.now();
    const res = await this.repo.incrementRuleRejection(params.ruleId);
    if (res.autoDisabled) {
      await this.audit.appendEvent({
        eventType: 'whitelist_rule_auto_disabled',
        accountId: params.accountId ?? null,
        outboxId: params.outboxId ?? null,
        actor: params.actor ?? 'system:l4_tripwire',
        decision: 'rule_auto_disabled',
        reason: `Whitelist rule ${params.ruleId} auto-disabled after ${res.count} consecutive rejections.`,
        meta: { layer: 'L4', ruleId: params.ruleId, consecutiveRejections: res.count },
        timestamp: now,
      });
    }
    return res;
  }

  /** Fast unified check used by both `TriageSendService` and `SocialBrowserManager` before any send. */
  public async checkOutboundAllowed(params: {
    accountId: string;
    isAutoSend: boolean;
  }): Promise<{ allowed: boolean; layer?: 'L1' | 'L2' | 'L3'; reason?: string }> {
    const l1 = await this.getGlobalPauseState();
    if (l1.paused) {
      return { allowed: false, layer: 'L1', reason: l1.reason ?? 'Global PAUSE_ALL is active' };
    }

    if (params.isAutoSend) {
      const l2 = await this.getAutoReplyKillSwitch();
      if (l2.paused) {
        return { allowed: false, layer: 'L2', reason: l2.reason ?? 'Triage auto-reply kill switch is active' };
      }
    }

    const acct = await this.repo.getConnectedAccount(params.accountId);
    if (acct) {
      if (!acct.enabled) {
        return { allowed: false, layer: 'L3', reason: `Account ${acct.id} is disabled` };
      }
      if (acct.autonomyMode === 'read_only') {
        return { allowed: false, layer: 'L3', reason: `Account ${acct.id} is in read_only mode` };
      }
      if (params.isAutoSend && acct.autonomyMode !== 'whitelisted_auto') {
        return {
          allowed: false,
          layer: 'L3',
          reason: `Account ${acct.id} autonomy mode is ${acct.autonomyMode} (whitelisted_auto required)`,
        };
      }
    }

    return { allowed: true };
  }

  public async getSnapshot(): Promise<TriageKillSwitchSnapshot> {
    const [l1, l2, accounts] = await Promise.all([
      this.getGlobalPauseState(),
      this.getAutoReplyKillSwitch(),
      this.repo.listConnectedAccounts(),
    ]);
    const pausedAccountIds = accounts.filter((a) => !a.enabled || a.autonomyMode === 'read_only').map((a) => a.id);

    return {
      globalPauseAll: l1.paused,
      globalPauseReason: l1.reason,
      triageAutoReplyPaused: l2.paused,
      triageAutoReplyReason: l2.reason,
      triageAutoReplyPausedAt: l2.pausedAt,
      triageAutoReplyPausedBy: l2.pausedBy,
      pausedAccountIds,
    };
  }
}

export const triageKillSwitchService = TriageKillSwitchService.getInstance();
