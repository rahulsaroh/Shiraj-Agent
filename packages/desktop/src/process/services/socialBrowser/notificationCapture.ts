/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'node:crypto';
import {
  computeNotificationDedupKey,
  isAllowedNotificationOrigin,
  MAX_SOCIAL_SNIPPET_LENGTH,
  MAX_SOCIAL_TITLE_LENGTH,
  NOTIFICATION_DEDUP_BUCKET_MS,
  parseUnreadCountFromTitle,
  SOCIAL_PROVIDER_CONFIGS,
  truncateSnippet,
  type CapturedSocialNotification,
  type PartitionNotificationPayload,
  type SocialAccount,
  type SocialBrowserSettings,
} from '@/common/socialBrowser';
import { createLogger } from '@/common/utils/logger';
import { EcosystemSocialInboxSink, toSocialInboxEventRecord, type SocialInboxSink } from './inboxSink';

const logger = createLogger('socialNotificationCapture');

const MAX_RECENT_EVENTS = 100;
const MAX_DEDUP_ENTRIES = 500;

export type NativeNotificationDispatcher = (options: {
  title: string;
  body: string;
  route?: string;
}) => Promise<void> | void;

export type CaptureNotificationOutcome =
  | { accepted: true; event: CapturedSocialNotification }
  | {
      accepted: false;
      reason: 'global_paused' | 'account_muted' | 'account_disabled' | 'disallowed_origin' | 'duplicate';
    };

export type TitleUnreadUpdateOutcome = {
  changed: boolean;
  unreadCount: number;
};

export class SocialNotificationCaptureService {
  private readonly sink: SocialInboxSink;
  private readonly dispatchNativeNotification?: NativeNotificationDispatcher;
  private readonly recentEvents: CapturedSocialNotification[] = [];
  private readonly dedupSeenAt = new Map<string, number>();

  constructor(options?: { sink?: SocialInboxSink; dispatchNativeNotification?: NativeNotificationDispatcher }) {
    this.sink = options?.sink ?? new EcosystemSocialInboxSink();
    this.dispatchNativeNotification = options?.dispatchNativeNotification;
  }

  public getRecentEvents(limit = 50): CapturedSocialNotification[] {
    return this.recentEvents.slice(0, Math.max(0, limit)).map((e) => Object.assign({}, e));
  }

  public clearRecentEvents(): void {
    this.recentEvents.length = 0;
  }

  private pruneDedupCache(now: number): void {
    const expiry = now - NOTIFICATION_DEDUP_BUCKET_MS * 2;
    for (const [key, seenAt] of this.dedupSeenAt.entries()) {
      if (seenAt < expiry) {
        this.dedupSeenAt.delete(key);
      }
    }
    while (this.dedupSeenAt.size > MAX_DEDUP_ENTRIES) {
      const oldestKey = this.dedupSeenAt.keys().next().value;
      if (!oldestKey) break;
      this.dedupSeenAt.delete(oldestKey);
    }
  }

  /**
   * Process a notification forwarded from an isolated Social Browser partition preload.
   * Enforces privacy (pause/mute/snippet truncation), strict origin allowlist, dedup,
   * writes into the inbox sink (`eco_inbox_events`), and optionally forwards a native OS toast.
   */
  public async capturePartitionNotification(
    account: SocialAccount,
    rawPayload: PartitionNotificationPayload,
    settings: SocialBrowserSettings,
    now = Date.now()
  ): Promise<CaptureNotificationOutcome> {
    if (settings.globalPaused) {
      return { accepted: false, reason: 'global_paused' };
    }
    if (!account.enabled) {
      return { accepted: false, reason: 'account_disabled' };
    }
    if (account.muted) {
      return { accepted: false, reason: 'account_muted' };
    }

    const url = typeof rawPayload.url === 'string' && rawPayload.url.trim() ? rawPayload.url.trim() : account.lastUrl;
    if (!isAllowedNotificationOrigin(url, account.provider)) {
      logger.warn(
        `[SocialNotificationCapture] Rejected notification from disallowed origin for ${account.provider}: ${url}`
      );
      return { accepted: false, reason: 'disallowed_origin' };
    }

    const timestamp =
      typeof rawPayload.timestamp === 'number' && Number.isFinite(rawPayload.timestamp) ? rawPayload.timestamp : now;
    const title =
      truncateSnippet(rawPayload.title, MAX_SOCIAL_TITLE_LENGTH) ||
      SOCIAL_PROVIDER_CONFIGS[account.provider].displayName;
    const body = truncateSnippet(rawPayload.body, MAX_SOCIAL_SNIPPET_LENGTH);
    const tag =
      typeof rawPayload.tag === 'string' && rawPayload.tag.trim() ? rawPayload.tag.trim().slice(0, 128) : null;

    const dedupKey = computeNotificationDedupKey(account.provider, account.id, {
      title,
      body,
      tag,
      timestamp,
    });

    this.pruneDedupCache(now);
    if (this.dedupSeenAt.has(dedupKey)) {
      return { accepted: false, reason: 'duplicate' };
    }
    this.dedupSeenAt.set(dedupKey, now);

    const event: CapturedSocialNotification = {
      id: `sn_${crypto.randomUUID()}`,
      provider: account.provider,
      accountId: account.id,
      title,
      body,
      tag,
      timestamp,
      url,
      dedupKey,
    };

    try {
      const res = await this.sink.writeNotification(toSocialInboxEventRecord(event, account.label));
      if (!res.inserted) {
        return { accepted: false, reason: 'duplicate' };
      }
    } catch (err) {
      logger.warn('[SocialNotificationCapture] Inbox sink write failed:', err);
    }

    this.recentEvents.unshift(event);
    if (this.recentEvents.length > MAX_RECENT_EVENTS) {
      this.recentEvents.length = MAX_RECENT_EVENTS;
    }

    if (settings.showNativeNotifications && this.dispatchNativeNotification) {
      try {
        const providerName = SOCIAL_PROVIDER_CONFIGS[account.provider].displayName;
        await this.dispatchNativeNotification({
          title: `${account.label || providerName}: ${event.title}`,
          body: event.body,
          route: '/social-browser',
        });
      } catch (err) {
        logger.warn('[SocialNotificationCapture] Native notification dispatch failed:', err);
      }
    }

    return { accepted: true, event };
  }

  /**
   * Optional fallback: extract unread counts from page titles such as "(3) WhatsApp" as a counter only.
   */
  public async handleTitleUpdated(
    account: SocialAccount,
    pageTitle: string,
    settings: SocialBrowserSettings,
    now = Date.now()
  ): Promise<TitleUnreadUpdateOutcome> {
    if (settings.globalPaused || !settings.enableTitleUnreadFallback || account.muted || !account.enabled) {
      return { changed: false, unreadCount: account.unreadCount };
    }

    const nextCount = parseUnreadCountFromTitle(pageTitle);
    if (nextCount === account.unreadCount) {
      return { changed: false, unreadCount: nextCount };
    }

    const previousCount = account.unreadCount;
    if (typeof this.sink.recordUnreadBadge === 'function') {
      try {
        await this.sink.recordUnreadBadge({
          provider: account.provider,
          accountId: account.id,
          unreadCount: nextCount,
          previousCount,
          title: truncateSnippet(pageTitle, MAX_SOCIAL_TITLE_LENGTH),
          timestamp: now,
        });
      } catch (err) {
        logger.warn('[SocialNotificationCapture] Unread badge update failed:', err);
      }
    }

    return { changed: true, unreadCount: nextCount };
  }
}
