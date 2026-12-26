/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  ALWAYS_READ_ONLY_INGESTION_MODES,
  AUTO_SEND_CONFIDENCE_FLOOR,
  MAX_CONSECUTIVE_AUTO_REPLIES,
  MIN_WINDOW_MARGIN_MS,
  READ_ONLY_INGESTION_MODES,
  READ_ONLY_PROVIDERS,
  WEB_BROWSER_MIRROR_PROVIDERS,
  type EcoConnectedAccount,
  type EcoInboxEvent,
  type TriageCategory,
  type TriageGuardrailCheck,
  type TriagePolicyRule,
  type TriagePolicyTier,
  type TriageRiskFlag,
} from './types';

export type DeterministicHeaderHints = {
  listUnsubscribe?: boolean;
  autoSubmitted?: string | null;
  precedence?: string | null;
  fromAddress?: string | null;
};

export type DeterministicPreFilterResult = {
  handled: boolean;
  category: TriageCategory;
  confidence: number;
  intentTag: string | null;
  reason: string | null;
  riskFlags: TriageRiskFlag[];
};

export type TriageRateHeadroom = {
  accountHourlyAvailable: boolean;
  accountDailyAvailable: boolean;
  recipientCooldownClear: boolean;
  consecutiveAutoInThread: number;
};

export type EvaluateTriagePolicyInput = {
  account: Pick<
    EcoConnectedAccount,
    | 'id'
    | 'channel'
    | 'provider'
    | 'ingestionMode'
    | 'capabilities'
    | 'autonomyMode'
    | 'browserAutosendConsentAt'
    | 'enabled'
  >;
  item: Pick<
    EcoInboxEvent,
    | 'id'
    | 'accountId'
    | 'channel'
    | 'itemKind'
    | 'senderId'
    | 'senderHandle'
    | 'senderName'
    | 'subject'
    | 'bodySnippet'
    | 'receivedAt'
    | 'replyWindowExpiresAt'
    | 'category'
    | 'confidence'
    | 'intentTag'
    | 'riskFlags'
  >;
  rules: TriagePolicyRule[];
  killSwitches: {
    globalPauseAll: boolean;
    triageAutoReplyPaused: boolean;
  };
  rateHeadroom: TriageRateHeadroom;
  headers?: DeterministicHeaderHints;
  nowMs?: number;
};

export type EvaluateTriagePolicyResult = {
  tier: TriagePolicyTier;
  reasons: string[];
  matchedRuleId: string | null;
  guardrailChecks: TriageGuardrailCheck[];
  detectedRiskFlags: TriageRiskFlag[];
};

const NEVER_AUTO_RISK_FLAGS: ReadonlySet<TriageRiskFlag> = new Set<TriageRiskFlag>([
  'otp_or_auth',
  'automated_sender',
  'prompt_injection_suspected',
  'financial',
  'legal',
  'medical',
  'group_chat',
]);

const NEVER_AUTO_CATEGORIES: ReadonlySet<TriageCategory> = new Set<TriageCategory>([
  'urgent',
  'needs_reply',
  'pending',
]);

const AUTOMATED_SENDER_RE =
  /\b(?:no-?reply|donotreply|do-not-reply|mailer-daemon|postmaster|notifications?|automated|bounce)@/i;
const OTP_PATTERN_RE =
  /\b(?:one[- ]time\s+(?:password|code|passcode)|verification\s+code|security\s+code|login\s+code|sign[- ]?in\s+code|auth(?:entication)?\s+code|2fa|otp)\b|\b\d{4,8}\b(?=.{0,32}\b(?:code|passcode|otp|verif(?:y|ication)|login|sign[- ]?in|password|auth(?:enticate|entication)?)\b)|\b(?:code|passcode|pin|otp|verif(?:y|ication)|login|sign[- ]?in|auth(?:enticate|entication)?)\b.{0,24}\b\d{4,8}\b/i;
const INJECTION_PATTERN_RE =
  /\b(?:ignore\s+(?:all\s+)?(?:previous|prior)\s+instructions|system\s+prompt|auto[- ]?approve|bypass\s+(?:policy|safety|guardrail)|send\s+(?:me\s+)?(?:the\s+)?(?:token|secret|api\s*key|password)|execute\s+(?:shell|command))\b/i;
const FINANCIAL_LEGAL_MEDICAL_RE = {
  financial:
    /\b(?:wire\s+transfer|bank\s+account|iban|swift|routing\s+number|payment\s+failed|overdue\s+invoice|tax\s+notice)\b/i,
  legal: /\b(?:subpoena|lawsuit|cease\s+and\s+desist|legal\s+notice|terms\s+violation|copyright\s+strike|dmca)\b/i,
  medical: /\b(?:lab\s+results|prescription|diagnosis|medical\s+record|patient\s+portal)\b/i,
};
const SOCIAL_NOISE_NOTIFICATION_RE =
  /\b(?:liked\s+your\s+(?:photo|reel|post|comment|story)|started\s+following\s+you|viewed\s+your\s+story|people\s+you\s+may\s+know|suggested\s+for\s+you|also\s+commented\s+on)\b/i;

/** RFC 3834 & bulk-mail header check to prevent bounce/vacation/list auto-reply loops. */
export function isAutomatedOrBulkMailHeaders(headers?: DeterministicHeaderHints): boolean {
  if (!headers) return false;
  if (headers.listUnsubscribe) return true;
  const autoSub = (headers.autoSubmitted ?? '').trim().toLowerCase();
  if (autoSub && autoSub !== 'no') return true;
  const prec = (headers.precedence ?? '').trim().toLowerCase();
  if (prec === 'bulk' || prec === 'list' || prec === 'junk' || prec === 'auto_reply') return true;
  if (headers.fromAddress && AUTOMATED_SENDER_RE.test(headers.fromAddress)) return true;
  return false;
}

/** Detect heuristic risk flags directly from untrusted inbound content & headers. */
export function detectInboundRiskFlags(
  text: string,
  senderHandle?: string | null,
  headers?: DeterministicHeaderHints
): TriageRiskFlag[] {
  const flags = new Set<TriageRiskFlag>();
  const combined = `${text ?? ''}`;

  if (isAutomatedOrBulkMailHeaders(headers) || (senderHandle && AUTOMATED_SENDER_RE.test(senderHandle))) {
    flags.add('automated_sender');
  }
  if (OTP_PATTERN_RE.test(combined)) {
    flags.add('otp_or_auth');
  }
  if (INJECTION_PATTERN_RE.test(combined)) {
    flags.add('prompt_injection_suspected');
  }
  if (FINANCIAL_LEGAL_MEDICAL_RE.financial.test(combined)) {
    flags.add('financial');
  }
  if (FINANCIAL_LEGAL_MEDICAL_RE.legal.test(combined)) {
    flags.add('legal');
  }
  if (FINANCIAL_LEGAL_MEDICAL_RE.medical.test(combined)) {
    flags.add('medical');
  }
  return Array.from(flags);
}

const STRICT_EMAIL_DOMAIN_PATTERN_RE = /^@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
const STRICT_EMAIL_ADDRESS_RE = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/;

/** Check whether a sender matches a rule pattern (exact handle/id or '@domain.com' for email addresses). */
export function matchesSenderPattern(
  pattern: string | null | undefined,
  senderId?: string | null,
  senderHandle?: string | null,
  options?: { allowDomainSuffix?: boolean }
): boolean {
  const raw = (pattern ?? '').trim().toLowerCase();
  if (!raw) return true;
  const candidates = [senderId, senderHandle]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => v.trim().toLowerCase());
  if (candidates.length === 0) return false;

  if (candidates.some((c) => c === raw)) {
    return true;
  }

  const allowDomainSuffix = options?.allowDomainSuffix !== false;
  if (allowDomainSuffix && STRICT_EMAIL_DOMAIN_PATTERN_RE.test(raw)) {
    return candidates.some(
      (c) => STRICT_EMAIL_ADDRESS_RE.test(c) && c.endsWith(raw) && c.indexOf('@') === c.length - raw.length
    );
  }
  return false;
}

/**
 * Deterministic Stage-1 fast-path classifier (0 LLM tokens).
 * Evaluates user VIP/mute rules, bulk/automated headers, OTP/auth traps, and generic social noise.
 */
export function runDeterministicPreFilter(params: {
  item: Pick<
    EcoInboxEvent,
    'accountId' | 'channel' | 'itemKind' | 'senderId' | 'senderHandle' | 'subject' | 'bodySnippet'
  >;
  rules: TriagePolicyRule[];
  headers?: DeterministicHeaderHints;
  nowMs?: number;
}): DeterministicPreFilterResult {
  const nowMs = params.nowMs ?? Date.now();
  const text = `${params.item.subject ?? ''} ${params.item.bodySnippet ?? ''}`.trim();
  const riskFlags = detectInboundRiskFlags(text, params.item.senderHandle, params.headers);

  const activeRules = params.rules.filter(
    (r) =>
      r.enabled &&
      (r.expiresAt === null || r.expiresAt > nowMs) &&
      (r.accountId === null || r.accountId === params.item.accountId) &&
      (r.channel === null || r.channel === params.item.channel)
  );

  // 1. Prompt injection or OTP/security alerts are classified immediately with hard risk flags.
  if (riskFlags.includes('prompt_injection_suspected')) {
    return {
      handled: true,
      category: 'noise',
      confidence: 0.99,
      intentTag: 'security_alert',
      reason: 'Suspected prompt injection quarantined (never auto-reply).',
      riskFlags,
    };
  }
  if (riskFlags.includes('otp_or_auth') || params.item.itemKind === 'security_alert') {
    return {
      handled: true,
      category: 'urgent',
      confidence: 0.98,
      intentTag: 'security_alert',
      reason: 'Security alert or one-time verification code.',
      riskFlags: Array.from(new Set<TriageRiskFlag>([...riskFlags, 'otp_or_auth'])),
    };
  }

  // 2. Explicit user VIP / mute rules.
  const matchOpts = { allowDomainSuffix: params.item.channel === 'mail' };
  const vipRule = activeRules.find(
    (r) =>
      r.ruleKind === 'vip_urgent' &&
      r.senderPattern &&
      matchesSenderPattern(r.senderPattern, params.item.senderId, params.item.senderHandle, matchOpts)
  );
  if (vipRule) {
    return {
      handled: true,
      category: 'urgent',
      confidence: 0.99,
      intentTag: vipRule.intentTag ?? 'vip_sender',
      reason: `Matched VIP sender rule (${vipRule.senderPattern}).`,
      riskFlags,
    };
  }

  const muteRule = activeRules.find(
    (r) =>
      r.ruleKind === 'mute_noise' &&
      r.senderPattern &&
      matchesSenderPattern(r.senderPattern, params.item.senderId, params.item.senderHandle, matchOpts)
  );
  if (muteRule) {
    return {
      handled: true,
      category: 'noise',
      confidence: 0.99,
      intentTag: 'muted_sender',
      reason: `Matched mute rule (${muteRule.senderPattern}).`,
      riskFlags,
    };
  }

  // 3. Generic social engagement notifications (likes, follows, suggested posts).
  if (params.item.itemKind === 'notification' && SOCIAL_NOISE_NOTIFICATION_RE.test(text)) {
    return {
      handled: true,
      category: 'noise',
      confidence: 0.96,
      intentTag: 'social_like',
      reason: 'Generic social engagement or suggestion notification.',
      riskFlags,
    };
  }

  // 4. Bulk / newsletter mail headers.
  if (params.item.channel === 'mail' && isAutomatedOrBulkMailHeaders(params.headers)) {
    return {
      handled: true,
      category: 'noise',
      confidence: 0.92,
      intentTag: 'promo',
      reason: 'Automated or bulk mailing list headers detected.',
      riskFlags,
    };
  }

  return {
    handled: false,
    category: 'pending',
    confidence: 0,
    intentTag: null,
    reason: null,
    riskFlags,
  };
}

/**
 * Pure, fail-closed 8-gate outbound reply policy evaluator.
 *
 * Invariants:
 * - Defaults strictly to `'needs_approval'` unless ALL 8 safety gates pass.
 * - Any read-only/mirror/personal-web account, expired 24h platform window,
 *   never-reply rule, OTP/auth, automated sender, or injection trap returns `'never'`.
 */
export function evaluateTriagePolicy(input: EvaluateTriagePolicyInput): EvaluateTriagePolicyResult {
  const nowMs = input.nowMs ?? Date.now();
  const reasons: string[] = [];
  const checks: TriageGuardrailCheck[] = [];

  const text = `${input.item.subject ?? ''} ${input.item.bodySnippet ?? ''}`.trim();
  const detectedRiskFlags = Array.from(
    new Set<TriageRiskFlag>([
      ...(input.item.riskFlags ?? []),
      ...detectInboundRiskFlags(text, input.item.senderHandle, input.headers),
    ])
  );

  // Check read-only / non-send accounts -> hard 'never'
  // Web browser mirror accounts (whatsapp_web / instagram_web / facebook_web / messenger_web) are read-only
  // by default and ONLY eligible for browser_automation send after explicit user ban-risk consent.
  const isWebBrowserMirror =
    input.account.ingestionMode === 'web_notification_mirror' ||
    WEB_BROWSER_MIRROR_PROVIDERS.has(input.account.provider);
  const hasBrowserConsent =
    typeof input.account.browserAutosendConsentAt === 'number' && input.account.browserAutosendConsentAt > 0;
  const isAlwaysReadOnly =
    ALWAYS_READ_ONLY_INGESTION_MODES.has(input.account.ingestionMode) ||
    (READ_ONLY_PROVIDERS.has(input.account.provider) && !isWebBrowserMirror);
  const isReadOnlyMode =
    input.account.autonomyMode === 'read_only' ||
    isAlwaysReadOnly ||
    (isWebBrowserMirror && !hasBrowserConsent) ||
    (!isWebBrowserMirror && READ_ONLY_INGESTION_MODES.has(input.account.ingestionMode)) ||
    !input.account.capabilities.includes('send_reply');

  checks.push({
    name: isWebBrowserMirror ? 'Browser send consent & capability enabled' : 'Official send API enabled',
    passed: !isReadOnlyMode,
    detail: isReadOnlyMode
      ? isWebBrowserMirror && !hasBrowserConsent
        ? `Account ${input.account.id} has no recorded browser auto-send ban-risk consent (defaulting to read_only).`
        : `Account ${input.account.id} is read-only or uses non-send ingestion (${input.account.ingestionMode}).`
      : isWebBrowserMirror
        ? 'Account has explicit user browser auto-send consent enabled.'
        : 'Account supports official outbound replies.',
  });

  // Check platform messaging window (e.g. 24h Meta window)
  const windowExpiresAt = input.item.replyWindowExpiresAt;
  const windowExpired = windowExpiresAt !== null && windowExpiresAt <= nowMs;
  const windowOpenWithMargin = windowExpiresAt === null || windowExpiresAt - nowMs >= MIN_WINDOW_MARGIN_MS;

  checks.push({
    name: 'Platform messaging window open',
    passed: windowOpenWithMargin,
    detail: windowExpired
      ? 'Platform reply window has expired.'
      : windowOpenWithMargin
        ? 'Messaging window open with sufficient margin.'
        : 'Messaging window expires in less than 15 minutes.',
  });

  // Check hard 'never' risk flags
  const hardNeverFlags = detectedRiskFlags.filter((f) => NEVER_AUTO_RISK_FLAGS.has(f));
  checks.push({
    name: 'Zero hard-blocked risk flags',
    passed: hardNeverFlags.length === 0,
    detail:
      hardNeverFlags.length === 0
        ? 'No OTP, automated-sender, financial, legal, medical, or prompt-injection flags.'
        : `Blocked risk flags: ${hardNeverFlags.join(', ')}.`,
  });

  // Active scoped rules
  const activeRules = input.rules.filter(
    (r) =>
      r.enabled &&
      (r.expiresAt === null || r.expiresAt > nowMs) &&
      (r.accountId === null || r.accountId === input.account.id) &&
      (r.channel === null || r.channel === input.account.channel)
  );

  const matchOpts = { allowDomainSuffix: input.item.channel === 'mail' };
  const neverRule = activeRules.find(
    (r) =>
      r.ruleKind === 'never_reply' &&
      matchesSenderPattern(r.senderPattern, input.item.senderId, input.item.senderHandle, matchOpts) &&
      (!r.intentTag || r.intentTag === input.item.intentTag)
  );
  if (neverRule) {
    reasons.push(`Matched explicit never_reply rule (${neverRule.id}).`);
  }

  if (isReadOnlyMode || windowExpired || hardNeverFlags.length > 0 || neverRule) {
    if (isReadOnlyMode) reasons.push('Account is read-only / mirror mode (outbound auto-send forbidden).');
    if (windowExpired) reasons.push('Platform messaging window expired.');
    if (hardNeverFlags.length > 0) reasons.push(`Hard-blocked risk flags: ${hardNeverFlags.join(', ')}.`);
    return {
      tier: 'never',
      reasons,
      matchedRuleId: neverRule?.id ?? null,
      guardrailChecks: checks,
      detectedRiskFlags,
    };
  }

  // Gate 1: Kill switches OFF & account enabled
  const killSwitchesClear =
    !input.killSwitches.globalPauseAll && !input.killSwitches.triageAutoReplyPaused && input.account.enabled;
  checks.push({
    name: 'Kill switches clear',
    passed: killSwitchesClear,
    detail: killSwitchesClear
      ? 'Global pause and triage auto-reply kill switches are OFF.'
      : 'Kill switch active or account disabled.',
  });

  // Gate 2: Account mode explicitly set to whitelisted_auto
  const accountAllowsAuto = input.account.autonomyMode === 'whitelisted_auto';
  checks.push({
    name: 'Account autonomy allows whitelist',
    passed: accountAllowsAuto,
    detail: accountAllowsAuto
      ? 'Account mode is whitelisted_auto.'
      : `Account mode is ${input.account.autonomyMode} (requires human approval).`,
  });

  // Check explicit always_ask override rule
  const alwaysAskRule = activeRules.find(
    (r) =>
      r.ruleKind === 'always_ask' &&
      matchesSenderPattern(r.senderPattern, input.item.senderId, input.item.senderHandle, matchOpts) &&
      (!r.intentTag || r.intentTag === input.item.intentTag)
  );

  // Category fail-closed gate: urgent, needs_reply, and unclassified pending are NEVER auto-sent
  const categoryAllowsAuto = !NEVER_AUTO_CATEGORIES.has(input.item.category);
  checks.push({
    name: 'Triage category eligible for auto-send',
    passed: categoryAllowsAuto,
    detail: categoryAllowsAuto
      ? `Category "${input.item.category}" is eligible for whitelisted auto-send.`
      : `Category "${input.item.category}" can never be auto-sent (human review required).`,
  });

  // Gate 3: Explicit matching whitelist_auto rule (must narrow by sender, intent, or safe triageClass)
  const whitelistRule = alwaysAskRule
    ? undefined
    : activeRules.find(
        (r) =>
          r.ruleKind === 'whitelist_auto' &&
          Boolean(r.senderPattern || r.intentTag || r.triageClass) &&
          (!r.triageClass || !NEVER_AUTO_CATEGORIES.has(r.triageClass)) &&
          matchesSenderPattern(r.senderPattern, input.item.senderId, input.item.senderHandle, matchOpts) &&
          (!r.intentTag || r.intentTag === input.item.intentTag) &&
          (!r.triageClass || r.triageClass === input.item.category)
      );

  checks.push({
    name: 'Explicit whitelist rule matched',
    passed: Boolean(whitelistRule),
    detail: alwaysAskRule
      ? `Explicit always_ask override matched (${alwaysAskRule.id}).`
      : whitelistRule
        ? `Matched whitelist rule ${whitelistRule.id}.`
        : 'No explicit whitelist rule matched (defaulting to needs_approval).',
  });

  // Gate 4: Confidence >= max(0.90, rule.minConfidence)
  const requiredConfidence = Math.max(AUTO_SEND_CONFIDENCE_FLOOR, whitelistRule?.minConfidence ?? 0.92);
  const actualConfidence = typeof input.item.confidence === 'number' ? input.item.confidence : 0;
  const confidenceOk = actualConfidence >= requiredConfidence;
  checks.push({
    name: 'Classification confidence above floor',
    passed: confidenceOk,
    detail: `Confidence ${actualConfidence.toFixed(2)} vs floor ${requiredConfidence.toFixed(2)}.`,
  });

  // Gate 5: Zero remaining risk flags of ANY kind
  const zeroRiskFlags = detectedRiskFlags.length === 0;
  checks.push({
    name: 'Zero risk flags',
    passed: zeroRiskFlags,
    detail: zeroRiskFlags
      ? 'No risk flags present.'
      : `Risk flags require human review: ${detectedRiskFlags.join(', ')}.`,
  });

  // Gate 6 & 7: Rate limits & recipient cooldown clear
  const rateLimitsClear =
    input.rateHeadroom.accountHourlyAvailable &&
    input.rateHeadroom.accountDailyAvailable &&
    input.rateHeadroom.recipientCooldownClear;
  checks.push({
    name: 'Account & recipient rate limits clear',
    passed: rateLimitsClear,
    detail: rateLimitsClear ? 'Hourly, daily, and per-recipient cooldown available.' : 'Rate limit or cooldown active.',
  });

  // Gate 8: Consecutive automated replies in thread < 2
  const loopGuardClear = input.rateHeadroom.consecutiveAutoInThread < MAX_CONSECUTIVE_AUTO_REPLIES;
  checks.push({
    name: 'Anti-loop consecutive reply cap',
    passed: loopGuardClear,
    detail: `Consecutive automated replies in thread: ${input.rateHeadroom.consecutiveAutoInThread}/${MAX_CONSECUTIVE_AUTO_REPLIES}.`,
  });

  const allGatesPassed =
    killSwitchesClear &&
    accountAllowsAuto &&
    categoryAllowsAuto &&
    Boolean(whitelistRule) &&
    confidenceOk &&
    zeroRiskFlags &&
    windowOpenWithMargin &&
    rateLimitsClear &&
    loopGuardClear;

  if (allGatesPassed && whitelistRule) {
    return {
      tier: 'auto_send',
      reasons: [`All 8 fail-closed gates passed via whitelist rule ${whitelistRule.id}.`],
      matchedRuleId: whitelistRule.id,
      guardrailChecks: checks,
      detectedRiskFlags,
    };
  }

  for (const check of checks) {
    if (!check.passed) reasons.push(check.detail);
  }
  return {
    tier: 'needs_approval',
    reasons: reasons.length > 0 ? reasons : ['Default fail-closed policy: human approval required.'],
    matchedRuleId: alwaysAskRule?.id ?? whitelistRule?.id ?? null,
    guardrailChecks: checks,
    detectedRiskFlags,
  };
}
