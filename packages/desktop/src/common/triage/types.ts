/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export type PersonalAccountDomain = 'mail' | 'messaging' | 'social' | 'health';

export type TriageChannel = 'mail' | 'whatsapp' | 'facebook' | 'instagram';

export type PersonalAccountChannel = TriageChannel | 'health';

export type PersonalAccountProvider =
  | 'gmail'
  | 'outlook'
  | 'imap'
  | 'whatsapp_web'
  | 'whatsapp_companion'
  | 'whatsapp_mcp'
  | 'facebook_page'
  | 'facebook_web'
  | 'messenger_web'
  | 'facebook_mirror'
  | 'instagram_business'
  | 'instagram_creator'
  | 'instagram_web'
  | 'instagram_mirror'
  | 'health_connect'
  | 'fitbit'
  | 'oura'
  | 'google_sheets';

export type InboxEventProvider = Exclude<
  PersonalAccountProvider,
  'health_connect' | 'fitbit' | 'oura' | 'google_sheets'
>;

export type InboxIngestionMode =
  | 'official_api'
  | 'imap'
  | 'companion_push'
  | 'mail_mirror'
  | 'web_notification_mirror'
  | 'mcp_bridge';

export type AccountCapability = 'read_notifications' | 'read_messages' | 'send_reply' | 'mark_read' | 'read_health';

export type AccountAutonomyMode = 'read_only' | 'ask_all' | 'whitelisted_auto';

export type ConnectedAccountStatus =
  | 'live'
  | 'cached_stale'
  | 'unconnected'
  | 'auth_required'
  | 'degraded'
  | 'rate_limited'
  | 'offline';

export const WEB_BROWSER_MIRROR_PROVIDERS: ReadonlySet<PersonalAccountProvider> = new Set<PersonalAccountProvider>([
  'whatsapp_web',
  'facebook_web',
  'messenger_web',
  'instagram_web',
]);

export const ALWAYS_READ_ONLY_INGESTION_MODES: ReadonlySet<InboxIngestionMode> = new Set<InboxIngestionMode>([
  'companion_push',
  'mail_mirror',
  'mcp_bridge',
]);

export const READ_ONLY_INGESTION_MODES: ReadonlySet<InboxIngestionMode> = new Set<InboxIngestionMode>([
  'companion_push',
  'mail_mirror',
  'web_notification_mirror',
  'mcp_bridge',
]);

export const READ_ONLY_PROVIDERS: ReadonlySet<PersonalAccountProvider> = new Set<PersonalAccountProvider>([
  'whatsapp_web',
  'whatsapp_companion',
  'whatsapp_mcp',
  'facebook_web',
  'messenger_web',
  'facebook_mirror',
  'instagram_web',
  'instagram_mirror',
]);

export type TriageSendChannel = 'official_api' | 'browser_automation' | 'manual';

export type EcoConnectedAccount = {
  id: string;
  domain: PersonalAccountDomain;
  channel: PersonalAccountChannel;
  provider: PersonalAccountProvider;
  externalAccountId: string;
  accountHandle: string;
  displayName: string;
  ingestionMode: InboxIngestionMode;
  capabilities: AccountCapability[];
  autonomyMode: AccountAutonomyMode;
  /** Non-null epoch ms once the user explicitly consents to ban-risk browser auto-send for this web account. */
  browserAutosendConsentAt: number | null;
  credentialVaultId: string | null;
  connectorId: string;
  pollIntervalMin: number;
  syncCursor: string | null;
  enabled: boolean;
  status: ConnectedAccountStatus;
  lastSyncedAt: number | null;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
};

export type EnsureConnectedAccountInput = {
  id?: string;
  domain: PersonalAccountDomain;
  channel: PersonalAccountChannel;
  provider: PersonalAccountProvider;
  externalAccountId: string;
  accountHandle: string;
  displayName: string;
  ingestionMode: InboxIngestionMode;
  capabilities?: AccountCapability[];
  autonomyMode?: AccountAutonomyMode;
  browserAutosendConsentAt?: number | null;
  credentialVaultId?: string | null;
  connectorId?: string;
  pollIntervalMin?: number;
  syncCursor?: string | null;
  enabled?: boolean;
  status?: ConnectedAccountStatus;
  lastSyncedAt?: number | null;
  lastError?: string | null;
};

export type InboxItemKind = 'email' | 'dm' | 'comment' | 'mention' | 'notification' | 'security_alert';

export type TriageCategory = 'pending' | 'urgent' | 'needs_reply' | 'useful' | 'noise';

export type TriageTriagedBy = 'pending' | 'rules' | 'llm' | 'user';

export type TriageRiskFlag =
  | 'financial'
  | 'legal'
  | 'medical'
  | 'otp_or_auth'
  | 'new_sender'
  | 'group_chat'
  | 'public_comment'
  | 'attachment_present'
  | 'emotional_or_conflict'
  | 'automated_sender'
  | 'window_expiring'
  | 'rapid_reply_loop_suspected'
  | 'prompt_injection_suspected';

export type EcoInboxEvent = {
  id: string;
  accountId: string;
  domain: Exclude<PersonalAccountDomain, 'health'>;
  channel: TriageChannel;
  provider: InboxEventProvider;
  source: InboxIngestionMode;
  itemKind: InboxItemKind;
  externalId: string;
  threadId: string | null;
  senderId: string | null;
  senderName: string;
  senderHandle: string | null;
  subject: string | null;
  bodySnippet: string;
  receivedAt: number;
  dateKey: string;
  replyWindowExpiresAt: number | null;
  isUnread: boolean;
  category: TriageCategory;
  confidence: number | null;
  intentTag: string | null;
  summary: string | null;
  triageReason: string | null;
  triagedBy: TriageTriagedBy;
  riskFlags: TriageRiskFlag[];
  userFeedbackCategory: Exclude<TriageCategory, 'pending'> | null;
  deepLinkUrl: string | null;
  dismissedAt: number | null;
  createdAt: number;
  updatedAt: number;
};

export type InsertInboxEventInput = {
  id?: string;
  accountId: string;
  domain?: Exclude<PersonalAccountDomain, 'health'>;
  channel: TriageChannel;
  provider: InboxEventProvider;
  source?: InboxIngestionMode;
  itemKind: InboxItemKind;
  externalId?: string | null;
  threadId?: string | null;
  senderId?: string | null;
  senderName?: string;
  senderHandle?: string | null;
  subject?: string | null;
  bodySnippet?: string;
  receivedAt?: number;
  dateKey?: string;
  replyWindowExpiresAt?: number | null;
  isUnread?: boolean;
  category?: TriageCategory;
  confidence?: number | null;
  intentTag?: string | null;
  summary?: string | null;
  triageReason?: string | null;
  triagedBy?: TriageTriagedBy;
  riskFlags?: TriageRiskFlag[];
  deepLinkUrl?: string | null;
  /** Optional: auto-create read_only eco_connected_accounts row if accountId does not exist yet. */
  autoEnsureAccount?: {
    externalAccountId: string;
    accountHandle: string;
    displayName: string;
  };
};

export type InsertInboxEventResult = {
  event: EcoInboxEvent;
  inserted: boolean;
};

export type TriageRuleKind = 'whitelist_auto' | 'always_ask' | 'never_reply' | 'vip_urgent' | 'mute_noise';

export type TriagePolicyRule = {
  id: string;
  accountId: string | null;
  channel: TriageChannel | null;
  ruleKind: TriageRuleKind;
  /** Optional triage class scope (e.g. 'needs_reply', 'useful', 'noise') for per-class auto-reply templates. */
  triageClass: Exclude<TriageCategory, 'pending'> | null;
  senderPattern: string | null;
  intentTag: string | null;
  minConfidence: number;
  replyTemplate: string | null;
  maxPerDay: number;
  consecutiveRejections: number;
  enabled: boolean;
  expiresAt: number | null;
  createdAt: number;
  updatedAt: number;
};

export type TriagePolicyTier = 'auto_send' | 'needs_approval' | 'never';

export type TriageOutboxStatus =
  | 'draft'
  | 'pending_approval'
  | 'approved'
  | 'queued_auto'
  | 'sending'
  | 'sent'
  | 'unknown'
  | 'retry_wait'
  | 'failed_permanent'
  | 'rejected'
  | 'cancelled';

export type TriageGuardrailCheck = {
  name: string;
  passed: boolean;
  detail: string;
};

export type TriageReplyOutbox = {
  id: string;
  itemId: string;
  accountId: string;
  channel: TriageChannel;
  sendChannel: TriageSendChannel;
  recipientId: string;
  threadId: string | null;
  idempotencyKey: string;
  subject: string | null;
  draftBody: string;
  approvedBody: string | null;
  previewBindingHash: string;
  approvedBindingHash: string | null;
  policyTier: TriagePolicyTier;
  matchedRuleId: string | null;
  guardrailChecks: TriageGuardrailCheck[];
  status: TriageOutboxStatus;
  humanEdited: boolean;
  graceUntil: number | null;
  sendAttempt: number;
  sideEffectPossible: boolean;
  nextRetryAt: number | null;
  externalSentId: string | null;
  lastError: string | null;
  approvedBy: string | null;
  approvedChannel: string | null;
  approvedAt: number | null;
  sentAt: number | null;
  createdAt: number;
  updatedAt: number;
};

export type TriageRateLimitRecord = {
  scopeKey: string;
  count: number;
  lastSentAt: number | null;
  consecutiveAuto: number;
  windowExpiresAt: number;
  updatedAt: number;
};

export type AccountDailyHighlight = {
  eventId: string;
  itemKind: InboxItemKind;
  sender: string;
  summary: string;
  category: TriageCategory;
  triageReason: string | null;
  receivedAt: number;
  deepLinkUrl: string | null;
};

export type EcoAccountDailyRollup = {
  dateKey: string;
  accountId: string;
  domain: Exclude<PersonalAccountDomain, 'health'>;
  channel: TriageChannel;
  provider: InboxEventProvider;
  accountHandle: string;
  displayName: string;
  messagesTotal: number;
  messagesUnread: number;
  notificationsTotal: number;
  urgentCount: number;
  needsReplyCount: number;
  usefulCount: number;
  noiseCount: number;
  autoRepliedCount: number;
  pendingApprovalCount: number;
  failedOrBlockedCount: number;
  topHighlights: AccountDailyHighlight[];
  updatedAt: number;
};

export type PersonalDigestHealthSummary = {
  steps: number;
  stepsGoal: number;
  exerciseMinutes: number;
  sleepHours: number | null;
  restingHr: number | null;
  hrvMs: number | null;
  weightKg: number | null;
  readinessScore: number | null;
  habitsCompleted: number;
  habitsTotal: number;
  moodScore: number | null;
  sourceStatus: 'live' | 'cached_stale' | 'unconnected';
};

export type PersonalDigestDomainSummary = {
  accountsCount: number;
  totalMessages: number;
  totalUnread: number;
  totalNotifications: number;
  urgentCount: number;
  needsReplyCount: number;
  usefulCount: number;
  noiseCount: number;
  noiseRatioPct: number;
  byAccount: EcoAccountDailyRollup[];
};

export type PersonalDigestApprovalsSummary = {
  pendingApprovalCount: number;
  autoRepliedTodayCount: number;
  failedOrUnknownCount: number;
};

export type EcoDailyPersonalDigest = {
  dateKey: string;
  generatedAt: number;
  healthSnapshot: PersonalDigestHealthSummary;
  mailSummary: PersonalDigestDomainSummary;
  messagingSummary: PersonalDigestDomainSummary;
  socialDigest: PersonalDigestDomainSummary;
  approvalsSummary: PersonalDigestApprovalsSummary;
  spokenBriefingSummary: string;
  triageCostUsd: number;
  digestPushedAt: number | null;
  updatedAt: number;
};

export type TriageAuditEventType =
  | 'ingest_batch'
  | 'classified'
  | 'draft_created'
  | 'policy_evaluated'
  | 'approval_requested'
  | 'approved'
  | 'edited_and_approved'
  | 'rejected'
  | 'auto_send_queued'
  | 'auto_send_cancelled_in_grace'
  | 'send_started'
  | 'send_succeeded'
  | 'send_unknown'
  | 'send_failed'
  | 'rate_limited'
  | 'circuit_opened'
  | 'kill_switch_toggled'
  | 'whitelist_rule_changed'
  | 'whitelist_rule_auto_disabled';

export type TriageAuditRecord = {
  id: string;
  timestamp: number;
  eventType: TriageAuditEventType;
  accountId: string | null;
  itemId: string | null;
  outboxId: string | null;
  actor: string;
  decision: string | null;
  reason: string | null;
  meta: Record<string, unknown>;
};

export const TRIAGE_AUTOREPLY_KILL_SWITCH_KEY = 'aionui:triage-autoreply-kill-switch';
export const MAX_INBOX_SNIPPET_LENGTH = 280;
export const MAX_INBOX_SUBJECT_LENGTH = 160;
export const MAX_TRIAGE_SUMMARY_LENGTH = 140;
export const AUTO_SEND_CONFIDENCE_FLOOR = 0.9;
export const MIN_WINDOW_MARGIN_MS = 15 * 60 * 1000;
export const MAX_CONSECUTIVE_AUTO_REPLIES = 2;
export const RULE_AUTO_DISABLE_REJECTIONS = 3;

export type ConnectImapAccountInput = {
  email: string;
  displayName?: string;
  host: string;
  port: number;
  username: string;
  password: string;
  mailbox?: string;
  secure?: boolean;
  pollIntervalMin?: number;
};

export type ConnectOutlookAccountInput = {
  clientId?: string;
  tenantId?: string;
  displayName?: string;
  pollIntervalMin?: number;
};

export type ConnectFacebookPageInput = {
  pageId: string;
  pageName: string;
  accessToken: string;
  pollIntervalMin?: number;
};

export type ConnectInstagramAccountInput = {
  igUserId: string;
  username: string;
  accessToken: string;
  accountType?: 'instagram_business' | 'instagram_creator';
  pollIntervalMin?: number;
};

export type ConnectHealthAccountInput = {
  provider: 'fitbit' | 'oura' | 'health_connect';
  displayName?: string;
  externalAccountId?: string;
  accessToken?: string;
  pollIntervalMin?: number;
};
