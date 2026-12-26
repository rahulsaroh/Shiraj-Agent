/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { EcoInboxEvent } from '@/common/triage/types';
import { TriageRepository } from '../../triage/triageRepository';
import { connectorCredentialVault, type ConnectorCredentialVault } from '../connectorCredentialVault';
import { connectorRuntime, createConnectorHttpError, type ConnectorRuntime } from '../connectorRuntime';
import { mapRuntimeStatusToAccountStatus, resolveGmailVaultAccessToken } from './gmailTokenResolver';
import {
  buildMailInboxEventInput,
  detectSocialMailMirrorSignal,
  extractDeterministicMailHeaders,
  parseMailAddressHeader,
} from './mailNotificationParser';
import type { AccountSyncResult, NormalizedMailRecord, ReadOnlyAccountSyncOptions } from './types';

const GMAIL_API_BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';
const GMAIL_QUOTA_POLICY = { dailyLimit: 50_000, softCeilingRatio: 0.85 };

type GmailMessageDetail = {
  id: string;
  threadId?: string;
  snippet?: string;
  historyId?: string;
  internalDate?: string;
  labelIds?: string[];
  payload?: { headers?: Array<{ name: string; value: string }> };
};

/**
 * Multi-account read-only Gmail REST adapter.
 *
 * - Reads per-account JSON OAuth secret (`gmail:<email>`) from `ConnectorCredentialVault`
 *   (with legacy raw-token compatibility).
 * - Automatically refreshes expired access tokens using `refreshGoogleAccessToken`.
 * - Runs through `ConnectorRuntime` circuit breakers & daily quota guardrails.
 * - Writes normalized emails into `eco_inbox_events` via `TriageRepository.insertInboxEvent`.
 */
export class GmailInboxAdapter {
  private readonly triageRepo: TriageRepository;
  private readonly runtime: ConnectorRuntime;
  private readonly vault: ConnectorCredentialVault;
  private readonly fetchImpl: typeof fetch;

  constructor(options?: {
    triageRepo?: TriageRepository;
    runtime?: ConnectorRuntime;
    vault?: ConnectorCredentialVault;
    fetchImpl?: typeof fetch;
  }) {
    this.triageRepo = options?.triageRepo ?? TriageRepository.getInstance();
    this.runtime = options?.runtime ?? connectorRuntime;
    this.vault = options?.vault ?? connectorCredentialVault;
    this.fetchImpl = options?.fetchImpl ?? fetch;
  }

  private async resolveValidToken(vaultId: string, nowMs: number): Promise<string> {
    return resolveGmailVaultAccessToken({
      vault: this.vault,
      candidateIds: [vaultId],
      fetchImpl: this.fetchImpl,
      nowMs,
    });
  }

  private async fetchJson<T>(url: string, accessToken: string): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
      });
    } catch (err) {
      throw createConnectorHttpError(err instanceof Error ? err.message : String(err), { isOffline: true });
    }

    if (!res.ok) {
      const body = await res.text().catch((): string => '');
      throw createConnectorHttpError(`Gmail API error ${res.status}: ${body.slice(0, 200)}`, {
        httpStatus: res.status,
        retryAfter: res.headers?.get?.('retry-after') ?? null,
      });
    }

    return (await res.json()) as T;
  }

  public async syncAccount(options: ReadOnlyAccountSyncOptions): Promise<AccountSyncResult> {
    const nowMs = options.nowMs ?? Date.now();
    const { account } = options;
    const vaultId = account.credentialVaultId || account.id;
    const maxResults = Math.max(1, Math.min(50, options.maxResults ?? 25));

    const exec = await this.runtime.executeWithCache<{
      records: NormalizedMailRecord[];
      nextCursor: string | null;
    }>(
      {
        connectorId: account.connectorId,
        connectorType: 'gmail',
        label: account.displayName,
        entityKey: 'inbox_delta',
        quotaCost: 10,
        isBackground: options.isBackground !== false,
        quotaPolicy: GMAIL_QUOTA_POLICY,
        now: nowMs,
      },
      async () => {
        const token = await this.resolveValidToken(vaultId, nowMs);
        let messageIds: string[] = [];
        let nextCursor: string | null = account.syncCursor;

        // Incremental history sync when a valid Gmail historyId cursor exists
        if (account.syncCursor && /^\d+$/.test(account.syncCursor)) {
          try {
            const hist = await this.fetchJson<{
              historyId?: string;
              history?: Array<{ messagesAdded?: Array<{ message?: { id?: string } }> }>;
            }>(
              `${GMAIL_API_BASE}/history?startHistoryId=${encodeURIComponent(account.syncCursor)}&historyTypes=messageAdded&maxResults=${maxResults}`,
              token
            );
            const idSet = new Set<string>();
            for (const entry of hist.history ?? []) {
              for (const added of entry.messagesAdded ?? []) {
                if (added.message?.id) idSet.add(added.message.id);
              }
            }
            messageIds = Array.from(idSet).slice(0, maxResults);
            if (hist.historyId) nextCursor = hist.historyId;
          } catch (err) {
            // HTTP 404 on historyId means cursor expired -> reset cursor and fall through to recent list
            if ((err as { httpStatus?: number })?.httpStatus !== 404) throw err;
            nextCursor = null;
          }
        }

        if (messageIds.length === 0 && (!account.syncCursor || !nextCursor)) {
          const list = await this.fetchJson<{ messages?: Array<{ id: string }> }>(
            `${GMAIL_API_BASE}/messages?q=${encodeURIComponent('in:inbox newer_than:2d')}&maxResults=${maxResults}`,
            token
          );
          messageIds = (list.messages ?? []).map((m) => m.id);
        }

        const records: NormalizedMailRecord[] = [];
        for (const msgId of messageIds) {
          const detail = await this.fetchJson<GmailMessageDetail>(
            `${GMAIL_API_BASE}/messages/${encodeURIComponent(msgId)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date&metadataHeaders=List-Unsubscribe&metadataHeaders=Auto-Submitted&metadataHeaders=Precedence`,
            token
          );
          if (detail.historyId && (!nextCursor || Number(detail.historyId) > Number(nextCursor))) {
            nextCursor = detail.historyId;
          }
          const hdrs = detail.payload?.headers ?? [];
          const lookup = (name: string): string | undefined =>
            hdrs.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value;
          const fromRaw = lookup('from') ?? '';
          const { senderName, senderHandle } = parseMailAddressHeader(fromRaw);
          const receivedAt = detail.internalDate ? Number(detail.internalDate) : nowMs;
          const isUnread = Array.isArray(detail.labelIds) ? detail.labelIds.includes('UNREAD') : true;

          records.push({
            externalId: detail.id,
            threadId: detail.threadId ?? null,
            senderId: senderHandle,
            senderName,
            senderHandle,
            subject: lookup('subject') ?? null,
            bodySnippet: detail.snippet ?? '',
            receivedAt: Number.isFinite(receivedAt) ? receivedAt : nowMs,
            isUnread,
            deepLinkUrl: `https://mail.google.com/mail/u/0/#inbox/${encodeURIComponent(detail.threadId ?? detail.id)}`,
            headers: extractDeterministicMailHeaders(lookup, senderHandle),
          });
        }

        return { records, nextCursor };
      }
    );

    const events: EcoInboxEvent[] = [];
    let ingestedCount = 0;
    let dedupedCount = 0;

    if (!exec.fromCache && exec.data) {
      for (const record of exec.data.records) {
        const res = await this.triageRepo.insertInboxEvent(
          buildMailInboxEventInput({
            accountId: account.id,
            provider: 'gmail',
            source: 'official_api',
            record,
          })
        );
        events.push(res.event);
        if (res.inserted) ingestedCount += 1;
        else dedupedCount += 1;

        // Also mirror Facebook/Instagram official notification emails into Green-Zone social mirror rows
        const socialSignal = detectSocialMailMirrorSignal(record);
        if (socialSignal) {
          const mirrorAccountId = `${socialSignal.provider}:${account.externalAccountId}`;
          await this.triageRepo.insertInboxEvent({
            accountId: mirrorAccountId,
            domain: 'social',
            channel: socialSignal.channel,
            provider: socialSignal.provider,
            source: 'mail_mirror',
            itemKind: socialSignal.itemKind,
            externalId: `mailmirror:${record.externalId}`,
            senderName: socialSignal.senderName,
            senderHandle: record.senderHandle,
            subject: socialSignal.subject,
            bodySnippet: socialSignal.bodySnippet,
            receivedAt: record.receivedAt,
            isUnread: record.isUnread,
            deepLinkUrl: record.deepLinkUrl,
            autoEnsureAccount: {
              externalAccountId: account.externalAccountId,
              accountHandle: `${account.accountHandle} (${socialSignal.channel} alerts)`,
              displayName: `${socialSignal.channel === 'instagram' ? 'Instagram' : 'Facebook'} Mail Alerts (${account.accountHandle})`,
            },
          });
        }
      }

      await this.triageRepo.updateAccountSyncState(account.id, {
        status: 'live',
        syncCursor: exec.data.nextCursor,
        lastSyncedAt: nowMs,
        lastError: null,
      });
    } else if (exec.lastError) {
      await this.triageRepo.updateAccountSyncState(account.id, {
        status: mapRuntimeStatusToAccountStatus(exec.sourceStatus, exec.lastError),
        lastError: exec.lastError,
      });
    }

    return {
      accountId: account.id,
      provider: 'gmail',
      ingestedCount,
      dedupedCount,
      nextCursor: exec.data?.nextCursor ?? account.syncCursor,
      sourceStatus: exec.sourceStatus,
      fromCache: exec.fromCache,
      lastError: exec.lastError,
      events,
    };
  }
}
