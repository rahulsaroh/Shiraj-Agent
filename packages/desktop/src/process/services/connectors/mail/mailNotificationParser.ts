/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { isAutomatedOrBulkMailHeaders, type DeterministicHeaderHints } from '@/common/triage/triagePolicyEvaluator';
import type { InboxItemKind, InsertInboxEventInput } from '@/common/triage/types';
import type { NormalizedMailRecord } from './types';

export type SocialMailMirrorSignal = {
  channel: 'facebook' | 'instagram';
  provider: 'facebook_mirror' | 'instagram_mirror';
  itemKind: InboxItemKind;
  senderName: string;
  subject: string | null;
  bodySnippet: string;
};

/** Parse `"Display Name <user@domain.com>"` into clean name & normalized email handle. */
export function parseMailAddressHeader(raw: string | null | undefined): {
  senderName: string;
  senderHandle: string | null;
} {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return { senderName: '', senderHandle: null };

  const angleMatch = /^(.*?)\s*<([^<>@\s]+@[^<>@\s]+)>\s*$/.exec(trimmed);
  if (angleMatch) {
    const cleanName = angleMatch[1].replace(/^["']|["']$/g, '').trim();
    const email = angleMatch[2].trim().toLowerCase();
    return { senderName: cleanName || email, senderHandle: email };
  }

  const emailMatch = /([^\s<>@]+@[^\s<>@]+)/.exec(trimmed);
  if (emailMatch) {
    const email = emailMatch[1].trim().toLowerCase();
    return { senderName: email, senderHandle: email };
  }

  return { senderName: trimmed, senderHandle: null };
}

/**
 * Green-Zone parser: detects official Facebook (`facebookmail.com`) or Instagram (`mail.instagram.com`)
 * notification emails so personal social notification counts can be surfaced safely without scraping.
 */
export function detectSocialMailMirrorSignal(record: NormalizedMailRecord): SocialMailMirrorSignal | null {
  const handle = (record.senderHandle ?? record.headers.fromAddress ?? '').toLowerCase();
  const hay = `${record.subject ?? ''} ${record.bodySnippet}`.toLowerCase();

  const isFacebook =
    handle.endsWith('@facebookmail.com') ||
    handle.endsWith('.facebookmail.com') ||
    handle.endsWith('@notification.facebook.com');
  const isInstagram = handle.endsWith('@mail.instagram.com') || handle.endsWith('@instagram.com');

  if (!isFacebook && !isInstagram) return null;

  let itemKind: InboxItemKind = 'notification';
  if (/\b(?:security|login|password|code|suspicious|unrecognized)\b/i.test(hay)) {
    itemKind = 'security_alert';
  } else if (
    /\b(?:sent\s+you\s+a\s+message|new\s+message|messaged\s+you|direct\s+message|replied\s+to\s+your\s+story)\b/i.test(
      hay
    )
  ) {
    itemKind = 'dm';
  } else if (/\b(?:commented\s+on|replied\s+to\s+your\s+comment)\b/i.test(hay)) {
    itemKind = 'comment';
  } else if (/\b(?:mentioned\s+you|tagged\s+you)\b/i.test(hay)) {
    itemKind = 'mention';
  }

  return {
    channel: isInstagram ? 'instagram' : 'facebook',
    provider: isInstagram ? 'instagram_mirror' : 'facebook_mirror',
    itemKind,
    senderName: record.senderName || (isInstagram ? 'Instagram' : 'Facebook'),
    subject: record.subject,
    bodySnippet: record.bodySnippet,
  };
}

/** Build a normalized `InsertInboxEventInput` from a fetched email record + RFC 3834 header hints. */
export function buildMailInboxEventInput(params: {
  accountId: string;
  provider: 'gmail' | 'outlook' | 'imap';
  source: 'official_api' | 'imap';
  record: NormalizedMailRecord;
}): InsertInboxEventInput {
  const { record } = params;
  const isBulk = isAutomatedOrBulkMailHeaders(record.headers);
  const hay = `${record.subject ?? ''} ${record.bodySnippet}`;
  const isSecurity =
    /\b(?:security\s+alert|verification\s+code|sign-?in\s+attempt|one[- ]time\s+(?:code|password))\b/i.test(hay);

  return {
    accountId: params.accountId,
    domain: 'mail',
    channel: 'mail',
    provider: params.provider,
    source: params.source,
    itemKind: record.itemKind ?? (isSecurity ? 'security_alert' : 'email'),
    externalId: record.externalId,
    threadId: record.threadId,
    senderId: record.senderId ?? record.senderHandle,
    senderName: record.senderName,
    senderHandle: record.senderHandle,
    subject: record.subject,
    bodySnippet: record.bodySnippet,
    receivedAt: record.receivedAt,
    isUnread: record.isUnread,
    riskFlags: isBulk ? ['automated_sender'] : [],
    deepLinkUrl: record.deepLinkUrl,
  };
}

export function extractDeterministicMailHeaders(
  headerLookup: (name: string) => string | undefined,
  fromAddress?: string | null
): DeterministicHeaderHints {
  return {
    listUnsubscribe: Boolean(headerLookup('list-unsubscribe')?.trim()),
    autoSubmitted: headerLookup('auto-submitted') ?? null,
    precedence: headerLookup('precedence') ?? null,
    fromAddress: fromAddress ?? headerLookup('from') ?? null,
  };
}
