/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  AccountDailyHighlight,
  EcoAccountDailyRollup,
  EcoConnectedAccount,
  EcoDailyPersonalDigest,
  EcoInboxEvent,
  PersonalDigestApprovalsSummary,
  PersonalDigestDomainSummary,
  PersonalDigestHealthSummary,
  TriageReplyOutbox,
} from './types';

/** Strip any words inside (), [], or {} (including nested brackets) so spoken Jarvis output obeys TTS bracket rules. */
export function stripTriageSpokenBrackets(text: string): string {
  let result = text;
  for (let i = 0; i < 10; i++) {
    const next = result
      .replace(/\([^()]*\)/g, '')
      .replace(/\[[^[\]]*\]/g, '')
      .replace(/\{[^{}]*\}/g, '');
    if (next === result) break;
    result = next;
  }
  return result.replace(/\s{2,}/g, ' ').trim();
}

const CATEGORY_PRIORITY: Record<EcoInboxEvent['category'], number> = {
  urgent: 0,
  needs_reply: 1,
  useful: 2,
  pending: 3,
  noise: 4,
};

/** Compute per-account daily rollup from normalized inbox events and reply outbox items. */
export function buildAccountDailyRollup(params: {
  dateKey: string;
  account: Pick<EcoConnectedAccount, 'id' | 'domain' | 'channel' | 'provider' | 'accountHandle' | 'displayName'>;
  events: EcoInboxEvent[];
  outboxItems?: Pick<TriageReplyOutbox, 'accountId' | 'status' | 'approvedBy'>[];
  nowMs?: number;
}): EcoAccountDailyRollup {
  const nowMs = params.nowMs ?? Date.now();
  const domain = params.account.domain === 'health' ? 'messaging' : params.account.domain;
  const channel = params.account.channel === 'health' ? 'whatsapp' : params.account.channel;
  const provider = params.account.provider as EcoAccountDailyRollup['provider'];

  let messagesTotal = 0;
  let messagesUnread = 0;
  let notificationsTotal = 0;
  let urgentCount = 0;
  let needsReplyCount = 0;
  let usefulCount = 0;
  let noiseCount = 0;

  for (const ev of params.events) {
    if (ev.itemKind === 'email' || ev.itemKind === 'dm') {
      messagesTotal += 1;
      if (ev.isUnread) messagesUnread += 1;
    } else {
      notificationsTotal += 1;
    }

    const effectiveCat = ev.userFeedbackCategory ?? ev.category;
    if (effectiveCat === 'urgent') urgentCount += 1;
    else if (effectiveCat === 'needs_reply') needsReplyCount += 1;
    else if (effectiveCat === 'useful') usefulCount += 1;
    else if (effectiveCat === 'noise') noiseCount += 1;
  }

  let autoRepliedCount = 0;
  let pendingApprovalCount = 0;
  let failedOrBlockedCount = 0;
  for (const ob of params.outboxItems ?? []) {
    if (ob.accountId !== params.account.id) continue;
    if (ob.status === 'sent' && ob.approvedBy?.startsWith('policy:')) autoRepliedCount += 1;
    else if (ob.status === 'pending_approval') pendingApprovalCount += 1;
    else if (ob.status === 'failed_permanent' || ob.status === 'unknown') failedOrBlockedCount += 1;
  }

  const topHighlights: AccountDailyHighlight[] = params.events
    .filter((ev) => {
      const cat = ev.userFeedbackCategory ?? ev.category;
      return cat === 'urgent' || cat === 'needs_reply' || cat === 'useful';
    })
    .toSorted((a, b) => {
      const ca = CATEGORY_PRIORITY[a.userFeedbackCategory ?? a.category];
      const cb = CATEGORY_PRIORITY[b.userFeedbackCategory ?? b.category];
      if (ca !== cb) return ca - cb;
      return b.receivedAt - a.receivedAt;
    })
    .slice(0, 5)
    .map((ev) => ({
      eventId: ev.id,
      itemKind: ev.itemKind,
      sender: ev.senderName || ev.senderHandle || 'Unknown sender',
      summary: ev.summary || ev.subject || ev.bodySnippet.slice(0, 120) || 'New item',
      category: ev.userFeedbackCategory ?? ev.category,
      triageReason: ev.triageReason,
      receivedAt: ev.receivedAt,
      deepLinkUrl: ev.deepLinkUrl,
    }));

  return {
    dateKey: params.dateKey,
    accountId: params.account.id,
    domain,
    channel,
    provider,
    accountHandle: params.account.accountHandle,
    displayName: params.account.displayName,
    messagesTotal,
    messagesUnread,
    notificationsTotal,
    urgentCount,
    needsReplyCount,
    usefulCount,
    noiseCount,
    autoRepliedCount,
    pendingApprovalCount,
    failedOrBlockedCount,
    topHighlights,
    updatedAt: nowMs,
  };
}

/** Aggregate per-account rollups for one domain ('mail' | 'messaging' | 'social'). */
export function aggregateDomainSummary(rollups: EcoAccountDailyRollup[]): PersonalDigestDomainSummary {
  let totalMessages = 0;
  let totalUnread = 0;
  let totalNotifications = 0;
  let urgentCount = 0;
  let needsReplyCount = 0;
  let usefulCount = 0;
  let noiseCount = 0;

  for (const r of rollups) {
    totalMessages += r.messagesTotal;
    totalUnread += r.messagesUnread;
    totalNotifications += r.notificationsTotal;
    urgentCount += r.urgentCount;
    needsReplyCount += r.needsReplyCount;
    usefulCount += r.usefulCount;
    noiseCount += r.noiseCount;
  }

  const classifiedTotal = urgentCount + needsReplyCount + usefulCount + noiseCount;
  const noiseRatioPct = classifiedTotal > 0 ? Math.round((noiseCount / classifiedTotal) * 100) : 0;

  return {
    accountsCount: rollups.length,
    totalMessages,
    totalUnread,
    totalNotifications,
    urgentCount,
    needsReplyCount,
    usefulCount,
    noiseCount,
    noiseRatioPct,
    byAccount: rollups,
  };
}

/** Format a concise, strictly bracket-free spoken summary for Jarvis TTS. */
export function formatPersonalDigestSpokenSummary(params: {
  health: PersonalDigestHealthSummary;
  mail: PersonalDigestDomainSummary;
  messaging: PersonalDigestDomainSummary;
  social: PersonalDigestDomainSummary;
  approvals: PersonalDigestApprovalsSummary;
}): string {
  const parts: string[] = [];

  if (params.health.sourceStatus !== 'unconnected') {
    parts.push(`Health check: ${params.health.steps} steps and ${params.health.exerciseMinutes} active minutes.`);
  }

  const mailAction = params.mail.urgentCount + params.mail.needsReplyCount;
  if (params.mail.accountsCount > 0) {
    parts.push(
      mailAction > 0
        ? `Mail: ${params.mail.totalUnread} unread across ${params.mail.accountsCount} accounts, with ${mailAction} needing action.`
        : `Mail: ${params.mail.totalUnread} unread across ${params.mail.accountsCount} accounts, nothing urgent.`
    );
  }

  const msgAction = params.messaging.urgentCount + params.messaging.needsReplyCount;
  if (params.messaging.accountsCount > 0) {
    parts.push(
      msgAction > 0
        ? `Messaging: ${params.messaging.totalUnread} unread messages, ${msgAction} needing reply.`
        : `Messaging: ${params.messaging.totalUnread} unread messages, all clear.`
    );
  }

  const socialUseful = params.social.urgentCount + params.social.needsReplyCount + params.social.usefulCount;
  if (params.social.accountsCount > 0) {
    parts.push(
      `Social across ${params.social.accountsCount} accounts: ${params.social.totalNotifications} notifications with ${socialUseful} useful and ${params.social.noiseCount} filtered as noise, plus ${params.social.totalUnread} unread direct messages.`
    );
  }

  if (params.approvals.pendingApprovalCount > 0) {
    parts.push(`${params.approvals.pendingApprovalCount} drafted replies are waiting for your approval.`);
  }

  return stripTriageSpokenBrackets(parts.join(' ') || 'Your daily personal digest is ready with no urgent items.');
}

/** Compose a full `EcoDailyPersonalDigest` from pre-computed domain rollups and health snapshot. */
export function composeDailyPersonalDigest(params: {
  dateKey: string;
  healthSnapshot: PersonalDigestHealthSummary;
  rollups: EcoAccountDailyRollup[];
  triageCostUsd?: number;
  digestPushedAt?: number | null;
  nowMs?: number;
}): EcoDailyPersonalDigest {
  const nowMs = params.nowMs ?? Date.now();
  const mailSummary = aggregateDomainSummary(params.rollups.filter((r) => r.domain === 'mail'));
  const messagingSummary = aggregateDomainSummary(params.rollups.filter((r) => r.domain === 'messaging'));
  const socialDigest = aggregateDomainSummary(params.rollups.filter((r) => r.domain === 'social'));

  const approvalsSummary: PersonalDigestApprovalsSummary = {
    pendingApprovalCount: params.rollups.reduce((acc, r) => acc + r.pendingApprovalCount, 0),
    autoRepliedTodayCount: params.rollups.reduce((acc, r) => acc + r.autoRepliedCount, 0),
    failedOrUnknownCount: params.rollups.reduce((acc, r) => acc + r.failedOrBlockedCount, 0),
  };

  const spokenBriefingSummary = formatPersonalDigestSpokenSummary({
    health: params.healthSnapshot,
    mail: mailSummary,
    messaging: messagingSummary,
    social: socialDigest,
    approvals: approvalsSummary,
  });

  return {
    dateKey: params.dateKey,
    generatedAt: nowMs,
    healthSnapshot: params.healthSnapshot,
    mailSummary,
    messagingSummary,
    socialDigest,
    approvalsSummary,
    spokenBriefingSummary,
    triageCostUsd: params.triageCostUsd ?? 0,
    digestPushedAt: params.digestPushedAt ?? null,
    updatedAt: nowMs,
  };
}
