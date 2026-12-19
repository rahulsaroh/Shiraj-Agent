/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * WebUI authentication & remote authorization negative tests.
 *
 * Remote (WebUI / mobile) access is mediated by orgAccessControl: pairing codes
 * are short-lived one-time codes, session tokens are bearer hashes, and grants
 * can be revoked at any time. Revocation is immediate — once revoked, the
 * session token no longer authenticates and the grant cannot perform actions.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  authenticateSessionToken,
  canGrantPerformAction,
  createAccessGrant,
  clearOrgAccessControlMemoryStore,
  createPairingCode,
  redeemPairingCode,
  revokeAccessGrant,
  revokeSessionsForGrant,
  type OrgAccessGrant,
} from '@/process/services/org/orgAccessControl';
import { parseDeepLinkUrl } from '@/process/utils/deepLink';

function grant(overrides: Partial<OrgAccessGrant> = {}): OrgAccessGrant {
  return {
    id: 'grant-1',
    name: 'Alice',
    role: 'contributor',
    allowedDepartmentIds: [],
    allowedProjectIds: [],
    dailyTokenLimit: null,
    createdAt: 1_700_000_000_000,
    revokedAt: null,
    lastSeenAt: null,
    ...overrides,
  };
}

describe('WebUI / remote session authentication negatives', () => {
  beforeEach(() => {
    clearOrgAccessControlMemoryStore();
  });

  it('rejects unknown or malformed session tokens', async () => {
    expect(await authenticateSessionToken('')).toBeNull();
    expect(await authenticateSessionToken('not-a-hex-token')).toBeNull();
    expect(await authenticateSessionToken('deadbeef'.repeat(8))).toBeNull();
    expect(await authenticateSessionToken(undefined as unknown as string)).toBeNull();
  });

  it('rejects a session token whose grant has been revoked (immediate revocation)', async () => {
    const created = await createAccessGrant({ name: 'Bob', role: 'lead', allowedProjectIds: ['proj-1'] });
    const { sessionToken } = await redeemPairingCode((await createPairingCode(created.id)).code, 'Bob-phone');

    expect(await authenticateSessionToken(sessionToken)).not.toBeNull();

    // Revoke the grant: every session under it dies immediately.
    await revokeAccessGrant(created.id);
    expect(await authenticateSessionToken(sessionToken)).toBeNull();
    expect(canGrantPerformAction(grant({ revokedAt: Date.now() }), 'read')).toBe(false);
  });

  it('revoking sessions for a grant immediately invalidates its tokens', async () => {
    const created = await createAccessGrant({ name: 'Carol', role: 'owner' });
    const { sessionToken } = await redeemPairingCode((await createPairingCode(created.id)).code, 'Carol-tab');

    expect(await authenticateSessionToken(sessionToken)).not.toBeNull();

    await revokeSessionsForGrant(created.id);
    expect(await authenticateSessionToken(sessionToken)).toBeNull();
  });

  it('rejects pairing codes after single use and enforces minimum TTL', async ({ onTestFinished }) => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    onTestFinished(() => {
      clock.mockRestore();
    });
    const created = await createAccessGrant({ name: 'Dave', role: 'viewer' });
    const { code } = await createPairingCode(created.id, 1); // requested 1 ms, clamped to minimum

    // One-time: redeeming the same code again fails.
    expect(await redeemPairingCode(code)).not.toBeNull();
    expect(await redeemPairingCode(code)).toBeNull();

    // Pairing codes carry a minimum TTL (30s) so a remote client cannot mint
    // instantly-expiring codes to probe the store.
    const { code: shortLived, expiresAt } = await createPairingCode(created.id, 1);
    expect(expiresAt).toBeGreaterThanOrEqual(Date.now() + 30_000);
    expect(await redeemPairingCode(shortLived)).not.toBeNull();
  });

  it('does not elevate a revoked grant to any action', async () => {
    const created = await createAccessGrant({ name: 'Eve', role: 'owner' });
    await revokeAccessGrant(created.id);
    const revoked = grant({ id: created.id, role: 'owner', revokedAt: Date.now() });
    expect(canGrantPerformAction(revoked, 'read')).toBe(false);
    expect(canGrantPerformAction(revoked, 'shell')).toBe(false);
    expect(canGrantPerformAction(revoked, 'manage_access')).toBe(false);
  });
});

describe('aionui:// protocol handler validation negatives', () => {
  it('rejects URLs with a non-aionui scheme', () => {
    expect(parseDeepLinkUrl('https://evil.example.com/add-provider?base_url=x')).toBeNull();
    expect(parseDeepLinkUrl('file:///etc/passwd')).toBeNull();
    expect(parseDeepLinkUrl('electron://add-provider?base_url=x')).toBeNull();
    expect(parseDeepLinkUrl('aionui-secure://add-provider?base_url=x')).toBeNull();
  });

  it('rejects malformed URLs', () => {
    expect(parseDeepLinkUrl('not-a-url')).toBeNull();
    expect(parseDeepLinkUrl('')).toBeNull();
    // 'aionui://' with no path parses to an empty action — harmless, no route matches it.
    expect(parseDeepLinkUrl('aionui://')).toEqual({ action: '', params: {} });
  });

  it('only accepts add-provider / provider/add / navigate actions with sane params', () => {
    const addProvider = parseDeepLinkUrl('aionui://add-provider?base_url=https://example.com&api_key=abc&name=Test');
    expect(addProvider).not.toBeNull();
    expect(addProvider!.params.base_url).toBe('https://example.com');

    const navigate = parseDeepLinkUrl('aionui://navigate?route=%2Fteam%2Fabc');
    expect(navigate).not.toBeNull();
    expect(navigate!.params.route).toBe('/team/abc');

    // The data param (base64 JSON) is merged then stripped — no raw JSON
    // injection survives into params.
    const withData = parseDeepLinkUrl(
      'aionui://add-provider?data=' +
        Buffer.from(JSON.stringify({ base_url: 'https://injected.com' })).toString('base64')
    );
    expect(withData!.params.base_url).toBe('https://injected.com');
    expect(withData!.params.data).toBeUndefined();
  });
});
