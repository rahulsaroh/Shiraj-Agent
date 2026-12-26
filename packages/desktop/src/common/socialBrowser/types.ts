/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export type SocialProvider = 'whatsapp' | 'instagram' | 'facebook' | 'messenger';

/**
 * Per-account reply execution mode.
 * Every account defaults strictly to `prefill_only` (safe mode) until the user
 * completes the one-time ban-risk consent dialog and explicitly opts in.
 */
export type SocialSendMode = 'prefill_only' | 'approved_send' | 'approved_and_auto_stock';

export type SocialTriageClass = 'noise' | 'low_value' | 'useful' | 'needs_reply' | 'urgent';

export type SocialAutoStockClass = 'noise' | 'low_value';

export type SocialRiskFlag =
  | 'group_chat'
  | 'unknown_sender'
  | 'unsaved_number'
  | 'otp_or_auth'
  | 'bank_or_payment'
  | 'legal'
  | 'automated_sender'
  | 'self_auto_reply'
  | 'urgent_or_needs_reply'
  | 'login_wall'
  | 'checkpoint_challenge';

export type SocialBanRiskConsent = {
  accepted: boolean;
  acceptedAt: number | null;
  version: string | null;
};

export type SocialAutoStockReplyConfig = {
  enabled: boolean;
  template: string;
  /** Strictly restricted to low-value / noise triage classes. */
  allowedClasses: SocialAutoStockClass[];
  /** Optional explicit contact whitelist (allows otherwise unknown/unsaved contacts). */
  whitelistedContacts: string[];
};

export type SocialAccount = {
  id: string;
  provider: SocialProvider;
  label: string;
  partition: string;
  muted: boolean;
  enabled: boolean;
  unreadCount: number;
  lastUrl: string;
  lastTitle: string;
  lastNotificationAt: number | null;
  /** Default: 'prefill_only' (safe mode). */
  sendMode: SocialSendMode;
  /** Per-account kill switch: halts all outbound sends (and auto-trips after 3 failures or login/checkpoint challenge). */
  sendKillSwitch: boolean;
  consecutiveSendFailures: number;
  autoTripReason: string | null;
  banRiskConsent: SocialBanRiskConsent;
  autoStockReply: SocialAutoStockReplyConfig;
  createdAt: number;
  updatedAt: number;
};

export type SocialBrowserSettings = {
  /** Global pause stops notification capture, native OS forwarding, and all outbound sends across every account. */
  globalPaused: boolean;
  /** Whether captured notifications are also forwarded as native OS desktop notifications. */
  showNativeNotifications: boolean;
  /** Optional fallback that reads unread counts from page titles such as "(3) WhatsApp" as a counter only. */
  enableTitleUnreadFallback: boolean;
};

export type CapturedSocialNotification = {
  id: string;
  provider: SocialProvider;
  accountId: string;
  title: string;
  /** Truncated to MAX_SOCIAL_SNIPPET_LENGTH (280 chars) for local privacy. */
  body: string;
  tag: string | null;
  timestamp: number;
  url: string;
  dedupKey: string;
};

export type PartitionNotificationPayload = {
  title: string;
  body: string;
  tag?: string | null;
  timestamp: number;
  url: string;
};

export type SocialBrowserBounds = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type SocialDraftPrefillRequest = {
  accountId: string;
  /** Optional conversation URL within the provider's allowlisted origin. */
  targetUrl?: string;
  /** Draft text placed into the composer for manual review; user must press Send. */
  draftText: string;
  /** Optional approval record ID linking this draft to an approval flow. */
  approvalId?: string;
};

export type SocialDraftPrefillResult = {
  ok: boolean;
  mode: 'prefill_only';
  navigated: boolean;
  prefilled: boolean;
  reason?: string;
};

export type SocialApprovedSendRequest = {
  accountId: string;
  /** Required approval token/ID for human-approved sends (or rule ID for auto stock replies). */
  approvalId: string;
  /** Intended recipient name/title; verified against active conversation header before pressing Send. */
  intendedRecipient: string;
  /** Optional contact identifier for persistent 24h per-contact rate limiting. */
  contactId?: string;
  /** Optional conversation URL within the provider's allowlisted origin. */
  targetUrl?: string;
  /** Text to type and send once verified. */
  text: string;
  /** Optional linked inbox event / outbox IDs for triage_reply_outbox & triage_audit_log. */
  itemId?: string;
  outboxId?: string;
  /** True only when triggered by an eligible low-value auto stock reply rule. */
  isAutoStockReply?: boolean;
  /** Must be false; if the incoming message was itself an auto-reply, send is hard-blocked by loop cap. */
  replyingToAutoReply?: boolean;
};

export type SocialChallengeDetection = {
  blocked: boolean;
  kind?: 'login_wall' | 'checkpoint_challenge' | 'unexpected_ui';
  detail?: string;
};

export type SocialApprovedSendResult = {
  ok: boolean;
  mode: 'approved_send' | 'auto_stock_reply';
  status: 'sent' | 'aborted' | 'blocked' | 'failed';
  navigated: boolean;
  matchedRecipientTitle?: string;
  reason?: string;
  challenge?: SocialChallengeDetection;
  autoTripped?: boolean;
  auditEntryId?: string;
};

export type SocialAutoStockReplyInput = {
  accountId: string;
  contactId: string;
  senderName: string;
  triageClass: SocialTriageClass;
  titleText: string;
  bodyText: string;
  isGroupChat: boolean;
  isKnownOrSavedContact: boolean;
  isAutoReplyMessage: boolean;
  targetUrl?: string;
  itemId?: string;
};

export type SocialAutoStockEvaluation = {
  eligible: boolean;
  reasons: string[];
  riskFlags: SocialRiskFlag[];
};

export type SocialTriageAuditEventType =
  | 'draft_created'
  | 'policy_evaluated'
  | 'approved'
  | 'send_started'
  | 'send_succeeded'
  | 'send_failed'
  | 'rate_limited'
  | 'circuit_opened'
  | 'kill_switch_toggled'
  | 'whitelist_rule_changed';

export type SocialTriageAuditEntry = {
  id: string;
  timestamp: number;
  eventType: SocialTriageAuditEventType;
  accountId: string;
  itemId?: string | null;
  outboxId?: string | null;
  actor: string;
  decision?: string | null;
  reason?: string | null;
  meta: Record<string, unknown>;
};

export type SocialRateLimitCheck = {
  allowed: boolean;
  reason?: 'contact_24h_limit' | 'account_hourly_limit' | 'loop_cap';
  contactAutoCount24h: number;
  accountSendCount1h: number;
};

export type SocialReplyExecutionPolicy = {
  mode: SocialSendMode;
  allowUnattendedSend: boolean;
  requirePerMessageApproval: boolean;
  requireRateLimitCheck: true;
  maxAutoReplyPerContact24h: number;
  maxSendsPerAccountPerHour: number;
  autoTripFailureThreshold: number;
};

export type SocialBrowserStateSnapshot = {
  accounts: SocialAccount[];
  activeAccountId: string | null;
  settings: SocialBrowserSettings;
  recentEvents: CapturedSocialNotification[];
  auditLog: SocialTriageAuditEntry[];
  viewVisible: boolean;
  replyPolicy: SocialReplyExecutionPolicy;
};

export type SocialBrowserIpcResult<T = unknown> = {
  ok: boolean;
  data?: T;
  error?: string;
};

export type AddSocialAccountInput = {
  provider: SocialProvider;
  label: string;
};

export type RenameSocialAccountInput = {
  accountId: string;
  label: string;
};

export type SetSocialAccountMutedInput = {
  accountId: string;
  muted: boolean;
};

export type NavigateSocialAccountInput = {
  accountId: string;
  url: string;
};

export type RecordBanRiskConsentInput = {
  accountId: string;
  accepted: boolean;
};

export type UpdateSocialSendPolicyInput = {
  accountId: string;
  sendMode?: SocialSendMode;
  autoStockReply?: Partial<SocialAutoStockReplyConfig>;
};

export type SetSocialSendKillSwitchInput = {
  accountId: string;
  active: boolean;
  reason?: string;
};
