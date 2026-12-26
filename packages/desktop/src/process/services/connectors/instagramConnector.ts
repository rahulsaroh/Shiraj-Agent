/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { AutonomyPolicy, EcoSocialChannel, EcoSocialMetricSnapshot } from '@/common/ecosystem/types';
import type { EcoConnectedAccount, EcoInboxEvent, InsertInboxEventInput } from '@/common/triage/types';
import type { PublishRequest } from '@/common/types/pipeline/pipelineTypes';
import { createLogger } from '@/common/utils/logger';
import { EcosystemRepository } from '../ecosystem/ecosystemRepository';
import { TriageRepository } from '../triage/triageRepository';
import type { AccountSyncResult } from './mail/types';
import { enforceModelCallBudget } from '../org/orgBudgetGuard';
import { computePreviewBindingHash, computePublishContentHash } from '../pipeline/artifactHasher';
import type { PlatformPublisher } from '../pipeline/publishService';
import { connectorCredentialVault, type ConnectorCredentialVault } from './connectorCredentialVault';
import {
  connectorRuntime,
  createConnectorHttpError,
  DEFAULT_CONNECTOR_QUOTA_POLICIES,
  type ConnectorRuntime,
  type ExecuteWithCacheResult,
} from './connectorRuntime';
import { mapRuntimeStatusToAccountStatus, redactAccessTokenFromError } from './mail/gmailTokenResolver';

const logger = createLogger('instagramConnector');

const IG_GRAPH_API_BASE = 'https://graph.facebook.com/v22.0';
const IG_REFRESH_API_BASE = 'https://graph.instagram.com';

/** Meta long-lived tokens expire after 60 days; proactively refresh at day 45 (15 days remaining). */
export const INSTAGRAM_TOKEN_LIFETIME_DAYS = 60;
export const INSTAGRAM_TOKEN_REFRESH_AT_DAY = 45;
export const INSTAGRAM_TOKEN_REFRESH_THRESHOLD_MS =
  (INSTAGRAM_TOKEN_LIFETIME_DAYS - INSTAGRAM_TOKEN_REFRESH_AT_DAY) * 86_400_000;

/** Official Instagram Content Publishing API hard limit: 50 API-published posts per rolling 24h. */
export const INSTAGRAM_DAILY_POST_CAP = 50;
const DAY_MS = 24 * 60 * 60 * 1000;

export type InstagramOAuthSecret = {
  accessToken: string;
  igUserId?: string;
  handle?: string;
  issuedAt?: number;
  expiresAt?: number;
  accountType?: 'BUSINESS' | 'MEDIA_CREATOR';
};

export type InstagramSyncResult = {
  channelId: string;
  snapshot: EcoSocialMetricSnapshot | null;
  tokenRefreshed: boolean;
  sourceStatus: ExecuteWithCacheResult<EcoSocialMetricSnapshot>['sourceStatus'];
  fromCache: boolean;
  lastError: string | null;
};

export type InstagramAutonomyOptions = {
  autonomyPolicy: AutonomyPolicy;
  accountVerified: boolean;
  checkBudget?: () => Promise<{ allowed: boolean; reason?: string }> | { allowed: boolean; reason?: string };
  expectedPreviewBindingHash?: string;
};

/**
 * Official Meta / Instagram Graph API v22+ connector (Business / Creator accounts).
 *
 * - Auto-refreshes 60-day long-lived tokens proactively at day 45 (`issuedAt` >= 45d or <= 15d remaining).
 * - Uses the unified `views` metric (post-2025 Meta Graph API deprecation of `impressions`/`plays`).
 * - Enforces Meta's 50 posts / rolling 24h publishing cap.
 * - Provides 2-step `InstagramGraphPublisher` container publishing adapter for `PublishService`.
 */
export class InstagramConnector {
  private static instance: InstagramConnector | null = null;
  private readonly repo: EcosystemRepository;
  private readonly runtime: ConnectorRuntime;
  private readonly vault: ConnectorCredentialVault;
  private readonly fetchImpl: typeof fetch;
  /** Per-account rolling 24h publish timestamps to enforce Meta's 50 posts/24h cap. */
  private readonly publishTimestamps = new Map<string, number[]>();

  constructor(options?: {
    repo?: EcosystemRepository;
    runtime?: ConnectorRuntime;
    vault?: ConnectorCredentialVault;
    fetchImpl?: typeof fetch;
  }) {
    this.repo = options?.repo ?? EcosystemRepository.getInstance();
    this.runtime = options?.runtime ?? connectorRuntime;
    this.vault = options?.vault ?? connectorCredentialVault;
    this.fetchImpl = options?.fetchImpl ?? fetch;
  }

  public static getInstance(): InstagramConnector {
    if (!InstagramConnector.instance) {
      InstagramConnector.instance = new InstagramConnector();
    }
    return InstagramConnector.instance;
  }

  public async saveOAuthTokens(accountId: string, secret: InstagramOAuthSecret): Promise<void> {
    const now = Date.now();
    const igUserId = (secret.igUserId?.trim() || accountId.trim()).replace(/^instagram:/i, '');
    const vaultId = `instagram:${igUserId}`;
    const issuedAt = secret.issuedAt ?? now;
    const expiresAt = secret.expiresAt ?? issuedAt + INSTAGRAM_TOKEN_LIFETIME_DAYS * DAY_MS;
    await this.vault.setJsonSecret({
      id: vaultId,
      connectorType: 'instagram',
      accountLabel: secret.handle?.trim() || igUserId,
      scopes: [
        'instagram_basic',
        'instagram_manage_insights',
        'instagram_manage_messages',
        'instagram_manage_comments',
        'instagram_content_publish',
      ],
      expiresAt,
      payload: {
        ...secret,
        igUserId,
        issuedAt,
        expiresAt,
      },
    });
  }

  /** Returns true when a 60-day Instagram token has reached day 45+ (<= 15 days left). */
  public needsTokenRefresh(secret: InstagramOAuthSecret, now = Date.now()): boolean {
    if (typeof secret.expiresAt === 'number' && Number.isFinite(secret.expiresAt)) {
      return secret.expiresAt - now <= INSTAGRAM_TOKEN_REFRESH_THRESHOLD_MS;
    }
    if (typeof secret.issuedAt === 'number' && Number.isFinite(secret.issuedAt)) {
      return now - secret.issuedAt >= INSTAGRAM_TOKEN_REFRESH_AT_DAY * DAY_MS;
    }
    return false;
  }

  /** Proactively refreshes a long-lived Instagram token and persists the renewed secret in vault. */
  public async ensureValidToken(
    accountId: string,
    options?: { explicitToken?: string; now?: number }
  ): Promise<{ accessToken: string; refreshed: boolean }> {
    const now = options?.now ?? Date.now();
    if (options?.explicitToken?.trim()) {
      return { accessToken: options.explicitToken.trim(), refreshed: false };
    }

    const normalizedAccountId = accountId.trim().replace(/^instagram:/i, '');
    const vaultId = `instagram:${normalizedAccountId}`;
    const stored =
      (await this.vault.getJsonSecret<InstagramOAuthSecret>(vaultId)) ??
      (normalizedAccountId === 'default'
        ? await this.vault.getJsonSecret<InstagramOAuthSecret>('instagram:default')
        : null);

    if (!stored?.accessToken) {
      throw createConnectorHttpError(`Instagram Graph token missing for account ${accountId}.`, {
        httpStatus: 401,
      });
    }

    if (!this.needsTokenRefresh(stored, now)) {
      return { accessToken: stored.accessToken, refreshed: false };
    }

    const refreshUrl = `${IG_REFRESH_API_BASE}/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(stored.accessToken)}`;
    const refreshed = await this.fetchJson<{ access_token: string; expires_in?: number }>(refreshUrl);
    const expiresInMs = (refreshed.expires_in ?? INSTAGRAM_TOKEN_LIFETIME_DAYS * 86_400) * 1000;

    await this.saveOAuthTokens(accountId, {
      ...stored,
      accessToken: refreshed.access_token,
      issuedAt: now,
      expiresAt: now + expiresInMs,
    });

    logger.info(`[InstagramConnector] Auto-refreshed 60-day token for ${accountId}`);
    return { accessToken: refreshed.access_token, refreshed: true };
  }

  private async fetchJson<T>(
    url: string,
    init?: Omit<RequestInit, 'headers'> & { headers?: Record<string, string> }
  ): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          ...init?.headers,
        },
      });
    } catch (err) {
      throw createConnectorHttpError(redactAccessTokenFromError(err instanceof Error ? err.message : String(err)), {
        isOffline: true,
      });
    }

    if (!res.ok) {
      const body = await res.text().catch((): string => '');
      throw createConnectorHttpError(
        redactAccessTokenFromError(`Instagram Graph API error ${res.status}: ${body.slice(0, 240)}`),
        {
          httpStatus: res.status,
          retryAfter: res.headers?.get?.('retry-after') ?? null,
        }
      );
    }

    return (await res.json()) as T;
  }

  /** Returns number of API publishes for `accountId` in the last rolling 24 hours. */
  public getPublishCountLast24h(accountId: string, now = Date.now()): number {
    const cutoff = now - DAY_MS;
    const recent = (this.publishTimestamps.get(accountId) ?? []).filter((ts) => ts >= cutoff);
    this.publishTimestamps.set(accountId, recent);
    return recent.length;
  }

  /** Seed rolling publish timestamps (useful for testing or restoring from persistent publish records). */
  public recordLocalPublishTimestamp(accountId: string, ts = Date.now()): void {
    const cutoff = ts - DAY_MS;
    const recent = (this.publishTimestamps.get(accountId) ?? []).filter((t) => t >= cutoff);
    recent.push(ts);
    this.publishTimestamps.set(accountId, recent);
  }

  /**
   * Syncs Instagram Business/Creator account profile + recent media + `views` insights
   * into `eco_social_metric_snapshots`.
   */
  public async syncAccountMetrics(
    channel: Pick<EcoSocialChannel, 'id' | 'accountId' | 'displayName'>,
    options?: {
      windowDays?: number;
      isBackground?: boolean;
      accessToken?: string;
      now?: number;
    }
  ): Promise<InstagramSyncResult> {
    const now = options?.now ?? Date.now();
    const windowDays = options?.windowDays ?? 30;
    const todayKey = new Date(now).toISOString().slice(0, 10);
    const normalizedAccountId = channel.accountId.trim().replace(/^instagram:/i, '');
    const connectorId = `instagram:${normalizedAccountId}`;
    let tokenRefreshed = false;

    const exec = await this.runtime.executeWithCache<EcoSocialMetricSnapshot>(
      {
        connectorId,
        connectorType: 'instagram',
        label: channel.displayName,
        entityKey: `metrics:${windowDays}d`,
        quotaCost: 3,
        isBackground: options?.isBackground !== false,
        quotaPolicy: DEFAULT_CONNECTOR_QUOTA_POLICIES.instagram,
        now,
      },
      async () => {
        const tokenState = await this.ensureValidToken(normalizedAccountId, {
          explicitToken: options?.accessToken,
          now,
        });
        tokenRefreshed = tokenState.refreshed;
        const token = tokenState.accessToken;

        // 1. Account followers & media count
        const profile = await this.fetchJson<{
          followers_count?: number;
          media_count?: number;
        }>(
          `${IG_GRAPH_API_BASE}/${encodeURIComponent(normalizedAccountId)}?fields=followers_count,media_count&access_token=${encodeURIComponent(token)}`
        );

        // 2. Recent media items (using Graph v22 unified `views` metric)
        const mediaRes = await this.fetchJson<{
          data?: Array<{
            id: string;
            caption?: string;
            like_count?: number;
            comments_count?: number;
            timestamp?: string;
            insights?: { data?: Array<{ name: string; values?: Array<{ value?: number }> }> };
          }>;
        }>(
          `${IG_GRAPH_API_BASE}/${encodeURIComponent(normalizedAccountId)}/media?fields=id,caption,like_count,comments_count,timestamp,insights.metric(views,shares)&limit=25&access_token=${encodeURIComponent(token)}`
        );

        const cutoffMs = now - windowDays * DAY_MS;
        let postsInWindow = 0;
        let views = 0;
        let likes = 0;
        let comments = 0;
        let shares = 0;
        let topTitle: string | null = null;
        let topViews = 0;

        for (const m of mediaRes.data ?? []) {
          const ts = m.timestamp ? Date.parse(m.timestamp) : now;
          if (Number.isFinite(ts) && ts < cutoffMs) continue;
          postsInWindow += 1;

          const itemLikes = Number(m.like_count ?? 0) || 0;
          const itemComments = Number(m.comments_count ?? 0) || 0;
          const viewEntry = m.insights?.data?.find((d) => d.name === 'views');
          const shareEntry = m.insights?.data?.find((d) => d.name === 'shares');
          const itemViews = Number(viewEntry?.values?.[0]?.value ?? 0) || 0;
          const itemShares = Number(shareEntry?.values?.[0]?.value ?? 0) || 0;

          views += itemViews;
          likes += itemLikes;
          comments += itemComments;
          shares += itemShares;

          if (itemViews >= topViews) {
            topViews = itemViews;
            topTitle = (m.caption ?? '').slice(0, 80) || `Post ${m.id}`;
          }
        }

        const followers = Number(profile.followers_count ?? 0) || 0;
        const velocityScore = Math.min(
          100,
          Math.round((postsInWindow / Math.max(1, windowDays / 7)) * 18 + Math.min(60, Math.log10(views + 10) * 12))
        );

        return this.repo.upsertSocialMetric({
          channelId: channel.id,
          dateKey: todayKey,
          windowDays,
          videosPosted: postsInWindow,
          views,
          watchHours: 0,
          likes,
          comments,
          shares,
          subscribersTotal: followers,
          subscriberDelta: 0,
          velocityScore,
          topContentTitle: topTitle,
          topContentViews: topTitle ? topViews : null,
          analyticsAsOf: todayKey,
          recordedAt: now,
        });
      }
    );

    return {
      channelId: channel.id,
      snapshot: exec.data,
      tokenRefreshed,
      sourceStatus: exec.sourceStatus,
      fromCache: exec.fromCache,
      lastError: exec.lastError,
    };
  }

  /**
   * 2-step Instagram Graph Container Publisher (`POST /{ig-user-id}/media` -> `POST /{ig-user-id}/media_publish`)
   * implementing `PublishService`'s `PlatformPublisher` interface.
   *
   * Enforces:
   * - Rolling 50 posts / 24h Meta API cap
   * - Initial `approval_required` (blocks unapproved auto-publish unless `auto_after_verified` + verified account)
   * - `$5/night` budget cap and optional preview-binding hash verification
   */
  public createGraphPublisher(options?: {
    accountId?: string;
    accessToken?: string;
    autonomy?: InstagramAutonomyOptions;
  }): PlatformPublisher {
    return async (request: PublishRequest) => {
      const now = Date.now();
      const rawAccountId =
        options?.accountId ??
        (typeof request.payload.igUserId === 'string'
          ? request.payload.igUserId
          : typeof request.payload.accountId === 'string'
            ? request.payload.accountId
            : 'default');
      const accountId = rawAccountId.trim().replace(/^instagram:/i, '') || 'default';

      const autonomy: InstagramAutonomyOptions = options?.autonomy ?? {
        autonomyPolicy:
          request.payload.autonomyPolicy === 'auto_after_verified' ? 'auto_after_verified' : 'approval_required',
        accountVerified: request.payload.accountVerified === true,
      };

      // 1. Verify preview-binding hash if provided
      const contentHash = request.contentHash?.trim() || computePublishContentHash(request.payload);
      const previewBindingHash = computePreviewBindingHash({
        platform: request.platform,
        contentHash,
        payload: request.payload,
      });
      if (autonomy.expectedPreviewBindingHash && autonomy.expectedPreviewBindingHash !== previewBindingHash) {
        throw new Error('InstagramGraphPublisher blocked: preview-binding hash mismatch.');
      }

      // 2. Enforce human approval unless graduated autonomy verified or force-approved by human
      const canAutoPublish = autonomy.autonomyPolicy === 'auto_after_verified' && autonomy.accountVerified === true;
      if (!request.force && !canAutoPublish) {
        throw new Error('InstagramGraphPublisher requires human approval before publishing.');
      }

      // 3. Enforce $5/night budget cap
      const budgetResult = autonomy.checkBudget
        ? await autonomy.checkBudget()
        : (() => {
            const res = enforceModelCallBudget({
              runId: `publish:instagram:${request.projectId}`,
              agentRole: 'instagram_publisher',
              isOvernightRun: true,
            });
            return { allowed: res.allowed, reason: res.reason ?? undefined };
          })();
      if (!budgetResult.allowed) {
        throw new Error(`InstagramGraphPublisher blocked by budget cap: ${budgetResult.reason ?? 'over budget'}`);
      }

      // 4. Enforce 50 posts / rolling 24h API cap
      const recentCount = this.getPublishCountLast24h(accountId, now);
      if (recentCount >= INSTAGRAM_DAILY_POST_CAP) {
        throw createConnectorHttpError(
          `Instagram daily publish cap reached (${recentCount}/${INSTAGRAM_DAILY_POST_CAP} posts in 24h).`,
          { httpStatus: 429, retryAfter: 3600 }
        );
      }

      const { accessToken } = await this.ensureValidToken(accountId, {
        explicitToken: options?.accessToken,
        now,
      });

      const isReel = Boolean(request.payload.videoUrl);
      const caption = request.payload.caption ?? request.payload.description ?? request.payload.title;

      // Step 1: Create media container
      const containerPayload: Record<string, unknown> = {
        caption,
        access_token: accessToken,
      };
      if (isReel) {
        containerPayload.media_type = 'REELS';
        containerPayload.video_url = request.payload.videoUrl;
      } else if (request.payload.thumbnailUrl) {
        containerPayload.image_url = request.payload.thumbnailUrl;
      } else {
        throw new Error('InstagramGraphPublisher requires either videoUrl (Reels) or thumbnailUrl (Image).');
      }

      const container = await this.fetchJson<{ id: string }>(
        `${IG_GRAPH_API_BASE}/${encodeURIComponent(accountId)}/media`,
        {
          method: 'POST',
          body: JSON.stringify(containerPayload),
        }
      );

      // Step 2: Publish container
      const published = await this.fetchJson<{ id: string }>(
        `${IG_GRAPH_API_BASE}/${encodeURIComponent(accountId)}/media_publish`,
        {
          method: 'POST',
          body: JSON.stringify({
            creation_id: container.id,
            access_token: accessToken,
          }),
        }
      );

      this.recordLocalPublishTimestamp(accountId, now);

      return {
        postId: published.id,
        url: `https://www.instagram.com/p/${published.id}/`,
        metadata: {
          creationId: container.id,
          mediaType: isReel ? 'REELS' : 'IMAGE',
          autonomyPolicy: autonomy.autonomyPolicy,
          accountVerified: autonomy.accountVerified,
          previewBindingHash,
          postsLast24h: this.getPublishCountLast24h(accountId, now),
        },
      };
    };
  }

  /**
   * Read-only multi-account Instagram Business/Creator inbox & activity sync per `igUserId`:
   * - DMs via `GET /{igUserId}/conversations?platform=instagram` (`instagram_manage_messages`, 24h window)
   * - Comments via `GET /{igUserId}/media?fields=...,comments{...}` (`instagram_manage_comments`)
   * - Mentions via `GET /{igUserId}/mentioned_media`
   */
  public async syncAccountInboxActivity(params: {
    account: EcoConnectedAccount;
    triageRepo?: TriageRepository;
    isBackground?: boolean;
    accessToken?: string;
    nowMs?: number;
  }): Promise<AccountSyncResult> {
    const nowMs = params.nowMs ?? Date.now();
    const { account } = params;
    const igUserId = account.externalAccountId.trim().replace(/^instagram:/i, '');
    const triageRepo = params.triageRepo ?? TriageRepository.getInstance();
    const provider = account.provider === 'instagram_creator' ? 'instagram_creator' : 'instagram_business';

    const exec = await this.runtime.executeWithCache<InsertInboxEventInput[]>(
      {
        connectorId: account.connectorId,
        connectorType: 'instagram',
        label: account.displayName,
        entityKey: 'inbox_dm_comments_mentions',
        quotaCost: 3,
        isBackground: params.isBackground !== false,
        quotaPolicy: DEFAULT_CONNECTOR_QUOTA_POLICIES.instagram,
        now: nowMs,
      },
      async () => {
        const { accessToken } = await this.ensureValidToken(igUserId, {
          explicitToken: params.accessToken,
          now: nowMs,
        });
        const items: InsertInboxEventInput[] = [];

        const authHeaders = { Authorization: `Bearer ${accessToken}` };

        // 1. Instagram DMs (conversations)
        const convRes = await this.fetchJson<{
          data?: Array<{
            id: string;
            updated_time?: string;
            messages?: {
              data?: Array<{
                id: string;
                message?: string;
                created_time?: string;
                from?: { id?: string; username?: string; name?: string };
              }>;
            };
          }>;
        }>(
          `${IG_GRAPH_API_BASE}/${encodeURIComponent(igUserId)}/conversations?platform=instagram&fields=id,updated_time,messages.limit(5){id,from,message,created_time}&limit=20`,
          { headers: authHeaders }
        );
        for (const conv of convRes.data ?? []) {
          for (const msg of conv.messages?.data ?? []) {
            if (msg.from?.id && msg.from.id === igUserId) continue;
            const ts = msg.created_time ? Date.parse(msg.created_time) : nowMs;
            const receivedAt = Number.isFinite(ts) ? ts : nowMs;
            const handle = msg.from?.username ? `@${msg.from.username}` : (msg.from?.id ?? null);
            items.push({
              accountId: account.id,
              domain: 'social',
              channel: 'instagram',
              provider,
              source: 'official_api',
              itemKind: 'dm',
              externalId: `ig_dm:${msg.id}`,
              threadId: conv.id,
              senderId: msg.from?.id ?? null,
              senderName: msg.from?.name || msg.from?.username || 'Instagram User',
              senderHandle: handle,
              subject: null,
              bodySnippet: msg.message ?? '',
              receivedAt,
              replyWindowExpiresAt: receivedAt + DAY_MS,
              isUnread: true,
              deepLinkUrl: 'https://www.instagram.com/direct/inbox/',
            });
          }
        }

        // 2. Comments on recent media
        const mediaRes = await this.fetchJson<{
          data?: Array<{
            id: string;
            caption?: string;
            permalink?: string;
            comments?: {
              data?: Array<{
                id: string;
                text?: string;
                username?: string;
                timestamp?: string;
                from?: { id?: string; username?: string };
              }>;
            };
          }>;
        }>(
          `${IG_GRAPH_API_BASE}/${encodeURIComponent(igUserId)}/media?fields=id,caption,permalink,comments.limit(10){id,text,username,timestamp,from}&limit=10`,
          { headers: authHeaders }
        );
        for (const post of mediaRes.data ?? []) {
          const postTitle = (post.caption ?? '').slice(0, 80) || `Post ${post.id}`;
          for (const comment of post.comments?.data ?? []) {
            if (comment.from?.id && comment.from.id === igUserId) continue;
            const ts = comment.timestamp ? Date.parse(comment.timestamp) : nowMs;
            const receivedAt = Number.isFinite(ts) ? ts : nowMs;
            const username = comment.username ?? comment.from?.username ?? null;
            items.push({
              accountId: account.id,
              domain: 'social',
              channel: 'instagram',
              provider,
              source: 'official_api',
              itemKind: 'comment',
              externalId: `ig_comment:${comment.id}`,
              threadId: post.id,
              senderId: comment.from?.id ?? username,
              senderName: username || 'Instagram User',
              senderHandle: username ? `@${username}` : null,
              subject: postTitle,
              bodySnippet: comment.text ?? '',
              receivedAt,
              isUnread: true,
              riskFlags: ['public_comment'],
              deepLinkUrl: post.permalink ?? 'https://www.instagram.com/',
            });
          }
        }

        // 3. Mentions
        const mentionsRes = await this.fetchJson<{
          data?: Array<{
            id: string;
            caption?: string;
            username?: string;
            timestamp?: string;
            permalink?: string;
          }>;
        }>(
          `${IG_GRAPH_API_BASE}/${encodeURIComponent(igUserId)}/mentioned_media?fields=id,caption,username,timestamp,permalink&limit=10`,
          { headers: authHeaders }
        );
        for (const m of mentionsRes.data ?? []) {
          const ts = m.timestamp ? Date.parse(m.timestamp) : nowMs;
          const receivedAt = Number.isFinite(ts) ? ts : nowMs;
          items.push({
            accountId: account.id,
            domain: 'social',
            channel: 'instagram',
            provider,
            source: 'official_api',
            itemKind: 'mention',
            externalId: `ig_mention:${m.id}`,
            threadId: m.id,
            senderId: m.username ?? null,
            senderName: m.username || 'Instagram User',
            senderHandle: m.username ? `@${m.username}` : null,
            subject: 'Mentioned your account',
            bodySnippet: m.caption ?? '',
            receivedAt,
            isUnread: true,
            deepLinkUrl: m.permalink ?? 'https://www.instagram.com/',
          });
        }

        return items;
      }
    );

    const events: EcoInboxEvent[] = [];
    let ingestedCount = 0;
    let dedupedCount = 0;

    if (!exec.fromCache && exec.data) {
      for (const input of exec.data) {
        const res = await triageRepo.insertInboxEvent(input);
        events.push(res.event);
        if (res.inserted) ingestedCount += 1;
        else dedupedCount += 1;
      }
      await triageRepo.updateAccountSyncState(account.id, {
        status: 'live',
        lastSyncedAt: nowMs,
        lastError: null,
      });
    } else if (exec.lastError) {
      await triageRepo.updateAccountSyncState(account.id, {
        status: mapRuntimeStatusToAccountStatus(exec.sourceStatus, exec.lastError),
        lastError: redactAccessTokenFromError(exec.lastError),
      });
    }

    return {
      accountId: account.id,
      provider,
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

export const instagramConnector = InstagramConnector.getInstance();

/** Default `InstagramGraphPublisher` adapter for `PublishService` registration. */
export const InstagramGraphPublisher: PlatformPublisher = instagramConnector.createGraphPublisher();
