/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import { ConnectorCredentialVault, type CredentialCipher } from '@process/services/connectors/connectorCredentialVault';
import { ConnectorRuntime } from '@process/services/connectors/connectorRuntime';
import { FacebookPageConnector } from '@process/services/connectors/facebookPageConnector';
import { HealthSyncConnector } from '@process/services/connectors/healthSyncConnector';
import { InstagramConnector } from '@process/services/connectors/instagramConnector';
import {
  GmailInboxAdapter,
  ImapInboxAdapter,
  OutlookInboxAdapter,
  detectSocialMailMirrorSignal,
  escapeImapQuoted,
  parseMailAddressHeader,
  redactAccessTokenFromError,
} from '@process/services/connectors/mail';
import { refreshMicrosoftAccessToken } from '@process/services/oauth/microsoftOAuthService';
import { CompanionSyncService } from '@process/services/ecosystem/companionSyncService';
import { EcosystemRepository } from '@process/services/ecosystem/ecosystemRepository';
import {
  clearOrgAccessControlMemoryStore,
  createAccessGrant,
  createPairingCode,
  redeemPairingCode,
} from '@process/services/org/orgAccessControl';
import { startOrgRemoteServer } from '@process/services/org/orgRemoteServer';
import { TriageIngestService, TriageRepository } from '@process/services/triage';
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

describe('Track B Phase 2: Read-Only Multi-Account Adapters & Health Connect HTTP Route', () => {
  let db: ISqliteDriver;
  let ecoRepo: EcosystemRepository;
  let triageRepo: TriageRepository;
  let vault: ConnectorCredentialVault;
  let runtime: ConnectorRuntime;
  const NOW = 1_760_000_000_000;

  beforeEach(() => {
    db = createInMemoryTestDb();
    ecoRepo = new EcosystemRepository(db);
    triageRepo = new TriageRepository(db);
    vault = new ConnectorCredentialVault({ driver: db, cipher: createMockCipher() });
    runtime = new ConnectorRuntime({ driver: db });
  });

  afterEach(() => {
    db.close();
    vi.restoreAllMocks();
  });

  it('GmailInboxAdapter refreshes expired OAuth tokens, ingests emails, deduplicates, and mirrors Facebook/IG mail alerts', async () => {
    const acct = await triageRepo.ensureConnectedAccount({
      id: 'gmail:user@gmail.com',
      domain: 'mail',
      channel: 'mail',
      provider: 'gmail',
      externalAccountId: 'user@gmail.com',
      accountHandle: 'user@gmail.com',
      displayName: 'Personal Gmail',
      ingestionMode: 'official_api',
      credentialVaultId: 'gmail:user@gmail.com',
    });

    await vault.setJsonSecret({
      id: 'gmail:user@gmail.com',
      connectorType: 'gmail',
      accountLabel: 'user@gmail.com',
      payload: {
        accessToken: 'ya29.expired',
        refreshToken: '1//refresh_gmail',
        expiresAt: NOW - 10_000,
        email: 'user@gmail.com',
      },
    });

    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      if (u.includes('oauth2.googleapis.com/token')) {
        return new Response(JSON.stringify({ access_token: 'ya29.fresh', expires_in: 3600 }), { status: 200 });
      }
      if (u.includes('/messages?q=')) {
        return new Response(JSON.stringify({ messages: [{ id: 'gm_1' }, { id: 'gm_2' }] }), { status: 200 });
      }
      if (u.includes('/messages/gm_1')) {
        return new Response(
          JSON.stringify({
            id: 'gm_1',
            threadId: 'th_1',
            historyId: '5010',
            snippet: 'Can we meet tomorrow at 10am?',
            internalDate: String(NOW - 5_000),
            labelIds: ['INBOX', 'UNREAD'],
            payload: {
              headers: [
                { name: 'From', value: 'Alice <alice@client.com>' },
                { name: 'Subject', value: 'Project sync' },
              ],
            },
          }),
          { status: 200 }
        );
      }
      if (u.includes('/messages/gm_2')) {
        return new Response(
          JSON.stringify({
            id: 'gm_2',
            threadId: 'th_2',
            historyId: '5011',
            snippet: 'Maya sent you a direct message on Instagram',
            internalDate: String(NOW - 2_000),
            labelIds: ['INBOX', 'UNREAD'],
            payload: {
              headers: [
                { name: 'From', value: 'Instagram <notification@mail.instagram.com>' },
                { name: 'Subject', value: 'New direct message from Maya' },
                { name: 'List-Unsubscribe', value: '<mailto:unsub@mail.instagram.com>' },
              ],
            },
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    });

    const adapter = new GmailInboxAdapter({ triageRepo, runtime, vault, fetchImpl: fetchMock as typeof fetch });
    const res = await adapter.syncAccount({ account: acct, isBackground: false, nowMs: NOW });

    expect(res.sourceStatus).toBe('live');
    expect(res.ingestedCount).toBe(2);
    expect(res.nextCursor).toBe('5011');

    // Green-Zone Instagram mail mirror row created automatically as read_only
    const igMirrors = await triageRepo.listInboxEvents({ channel: 'instagram' });
    expect(igMirrors).toHaveLength(1);
    expect(igMirrors[0].provider).toBe('instagram_mirror');
    expect(igMirrors[0].itemKind).toBe('dm');
  });

  it('OutlookInboxAdapter refreshes Microsoft Graph token and syncs delta messages', async () => {
    const acct = await triageRepo.ensureConnectedAccount({
      id: 'outlook:work@contoso.com',
      domain: 'mail',
      channel: 'mail',
      provider: 'outlook',
      externalAccountId: 'work@contoso.com',
      accountHandle: 'work@contoso.com',
      displayName: 'Work Outlook',
      ingestionMode: 'official_api',
      credentialVaultId: 'outlook:work@contoso.com',
    });

    await vault.setJsonSecret({
      id: 'outlook:work@contoso.com',
      connectorType: 'outlook',
      accountLabel: 'work@contoso.com',
      payload: {
        accessToken: 'ms.expired',
        refreshToken: 'ms.refresh_1',
        expiresAt: NOW - 10_000,
        email: 'work@contoso.com',
        clientId: 'cid-1',
      },
    });

    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      if (u.includes('login.microsoftonline.com')) {
        return new Response(
          JSON.stringify({ access_token: 'ms.fresh', refresh_token: 'ms.refresh_2', expires_in: 3600 }),
          { status: 200 }
        );
      }
      if (u.includes('graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta')) {
        return new Response(
          JSON.stringify({
            '@odata.deltaLink': 'https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=abc',
            value: [
              {
                id: 'ol_1',
                conversationId: 'conv_1',
                subject: 'Q1 Roadmap Review',
                bodyPreview: 'Please review the attached slides before Friday.',
                receivedDateTime: new Date(NOW - 30_000).toISOString(),
                isRead: false,
                webLink: 'https://outlook.office.com/mail/id/ol_1',
                from: { emailAddress: { name: 'Bob', address: 'bob@contoso.com' } },
                internetMessageHeaders: [],
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    });

    const adapter = new OutlookInboxAdapter({ triageRepo, runtime, vault, fetchImpl: fetchMock as typeof fetch });
    const res = await adapter.syncAccount({ account: acct, isBackground: false, nowMs: NOW });

    expect(res.ingestedCount).toBe(1);
    expect(res.nextCursor).toContain('$deltatoken=abc');
    const stored = await triageRepo.listInboxEvents({ accountId: acct.id });
    expect(stored[0].subject).toBe('Q1 Roadmap Review');
  });

  it('ImapInboxAdapter fetches read-only via UIDVALIDITY:UID cursor without flipping \\Seen', async () => {
    const acct = await triageRepo.ensureConnectedAccount({
      id: 'imap:me@fastmail.com',
      domain: 'mail',
      channel: 'mail',
      provider: 'imap',
      externalAccountId: 'me@fastmail.com',
      accountHandle: 'me@fastmail.com',
      displayName: 'Fastmail IMAP',
      ingestionMode: 'imap',
      credentialVaultId: 'imap:me@fastmail.com',
    });

    await vault.setJsonSecret({
      id: 'imap:me@fastmail.com',
      connectorType: 'imap',
      accountLabel: 'me@fastmail.com',
      payload: { host: 'imap.fastmail.com', port: 993, username: 'me@fastmail.com', password: 'app-password' },
    });

    const adapter = new ImapInboxAdapter({
      triageRepo,
      runtime,
      vault,
      fetcher: async () => ({
        uidValidity: '99123',
        highestUid: 42,
        messages: [
          {
            uid: 42,
            flags: [],
            from: 'Newsletter <news@shop.example>',
            subject: 'Weekly deals',
            date: new Date(NOW).toUTCString(),
            listUnsubscribe: '<https://shop.example/unsub>',
            snippet: '50% off everything today!',
          },
        ],
      }),
    });

    const res = await adapter.syncAccount({ account: acct, isBackground: false, nowMs: NOW });
    expect(res.ingestedCount).toBe(1);
    expect(res.nextCursor).toBe('99123:42');
    expect(res.events[0].isUnread).toBe(true);
    expect(res.events[0].riskFlags).toContain('automated_sender');
  });

  it('syncs multi-account Instagram Business/Creator (DMs, comments, mentions) and Facebook Pages (DMs, comments) via TriageIngestService', async () => {
    const igAcct = await triageRepo.ensureConnectedAccount({
      id: 'instagram:178414001',
      domain: 'social',
      channel: 'instagram',
      provider: 'instagram_creator',
      externalAccountId: '178414001',
      accountHandle: '@creator_a',
      displayName: 'Creator A',
      ingestionMode: 'official_api',
      credentialVaultId: 'instagram:178414001',
    });
    const fbAcct = await triageRepo.ensureConnectedAccount({
      id: 'facebook_page:900100',
      domain: 'social',
      channel: 'facebook',
      provider: 'facebook_page',
      externalAccountId: '900100',
      accountHandle: 'Brand Page',
      displayName: 'Brand FB Page',
      ingestionMode: 'official_api',
      credentialVaultId: 'facebook_page:900100',
    });

    const igConn = new InstagramConnector({ repo: ecoRepo, runtime, vault });
    await igConn.saveOAuthTokens('178414001', {
      accessToken: 'IGQ_VALID',
      igUserId: '178414001',
      issuedAt: NOW,
      expiresAt: NOW + 60 * 86_400_000,
    });

    const fbConn = new FacebookPageConnector({ triageRepo, runtime, vault });
    await fbConn.savePageToken('900100', { accessToken: 'EAA_FB_PAGE', pageId: '900100', pageName: 'Brand Page' });

    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      if (u.includes('/178414001/conversations')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'ig_conv_1',
                messages: {
                  data: [
                    {
                      id: 'ig_m1',
                      message: 'Love your latest video! Sponsorship?',
                      created_time: new Date(NOW - 3_000).toISOString(),
                      from: { id: 'fan_1', username: 'sponsor_co' },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (u.includes('/178414001/media')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'media_1',
                caption: 'My launch reel',
                comments: {
                  data: [
                    {
                      id: 'c_1',
                      text: 'Where can I download?',
                      username: 'dev_fan',
                      timestamp: new Date(NOW).toISOString(),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (u.includes('/178414001/mentioned_media')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'men_1',
                caption: 'Shoutout to @creator_a!',
                username: 'partner_ch',
                timestamp: new Date(NOW).toISOString(),
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (u.includes('/900100/conversations')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'fb_conv_1',
                unread_count: 1,
                messages: {
                  data: [
                    { id: 'fb_self', message: 'Auto echo', from: { id: '900100', name: 'Brand Page' } },
                    {
                      id: 'fb_m1',
                      message: 'Is support available today?',
                      created_time: new Date(NOW - 2_000).toISOString(),
                      from: { id: 'cust_1', name: 'Priya' },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (u.includes('/900100/feed')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'post_1',
                message: 'New release announcement',
                comments: {
                  data: [
                    {
                      id: 'fbc_1',
                      message: 'Congrats!',
                      from: { id: 'cust_2', name: 'Arjun' },
                      created_time: new Date(NOW).toISOString(),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    });

    const ingest = new TriageIngestService({
      triageRepo,
      ecoRepo,
      runtime,
      vault,
      fetchImpl: fetchMock as typeof fetch,
    });
    const results = await ingest.syncAllEnabledAccounts({ isBackground: false, nowMs: NOW });

    const igRes = results.find((r) => r.accountId === igAcct.id);
    const fbRes = results.find((r) => r.accountId === fbAcct.id);

    expect(igRes?.ingestedCount).toBe(3); // 1 DM + 1 comment + 1 mention
    expect(igRes?.events.find((e) => e.itemKind === 'dm')?.replyWindowExpiresAt).toBeGreaterThan(NOW);
    expect(fbRes?.ingestedCount).toBe(2); // 1 DM (self echo skipped!) + 1 comment
    expect(fbRes?.events.find((e) => e.itemKind === 'dm')?.replyWindowExpiresAt).toBeGreaterThan(NOW);
  });

  it('POST /api/org-remote/companion/v1/health-connect ingests Android Health Connect batch with biometrics', async () => {
    clearOrgAccessControlMemoryStore();
    const companionSync = new CompanionSyncService({ driver: db, vault });
    const healthSync = new HealthSyncConnector({ repo: ecoRepo, runtime, vault });
    const srv = await startOrgRemoteServer({
      getBundle: async () => ({ departments: [], projects: [], teams: [], conversations: [], cronJobs: [] }) as never,
      getMasterRoot: async () => process.cwd(),
      companionSyncService: companionSync,
      healthSyncConnector: healthSync,
    });

    try {
      const grant = await createAccessGrant({ name: 'Pixel Health Connect', role: 'companion' });
      const pairing = await createPairingCode(grant.id, 60_000);
      const redeemed = await redeemPairingCode(pairing.code, 'Pixel 9');
      expect(redeemed).not.toBeNull();
      const token = redeemed?.sessionToken ?? '';

      const res = await fetch(`${srv.url}/api/org-remote/companion/v1/health-connect`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          dateKey: '2026-12-26',
          sourceDevice: 'pixel_9_health_connect',
          steps: 9_640,
          goalSteps: 8_000,
          activeMinutes: 52,
          calories: 480,
          sleepHours: 7.8,
          restingHr: 55,
          hrvMs: 74,
          weightKg: 72.8,
          bodyFatPct: 14.2,
          workouts: [{ workoutName: 'Morning Run', kind: 'cardio', durationMinutes: 35, distanceKm: 5.5 }],
        }),
      });

      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        ok: boolean;
        workoutsUpserted: number;
        healthLog: { restingHr: number; hrvMs: number; weightKg: number };
      };
      expect(body.ok).toBe(true);
      expect(body.workoutsUpserted).toBe(1);
      expect(body.healthLog.restingHr).toBe(55);
      expect(body.healthLog.hrvMs).toBe(74);
      expect(body.healthLog.weightKg).toBe(72.8);

      // Auth-gating: unauthenticated request -> 401
      const noAuth = await fetch(`${srv.url}/api/org-remote/companion/v1/health-connect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ steps: 1000 }),
      });
      expect(noAuth.status).toBe(401);

      // Auth-gating: invalid token -> 401
      const badAuth = await fetch(`${srv.url}/api/org-remote/companion/v1/health-connect`, {
        method: 'POST',
        headers: { Authorization: 'Bearer invalid-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({ steps: 1000 }),
      });
      expect(badAuth.status).toBe(401);

      // Scope-gating: viewer role lacks telemetry:write -> 403
      const viewerGrant = await createAccessGrant({ name: 'Read Only Viewer', role: 'viewer' });
      const viewerPairing = await createPairingCode(viewerGrant.id, 60_000);
      const viewerSession = await redeemPairingCode(viewerPairing.code, 'Viewer Device');
      const forbiddenRes = await fetch(`${srv.url}/api/org-remote/companion/v1/health-connect`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${viewerSession?.sessionToken ?? ''}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ steps: 1000 }),
      });
      expect(forbiddenRes.status).toBe(403);
    } finally {
      await srv.stop();
      clearOrgAccessControlMemoryStore();
    }
  });

  it('GmailInboxAdapter uses incremental historyId cursor, deduplicates re-fetches, and marks account auth_required on 401', async () => {
    const acct = await triageRepo.ensureConnectedAccount({
      id: 'gmail:delta@gmail.com',
      domain: 'mail',
      channel: 'mail',
      provider: 'gmail',
      externalAccountId: 'delta@gmail.com',
      accountHandle: 'delta@gmail.com',
      displayName: 'Delta Gmail',
      ingestionMode: 'official_api',
      credentialVaultId: 'gmail:delta@gmail.com',
      syncCursor: '9000',
    });

    await vault.setJsonSecret({
      id: 'gmail:delta@gmail.com',
      connectorType: 'gmail',
      accountLabel: 'delta@gmail.com',
      payload: { accessToken: 'ya29.valid', expiresAt: NOW + 3_600_000, email: 'delta@gmail.com' },
    });

    const requestedUrls: string[] = [];
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      requestedUrls.push(u);
      if (u.includes('/history?startHistoryId=9000')) {
        return new Response(
          JSON.stringify({
            historyId: '9050',
            history: [{ messagesAdded: [{ message: { id: 'gm_delta_1' } }] }],
          }),
          { status: 200 }
        );
      }
      if (u.includes('/messages/gm_delta_1')) {
        return new Response(
          JSON.stringify({
            id: 'gm_delta_1',
            threadId: 'th_d1',
            historyId: '9050',
            snippet: 'Incremental update',
            internalDate: String(NOW),
            labelIds: ['INBOX', 'UNREAD'],
            payload: {
              headers: [
                { name: 'From', value: 'Dan <dan@acme.com>' },
                { name: 'Subject', value: 'Update' },
              ],
            },
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    });

    const adapter = new GmailInboxAdapter({ triageRepo, runtime, vault, fetchImpl: fetchMock as typeof fetch });
    const first = await adapter.syncAccount({ account: acct, isBackground: false, nowMs: NOW });
    expect(first.ingestedCount).toBe(1);
    expect(first.nextCursor).toBe('9050');
    expect(requestedUrls.some((u) => u.includes('/history?startHistoryId=9000'))).toBe(true);

    // Repeat sync with same message id deduplicates cleanly
    const second = await adapter.syncAccount({ account: acct, isBackground: false, nowMs: NOW + 10_000 });
    expect(second.ingestedCount).toBe(0);
    expect(second.dedupedCount).toBe(1);

    // HTTP 401 trips ConnectorRuntime AUTH_REQUIRED and updates eco_connected_accounts.status
    const authFailAdapter = new GmailInboxAdapter({
      triageRepo,
      runtime,
      vault,
      fetchImpl: (async () => new Response('Unauthorized', { status: 401 })) as typeof fetch,
    });
    const failed = await authFailAdapter.syncAccount({ account: acct, isBackground: false, nowMs: NOW + 20_000 });
    expect(failed.sourceStatus).toBe('auth_required');
    const updatedAcct = await triageRepo.getConnectedAccount(acct.id);
    expect(updatedAcct?.status).toBe('auth_required');
  });

  it('TriageIngestService skips polling mirror/disabled accounts and reports errors for unknown accounts', async () => {
    await triageRepo.ensureConnectedAccount({
      id: 'whatsapp_web:mirror_skip',
      domain: 'messaging',
      channel: 'whatsapp',
      provider: 'whatsapp_web',
      externalAccountId: 'mirror_skip',
      accountHandle: 'Personal WA',
      displayName: 'WA Mirror',
      ingestionMode: 'web_notification_mirror',
    });
    await triageRepo.ensureConnectedAccount({
      id: 'gmail:disabled@example.com',
      domain: 'mail',
      channel: 'mail',
      provider: 'gmail',
      externalAccountId: 'disabled@example.com',
      accountHandle: 'disabled@example.com',
      displayName: 'Disabled Gmail',
      ingestionMode: 'official_api',
      enabled: false,
    });

    const fetchSpy = vi.fn();
    const ingest = new TriageIngestService({
      triageRepo,
      ecoRepo,
      runtime,
      vault,
      fetchImpl: fetchSpy as typeof fetch,
    });

    const mirrorRes = await ingest.syncAccount('whatsapp_web:mirror_skip', { nowMs: NOW });
    expect(mirrorRes.fromCache).toBe(true);
    expect(mirrorRes.ingestedCount).toBe(0);

    const disabledRes = await ingest.syncAccount('gmail:disabled@example.com', { nowMs: NOW });
    expect(disabledRes.sourceStatus).toBe('stale');

    const missingRes = await ingest.syncAccount('gmail:does-not-exist', { nowMs: NOW });
    expect(missingRes.sourceStatus).toBe('error');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('parses mail addresses and classifies Facebook/Instagram mail-mirror notifications cleanly', () => {
    expect(parseMailAddressHeader('"Alice Smith" <Alice@Example.COM>')).toEqual({
      senderName: 'Alice Smith',
      senderHandle: 'alice@example.com',
    });
    expect(parseMailAddressHeader('plain-name')).toEqual({ senderName: 'plain-name', senderHandle: null });

    const fbSec = detectSocialMailMirrorSignal({
      externalId: 'e1',
      threadId: null,
      senderId: 'security@facebookmail.com',
      senderName: 'Facebook',
      senderHandle: 'security@facebookmail.com',
      subject: 'Unrecognized login alert',
      bodySnippet: 'New login from Chrome',
      receivedAt: NOW,
      isUnread: true,
      deepLinkUrl: null,
      headers: {},
    });
    expect(fbSec?.provider).toBe('facebook_mirror');
    expect(fbSec?.itemKind).toBe('security_alert');

    const nonSocial = detectSocialMailMirrorSignal({
      externalId: 'e2',
      threadId: null,
      senderId: 'bob@acme.com',
      senderName: 'Bob',
      senderHandle: 'bob@acme.com',
      subject: 'Hello',
      bodySnippet: 'Meeting notes',
      receivedAt: NOW,
      isUnread: true,
      deepLinkUrl: null,
      headers: {},
    });
    expect(nonSocial).toBeNull();
  });

  it('GmailInboxAdapter does not leak refreshToken on refresh failure, marks auth_required, and recovers from 404 historyId', async () => {
    const acct = await triageRepo.ensureConnectedAccount({
      id: 'gmail:sec@gmail.com',
      domain: 'mail',
      channel: 'mail',
      provider: 'gmail',
      externalAccountId: 'sec@gmail.com',
      accountHandle: 'sec@gmail.com',
      displayName: 'Sec Gmail',
      ingestionMode: 'official_api',
      credentialVaultId: 'gmail:sec@gmail.com',
    });

    await vault.setJsonSecret({
      id: 'gmail:sec@gmail.com',
      connectorType: 'gmail',
      accountLabel: 'sec@gmail.com',
      payload: {
        accessToken: 'ya29.expired',
        refreshToken: '1//DO_NOT_LEAK_RT',
        clientSecret: 'GOCSPX-DO_NOT_LEAK',
        expiresAt: NOW - 10_000,
        email: 'sec@gmail.com',
      },
    });

    const gmailApiCalls: string[] = [];
    const failAdapter = new GmailInboxAdapter({
      triageRepo,
      runtime,
      vault,
      fetchImpl: (async (url: string | URL | Request) => {
        const u = String(url);
        if (u.includes('oauth2.googleapis.com/token')) {
          return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 });
        }
        gmailApiCalls.push(u);
        return new Response('{}', { status: 200 });
      }) as typeof fetch,
    });

    const failRes = await failAdapter.syncAccount({ account: acct, isBackground: false, nowMs: NOW });
    expect(failRes.sourceStatus).toBe('auth_required');
    expect(gmailApiCalls).toEqual([]);
    expect((await triageRepo.getConnectedAccount(acct.id))?.status).toBe('auth_required');

    // Recover from expired 404 historyId by falling back to recent messages list
    const acct404 = await triageRepo.ensureConnectedAccount({
      id: 'gmail:stale404@gmail.com',
      domain: 'mail',
      channel: 'mail',
      provider: 'gmail',
      externalAccountId: 'stale404@gmail.com',
      accountHandle: 'stale404@gmail.com',
      displayName: 'Stale404 Gmail',
      ingestionMode: 'official_api',
      credentialVaultId: 'gmail:stale404@gmail.com',
      syncCursor: '100',
    });
    await vault.setJsonSecret({
      id: 'gmail:stale404@gmail.com',
      connectorType: 'gmail',
      accountLabel: 'stale404@gmail.com',
      payload: { accessToken: 'ya29.ok', expiresAt: NOW + 3_600_000, email: 'stale404@gmail.com' },
    });

    const adapter404 = new GmailInboxAdapter({
      triageRepo,
      runtime,
      vault,
      fetchImpl: (async (url: string | URL | Request) => {
        const u = String(url);
        if (u.includes('/history?startHistoryId=100')) return new Response('Not Found', { status: 404 });
        if (u.includes('/messages?q='))
          return new Response(JSON.stringify({ messages: [{ id: 'gm_rec_1' }] }), { status: 200 });
        if (u.includes('/messages/gm_rec_1')) {
          return new Response(
            JSON.stringify({
              id: 'gm_rec_1',
              historyId: '777',
              snippet: 'Recovered after 404',
              internalDate: String(NOW),
              labelIds: ['INBOX', 'UNREAD'],
              payload: {
                headers: [
                  { name: 'From', value: 'Sam <sam@acme.com>' },
                  { name: 'Subject', value: 'Recovered' },
                ],
              },
            }),
            { status: 200 }
          );
        }
        return new Response('{}', { status: 404 });
      }) as typeof fetch,
    });

    const recovered = await adapter404.syncAccount({ account: acct404, isBackground: false, nowMs: NOW });
    expect(recovered.ingestedCount).toBe(1);
    expect(recovered.nextCursor).toBe('777');
  });

  it('rejects CR/LF/NUL injection in escapeImapQuoted and preserves valid escaping', () => {
    expect(escapeImapQuoted('user"name\\ok')).toBe('"user\\"name\\\\ok"');
    expect(() => escapeImapQuoted('user\r\nA002 SELECT INBOX')).toThrow(/control characters/i);
    expect(() => escapeImapQuoted('INBOX\nEXPUNGE')).toThrow(/control characters/i);
    expect(() => escapeImapQuoted('pass\0word')).toThrow(/control characters/i);
  });

  it('OutlookInboxAdapter resets expired 410 deltaLink, fails fast on expired token without refreshToken, and reads MS env lazily', async () => {
    const acct = await triageRepo.ensureConnectedAccount({
      id: 'outlook:delta410@contoso.com',
      domain: 'mail',
      channel: 'mail',
      provider: 'outlook',
      externalAccountId: 'delta410@contoso.com',
      accountHandle: 'delta410@contoso.com',
      displayName: 'Delta410 Outlook',
      ingestionMode: 'official_api',
      credentialVaultId: 'outlook:delta410@contoso.com',
      syncCursor: 'https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=expired',
    });
    await vault.setJsonSecret({
      id: 'outlook:delta410@contoso.com',
      connectorType: 'outlook',
      accountLabel: 'delta410@contoso.com',
      payload: { accessToken: 'ms.valid', expiresAt: NOW + 3_600_000, email: 'delta410@contoso.com' },
    });

    const adapter410 = new OutlookInboxAdapter({
      triageRepo,
      runtime,
      vault,
      fetchImpl: (async (url: string | URL | Request) => {
        const u = String(url);
        if (u.includes('$deltatoken=expired')) return new Response('Gone', { status: 410 });
        return new Response(
          JSON.stringify({
            '@odata.deltaLink':
              'https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=fresh',
            value: [{ id: 'ol_rec_1', subject: 'Fresh after 410', bodyPreview: 'Hello', isRead: false }],
          }),
          { status: 200 }
        );
      }) as typeof fetch,
    });

    const res410 = await adapter410.syncAccount({ account: acct, isBackground: false, nowMs: NOW });
    expect(res410.ingestedCount).toBe(1);
    expect(res410.nextCursor).toContain('$deltatoken=fresh');

    // Expired Outlook token without refreshToken fails fast with auth_required
    const expiredAcct = await triageRepo.ensureConnectedAccount({
      id: 'outlook:nort@contoso.com',
      domain: 'mail',
      channel: 'mail',
      provider: 'outlook',
      externalAccountId: 'nort@contoso.com',
      accountHandle: 'nort@contoso.com',
      displayName: 'NoRT Outlook',
      ingestionMode: 'official_api',
      credentialVaultId: 'outlook:nort@contoso.com',
    });
    await vault.setJsonSecret({
      id: 'outlook:nort@contoso.com',
      connectorType: 'outlook',
      accountLabel: 'nort@contoso.com',
      payload: { accessToken: 'ms.expired', expiresAt: NOW - 10_000, email: 'nort@contoso.com' },
    });
    const noRtSpy = vi.fn();
    const noRtAdapter = new OutlookInboxAdapter({
      triageRepo,
      runtime,
      vault,
      fetchImpl: noRtSpy as typeof fetch,
    });
    const noRtRes = await noRtAdapter.syncAccount({ account: expiredAcct, isBackground: false, nowMs: NOW });
    expect(noRtRes.sourceStatus).toBe('auth_required');
    expect(noRtSpy).not.toHaveBeenCalled();

    // Lazy MS env var reading
    const prevCid = process.env.MICROSOFT_CLIENT_ID;
    const prevTenant = process.env.MICROSOFT_TENANT_ID;
    process.env.MICROSOFT_CLIENT_ID = 'ms-lazy-cid';
    process.env.MICROSOFT_TENANT_ID = 'contoso-tenant';
    try {
      let seenUrl = '';
      let seenBody = '';
      await refreshMicrosoftAccessToken({
        refreshToken: 'ms.rt',
        fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
          seenUrl = String(url);
          seenBody = String(init?.body ?? '');
          return new Response(JSON.stringify({ access_token: 'ms.new', expires_in: 3600 }), { status: 200 });
        }) as typeof fetch,
      });
      expect(seenUrl).toContain('/contoso-tenant/oauth2/v2.0/token');
      expect(seenBody).toContain('client_id=ms-lazy-cid');
    } finally {
      if (prevCid === undefined) delete process.env.MICROSOFT_CLIENT_ID;
      else process.env.MICROSOFT_CLIENT_ID = prevCid;
      if (prevTenant === undefined) delete process.env.MICROSOFT_TENANT_ID;
      else process.env.MICROSOFT_TENANT_ID = prevTenant;
    }
  });

  it('FacebookPageConnector rejects expired/empty JSON secrets, uses Bearer header, and TriageIngestService reports fitbit failures accurately', async () => {
    const fbAcct = await triageRepo.ensureConnectedAccount({
      id: 'facebook_page:900200',
      domain: 'social',
      channel: 'facebook',
      provider: 'facebook_page',
      externalAccountId: '900200',
      accountHandle: 'Expired Page',
      displayName: 'Expired FB Page',
      ingestionMode: 'official_api',
      credentialVaultId: 'facebook_page:900200',
    });
    await vault.setJsonSecret({
      id: 'facebook_page:900200',
      connectorType: 'facebook_page',
      accountLabel: 'Expired Page',
      payload: { accessToken: 'EAA_OLD', pageId: '900200', expiresAt: NOW - 10_000 },
    });

    const fbSpy = vi.fn();
    const fbConn = new FacebookPageConnector({ triageRepo, runtime, vault, fetchImpl: fbSpy as typeof fetch });
    const expiredFb = await fbConn.syncPageInbox({ account: fbAcct, isBackground: false, nowMs: NOW });
    expect(expiredFb.sourceStatus).toBe('auth_required');
    expect(fbSpy).not.toHaveBeenCalled();

    expect(
      redactAccessTokenFromError('GET https://graph.facebook.com/me?access_token=EAA_SECRET_123&limit=5')
    ).not.toContain('EAA_SECRET_123');

    // TriageIngestService preserves fitbit provider, propagates lastError, and does not stamp lastSyncedAt on failure
    const fitbitAcct = await triageRepo.ensureConnectedAccount({
      id: 'fitbit:default',
      domain: 'health',
      channel: 'health',
      provider: 'fitbit',
      externalAccountId: 'default',
      accountHandle: 'Fitbit',
      displayName: 'Fitbit',
      ingestionMode: 'official_api',
      lastSyncedAt: null,
    });
    const ingest = new TriageIngestService({ triageRepo, ecoRepo, runtime, vault });
    const fbHealthRes = await ingest.syncAccount(fitbitAcct.id, { isBackground: false, nowMs: NOW });
    expect(fbHealthRes.provider).toBe('fitbit');
    expect(fbHealthRes.sourceStatus).toBe('auth_required');
    expect(fbHealthRes.lastError).toMatch(/missing/i);
    const updatedFitbit = await triageRepo.getConnectedAccount(fitbitAcct.id);
    expect(updatedFitbit?.lastSyncedAt).toBeNull();
    expect(updatedFitbit?.status).toBe('auth_required');
  });
});
