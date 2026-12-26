/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import tls from 'node:tls';
import type { EcoConnectedAccount, EcoInboxEvent, TriageDispatchResult, TriageReplyOutbox } from '@/common/triage';
import { createLogger } from '@/common/utils/logger';
import { connectorCredentialVault, type ConnectorCredentialVault } from '../connectors/connectorCredentialVault';
import { connectorRuntime, createConnectorHttpError, type ConnectorRuntime } from '../connectors/connectorRuntime';
import { InstagramConnector } from '../connectors/instagramConnector';
import { redactAccessTokenFromError, resolveGmailVaultAccessToken } from '../connectors/mail/gmailTokenResolver';
import type { ImapAccountSecret, MailOAuthSecret } from '../connectors/mail/types';
import { refreshMicrosoftAccessToken } from '../oauth/microsoftOAuthService';
import type { OrgNotificationCenter } from '../org/orgNotificationCenter';
import { TriageAuditService } from './triageAuditService';
import { sanitizeReplyBody } from './triageDraftService';
import { TriageKillSwitchService } from './triageKillSwitchService';
import { computeReplyPreviewBindingHash, TriageRepository } from './triageRepository';

const logger = createLogger('triageSendService');

const GMAIL_SEND_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';
const MS_GRAPH_SEND_MAIL_URL = 'https://graph.microsoft.com/v1.0/me/sendMail';
const META_GRAPH_BASE = 'https://graph.facebook.com/v22.0';
const MAX_RETRY_ATTEMPTS = 2;
const DAY_MS = 24 * 60 * 60 * 1000;

export type OfficialSendPayload = {
  outbox: TriageReplyOutbox;
  account: EcoConnectedAccount;
  event: EcoInboxEvent;
  bodyText: string;
  subject: string | null;
  isAutoSend: boolean;
  rfc3834Headers: Record<string, string>;
};

export type OfficialSendTransportResult =
  | { outcome: 'sent'; externalSentId: string }
  | { outcome: 'retry_wait'; reason: string; retryAfterMs?: number; httpStatus?: number }
  | { outcome: 'failed_permanent'; reason: string; authExpired?: boolean; httpStatus?: number }
  | { outcome: 'unknown'; reason: string };

/** Injectable transport so tests verify headers, TOCTOU, CAS, quotas, and unknown-outcome handling without live APIs. */
export type OfficialSendTransport = (payload: OfficialSendPayload) => Promise<OfficialSendTransportResult>;

export type SmtpAccountSecret = ImapAccountSecret & {
  smtpHost?: string;
  smtpPort?: number;
  fromEmail?: string;
};

/** Strip CR/LF from email header values to prevent RFC 5322 / SMTP header injection. */
export function sanitizeEmailHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

/** Build standard RFC 3834 loop-prevention headers for all outbound email replies. */
export function buildRfc3834EmailHeaders(params: {
  isAutoSend: boolean;
  inReplyToExternalId?: string | null;
}): Record<string, string> {
  const headers: Record<string, string> = {
    'Auto-Submitted': params.isAutoSend ? 'auto-replied' : 'no',
    'X-Auto-Response-Suppress': 'All',
  };
  if (params.isAutoSend) {
    headers.Precedence = 'auto_reply';
  }
  if (params.inReplyToExternalId?.trim()) {
    const cleanId = sanitizeEmailHeaderValue(params.inReplyToExternalId);
    const wrapped = cleanId.startsWith('<') && cleanId.endsWith('>') ? cleanId : `<${cleanId}>`;
    headers['In-Reply-To'] = wrapped;
    headers.References = wrapped;
  }
  return headers;
}

/** Encode a clean RFC 2822 UTF-8 email message with RFC 3834 headers for Gmail API or SMTP. */
export function buildRfc2822RawEmail(params: {
  from?: string | null;
  to: string;
  subject: string;
  body: string;
  headers: Record<string, string>;
}): string {
  const lines: string[] = [];
  if (params.from?.trim()) {
    lines.push(`From: ${sanitizeEmailHeaderValue(params.from)}`);
  }
  lines.push(`To: ${sanitizeEmailHeaderValue(params.to)}`);
  lines.push(`Subject: ${sanitizeEmailHeaderValue(params.subject)}`);
  lines.push('MIME-Version: 1.0');
  lines.push('Content-Type: text/plain; charset="UTF-8"');
  for (const [k, v] of Object.entries(params.headers)) {
    lines.push(`${sanitizeEmailHeaderValue(k)}: ${sanitizeEmailHeaderValue(v)}`);
  }
  lines.push('');
  lines.push(params.body.replace(/\r?\n/g, '\r\n'));
  return lines.join('\r\n');
}

function toBase64Url(input: string): string {
  return Buffer.from(input, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function hasSmtpControlChars(value: string): boolean {
  return value.includes('\r') || value.includes('\n') || value.includes('\0');
}

/**
 * Zero-dependency Node TLS SMTPS (port 465) sender with strict TLS certificate validation (`rejectUnauthorized: true`).
 * Never allows CRLF/NUL in envelope addresses, credentials, or host.
 */
export async function sendEmailViaTlsSmtp(params: {
  host: string;
  port: number;
  username: string;
  password: string;
  from: string;
  to: string;
  rawMessage: string;
}): Promise<{ externalSentId: string }> {
  if (
    hasSmtpControlChars(params.host) ||
    hasSmtpControlChars(params.username) ||
    hasSmtpControlChars(params.password) ||
    hasSmtpControlChars(params.from) ||
    hasSmtpControlChars(params.to)
  ) {
    throw createConnectorHttpError('Invalid control characters (CR/LF/NUL) in SMTP parameters.', { httpStatus: 400 });
  }
  const cleanFrom = params.from.trim();
  const cleanTo = params.to.trim();
  if (!cleanFrom || !cleanTo || /[\s<>]/.test(cleanFrom) || /[\s<>]/.test(cleanTo)) {
    throw createConnectorHttpError('Invalid SMTP envelope address.', { httpStatus: 400 });
  }

  return new Promise((resolve, reject) => {
    const socket = tls.connect({
      host: params.host,
      port: params.port || 465,
      servername: params.host,
      rejectUnauthorized: true,
    });

    let settled = false;
    let buffer = '';
    let resolveResp: ((line: string) => void) | null = null;
    let rejectResp: ((err: Error) => void) | null = null;
    let dataPhaseSent = false;

    const finishErr = (err: Error) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (rejectResp) {
        const fn = rejectResp;
        rejectResp = null;
        resolveResp = null;
        fn(err);
      } else {
        reject(err);
      }
    };

    socket.setTimeout(15_000, () => {
      finishErr(
        new Error(
          dataPhaseSent
            ? 'SMTP_AMBIGUOUS_TIMEOUT: connection timed out after DATA transmission.'
            : `SMTP timeout connecting to ${params.host}`
        )
      );
    });

    socket.on('error', (err) => {
      finishErr(
        new Error(dataPhaseSent ? `SMTP_AMBIGUOUS_ERROR: ${err.message}` : `SMTP connection error: ${err.message}`)
      );
    });

    const waitResponse = (): Promise<string> =>
      new Promise((res, rej) => {
        resolveResp = res;
        rejectResp = rej;
      });

    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split('\r\n');
      for (let i = 0; i < lines.length - 1; i += 1) {
        const line = lines[i];
        // Final SMTP response line has space after 3-digit code (e.g. "250 OK")
        if (/^\d{3} /.test(line)) {
          buffer = lines.slice(i + 1).join('\r\n');
          const fn = resolveResp;
          resolveResp = null;
          rejectResp = null;
          fn?.(line);
          return;
        }
      }
    });

    const sendCmd = async (cmd: string, expectPrefix: string): Promise<string> => {
      const p = waitResponse();
      socket.write(`${cmd}\r\n`);
      const resp = await p;
      if (!resp.startsWith(expectPrefix)) {
        const code = Number.parseInt(resp.slice(0, 3), 10);
        throw createConnectorHttpError(`SMTP rejected command (${resp})`, {
          httpStatus: code === 535 || code === 530 ? 401 : code >= 400 && code < 500 ? 429 : 502,
        });
      }
      return resp;
    };

    void (async () => {
      try {
        const greeting = await waitResponse();
        if (!greeting.startsWith('220')) {
          throw createConnectorHttpError(`Unexpected SMTP greeting: ${greeting}`, { httpStatus: 502 });
        }
        await sendCmd('EHLO aionui.local', '250');
        const authBlob = Buffer.from(`\0${params.username}\0${params.password}`, 'utf8').toString('base64');
        await sendCmd(`AUTH PLAIN ${authBlob}`, '235');
        await sendCmd(`MAIL FROM:<${cleanFrom}>`, '250');
        await sendCmd(`RCPT TO:<${cleanTo}>`, '250');
        await sendCmd('DATA', '354');
        dataPhaseSent = true;
        // Dot-stuff lines starting with '.' per RFC 5321 Section 4.5.2
        const stuffed = params.rawMessage.replace(/(^|\r\n)\./g, '$1..');
        const dataPromise = waitResponse();
        socket.write(`${stuffed}\r\n.\r\n`);
        const dataResp = await dataPromise;
        if (!dataResp.startsWith('250')) {
          throw createConnectorHttpError(`SMTP DATA rejected: ${dataResp}`, { httpStatus: 502 });
        }
        socket.write('QUIT\r\n');
        socket.end();
        settled = true;
        resolve({ externalSentId: `smtp:${Date.now()}` });
      } catch (err) {
        if (!settled) {
          settled = true;
          socket.destroy();
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      }
    })();
  });
}

/**
 * Phase 4 Fail-Closed Official-API Send Worker & Approval State Machine:
 * - Single approval queue (`triage_reply_outbox`) + audit trail (`triage_audit_log`) shared with Social Browser.
 * - Supports approve, edit-and-rehash, reject (with L4 rule auto-disable), and cancel-in-grace undo.
 * - Enforces TOCTOU kill-switch re-check, `previewBindingHash` verification, 24h Meta reply window,
 *   atomic CAS (`tryClaimOutboxForSend`), atomic persistent quota (`checkAndReserveSendQuota`),
 *   and zero blind retries on `unknown` outcomes.
 */
export class TriageSendService {
  private static instance: TriageSendService | null = null;
  private readonly repo: TriageRepository;
  private readonly audit: TriageAuditService;
  private readonly killSwitches: TriageKillSwitchService;
  private readonly runtime: ConnectorRuntime;
  private readonly vault: ConnectorCredentialVault;
  private readonly fetchImpl: typeof fetch;
  private readonly transport: OfficialSendTransport;
  private readonly notificationCenter?: OrgNotificationCenter | null;

  constructor(options?: {
    repo?: TriageRepository;
    audit?: TriageAuditService;
    killSwitches?: TriageKillSwitchService;
    runtime?: ConnectorRuntime;
    vault?: ConnectorCredentialVault;
    fetchImpl?: typeof fetch;
    transport?: OfficialSendTransport;
    notificationCenter?: OrgNotificationCenter | null;
  }) {
    this.repo = options?.repo ?? TriageRepository.getInstance();
    this.audit = options?.audit ?? new TriageAuditService({ repo: this.repo });
    this.killSwitches = options?.killSwitches ?? new TriageKillSwitchService({ repo: this.repo, audit: this.audit });
    this.runtime = options?.runtime ?? connectorRuntime;
    this.vault = options?.vault ?? connectorCredentialVault;
    this.fetchImpl = options?.fetchImpl ?? fetch;
    this.notificationCenter = options?.notificationCenter;
    this.transport = options?.transport ?? ((payload) => this.executeOfficialApiSend(payload));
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

  public static getInstance(): TriageSendService {
    if (!TriageSendService.instance) {
      TriageSendService.instance = new TriageSendService();
    }
    return TriageSendService.instance;
  }

  public static setInstance(instance: TriageSendService | null): void {
    TriageSendService.instance = instance;
  }

  /** Startup crash recovery: transition any orphaned `sending` rows to `unknown` (never blind-retry). */
  public async recoverStuckSendingRecords(nowMs = Date.now()): Promise<number> {
    const recovered = await this.repo.recoverStuckSendingRecords(nowMs);
    if (recovered > 0) {
      await this.audit.appendEvent({
        eventType: 'send_unknown',
        actor: 'system:startup_recovery',
        decision: 'recovered_to_unknown',
        reason: `Transitioned ${recovered} in-flight sending record(s) to unknown after restart.`,
        meta: { recovered },
        timestamp: nowMs,
      });
    }
    return recovered;
  }

  /** Approve an existing outbox item without edits (optionally verifying exact `expectedBindingHash`). */
  public async approveOutbox(params: {
    outboxId: string;
    expectedBindingHash?: string;
    approvedBy?: string;
    approvedChannel?: string;
    dispatchNow?: boolean;
    nowMs?: number;
  }): Promise<{
    ok: boolean;
    outbox: TriageReplyOutbox | null;
    dispatchResult?: TriageDispatchResult;
    error?: string;
  }> {
    const nowMs = params.nowMs ?? Date.now();
    const outbox = await this.repo.getReplyOutbox(params.outboxId);
    if (!outbox) return { ok: false, outbox: null, error: 'Outbox record not found.' };
    if (outbox.status !== 'pending_approval' && outbox.status !== 'draft') {
      return { ok: false, outbox, error: `Cannot approve record in status "${outbox.status}".` };
    }
    if (params.expectedBindingHash && params.expectedBindingHash !== outbox.previewBindingHash) {
      return { ok: false, outbox, error: 'preview_binding_hash_mismatch' };
    }

    const bodyToApprove = outbox.approvedBody ?? outbox.draftBody;
    const approved = await this.repo.approveReplyOutbox({
      outboxId: outbox.id,
      approvedBody: bodyToApprove,
      approvedBindingHash: outbox.previewBindingHash,
      humanEdited: outbox.humanEdited,
      approvedBy: params.approvedBy ?? 'user',
      approvedChannel: params.approvedChannel ?? 'desktop_ui',
      nowMs,
    });
    if (!approved) {
      return {
        ok: false,
        outbox: await this.repo.getReplyOutbox(outbox.id),
        error: 'Approval state transition failed.',
      };
    }

    await this.audit.appendEvent({
      eventType: 'approved',
      accountId: outbox.accountId,
      itemId: outbox.itemId,
      outboxId: outbox.id,
      actor: params.approvedBy ?? 'user',
      decision: 'approved',
      meta: {
        approvedChannel: params.approvedChannel ?? 'desktop_ui',
        previewBindingHash: outbox.previewBindingHash,
      },
      timestamp: nowMs,
    });

    const updated = await this.repo.getReplyOutbox(outbox.id);
    if (params.dispatchNow && updated && updated.sendChannel === 'official_api') {
      const dispatchResult = await this.dispatchOutbox(updated.id, { nowMs });
      return { ok: dispatchResult.ok, outbox: await this.repo.getReplyOutbox(updated.id), dispatchResult };
    }

    return { ok: true, outbox: updated };
  }

  /**
   * Edit an outbox draft, recompute canonical `previewBindingHash`, bind `approvedBindingHash`,
   * mark `humanEdited = true`, and approve (optionally dispatching immediately).
   */
  public async editAndApproveOutbox(params: {
    outboxId: string;
    editedBody: string;
    editedSubject?: string | null;
    approvedBy?: string;
    approvedChannel?: string;
    dispatchNow?: boolean;
    nowMs?: number;
  }): Promise<{
    ok: boolean;
    outbox: TriageReplyOutbox | null;
    dispatchResult?: TriageDispatchResult;
    error?: string;
  }> {
    const nowMs = params.nowMs ?? Date.now();
    const outbox = await this.repo.getReplyOutbox(params.outboxId);
    if (!outbox) return { ok: false, outbox: null, error: 'Outbox record not found.' };
    if (outbox.status !== 'pending_approval' && outbox.status !== 'draft' && outbox.status !== 'approved') {
      return { ok: false, outbox, error: `Cannot edit and approve record in status "${outbox.status}".` };
    }

    const cleanBody = sanitizeReplyBody(params.editedBody);
    if (!cleanBody) {
      return { ok: false, outbox, error: 'Edited reply body cannot be empty.' };
    }

    const event = await this.repo.getInboxEvent(outbox.itemId);
    if (!event) {
      return { ok: false, outbox, error: 'Parent inbox event not found.' };
    }

    const nextSubject = params.editedSubject !== undefined ? params.editedSubject?.trim() || null : outbox.subject;
    const nextBindingHash = computeReplyPreviewBindingHash({
      channel: outbox.channel,
      accountId: outbox.accountId,
      recipientId: outbox.recipientId,
      threadId: outbox.threadId,
      inReplyToExternalId: event.externalId,
      subject: nextSubject,
      bodyText: cleanBody,
    });

    const db = await this.repo.getDriver();
    const updateRes = db
      .prepare(
        `UPDATE triage_reply_outbox
         SET subject = ?, approved_body = ?, preview_binding_hash = ?, approved_binding_hash = ?,
             human_edited = 1, approved_by = ?, approved_channel = ?, approved_at = ?,
             status = 'approved', updated_at = ?
         WHERE id = ? AND status IN ('draft', 'pending_approval', 'approved')`
      )
      .run(
        nextSubject,
        cleanBody,
        nextBindingHash,
        nextBindingHash,
        params.approvedBy ?? 'user',
        params.approvedChannel ?? 'desktop_ui',
        nowMs,
        nowMs,
        outbox.id
      );
    if ((updateRes.changes ?? 0) === 0) {
      return { ok: false, outbox: await this.repo.getReplyOutbox(outbox.id), error: 'Failed to save edited approval.' };
    }

    await this.audit.appendEvent({
      eventType: 'edited_and_approved',
      accountId: outbox.accountId,
      itemId: outbox.itemId,
      outboxId: outbox.id,
      actor: params.approvedBy ?? 'user',
      decision: 'edited_and_approved',
      meta: {
        approvedChannel: params.approvedChannel ?? 'desktop_ui',
        previousHash: outbox.previewBindingHash,
        nextBindingHash,
      },
      timestamp: nowMs,
    });

    const updated = await this.repo.getReplyOutbox(outbox.id);
    if (params.dispatchNow && updated && updated.sendChannel === 'official_api') {
      const dispatchResult = await this.dispatchOutbox(updated.id, { nowMs });
      return { ok: dispatchResult.ok, outbox: await this.repo.getReplyOutbox(updated.id), dispatchResult };
    }

    return { ok: true, outbox: updated };
  }

  /** Reject a pending/draft outbox item and run L4 rule-rejection tripwire if rule-matched. */
  public async rejectOutbox(params: {
    outboxId: string;
    reason?: string;
    actor?: string;
    nowMs?: number;
  }): Promise<{ ok: boolean; ruleAutoDisabled: boolean; outbox: TriageReplyOutbox | null; error?: string }> {
    const nowMs = params.nowMs ?? Date.now();
    const outbox = await this.repo.getReplyOutbox(params.outboxId);
    if (!outbox) return { ok: false, ruleAutoDisabled: false, outbox: null, error: 'Outbox record not found.' };
    if (outbox.status === 'sent' || outbox.status === 'sending') {
      return {
        ok: false,
        ruleAutoDisabled: false,
        outbox,
        error: `Cannot reject record already in status "${outbox.status}".`,
      };
    }

    await this.repo.markOutboxOutcome(outbox.id, 'rejected', {
      lastError: params.reason?.trim() || 'Rejected by user',
      nowMs,
    });

    await this.audit.appendEvent({
      eventType: 'rejected',
      accountId: outbox.accountId,
      itemId: outbox.itemId,
      outboxId: outbox.id,
      actor: params.actor ?? 'user',
      decision: 'rejected',
      reason: params.reason?.trim() || 'Rejected by user',
      timestamp: nowMs,
    });

    let ruleAutoDisabled = false;
    if (outbox.matchedRuleId) {
      const ruleRes = await this.killSwitches.recordRuleRejection({
        ruleId: outbox.matchedRuleId,
        accountId: outbox.accountId,
        outboxId: outbox.id,
        actor: params.actor ?? 'user',
        nowMs,
      });
      ruleAutoDisabled = ruleRes.autoDisabled;
    }

    return { ok: true, ruleAutoDisabled, outbox: await this.repo.getReplyOutbox(outbox.id) };
  }

  /**
   * Cancel a `queued_auto` reply within its 60-second undo grace window.
   * Atomically transitions ONLY if still `queued_auto` and `grace_until > nowMs` (not yet claimed for send).
   */
  public async cancelOutboxInGrace(params: {
    outboxId: string;
    actor?: string;
    nowMs?: number;
  }): Promise<{ ok: boolean; outbox: TriageReplyOutbox | null; error?: string }> {
    const nowMs = params.nowMs ?? Date.now();
    const outbox = await this.repo.getReplyOutbox(params.outboxId);
    if (!outbox) return { ok: false, outbox: null, error: 'Outbox record not found.' };

    const db = await this.repo.getDriver();
    const res = db
      .prepare(
        `UPDATE triage_reply_outbox
         SET status = 'cancelled', last_error = 'Cancelled during undo grace window.', updated_at = ?
         WHERE id = ? AND status = 'queued_auto' AND (grace_until IS NULL OR grace_until > ?)`
      )
      .run(nowMs, outbox.id, nowMs);

    if ((res.changes ?? 0) === 0) {
      return {
        ok: false,
        outbox: await this.repo.getReplyOutbox(outbox.id),
        error: 'Undo grace window has elapsed or reply was already dispatched.',
      };
    }

    await this.audit.appendEvent({
      eventType: 'auto_send_cancelled_in_grace',
      accountId: outbox.accountId,
      itemId: outbox.itemId,
      outboxId: outbox.id,
      actor: params.actor ?? 'user',
      decision: 'cancelled',
      reason: 'User cancelled auto-reply within grace window.',
      timestamp: nowMs,
    });

    return { ok: true, outbox: await this.repo.getReplyOutbox(outbox.id) };
  }

  /**
   * Dispatch one approved / queued_auto / retry_wait official-API outbox record
   * with full TOCTOU kill-switch, binding-hash, 24h window, CAS lock, quota, and no-blind-retry guarantees.
   */
  public async dispatchOutbox(outboxId: string, opts?: { nowMs?: number }): Promise<TriageDispatchResult> {
    const nowMs = opts?.nowMs ?? Date.now();
    const outbox = await this.repo.getReplyOutbox(outboxId);
    if (!outbox) {
      return { ok: false, outboxId, status: 'failed_permanent', reason: 'outbox_not_found' };
    }

    if (outbox.sendChannel !== 'official_api') {
      return {
        ok: false,
        outboxId: outbox.id,
        status: outbox.status,
        reason: `Outbox uses sendChannel "${outbox.sendChannel}" (not official_api).`,
      };
    }

    if (outbox.status !== 'approved' && outbox.status !== 'queued_auto' && outbox.status !== 'retry_wait') {
      return { ok: false, outboxId: outbox.id, status: outbox.status, reason: `not_dispatchable:${outbox.status}` };
    }

    // Honor grace window for queued_auto
    if (outbox.status === 'queued_auto' && outbox.graceUntil !== null && outbox.graceUntil > nowMs) {
      return { ok: false, outboxId: outbox.id, status: 'queued_auto', reason: 'grace_period_active' };
    }

    // Honor retry_wait schedule
    if (outbox.status === 'retry_wait' && outbox.nextRetryAt !== null && outbox.nextRetryAt > nowMs) {
      return { ok: false, outboxId: outbox.id, status: 'retry_wait', reason: 'retry_backoff_active' };
    }

    const isAutoSend = outbox.policyTier === 'auto_send' && !outbox.humanEdited && outbox.approvedBy === null;

    // 1. TOCTOU L1-L3 Kill-Switch Re-Check
    const ksCheck = await this.killSwitches.checkOutboundAllowed({
      accountId: outbox.accountId,
      isAutoSend,
    });
    if (!ksCheck.allowed) {
      const nextStatus = outbox.status === 'queued_auto' ? 'cancelled' : outbox.status;
      if (outbox.status === 'queued_auto') {
        await this.repo.markOutboxOutcome(outbox.id, 'cancelled', {
          lastError: ksCheck.reason ?? 'Blocked by kill switch',
          nowMs,
        });
      }
      await this.audit.appendEvent({
        eventType: 'send_failed',
        accountId: outbox.accountId,
        itemId: outbox.itemId,
        outboxId: outbox.id,
        actor: 'system:toctou_guard',
        decision: 'blocked_by_kill_switch',
        reason: ksCheck.reason ?? 'Kill switch active',
        meta: { layer: ksCheck.layer, isAutoSend },
        timestamp: nowMs,
      });
      return { ok: false, outboxId: outbox.id, status: nextStatus, reason: ksCheck.reason ?? 'kill_switch_active' };
    }

    const [account, event] = await Promise.all([
      this.repo.getConnectedAccount(outbox.accountId),
      this.repo.getInboxEvent(outbox.itemId),
    ]);
    if (!account || !event) {
      await this.repo.markOutboxOutcome(outbox.id, 'failed_permanent', {
        lastError: !account ? 'Connected account missing' : 'Parent inbox event missing',
        nowMs,
      });
      return { ok: false, outboxId: outbox.id, status: 'failed_permanent', reason: 'missing_account_or_event' };
    }

    // 2. TOCTOU Preview-Binding Hash Re-Verification
    const bodyText = sanitizeReplyBody(outbox.approvedBody ?? outbox.draftBody);
    const recomputedHash = computeReplyPreviewBindingHash({
      channel: outbox.channel,
      accountId: outbox.accountId,
      recipientId: outbox.recipientId,
      threadId: outbox.threadId,
      inReplyToExternalId: event.externalId,
      subject: outbox.subject,
      bodyText,
    });
    const hashValid =
      recomputedHash === outbox.previewBindingHash &&
      (outbox.policyTier === 'auto_send' || outbox.approvedBindingHash === recomputedHash);
    if (!hashValid) {
      const db = await this.repo.getDriver();
      db.prepare(
        `UPDATE triage_reply_outbox
         SET status = 'pending_approval', approved_binding_hash = NULL,
             last_error = 'Preview binding hash mismatch detected at send time; re-approval required.',
             updated_at = ?
         WHERE id = ?`
      ).run(nowMs, outbox.id);
      await this.audit.appendEvent({
        eventType: 'send_failed',
        accountId: outbox.accountId,
        itemId: outbox.itemId,
        outboxId: outbox.id,
        actor: 'system:toctou_guard',
        decision: 'voided_hash_mismatch',
        reason: 'Preview binding hash mismatch at send time.',
        meta: { expected: outbox.previewBindingHash, recomputed: recomputedHash },
        timestamp: nowMs,
      });
      return { ok: false, outboxId: outbox.id, status: 'pending_approval', reason: 'preview_binding_hash_mismatch' };
    }

    // 3. Re-verify Platform Messaging Window (24h window for FB Page Messenger & IG Business DMs)
    if (event.replyWindowExpiresAt !== null && event.replyWindowExpiresAt <= nowMs) {
      await this.repo.markOutboxOutcome(outbox.id, 'failed_permanent', {
        lastError: 'Platform 24-hour messaging window has expired.',
        nowMs,
      });
      await this.audit.appendEvent({
        eventType: 'send_failed',
        accountId: outbox.accountId,
        itemId: outbox.itemId,
        outboxId: outbox.id,
        actor: 'system:window_guard',
        decision: 'window_expired',
        reason: 'Platform messaging window expired before send.',
        timestamp: nowMs,
      });
      return { ok: false, outboxId: outbox.id, status: 'failed_permanent', reason: 'reply_window_expired' };
    }

    // 4. Check ConnectorRuntime circuit state before claiming/reserving quota
    let connectorStatus: ReturnType<ConnectorRuntime['getState']> = null;
    try {
      connectorStatus = this.runtime.getState(account.connectorId);
    } catch {
      connectorStatus = null;
    }
    if (
      connectorStatus &&
      (connectorStatus.circuitState === 'AUTH_REQUIRED' ||
        (connectorStatus.circuitState === 'OPEN' &&
          connectorStatus.cooldownUntil !== null &&
          connectorStatus.cooldownUntil > nowMs))
    ) {
      return {
        ok: false,
        outboxId: outbox.id,
        status: outbox.status,
        reason: `connector_circuit_${connectorStatus.circuitState.toLowerCase()}`,
      };
    }

    // 5. Atomic CAS claim (`approved|queued_auto|retry_wait -> sending`) BEFORE quota reservation
    // so concurrent workers racing on the same outboxId can NEVER double-send or double-burn quota.
    const claimed = await this.repo.tryClaimOutboxForSend(outbox.id, recomputedHash, nowMs);
    if (!claimed) {
      const current = await this.repo.getReplyOutbox(outbox.id);
      return { ok: false, outboxId: outbox.id, status: current?.status ?? outbox.status, reason: 'cas_claim_lost' };
    }

    // 6. Atomic persistent quota reservation (per-account hourly + per-contact 24h auto-reply cap)
    const quota = await this.repo.checkAndReserveSendQuota({
      accountId: outbox.accountId,
      recipientId: outbox.recipientId,
      isAutoReply: isAutoSend,
      nowMs,
    });
    if (!quota.allowed) {
      // Zero bytes have left the host: safely park in retry_wait and clear side_effect_possible.
      const db = await this.repo.getDriver();
      db.prepare(
        `UPDATE triage_reply_outbox
         SET status = 'retry_wait', side_effect_possible = 0, send_attempt = MAX(0, send_attempt - 1),
             next_retry_at = ?, last_error = ?, updated_at = ?
         WHERE id = ? AND status = 'sending'`
      ).run(nowMs + 15 * 60_000, quota.reason ?? 'Rate limit exceeded', nowMs, outbox.id);

      await this.audit.appendEvent({
        eventType: 'rate_limited',
        accountId: outbox.accountId,
        itemId: outbox.itemId,
        outboxId: outbox.id,
        actor: 'system:rate_limiter',
        decision: 'rate_limited',
        reason: quota.reason ?? 'Rate limit exceeded',
        meta: {
          accountHourlyCount: quota.accountHourlyCount,
          contactDailyAutoCount: quota.contactDailyAutoCount,
        },
        timestamp: nowMs,
      });
      return { ok: false, outboxId: outbox.id, status: 'retry_wait', reason: quota.reason ?? 'rate_limited' };
    }

    const rfc3834Headers = buildRfc3834EmailHeaders({
      isAutoSend,
      inReplyToExternalId: event.externalId,
    });

    await this.audit.appendEvent({
      eventType: 'send_started',
      accountId: outbox.accountId,
      itemId: outbox.itemId,
      outboxId: outbox.id,
      actor: isAutoSend ? `policy:${outbox.matchedRuleId ?? 'auto'}` : (outbox.approvedBy ?? 'user'),
      meta: { channel: outbox.channel, provider: account.provider, attempt: outbox.sendAttempt + 1 },
      timestamp: nowMs,
    });

    // 7. Execute official API transport
    let transportResult: OfficialSendTransportResult;
    try {
      transportResult = await this.transport({
        outbox,
        account,
        event,
        bodyText,
        subject: outbox.subject,
        isAutoSend,
        rfc3834Headers,
      });
    } catch (err) {
      // Unclassified transport exception after dispatch started -> fail-safe to `unknown` (NO blind retry!)
      transportResult = {
        outcome: 'unknown',
        reason: err instanceof Error ? err.message : String(err),
      };
    }

    // 8. Handle result cleanly
    if (transportResult.outcome === 'sent') {
      await this.repo.markOutboxSent(outbox.id, transportResult.externalSentId, nowMs);
      this.killSwitches.recordSendSuccess(account.id);

      // Track daily counter & thread anti-loop counter
      const dayBucket = new Date(nowMs).toISOString().slice(0, 10).replace(/-/g, '');
      await this.repo.incrementRateLimit({
        scopeKey: `acct:${account.id}:day:${dayBucket}`,
        windowExpiresAt: nowMs + DAY_MS,
        incrementConsecutiveAuto: isAutoSend,
        nowMs,
      });
      if (outbox.threadId) {
        await this.repo.incrementRateLimit({
          scopeKey: `thread:${account.id}:${outbox.threadId}`,
          windowExpiresAt: nowMs + DAY_MS,
          incrementConsecutiveAuto: isAutoSend,
          nowMs,
        });
      }

      await this.audit.appendEvent({
        eventType: 'send_succeeded',
        accountId: outbox.accountId,
        itemId: outbox.itemId,
        outboxId: outbox.id,
        actor: isAutoSend ? `policy:${outbox.matchedRuleId ?? 'auto'}` : (outbox.approvedBy ?? 'user'),
        decision: 'sent',
        meta: { externalSentId: transportResult.externalSentId, provider: account.provider },
        timestamp: nowMs,
      });

      return {
        ok: true,
        outboxId: outbox.id,
        status: 'sent',
        externalSentId: transportResult.externalSentId,
      };
    }

    if (transportResult.outcome === 'unknown') {
      // NEVER blind-retry when outcome is unknown!
      await this.repo.markOutboxOutcome(outbox.id, 'unknown', {
        lastError: `${transportResult.reason} (Verify in native app before resending.)`,
        nowMs,
      });
      await this.audit.appendEvent({
        eventType: 'send_unknown',
        accountId: outbox.accountId,
        itemId: outbox.itemId,
        outboxId: outbox.id,
        actor: 'system:send_worker',
        decision: 'unknown_no_retry',
        reason: transportResult.reason,
        timestamp: nowMs,
      });
      const notifier = await this.resolveNotificationCenter();
      if (notifier) {
        await notifier
          .notify(
            'triage_approval_needed',
            'Reply delivery status unknown',
            `Could not confirm whether reply to ${outbox.recipientId} landed. Please verify in the native app before resending.`
          )
          .catch(() => {});
      }
      return { ok: false, outboxId: outbox.id, status: 'unknown', reason: transportResult.reason };
    }

    if (transportResult.outcome === 'retry_wait' && outbox.sendAttempt + 1 < MAX_RETRY_ATTEMPTS) {
      const retryDelayMs = Math.max(30_000, transportResult.retryAfterMs ?? 60_000);
      await this.repo.markOutboxOutcome(outbox.id, 'retry_wait', {
        lastError: transportResult.reason,
        nextRetryAt: nowMs + retryDelayMs,
        nowMs,
      });
      const l4 = await this.killSwitches.recordSendFailure({
        accountId: account.id,
        reason: transportResult.reason,
        outboxId: outbox.id,
        nowMs,
      });
      await this.audit.appendEvent({
        eventType: 'send_failed',
        accountId: outbox.accountId,
        itemId: outbox.itemId,
        outboxId: outbox.id,
        actor: 'system:send_worker',
        decision: 'retry_wait',
        reason: transportResult.reason,
        meta: { retryDelayMs, autoTripped: l4.autoTripped },
        timestamp: nowMs,
      });
      return {
        ok: false,
        outboxId: outbox.id,
        status: 'retry_wait',
        reason: transportResult.reason,
        autoTripped: l4.autoTripped,
      };
    }

    // Permanent failure (or retries exhausted)
    await this.repo.markOutboxOutcome(outbox.id, 'failed_permanent', {
      lastError: transportResult.reason,
      nowMs,
    });
    if (transportResult.outcome === 'failed_permanent' && transportResult.authExpired) {
      await this.repo.updateAccountSyncState(account.id, {
        status: 'auth_required',
        lastError: transportResult.reason,
      });
    }
    const l4 = await this.killSwitches.recordSendFailure({
      accountId: account.id,
      reason: transportResult.reason,
      outboxId: outbox.id,
      nowMs,
    });
    await this.audit.appendEvent({
      eventType: 'send_failed',
      accountId: outbox.accountId,
      itemId: outbox.itemId,
      outboxId: outbox.id,
      actor: 'system:send_worker',
      decision: 'failed_permanent',
      reason: transportResult.reason,
      meta: { autoTripped: l4.autoTripped },
      timestamp: nowMs,
    });
    return {
      ok: false,
      outboxId: outbox.id,
      status: 'failed_permanent',
      reason: transportResult.reason,
      autoTripped: l4.autoTripped,
    };
  }

  /** Sweep ready `approved`, elapsed `queued_auto`, and due `retry_wait` official-API records. */
  public async processReadyOutbox(opts?: { nowMs?: number; limit?: number }): Promise<TriageDispatchResult[]> {
    const nowMs = opts?.nowMs ?? Date.now();
    const limit = Math.max(1, Math.min(50, opts?.limit ?? 20));
    const [approved, queuedAuto, retryWait] = await Promise.all([
      this.repo.listReplyOutbox({ status: 'approved', limit }),
      this.repo.listReplyOutbox({ status: 'queued_auto', limit }),
      this.repo.listReplyOutbox({ status: 'retry_wait', limit }),
    ]);

    const candidates = [
      ...approved,
      ...queuedAuto.filter((r) => r.graceUntil === null || r.graceUntil <= nowMs),
      ...retryWait.filter((r) => r.nextRetryAt === null || r.nextRetryAt <= nowMs),
    ]
      .filter((r) => r.sendChannel === 'official_api')
      .slice(0, limit);

    const results: TriageDispatchResult[] = [];
    for (const row of candidates) {
      results.push(await this.dispatchOutbox(row.id, { nowMs }));
    }
    return results;
  }

  // ─── Built-In Official API Senders ────────────────────────────────────────

  private async executeOfficialApiSend(payload: OfficialSendPayload): Promise<OfficialSendTransportResult> {
    const { account } = payload;
    switch (account.provider) {
      case 'gmail':
        return this.sendViaGmailApi(payload);
      case 'outlook':
        return this.sendViaMicrosoftGraph(payload);
      case 'imap':
        return this.sendViaSmtp(payload);
      case 'facebook_page':
        return this.sendViaFacebookPageMessenger(payload);
      case 'instagram_business':
      case 'instagram_creator':
        return this.sendViaInstagramDm(payload);
      default:
        return {
          outcome: 'failed_permanent',
          reason: `Provider "${account.provider}" does not support official outbound API sending.`,
        };
    }
  }

  private async sendViaGmailApi(payload: OfficialSendPayload): Promise<OfficialSendTransportResult> {
    const vaultId = payload.account.credentialVaultId || payload.account.id;
    const candidateIds = Array.from(new Set([vaultId, payload.account.id].filter(Boolean)));

    let accessToken = '';
    try {
      accessToken = await resolveGmailVaultAccessToken({
        vault: this.vault,
        candidateIds,
        fetchImpl: this.fetchImpl,
      });
    } catch (err) {
      const status = (err as { httpStatus?: number })?.httpStatus;
      const msg = redactAccessTokenFromError(err instanceof Error ? err.message : String(err));
      return {
        outcome: 'failed_permanent',
        authExpired: status === 401 || status === 403 || !status,
        httpStatus: status ?? 401,
        reason: `Gmail token resolution failed: ${msg}`,
      };
    }

    const stored = await this.vault.getJsonSecret<MailOAuthSecret>(vaultId).catch((): null => null);
    const fromEmail = stored?.email || payload.account.accountHandle;

    const rawMime = buildRfc2822RawEmail({
      from: fromEmail,
      to: payload.outbox.recipientId,
      subject: payload.subject || 'Re: Your message',
      body: payload.bodyText,
      headers: payload.rfc3834Headers,
    });

    return this.postJsonWithOutcomeClassification({
      url: GMAIL_SEND_URL,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        raw: toBase64Url(rawMime),
        ...(payload.outbox.threadId ? { threadId: payload.outbox.threadId } : {}),
      }),
      extractId: (data) => (typeof data?.id === 'string' ? data.id : `gmail:${Date.now()}`),
    });
  }

  private async sendViaMicrosoftGraph(payload: OfficialSendPayload): Promise<OfficialSendTransportResult> {
    const vaultId = payload.account.credentialVaultId || payload.account.id;
    const secret = await this.vault.getJsonSecret<MailOAuthSecret>(vaultId);
    if (!secret?.accessToken?.trim()) {
      return {
        outcome: 'failed_permanent',
        authExpired: true,
        httpStatus: 401,
        reason: `Outlook token missing for ${vaultId}.`,
      };
    }

    let accessToken = secret.accessToken.trim();
    const isExpired = typeof secret.expiresAt === 'number' && Date.now() + 60_000 >= secret.expiresAt;
    if (isExpired) {
      if (!secret.refreshToken?.trim()) {
        return {
          outcome: 'failed_permanent',
          authExpired: true,
          httpStatus: 401,
          reason: `Outlook access token expired for ${vaultId} and no refreshToken is stored.`,
        };
      }
      try {
        const refreshed = await refreshMicrosoftAccessToken({
          refreshToken: secret.refreshToken,
          clientId: secret.clientId,
          tenantId: secret.tenantId,
          fetchImpl: this.fetchImpl,
        });
        accessToken = refreshed.accessToken;
        const nextExpiresAt = refreshed.expiresIn ? Date.now() + refreshed.expiresIn * 1000 : null;
        await this.vault.setJsonSecret({
          id: vaultId,
          connectorType: 'outlook',
          accountLabel: secret.email || vaultId,
          scopes: ['Mail.Read', 'Mail.Send', 'offline_access'],
          expiresAt: nextExpiresAt,
          payload: {
            ...secret,
            accessToken,
            refreshToken: refreshed.refreshToken ?? secret.refreshToken,
            expiresAt: nextExpiresAt,
          },
        });
      } catch (err) {
        return {
          outcome: 'failed_permanent',
          authExpired: true,
          httpStatus: 401,
          reason: `Outlook token refresh failed: ${redactAccessTokenFromError(err instanceof Error ? err.message : String(err))}`,
        };
      }
    }

    // Microsoft Graph requires custom internetMessageHeaders to start with x-/X-, plus we include standard Auto-Submitted
    const internetMessageHeaders = [
      { name: 'X-Auto-Response-Suppress', value: 'All' },
      { name: 'X-Auto-Submitted', value: payload.rfc3834Headers['Auto-Submitted'] ?? 'no' },
    ];

    return this.postJsonWithOutcomeClassification({
      url: MS_GRAPH_SEND_MAIL_URL,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: {
          subject: payload.subject || 'Re: Your message',
          body: { contentType: 'Text', content: payload.bodyText },
          toRecipients: [{ emailAddress: { address: payload.outbox.recipientId } }],
          internetMessageHeaders,
        },
        saveToSentItems: true,
      }),
      extractId: () => `msgraph:${Date.now()}`,
    });
  }

  private async sendViaSmtp(payload: OfficialSendPayload): Promise<OfficialSendTransportResult> {
    const vaultId = payload.account.credentialVaultId || payload.account.id;
    const secret = await this.vault.getJsonSecret<SmtpAccountSecret>(vaultId);
    if (!secret?.username || !secret?.password) {
      return { outcome: 'failed_permanent', authExpired: true, reason: `SMTP credentials missing for ${vaultId}.` };
    }
    const smtpHost = secret.smtpHost?.trim() || secret.host?.trim().replace(/^imap\./i, 'smtp.');
    if (!smtpHost) {
      return { outcome: 'failed_permanent', reason: 'SMTP host not configured.' };
    }
    const fromEmail = secret.fromEmail?.trim() || payload.account.accountHandle || secret.username;
    const rawMessage = buildRfc2822RawEmail({
      from: fromEmail,
      to: payload.outbox.recipientId,
      subject: payload.subject || 'Re: Your message',
      body: payload.bodyText,
      headers: payload.rfc3834Headers,
    });

    try {
      const res = await sendEmailViaTlsSmtp({
        host: smtpHost,
        port: secret.smtpPort || 465,
        username: secret.username,
        password: secret.password,
        from: fromEmail,
        to: payload.outbox.recipientId,
        rawMessage,
      });
      return { outcome: 'sent', externalSentId: res.externalSentId };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('SMTP_AMBIGUOUS_')) {
        return { outcome: 'unknown', reason: msg };
      }
      const status = (err as { httpStatus?: number })?.httpStatus;
      if (status === 401) {
        return { outcome: 'failed_permanent', authExpired: true, httpStatus: 401, reason: msg };
      }
      if (status === 429) {
        return { outcome: 'retry_wait', httpStatus: 429, reason: msg };
      }
      return { outcome: 'failed_permanent', httpStatus: status, reason: msg };
    }
  }

  private async sendViaFacebookPageMessenger(payload: OfficialSendPayload): Promise<OfficialSendTransportResult> {
    const pageId = payload.account.externalAccountId.trim();
    const vaultId = payload.account.credentialVaultId || `facebook_page:${pageId}`;
    const cred = await this.vault.getCredential(vaultId);
    const rawSecret = cred?.secret?.trim() ?? '';
    if (!rawSecret) {
      return {
        outcome: 'failed_permanent',
        authExpired: true,
        httpStatus: 401,
        reason: `Facebook Page token missing for ${vaultId}.`,
      };
    }

    let accessToken = '';
    let parsedObj: { accessToken?: unknown; expiresAt?: unknown } | null = null;
    try {
      const candidate: unknown = JSON.parse(rawSecret);
      if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
        parsedObj = candidate as { accessToken?: unknown; expiresAt?: unknown };
      } else {
        return {
          outcome: 'failed_permanent',
          authExpired: true,
          httpStatus: 401,
          reason: `Facebook Page token invalid for ${vaultId}.`,
        };
      }
    } catch {
      // Legacy non-JSON raw page access token string
      accessToken = rawSecret;
    }

    if (parsedObj) {
      if (typeof parsedObj.expiresAt === 'number' && Date.now() >= parsedObj.expiresAt) {
        return {
          outcome: 'failed_permanent',
          authExpired: true,
          httpStatus: 401,
          reason: `Facebook Page token expired for ${vaultId}.`,
        };
      }
      if (typeof parsedObj.accessToken !== 'string' || !parsedObj.accessToken.trim()) {
        return {
          outcome: 'failed_permanent',
          authExpired: true,
          httpStatus: 401,
          reason: `Facebook Page token missing accessToken field for ${vaultId}.`,
        };
      }
      accessToken = parsedObj.accessToken.trim();
    }

    return this.postJsonWithOutcomeClassification({
      url: `${META_GRAPH_BASE}/${encodeURIComponent(pageId)}/messages`,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        recipient: { id: payload.outbox.recipientId },
        messaging_type: 'RESPONSE',
        message: { text: payload.bodyText },
      }),
      extractId: (data) => (typeof data?.message_id === 'string' ? data.message_id : `fb_msg:${Date.now()}`),
    });
  }

  private async sendViaInstagramDm(payload: OfficialSendPayload): Promise<OfficialSendTransportResult> {
    const igUserId = payload.account.externalAccountId.trim().replace(/^instagram:/i, '');
    let accessToken = '';
    try {
      const ig = new InstagramConnector({ vault: this.vault, runtime: this.runtime, fetchImpl: this.fetchImpl });
      const tok = await ig.ensureValidToken(igUserId);
      accessToken = tok.accessToken;
    } catch (err) {
      return {
        outcome: 'failed_permanent',
        authExpired: true,
        httpStatus: 401,
        reason: redactAccessTokenFromError(err instanceof Error ? err.message : String(err)),
      };
    }

    return this.postJsonWithOutcomeClassification({
      url: `${META_GRAPH_BASE}/${encodeURIComponent(igUserId)}/messages`,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        recipient: { id: payload.outbox.recipientId },
        message: { text: payload.bodyText },
      }),
      extractId: (data) => (typeof data?.message_id === 'string' ? data.message_id : `ig_msg:${Date.now()}`),
    });
  }

  private async postJsonWithOutcomeClassification(params: {
    url: string;
    headers: Record<string, string>;
    body: string;
    extractId: (data: Record<string, unknown> | null) => string;
  }): Promise<OfficialSendTransportResult> {
    let res: Response;
    try {
      res = await this.fetchImpl(params.url, {
        method: 'POST',
        headers: params.headers,
        body: params.body,
      });
    } catch (err) {
      // Network error/timeout during POST -> request may have reached remote server; NEVER blind-retry!
      logger.warn('[TriageSendService] Ambiguous network failure during POST send:', err);
      return {
        outcome: 'unknown',
        reason: `Ambiguous transport error during send: ${redactAccessTokenFromError(err instanceof Error ? err.message : String(err))}`,
      };
    }

    if (res.ok) {
      const data = (await res.json().catch((): null => null)) as Record<string, unknown> | null;
      return { outcome: 'sent', externalSentId: params.extractId(data) };
    }

    const errText = redactAccessTokenFromError(await res.text().catch((): string => ''));
    if (res.status === 401 || res.status === 403) {
      return {
        outcome: 'failed_permanent',
        authExpired: true,
        httpStatus: res.status,
        reason: `Auth rejected (${res.status}): ${errText.slice(0, 200)}`,
      };
    }
    if (res.status === 429) {
      const retryAfterHeader = res.headers?.get?.('retry-after');
      const seconds = retryAfterHeader ? Number.parseInt(retryAfterHeader, 10) : Number.NaN;
      return {
        outcome: 'retry_wait',
        httpStatus: 429,
        retryAfterMs: Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 60_000,
        reason: `Rate limited (429): ${errText.slice(0, 200)}`,
      };
    }
    if (res.status >= 500) {
      // 5xx on POST may or may not have processed the send remotely -> mark unknown (no blind retry)
      return {
        outcome: 'unknown',
        reason: `Server error (${res.status}) with ambiguous delivery outcome: ${errText.slice(0, 200)}`,
      };
    }
    return {
      outcome: 'failed_permanent',
      httpStatus: res.status,
      reason: `Rejected by provider (${res.status}): ${errText.slice(0, 200)}`,
    };
  }
}

export const triageSendService = TriageSendService.getInstance();
