/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { EcoConnectedAccount } from '@/common/triage/types';
import { createLogger } from '@/common/utils/logger';
import { connectorCredentialVault, type ConnectorCredentialVault } from '../connectors/connectorCredentialVault';
import { connectorRuntime, type ConnectorRuntime, type ConnectorSourceStatus } from '../connectors/connectorRuntime';
import { FacebookPageConnector } from '../connectors/facebookPageConnector';
import { HealthSyncConnector } from '../connectors/healthSyncConnector';
import { InstagramConnector } from '../connectors/instagramConnector';
import { GmailInboxAdapter } from '../connectors/mail/gmailAdapter';
import { mapRuntimeStatusToAccountStatus } from '../connectors/mail/gmailTokenResolver';
import { ImapInboxAdapter, type ImapReadOnlyFetcher } from '../connectors/mail/imapAdapter';
import { OutlookInboxAdapter } from '../connectors/mail/outlookAdapter';
import type { AccountSyncResult } from '../connectors/mail/types';
import { EcosystemRepository } from '../ecosystem/ecosystemRepository';
import { TriageRepository } from './triageRepository';

const logger = createLogger('triageIngestService');

/**
 * Main-process read-only account sync orchestrator.
 *
 * Dispatches `connector_sync` jobs across multi-account Gmail, Outlook, IMAP,
 * Instagram Business/Creator (DMs/comments/mentions), Facebook Pages (messages/comments),
 * and Health wearables (Fitbit/Oura) under `ConnectorRuntime` circuit breakers &
 * `ConnectorCredentialVault`.
 */
export class TriageIngestService {
  private static instance: TriageIngestService | null = null;
  private readonly triageRepo: TriageRepository;
  private readonly gmailAdapter: GmailInboxAdapter;
  private readonly outlookAdapter: OutlookInboxAdapter;
  private readonly imapAdapter: ImapInboxAdapter;
  private readonly instagramConnector: InstagramConnector;
  private readonly facebookPageConnector: FacebookPageConnector;
  private readonly healthSyncConnector: HealthSyncConnector;

  constructor(options?: {
    triageRepo?: TriageRepository;
    ecoRepo?: EcosystemRepository;
    runtime?: ConnectorRuntime;
    vault?: ConnectorCredentialVault;
    fetchImpl?: typeof fetch;
    imapFetcher?: ImapReadOnlyFetcher;
  }) {
    this.triageRepo = options?.triageRepo ?? TriageRepository.getInstance();
    const runtime = options?.runtime ?? connectorRuntime;
    const vault = options?.vault ?? connectorCredentialVault;
    const fetchImpl = options?.fetchImpl ?? fetch;

    this.gmailAdapter = new GmailInboxAdapter({ triageRepo: this.triageRepo, runtime, vault, fetchImpl });
    this.outlookAdapter = new OutlookInboxAdapter({ triageRepo: this.triageRepo, runtime, vault, fetchImpl });
    this.imapAdapter = new ImapInboxAdapter({
      triageRepo: this.triageRepo,
      runtime,
      vault,
      fetcher: options?.imapFetcher,
    });
    this.instagramConnector = new InstagramConnector({
      repo: options?.ecoRepo ?? EcosystemRepository.getInstance(),
      runtime,
      vault,
      fetchImpl,
    });
    this.facebookPageConnector = new FacebookPageConnector({ triageRepo: this.triageRepo, runtime, vault, fetchImpl });
    this.healthSyncConnector = new HealthSyncConnector({
      repo: options?.ecoRepo ?? EcosystemRepository.getInstance(),
      runtime,
      vault,
      fetchImpl,
    });
  }

  public static getInstance(): TriageIngestService {
    if (!TriageIngestService.instance) {
      TriageIngestService.instance = new TriageIngestService();
    }
    return TriageIngestService.instance;
  }

  public async syncAccount(
    accountOrId: string | EcoConnectedAccount,
    options?: { isBackground?: boolean; nowMs?: number }
  ): Promise<AccountSyncResult> {
    const nowMs = options?.nowMs ?? Date.now();
    const account =
      typeof accountOrId === 'string' ? await this.triageRepo.getConnectedAccount(accountOrId) : accountOrId;

    if (!account) {
      return {
        accountId: typeof accountOrId === 'string' ? accountOrId : 'unknown',
        provider: 'gmail',
        ingestedCount: 0,
        dedupedCount: 0,
        nextCursor: null,
        sourceStatus: 'error',
        fromCache: false,
        lastError: `Connected account not found: ${typeof accountOrId === 'string' ? accountOrId : 'unknown'}`,
        events: [],
      };
    }

    if (!account.enabled) {
      return {
        accountId: account.id,
        provider: account.provider,
        ingestedCount: 0,
        dedupedCount: 0,
        nextCursor: account.syncCursor,
        sourceStatus: 'stale',
        fromCache: true,
        lastError: null,
        events: [],
      };
    }

    // Push-fed / mirror accounts (Social Browser web_notification_mirror, companion_push, mail_mirror)
    // write directly via insertInboxEvent and do not poll external APIs.
    if (
      account.ingestionMode === 'web_notification_mirror' ||
      account.ingestionMode === 'companion_push' ||
      account.ingestionMode === 'mail_mirror'
    ) {
      return {
        accountId: account.id,
        provider: account.provider,
        ingestedCount: 0,
        dedupedCount: 0,
        nextCursor: account.syncCursor,
        sourceStatus: 'live',
        fromCache: true,
        lastError: null,
        events: [],
      };
    }

    switch (account.provider) {
      case 'gmail':
        return this.gmailAdapter.syncAccount({ account, isBackground: options?.isBackground, nowMs });
      case 'outlook':
        return this.outlookAdapter.syncAccount({ account, isBackground: options?.isBackground, nowMs });
      case 'imap':
        return this.imapAdapter.syncAccount({ account, isBackground: options?.isBackground, nowMs });
      case 'instagram_business':
      case 'instagram_creator':
        return this.instagramConnector.syncAccountInboxActivity({
          account,
          triageRepo: this.triageRepo,
          isBackground: options?.isBackground,
          nowMs,
        });
      case 'facebook_page':
        return this.facebookPageConnector.syncPageInbox({ account, isBackground: options?.isBackground, nowMs });
      case 'fitbit': {
        const res = await this.healthSyncConnector.syncFitbitDailySummary({ now: nowMs });
        const status = res.sourceStatus as ConnectorSourceStatus;
        await this.triageRepo.updateAccountSyncState(account.id, {
          status: mapRuntimeStatusToAccountStatus(status, res.lastError),
          ...(status === 'live' ? { lastSyncedAt: nowMs, lastError: null } : { lastError: res.lastError }),
        });
        return {
          accountId: account.id,
          provider: 'fitbit',
          ingestedCount: status === 'live' && res.healthLog ? 1 : 0,
          dedupedCount: 0,
          nextCursor: null,
          sourceStatus: status,
          fromCache: res.fromCache,
          lastError: res.lastError,
          events: [],
        };
      }
      case 'oura': {
        const res = await this.healthSyncConnector.syncOuraDailyReadiness({ now: nowMs });
        const status = res.sourceStatus as ConnectorSourceStatus;
        await this.triageRepo.updateAccountSyncState(account.id, {
          status: mapRuntimeStatusToAccountStatus(status, res.lastError),
          ...(status === 'live' ? { lastSyncedAt: nowMs, lastError: null } : { lastError: res.lastError }),
        });
        return {
          accountId: account.id,
          provider: 'oura',
          ingestedCount: status === 'live' && res.healthLog ? 1 : 0,
          dedupedCount: 0,
          nextCursor: null,
          sourceStatus: status,
          fromCache: res.fromCache,
          lastError: res.lastError,
          events: [],
        };
      }
      default:
        logger.debug(`[TriageIngestService] No polling adapter for provider ${account.provider}`);
        return {
          accountId: account.id,
          provider: account.provider,
          ingestedCount: 0,
          dedupedCount: 0,
          nextCursor: account.syncCursor,
          sourceStatus: 'stale',
          fromCache: true,
          lastError: null,
          events: [],
        };
    }
  }

  public async syncAllEnabledAccounts(options?: {
    isBackground?: boolean;
    nowMs?: number;
  }): Promise<AccountSyncResult[]> {
    const accounts = await this.triageRepo.listConnectedAccounts({ enabledOnly: true });
    const results: AccountSyncResult[] = [];
    for (const acct of accounts) {
      if (acct.ingestionMode !== 'official_api' && acct.ingestionMode !== 'imap') continue;
      results.push(await this.syncAccount(acct, options));
    }
    return results;
  }
}

export const triageIngestService = TriageIngestService.getInstance();
