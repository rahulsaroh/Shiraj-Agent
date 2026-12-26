/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  DEFAULT_AUTO_STOCK_REPLY_CONFIG,
  DEFAULT_BAN_RISK_CONSENT,
  DEFAULT_REPLY_EXECUTION_POLICY,
  DEFAULT_SOCIAL_BROWSER_SETTINGS,
  type SocialAccount,
  type SocialBrowserStateSnapshot,
} from '@/common/socialBrowser';
import { SocialBrowserHub } from '@/renderer/pages/organization/socialBrowser';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? _key,
  }),
}));

// Stub ResizeObserver for JSDOM
class MockResizeObserver {
  public observe = vi.fn();
  public disconnect = vi.fn();
  public unobserve = vi.fn();
}

function makeAccount(overrides: Partial<SocialAccount> = {}): SocialAccount {
  return {
    id: 'acc_wa_1',
    provider: 'whatsapp',
    label: 'Personal WhatsApp',
    partition: 'persist:social-whatsapp-acc_wa_1',
    muted: false,
    enabled: true,
    unreadCount: 3,
    lastUrl: 'https://web.whatsapp.com/',
    lastTitle: '(3) WhatsApp',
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

describe('SocialBrowserHub DOM', () => {
  beforeEach(() => {
    (globalThis as unknown as { ResizeObserver: typeof MockResizeObserver }).ResizeObserver = MockResizeObserver;
  });

  it('renders accounts, global pause toggle, and consent-gated send policy modal', async () => {
    const account = makeAccount();
    const snapshot: SocialBrowserStateSnapshot = {
      accounts: [account],
      activeAccountId: account.id,
      settings: { ...DEFAULT_SOCIAL_BROWSER_SETTINGS },
      recentEvents: [],
      auditLog: [],
      viewVisible: true,
      replyPolicy: { ...DEFAULT_REPLY_EXECUTION_POLICY },
    };

    const updateSettingsMock = vi.fn(async (patch) => ({
      ok: true,
      data: { ...snapshot.settings, ...patch },
    }));
    const recordConsentMock = vi.fn(async () => ({
      ok: true,
      data: {
        ...account,
        banRiskConsent: { accepted: true, acceptedAt: Date.now(), version: '2026-12-v1' },
      },
    }));
    const updatePolicyMock = vi.fn(async () => ({ ok: true, data: account }));

    window.electronAPI = {
      ...window.electronAPI,
      socialBrowserGetState: vi.fn(async () => ({ ok: true, data: snapshot })),
      socialBrowserUpdateSettings: updateSettingsMock,
      socialBrowserSetBounds: vi.fn(async () => ({ ok: true, data: true })),
      socialBrowserSetVisible: vi.fn(async () => ({ ok: true, data: true })),
      socialBrowserRecordConsent: recordConsentMock,
      socialBrowserUpdateSendPolicy: updatePolicyMock,
      onSocialBrowserStateChanged: vi.fn(() => () => {}),
      onSocialBrowserNotificationCaptured: vi.fn(() => () => {}),
      onSocialBrowserChallengeDetected: vi.fn(() => () => {}),
    };

    render(<SocialBrowserHub />);

    await waitFor(() => {
      expect(screen.getByTestId('social-account-item-acc_wa_1')).toBeTruthy();
    });

    // Global Pause toggle triggers IPC updateSettings
    fireEvent.click(screen.getByTestId('social-global-pause-btn'));
    await waitFor(() => {
      expect(updateSettingsMock).toHaveBeenCalledWith({ globalPaused: true });
    });

    // Open Send Policy & Ban-Risk Consent modal
    fireEvent.click(screen.getByTestId('social-policy-btn-acc_wa_1'));
    await waitFor(() => {
      expect(screen.getByTestId('social-send-policy-modal')).toBeTruthy();
    });

    // Consent checkbox must be present for unconsented account
    expect(screen.getByTestId('social-consent-checkbox')).toBeTruthy();
  });

  it('hides Approved Send button in prefill_only mode and reveals it when consented & approved_send', async () => {
    const prefillAccount = makeAccount({ sendMode: 'prefill_only' });
    const prefillSnapshot: SocialBrowserStateSnapshot = {
      accounts: [prefillAccount],
      activeAccountId: prefillAccount.id,
      settings: { ...DEFAULT_SOCIAL_BROWSER_SETTINGS },
      recentEvents: [
        {
          id: 'ev_1',
          provider: 'whatsapp',
          accountId: prefillAccount.id,
          title: 'Mom',
          body: 'Call me later',
          tag: null,
          timestamp: 1_700_000_000_000,
          url: 'https://web.whatsapp.com/',
          dedupKey: 'k1',
        },
      ],
      auditLog: [
        {
          id: 'aud_1',
          eventType: 'send_succeeded',
          accountId: prefillAccount.id,
          actor: 'user_approved',
          decision: 'sent',
          timestamp: 1_700_000_001_000,
        },
      ],
      viewVisible: true,
      replyPolicy: { ...DEFAULT_REPLY_EXECUTION_POLICY },
    };

    window.electronAPI = {
      ...window.electronAPI,
      socialBrowserGetState: vi.fn(async () => ({ ok: true, data: prefillSnapshot })),
      socialBrowserSetBounds: vi.fn(async () => ({ ok: true, data: true })),
      socialBrowserSetVisible: vi.fn(async () => ({ ok: true, data: true })),
      onSocialBrowserStateChanged: vi.fn(() => () => {}),
      onSocialBrowserNotificationCaptured: vi.fn(() => () => {}),
      onSocialBrowserChallengeDetected: vi.fn(() => () => {}),
    };

    const { unmount } = render(<SocialBrowserHub />);
    await waitFor(() => {
      expect(screen.getByTestId('social-account-item-acc_wa_1')).toBeTruthy();
    });

    fireEvent.click(screen.getByTestId('social-open-drawer-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('social-prefill-draft-btn')).toBeTruthy();
    });
    expect(screen.queryByTestId('social-approved-send-btn')).toBeNull();
    unmount();

    // Now render with a consented approved_send account
    const approvedAccount = makeAccount({
      sendMode: 'approved_send',
      banRiskConsent: { accepted: true, acceptedAt: 1_700_000_000_000, version: '2026-12-v1' },
    });
    window.electronAPI = {
      ...window.electronAPI,
      socialBrowserGetState: vi.fn(async () => ({
        ok: true,
        data: { ...prefillSnapshot, accounts: [approvedAccount] },
      })),
    };

    render(<SocialBrowserHub />);
    await waitFor(() => {
      expect(screen.getByTestId('social-account-item-acc_wa_1')).toBeTruthy();
    });

    fireEvent.click(screen.getByTestId('social-open-drawer-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('social-approved-send-btn')).toBeTruthy();
    });
  });

  it('provides accessible aria-labels on icon-only buttons and isolates clearSessionOnDelete per account row', async () => {
    const wa1 = makeAccount({ id: 'acc_wa_1', label: 'WA One' });
    const wa2 = makeAccount({ id: 'acc_wa_2', label: 'WA Two', partition: 'persist:social-whatsapp-acc_wa_2' });
    const snapshot: SocialBrowserStateSnapshot = {
      accounts: [wa1, wa2],
      activeAccountId: wa1.id,
      settings: { ...DEFAULT_SOCIAL_BROWSER_SETTINGS },
      recentEvents: [],
      auditLog: [],
      viewVisible: true,
      replyPolicy: { ...DEFAULT_REPLY_EXECUTION_POLICY },
    };

    const removeAccountMock = vi.fn(async () => ({ ok: true, data: true }));

    window.electronAPI = {
      ...window.electronAPI,
      socialBrowserGetState: vi.fn(async () => ({ ok: true, data: snapshot })),
      socialBrowserRemoveAccount: removeAccountMock,
      socialBrowserSetBounds: vi.fn(async () => ({ ok: true, data: true })),
      socialBrowserSetVisible: vi.fn(async () => ({ ok: true, data: true })),
      onSocialBrowserStateChanged: vi.fn(() => () => {}),
      onSocialBrowserNotificationCaptured: vi.fn(() => () => {}),
      onSocialBrowserChallengeDetected: vi.fn(() => () => {}),
    };

    render(<SocialBrowserHub />);
    await waitFor(() => {
      expect(screen.getByTestId('social-account-item-acc_wa_1')).toBeTruthy();
      expect(screen.getByTestId('social-account-item-acc_wa_2')).toBeTruthy();
    });

    // Icon-only buttons expose accessible aria-labels
    expect(screen.getAllByRole('button', { name: 'Reload' }).length).toBeGreaterThanOrEqual(3);
    expect(screen.getAllByRole('button', { name: 'Send Policy' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Mute capture' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Rename' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(2);

    // Open Popconfirm for row 1 and check "Also clear saved login session"
    fireEvent.click(screen.getByTestId('social-remove-btn-acc_wa_1'));
    await waitFor(() => {
      expect(screen.getByTestId('social-clear-session-checkbox-acc_wa_1')).toBeTruthy();
    });
    const cb1Input = screen
      .getByTestId('social-clear-session-checkbox-acc_wa_1')
      .querySelector('input[type="checkbox"]') as HTMLInputElement;
    fireEvent.click(cb1Input);
    expect(cb1Input.checked).toBe(true);

    // Open Popconfirm for row 2: its checkbox must start unchecked (per-row state)
    fireEvent.click(screen.getByTestId('social-remove-btn-acc_wa_2'));
    await waitFor(() => {
      expect(screen.getByTestId('social-clear-session-checkbox-acc_wa_2')).toBeTruthy();
    });
    const cb2Input = screen
      .getByTestId('social-clear-session-checkbox-acc_wa_2')
      .querySelector('input[type="checkbox"]') as HTMLInputElement;
    expect(cb2Input.checked).toBe(false);
  });

  it('triggers prefill feedback cleanly through Message.useMessage() in SafeDraftPrefillDrawer', async () => {
    const account = makeAccount();
    const snapshot: SocialBrowserStateSnapshot = {
      accounts: [account],
      activeAccountId: account.id,
      settings: { ...DEFAULT_SOCIAL_BROWSER_SETTINGS },
      recentEvents: [],
      auditLog: [],
      viewVisible: true,
      replyPolicy: { ...DEFAULT_REPLY_EXECUTION_POLICY },
    };

    const prefillMock = vi.fn(async () => ({
      ok: true,
      data: { ok: true, mode: 'prefill_only' as const, navigated: false, prefilled: true },
    }));

    window.electronAPI = {
      ...window.electronAPI,
      socialBrowserGetState: vi.fn(async () => ({ ok: true, data: snapshot })),
      socialBrowserPrefillDraft: prefillMock,
      socialBrowserSetBounds: vi.fn(async () => ({ ok: true, data: true })),
      socialBrowserSetVisible: vi.fn(async () => ({ ok: true, data: true })),
      onSocialBrowserStateChanged: vi.fn(() => () => {}),
      onSocialBrowserNotificationCaptured: vi.fn(() => () => {}),
      onSocialBrowserChallengeDetected: vi.fn(() => () => {}),
    };

    render(<SocialBrowserHub />);
    await waitFor(() => {
      expect(screen.getByTestId('social-account-item-acc_wa_1')).toBeTruthy();
    });

    fireEvent.click(screen.getByTestId('social-open-drawer-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('social-draft-textarea')).toBeTruthy();
    });

    fireEvent.change(screen.getByTestId('social-draft-textarea'), { target: { value: 'On my way!' } });
    fireEvent.click(screen.getByTestId('social-prefill-draft-btn'));

    await waitFor(() => {
      expect(prefillMock).toHaveBeenCalledWith({
        accountId: account.id,
        targetUrl: undefined,
        draftText: 'On my way!',
      });
    });
  });

  it('requests a server-issued approval record in triage_reply_outbox before executing an Approved Send', async () => {
    const account = makeAccount({
      sendMode: 'approved_send',
      banRiskConsent: { accepted: true, acceptedAt: 1_700_000_000_000, version: '2026-12-v1' },
    });
    const snapshot: SocialBrowserStateSnapshot = {
      accounts: [account],
      activeAccountId: account.id,
      settings: { ...DEFAULT_SOCIAL_BROWSER_SETTINGS },
      recentEvents: [],
      auditLog: [],
      viewVisible: true,
      replyPolicy: { ...DEFAULT_REPLY_EXECUTION_POLICY },
    };

    const createApprovalMock = vi.fn(async () => ({
      success: true as const,
      data: {
        outboxId: 'outbox_srv_99',
        approvalId: 'outbox_srv_99',
        previewBindingHash: 'hash_srv_99',
        status: 'approved' as const,
      },
    }));
    const executeSendMock = vi.fn(async () => ({
      ok: true,
      data: {
        ok: true,
        mode: 'approved_send' as const,
        status: 'sent' as const,
        navigated: false,
        matchedRecipientTitle: 'Alice',
      },
    }));

    window.electronAPI = {
      ...window.electronAPI,
      socialBrowserGetState: vi.fn(async () => ({ ok: true, data: snapshot })),
      socialBrowserExecuteApprovedSend: executeSendMock,
      socialBrowserSetBounds: vi.fn(async () => ({ ok: true, data: true })),
      socialBrowserSetVisible: vi.fn(async () => ({ ok: true, data: true })),
      triageCreateBrowserApproval: createApprovalMock,
      onSocialBrowserStateChanged: vi.fn(() => () => {}),
      onSocialBrowserNotificationCaptured: vi.fn(() => () => {}),
      onSocialBrowserChallengeDetected: vi.fn(() => () => {}),
    };

    render(<SocialBrowserHub />);
    await waitFor(() => {
      expect(screen.getByTestId('social-account-item-acc_wa_1')).toBeTruthy();
    });

    fireEvent.click(screen.getByTestId('social-open-drawer-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('social-approved-send-btn')).toBeTruthy();
    });

    fireEvent.change(screen.getByTestId('social-intended-recipient-input'), { target: { value: 'Alice' } });
    fireEvent.change(screen.getByTestId('social-draft-textarea'), { target: { value: 'See you soon!' } });
    fireEvent.click(screen.getByTestId('social-approved-send-btn'));

    await waitFor(() => {
      expect(createApprovalMock).toHaveBeenCalledWith({
        accountId: account.id,
        provider: 'whatsapp',
        intendedRecipient: 'Alice',
        text: 'See you soon!',
        approvedChannel: 'desktop_ui',
      });
      expect(executeSendMock).toHaveBeenCalledWith({
        accountId: account.id,
        approvalId: 'outbox_srv_99',
        outboxId: 'outbox_srv_99',
        intendedRecipient: 'Alice',
        targetUrl: undefined,
        text: 'See you soon!',
      });
    });
  });
});
