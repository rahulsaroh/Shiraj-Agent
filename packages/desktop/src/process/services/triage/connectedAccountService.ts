/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  ConnectFacebookPageInput,
  ConnectHealthAccountInput,
  ConnectImapAccountInput,
  ConnectInstagramAccountInput,
  ConnectOutlookAccountInput,
  EcoConnectedAccount,
} from '@/common/triage/types';
import { connectorCredentialVault, type ConnectorCredentialVault } from '../connectors/connectorCredentialVault';
import { connectorRuntime, type ConnectorRuntime } from '../connectors/connectorRuntime';
import { FacebookPageConnector } from '../connectors/facebookPageConnector';
import {
  loginWithMicrosoftInBrowser,
  MICROSOFT_MAIL_SCOPES,
  type MicrosoftOAuthOptions,
  type MicrosoftOAuthResult,
} from '../oauth/microsoftOAuthService';
import { TriageRepository } from './triageRepository';

export type ConnectedAccountServiceOptions = {
  triageRepo?: TriageRepository;
  vault?: ConnectorCredentialVault;
  runtime?: ConnectorRuntime;
  microsoftLogin?: (options?: MicrosoftOAuthOptions) => Promise<MicrosoftOAuthResult>;
};

/**
 * Main-process account lifecycle service backing the Connected Accounts hub UI.
 *
 * Security invariants:
 * - Secrets (IMAP app passwords, OAuth access/refresh tokens, Meta page/IG tokens) are
 *   strictly write-only into `ConnectorCredentialVault` and NEVER returned to the renderer.
 * - Removing an account deletes both the `eco_connected_accounts` row and its vault credential.
 */
export class ConnectedAccountService {
  private static instance: ConnectedAccountService | null = null;
  private readonly triageRepo: TriageRepository;
  private readonly vault: ConnectorCredentialVault;
  private readonly runtime: ConnectorRuntime;
  private readonly microsoftLogin: (options?: MicrosoftOAuthOptions) => Promise<MicrosoftOAuthResult>;

  constructor(options?: ConnectedAccountServiceOptions) {
    this.triageRepo = options?.triageRepo ?? TriageRepository.getInstance();
    this.vault = options?.vault ?? connectorCredentialVault;
    this.runtime = options?.runtime ?? connectorRuntime;
    this.microsoftLogin = options?.microsoftLogin ?? loginWithMicrosoftInBrowser;
  }

  public static getInstance(): ConnectedAccountService {
    if (!ConnectedAccountService.instance) {
      ConnectedAccountService.instance = new ConnectedAccountService();
    }
    return ConnectedAccountService.instance;
  }

  public async setAccountEnabled(accountId: string, enabled: boolean): Promise<EcoConnectedAccount | null> {
    const cleanId = accountId.trim();
    if (!cleanId) return null;
    const existing = await this.triageRepo.getConnectedAccount(cleanId);
    if (!existing) return null;
    return this.triageRepo.ensureConnectedAccount({
      ...existing,
      enabled: Boolean(enabled),
    });
  }

  public async removeConnectedAccount(accountId: string): Promise<{ removed: boolean }> {
    const cleanId = accountId.trim();
    if (!cleanId) return { removed: false };
    const existing = await this.triageRepo.getConnectedAccount(cleanId);
    if (!existing) return { removed: false };

    if (existing.credentialVaultId) {
      await this.vault.deleteCredential(existing.credentialVaultId).catch((): boolean => false);
    }

    const removed = await this.triageRepo.deleteConnectedAccount(cleanId);
    return { removed };
  }

  public async connectImapAccount(input: ConnectImapAccountInput): Promise<EcoConnectedAccount> {
    const host = input.host.trim();
    const username = input.username.trim();
    const password = input.password;
    const email = (input.email || username).trim().toLowerCase();
    const port = Math.round(Number(input.port || 993));

    if (!host) throw new Error('IMAP host is required.');
    if (!username) throw new Error('IMAP username is required.');
    if (!password) throw new Error('IMAP app password is required.');
    if (!Number.isFinite(port) || port < 1 || port > 65535) {
      throw new Error('IMAP port must be between 1 and 65535.');
    }

    const externalAccountId = email.includes('@') ? email : `${username}@${host}`.toLowerCase();
    const vaultId = `imap:${externalAccountId}`;
    const displayName = input.displayName?.trim() || externalAccountId;

    await this.vault.setJsonSecret({
      id: vaultId,
      connectorType: 'imap',
      accountLabel: displayName,
      scopes: ['imap.readonly'],
      expiresAt: null,
      payload: {
        host,
        port,
        secure: input.secure !== false,
        username,
        password,
        mailbox: input.mailbox?.trim() || 'INBOX',
      },
    });

    this.runtime.markReauthenticated(vaultId);

    return this.triageRepo.ensureConnectedAccount({
      id: vaultId,
      domain: 'mail',
      channel: 'mail',
      provider: 'imap',
      externalAccountId,
      accountHandle: externalAccountId,
      displayName,
      ingestionMode: 'imap',
      capabilities: ['read_notifications', 'read_messages'],
      autonomyMode: 'read_only',
      credentialVaultId: vaultId,
      connectorId: vaultId,
      pollIntervalMin: input.pollIntervalMin ?? 15,
      enabled: true,
      status: 'live',
      lastError: null,
    });
  }

  public async connectOutlookAccount(input?: ConnectOutlookAccountInput): Promise<EcoConnectedAccount> {
    const oauth = await this.microsoftLogin({
      clientId: input?.clientId,
      tenantId: input?.tenantId,
      scopes: MICROSOFT_MAIL_SCOPES,
    });

    if (!oauth.success || !oauth.accessToken) {
      throw new Error(oauth.error || 'Microsoft Outlook sign-in did not complete.');
    }

    const email = (oauth.email || `outlook-${Date.now()}@microsoft.local`).trim().toLowerCase();
    const vaultId = `outlook:${email}`;
    const expiresAt = typeof oauth.expiresIn === 'number' ? Date.now() + oauth.expiresIn * 1000 : null;
    const displayName = input?.displayName?.trim() || oauth.name?.trim() || `Outlook (${email})`;

    await this.vault.setJsonSecret({
      id: vaultId,
      connectorType: 'outlook',
      accountLabel: email,
      scopes: oauth.grantedScopes ?? [...MICROSOFT_MAIL_SCOPES],
      expiresAt,
      payload: {
        accessToken: oauth.accessToken,
        refreshToken: oauth.refreshToken,
        expiresAt,
        email,
        clientId: input?.clientId,
        tenantId: input?.tenantId,
      },
    });

    this.runtime.markReauthenticated(vaultId);

    return this.triageRepo.ensureConnectedAccount({
      id: vaultId,
      domain: 'mail',
      channel: 'mail',
      provider: 'outlook',
      externalAccountId: email,
      accountHandle: email,
      displayName,
      ingestionMode: 'official_api',
      capabilities: ['read_notifications', 'read_messages'],
      autonomyMode: 'read_only',
      credentialVaultId: vaultId,
      connectorId: vaultId,
      pollIntervalMin: input?.pollIntervalMin ?? 15,
      enabled: true,
      status: 'live',
      lastError: null,
    });
  }

  public async connectFacebookPageAccount(input: ConnectFacebookPageInput): Promise<EcoConnectedAccount> {
    const cleanPageId = input.pageId.trim().replace(/^facebook_page:/i, '');
    const pageName = input.pageName.trim();
    const accessToken = input.accessToken.trim();

    if (!cleanPageId) throw new Error('Facebook Page ID is required.');
    if (!accessToken) throw new Error('Facebook Page access token is required.');

    const fbConnector = new FacebookPageConnector({
      triageRepo: this.triageRepo,
      runtime: this.runtime,
      vault: this.vault,
    });
    await fbConnector.savePageToken(cleanPageId, {
      accessToken,
      pageId: cleanPageId,
      pageName: pageName || cleanPageId,
    });

    const vaultId = `facebook_page:${cleanPageId}`;
    this.runtime.markReauthenticated(vaultId);

    return this.triageRepo.ensureConnectedAccount({
      id: vaultId,
      domain: 'social',
      channel: 'facebook',
      provider: 'facebook_page',
      externalAccountId: cleanPageId,
      accountHandle: pageName || cleanPageId,
      displayName: pageName || `Facebook Page ${cleanPageId}`,
      ingestionMode: 'official_api',
      capabilities: ['read_notifications', 'read_messages'],
      autonomyMode: 'read_only',
      credentialVaultId: vaultId,
      connectorId: vaultId,
      pollIntervalMin: input.pollIntervalMin ?? 15,
      enabled: true,
      status: 'live',
      lastError: null,
    });
  }

  public async connectInstagramAccount(input: ConnectInstagramAccountInput): Promise<EcoConnectedAccount> {
    const cleanIgId = input.igUserId.trim().replace(/^instagram:/i, '');
    const rawUsername = input.username.trim().replace(/^@+/, '');
    const accessToken = input.accessToken.trim();

    if (!cleanIgId) throw new Error('Instagram Business/Creator User ID is required.');
    if (!accessToken) throw new Error('Instagram Graph access token is required.');

    const handle = rawUsername ? `@${rawUsername}` : cleanIgId;
    const provider = input.accountType === 'instagram_creator' ? 'instagram_creator' : 'instagram_business';
    const vaultId = `instagram:${cleanIgId}`;

    await this.vault.setJsonSecret({
      id: vaultId,
      connectorType: 'instagram',
      accountLabel: handle,
      scopes: ['instagram_basic', 'instagram_manage_comments', 'instagram_manage_messages'],
      expiresAt: null,
      payload: {
        accessToken,
        igUserId: cleanIgId,
        username: rawUsername || cleanIgId,
      },
    });

    this.runtime.markReauthenticated(vaultId);

    return this.triageRepo.ensureConnectedAccount({
      id: `${provider}:${cleanIgId}`,
      domain: 'social',
      channel: 'instagram',
      provider,
      externalAccountId: cleanIgId,
      accountHandle: handle,
      displayName: rawUsername ? `Instagram (${handle})` : `Instagram ${cleanIgId}`,
      ingestionMode: 'official_api',
      capabilities: ['read_notifications', 'read_messages'],
      autonomyMode: 'read_only',
      credentialVaultId: vaultId,
      connectorId: vaultId,
      pollIntervalMin: input.pollIntervalMin ?? 15,
      enabled: true,
      status: 'live',
      lastError: null,
    });
  }

  public async connectHealthAccount(input: ConnectHealthAccountInput): Promise<EcoConnectedAccount> {
    const provider = input.provider;
    const externalAccountId = (input.externalAccountId?.trim() || `${provider}-primary`).toLowerCase();
    const id = `${provider}:${externalAccountId}`;

    if (provider === 'health_connect') {
      return this.triageRepo.ensureConnectedAccount({
        id,
        domain: 'health',
        channel: 'health',
        provider: 'health_connect',
        externalAccountId,
        accountHandle: input.displayName?.trim() || 'Android Health Connect',
        displayName: input.displayName?.trim() || 'Android Health Connect',
        ingestionMode: 'companion_push',
        capabilities: ['read_health'],
        autonomyMode: 'read_only',
        credentialVaultId: null,
        connectorId: id,
        pollIntervalMin: 30,
        enabled: true,
        status: 'live',
        lastError: null,
      });
    }

    const token = input.accessToken?.trim();
    if (!token) {
      throw new Error(`${provider === 'fitbit' ? 'Fitbit' : 'Oura'} access token is required.`);
    }

    await this.vault.setJsonSecret({
      id,
      connectorType: provider,
      accountLabel: input.displayName?.trim() || externalAccountId,
      scopes: ['health.read'],
      expiresAt: null,
      payload: { accessToken: token },
    });

    this.runtime.markReauthenticated(id);

    return this.triageRepo.ensureConnectedAccount({
      id,
      domain: 'health',
      channel: 'health',
      provider,
      externalAccountId,
      accountHandle: input.displayName?.trim() || externalAccountId,
      displayName: input.displayName?.trim() || (provider === 'fitbit' ? 'Fitbit' : 'Oura Ring'),
      ingestionMode: 'official_api',
      capabilities: ['read_health'],
      autonomyMode: 'read_only',
      credentialVaultId: id,
      connectorId: id,
      pollIntervalMin: input.pollIntervalMin ?? 30,
      enabled: true,
      status: 'live',
      lastError: null,
    });
  }
}

export const connectedAccountService = ConnectedAccountService.getInstance();
