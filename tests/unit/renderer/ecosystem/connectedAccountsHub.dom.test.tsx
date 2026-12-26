/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EcoConnectedAccount } from '@/common/triage/types';
import { ConnectedAccountsHub } from '@renderer/pages/organization/ecosystem/connectors';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      const base = typeof opts?.defaultValue === 'string' ? opts.defaultValue : key;
      return base.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => String(opts?.[k] ?? ''));
    },
  }),
}));

const mockListConnectedAccounts = vi.fn();
const mockSyncConnectedAccount = vi.fn();
const mockSetConnectedAccountEnabled = vi.fn();
const mockRemoveConnectedAccount = vi.fn();
const mockConnectGoogleWorkspace = vi.fn();
const mockConnectOutlookAccount = vi.fn();
const mockConnectImapAccount = vi.fn();
const mockConnectInstagramAccount = vi.fn();
const mockConnectFacebookPageAccount = vi.fn();
const mockConnectHealthAccount = vi.fn();

vi.mock('@/common/adapter/ipcBridge', () => ({
  ecosystem: {
    listConnectedAccounts: (...args: unknown[]) => mockListConnectedAccounts(...args),
    syncConnectedAccount: (...args: unknown[]) => mockSyncConnectedAccount(...args),
    setConnectedAccountEnabled: (...args: unknown[]) => mockSetConnectedAccountEnabled(...args),
    removeConnectedAccount: (...args: unknown[]) => mockRemoveConnectedAccount(...args),
    connectGoogleWorkspace: (...args: unknown[]) => mockConnectGoogleWorkspace(...args),
    connectOutlookAccount: (...args: unknown[]) => mockConnectOutlookAccount(...args),
    connectImapAccount: (...args: unknown[]) => mockConnectImapAccount(...args),
    connectInstagramAccount: (...args: unknown[]) => mockConnectInstagramAccount(...args),
    connectFacebookPageAccount: (...args: unknown[]) => mockConnectFacebookPageAccount(...args),
    connectHealthAccount: (...args: unknown[]) => mockConnectHealthAccount(...args),
  },
}));

const SAMPLE_ACCOUNTS: EcoConnectedAccount[] = [
  {
    id: 'gmail:founder@gmail.com',
    domain: 'mail',
    channel: 'mail',
    provider: 'gmail',
    externalAccountId: 'founder@gmail.com',
    accountHandle: 'founder@gmail.com',
    displayName: 'Founder Gmail',
    ingestionMode: 'official_api',
    capabilities: ['read_notifications', 'read_messages'],
    autonomyMode: 'read_only',
    browserAutosendConsentAt: null,
    credentialVaultId: 'gmail:founder@gmail.com',
    connectorId: 'gmail:founder@gmail.com',
    pollIntervalMin: 15,
    syncCursor: 'hist-101',
    enabled: true,
    status: 'live',
    lastSyncedAt: Date.parse('2026-12-26T06:30:00Z'),
    lastError: null,
    createdAt: Date.parse('2026-12-20T00:00:00Z'),
    updatedAt: Date.parse('2026-12-26T06:30:00Z'),
  },
  {
    id: 'outlook:work@outlook.com',
    domain: 'mail',
    channel: 'mail',
    provider: 'outlook',
    externalAccountId: 'work@outlook.com',
    accountHandle: 'work@outlook.com',
    displayName: 'Work Outlook',
    ingestionMode: 'official_api',
    capabilities: ['read_notifications', 'read_messages'],
    autonomyMode: 'read_only',
    browserAutosendConsentAt: null,
    credentialVaultId: 'outlook:work@outlook.com',
    connectorId: 'outlook:work@outlook.com',
    pollIntervalMin: 15,
    syncCursor: null,
    enabled: true,
    status: 'auth_required',
    lastSyncedAt: Date.parse('2026-12-25T10:00:00Z'),
    lastError: 'OAuth refresh token expired (HTTP 401)',
    createdAt: Date.parse('2026-12-20T00:00:00Z'),
    updatedAt: Date.parse('2026-12-25T10:00:00Z'),
  },
  {
    id: 'instagram_business:178414001',
    domain: 'social',
    channel: 'instagram',
    provider: 'instagram_business',
    externalAccountId: '178414001',
    accountHandle: '@studio_ig',
    displayName: 'Studio Instagram',
    ingestionMode: 'official_api',
    capabilities: ['read_notifications', 'read_messages'],
    autonomyMode: 'read_only',
    browserAutosendConsentAt: null,
    credentialVaultId: 'instagram:178414001',
    connectorId: 'instagram:178414001',
    pollIntervalMin: 15,
    syncCursor: null,
    enabled: true,
    status: 'live',
    lastSyncedAt: Date.parse('2026-12-26T06:00:00Z'),
    lastError: null,
    createdAt: Date.parse('2026-12-20T00:00:00Z'),
    updatedAt: Date.parse('2026-12-26T06:00:00Z'),
  },
  {
    id: 'facebook_page:998877',
    domain: 'social',
    channel: 'facebook',
    provider: 'facebook_page',
    externalAccountId: '998877',
    accountHandle: 'Studio Page',
    displayName: 'Studio FB Page',
    ingestionMode: 'official_api',
    capabilities: ['read_notifications', 'read_messages'],
    autonomyMode: 'read_only',
    browserAutosendConsentAt: null,
    credentialVaultId: 'facebook_page:998877',
    connectorId: 'facebook_page:998877',
    pollIntervalMin: 15,
    syncCursor: null,
    enabled: true,
    status: 'live',
    lastSyncedAt: Date.parse('2026-12-26T06:05:00Z'),
    lastError: null,
    createdAt: Date.parse('2026-12-20T00:00:00Z'),
    updatedAt: Date.parse('2026-12-26T06:05:00Z'),
  },
  {
    id: 'whatsapp_web:personal',
    domain: 'messaging',
    channel: 'whatsapp',
    provider: 'whatsapp_web',
    externalAccountId: 'personal',
    accountHandle: 'Personal WhatsApp',
    displayName: 'Personal WhatsApp Web',
    ingestionMode: 'web_notification_mirror',
    capabilities: ['read_notifications', 'read_messages'],
    autonomyMode: 'read_only',
    browserAutosendConsentAt: null,
    credentialVaultId: null,
    connectorId: 'whatsapp_web:personal',
    pollIntervalMin: 15,
    syncCursor: null,
    enabled: true,
    status: 'live',
    lastSyncedAt: Date.parse('2026-12-26T06:20:00Z'),
    lastError: null,
    createdAt: Date.parse('2026-12-20T00:00:00Z'),
    updatedAt: Date.parse('2026-12-26T06:20:00Z'),
  },
  {
    id: 'health_connect:pixel-9',
    domain: 'health',
    channel: 'health',
    provider: 'health_connect',
    externalAccountId: 'pixel-9',
    accountHandle: 'Pixel 9 Health Connect',
    displayName: 'Android Health Connect',
    ingestionMode: 'companion_push',
    capabilities: ['read_health'],
    autonomyMode: 'read_only',
    browserAutosendConsentAt: null,
    credentialVaultId: null,
    connectorId: 'health_connect:pixel-9',
    pollIntervalMin: 30,
    syncCursor: null,
    enabled: true,
    status: 'live',
    lastSyncedAt: null,
    lastError: null,
    createdAt: Date.parse('2026-12-20T00:00:00Z'),
    updatedAt: Date.parse('2026-12-20T00:00:00Z'),
  },
];

describe('ConnectedAccountsHub DOM tests (Track B Phase 5a)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListConnectedAccounts.mockResolvedValue({ success: true, data: SAMPLE_ACCOUNTS });
    mockSyncConnectedAccount.mockResolvedValue({
      success: true,
      data: {
        accountId: 'gmail:founder@gmail.com',
        ingestedCount: 4,
        dedupedCount: 1,
        sourceStatus: 'live',
        lastError: null,
      },
    });
    mockSetConnectedAccountEnabled.mockImplementation((accountId: string, enabled: boolean) => {
      const target = SAMPLE_ACCOUNTS.find((a) => a.id === accountId);
      return Promise.resolve({ success: true, data: target ? { ...target, enabled } : null });
    });
    mockRemoveConnectedAccount.mockResolvedValue({ success: true, data: { removed: true } });
    mockConnectOutlookAccount.mockResolvedValue({
      success: true,
      data: { ...SAMPLE_ACCOUNTS[1], status: 'live', lastError: null },
    });
    mockConnectImapAccount.mockResolvedValue({
      success: true,
      data: {
        ...SAMPLE_ACCOUNTS[0],
        id: 'imap:alerts@custom.dev',
        provider: 'imap',
        ingestionMode: 'imap',
        accountHandle: 'alerts@custom.dev',
        displayName: 'Custom IMAP',
      },
    });
  });

  it('lists Gmail, Outlook, Instagram, Facebook Page, Health Connect, and Social Browser mirror accounts with status, read-only badge, and lastError', async () => {
    render(<ConnectedAccountsHub />);

    await waitFor(() => {
      expect(screen.getByText('Founder Gmail')).toBeTruthy();
    });

    expect(screen.getByText('Work Outlook')).toBeTruthy();
    expect(screen.getByText('Studio Instagram')).toBeTruthy();
    expect(screen.getByText('Studio FB Page')).toBeTruthy();
    expect(screen.getByText('Personal WhatsApp Web')).toBeTruthy();
    expect(screen.getByText('Android Health Connect')).toBeTruthy();

    // Read-only badge, expired auth error & re-auth button on Outlook
    expect(screen.getByTestId('account-readonly-gmail:founder@gmail.com')).toBeTruthy();
    expect(screen.getByTestId('account-error-outlook:work@outlook.com').textContent).toContain(
      'OAuth refresh token expired'
    );
    expect(screen.getByTestId('accounts-reauth-count-badge').textContent).toContain('1 need re-auth');
    expect(screen.getByTestId('account-reauth-outlook:work@outlook.com')).toBeTruthy();

    // Push/mirror accounts disable manual Sync now button cleanly
    const whatsappSyncBtn = screen.getByTestId('account-sync-whatsapp_web:personal') as HTMLButtonElement;
    expect(whatsappSyncBtn.disabled).toBe(true);
  });

  it('supports Sync Now, Enable/Disable toggle, and Re-authenticate actions', async () => {
    render(<ConnectedAccountsHub />);

    await waitFor(() => {
      expect(screen.getByTestId('account-sync-gmail:founder@gmail.com')).toBeTruthy();
    });

    // Trigger Sync Now on Gmail
    fireEvent.click(screen.getByTestId('account-sync-gmail:founder@gmail.com'));
    await waitFor(() => {
      expect(mockSyncConnectedAccount).toHaveBeenCalledWith('gmail:founder@gmail.com');
    });

    // Trigger Enable/Disable Switch on Gmail
    const toggle = screen.getByLabelText('Enable or disable Founder Gmail');
    fireEvent.click(toggle);
    await waitFor(() => {
      expect(mockSetConnectedAccountEnabled).toHaveBeenCalledWith('gmail:founder@gmail.com', false);
    });

    // Trigger Re-authenticate on expired Outlook account
    fireEvent.click(screen.getByTestId('account-reauth-outlook:work@outlook.com'));
    await waitFor(() => {
      expect(mockConnectOutlookAccount).toHaveBeenCalledWith({ displayName: 'Work Outlook' });
    });
  });

  it('filters to Social Browser web_notification_mirror accounts and opens IMAP connect form with vault submission', async () => {
    const onOpenSocialBrowser = vi.fn();
    mockListConnectedAccounts.mockResolvedValue({ success: true, data: [] });

    render(<ConnectedAccountsHub onOpenSocialBrowser={onOpenSocialBrowser} />);

    await waitFor(() => {
      expect(screen.getByText('IMAP')).toBeTruthy();
    });

    // Click quick-add IMAP button from empty state
    fireEvent.click(screen.getByText('IMAP'));
    await waitFor(() => {
      expect(screen.getByTestId('imap-account-form')).toBeTruthy();
    });

    fireEvent.change(screen.getByLabelText('IMAP email address'), { target: { value: 'alerts@custom.dev' } });
    fireEvent.change(screen.getByLabelText('IMAP host'), { target: { value: 'imap.custom.dev' } });
    fireEvent.change(screen.getByLabelText('IMAP username'), { target: { value: 'alerts@custom.dev' } });
    fireEvent.change(screen.getByLabelText('IMAP app password'), { target: { value: 'secret-pass-123' } });

    fireEvent.click(screen.getByTestId('imap-submit-btn'));
    await waitFor(() => {
      expect(mockConnectImapAccount).toHaveBeenCalledWith({
        email: 'alerts@custom.dev',
        displayName: 'alerts@custom.dev',
        host: 'imap.custom.dev',
        port: 993,
        username: 'alerts@custom.dev',
        password: 'secret-pass-123',
        mailbox: 'INBOX',
        secure: true,
      });
    });

    // Header Social Browser button delegates cleanly
    fireEvent.click(screen.getByTestId('accounts-open-social-browser-btn'));
    expect(onOpenSocialBrowser).toHaveBeenCalledTimes(1);
  });

  it('links web_notification_mirror cards directly to Social Browser and confirms account removal', async () => {
    const onOpenSocialBrowser = vi.fn();

    render(<ConnectedAccountsHub onOpenSocialBrowser={onOpenSocialBrowser} />);

    await waitFor(() => {
      expect(screen.getByTestId('account-open-social-browser-whatsapp_web:personal')).toBeTruthy();
    });

    // Live web_notification_mirror card links directly to Social Browser (not API edit form)
    fireEvent.click(screen.getByTestId('account-open-social-browser-whatsapp_web:personal'));
    expect(onOpenSocialBrowser).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('add-connected-account-modal')).toBeNull();

    // Remove account Popconfirm deletes the account via IPC
    fireEvent.click(screen.getByTestId('account-remove-gmail:founder@gmail.com'));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Remove' })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(mockRemoveConnectedAccount).toHaveBeenCalledWith('gmail:founder@gmail.com');
    });
  });

  it('scrubs IMAP app password immediately even when connectImapAccount rejects', async () => {
    mockListConnectedAccounts.mockResolvedValue({ success: true, data: [] });
    mockConnectImapAccount.mockRejectedValueOnce(new Error('Invalid IMAP credentials'));

    render(<ConnectedAccountsHub />);
    await waitFor(() => {
      expect(screen.getByText('IMAP')).toBeTruthy();
    });

    fireEvent.click(screen.getByText('IMAP'));
    await waitFor(() => {
      expect(screen.getByTestId('imap-account-form')).toBeTruthy();
    });

    fireEvent.change(screen.getByLabelText('IMAP email address'), { target: { value: 'alerts@custom.dev' } });
    fireEvent.change(screen.getByLabelText('IMAP host'), { target: { value: 'imap.custom.dev' } });
    fireEvent.change(screen.getByLabelText('IMAP username'), { target: { value: 'alerts@custom.dev' } });
    const pwInput = screen.getByLabelText('IMAP app password') as HTMLInputElement;
    fireEvent.change(pwInput, { target: { value: 'top-secret-password' } });
    expect(pwInput.value).toBe('top-secret-password');

    fireEvent.click(screen.getByTestId('imap-submit-btn'));
    await waitFor(() => {
      expect(screen.getByText('Invalid IMAP credentials')).toBeTruthy();
    });
    // Password must be scrubbed from the form even after an error/rejection
    expect((screen.getByLabelText('IMAP app password') as HTMLInputElement).value).toBe('');
  });
});
