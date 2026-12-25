/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { AutonomyPolicy, EcoSocialChannel, EcoSocialMetricSnapshot } from '@/common/ecosystem/types';
import type { PublishRequest } from '@/common/types/pipeline/pipelineTypes';
import { createLogger } from '@/common/utils/logger';
import { EcosystemRepository } from '../ecosystem/ecosystemRepository';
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

const logger = createLogger('youtubeConnector');

const YT_DATA_API_BASE = 'https://www.googleapis.com/youtube/v3';
const YT_UPLOAD_API_BASE = 'https://www.googleapis.com/upload/youtube/v3';
const YT_ANALYTICS_API_BASE = 'https://youtubeanalytics.googleapis.com/v2';

/** YouTube Analytics API has a documented 24–48h reporting lag. */
export const YOUTUBE_ANALYTICS_LAG_DAYS = 2;
export const YOUTUBE_VIDEOS_BATCH_MAX = 50;
export const YOUTUBE_VIDEO_UPLOAD_QUOTA_COST = 1_600;

export type YouTubeOAuthSecret = {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  channelId?: string;
};

export type YouTubeChannelSyncResult = {
  channelId: string;
  snapshot: EcoSocialMetricSnapshot | null;
  analyticsAsOfDate: string;
  sourceStatus: ExecuteWithCacheResult<EcoSocialMetricSnapshot>['sourceStatus'];
  fromCache: boolean;
  lastError: string | null;
};

export type YouTubeAutonomyOptions = {
  autonomyPolicy: AutonomyPolicy;
  /** Must be explicitly true before `auto_after_verified` may publish publicly. */
  channelVerified: boolean;
  /** Optional nightly spend cap check (defaults to SQLite `orgBudgetGuard`). */
  checkBudget?: () => Promise<{ allowed: boolean; reason?: string }> | { allowed: boolean; reason?: string };
  /** Optional expected preview-binding hash to verify payload integrity before upload. */
  expectedPreviewBindingHash?: string;
};

function isoDateDaysAgo(daysAgo: number, now = Date.now()): string {
  const dt = new Date(now - daysAgo * 86_400_000);
  return dt.toISOString().slice(0, 10);
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/**
 * Official YouTube Data API v3 + YouTube Analytics API connector.
 *
 * - Batches `videos.list` up to 50 IDs per request (1 unit per batch instead of 100 units for `search.list`).
 * - Enforces 80% soft daily quota ceiling on 10,000 units/day via `ConnectorRuntime`.
 * - Stamps `analyticsAsOf` to clearly reflect YouTube Analytics' 24–48h reporting lag.
 * - Persists snapshots into SQLite `eco_social_metric_snapshots`.
 */
export class YouTubeConnector {
  private static instance: YouTubeConnector | null = null;
  private readonly repo: EcosystemRepository;
  private readonly runtime: ConnectorRuntime;
  private readonly vault: ConnectorCredentialVault;
  private readonly fetchImpl: typeof fetch;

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

  public static getInstance(): YouTubeConnector {
    if (!YouTubeConnector.instance) {
      YouTubeConnector.instance = new YouTubeConnector();
    }
    return YouTubeConnector.instance;
  }

  public async getAccessToken(accountId: string, explicitToken?: string): Promise<string> {
    if (explicitToken?.trim()) return explicitToken.trim();
    const candidates = [`youtube:${accountId}`, 'youtube:default'];
    for (const id of candidates) {
      const secret = await this.vault.getJsonSecret<YouTubeOAuthSecret>(id);
      if (secret?.accessToken?.trim()) return secret.accessToken.trim();
      const raw = await this.vault.getCredential(id);
      if (raw?.secret && !raw.secret.trim().startsWith('{')) return raw.secret.trim();
    }
    throw createConnectorHttpError(`YouTube OAuth token missing for account ${accountId}.`, { httpStatus: 401 });
  }

  public async saveOAuthTokens(accountId: string, secret: YouTubeOAuthSecret): Promise<void> {
    await this.vault.setJsonSecret({
      id: `youtube:${accountId}`,
      connectorType: 'youtube',
      accountLabel: accountId,
      scopes: [
        'https://www.googleapis.com/auth/youtube.readonly',
        'https://www.googleapis.com/auth/yt-analytics.readonly',
        'https://www.googleapis.com/auth/youtube.upload',
      ],
      expiresAt: secret.expiresAt ?? null,
      payload: secret,
    });
  }

  private async fetchJson<T>(
    url: string,
    accessToken: string,
    init?: Omit<RequestInit, 'headers'> & { headers?: Record<string, string> }
  ): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        ...init,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          ...init?.headers,
        },
      });
    } catch (err) {
      throw createConnectorHttpError(err instanceof Error ? err.message : String(err), { isOffline: true });
    }

    if (!res.ok) {
      const body = await res.text().catch((): string => '');
      throw createConnectorHttpError(`YouTube API error ${res.status}: ${body.slice(0, 240)}`, {
        httpStatus: res.status,
        retryAfter: res.headers?.get?.('retry-after') ?? null,
      });
    }

    return (await res.json()) as T;
  }

  /**
   * Syncs a YouTube channel via batched Data API v3 (`channels.list` + `playlistItems.list` +
   * 50-ID batched `videos.list`) and Analytics API v2 (`reports`), storing the result into
   * `eco_social_metric_snapshots`.
   */
  public async syncChannelMetrics(
    channel: Pick<EcoSocialChannel, 'id' | 'accountId' | 'displayName'>,
    options?: {
      windowDays?: number;
      isBackground?: boolean;
      accessToken?: string;
      now?: number;
    }
  ): Promise<YouTubeChannelSyncResult> {
    const now = options?.now ?? Date.now();
    const windowDays = options?.windowDays ?? 30;
    const todayKey = new Date(now).toISOString().slice(0, 10);
    const analyticsAsOfDate = isoDateDaysAgo(YOUTUBE_ANALYTICS_LAG_DAYS, now);
    const analyticsStartDate = isoDateDaysAgo(YOUTUBE_ANALYTICS_LAG_DAYS + windowDays, now);
    const connectorId = `youtube:${channel.accountId}`;

    const exec = await this.runtime.executeWithCache<EcoSocialMetricSnapshot>(
      {
        connectorId,
        connectorType: 'youtube',
        label: channel.displayName,
        entityKey: `metrics:${windowDays}d`,
        quotaCost: 4, // channels.list (1) + playlistItems.list (1) + batched videos.list (1) + analytics (1)
        isBackground: options?.isBackground !== false,
        quotaPolicy: DEFAULT_CONNECTOR_QUOTA_POLICIES.youtube,
        now,
      },
      async () => {
        const token = await this.getAccessToken(channel.accountId, options?.accessToken);

        // 1. Channel statistics + uploads playlist ID (1 unit)
        const chRes = await this.fetchJson<{
          items?: Array<{
            statistics?: { subscriberCount?: string; viewCount?: string; videoCount?: string };
            contentDetails?: { relatedPlaylists?: { uploads?: string } };
          }>;
        }>(
          `${YT_DATA_API_BASE}/channels?part=statistics,contentDetails&id=${encodeURIComponent(channel.accountId)}`,
          token
        );

        const chItem = chRes.items?.[0];
        const subscribersTotal = Number(chItem?.statistics?.subscriberCount ?? 0) || 0;
        const uploadsPlaylistId = chItem?.contentDetails?.relatedPlaylists?.uploads;

        // 2. Recent uploads playlist items -> batched videos.list (max 50 IDs/call)
        const videoIds: string[] = [];
        if (uploadsPlaylistId) {
          const plRes = await this.fetchJson<{
            items?: Array<{ contentDetails?: { videoId?: string; videoPublishedAt?: string } }>;
          }>(
            `${YT_DATA_API_BASE}/playlistItems?part=contentDetails&playlistId=${encodeURIComponent(uploadsPlaylistId)}&maxResults=${YOUTUBE_VIDEOS_BATCH_MAX}`,
            token
          );
          const cutoffMs = now - windowDays * 86_400_000;
          for (const item of plRes.items ?? []) {
            const vid = item.contentDetails?.videoId;
            const pubAt = item.contentDetails?.videoPublishedAt
              ? Date.parse(item.contentDetails.videoPublishedAt)
              : now;
            if (vid && (!Number.isFinite(pubAt) || pubAt >= cutoffMs)) {
              videoIds.push(vid);
            }
          }
        }

        let topTitle: string | null = null;
        let topViews = 0;
        let batchViews = 0;
        let batchLikes = 0;
        let batchComments = 0;

        for (const chunk of chunkArray(videoIds, YOUTUBE_VIDEOS_BATCH_MAX)) {
          const vRes = await this.fetchJson<{
            items?: Array<{
              snippet?: { title?: string };
              statistics?: { viewCount?: string; likeCount?: string; commentCount?: string };
            }>;
          }>(`${YT_DATA_API_BASE}/videos?part=snippet,statistics&id=${encodeURIComponent(chunk.join(','))}`, token);
          for (const v of vRes.items ?? []) {
            const views = Number(v.statistics?.viewCount ?? 0) || 0;
            const likes = Number(v.statistics?.likeCount ?? 0) || 0;
            const comments = Number(v.statistics?.commentCount ?? 0) || 0;
            batchViews += views;
            batchLikes += likes;
            batchComments += comments;
            if (views >= topViews) {
              topViews = views;
              topTitle = v.snippet?.title ?? topTitle;
            }
          }
        }

        // 3. YouTube Analytics API v2 (24–48h lag aware via analyticsAsOfDate)
        let views = batchViews;
        let watchHours = 0;
        let likes = batchLikes;
        let comments = batchComments;
        let shares = 0;
        let subscriberDelta = 0;

        try {
          const analyticsRes = await this.fetchJson<{
            rows?: Array<Array<number | string>>;
          }>(
            `${YT_ANALYTICS_API_BASE}/reports?ids=channel==${encodeURIComponent(channel.accountId)}&startDate=${analyticsStartDate}&endDate=${analyticsAsOfDate}&metrics=views,estimatedMinutesWatched,likes,comments,shares,subscribersGained,subscribersLost`,
            token
          );
          const row = analyticsRes.rows?.[0];
          if (row && row.length >= 6) {
            views = Number(row[0] ?? batchViews) || batchViews;
            watchHours = Math.round(((Number(row[1] ?? 0) || 0) / 60) * 10) / 10;
            likes = Number(row[2] ?? batchLikes) || batchLikes;
            comments = Number(row[3] ?? batchComments) || batchComments;
            shares = Number(row[4] ?? 0) || 0;
            subscriberDelta = (Number(row[5] ?? 0) || 0) - (Number(row[6] ?? 0) || 0);
          }
        } catch (err) {
          logger.warn('[YouTubeConnector] Analytics API fallback to Data API counts:', err);
        }

        const velocityScore = Math.min(
          100,
          Math.round((videoIds.length / Math.max(1, windowDays / 7)) * 20 + Math.min(60, Math.log10(views + 10) * 12))
        );

        const snapshot = await this.repo.upsertSocialMetric({
          channelId: channel.id,
          dateKey: todayKey,
          windowDays,
          videosPosted: videoIds.length,
          views,
          watchHours,
          likes,
          comments,
          shares,
          subscribersTotal,
          subscriberDelta,
          velocityScore,
          topContentTitle: topTitle,
          topContentViews: topTitle ? topViews : null,
          analyticsAsOf: analyticsAsOfDate,
          recordedAt: now,
        });

        return snapshot;
      }
    );

    return {
      channelId: channel.id,
      snapshot: exec.data,
      analyticsAsOfDate: exec.data?.analyticsAsOf ?? analyticsAsOfDate,
      sourceStatus: exec.sourceStatus,
      fromCache: exec.fromCache,
      lastError: exec.lastError,
    };
  }

  /**
   * Builds a `PublishService`-compatible `PlatformPublisher` (`YouTubeDraftPublisher`)
   * uploading via `videos.insert` defaulting to `private` draft unless Graduated Autonomy
   * (`auto_after_verified` + verified channel + `$5/night` budget check + preview hash match)
   * explicitly authorizes public/unlisted publication.
   */
  public createDraftPublisher(options?: {
    accountId?: string;
    accessToken?: string;
    autonomy?: YouTubeAutonomyOptions;
  }): PlatformPublisher {
    return async (request: PublishRequest) => {
      const accountId =
        options?.accountId ?? (typeof request.payload.channelId === 'string' ? request.payload.channelId : 'default');
      const autonomy: YouTubeAutonomyOptions = options?.autonomy ?? {
        autonomyPolicy:
          request.payload.autonomyPolicy === 'auto_after_verified' ? 'auto_after_verified' : 'approval_required',
        channelVerified: request.payload.channelVerified === true,
      };

      // 1. Verify preview-binding hash if supplied (prevents payload tampering after preview)
      const contentHash = request.contentHash?.trim() || computePublishContentHash(request.payload);
      const computedPreviewHash = computePreviewBindingHash({
        platform: request.platform,
        contentHash,
        payload: request.payload,
      });
      if (autonomy.expectedPreviewBindingHash && autonomy.expectedPreviewBindingHash !== computedPreviewHash) {
        throw new Error('YouTubeDraftPublisher blocked: preview-binding hash mismatch.');
      }

      // 2. Enforce $5/night budget cap before executing upload
      const budgetResult = autonomy.checkBudget
        ? await autonomy.checkBudget()
        : (() => {
            const res = enforceModelCallBudget({
              runId: `publish:youtube:${request.projectId}`,
              agentRole: 'youtube_publisher',
              isOvernightRun: true,
            });
            return { allowed: res.allowed, reason: res.reason ?? undefined };
          })();
      if (!budgetResult.allowed) {
        throw new Error(`YouTubeDraftPublisher blocked by budget cap: ${budgetResult.reason ?? 'over budget'}`);
      }

      // 3. Enforce YouTube upload quota guardrail (1,600 units)
      const connectorId = `youtube:${accountId}`;
      const gate = this.runtime.canCall(connectorId, {
        connectorType: 'youtube',
        quotaCost: YOUTUBE_VIDEO_UPLOAD_QUOTA_COST,
        isBackground: !request.force,
      });
      if (!gate.allowed) {
        throw new Error(`YouTubeDraftPublisher blocked by quota/circuit guard: ${gate.reason}`);
      }

      // 4. Determine privacyStatus: default 'private' draft!
      // Only allow non-private if explicitly requested AND either human-approved (force) OR graduated autonomy verified.
      const requestedPrivacy =
        typeof request.payload.privacyStatus === 'string' ? request.payload.privacyStatus.toLowerCase() : 'private';
      const canAutoPublic = autonomy.autonomyPolicy === 'auto_after_verified' && autonomy.channelVerified === true;
      const effectivePrivacy: 'private' | 'unlisted' | 'public' =
        (requestedPrivacy === 'public' || requestedPrivacy === 'unlisted') && (request.force || canAutoPublic)
          ? requestedPrivacy
          : 'private';

      const token = await this.getAccessToken(accountId, options?.accessToken);
      const tags = Array.isArray(request.payload.tags)
        ? request.payload.tags.filter((t): t is string => typeof t === 'string')
        : [];
      const publishAt =
        typeof request.payload.scheduledPublishAt === 'string' ? request.payload.scheduledPublishAt : undefined;

      const body = {
        snippet: {
          title: request.payload.title,
          description: request.payload.description ?? request.payload.caption ?? '',
          tags,
          categoryId: typeof request.payload.categoryId === 'string' ? request.payload.categoryId : '28',
        },
        status: {
          privacyStatus: effectivePrivacy,
          selfDeclaredMadeForKids: false,
          ...(publishAt && effectivePrivacy === 'private' ? { publishAt } : {}),
        },
      };

      const uploaded = await this.fetchJson<{ id: string; status?: { privacyStatus?: string } }>(
        `${YT_UPLOAD_API_BASE}/videos?part=snippet,status&uploadType=resumable`,
        token,
        {
          method: 'POST',
          body: JSON.stringify(body),
        }
      );

      this.runtime.recordSuccess({
        connectorId,
        connectorType: 'youtube',
        label: `YouTube (${accountId})`,
        entityKey: `upload:${uploaded.id}`,
        data: { videoId: uploaded.id, privacyStatus: effectivePrivacy },
        quotaCost: YOUTUBE_VIDEO_UPLOAD_QUOTA_COST,
      });

      return {
        postId: uploaded.id,
        url: `https://studio.youtube.com/video/${uploaded.id}/edit`,
        metadata: {
          privacyStatus: uploaded.status?.privacyStatus ?? effectivePrivacy,
          draftOnly: effectivePrivacy === 'private',
          autonomyPolicy: autonomy.autonomyPolicy,
          channelVerified: autonomy.channelVerified,
          previewBindingHash: computedPreviewHash,
        },
      };
    };
  }
}

export const youtubeConnector = YouTubeConnector.getInstance();

/** Default `YouTubeDraftPublisher` adapter for `PublishService` registration. */
export const YouTubeDraftPublisher: PlatformPublisher = youtubeConnector.createDraftPublisher();
