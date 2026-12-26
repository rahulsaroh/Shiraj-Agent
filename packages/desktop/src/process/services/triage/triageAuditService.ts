/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'node:crypto';
import type { TriageAuditEventType, TriageAuditRecord } from '@/common/triage/types';
import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import { redactSecrets } from '@process/services/org/orgAuditLog';
import { TriageRepository } from './triageRepository';

function sanitizeMetaValue(val: unknown): unknown {
  if (typeof val === 'string') return redactSecrets(val);
  if (Array.isArray(val)) return val.map(sanitizeMetaValue);
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (/(?:token|secret|password|authorization|cookie)/i.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeMetaValue(v);
      }
    }
    return out;
  }
  return val;
}

export class TriageAuditService {
  private static instance: TriageAuditService | null = null;
  private readonly repo: TriageRepository;

  constructor(options?: { driver?: ISqliteDriver; repo?: TriageRepository }) {
    this.repo =
      options?.repo ?? (options?.driver ? new TriageRepository(options.driver) : TriageRepository.getInstance());
  }

  public static getInstance(): TriageAuditService {
    if (!TriageAuditService.instance) {
      TriageAuditService.instance = new TriageAuditService();
    }
    return TriageAuditService.instance;
  }

  public async appendEvent(input: {
    eventType: TriageAuditEventType;
    accountId?: string | null;
    itemId?: string | null;
    outboxId?: string | null;
    actor: string;
    decision?: string | null;
    reason?: string | null;
    meta?: Record<string, unknown>;
    timestamp?: number;
  }): Promise<TriageAuditRecord> {
    const db = await this.repo.getDriver();
    const id = `taud_${crypto.randomUUID().slice(0, 14)}`;
    const timestamp = input.timestamp ?? Date.now();
    const cleanReason = input.reason ? redactSecrets(input.reason) : null;
    const cleanMeta = sanitizeMetaValue(input.meta ?? {}) as Record<string, unknown>;

    db.prepare(
      `INSERT INTO triage_audit_log (
         id, timestamp, event_type, account_id, item_id, outbox_id,
         actor, decision, reason, meta_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      timestamp,
      input.eventType,
      input.accountId ?? null,
      input.itemId ?? null,
      input.outboxId ?? null,
      input.actor,
      input.decision ?? null,
      cleanReason,
      JSON.stringify(cleanMeta)
    );

    return {
      id,
      timestamp,
      eventType: input.eventType,
      accountId: input.accountId ?? null,
      itemId: input.itemId ?? null,
      outboxId: input.outboxId ?? null,
      actor: input.actor,
      decision: input.decision ?? null,
      reason: cleanReason,
      meta: cleanMeta,
    };
  }

  public async listEvents(filter?: {
    accountId?: string;
    outboxId?: string;
    eventType?: TriageAuditEventType;
    limit?: number;
  }): Promise<TriageAuditRecord[]> {
    const db = await this.repo.getDriver();
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filter?.accountId) {
      clauses.push('account_id = ?');
      params.push(filter.accountId);
    }
    if (filter?.outboxId) {
      clauses.push('outbox_id = ?');
      params.push(filter.outboxId);
    }
    if (filter?.eventType) {
      clauses.push('event_type = ?');
      params.push(filter.eventType);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.max(1, Math.min(500, filter?.limit ?? 100));
    const rows = db
      .prepare(`SELECT * FROM triage_audit_log ${where} ORDER BY timestamp DESC LIMIT ?`)
      .all(...params, limit) as Array<Record<string, unknown>>;

    return rows.map((r) => {
      let meta: Record<string, unknown> = {};
      try {
        meta = JSON.parse(String(r.meta_json ?? '{}')) as Record<string, unknown>;
      } catch {
        meta = {};
      }
      return {
        id: String(r.id),
        timestamp: Number(r.timestamp),
        eventType: String(r.event_type) as TriageAuditEventType,
        accountId: (r.account_id as string | null) ?? null,
        itemId: (r.item_id as string | null) ?? null,
        outboxId: (r.outbox_id as string | null) ?? null,
        actor: String(r.actor),
        decision: (r.decision as string | null) ?? null,
        reason: (r.reason as string | null) ?? null,
        meta,
      };
    });
  }
}

export const triageAuditService = TriageAuditService.getInstance();
