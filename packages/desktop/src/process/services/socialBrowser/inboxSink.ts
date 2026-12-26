/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { CapturedSocialNotification, SocialProvider } from '@/common/socialBrowser';
import { createLogger } from '@/common/utils/logger';
import { triageRepository, type TriageRepository } from '../triage';

const logger = createLogger('socialBrowserInboxSink');

export type SocialInboxEventRecord = {
  id: string;
  provider: SocialProvider;
  accountId: string;
  accountLabel?: string;
  title: string;
  body: string;
  tag: string | null;
  timestamp: number;
  url: string;
  dedupKey: string;
  source: 'web_notification';
};

export type SocialUnreadBadgeUpdate = {
  provider: SocialProvider;
  accountId: string;
  unreadCount: number;
  previousCount: number;
  title: string;
  timestamp: number;
};

/**
 * Persistence boundary for writing captured Social Browser notifications into `eco_inbox_events`.
 * Backed by `EcosystemSocialInboxSink` (wrapping `triageRepository`) in production and
 * `InMemorySocialInboxSink` in tests.
 */
export type SocialInboxSink = {
  writeNotification: (event: SocialInboxEventRecord) => Promise<{ inserted: boolean }>;
  recordUnreadBadge?: (update: SocialUnreadBadgeUpdate) => Promise<void>;
};

export function toSocialInboxEventRecord(
  event: CapturedSocialNotification,
  accountLabel?: string
): SocialInboxEventRecord {
  return {
    id: event.id,
    provider: event.provider,
    accountId: event.accountId,
    ...(accountLabel ? { accountLabel } : {}),
    title: event.title,
    body: event.body,
    tag: event.tag,
    timestamp: event.timestamp,
    url: event.url,
    dedupKey: event.dedupKey,
    source: 'web_notification',
  };
}

export function mapSocialProviderToEcoSchema(provider: SocialProvider): {
  domain: 'messaging' | 'social';
  channel: 'whatsapp' | 'instagram' | 'facebook';
  ecoProvider: 'whatsapp_web' | 'instagram_web' | 'facebook_web' | 'messenger_web';
} {
  switch (provider) {
    case 'whatsapp':
      return { domain: 'messaging', channel: 'whatsapp', ecoProvider: 'whatsapp_web' };
    case 'messenger':
      return { domain: 'messaging', channel: 'facebook', ecoProvider: 'messenger_web' };
    case 'instagram':
      return { domain: 'social', channel: 'instagram', ecoProvider: 'instagram_web' };
    case 'facebook':
      return { domain: 'social', channel: 'facebook', ecoProvider: 'facebook_web' };
  }
}

/**
 * Deterministic in-memory fake sink for unit tests and local fallback when SQLite is unavailable.
 */
export class InMemorySocialInboxSink implements SocialInboxSink {
  public readonly events: SocialInboxEventRecord[] = [];
  public readonly badgeUpdates: SocialUnreadBadgeUpdate[] = [];
  private readonly seenDedupKeys = new Set<string>();

  public async writeNotification(event: SocialInboxEventRecord): Promise<{ inserted: boolean }> {
    if (this.seenDedupKeys.has(event.dedupKey)) {
      return { inserted: false };
    }
    this.seenDedupKeys.add(event.dedupKey);
    this.events.push({ ...event });
    return { inserted: true };
  }

  public async recordUnreadBadge(update: SocialUnreadBadgeUpdate): Promise<void> {
    this.badgeUpdates.push({ ...update });
  }

  public clear(): void {
    this.events.length = 0;
    this.badgeUpdates.length = 0;
    this.seenDedupKeys.clear();
  }
}

/**
 * Production adapter writing captured web notifications directly into System Architect's
 * `TriageRepository.insertInboxEvent()` (`eco_inbox_events` + lazy `eco_connected_accounts`),
 * with graceful in-memory fallback when running outside an initialized SQLite environment.
 */
export class EcosystemSocialInboxSink implements SocialInboxSink {
  private readonly fallback = new InMemorySocialInboxSink();
  private readonly repo: Pick<TriageRepository, 'insertInboxEvent'>;

  constructor(repo?: Pick<TriageRepository, 'insertInboxEvent'>) {
    this.repo = repo ?? triageRepository;
  }

  public async writeNotification(event: SocialInboxEventRecord): Promise<{ inserted: boolean }> {
    const mapped = mapSocialProviderToEcoSchema(event.provider);
    try {
      const result = await this.repo.insertInboxEvent({
        accountId: event.accountId,
        channel: mapped.channel,
        provider: mapped.ecoProvider,
        source: 'web_notification_mirror',
        itemKind: mapped.domain === 'messaging' ? 'dm' : 'notification',
        externalId: event.dedupKey,
        senderName: event.title,
        subject: event.title,
        bodySnippet: event.body,
        receivedAt: event.timestamp,
        deepLinkUrl: event.url,
        autoEnsureAccount: {
          externalAccountId: event.accountId,
          accountHandle: event.accountLabel || event.accountId,
          displayName: event.accountLabel || `${mapped.ecoProvider} (${event.accountId})`,
        },
      });
      return { inserted: result.inserted };
    } catch (err) {
      logger.warn('[EcosystemSocialInboxSink] TriageRepository.insertInboxEvent failed; using fallback:', err);
      return this.fallback.writeNotification(event);
    }
  }

  public async recordUnreadBadge(update: SocialUnreadBadgeUpdate): Promise<void> {
    await this.fallback.recordUnreadBadge(update);
  }
}
