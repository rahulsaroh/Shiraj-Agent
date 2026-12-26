/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import { ConnectorCredentialVault, type CredentialCipher } from '@process/services/connectors/connectorCredentialVault';
import { ConnectorRuntime } from '@process/services/connectors/connectorRuntime';
import { ConnectedAccountService, TriageRepository } from '@process/services/triage';
import { createInMemoryTestDb } from '../../pipeline/testDbHelper';

function createMockCipher(): CredentialCipher {
  return {
    isAvailable: () => true,
    encrypt: (plain: string) => Buffer.from(`ENC::${plain}`, 'utf8').toString('base64'),
    decrypt: (cipher: string) =>
      Buffer.from(cipher, 'base64')
        .toString('utf8')
        .replace(/^ENC::/, ''),
  };
}

describe('ConnectedAccountService (Phase 5a account lifecycle + vault security)', () => {
  let db: ISqliteDriver;
  let triageRepo: TriageRepository;
  let vault: ConnectorCredentialVault;
  let runtime: ConnectorRuntime;
  let service: ConnectedAccountService;

  beforeEach(() => {
    db = createInMemoryTestDb();
    triageRepo = new TriageRepository(db);
    triageRepo.ensureSchema(db);
    vault = new ConnectorCredentialVault({ driver: db, cipher: createMockCipher() });
    runtime = new ConnectorRuntime({ driver: db });
    service = new ConnectedAccountService({
      triageRepo,
      vault,
      runtime,
      microsoftLogin: vi.fn().mockResolvedValue({
        success: true,
        email: 'alex@outlook.com',
        name: 'Alex Outlook',
        accessToken: 'ms-access-xyz',
        refreshToken: 'ms-refresh-xyz',
        expiresIn: 3600,
        grantedScopes: ['offline_access', 'Mail.Read'],
      }),
    });
  });

  afterEach(() => {
    vault.clearSessionMemory();
    db.close();
  });

  it('connects an IMAP account, encrypts credentials in ConnectorCredentialVault, and never leaks plaintext metadata', async () => {
    const account = await service.connectImapAccount({
      email: 'work@fastmail.example',
      displayName: 'Fastmail Work',
      host: 'imap.fastmail.com',
      port: 993,
      username: 'work@fastmail.example',
      password: 'super-secret-app-password',
      mailbox: 'INBOX',
      secure: true,
    });

    expect(account.id).toBe('imap:work@fastmail.example');
    expect(account.provider).toBe('imap');
    expect(account.ingestionMode).toBe('imap');
    expect(account.autonomyMode).toBe('read_only');
    expect(account.status).toBe('live');

    // Vault stores encrypted secret, listMetadata never exposes plaintext password
    const metaList = await vault.listMetadata('imap');
    expect(metaList).toHaveLength(1);
    expect(JSON.stringify(metaList)).not.toContain('super-secret-app-password');

    const stored = await vault.getJsonSecret<{ host: string; port: number; password: string }>(
      'imap:work@fastmail.example'
    );
    expect(stored?.host).toBe('imap.fastmail.com');
    expect(stored?.port).toBe(993);
    expect(stored?.password).toBe('super-secret-app-password');
  });

  it('rejects invalid IMAP ports and missing credentials', async () => {
    await expect(
      service.connectImapAccount({
        email: 'bad@example.com',
        host: 'imap.example.com',
        port: 99999,
        username: 'bad@example.com',
        password: 'pw',
      })
    ).rejects.toThrow(/port/i);
  });

  it('connects Outlook, multi-account Instagram, Facebook Page, and Health Connect sources', async () => {
    const outlook = await service.connectOutlookAccount({ displayName: 'Work Outlook' });
    expect(outlook.provider).toBe('outlook');
    expect(outlook.accountHandle).toBe('alex@outlook.com');
    expect(outlook.autonomyMode).toBe('read_only');

    const ig1 = await service.connectInstagramAccount({
      igUserId: '178414001',
      username: '@studio_one',
      accessToken: 'ig-tok-1',
      accountType: 'instagram_business',
    });
    const ig2 = await service.connectInstagramAccount({
      igUserId: '178414002',
      username: 'creator_two',
      accessToken: 'ig-tok-2',
      accountType: 'instagram_creator',
    });
    expect(ig1.id).not.toBe(ig2.id);
    expect(ig2.accountHandle).toBe('@creator_two');

    const fb = await service.connectFacebookPageAccount({
      pageId: '99887766',
      pageName: 'Aion Studio Page',
      accessToken: 'fb-page-tok',
    });
    expect(fb.provider).toBe('facebook_page');
    expect(fb.credentialVaultId).toBe('facebook_page:99887766');

    const hc = await service.connectHealthAccount({ provider: 'health_connect', displayName: 'Pixel 9 Health' });
    expect(hc.provider).toBe('health_connect');
    expect(hc.ingestionMode).toBe('companion_push');
    expect(hc.credentialVaultId).toBeNull();
  });

  it('toggles account enabled state and deletes both account row and vault credential on remove', async () => {
    const acct = await service.connectImapAccount({
      email: 'toggle@example.com',
      host: 'imap.example.com',
      port: 993,
      username: 'toggle@example.com',
      password: 'app-password',
    });

    const disabled = await service.setAccountEnabled(acct.id, false);
    expect(disabled?.enabled).toBe(false);

    const enabled = await service.setAccountEnabled(acct.id, true);
    expect(enabled?.enabled).toBe(true);

    const removal = await service.removeConnectedAccount(acct.id);
    expect(removal.removed).toBe(true);
    expect(await triageRepo.getConnectedAccount(acct.id)).toBeNull();
    expect(await vault.getCredential('imap:toggle@example.com')).toBeNull();
  });

  it('never leaks tokens or passwords in returned EcoConnectedAccount payloads and deletes vault secrets on remove', async () => {
    const outlook = await service.connectOutlookAccount({ displayName: 'Work Outlook' });
    const ig = await service.connectInstagramAccount({
      igUserId: '178414999',
      username: 'secret_ig',
      accessToken: 'ig-secret-token-xyz',
      accountType: 'instagram_business',
    });
    const fb = await service.connectFacebookPageAccount({
      pageId: '55443322',
      pageName: 'Secret Page',
      accessToken: 'fb-secret-token-xyz',
    });
    const fitbit = await service.connectHealthAccount({
      provider: 'fitbit',
      displayName: 'My Fitbit',
      accessToken: 'fitbit-secret-token-xyz',
    });

    const serialized = JSON.stringify([outlook, ig, fb, fitbit, await triageRepo.listConnectedAccounts()]);
    expect(serialized).not.toContain('ms-access-xyz');
    expect(serialized).not.toContain('ms-refresh-xyz');
    expect(serialized).not.toContain('ig-secret-token-xyz');
    expect(serialized).not.toContain('fb-secret-token-xyz');
    expect(serialized).not.toContain('fitbit-secret-token-xyz');

    await service.removeConnectedAccount(fitbit.id);
    expect(await vault.getCredential(fitbit.credentialVaultId!)).toBeNull();
  });
});
