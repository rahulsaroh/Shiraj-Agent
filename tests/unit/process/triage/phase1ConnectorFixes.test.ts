/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import { ConnectorCredentialVault, type CredentialCipher } from '@process/services/connectors/connectorCredentialVault';
import { ConnectorRuntime } from '@process/services/connectors/connectorRuntime';
import { FreelanceConnector } from '@process/services/connectors/freelanceConnector';
import { InstagramConnector } from '@process/services/connectors/instagramConnector';
import { EcosystemRepository } from '@process/services/ecosystem/ecosystemRepository';
import { OnboardingService } from '@process/services/ecosystem/onboardingService';
import { refreshGoogleAccessToken, type GoogleOAuthResult } from '@process/services/oauth/googleOAuthService';
import {
  executeOrgQueuedJob,
  registerBriefingJobHandler,
  registerConnectorSyncHandler,
  stopOrgMainSchedulerForTests,
} from '@process/services/org/orgMainScheduler';
import { TriageRepository } from '@process/services/triage';
import { createInMemoryTestDb } from '../../pipeline/testDbHelper';

function createMockCipher(): CredentialCipher {
  return {
    isAvailable: () => true,
    encrypt: (plain: string) => Buffer.from(`ENC::${plain}`, 'utf8').toString('base64'),
    decrypt: (cipher: string) => {
      const decoded = Buffer.from(cipher, 'base64').toString('utf8');
      return decoded.replace(/^ENC::/, '');
    },
  };
}

describe('Phase 1 Core Connector Fixes (Multi-Account Gmail/IG & Scheduler Handlers)', () => {
  let db: ISqliteDriver;
  let repo: EcosystemRepository;
  let vault: ConnectorCredentialVault;
  let runtime: ConnectorRuntime;
  let triageRepo: TriageRepository;

  beforeEach(() => {
    db = createInMemoryTestDb();
    repo = new EcosystemRepository(db);
    vault = new ConnectorCredentialVault({ driver: db, cipher: createMockCipher() });
    runtime = new ConnectorRuntime({ driver: db });
    triageRepo = new TriageRepository(db);
  });

  afterEach(() => {
    stopOrgMainSchedulerForTests();
    db.close();
    vi.restoreAllMocks();
  });

  it('connects multiple Gmail accounts with refreshToken and auto-refreshes expired token in FreelanceConnector', async () => {
    let callIdx = 0;
    const accounts: GoogleOAuthResult[] = [
      {
        success: true,
        email: 'personal@gmail.com',
        name: 'Personal',
        accessToken: 'ya29.expired_personal',
        refreshToken: '1//refresh_personal',
        expiresIn: 10,
      },
      {
        success: true,
        email: 'work@company.com',
        name: 'Work',
        accessToken: 'ya29.active_work',
        refreshToken: '1//refresh_work',
        expiresIn: 3600,
      },
    ];

    const now = 1_760_000_000_000;
    const onboarding = new OnboardingService({
      db,
      repo,
      vault,
      runtime,
      now: () => now,
      googleOAuthLogin: async () => accounts[callIdx++],
    });

    const first = await onboarding.connectGoogleWorkspace({ services: ['gmail'] });
    const second = await onboarding.connectGoogleWorkspace({ services: ['gmail'] });

    expect(first.credentialIds).toEqual(['gmail:personal@gmail.com']);
    expect(second.credentialIds).toEqual(['gmail:work@company.com']);

    // Both accounts exist in eco_connected_accounts & vault without overwriting each other
    const connectedMail = await triageRepo.listConnectedAccounts({ domain: 'mail' });
    expect(connectedMail.map((a) => a.id).toSorted()).toEqual(['gmail:personal@gmail.com', 'gmail:work@company.com']);

    // Expired personal Gmail token triggers refreshGoogleAccessToken automatically
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const urlStr = String(url);
      if (urlStr.includes('oauth2.googleapis.com/token')) {
        return new Response(JSON.stringify({ access_token: 'ya29.refreshed_personal', expires_in: 3600 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (urlStr.includes('/messages?q=')) {
        return new Response(JSON.stringify({ messages: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    });

    const freelance = new FreelanceConnector({ repo, runtime, vault, fetchImpl: fetchMock as typeof fetch });
    const res = await freelance.fetchGmailJobAlertLeads({
      accountEmail: 'personal@gmail.com',
      now: now + 120_000, // past expiresAt
    });
    expect(res.ingestedLeads).toEqual([]);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://oauth2.googleapis.com/token',
      expect.objectContaining({ method: 'POST' })
    );

    const updatedSecret = await vault.getJsonSecret<{ accessToken: string; refreshToken: string }>(
      'gmail:personal@gmail.com'
    );
    expect(updatedSecret?.accessToken).toBe('ya29.refreshed_personal');
    expect(updatedSecret?.refreshToken).toBe('1//refresh_personal');
  });

  it('refreshGoogleAccessToken validates empty token and returns refreshed token', async () => {
    await expect(refreshGoogleAccessToken({ refreshToken: '   ' })).rejects.toThrow(/refresh token is required/i);

    const refreshed = await refreshGoogleAccessToken({
      refreshToken: '1//valid_rt',
      clientId: 'cid',
      clientSecret: 'csec',
      fetchImpl: (async () =>
        new Response(JSON.stringify({ access_token: 'ya29.fresh', expires_in: 3600 }), {
          status: 200,
        })) as typeof fetch,
    });
    expect(refreshed.accessToken).toBe('ya29.fresh');
    expect(refreshed.expiresIn).toBe(3600);
  });

  it('isolates multiple Instagram accounts by igUserId without cross-account default token fallback', async () => {
    const ig = new InstagramConnector({ repo, runtime, vault });
    await ig.saveOAuthTokens('178414001', {
      accessToken: 'IGQ_TOKEN_A',
      igUserId: '178414001',
      handle: '@brand_a',
    });
    await ig.saveOAuthTokens('178414002', {
      accessToken: 'IGQ_TOKEN_B',
      igUserId: '178414002',
      handle: '@brand_b',
    });

    expect((await ig.ensureValidToken('178414001')).accessToken).toBe('IGQ_TOKEN_A');
    expect((await ig.ensureValidToken('178414002')).accessToken).toBe('IGQ_TOKEN_B');
    // Unconnected igUserId does NOT fall back to another account
    await expect(ig.ensureValidToken('178414999')).rejects.toThrow(/missing/i);
  });

  it('dispatches connector_sync and briefing job kinds in orgMainScheduler', async () => {
    const syncSpy = vi.fn(async () => ({ success: true }));
    const briefingSpy = vi.fn(async () => ({ success: true }));
    registerConnectorSyncHandler(syncSpy);
    registerBriefingJobHandler(briefingSpy);

    const baseJob = {
      id: 'job_1',
      idempotencyKey: 'idem_1',
      sourceId: 'gmail:work@company.com',
      name: 'Sync Work Gmail',
      departmentId: null,
      projectId: null,
      teamId: null,
      targetType: null,
      targetId: null,
      directive: 'Sync',
      timezone: null,
      scheduledAt: Date.now(),
      status: 'running' as const,
      attempt: 1,
      maxAttempts: 3,
      nextRetryAt: null,
      sideEffectsPossible: false,
      lastError: null,
      runId: null,
      createdAt: Date.now(),
      startedAt: Date.now(),
      finishedAt: null,
      updatedAt: Date.now(),
    };

    const syncRes = await executeOrgQueuedJob({ ...baseJob, jobKind: 'connector_sync' });
    expect(syncRes.success).toBe(true);
    expect(syncSpy).toHaveBeenCalledTimes(1);

    const briefRes = await executeOrgQueuedJob({
      ...baseJob,
      id: 'job_2',
      jobKind: 'briefing',
      sourceId: 'morning_briefing',
    });
    expect(briefRes.success).toBe(true);
    expect(briefingSpy).toHaveBeenCalledTimes(1);

    const unsupportedRes = await executeOrgQueuedJob({
      ...baseJob,
      id: 'job_3',
      jobKind: 'manual',
    });
    expect(unsupportedRes.success).toBe(false);
    expect(unsupportedRes.error).toMatch(/unsupported/i);
  });

  it('maintains backward compatibility with legacy raw bearer token stored under gmail:default', async () => {
    await vault.setCredential({
      id: 'gmail:default',
      connectorType: 'gmail',
      accountLabel: 'Legacy Gmail',
      secret: 'ya29.legacy_raw_bearer',
    });

    const authHeaders: string[] = [];
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string> | undefined;
      if (headers?.Authorization) authHeaders.push(headers.Authorization);
      return new Response(JSON.stringify({ messages: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const freelance = new FreelanceConnector({ repo, runtime, vault, fetchImpl: fetchMock as typeof fetch });
    const res = await freelance.fetchGmailJobAlertLeads();
    expect(res.ingestedLeads).toEqual([]);
    expect(authHeaders).toEqual(['Bearer ya29.legacy_raw_bearer']);
  });

  it('does not fall back to gmail:default when a specific missing accountEmail is requested', async () => {
    await vault.setCredential({
      id: 'gmail:default',
      connectorType: 'gmail',
      accountLabel: 'Legacy Gmail',
      secret: 'ya29.legacy_raw_bearer',
    });

    const freelance = new FreelanceConnector({ repo, runtime, vault });
    await expect(freelance.fetchGmailJobAlertLeads({ accountEmail: 'unconnected@example.com' })).rejects.toThrow(
      /missing/i
    );
  });

  it('propagates HTTP error status and missing access_token failures from refreshGoogleAccessToken', async () => {
    await expect(
      refreshGoogleAccessToken({
        refreshToken: '1//revoked',
        fetchImpl: (async () => new Response('invalid_grant', { status: 400 })) as typeof fetch,
      })
    ).rejects.toThrow(/400/);

    await expect(
      refreshGoogleAccessToken({
        refreshToken: '1//empty_resp',
        fetchImpl: (async () => new Response(JSON.stringify({ expires_in: 3600 }), { status: 200 })) as typeof fetch,
      })
    ).rejects.toThrow(/no access_token/i);
  });

  it('refreshes expiring Instagram token only for the target igUserId without affecting sibling accounts', async () => {
    const now = 1_760_000_000_000;
    const fiftyDaysAgo = now - 50 * 86_400_000;
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ access_token: 'IGQ_TOKEN_A_RENEWED', expires_in: 60 * 86_400 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
    );

    const ig = new InstagramConnector({ repo, runtime, vault, fetchImpl: fetchMock as typeof fetch });
    await ig.saveOAuthTokens('178414001', {
      accessToken: 'IGQ_TOKEN_A_OLD',
      igUserId: '178414001',
      handle: '@brand_a',
      issuedAt: fiftyDaysAgo,
    });
    await ig.saveOAuthTokens('178414002', {
      accessToken: 'IGQ_TOKEN_B_FRESH',
      igUserId: '178414002',
      handle: '@brand_b',
      issuedAt: now,
    });

    const refreshedA = await ig.ensureValidToken('178414001', { now });
    expect(refreshedA.refreshed).toBe(true);
    expect(refreshedA.accessToken).toBe('IGQ_TOKEN_A_RENEWED');

    const untouchedB = await ig.ensureValidToken('178414002', { now });
    expect(untouchedB.refreshed).toBe(false);
    expect(untouchedB.accessToken).toBe('IGQ_TOKEN_B_FRESH');
  });

  it('propagates Gmail token refresh failure without leaking refreshToken JSON into Authorization header', async () => {
    const now = 1_760_000_000_000;
    await vault.setJsonSecret({
      id: 'gmail:revoked@example.com',
      connectorType: 'gmail',
      accountLabel: 'revoked@example.com',
      payload: {
        accessToken: 'ya29.expired',
        refreshToken: '1//SENSITIVE_REFRESH_TOKEN',
        expiresAt: now - 60_000,
        email: 'revoked@example.com',
      },
    });

    const gmailApiCalls: string[] = [];
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const urlStr = String(url);
      if (urlStr.includes('oauth2.googleapis.com/token')) {
        return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 });
      }
      gmailApiCalls.push(urlStr);
      return new Response(JSON.stringify({ messages: [] }), { status: 200 });
    });

    const freelance = new FreelanceConnector({ repo, runtime, vault, fetchImpl: fetchMock as typeof fetch });
    await expect(freelance.fetchGmailJobAlertLeads({ accountEmail: 'revoked@example.com', now })).rejects.toThrow(
      /refresh failed/i
    );
    expect(gmailApiCalls).toEqual([]);
  });

  it('fails fast with 401 when Gmail JSON token is expired and has no refreshToken', async () => {
    const now = 1_760_000_000_000;
    await vault.setJsonSecret({
      id: 'gmail:norefresh@example.com',
      connectorType: 'gmail',
      accountLabel: 'norefresh@example.com',
      payload: {
        accessToken: 'ya29.expired_no_rt',
        expiresAt: now - 10_000,
        email: 'norefresh@example.com',
      },
    });

    const fetchMock = vi.fn();
    const freelance = new FreelanceConnector({ repo, runtime, vault, fetchImpl: fetchMock as typeof fetch });
    await expect(freelance.fetchGmailJobAlertLeads({ accountEmail: 'norefresh@example.com', now })).rejects.toThrow(
      /expired/i
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reads GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET lazily from process.env in refreshGoogleAccessToken', async () => {
    const prevId = process.env.GOOGLE_CLIENT_ID;
    const prevSecret = process.env.GOOGLE_CLIENT_SECRET;
    process.env.GOOGLE_CLIENT_ID = 'lazy-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'lazy-client-secret';
    try {
      let capturedBody = '';
      await refreshGoogleAccessToken({
        refreshToken: '1//rt_lazy',
        fetchImpl: (async (_url: string | URL | Request, init?: RequestInit) => {
          capturedBody = String(init?.body ?? '');
          return new Response(JSON.stringify({ access_token: 'ya29.lazy_ok', expires_in: 3600 }), { status: 200 });
        }) as typeof fetch,
      });
      expect(capturedBody).toContain('client_id=lazy-client-id');
      expect(capturedBody).toContain('client_secret=lazy-client-secret');
    } finally {
      if (prevId === undefined) delete process.env.GOOGLE_CLIENT_ID;
      else process.env.GOOGLE_CLIENT_ID = prevId;
      if (prevSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
      else process.env.GOOGLE_CLIENT_SECRET = prevSecret;
    }
  });

  it('disables matching eco_connected_accounts row when deleteConnectorCredential removes a credential', async () => {
    const onboarding = new OnboardingService({ db, repo, vault, runtime });
    await onboarding.saveConnectorCredential({
      id: 'instagram:178414555',
      connectorType: 'instagram',
      accountLabel: '@disconnect_me',
      payload: { accessToken: 'IGQ_TEMP', igUserId: '178414555' },
    });

    const before = await triageRepo.getConnectedAccount('instagram:178414555');
    expect(before?.enabled).toBe(true);

    await onboarding.deleteConnectorCredential('instagram:178414555');
    const after = await triageRepo.getConnectedAccount('instagram:178414555');
    expect(after?.enabled).toBe(false);
    expect(after?.status).toBe('unconnected');
  });
});
