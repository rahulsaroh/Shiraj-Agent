/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  SocialAccount,
  SocialAutoStockEvaluation,
  SocialAutoStockReplyConfig,
  SocialBanRiskConsent,
  SocialBrowserSettings,
  SocialChallengeDetection,
  SocialReplyExecutionPolicy,
  SocialRiskFlag,
  SocialTriageClass,
} from './types';

export const BAN_RISK_CONSENT_VERSION = '2026-12-v1';
export const DEFAULT_CONTACT_AUTO_REPLY_LIMIT_24H = 1;
export const DEFAULT_CONTACT_AUTO_REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_ACCOUNT_HOURLY_SEND_LIMIT = 10;
export const DEFAULT_ACCOUNT_HOURLY_WINDOW_MS = 60 * 60 * 1000;
export const AUTO_TRIP_FAILURE_THRESHOLD = 3;
export const DEFAULT_STOCK_REPLY_TEMPLATE = "Thanks, I'll get back to you soon.";

export const DEFAULT_BAN_RISK_CONSENT: SocialBanRiskConsent = {
  accepted: false,
  acceptedAt: null,
  version: null,
};

export const DEFAULT_AUTO_STOCK_REPLY_CONFIG: SocialAutoStockReplyConfig = {
  enabled: false,
  template: DEFAULT_STOCK_REPLY_TEMPLATE,
  allowedClasses: ['noise', 'low_value'],
  whitelistedContacts: [],
};

export const DEFAULT_REPLY_EXECUTION_POLICY: SocialReplyExecutionPolicy = {
  mode: 'prefill_only',
  allowUnattendedSend: false,
  requirePerMessageApproval: true,
  requireRateLimitCheck: true,
  maxAutoReplyPerContact24h: DEFAULT_CONTACT_AUTO_REPLY_LIMIT_24H,
  maxSendsPerAccountPerHour: DEFAULT_ACCOUNT_HOURLY_SEND_LIMIT,
  autoTripFailureThreshold: AUTO_TRIP_FAILURE_THRESHOLD,
};

const OTP_PATTERN =
  /\b(otp|one[- ]time\s+(?:passcode|password|code)|verification\s+code|security\s+code|2fa|two[- ]factor|login\s+code|auth(?:entication)?\s+code)\b/i;

const BANK_PAYMENT_PATTERN =
  /\b(bank|payment|invoice|wire\s+transfer|upi|transaction|credited|debited|card\s+ending|atm|refund|billing|pay(?:pal|ment\s+due)|iban|routing\s+number|cvv)\b/i;

const LEGAL_PATTERN =
  /\b(attorney|lawyer|legal\s+notice|subpoena|lawsuit|court\s+order|nda|contract\s+breach|litigation|cease\s+and\s+desist|compliance\s+notice)\b/i;

const AUTOMATED_SENDER_PATTERN =
  /\b(no[-_]?reply|donotreply|do[- ]not[- ]reply|auto[- ]?reply|out\s+of\s+office|automated\s+(?:message|response|notification)|mailer[- ]daemon|notification\s+bot|thanks,?\s+i['’]?ll\s+get\s+back\s+to\s+you\s+soon)\b/i;

const RAW_PHONE_NUMBER_PATTERN = /^\+?\d[\d\s\-()]{6,}$/;

const LOGIN_WALL_URL_PATTERN = /(\/accounts\/login|\/login(?:[/?#]|$)|\/signin|\/auth\/)/i;
const CHECKPOINT_URL_PATTERN = /(\/checkpoint|\/challenge|\/two_factor|\/two-factor|\/security_check|\/captcha)/i;
const LOGIN_WALL_TEXT_PATTERN =
  /(log\s*in\s+to\s+(instagram|facebook|messenger)|use\s+whatsapp\s+on\s+your\s+computer|scan\s+the\s+qr|link\s+with\s+phone\s+number|sign\s+in\s+to\s+continue)/i;
const CHECKPOINT_TEXT_PATTERN =
  /(confirm\s+it['’]?s\s+you|suspicious\s+login|security\s+check|verify\s+your\s+(?:identity|account)|unusual\s+activity|account\s+(?:locked|restricted|suspended)|enter\s+the\s+code\s+we\s+sent|captcha)/i;

/**
 * Normalize a conversation header / recipient display string for strict recipient verification.
 * Strips leading unread count prefixes like "(3) " and collapses whitespace.
 */
export function normalizeRecipientTitle(raw: string | null | undefined): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/^\s*\(\s*\d+\+?\s*\)\s*/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Strictly verify that the open conversation's header title matches the intended recipient
 * before pressing Send. Rejects empty values or mismatches.
 */
export function matchesIntendedRecipient(
  conversationTitle: string | null | undefined,
  intendedRecipient: string
): boolean {
  const actual = normalizeRecipientTitle(conversationTitle);
  const expected = normalizeRecipientTitle(intendedRecipient);
  if (!actual || !expected) return false;
  return actual === expected;
}

/**
 * Detect login walls, checkpoint/verification challenges, or unexpected UI states.
 * Never attempts to bypass CAPTCHAs or checkpoints — callers must halt sending and notify the user.
 */
export function detectSiteChallengeOrLoginWall(input: {
  url?: string | null;
  pageTitle?: string | null;
  bodySample?: string | null;
  composerFound?: boolean;
}): SocialChallengeDetection {
  const url = input.url ?? '';
  const combinedText = `${input.pageTitle ?? ''}\n${input.bodySample ?? ''}`;

  if (CHECKPOINT_URL_PATTERN.test(url) || CHECKPOINT_TEXT_PATTERN.test(combinedText)) {
    return {
      blocked: true,
      kind: 'checkpoint_challenge',
      detail: 'Site requested account verification or checkpoint challenge. Sending paused for this account.',
    };
  }

  if (LOGIN_WALL_URL_PATTERN.test(url) || LOGIN_WALL_TEXT_PATTERN.test(combinedText)) {
    return {
      blocked: true,
      kind: 'login_wall',
      detail: 'Site displayed a login wall or QR pairing screen. Sending paused for this account.',
    };
  }

  if (input.composerFound === false) {
    return {
      blocked: true,
      kind: 'unexpected_ui',
      detail: 'Expected message composer was not found in the active chat. Sending aborted.',
    };
  }

  return { blocked: false };
}

export function isContactWhitelisted(
  senderId: string,
  senderName: string,
  whitelistedContacts: readonly string[]
): boolean {
  if (!whitelistedContacts.length) return false;
  const normId = senderId.trim().toLowerCase();
  const normName = normalizeRecipientTitle(senderName);
  return whitelistedContacts.some((entry) => {
    const normEntry = entry.trim().toLowerCase();
    if (!normEntry) return false;
    return normEntry === normId || normEntry === normName;
  });
}

/**
 * Detect hard-block risk flags for automatic stock replies.
 */
export function detectAutoStockRiskFlags(input: {
  senderId: string;
  senderName: string;
  titleText: string;
  bodyText: string;
  triageClass: SocialTriageClass;
  isGroupChat: boolean;
  isKnownOrSavedContact: boolean;
  isAutoReplyMessage: boolean;
  whitelistedContacts?: readonly string[];
}): SocialRiskFlag[] {
  const flags: SocialRiskFlag[] = [];
  const combined = `${input.senderName}\n${input.titleText}\n${input.bodyText}`;
  const whitelisted = isContactWhitelisted(input.senderId, input.senderName, input.whitelistedContacts ?? []);

  if (input.triageClass === 'urgent' || input.triageClass === 'needs_reply') {
    flags.push('urgent_or_needs_reply');
  }
  if (input.isGroupChat) {
    flags.push('group_chat');
  }
  if (!input.isKnownOrSavedContact && !whitelisted) {
    flags.push(RAW_PHONE_NUMBER_PATTERN.test(input.senderName.trim()) ? 'unsaved_number' : 'unknown_sender');
  }
  if (input.isAutoReplyMessage) {
    flags.push('self_auto_reply');
  }
  if (OTP_PATTERN.test(combined)) {
    flags.push('otp_or_auth');
  }
  if (BANK_PAYMENT_PATTERN.test(combined)) {
    flags.push('bank_or_payment');
  }
  if (LEGAL_PATTERN.test(combined)) {
    flags.push('legal');
  }
  if (AUTOMATED_SENDER_PATTERN.test(combined)) {
    flags.push('automated_sender');
  }

  return flags;
}

/**
 * Gate check for human-approved sends (mode: 'approved_send' or 'approved_and_auto_stock').
 */
export function evaluateApprovedSendGate(input: {
  account: SocialAccount;
  settings: SocialBrowserSettings;
  approvalId: string;
  replyingToAutoReply?: boolean;
}): { allowed: boolean; reasons: string[] } {
  const reasons: string[] = [];

  if (input.settings.globalPaused) {
    reasons.push('global_paused');
  }
  if (!input.account.enabled) {
    reasons.push('account_disabled');
  }
  if (input.account.sendKillSwitch) {
    reasons.push('account_kill_switch_active');
  }
  if (!input.account.banRiskConsent.accepted) {
    reasons.push('ban_risk_consent_required');
  }
  if (input.account.sendMode === 'prefill_only') {
    reasons.push('account_in_prefill_only_mode');
  }
  if (!input.approvalId || !input.approvalId.trim()) {
    reasons.push('missing_per_message_approval');
  }
  if (input.replyingToAutoReply) {
    reasons.push('loop_cap_auto_reply_message');
  }

  return {
    allowed: reasons.length === 0,
    reasons,
  };
}

/**
 * Strict fail-closed evaluator for low-value automatic stock replies.
 * Off by default; requires per-account enablement, ban-risk consent, allowed low-value triage class,
 * and zero hard-block risk flags.
 */
export function evaluateAutoStockReplyEligibility(input: {
  account: SocialAccount;
  settings: SocialBrowserSettings;
  senderId: string;
  senderName: string;
  titleText: string;
  bodyText: string;
  triageClass: SocialTriageClass;
  isGroupChat: boolean;
  isKnownOrSavedContact: boolean;
  isAutoReplyMessage: boolean;
}): SocialAutoStockEvaluation {
  const reasons: string[] = [];

  if (input.settings.globalPaused) {
    reasons.push('global_paused');
  }
  if (!input.account.enabled) {
    reasons.push('account_disabled');
  }
  if (input.account.muted) {
    reasons.push('account_muted');
  }
  if (input.account.sendKillSwitch) {
    reasons.push('account_kill_switch_active');
  }
  if (!input.account.banRiskConsent.accepted) {
    reasons.push('ban_risk_consent_required');
  }
  if (input.account.sendMode !== 'approved_and_auto_stock') {
    reasons.push('auto_stock_mode_not_enabled');
  }
  if (!input.account.autoStockReply.enabled) {
    reasons.push('auto_stock_disabled_for_account');
  }
  if (!input.account.autoStockReply.template.trim()) {
    reasons.push('empty_stock_template');
  }

  const allowedClasses = input.account.autoStockReply.allowedClasses;
  if (
    (input.triageClass !== 'noise' && input.triageClass !== 'low_value') ||
    !allowedClasses.includes(input.triageClass)
  ) {
    reasons.push(`triage_class_not_enabled:${input.triageClass}`);
  }

  const riskFlags = detectAutoStockRiskFlags({
    senderId: input.senderId,
    senderName: input.senderName,
    titleText: input.titleText,
    bodyText: input.bodyText,
    triageClass: input.triageClass,
    isGroupChat: input.isGroupChat,
    isKnownOrSavedContact: input.isKnownOrSavedContact,
    isAutoReplyMessage: input.isAutoReplyMessage,
    whitelistedContacts: input.account.autoStockReply.whitelistedContacts,
  });

  for (const flag of riskFlags) {
    reasons.push(`risk_flag:${flag}`);
  }

  return {
    eligible: reasons.length === 0,
    reasons,
    riskFlags,
  };
}

export function buildEffectiveReplyPolicy(account?: SocialAccount | null): SocialReplyExecutionPolicy {
  if (!account || !account.banRiskConsent.accepted || account.sendKillSwitch) {
    return { ...DEFAULT_REPLY_EXECUTION_POLICY };
  }
  return {
    mode: account.sendMode,
    allowUnattendedSend: account.sendMode === 'approved_and_auto_stock' && account.autoStockReply.enabled,
    requirePerMessageApproval: account.sendMode !== 'approved_and_auto_stock' || !account.autoStockReply.enabled,
    requireRateLimitCheck: true,
    maxAutoReplyPerContact24h: DEFAULT_CONTACT_AUTO_REPLY_LIMIT_24H,
    maxSendsPerAccountPerHour: DEFAULT_ACCOUNT_HOURLY_SEND_LIMIT,
    autoTripFailureThreshold: AUTO_TRIP_FAILURE_THRESHOLD,
  };
}
