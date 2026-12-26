/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { EcoInboxEvent } from '@/common/triage/types';
import { refreshMicrosoftAccessToken } from '../../oauth/microsoftOAuthService';
import { TriageRepository } from '../../triage/triageRepository';
import { connectorCredentialVault, type ConnectorCredentialVault } from '../connectorCredentialVault';
import { connectorRuntime, createConnectorHttpError, type ConnectorRuntime } from '../connectorRuntime';
import { mapRuntimeStatusToAccountStatus, wrapOAuthRefreshError } from './gmailTokenResolver';
import {
  buildMailInboxEventInput,
  detectSocialMailMirrorSignal,
  extractDeterministicMailHeaders,
} from './mailNotificationParser';
import type { AccountSyncResult, MailOAuthSecret, NormalizedMailRecord, ReadOnlyAccountSyncOptions } from './types';

const MS_GRAPH_DELTA_URL =
  'https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$select=id,conversationId,subject,bodyPreview,from,receivedDateTime,isRead,webLink,internetMessageHeaders&$top=25';
const OUTLOOK_QUOTA_POLICY = { dailyLimit: 20_000, softCeilingRatio: 0.85 };

type GraphMailItem = {
  id: string;
  conversationId?: string;
  subject?: string;
  bodyPreview?: string;
  receivedDateTime?: string;
  isRead?: boolean;
  webLink?: string;
  from?: { emailAddress?: { name?: string; address?: string } };
  internetMessageHeaders?: Array<{ name?: string; value?: string }>;
};

/**
 * Multi-account read-only Outlook / Microsoft 365 Graph adapter (`/inbox/messages/delta`).
 */
export class OutlookInboxAdapter {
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
    const secret = await this.vault.getJsonSecret<MailOAuthSecret>(vaultId);
    if (!secret?.accessToken) {
      throw createConnectorHttpError(`Outlook OAuth token missing for ${vaultId}.`, { httpStatus: 401 });
    }

    const isExpired = typeof secret.expiresAt === 'number' && nowMs + 60_000 >= secret.expiresAt;
    if (isExpired) {
      if (!secret.refreshToken?.trim()) {
        throw createConnectorHttpError(
          `Outlook OAuth access token expired for ${vaultId} and no refreshToken is available.`,
          { httpStatus: 401 }
        );
      }
      let refreshed: Awaited<ReturnType<typeof refreshMicrosoftAccessToken>>;
      try {
        refreshed = await refreshMicrosoftAccessToken({
          refreshToken: secret.refreshToken,
          clientId: secret.clientId,
          tenantId: secret.tenantId,
          fetchImpl: this.fetchImpl,
        });
      } catch (err) {
        throw wrapOAuthRefreshError('Microsoft', err);
      }
      const nextExpiresAt = refreshed.expiresIn ? nowMs + refreshed.expiresIn * 1000 : null;
      await this.vault.setJsonSecret({
        id: vaultId,
        connectorType: 'outlook',
        accountLabel: secret.email || vaultId,
        scopes: ['Mail.Read', 'offline_access'],
        expiresAt: nextExpiresAt,
        payload: {
          ...secret,
          accessToken: refreshed.accessToken,
          refreshToken: refreshed.refreshToken ?? secret.refreshToken,
          expiresAt: nextExpiresAt,
        },
      });
      return refreshed.accessToken;
    }

    return secret.accessToken;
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
      throw createConnectorHttpError(`Microsoft Graph Mail error ${res.status}: ${body.slice(0, 200)}`, {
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

    const exec = await this.runtime.executeWithCache<{
      records: NormalizedMailRecord[];
      nextCursor: string | null;
    }>(
      {
        connectorId: account.connectorId,
        connectorType: 'outlook',
        label: account.displayName,
        entityKey: 'inbox_delta',
        quotaCost: 2,
        isBackground: options.isBackground !== false,
        quotaPolicy: OUTLOOK_QUOTA_POLICY,
        now: nowMs,
      },
      async () => {
        const token = await this.resolveValidToken(vaultId, nowMs);
        const hasDeltaCursor = Boolean(
          account.syncCursor && account.syncCursor.startsWith('https://graph.microsoft.com/')
        );
        const targetUrl = hasDeltaCursor ? account.syncCursor! : MS_GRAPH_DELTA_URL;

        type GraphDeltaResponse = {
          value?: GraphMailItem[];
          '@odata.deltaLink'?: string;
          '@odata.nextLink'?: string;
        };
        let data: GraphDeltaResponse;
        try {
          data = await this.fetchJson<GraphDeltaResponse>(targetUrl, token);
        } catch (err) {
          // HTTP 410 Gone means @odata.deltaLink expired -> reset and fall back to fresh delta sync
          if (hasDeltaCursor && (err as { httpStatus?: number })?.httpStatus === 410) {
            data = await this.fetchJson<GraphDeltaResponse>(MS_GRAPH_DELTA_URL, token);
          } else {
            throw err;
          }
        }

        const records: NormalizedMailRecord[] = (data.value ?? []).map((item) => {
          const email = item.from?.emailAddress?.address?.trim().toLowerCase() ?? null;
          const name = item.from?.emailAddress?.name?.trim() || email || '';
          const hdrList = item.internetMessageHeaders ?? [];
          const lookup = (hdrName: string): string | undefined =>
            hdrList.find((h) => h.name?.toLowerCase() === hdrName.toLowerCase())?.value;
          const parsedTs = item.receivedDateTime ? Date.parse(item.receivedDateTime) : nowMs;

          return {
            externalId: item.id,
            threadId: item.conversationId ?? null,
            senderId: email,
            senderName: name,
            senderHandle: email,
            subject: item.subject ?? null,
            bodySnippet: item.bodyPreview ?? '',
            receivedAt: Number.isFinite(parsedTs) ? parsedTs : nowMs,
            isUnread: item.isRead !== true,
            deepLinkUrl: item.webLink ?? null,
            headers: extractDeterministicMailHeaders(lookup, email),
          };
        });

        return {
          records,
          nextCursor: data['@odata.deltaLink'] ?? data['@odata.nextLink'] ?? account.syncCursor,
        };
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
            provider: 'outlook',
            source: 'official_api',
            record,
          })
        );
        events.push(res.event);
        if (res.inserted) ingestedCount += 1;
        else dedupedCount += 1;

        const socialSignal = detectSocialMailMirrorSignal(record);
        if (socialSignal) {
          await this.triageRepo.insertInboxEvent({
            accountId: `${socialSignal.provider}:${account.externalAccountId}`,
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
      provider: 'outlook',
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
