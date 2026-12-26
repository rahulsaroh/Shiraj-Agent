/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it, vi } from 'vitest';
import {
  InMemorySocialInboxSink,
  InMemorySocialTriageStore,
  MemorySocialBrowserStorage,
  SocialBrowserManager,
  type SocialElectronAdapter,
  type SocialSessionLike,
  type SocialWebContentsViewLike,
} from '@process/services/socialBrowser';
import { MAX_SOCIAL_SNIPPET_LENGTH, type SocialBrowserBounds } from '@/common/socialBrowser';

type FakeViewHarness = {
  view: SocialWebContentsViewLike;
  emit: (event: string, ...args: unknown[]) => void;
  setExecuteResult: (fn: (code: string) => unknown) => void;
  getLastBounds: () => SocialBrowserBounds | null;
  isVisible: () => boolean;
  loadURLSpy: ReturnType<typeof vi.fn>;
  reloadSpy: ReturnType<typeof vi.fn>;
  executeSpy: ReturnType<typeof vi.fn>;
};

function createTestHarness() {
  let nextWcId = 100;
  const viewsByPartition = new Map<string, FakeViewHarness>();
  const permissionRequestHandlers = new Map<
    string,
    (
      wc: unknown,
      permission: string,
      cb: (granted: boolean) => void,
      details: { requestingUrl?: string; securityOrigin?: string }
    ) => void
  >();
  const permissionCheckHandlers = new Map<string, (wc: unknown, permission: string, origin: string) => boolean>();
  const clearedPartitions: string[] = [];

  const addChildViewSpy = vi.fn();
  const removeChildViewSpy = vi.fn();
  const mainWindow = {
    id: 1,
    isDestroyed: () => false,
    contentView: {
      addChildView: addChildViewSpy,
      removeChildView: removeChildViewSpy,
    },
  };

  const adapter: SocialElectronAdapter = {
    getMainWindow: () => mainWindow,
    getSessionFromPartition: (partition: string): SocialSessionLike => ({
      setPermissionRequestHandler: (handler) => {
        permissionRequestHandlers.set(partition, handler);
      },
      setPermissionCheckHandler: (handler) => {
        permissionCheckHandlers.set(partition, handler);
      },
      clearStorageData: async () => {
        clearedPartitions.push(partition);
      },
    }),
    createWebContentsView: ({ partition }) => {
      const id = ++nextWcId;
      let currentUrl = 'about:blank';
      let visible = false;
      let lastBounds: SocialBrowserBounds | null = null;
      const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
      let executeImpl: (code: string) => unknown = () => ({ prefilled: true });

      const loadURLSpy = vi.fn(async (url: string) => {
        currentUrl = url;
      });
      const reloadSpy = vi.fn();
      const executeSpy = vi.fn(async (code: string) => executeImpl(code));

      const view: SocialWebContentsViewLike = {
        webContents: {
          id,
          isDestroyed: () => false,
          getURL: () => currentUrl,
          getTitle: () => 'Social Tab',
          loadURL: loadURLSpy,
          reload: reloadSpy,
          executeJavaScript: executeSpy as <T = unknown>(code: string) => Promise<T>,
          on: (event, cb) => {
            const list = listeners.get(event) ?? [];
            list.push(cb);
            listeners.set(event, list);
          },
          close: vi.fn(),
        },
        setBounds: (bounds) => {
          lastBounds = bounds;
        },
        setVisible: (v) => {
          visible = v;
        },
      };

      const harness: FakeViewHarness = {
        view,
        emit: (event, ...args) => {
          for (const cb of listeners.get(event) ?? []) {
            cb(...args);
          }
        },
        setExecuteResult: (fn) => {
          executeImpl = fn;
        },
        getLastBounds: () => lastBounds,
        isVisible: () => visible,
        loadURLSpy,
        reloadSpy,
        executeSpy,
      };
      viewsByPartition.set(partition, harness);
      return view;
    },
    openExternalUrl: vi.fn(async () => {}),
    resolvePreloadPath: () => '/mock/socialBrowserPreload.js',
  };

  const storage = new MemorySocialBrowserStorage();
  const inboxSink = new InMemorySocialInboxSink();
  const triageStore = new InMemorySocialTriageStore();
  const nativeNotifier = vi.fn(async () => {});
  const challengeHook = vi.fn();

  const manager = new SocialBrowserManager({
    storage,
    electronAdapter: adapter,
    inboxSink,
    triageStore,
    dispatchNativeNotification: nativeNotifier,
    hooks: {
      onChallengeDetected: challengeHook,
    },
  });

  return {
    manager,
    mainWindow,
    viewsByPartition,
    permissionRequestHandlers,
    permissionCheckHandlers,
    clearedPartitions,
    inboxSink,
    triageStore,
    nativeNotifier,
    challengeHook,
    addChildViewSpy,
    removeChildViewSpy,
  };
}

describe('SocialBrowserManager — partitions, notification capture & safe prefill', () => {
  it('creates isolated persistent partitions for multiple Instagram accounts and supports CRUD', async () => {
    const h = createTestHarness();
    const ig1 = h.manager.addAccount({ provider: 'instagram', label: 'IG @brand_a' });
    const ig2 = h.manager.addAccount({ provider: 'instagram', label: 'IG @brand_b' });

    expect(ig1.partition).toBe(`persist:social-instagram-${ig1.id}`);
    expect(ig2.partition).toBe(`persist:social-instagram-${ig2.id}`);
    expect(ig1.partition).not.toBe(ig2.partition);
    expect(ig1.sendMode).toBe('prefill_only');
    expect(ig1.banRiskConsent.accepted).toBe(false);

    const renamed = h.manager.renameAccount({ accountId: ig1.id, label: 'IG Brand Alpha' });
    expect(renamed?.label).toBe('IG Brand Alpha');

    expect(h.manager.reloadAccount(ig1.id)).toBe(true);
    expect(h.viewsByPartition.get(ig1.partition)?.reloadSpy).toHaveBeenCalledTimes(1);

    await h.manager.removeAccount(ig2.id, true);
    expect(h.clearedPartitions).toContain(ig2.partition);
    expect(h.manager.getState().accounts).toHaveLength(1);
  });

  it('grants notifications permission ONLY for allowlisted provider origins and denies all others', () => {
    const h = createTestHarness();
    const wa = h.manager.addAccount({ provider: 'whatsapp', label: 'Personal WA' });
    const reqHandler = h.permissionRequestHandlers.get(wa.partition)!;
    const checkHandler = h.permissionCheckHandlers.get(wa.partition)!;

    const cbAllowed = vi.fn();
    reqHandler({}, 'notifications', cbAllowed, { requestingUrl: 'https://web.whatsapp.com/' });
    expect(cbAllowed).toHaveBeenCalledWith(true);

    const cbEvil = vi.fn();
    reqHandler({}, 'notifications', cbEvil, { requestingUrl: 'https://evil.example.com/' });
    expect(cbEvil).toHaveBeenCalledWith(false);

    const cbGeo = vi.fn();
    reqHandler({}, 'geolocation', cbGeo, { requestingUrl: 'https://web.whatsapp.com/' });
    expect(cbGeo).toHaveBeenCalledWith(false);

    expect(checkHandler({}, 'notifications', 'https://web.whatsapp.com/')).toBe(true);
    expect(checkHandler({}, 'notifications', 'https://www.instagram.com/')).toBe(false);
  });

  it('captures, truncates (<=280), deduplicates notifications, and respects mute & global pause', async () => {
    const h = createTestHarness();
    const wa = h.manager.addAccount({ provider: 'whatsapp', label: 'Personal WA' });
    const wcId = h.viewsByPartition.get(wa.partition)!.view.webContents.id;

    const longBody = 'Important message '.repeat(30);
    const res1 = await h.manager.handlePartitionNotificationByWebContentsId(
      wcId,
      {
        title: 'Mom',
        body: longBody,
        tag: 'chat-mom-1',
        timestamp: 100_000,
        url: 'https://web.whatsapp.com/',
      },
      100_000
    );
    expect(res1.accepted).toBe(true);
    expect(h.inboxSink.events).toHaveLength(1);
    expect(h.inboxSink.events[0].body.length).toBeLessThanOrEqual(MAX_SOCIAL_SNIPPET_LENGTH);
    expect(h.nativeNotifier).toHaveBeenCalledTimes(1);

    // Duplicate within 30s bucket is deduplicated
    const resDup = await h.manager.handlePartitionNotificationByWebContentsId(
      wcId,
      {
        title: 'Mom',
        body: longBody,
        tag: 'chat-mom-1',
        timestamp: 105_000,
        url: 'https://web.whatsapp.com/',
      },
      105_000
    );
    expect(resDup).toEqual({ accepted: false, reason: 'duplicate' });
    expect(h.inboxSink.events).toHaveLength(1);

    // Muted account drops notifications
    h.manager.setAccountMuted({ accountId: wa.id, muted: true });
    const resMuted = await h.manager.handlePartitionNotificationByWebContentsId(
      wcId,
      { title: 'Alex', body: 'Hello', timestamp: 200_000, url: 'https://web.whatsapp.com/' },
      200_000
    );
    expect(resMuted).toEqual({ accepted: false, reason: 'account_muted' });

    // Global pause drops notifications
    h.manager.setAccountMuted({ accountId: wa.id, muted: false });
    h.manager.updateSettings({ globalPaused: true });
    const resPaused = await h.manager.handlePartitionNotificationByWebContentsId(
      wcId,
      { title: 'Alex', body: 'Hello', timestamp: 300_000, url: 'https://web.whatsapp.com/' },
      300_000
    );
    expect(resPaused).toEqual({ accepted: false, reason: 'global_paused' });
  });

  it('reads unread badge count from page-title-updated fallback', async () => {
    const h = createTestHarness();
    const wa = h.manager.addAccount({ provider: 'whatsapp', label: 'Personal WA' });
    const harness = h.viewsByPartition.get(wa.partition)!;

    harness.emit('page-title-updated', {}, '(4) WhatsApp');
    await Promise.resolve();
    await Promise.resolve();

    expect(h.manager.getState().accounts[0].unreadCount).toBe(4);
    expect(h.inboxSink.badgeUpdates).toHaveLength(1);
    expect(h.inboxSink.badgeUpdates[0].unreadCount).toBe(4);
  });

  it('prefills draft safely without sending and rejects disallowed target URLs', async () => {
    const h = createTestHarness();
    const ig = h.manager.addAccount({ provider: 'instagram', label: 'IG Main' });

    const okRes = await h.manager.prefillDraft({
      accountId: ig.id,
      targetUrl: 'https://www.instagram.com/direct/t/12345/',
      draftText: 'Thanks! Will reply shortly.',
    });
    expect(okRes).toMatchObject({ ok: true, mode: 'prefill_only', navigated: true, prefilled: true });

    const badOrigin = await h.manager.prefillDraft({
      accountId: ig.id,
      targetUrl: 'https://phishing.example.com/direct',
      draftText: 'Hello',
    });
    expect(badOrigin).toMatchObject({ ok: false, reason: 'disallowed_target_origin' });
  });
});

describe('SocialBrowserManager — Option 3 guardrails (consent, recipient verify, rate limit, loop cap, kill switch, auto-trip)', () => {
  it('enforces one-time ban-risk consent gating before unlocking sending', async () => {
    const h = createTestHarness();
    const wa = h.manager.addAccount({ provider: 'whatsapp', label: 'Personal WA' });

    // Attempting to enable approved_send without consent fails
    const deniedPolicy = await h.manager.updateAccountSendPolicy({
      accountId: wa.id,
      sendMode: 'approved_send',
    });
    expect(deniedPolicy).toEqual({ ok: false, error: 'ban_risk_consent_required' });

    // Attempting approved send without consent is blocked and audited
    const blockedSend = await h.manager.executeApprovedSend({
      accountId: wa.id,
      approvalId: 'appr_1',
      intendedRecipient: 'Alice',
      text: 'On my way',
    });
    expect(blockedSend).toMatchObject({ ok: false, status: 'blocked', reason: 'ban_risk_consent_required' });
    expect(h.triageStore.auditEntries[0].eventType).toBe('send_failed');

    // Recording consent unlocks approved_send; revoking reverts to prefill_only
    await h.manager.recordBanRiskConsent({ accountId: wa.id, accepted: true });
    const okPolicy = await h.manager.updateAccountSendPolicy({
      accountId: wa.id,
      sendMode: 'approved_send',
    });
    expect(okPolicy.ok).toBe(true);
    expect(okPolicy.account?.sendMode).toBe('approved_send');

    await h.manager.recordBanRiskConsent({ accountId: wa.id, accepted: false });
    expect(h.manager.getState().accounts[0].sendMode).toBe('prefill_only');
  });

  it('aborts immediately on recipient mismatch without typing or clicking Send', async () => {
    const h = createTestHarness();
    const wa = h.manager.addAccount({ provider: 'whatsapp', label: 'Personal WA' });
    await h.manager.recordBanRiskConsent({ accountId: wa.id, accepted: true });
    await h.manager.updateAccountSendPolicy({ accountId: wa.id, sendMode: 'approved_send' });

    const harness = h.viewsByPartition.get(wa.partition)!;
    harness.setExecuteResult((code) => {
      if (code.includes('headerSelectors')) {
        return {
          url: 'https://web.whatsapp.com/',
          pageTitle: 'WhatsApp',
          headerTitle: 'Bob (Wrong Chat)',
          composerFound: true,
          bodySample: 'Chat with Bob',
        };
      }
      return { sent: true };
    });

    const res = await h.manager.executeApprovedSend({
      accountId: wa.id,
      approvalId: 'appr_2',
      intendedRecipient: 'Alice',
      text: 'Private note for Alice',
    });

    expect(res).toMatchObject({
      ok: false,
      status: 'aborted',
      reason: 'recipient_mismatch',
      matchedRecipientTitle: 'Bob (Wrong Chat)',
    });
    // Only the inspection script ran — send script was NEVER executed, and zero quota slots were burned
    expect(harness.executeSpy).toHaveBeenCalledTimes(1);
    expect(h.triageStore.rateLimits.size).toBe(0);
    expect(h.triageStore.auditEntries[0]).toMatchObject({
      eventType: 'send_failed',
      reason: 'recipient_mismatch',
    });
  });

  it('enforces persistent rate limits (1 auto-reply/contact/24h and 10 sends/account/hour)', async () => {
    const h = createTestHarness();
    const wa = h.manager.addAccount({ provider: 'whatsapp', label: 'Personal WA' });
    await h.manager.recordBanRiskConsent({ accountId: wa.id, accepted: true });
    await h.manager.updateAccountSendPolicy({
      accountId: wa.id,
      sendMode: 'approved_and_auto_stock',
      autoStockReply: {
        enabled: true,
        template: "Thanks, I'll get back to you soon.",
        allowedClasses: ['noise', 'low_value'],
      },
    });

    const harness = h.viewsByPartition.get(wa.partition)!;
    let activeRecipient = 'Alice';
    harness.setExecuteResult((code) => {
      if (code.includes('headerSelectors')) {
        return {
          url: 'https://web.whatsapp.com/',
          pageTitle: 'WhatsApp',
          headerTitle: activeRecipient,
          composerFound: true,
          bodySample: 'Active chat',
        };
      }
      return { sent: true };
    });

    const baseTime = 1_700_000_000_000;

    // 1st auto-reply to Alice succeeds
    const firstAuto = await h.manager.tryAutoStockReply(
      {
        accountId: wa.id,
        contactId: 'alice',
        senderName: 'Alice',
        triageClass: 'low_value',
        titleText: 'Alice',
        bodyText: 'Cool meme!',
        isGroupChat: false,
        isKnownOrSavedContact: true,
        isAutoReplyMessage: false,
      },
      baseTime
    );
    expect(firstAuto).toMatchObject({ ok: true, mode: 'auto_stock_reply', status: 'sent' });

    // 2nd auto-reply to Alice within 24h is blocked by contact_24h_limit
    const secondAutoSameContact = await h.manager.tryAutoStockReply(
      {
        accountId: wa.id,
        contactId: 'alice',
        senderName: 'Alice',
        triageClass: 'noise',
        titleText: 'Alice',
        bodyText: 'Another meme',
        isGroupChat: false,
        isKnownOrSavedContact: true,
        isAutoReplyMessage: false,
      },
      baseTime + 60_000
    );
    expect(secondAutoSameContact).toMatchObject({
      ok: false,
      status: 'blocked',
      reason: 'contact_24h_limit',
    });

    // Exhaust remaining 9 hourly account sends (total 10 in hour) across approved sends
    for (let i = 2; i <= 10; i++) {
      activeRecipient = `Contact ${i}`;
      const res = await h.manager.executeApprovedSend(
        {
          accountId: wa.id,
          approvalId: `appr_${i}`,
          intendedRecipient: activeRecipient,
          contactId: `c_${i}`,
          text: `Reply ${i}`,
        },
        baseTime + i * 1000
      );
      expect(res.ok).toBe(true);
    }

    // 11th send in the same hour is blocked by account_hourly_limit
    activeRecipient = 'Contact 11';
    const eleventh = await h.manager.executeApprovedSend(
      {
        accountId: wa.id,
        approvalId: 'appr_11',
        intendedRecipient: activeRecipient,
        contactId: 'c_11',
        text: 'Reply 11',
      },
      baseTime + 20_000
    );
    expect(eleventh).toMatchObject({
      ok: false,
      status: 'blocked',
      reason: 'account_hourly_limit',
    });
    expect(h.triageStore.auditEntries[0].eventType).toBe('rate_limited');
  });

  it('enforces loop cap, kill switches, auto-trip after 3 failures, and login/checkpoint halt', async () => {
    const h = createTestHarness();
    const ig = h.manager.addAccount({ provider: 'instagram', label: 'IG Personal' });
    await h.manager.recordBanRiskConsent({ accountId: ig.id, accepted: true });
    await h.manager.updateAccountSendPolicy({
      accountId: ig.id,
      sendMode: 'approved_and_auto_stock',
      autoStockReply: { enabled: true, template: "Thanks, I'll get back to you soon.", allowedClasses: ['low_value'] },
    });

    // Loop cap blocks auto-reply to an incoming auto-reply
    const loopRes = await h.manager.tryAutoStockReply({
      accountId: ig.id,
      contactId: 'sam',
      senderName: 'Sam',
      triageClass: 'low_value',
      titleText: 'Sam',
      bodyText: 'Out of office auto-reply',
      isGroupChat: false,
      isKnownOrSavedContact: true,
      isAutoReplyMessage: true,
    });
    expect(loopRes).toMatchObject({ ok: false, status: 'blocked' });

    // Global pause blocks sends
    h.manager.updateSettings({ globalPaused: true });
    const pausedRes = await h.manager.executeApprovedSend({
      accountId: ig.id,
      approvalId: 'appr_pause',
      intendedRecipient: 'Sam',
      text: 'Hi Sam',
    });
    expect(pausedRes).toMatchObject({ ok: false, status: 'blocked', reason: 'global_paused' });
    h.manager.updateSettings({ globalPaused: false });

    // Auto-trip after 3 consecutive send failures
    const harness = h.viewsByPartition.get(ig.partition)!;
    harness.setExecuteResult((code) => {
      if (code.includes('headerSelectors')) {
        return {
          url: 'https://www.instagram.com/direct/t/1/',
          pageTitle: 'Instagram',
          headerTitle: 'Sam',
          composerFound: true,
          bodySample: 'Chat with Sam',
        };
      }
      return { sent: false, reason: 'send_button_not_found' };
    });

    for (let attempt = 1; attempt <= 3; attempt++) {
      const failRes = await h.manager.executeApprovedSend({
        accountId: ig.id,
        approvalId: `appr_fail_${attempt}`,
        intendedRecipient: 'Sam',
        text: `Try ${attempt}`,
      });
      expect(failRes.ok).toBe(false);
      expect(failRes.autoTripped).toBe(attempt === 3);
    }

    expect(h.manager.getState().accounts[0].sendKillSwitch).toBe(true);

    // 4th attempt is immediately blocked by account_kill_switch_active
    const blockedAfterTrip = await h.manager.executeApprovedSend({
      accountId: ig.id,
      approvalId: 'appr_fail_4',
      intendedRecipient: 'Sam',
      text: 'Try 4',
    });
    expect(blockedAfterTrip).toMatchObject({
      ok: false,
      status: 'blocked',
      reason: 'account_kill_switch_active',
    });

    // Reset kill switch, then verify login wall / checkpoint halts sending and notifies user
    await h.manager.setAccountSendKillSwitch({ accountId: ig.id, active: false });
    harness.setExecuteResult(() => ({
      url: 'https://www.instagram.com/challenge/',
      pageTitle: 'Challenge Required',
      headerTitle: '',
      composerFound: false,
      bodySample: 'Confirm it is you — security check',
    }));

    const challengeRes = await h.manager.executeApprovedSend({
      accountId: ig.id,
      approvalId: 'appr_challenge',
      intendedRecipient: 'Sam',
      text: 'Hello',
    });
    expect(challengeRes).toMatchObject({
      ok: false,
      status: 'aborted',
      reason: 'checkpoint_challenge',
      autoTripped: true,
    });
    expect(h.challengeHook).toHaveBeenCalledTimes(1);
    expect(h.manager.getState().accounts[0].sendKillSwitch).toBe(true);
  });

  it('rejects spoofed payload.url using authoritative WebContents.getURL() and identifies partition WebContents', async () => {
    const h = createTestHarness();
    const wa = h.manager.addAccount({ provider: 'whatsapp', label: 'Personal WA' });
    const harness = h.viewsByPartition.get(wa.partition)!;
    const wcId = harness.view.webContents.id;

    expect(h.manager.isPartitionWebContents(wcId)).toBe(true);
    expect(h.manager.isPartitionWebContents(999999)).toBe(false);

    // Simulate tab navigating to an untrusted HTTPS domain while page attempts to spoof payload.url
    await harness.view.webContents.loadURL('https://evil.example.com/phish');

    const spoofed = await h.manager.handlePartitionNotificationByWebContentsId(
      wcId,
      {
        title: 'Fake Bank',
        body: 'Spoofed alert',
        timestamp: 500_000,
        url: 'https://web.whatsapp.com/',
      },
      500_000
    );

    expect(spoofed).toEqual({ accepted: false, reason: 'disallowed_origin' });
    expect(h.inboxSink.events).toHaveLength(0);
  });

  it('aborts when active conversation header is empty (never falls back to pageTitle) and blocks direct auto-stock bypass', async () => {
    const h = createTestHarness();
    const wa = h.manager.addAccount({ provider: 'whatsapp', label: 'Personal WA' });
    await h.manager.recordBanRiskConsent({ accountId: wa.id, accepted: true });
    await h.manager.updateAccountSendPolicy({ accountId: wa.id, sendMode: 'approved_send' });

    const harness = h.viewsByPartition.get(wa.partition)!;
    harness.setExecuteResult((code) => {
      if (code.includes('headerSelectors')) {
        return {
          url: 'https://web.whatsapp.com/',
          pageTitle: 'WhatsApp',
          headerTitle: '',
          composerFound: true,
          bodySample: 'Active chat',
        };
      }
      return { sent: true };
    });

    // Empty headerTitle must NOT fall back to pageTitle ("WhatsApp")
    const missingHeaderRes = await h.manager.executeApprovedSend({
      accountId: wa.id,
      approvalId: 'appr_missing_header',
      intendedRecipient: 'WhatsApp',
      text: 'Test message',
    });
    expect(missingHeaderRes).toMatchObject({
      ok: false,
      status: 'aborted',
      reason: 'recipient_mismatch',
    });
    expect(harness.executeSpy).toHaveBeenCalledTimes(1);

    // Passing isAutoStockReply: true while in approved_send (auto stock disabled) must be blocked & audited
    const bypassRes = await h.manager.executeApprovedSend({
      accountId: wa.id,
      approvalId: 'appr_bypass',
      intendedRecipient: 'Alice',
      text: 'Sneaky auto reply',
      isAutoStockReply: true,
    });
    expect(bypassRes).toMatchObject({
      ok: false,
      status: 'blocked',
      reason: 'auto_stock_reply_disabled',
    });
  });

  it('blocks all never-reply classes end-to-end in tryAutoStockReply and syncs kill switch on login wall halt', async () => {
    const h = createTestHarness();
    const syncConsentSpy = vi.fn(async () => {});
    h.triageStore.syncBrowserConsent = syncConsentSpy;
    const syncRuleSpy = vi.spyOn(h.triageStore, 'syncAutoStockPolicyRule');

    const wa = h.manager.addAccount({ provider: 'whatsapp', label: 'Personal WA' });
    await h.manager.recordBanRiskConsent({ accountId: wa.id, accepted: true });
    await h.manager.updateAccountSendPolicy({
      accountId: wa.id,
      sendMode: 'approved_and_auto_stock',
      autoStockReply: {
        enabled: true,
        template: "Thanks, I'll reply soon.",
        allowedClasses: ['noise', 'low_value'],
      },
    });
    syncConsentSpy.mockClear();
    syncRuleSpy.mockClear();

    const harness = h.viewsByPartition.get(wa.partition)!;

    const blockedCases = [
      {
        label: 'group chat',
        input: {
          accountId: wa.id,
          contactId: 'grp_1',
          senderName: 'Family Group',
          triageClass: 'low_value' as const,
          titleText: 'Family Group',
          bodyText: 'Good morning',
          isGroupChat: true,
          isKnownOrSavedContact: true,
          isAutoReplyMessage: false,
        },
      },
      {
        label: 'unknown sender',
        input: {
          accountId: wa.id,
          contactId: '+15551230000',
          senderName: '+15551230000',
          triageClass: 'low_value' as const,
          titleText: '+15551230000',
          bodyText: 'Hello',
          isGroupChat: false,
          isKnownOrSavedContact: false,
          isAutoReplyMessage: false,
        },
      },
      {
        label: 'OTP message',
        input: {
          accountId: wa.id,
          contactId: 'auth',
          senderName: 'Auth',
          triageClass: 'low_value' as const,
          titleText: 'Auth',
          bodyText: 'Your one-time verification code is 123456',
          isGroupChat: false,
          isKnownOrSavedContact: true,
          isAutoReplyMessage: false,
        },
      },
      {
        label: 'bank/payment message',
        input: {
          accountId: wa.id,
          contactId: 'bank',
          senderName: 'Bank Alert',
          triageClass: 'low_value' as const,
          titleText: 'Bank Alert',
          bodyText: 'Wire transfer invoice payment processed',
          isGroupChat: false,
          isKnownOrSavedContact: true,
          isAutoReplyMessage: false,
        },
      },
      {
        label: 'urgent triage class',
        input: {
          accountId: wa.id,
          contactId: 'alice',
          senderName: 'Alice',
          triageClass: 'urgent' as const,
          titleText: 'Alice',
          bodyText: 'Call me right now',
          isGroupChat: false,
          isKnownOrSavedContact: true,
          isAutoReplyMessage: false,
        },
      },
      {
        label: 'needs_reply triage class',
        input: {
          accountId: wa.id,
          contactId: 'alice',
          senderName: 'Alice',
          triageClass: 'needs_reply' as const,
          titleText: 'Alice',
          bodyText: 'Can we meet at 5pm?',
          isGroupChat: false,
          isKnownOrSavedContact: true,
          isAutoReplyMessage: false,
        },
      },
    ];

    for (const c of blockedCases) {
      const res = await h.manager.tryAutoStockReply(c.input);
      expect(res, c.label).toMatchObject({ ok: false, mode: 'auto_stock_reply', status: 'blocked' });
    }
    expect(harness.executeSpy).not.toHaveBeenCalled();

    // Login wall (QR scan / logged out) halts sending and syncs kill switch to triage store
    harness.setExecuteResult(() => ({
      url: 'https://web.whatsapp.com/',
      pageTitle: 'WhatsApp',
      headerTitle: '',
      composerFound: false,
      bodySample: 'Use WhatsApp on your computer. Link with phone number or scan the QR code',
    }));

    const loginWallRes = await h.manager.executeApprovedSend({
      accountId: wa.id,
      approvalId: 'appr_login_wall',
      intendedRecipient: 'Alice',
      text: 'Hello',
    });
    expect(loginWallRes).toMatchObject({
      ok: false,
      status: 'aborted',
      reason: 'login_wall',
      autoTripped: true,
    });
    expect(h.manager.getState().accounts[0].sendKillSwitch).toBe(true);
    expect(syncConsentSpy).toHaveBeenCalledTimes(1);
    expect(syncRuleSpy).toHaveBeenCalledTimes(1);
  });

  it('switches multiple account WebContentsViews between mainWindow and popoutWindow and preserves background capture on close', async () => {
    const h = createTestHarness();
    const wa = h.manager.addAccount({ provider: 'whatsapp', label: 'Personal WA' });
    const ig = h.manager.addAccount({ provider: 'instagram', label: 'Brand IG' });
    const waView = h.viewsByPartition.get(wa.partition)!;
    const igView = h.viewsByPartition.get(ig.partition)!;

    let popoutDestroyed = false;
    const popoutListeners = new Map<string, Array<() => void>>();
    const popoutAttached = new Set<unknown>();
    const popoutWindow = {
      id: 99,
      isDestroyed: () => popoutDestroyed,
      contentView: {
        addChildView: vi.fn((view: unknown) => {
          popoutAttached.add(view);
        }),
        removeChildView: vi.fn((view: unknown) => {
          popoutAttached.delete(view);
        }),
      },
      once: vi.fn((event: string, cb: () => void) => {
        const list = popoutListeners.get(event) ?? [];
        list.push(cb);
        popoutListeners.set(event, list);
      }),
    };

    // Initially attached to mainWindow
    expect(h.manager.getAttachedHostWindow(wa.id)).toBe(h.mainWindow);
    expect(h.manager.getAttachedHostWindow(ig.id)).toBe(h.mainWindow);

    // Switch host dynamically to popoutWindow
    h.manager.setVisible(true, popoutWindow);
    h.manager.setBounds({ x: 200, y: 40, width: 880, height: 640 }, popoutWindow);
    expect(h.manager.getActiveHostWindow()).toBe(popoutWindow);
    expect(h.manager.getAttachedHostWindow(wa.id)).toBe(popoutWindow);
    expect(h.manager.getAttachedHostWindow(ig.id)).toBe(popoutWindow);
    expect(popoutAttached.size).toBe(2);
    expect(h.removeChildViewSpy).toHaveBeenCalledTimes(2);

    // Popout window closes -> both views detach cleanly, partitions remain alive
    for (const cb of popoutListeners.get('close') ?? []) cb();
    popoutDestroyed = true;
    expect(popoutAttached.size).toBe(0);
    expect(h.manager.getActiveHostWindow()).toBeNull();
    expect(h.manager.getAttachedHostWindow(wa.id)).toBeNull();
    expect(h.manager.getAttachedHostWindow(ig.id)).toBeNull();
    expect(h.manager.getState().viewVisible).toBe(false);

    // Both background partitions still capture notifications & unread badge titles after popout close
    const waNotif = await h.manager.handlePartitionNotificationByWebContentsId(waView.view.webContents.id, {
      title: 'Mom',
      body: 'Call me when free',
      tag: null,
      timestamp: 1_700_000_100_000,
      url: 'https://web.whatsapp.com/',
    });
    expect(waNotif.accepted).toBe(true);

    igView.emit('page-title-updated', {}, '(4) Instagram');
    await new Promise((r) => setTimeout(r, 10));
    expect(h.manager.getState().accounts.find((a) => a.id === ig.id)?.unreadCount).toBe(4);
    expect(h.inboxSink.events).toHaveLength(1);
  });
});
