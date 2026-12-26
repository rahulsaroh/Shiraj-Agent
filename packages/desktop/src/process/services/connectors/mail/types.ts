/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { DeterministicHeaderHints } from '@/common/triage/triagePolicyEvaluator';
import type { EcoConnectedAccount, EcoInboxEvent, InboxItemKind, PersonalAccountProvider } from '@/common/triage/types';

export type MailOAuthSecret = {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number | null;
  email?: string;
  clientId?: string;
  clientSecret?: string;
  tenantId?: string;
};

export type ImapAccountSecret = {
  host: string;
  port: number;
  secure?: boolean;
  username: string;
  password: string;
  mailbox?: string;
};

export type NormalizedMailRecord = {
  externalId: string;
  threadId: string | null;
  senderId: string | null;
  senderName: string;
  senderHandle: string | null;
  subject: string | null;
  bodySnippet: string;
  receivedAt: number;
  isUnread: boolean;
  deepLinkUrl: string | null;
  headers: DeterministicHeaderHints;
  itemKind?: InboxItemKind;
};

export type AccountSyncResult = {
  accountId: string;
  provider: PersonalAccountProvider;
  ingestedCount: number;
  dedupedCount: number;
  nextCursor: string | null;
  sourceStatus: 'live' | 'stale' | 'auth_required' | 'error' | 'offline';
  fromCache: boolean;
  lastError: string | null;
  events: EcoInboxEvent[];
};

export type ReadOnlyAccountSyncOptions = {
  account: EcoConnectedAccount;
  maxResults?: number;
  isBackground?: boolean;
  nowMs?: number;
};
