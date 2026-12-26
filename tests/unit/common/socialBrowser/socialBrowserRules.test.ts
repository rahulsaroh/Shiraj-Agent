/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import {
  BAN_RISK_CONSENT_VERSION,
  buildNotificationHookScript,
  buildSocialPartition,
  computeNotificationDedupKey,
  DEFAULT_AUTO_STOCK_REPLY_CONFIG,
  DEFAULT_BAN_RISK_CONSENT,
  DEFAULT_SOCIAL_BROWSER_SETTINGS,
  detectSiteChallengeOrLoginWall,
  evaluateApprovedSendGate,
  evaluateAutoStockReplyEligibility,
  isAllowedNavigationUrl,
  isAllowedNotificationOrigin,
  matchesIntendedRecipient,
  MAX_SOCIAL_SNIPPET_LENGTH,
  parseUnreadCountFromTitle,
  truncateSnippet,
  type SocialAccount,
} from '@/common/socialBrowser';

function makeAccount(overrides: Partial<SocialAccount> = {}): SocialAccount {
  return {
    id: 'acc1',
    provider: 'whatsapp',
    label: 'Personal WA',
    partition: 'persist:social-whatsapp-acc1',
    muted: false,
    enabled: true,
    unreadCount: 0,
    lastUrl: 'https://web.whatsapp.com/',
    lastTitle: 'WhatsApp',
    lastNotificationAt: null,
    sendMode: 'prefill_only',
    sendKillSwitch: false,
    consecutiveSendFailures: 0,
    autoTripReason: null,
    banRiskConsent: { ...DEFAULT_BAN_RISK_CONSENT },
    autoStockReply: {
      ...DEFAULT_AUTO_STOCK_REPLY_CONFIG,
      allowedClasses: ['noise', 'low_value'],
      whitelistedContacts: [],
    },
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

describe('socialBrowser common rules', () => {
  it('builds isolated persistent partitions per provider and accountId', () => {
    expect(buildSocialPartition('whatsapp', 'abc_123')).toBe('persist:social-whatsapp-abc_123');
    expect(buildSocialPartition('instagram', 'Brand-A!')).toBe('persist:social-instagram-brand-a');
    expect(() => buildSocialPartition('facebook', '!!!')).toThrow();
  });

  it('strictly allowlists notification origins per provider', () => {
    expect(isAllowedNotificationOrigin('https://web.whatsapp.com/', 'whatsapp')).toBe(true);
    expect(isAllowedNotificationOrigin('https://www.instagram.com/direct/inbox/', 'instagram')).toBe(true);
    expect(isAllowedNotificationOrigin('https://www.facebook.com/messages/', 'facebook')).toBe(true);
    expect(isAllowedNotificationOrigin('https://www.messenger.com/t/123', 'messenger')).toBe(true);

    // Reject insecure HTTP, spoofed subdomains, and cross-provider origins
    expect(isAllowedNotificationOrigin('http://web.whatsapp.com/', 'whatsapp')).toBe(false);
    expect(isAllowedNotificationOrigin('https://evil-instagram.com/', 'instagram')).toBe(false);
    expect(isAllowedNotificationOrigin('https://instagram.com.evil.com/', 'instagram')).toBe(false);
    expect(isAllowedNotificationOrigin('https://www.instagram.com/', 'whatsapp')).toBe(false);
    expect(isAllowedNotificationOrigin('javascript:alert(1)')).toBe(false);
  });

  it('allows only HTTPS or about:blank navigation URLs', () => {
    expect(isAllowedNavigationUrl('https://web.whatsapp.com')).toBe(true);
    expect(isAllowedNavigationUrl('about:blank')).toBe(true);
    expect(isAllowedNavigationUrl('http://example.com')).toBe(false);
    expect(isAllowedNavigationUrl('file:///etc/passwd')).toBe(false);
    expect(isAllowedNavigationUrl('javascript:void(0)')).toBe(false);
  });

  it('truncates snippets strictly to 280 chars', () => {
    const longText = 'hello   world '.repeat(40);
    const truncated = truncateSnippet(longText);
    expect(truncated.length).toBeLessThanOrEqual(MAX_SOCIAL_SNIPPET_LENGTH);
    expect(truncated.endsWith('...')).toBe(true);
  });

  it('parses unread counts from page titles as counters only', () => {
    expect(parseUnreadCountFromTitle('(3) WhatsApp')).toBe(3);
    expect(parseUnreadCountFromTitle(' (12) Instagram • Chats')).toBe(12);
    expect(parseUnreadCountFromTitle('(99+) Messenger')).toBe(99);
    expect(parseUnreadCountFromTitle('WhatsApp')).toBe(0);
    expect(parseUnreadCountFromTitle('')).toBe(0);
  });

  it('computes deterministic dedup keys per 30-second bucket', () => {
    const k1 = computeNotificationDedupKey('whatsapp', 'a1', {
      title: 'Alice',
      body: 'Hey there',
      tag: 'msg-1',
      timestamp: 60_000,
    });
    const k2 = computeNotificationDedupKey('whatsapp', 'a1', {
      title: 'Alice',
      body: 'Hey there',
      tag: 'msg-1',
      timestamp: 75_000,
    });
    const k3 = computeNotificationDedupKey('whatsapp', 'a1', {
      title: 'Alice',
      body: 'Hey there',
      tag: 'msg-1',
      timestamp: 95_000,
    });
    expect(k1).toBe(k2);
    expect(k1).not.toBe(k3);
  });

  it('matches intended recipient strictly and strips unread prefixes', () => {
    expect(matchesIntendedRecipient('(3) Alice Johnson', 'Alice Johnson')).toBe(true);
    expect(matchesIntendedRecipient('  alice   johnson ', 'Alice Johnson')).toBe(true);
    expect(matchesIntendedRecipient('Bob Smith', 'Alice Johnson')).toBe(false);
    expect(matchesIntendedRecipient('', 'Alice Johnson')).toBe(false);
  });

  it('detects login walls, checkpoint challenges, and unexpected UI', () => {
    expect(
      detectSiteChallengeOrLoginWall({
        url: 'https://www.instagram.com/accounts/login/',
        pageTitle: 'Login • Instagram',
        composerFound: false,
      })
    ).toMatchObject({ blocked: true, kind: 'login_wall' });

    expect(
      detectSiteChallengeOrLoginWall({
        url: 'https://www.facebook.com/checkpoint/?next=1',
        pageTitle: 'Security Check',
        composerFound: false,
      })
    ).toMatchObject({ blocked: true, kind: 'checkpoint_challenge' });

    expect(
      detectSiteChallengeOrLoginWall({
        url: 'https://web.whatsapp.com/',
        pageTitle: 'WhatsApp',
        bodySample: 'Use WhatsApp on your computer. Scan the QR code',
        composerFound: false,
      })
    ).toMatchObject({ blocked: true, kind: 'login_wall' });

    expect(
      detectSiteChallengeOrLoginWall({
        url: 'https://web.whatsapp.com/',
        pageTitle: 'WhatsApp',
        bodySample: 'Active chat with Alice',
        composerFound: false,
      })
    ).toMatchObject({ blocked: true, kind: 'unexpected_ui' });

    expect(
      detectSiteChallengeOrLoginWall({
        url: 'https://web.whatsapp.com/',
        pageTitle: 'WhatsApp',
        bodySample: 'Active chat with Alice',
        composerFound: true,
      })
    ).toEqual({ blocked: false });
  });

  it('builds a main-world notification hook script with zero Node exposure and private MessagePort transport', () => {
    const token = 'test_nonce_abcdef123456';
    const script = buildNotificationHookScript(token, MAX_SOCIAL_SNIPPET_LENGTH);

    // Must never reference Node or Electron internals
    expect(script).not.toContain('require(');
    expect(script).not.toContain('ipcRenderer');
    expect(script).not.toContain('process.env');

    // Uses one-time init handshake with stopImmediatePropagation instead of broadcasting nonce per notification
    expect(script).toContain('__aionSocialNotifInit');
    expect(script).toContain('stopImmediatePropagation');
    expect(script).not.toContain('window.postMessage(');

    // Keeps wrapped silent native Notification by default for live smoke testing, with 1-flag switch to EventTarget stub
    expect(script).toContain('USE_EVENT_TARGET_STUB = false');
    const stubScript = buildNotificationHookScript(token, MAX_SOCIAL_SNIPPET_LENGTH, { useEventTargetStub: true });
    expect(stubScript).toContain('USE_EVENT_TARGET_STUB = true');
    expect(stubScript).toContain('new EventTarget()');
  });
});

describe('socialBrowser send & auto-stock reply guardrails', () => {
  it('blocks approved send without ban-risk consent, when paused, or when kill switch is active', () => {
    const unconsented = makeAccount({ sendMode: 'approved_send' });
    expect(
      evaluateApprovedSendGate({
        account: unconsented,
        settings: DEFAULT_SOCIAL_BROWSER_SETTINGS,
        approvalId: 'appr_1',
      })
    ).toMatchObject({ allowed: false, reasons: ['ban_risk_consent_required'] });

    const consented = makeAccount({
      sendMode: 'approved_send',
      banRiskConsent: { accepted: true, acceptedAt: 1000, version: BAN_RISK_CONSENT_VERSION },
    });

    expect(
      evaluateApprovedSendGate({
        account: consented,
        settings: { ...DEFAULT_SOCIAL_BROWSER_SETTINGS, globalPaused: true },
        approvalId: 'appr_1',
      }).allowed
    ).toBe(false);

    expect(
      evaluateApprovedSendGate({
        account: { ...consented, sendKillSwitch: true },
        settings: DEFAULT_SOCIAL_BROWSER_SETTINGS,
        approvalId: 'appr_1',
      }).allowed
    ).toBe(false);

    expect(
      evaluateApprovedSendGate({
        account: consented,
        settings: DEFAULT_SOCIAL_BROWSER_SETTINGS,
        approvalId: 'appr_1',
        replyingToAutoReply: true,
      })
    ).toMatchObject({ allowed: false, reasons: ['loop_cap_auto_reply_message'] });

    expect(
      evaluateApprovedSendGate({
        account: consented,
        settings: DEFAULT_SOCIAL_BROWSER_SETTINGS,
        approvalId: 'appr_1',
      }).allowed
    ).toBe(true);
  });

  it('enforces all auto stock reply restrictions (off by default, low-value only, no group/unknown/OTP/bank/legal/auto-reply)', () => {
    const enabledAccount = makeAccount({
      sendMode: 'approved_and_auto_stock',
      banRiskConsent: { accepted: true, acceptedAt: 1000, version: BAN_RISK_CONSENT_VERSION },
      autoStockReply: {
        enabled: true,
        template: "Thanks, I'll get back to you soon.",
        allowedClasses: ['noise', 'low_value'],
        whitelistedContacts: ['+15550001111'],
      },
    });

    const baseInput = {
      account: enabledAccount,
      settings: DEFAULT_SOCIAL_BROWSER_SETTINGS,
      senderId: 'alice_id',
      senderName: 'Alice',
      titleText: 'Alice',
      bodyText: 'Just saying hi!',
      triageClass: 'low_value' as const,
      isGroupChat: false,
      isKnownOrSavedContact: true,
      isAutoReplyMessage: false,
    };

    // Happy path: saved contact + low_value + consented + enabled
    expect(evaluateAutoStockReplyEligibility(baseInput).eligible).toBe(true);

    // Never auto-reply to urgent or needs_reply
    expect(evaluateAutoStockReplyEligibility({ ...baseInput, triageClass: 'urgent' }).eligible).toBe(false);
    expect(evaluateAutoStockReplyEligibility({ ...baseInput, triageClass: 'needs_reply' }).eligible).toBe(false);
    expect(evaluateAutoStockReplyEligibility({ ...baseInput, triageClass: 'useful' }).eligible).toBe(false);

    // Never auto-reply to group chats
    expect(evaluateAutoStockReplyEligibility({ ...baseInput, isGroupChat: true }).riskFlags).toContain('group_chat');

    // Never auto-reply to unknown/unsaved numbers unless whitelisted
    expect(
      evaluateAutoStockReplyEligibility({
        ...baseInput,
        senderId: '+15559998888',
        senderName: '+15559998888',
        isKnownOrSavedContact: false,
      }).riskFlags
    ).toContain('unsaved_number');

    expect(
      evaluateAutoStockReplyEligibility({
        ...baseInput,
        senderId: '+15550001111',
        senderName: '+15550001111',
        isKnownOrSavedContact: false,
      }).eligible
    ).toBe(true);

    // Never auto-reply to OTP, bank/payment, legal, or automated/self auto-replies
    expect(
      evaluateAutoStockReplyEligibility({ ...baseInput, bodyText: 'Your verification code is 492011' }).riskFlags
    ).toContain('otp_or_auth');
    expect(
      evaluateAutoStockReplyEligibility({ ...baseInput, bodyText: 'Bank payment invoice #99 due' }).riskFlags
    ).toContain('bank_or_payment');
    expect(
      evaluateAutoStockReplyEligibility({ ...baseInput, bodyText: 'Urgent legal notice from attorney' }).riskFlags
    ).toContain('legal');
    expect(evaluateAutoStockReplyEligibility({ ...baseInput, isAutoReplyMessage: true }).riskFlags).toContain(
      'self_auto_reply'
    );
  });
});
