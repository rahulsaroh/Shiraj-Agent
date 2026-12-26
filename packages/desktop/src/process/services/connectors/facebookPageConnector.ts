/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { EcoConnectedAccount, EcoInboxEvent, InsertInboxEventInput } from '@/common/triage/types';
import { TriageRepository } from '../triage/triageRepository';
import { connectorCredentialVault, type ConnectorCredentialVault } from './connectorCredentialVault';
import { connectorRuntime, createConnectorHttpError, type ConnectorRuntime } from './connectorRuntime';
import { mapRuntimeStatusToAccountStatus, redactAccessTokenFromError } from './mail/gmailTokenResolver';
import type { AccountSyncResult } from './mail/types';

const FB_GRAPH_API_BASE = 'https://graph.facebook.com/v22.0';
const FB_PAGE_QUOTA_POLICY = { dailyLimit: 4_800, softCeilingRatio: 0.85 };
const DAY_MS = 24 * 60 * 60 * 1000;

export type FacebookPageOAuthSecret = {
  accessToken: string;
  pageId?: string;
  pageName?: string;
  expiresAt?: number | null;
};

type FbConversationsResponse = {
  data?: Array<{
    id: string;
    updated_time?: string;
    unread_count?: number;
    messages?: {
      data?: Array<{
        id: string;
        message?: string;
        created_time?: string;
        from?: { id?: string; name?: string };
      }>;
    };
  }>;
};

type FbFeedResponse = {
  data?: Array<{
    id: string;
    message?: string;
    permalink_url?: string;
    comments?: {
      data?: Array<{
        id: string;
        message?: string;
        created_time?: string;
        from?: { id?: string; name?: string };
      }>;
    };
  }>;
};

/**
 * Official Meta Graph API v22+ read-only Facebook Pages connector.
 *
 * - Fetches Page Messenger conversations (DMs with 24h reply window) and Page post comments.
 * - Multi-Page safe: each Page is keyed by `facebook_page:<pageId>` in `ConnectorCredentialVault`.
 * - Guarded by `ConnectorRuntime` circuit breakers and quota policies.
 */
export class FacebookPageConnector {
  private static instance: FacebookPageConnector | null = null;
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

  public static getInstance(): FacebookPageConnector {
    if (!FacebookPageConnector.instance) {
      FacebookPageConnector.instance = new FacebookPageConnector();
    }
    return FacebookPageConnector.instance;
  }

  public async savePageToken(pageId: string, secret: FacebookPageOAuthSecret): Promise<void> {
    const cleanId = pageId.trim().replace(/^facebook_page:/i, '');
    await this.vault.setJsonSecret({
      id: `facebook_page:${cleanId}`,
      connectorType: 'facebook_page',
      accountLabel: secret.pageName?.trim() || cleanId,
      scopes: ['pages_show_list', 'pages_read_engagement', 'pages_messaging', 'pages_read_user_content'],
      expiresAt: secret.expiresAt ?? null,
      payload: {
        ...secret,
        pageId: cleanId,
      },
    });
  }

  private async resolvePageToken(account: EcoConnectedAccount, nowMs: number): Promise<string> {
    const vaultId = account.credentialVaultId || `facebook_page:${account.externalAccountId}`;
    const raw = await this.vault.getCredential(vaultId);
    const rawSecret = raw?.secret?.trim() ?? '';
    if (!rawSecret) {
      throw createConnectorHttpError(`Facebook Page token missing for ${vaultId}.`, { httpStatus: 401 });
    }

    let parsed: FacebookPageOAuthSecret | null = null;
    try {
      const candidate: unknown = JSON.parse(rawSecret);
      if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
        parsed = candidate as FacebookPageOAuthSecret;
      } else {
        throw createConnectorHttpError(`Facebook Page token invalid for ${vaultId}.`, { httpStatus: 401 });
      }
    } catch (err) {
      if ((err as { httpStatus?: number })?.httpStatus === 401) throw err;
      // Non-JSON legacy raw token string
      return rawSecret;
    }

    if (
      typeof parsed.expiresAt === 'number' &&
      Number.isFinite(parsed.expiresAt) &&
      nowMs + 60_000 >= parsed.expiresAt
    ) {
      throw createConnectorHttpError(`Facebook Page token expired for ${vaultId}.`, { httpStatus: 401 });
    }
    if (typeof parsed.accessToken === 'string' && parsed.accessToken.trim()) {
      return parsed.accessToken.trim();
    }
    throw createConnectorHttpError(`Facebook Page accessToken missing in stored secret for ${vaultId}.`, {
      httpStatus: 401,
    });
  }

  private async fetchJson<T>(url: string, accessToken: string): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
      });
    } catch (err) {
      const msg = redactAccessTokenFromError(err instanceof Error ? err.message : String(err));
      throw createConnectorHttpError(msg, { isOffline: true });
    }
    if (!res.ok) {
      const body = await res.text().catch((): string => '');
      throw createConnectorHttpError(
        redactAccessTokenFromError(`Facebook Graph API error ${res.status}: ${body.slice(0, 200)}`),
        {
          httpStatus: res.status,
          retryAfter: res.headers?.get?.('retry-after') ?? null,
        }
      );
    }
    return (await res.json()) as T;
  }

  public async syncPageInbox(params: {
    account: EcoConnectedAccount;
    isBackground?: boolean;
    nowMs?: number;
  }): Promise<AccountSyncResult> {
    const nowMs = params.nowMs ?? Date.now();
    const { account } = params;
    const pageId = account.externalAccountId.trim();

    const exec = await this.runtime.executeWithCache<InsertInboxEventInput[]>(
      {
        connectorId: account.connectorId,
        connectorType: 'facebook_page',
        label: account.displayName,
        entityKey: 'page_inbox_and_comments',
        quotaCost: 2,
        isBackground: params.isBackground !== false,
        quotaPolicy: FB_PAGE_QUOTA_POLICY,
        now: nowMs,
      },
      async () => {
        const token = await this.resolvePageToken(account, nowMs);
        const items: InsertInboxEventInput[] = [];

        // 1. Page Messenger Conversations (DMs)
        const convRes = await this.fetchJson<FbConversationsResponse>(
          `${FB_GRAPH_API_BASE}/${encodeURIComponent(pageId)}/conversations?fields=id,updated_time,unread_count,messages.limit(5){id,from,message,created_time}&limit=20`,
          token
        );
        for (const conv of convRes.data ?? []) {
          const isUnread = (conv.unread_count ?? 0) > 0;
          for (const msg of conv.messages?.data ?? []) {
            // Skip outbound echoes sent by the Page itself
            if (msg.from?.id && msg.from.id === pageId) continue;
            const ts = msg.created_time ? Date.parse(msg.created_time) : nowMs;
            const receivedAt = Number.isFinite(ts) ? ts : nowMs;
            items.push({
              accountId: account.id,
              domain: 'social',
              channel: 'facebook',
              provider: 'facebook_page',
              source: 'official_api',
              itemKind: 'dm',
              externalId: `fb_dm:${msg.id}`,
              threadId: conv.id,
              senderId: msg.from?.id ?? null,
              senderName: msg.from?.name ?? 'Facebook User',
              senderHandle: msg.from?.id ?? null,
              subject: null,
              bodySnippet: msg.message ?? '',
              receivedAt,
              replyWindowExpiresAt: receivedAt + DAY_MS,
              isUnread,
              deepLinkUrl: `https://business.facebook.com/latest/inbox/all?asset_id=${encodeURIComponent(pageId)}`,
            });
          }
        }

        // 2. Page Feed Comments
        const feedRes = await this.fetchJson<FbFeedResponse>(
          `${FB_GRAPH_API_BASE}/${encodeURIComponent(pageId)}/feed?fields=id,message,permalink_url,comments.limit(10){id,from,message,created_time}&limit=10`,
          token
        );
        for (const post of feedRes.data ?? []) {
          const postTitle = (post.message ?? '').slice(0, 80) || `Post ${post.id}`;
          for (const comment of post.comments?.data ?? []) {
            if (comment.from?.id && comment.from.id === pageId) continue;
            const ts = comment.created_time ? Date.parse(comment.created_time) : nowMs;
            const receivedAt = Number.isFinite(ts) ? ts : nowMs;
            items.push({
              accountId: account.id,
              domain: 'social',
              channel: 'facebook',
              provider: 'facebook_page',
              source: 'official_api',
              itemKind: 'comment',
              externalId: `fb_comment:${comment.id}`,
              threadId: post.id,
              senderId: comment.from?.id ?? null,
              senderName: comment.from?.name ?? 'Facebook User',
              senderHandle: comment.from?.id ?? null,
              subject: postTitle,
              bodySnippet: comment.message ?? '',
              receivedAt,
              isUnread: true,
              riskFlags: ['public_comment'],
              deepLinkUrl: post.permalink_url ?? `https://www.facebook.com/${encodeURIComponent(post.id)}`,
            });
          }
        }

        return items;
      }
    );

    const events: EcoInboxEvent[] = [];
    let ingestedCount = 0;
    let dedupedCount = 0;

    if (!exec.fromCache && exec.data) {
      for (const input of exec.data) {
        const res = await this.triageRepo.insertInboxEvent(input);
        events.push(res.event);
        if (res.inserted) ingestedCount += 1;
        else dedupedCount += 1;
      }
      await this.triageRepo.updateAccountSyncState(account.id, {
        status: 'live',
        lastSyncedAt: nowMs,
        lastError: null,
      });
    } else if (exec.lastError) {
      await this.triageRepo.updateAccountSyncState(account.id, {
        status: mapRuntimeStatusToAccountStatus(exec.sourceStatus, exec.lastError),
        lastError: redactAccessTokenFromError(exec.lastError),
      });
    }

    return {
      accountId: account.id,
      provider: 'facebook_page',
      ingestedCount,
      dedupedCount,
      nextCursor: null,
      sourceStatus: exec.sourceStatus,
      fromCache: exec.fromCache,
      lastError: exec.lastError ? redactAccessTokenFromError(exec.lastError) : null,
      events,
    };
  }
}

export const facebookPageConnector = FacebookPageConnector.getInstance();
