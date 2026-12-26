/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { EcoCompanionDevice, EcoSheetSyncBinding, EcoSocialChannel } from '@/common/ecosystem/types';
import {
  ALLOWED_GOOGLE_WORKSPACE_SERVICES,
  ONBOARDING_STATE_STORAGE_KEY,
  createDefaultOnboardingState,
  isAllowedConnectorCredentialType,
  isGoogleWorkspaceServiceId,
  isOnboardingStepId,
  mergeOnboardingState,
  normalizeStoredOnboardingState,
  type ConnectGoogleWorkspaceInput,
  type ConnectGoogleWorkspaceResult,
  type ConnectorCredentialSummary,
  type GoogleWorkspaceServiceId,
  type LegacyOnboardingHint,
  type OnboardingLiveConnections,
  type OnboardingResetOptions,
  type OnboardingSnapshot,
  type OnboardingState,
  type OnboardingStatePatch,
  type SaveConnectorCredentialInput,
} from '@/common/ecosystem/onboardingTypes';
import { createLogger } from '@/common/utils/logger';
import {
  connectorCredentialVault,
  type ConnectorCredentialRecord,
  type ConnectorCredentialVault,
} from '../connectors/connectorCredentialVault';
import { connectorRuntime, type ConnectorRuntime } from '../connectors/connectorRuntime';
import type { ISqliteDriver } from '../database/drivers/ISqliteDriver';
import {
  GOOGLE_BASE_IDENTITY_SCOPES,
  GOOGLE_SERVICE_SCOPE_MAP,
  loginWithGoogleInBrowser,
  type GoogleOAuthOptions,
  type GoogleOAuthResult,
} from '../oauth/googleOAuthService';
import { ecosystemRepository, type EcosystemRepository } from './ecosystemRepository';
import { setSqliteBudget } from '../org/orgBudgetGuard';
import type { PersonalAccountProvider } from '@/common/triage/types';
import { TriageRepository } from '../triage/triageRepository';

const logger = createLogger('onboardingService');

const CREDENTIAL_ID_PATTERN = /^[a-zA-Z0-9._:@-]{1,128}$/;

export type OnboardingServiceDeps = {
  repo?: EcosystemRepository;
  vault?: ConnectorCredentialVault;
  runtime?: ConnectorRuntime;
  db?: ISqliteDriver;
  googleOAuthLogin?: (options?: GoogleOAuthOptions) => Promise<GoogleOAuthResult>;
  now?: () => number;
};

/** Pick only safe metadata fields so a decrypted secret can never leak out of main process. */
export function toConnectorCredentialSummary(record: ConnectorCredentialRecord): ConnectorCredentialSummary {
  return {
    id: record.id,
    connectorType: record.connectorType,
    accountLabel: record.accountLabel,
    scopes: [...record.scopes],
    expiresAt: record.expiresAt,
    updatedAt: record.updatedAt,
    hasSecret: record.hasSecret,
    storageMode: record.storageMode,
  };
}

/** Validate a `SaveConnectorCredentialInput` payload strictly before touching the vault. */
export function validateSaveConnectorCredentialInput(input: unknown): SaveConnectorCredentialInput {
  if (!input || typeof input !== 'object') {
    throw new Error('Credential payload must be an object.');
  }
  const raw = input as Record<string, unknown>;
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!id || !CREDENTIAL_ID_PATTERN.test(id)) {
    throw new Error('Invalid credential id format.');
  }
  if (!isAllowedConnectorCredentialType(raw.connectorType)) {
    throw new Error(`Unsupported connectorType: ${String(raw.connectorType)}`);
  }

  const hasPlainSecret = typeof raw.secret === 'string' && raw.secret.trim().length > 0;
  const hasJsonPayload =
    raw.payload !== undefined &&
    raw.payload !== null &&
    typeof raw.payload === 'object' &&
    !Array.isArray(raw.payload) &&
    Object.keys(raw.payload as Record<string, unknown>).length > 0;

  if (!hasPlainSecret && !hasJsonPayload) {
    throw new Error('Either a non-empty secret string or a non-empty payload object is required.');
  }
  if (hasPlainSecret && hasJsonPayload) {
    throw new Error('Provide either secret or payload, not both.');
  }

  const accountLabel = typeof raw.accountLabel === 'string' ? raw.accountLabel.trim().slice(0, 160) : '';
  const scopes = Array.isArray(raw.scopes)
    ? raw.scopes.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).map((s) => s.trim())
    : [];
  const expiresAt = typeof raw.expiresAt === 'number' && Number.isFinite(raw.expiresAt) ? raw.expiresAt : null;

  return {
    id,
    connectorType: raw.connectorType,
    accountLabel,
    ...(hasPlainSecret ? { secret: (raw.secret as string).trim() } : {}),
    ...(hasJsonPayload ? { payload: raw.payload as Record<string, unknown> } : {}),
    scopes,
    expiresAt,
  };
}

/** Validate and deduplicate requested Google Workspace services. */
export function validateGoogleWorkspaceServices(input: unknown): GoogleWorkspaceServiceId[] {
  const rawServices = input && typeof input === 'object' ? (input as Record<string, unknown>).services : undefined;
  if (!Array.isArray(rawServices) || rawServices.length === 0) {
    throw new Error(`At least one Google service is required (${ALLOWED_GOOGLE_WORKSPACE_SERVICES.join(', ')}).`);
  }
  const unique = new Set<GoogleWorkspaceServiceId>();
  for (const svc of rawServices) {
    if (!isGoogleWorkspaceServiceId(svc)) {
      throw new Error(`Unsupported Google Workspace service: ${String(svc)}`);
    }
    unique.add(svc);
  }
  return Array.from(unique);
}

/**
 * Main-process service owning durable onboarding v2 state (`org_state`),
 * safe write-only connector credential storage (`ConnectorCredentialVault`),
 * Google Workspace browser OAuth persistence, and live non-secret connection probes.
 */
export class OnboardingService {
  private static instance: OnboardingService | null = null;
  private readonly repo: EcosystemRepository;
  private readonly vault: ConnectorCredentialVault;
  private readonly runtime: ConnectorRuntime;
  private readonly injectedDb?: ISqliteDriver;
  private readonly googleOAuthLogin: (options?: GoogleOAuthOptions) => Promise<GoogleOAuthResult>;
  private readonly nowFn: () => number;

  constructor(deps?: OnboardingServiceDeps) {
    this.repo = deps?.repo ?? ecosystemRepository;
    this.vault = deps?.vault ?? connectorCredentialVault;
    this.runtime = deps?.runtime ?? connectorRuntime;
    this.injectedDb = deps?.db;
    this.googleOAuthLogin = deps?.googleOAuthLogin ?? loginWithGoogleInBrowser;
    this.nowFn = deps?.now ?? Date.now;
  }

  public static getInstance(): OnboardingService {
    if (!OnboardingService.instance) {
      OnboardingService.instance = new OnboardingService();
    }
    return OnboardingService.instance;
  }

  private async getDriver(): Promise<ISqliteDriver> {
    const db = this.injectedDb ?? (await this.repo.getDriver());
    db.exec(`
      CREATE TABLE IF NOT EXISTS org_state (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
    return db;
  }

  private async readStoredState(legacyHint?: LegacyOnboardingHint | null): Promise<OnboardingState> {
    const now = this.nowFn();
    const db = await this.getDriver();
    const row = db.prepare('SELECT value FROM org_state WHERE key = ?').get(ONBOARDING_STATE_STORAGE_KEY) as
      | { value: string }
      | undefined;

    if (!row?.value) {
      // Legacy users ALWAYS start v2 at `not_started`; only safe profile/theme hints are retained.
      return createDefaultOnboardingState(legacyHint, now);
    }

    try {
      const parsed = JSON.parse(row.value) as unknown;
      return normalizeStoredOnboardingState(parsed, now);
    } catch (err) {
      logger.warn('[OnboardingService] Corrupt stored onboarding JSON; falling back to defaults:', err);
      return createDefaultOnboardingState(legacyHint, now);
    }
  }

  private async writeStoredState(state: OnboardingState): Promise<void> {
    const db = await this.getDriver();
    db.prepare(
      `INSERT INTO org_state (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(ONBOARDING_STATE_STORAGE_KEY, JSON.stringify(state), state.updatedAt);
  }

  /** Detect live connection metadata across SQLite and vault without ever exposing secrets. */
  public async detectLiveConnections(): Promise<OnboardingLiveConnections> {
    const db = await this.getDriver();

    let masterRootPath: string | null = null;
    try {
      const masterRow = db.prepare('SELECT value FROM org_state WHERE key = ?').get('master_root') as
        | { value: string }
        | undefined;
      if (masterRow?.value) {
        const trimmed = masterRow.value.trim();
        if (trimmed) {
          try {
            const parsed = JSON.parse(trimmed) as unknown;
            masterRootPath = typeof parsed === 'string' && parsed.trim() ? parsed.trim() : trimmed;
          } catch {
            masterRootPath = trimmed;
          }
        }
      }
    } catch {
      // org_state master_root optional
    }

    const rawCreds = await this.vault.listMetadata().catch((): ConnectorCredentialRecord[] => []);
    const credentials = rawCreds.map(toConnectorCredentialSummary);

    const connectedConnectors: Record<string, boolean> = {};
    for (const cred of credentials) {
      if (cred.hasSecret) {
        connectedConnectors[cred.connectorType] = true;
      }
    }

    try {
      const runtimeStates = this.runtime.listStates();
      for (const st of runtimeStates) {
        if (st.status === 'live' && st.circuitState === 'CLOSED') {
          connectedConnectors[st.connectorType] = true;
        }
      }
    } catch {
      // ConnectorRuntime optional in minimal test fixtures
    }

    const [channels, bindings, devices] = await Promise.all([
      this.repo.listSocialChannels().catch((): EcoSocialChannel[] => []),
      this.repo.listSheetBindings().catch((): EcoSheetSyncBinding[] => []),
      this.repo.listCompanionDevices(false).catch((): EcoCompanionDevice[] => []),
    ]);

    return {
      masterRootConfigured: Boolean(masterRootPath),
      masterRootPath,
      connectedConnectors,
      credentialCount: credentials.filter((c) => c.hasSecret).length,
      credentials,
      socialChannelsCount: channels.length,
      sheetBindingsCount: bindings.filter((b) => b.enabled).length,
      companionDevicesCount: devices.filter((d) => !d.revokedAt).length,
    };
  }

  /** Read current onboarding state + live connection metadata (zero secrets). */
  public async getOnboardingState(legacyHint?: LegacyOnboardingHint | null): Promise<OnboardingSnapshot> {
    const [state, liveConnections] = await Promise.all([
      this.readStoredState(legacyHint),
      this.detectLiveConnections(),
    ]);
    return { state, liveConnections };
  }

  /** Validate, merge, and persist an onboarding state patch. */
  public async saveOnboardingState(patch: OnboardingStatePatch): Promise<OnboardingSnapshot> {
    const now = this.nowFn();
    const current = await this.readStoredState();
    const next = mergeOnboardingState(current, patch ?? {}, now);
    await this.writeStoredState(next);

    // Sync overnight budget cap if explicitly updated in profile rhythm step
    if (patch?.profile?.overnightBudgetUsd !== undefined) {
      try {
        const db = await this.getDriver();
        setSqliteBudget('nightly', 'global', next.profile.overnightBudgetUsd, db);
      } catch (err) {
        logger.warn('[OnboardingService] Skipped overnight budget sync:', err);
      }
    }

    const liveConnections = await this.detectLiveConnections();
    return { state: next, liveConnections };
  }

  /** Re-open onboarding for Settings re-run without deleting existing credentials or providers. */
  public async resetOnboardingState(options?: OnboardingResetOptions): Promise<OnboardingSnapshot> {
    const now = this.nowFn();
    const current = await this.readStoredState();
    const preserveProfile = options?.preserveProfile !== false;
    const startStepId =
      options?.startStepId && isOnboardingStepId(options.startStepId) ? options.startStepId : 'profile_identity';
    const fresh = createDefaultOnboardingState(null, now);

    const next: OnboardingState = {
      ...fresh,
      status: 'in_progress',
      paused: false,
      currentStepId: startStepId,
      selectedPillars: preserveProfile ? [...current.selectedPillars] : fresh.selectedPillars,
      profile: preserveProfile ? { ...current.profile } : fresh.profile,
      startedAt: current.startedAt ?? now,
      completedAt: null,
      updatedAt: now,
    };

    await this.writeStoredState(next);
    const liveConnections = await this.detectLiveConnections();
    return { state: next, liveConnections };
  }

  private async markConnectorStateLive(
    connectorId: string,
    connectorType: string,
    label: string,
    now: number
  ): Promise<void> {
    try {
      await this.repo.upsertConnectorState({
        connectorId,
        connectorType,
        label: label || connectorType,
        status: 'live',
        circuitState: 'closed',
        lastSyncedAt: null,
        lastError: null,
        consecutiveFailures: 0,
        cooldownUntil: null,
        quotaUsed: 0,
        quotaLimit: null,
        recordCount: 0,
        updatedAt: now,
      });
    } catch (err) {
      logger.warn('[OnboardingService] Skipped connector_state upsert:', err);
    }

    try {
      this.runtime.markReauthenticated(connectorId, now);
    } catch {
      // ConnectorRuntime may not be bound to the same driver in minimal fixtures
    }
  }

  /** Write-only encrypted connector credential storage. Never returns secret material. */
  public async saveConnectorCredential(input: SaveConnectorCredentialInput): Promise<ConnectorCredentialSummary> {
    const validated = validateSaveConnectorCredentialInput(input);
    const now = this.nowFn();

    const record = validated.payload
      ? await this.vault.setJsonSecret({
          id: validated.id,
          connectorType: validated.connectorType,
          accountLabel: validated.accountLabel,
          scopes: validated.scopes,
          expiresAt: validated.expiresAt,
          payload: validated.payload,
        })
      : await this.vault.setCredential({
          id: validated.id,
          connectorType: validated.connectorType,
          accountLabel: validated.accountLabel,
          scopes: validated.scopes,
          expiresAt: validated.expiresAt,
          secret: validated.secret!,
        });

    await this.markConnectorStateLive(
      validated.id,
      validated.connectorType,
      validated.accountLabel || validated.connectorType,
      now
    );

    // Register multi-account Instagram / Facebook / Mail credentials in eco_connected_accounts
    if (
      validated.connectorType === 'instagram' ||
      validated.connectorType === 'facebook_page' ||
      validated.connectorType === 'gmail' ||
      validated.connectorType === 'outlook' ||
      validated.connectorType === 'imap'
    ) {
      try {
        const db = await this.getDriver();
        const triageRepo = new TriageRepository(db);
        const rawExternalId =
          (validated.payload && typeof validated.payload.igUserId === 'string' && validated.payload.igUserId.trim()) ||
          (validated.payload && typeof validated.payload.pageId === 'string' && validated.payload.pageId.trim()) ||
          (validated.id.includes(':') ? validated.id.slice(validated.id.indexOf(':') + 1) : validated.id);
        const isMail =
          validated.connectorType === 'gmail' ||
          validated.connectorType === 'outlook' ||
          validated.connectorType === 'imap';
        const isInstagram = validated.connectorType === 'instagram';
        const provider: PersonalAccountProvider = isInstagram
          ? validated.payload?.accountType === 'MEDIA_CREATOR'
            ? 'instagram_creator'
            : 'instagram_business'
          : validated.connectorType === 'facebook_page'
            ? 'facebook_page'
            : validated.connectorType === 'outlook'
              ? 'outlook'
              : validated.connectorType === 'imap'
                ? 'imap'
                : 'gmail';
        await triageRepo.ensureConnectedAccount({
          id: validated.id,
          domain: isMail ? 'mail' : 'social',
          channel: isMail ? 'mail' : isInstagram ? 'instagram' : 'facebook',
          provider,
          externalAccountId: rawExternalId,
          accountHandle: validated.accountLabel || rawExternalId,
          displayName: validated.accountLabel || rawExternalId,
          ingestionMode: validated.connectorType === 'imap' ? 'imap' : 'official_api',
          capabilities: ['read_notifications', 'read_messages'],
          autonomyMode: 'ask_all',
          credentialVaultId: validated.id,
          connectorId: validated.id,
          status: 'live',
        });
      } catch (err) {
        logger.warn('[OnboardingService] Skipped eco_connected_accounts sync:', err);
      }
    }

    return toConnectorCredentialSummary(record);
  }

  /** Delete a connector credential from vault and mark its runtime state unconnected. */
  public async deleteConnectorCredential(id: string): Promise<boolean> {
    const trimmed = typeof id === 'string' ? id.trim() : '';
    if (!trimmed || !CREDENTIAL_ID_PATTERN.test(trimmed)) {
      throw new Error('Invalid credential id format.');
    }
    const deleted = await this.vault.deleteCredential(trimmed);
    const now = this.nowFn();
    try {
      const db = await this.getDriver();
      db.prepare(`UPDATE connector_state SET status = 'unconnected', updated_at = ? WHERE connector_id = ?`).run(
        now,
        trimmed
      );
    } catch {
      // connector_state optional in minimal fixtures
    }
    try {
      const db = await this.getDriver();
      db.prepare(
        `UPDATE eco_connected_accounts
         SET enabled = 0, status = 'unconnected', updated_at = ?
         WHERE id = ? OR credential_vault_id = ?`
      ).run(now, trimmed, trimmed);
    } catch {
      // eco_connected_accounts optional in minimal fixtures
    }
    return deleted;
  }

  /**
   * Run Google OAuth in main process and persist tokens directly into `ConnectorCredentialVault`.
   * Raw access/refresh tokens never leave the main process.
   */
  public async connectGoogleWorkspace(input: ConnectGoogleWorkspaceInput): Promise<ConnectGoogleWorkspaceResult> {
    const services = validateGoogleWorkspaceServices(input);
    const scopes = new Set<string>(GOOGLE_BASE_IDENTITY_SCOPES);
    for (const svc of services) {
      for (const s of GOOGLE_SERVICE_SCOPE_MAP[svc]) {
        scopes.add(s);
      }
    }

    const oauthRes = await this.googleOAuthLogin({ scopes: Array.from(scopes) });
    if (!oauthRes.success || !oauthRes.accessToken) {
      throw new Error(oauthRes.error || 'Google sign-in was cancelled or returned no access token.');
    }

    const now = this.nowFn();
    const email = oauthRes.email || 'Google Account';
    const name = oauthRes.name || 'Google User';
    const expiresAt =
      typeof oauthRes.expiresIn === 'number' && Number.isFinite(oauthRes.expiresIn)
        ? now + oauthRes.expiresIn * 1000
        : null;

    const credentialIds: string[] = [];

    for (const svc of services) {
      if (svc === 'drive') {
        const id = 'google_drive:lifeos';
        await this.vault.setJsonSecret({
          id,
          connectorType: 'google_drive',
          accountLabel: email,
          scopes: [...GOOGLE_SERVICE_SCOPE_MAP.drive],
          expiresAt,
          payload: {
            accessToken: oauthRes.accessToken,
            refreshToken: oauthRes.refreshToken,
            expiresAt,
            accountLabel: email,
          },
        });
        await this.markConnectorStateLive(id, 'google_sheets', email, now);
        credentialIds.push(id);
      } else if (svc === 'gmail') {
        const normalizedEmail = email.includes('@') ? email.trim().toLowerCase() : 'default';
        const id = `gmail:${normalizedEmail}`;
        await this.vault.setJsonSecret({
          id,
          connectorType: 'gmail',
          accountLabel: email,
          scopes: [...GOOGLE_SERVICE_SCOPE_MAP.gmail],
          expiresAt,
          payload: {
            accessToken: oauthRes.accessToken,
            refreshToken: oauthRes.refreshToken,
            expiresAt,
            email,
          },
        });
        await this.markConnectorStateLive(id, 'gmail', email, now);
        try {
          const db = await this.getDriver();
          const triageRepo = new TriageRepository(db);
          await triageRepo.ensureConnectedAccount({
            id,
            domain: 'mail',
            channel: 'mail',
            provider: 'gmail',
            externalAccountId: normalizedEmail,
            accountHandle: email,
            displayName: name !== 'Google User' ? `${name} (${email})` : email,
            ingestionMode: 'official_api',
            capabilities: ['read_notifications', 'read_messages'],
            autonomyMode: 'ask_all',
            credentialVaultId: id,
            connectorId: id,
            status: 'live',
          });
        } catch (err) {
          logger.warn('[OnboardingService] Skipped eco_connected_accounts Gmail registration:', err);
        }
        credentialIds.push(id);
      } else if (svc === 'calendar') {
        const id = 'google_calendar:default';
        await this.vault.setJsonSecret({
          id,
          connectorType: 'google_calendar',
          accountLabel: email,
          scopes: [...GOOGLE_SERVICE_SCOPE_MAP.calendar],
          expiresAt,
          payload: {
            accessToken: oauthRes.accessToken,
            refreshToken: oauthRes.refreshToken,
            expiresAt,
            email,
          },
        });
        await this.markConnectorStateLive(id, 'google_calendar', email, now);
        credentialIds.push(id);
      } else if (svc === 'youtube') {
        const id = 'youtube:default';
        await this.vault.setJsonSecret({
          id,
          connectorType: 'youtube',
          accountLabel: email,
          scopes: [...GOOGLE_SERVICE_SCOPE_MAP.youtube],
          expiresAt,
          payload: {
            accessToken: oauthRes.accessToken,
            refreshToken: oauthRes.refreshToken,
            expiresAt,
          },
        });
        await this.markConnectorStateLive(id, 'youtube', email, now);
        credentialIds.push(id);
      }
    }

    return {
      email,
      name,
      grantedServices: services,
      credentialIds,
    };
  }
}

export const onboardingService = OnboardingService.getInstance();
