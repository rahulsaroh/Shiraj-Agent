/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import { createInMemoryTestDb } from '../../pipeline/testDbHelper';
import { ConnectorCredentialVault, type CredentialCipher } from '@process/services/connectors/connectorCredentialVault';
import { ConnectorRuntime } from '@process/services/connectors/connectorRuntime';
import { EcosystemRepository } from '@process/services/ecosystem/ecosystemRepository';
import { OnboardingService } from '@process/services/ecosystem/onboardingService';
import { getOvernightBudgetCap } from '@process/services/org/orgBudgetGuard';
import {
  GOOGLE_BASE_IDENTITY_SCOPES,
  GOOGLE_SERVICE_SCOPE_MAP,
  resolveGoogleOAuthScopes,
  type GoogleOAuthOptions,
  type GoogleOAuthResult,
} from '@process/services/oauth/googleOAuthService';

function createMockCipher(): CredentialCipher {
  return {
    isAvailable: () => true,
    encrypt: (plain: string) => Buffer.from(`ENC::${plain}`, 'utf8').toString('base64'),
    decrypt: (cipher: string) => {
      const decoded = Buffer.from(cipher, 'base64').toString('utf8');
      if (!decoded.startsWith('ENC::')) throw new Error('invalid cipher');
      return decoded.slice('ENC::'.length);
    },
  };
}

describe('OnboardingService (SQLite persistence, vault security & Google Workspace OAuth)', () => {
  let db: ISqliteDriver;
  let repo: EcosystemRepository;
  let vault: ConnectorCredentialVault;
  let runtime: ConnectorRuntime;
  let nowTs: number;

  beforeEach(() => {
    db = createInMemoryTestDb();
    repo = new EcosystemRepository(db);
    vault = new ConnectorCredentialVault({ driver: db, cipher: createMockCipher() });
    runtime = new ConnectorRuntime({ driver: db });
    nowTs = 1_750_000_000_000;
  });

  afterEach(() => {
    db.close();
    vi.restoreAllMocks();
  });

  function createService(googleOAuthLogin?: (options?: GoogleOAuthOptions) => Promise<GoogleOAuthResult>) {
    return new OnboardingService({
      db,
      repo,
      vault,
      runtime,
      googleOAuthLogin,
      now: () => nowTs,
    });
  }

  it('starts fresh and legacy-hinted users at not_started while preserving safe theme hint', async () => {
    const svc = createService();
    const snap = await svc.getOnboardingState({
      theme: 'dark',
      masterFolder: '/legacy/org',
      defaultAgent: 'claude',
    });

    expect(snap.state.status).toBe('not_started');
    expect(snap.state.completedAt).toBeNull();
    expect(snap.state.profile.theme).toBe('dark');
    expect(snap.liveConnections.masterRootConfigured).toBe(false);
    expect(snap.liveConnections.credentialCount).toBe(0);
  });

  it('persists onboarding state to SQLite org_state and syncs overnight budget cap', async () => {
    const svc1 = createService();
    const saved = await svc1.saveOnboardingState({
      markStepCompleted: 'profile_identity',
      currentStepId: 'profile_rhythm',
      profile: {
        displayName: 'Rahul',
        roleFocus: 'Founder / Builder',
        timezone: 'Asia/Kolkata',
        morningBriefingHour: 7,
        overnightBudgetUsd: 8.5,
      },
    });

    expect(saved.state.status).toBe('in_progress');
    expect(saved.state.profile.displayName).toBe('Rahul');
    expect(saved.state.profile.overnightBudgetUsd).toBe(8.5);

    // Reload from a fresh OnboardingService instance against the same SQLite DB
    const svc2 = createService();
    const reloaded = await svc2.getOnboardingState({ theme: 'light' });
    expect(reloaded.state.status).toBe('in_progress');
    expect(reloaded.state.currentStepId).toBe('profile_rhythm');
    expect(reloaded.state.completedSteps).toEqual(['profile_identity']);
    expect(reloaded.state.profile.displayName).toBe('Rahul');
    expect(reloaded.state.profile.timezone).toBe('Asia/Kolkata');

    // Overnight budget cap synced into SQLite budgets table & orgBudgetGuard
    expect(getOvernightBudgetCap(db)).toBe(8.5);
    const budgets = await repo.getBudgets();
    const nightly = budgets.find((b) => b.scopeType === 'nightly');
    expect(nightly?.amountUsd).toBe(8.5);

    // Master root stored in org_state is surfaced in liveConnections
    db.prepare(`INSERT INTO org_state (key, value, updated_at) VALUES ('master_root', ?, ?)`).run(
      JSON.stringify('/workspace/org-root'),
      nowTs
    );
    const withMaster = await svc2.getOnboardingState();
    expect(withMaster.liveConnections.masterRootConfigured).toBe(true);
    expect(withMaster.liveConnections.masterRootPath).toBe('/workspace/org-root');
  });

  it('resets onboarding for Settings re-run without deleting existing credentials', async () => {
    const svc = createService();
    await svc.saveConnectorCredential({
      id: 'github:default',
      connectorType: 'github',
      accountLabel: 'rahul-dev',
      secret: 'ghp_superSecretToken123',
    });
    await svc.saveOnboardingState({
      status: 'completed',
      markStepCompleted: 'github_account',
      profile: { displayName: 'Rahul', theme: 'dark' },
    });

    nowTs += 5_000;
    const reset = await svc.resetOnboardingState({ preserveProfile: true, startStepId: 'google_workspace' });
    expect(reset.state.status).toBe('in_progress');
    expect(reset.state.paused).toBe(false);
    expect(reset.state.completedAt).toBeNull();
    expect(reset.state.currentStepId).toBe('google_workspace');
    expect(reset.state.profile.displayName).toBe('Rahul');
    expect(reset.state.profile.theme).toBe('dark');

    // Existing vault credentials remain intact
    expect(reset.liveConnections.connectedConnectors.github).toBe(true);
    expect(reset.liveConnections.credentialCount).toBe(1);
    const decrypted = await vault.getCredential('github:default');
    expect(decrypted?.secret).toBe('ghp_superSecretToken123');
  });

  it('enforces connectorType allowlist, encrypts at rest, and never leaks secrets over IPC', async () => {
    const svc = createService();

    // Reject unallowlisted connectorType
    await expect(
      svc.saveConnectorCredential({
        id: 'evil:1',
        connectorType: 'arbitrary_exec' as never,
        secret: 'abc',
      })
    ).rejects.toThrow(/Unsupported connectorType/);

    // Reject empty secret & payload
    await expect(
      svc.saveConnectorCredential({
        id: 'github:default',
        connectorType: 'github',
        secret: '   ',
      })
    ).rejects.toThrow(/non-empty secret/);

    // Reject providing both secret and payload
    await expect(
      svc.saveConnectorCredential({
        id: 'github:default',
        connectorType: 'github',
        secret: 'ghp_123',
        payload: { token: 'ghp_123' },
      })
    ).rejects.toThrow(/not both/);

    // Valid plain secret write (GitHub PAT)
    const ghSummary = await svc.saveConnectorCredential({
      id: 'github:default',
      connectorType: 'github',
      accountLabel: 'rahul',
      secret: 'ghp_TOP_SECRET_PAT_999',
      scopes: ['repo', 'read:user'],
    });
    expect(ghSummary.id).toBe('github:default');
    expect(ghSummary.hasSecret).toBe(true);
    expect(ghSummary.storageMode).toBe('custom_cipher');
    expect('secret' in ghSummary).toBe(false);
    expect(JSON.stringify(ghSummary)).not.toContain('ghp_TOP_SECRET_PAT_999');

    // Valid JSON payload write (Instagram Graph token)
    const igSummary = await svc.saveConnectorCredential({
      id: 'instagram:default',
      connectorType: 'instagram',
      accountLabel: '@rahul_builds',
      payload: { accessToken: 'IGQ_SECRET_TOKEN_XYZ', igUserId: '17841400' },
    });
    expect(igSummary.id).toBe('instagram:default');
    expect('secret' in igSummary).toBe(false);
    expect('payload' in igSummary).toBe(false);
    expect(JSON.stringify(igSummary)).not.toContain('IGQ_SECRET_TOKEN_XYZ');

    // Verify raw SQLite table has no plaintext secret
    const rawRows = db.prepare('SELECT id, encrypted_blob FROM connector_credentials').all() as Array<{
      id: string;
      encrypted_blob: string;
    }>;
    for (const row of rawRows) {
      expect(row.encrypted_blob).not.toContain('ghp_TOP_SECRET_PAT_999');
      expect(row.encrypted_blob).not.toContain('IGQ_SECRET_TOKEN_XYZ');
    }

    // Verify getOnboardingState liveConnections exposes metadata only, never secrets
    const snap = await svc.getOnboardingState();
    expect(snap.liveConnections.connectedConnectors.github).toBe(true);
    expect(snap.liveConnections.connectedConnectors.instagram).toBe(true);
    expect(snap.liveConnections.credentialCount).toBe(2);
    expect(JSON.stringify(snap)).not.toContain('ghp_TOP_SECRET_PAT_999');
    expect(JSON.stringify(snap)).not.toContain('IGQ_SECRET_TOKEN_XYZ');

    // Verify deleteConnectorCredential removes secret and marks connector unconnected
    const deleted = await svc.deleteConnectorCredential('github:default');
    expect(deleted).toBe(true);
    expect(await vault.getCredential('github:default')).toBeNull();
    const stateRow = db.prepare('SELECT status FROM connector_state WHERE connector_id = ?').get('github:default') as {
      status: string;
    };
    expect(stateRow.status).toBe('unconnected');
  });

  it('connectGoogleWorkspace persists OAuth tokens in main-process vault without returning raw tokens', async () => {
    const loginSpy = vi.fn(
      async (_opts?: GoogleOAuthOptions): Promise<GoogleOAuthResult> => ({
        success: true,
        email: 'rahul@example.com',
        name: 'Rahul',
        accessToken: 'ya29.SUPER_SECRET_ACCESS_TOKEN',
        refreshToken: '1//SUPER_SECRET_REFRESH_TOKEN',
        expiresIn: 3600,
      })
    );

    const svc = createService(loginSpy);
    const result = await svc.connectGoogleWorkspace({
      services: ['gmail', 'calendar', 'drive', 'youtube'],
    });

    // Verify exact scopes passed to browser OAuth
    expect(loginSpy).toHaveBeenCalledTimes(1);
    const requestedScopes = loginSpy.mock.calls[0]?.[0]?.scopes ?? [];
    for (const expectedScope of [
      ...GOOGLE_BASE_IDENTITY_SCOPES,
      ...GOOGLE_SERVICE_SCOPE_MAP.gmail,
      ...GOOGLE_SERVICE_SCOPE_MAP.calendar,
      ...GOOGLE_SERVICE_SCOPE_MAP.drive,
      ...GOOGLE_SERVICE_SCOPE_MAP.youtube,
    ]) {
      expect(requestedScopes).toContain(expectedScope);
    }

    // Verify returned result contains ONLY safe metadata — zero token leakage
    expect(result).toEqual({
      email: 'rahul@example.com',
      name: 'Rahul',
      grantedServices: ['gmail', 'calendar', 'drive', 'youtube'],
      credentialIds: ['gmail:rahul@example.com', 'google_calendar:default', 'google_drive:lifeos', 'youtube:default'],
    });
    expect(JSON.stringify(result)).not.toContain('ya29.SUPER_SECRET_ACCESS_TOKEN');
    expect(JSON.stringify(result)).not.toContain('1//SUPER_SECRET_REFRESH_TOKEN');

    // Verify exact vault payload formats expected by connectors:
    // 1. gmail:<email> -> structured JSON payload with accessToken + refreshToken (multi-account Gmail)
    const gmailJson = await vault.getJsonSecret<{ accessToken: string; refreshToken: string; email: string }>(
      'gmail:rahul@example.com'
    );
    expect(gmailJson?.accessToken).toBe('ya29.SUPER_SECRET_ACCESS_TOKEN');
    expect(gmailJson?.refreshToken).toBe('1//SUPER_SECRET_REFRESH_TOKEN');
    expect(gmailJson?.email).toBe('rahul@example.com');

    // 2. google_drive:lifeos -> JSON payload (googleSheetsSyncEngine.ts)
    const driveJson = await vault.getJsonSecret<{ accessToken: string; refreshToken: string }>('google_drive:lifeos');
    expect(driveJson?.accessToken).toBe('ya29.SUPER_SECRET_ACCESS_TOKEN');
    expect(driveJson?.refreshToken).toBe('1//SUPER_SECRET_REFRESH_TOKEN');

    // 3. youtube:default -> JSON payload (youtubeConnector.ts)
    const ytJson = await vault.getJsonSecret<{ accessToken: string; refreshToken: string }>('youtube:default');
    expect(ytJson?.accessToken).toBe('ya29.SUPER_SECRET_ACCESS_TOKEN');

    // 4. google_calendar:default -> JSON payload
    const calJson = await vault.getJsonSecret<{ accessToken: string; email: string }>('google_calendar:default');
    expect(calJson?.accessToken).toBe('ya29.SUPER_SECRET_ACCESS_TOKEN');
    expect(calJson?.email).toBe('rahul@example.com');
  });

  it('rejects invalid Google Workspace service lists and propagates OAuth cancellation', async () => {
    const cancelledLogin = vi.fn(
      async (): Promise<GoogleOAuthResult> => ({
        success: false,
        error: 'Authentication cancelled by user',
      })
    );
    const svc = createService(cancelledLogin);

    await expect(svc.connectGoogleWorkspace({ services: [] })).rejects.toThrow(/At least one Google service/);
    await expect(svc.connectGoogleWorkspace({ services: ['unknown' as never] })).rejects.toThrow(
      /Unsupported Google Workspace service/
    );
    await expect(svc.connectGoogleWorkspace({ services: ['gmail'] })).rejects.toThrow(/Authentication cancelled/);
  });

  it('resolveGoogleOAuthScopes supports default, custom, and extraScopes deduplication', () => {
    const defaults = resolveGoogleOAuthScopes();
    expect(defaults).toContain('https://www.googleapis.com/auth/drive.file');
    expect(defaults).toContain('https://www.googleapis.com/auth/spreadsheets');

    const custom = resolveGoogleOAuthScopes({
      scopes: ['https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/gmail.readonly'],
      extraScopes: ['https://www.googleapis.com/auth/calendar.readonly'],
    });
    expect(custom).toEqual([
      'https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/calendar.readonly',
    ]);
  });
});
