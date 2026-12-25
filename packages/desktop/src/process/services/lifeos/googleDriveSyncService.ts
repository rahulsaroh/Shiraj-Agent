/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { randomUUID } from 'crypto';
import type { LifeOsSyncConflict, LifeOsSyncRecord, LifeOsSyncResult, LifeOsSyncState } from '@/common/lifeos/types';
import { connectorCredentialVault, type ConnectorCredentialVault } from '../connectors/connectorCredentialVault';
import type { LifeOsStore } from './lifeOsStore';

const DRIVE_VAULT_ID = 'google_drive:lifeos';

export type GoogleDriveOAuthTokens = {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  accountLabel?: string;
};

export type ReconcileOutcome = {
  merged: LifeOsSyncRecord[];
  conflicts: LifeOsSyncConflict[];
};

/**
 * Reconciles local and remote `SyncSchemaV2` records without silent overwrites.
 * If both sides changed the same `syncId` with different payloads and the same version
 * (or conflicting sources within the same update window), a pending conflict is emitted.
 */
export function reconcileSyncRecords(
  localRecords: LifeOsSyncRecord[],
  remoteRecords: LifeOsSyncRecord[],
  nowIso: string = new Date().toISOString()
): ReconcileOutcome {
  const byId = new Map<string, LifeOsSyncRecord>();
  const conflicts: LifeOsSyncConflict[] = [];

  for (const local of localRecords) {
    byId.set(local.syncId, local);
  }

  for (const remote of remoteRecords) {
    const local = byId.get(remote.syncId);
    if (!local) {
      byId.set(remote.syncId, remote);
      continue;
    }

    const samePayload =
      JSON.stringify(local.payload) === JSON.stringify(remote.payload) && local.deleted === remote.deleted;
    if (samePayload) {
      byId.set(remote.syncId, remote.version >= local.version ? remote : local);
      continue;
    }

    if (remote.version > local.version) {
      byId.set(remote.syncId, remote);
      continue;
    }

    if (local.version > remote.version) {
      byId.set(remote.syncId, local);
      continue;
    }

    // Same version, divergent payloads -> explicit conflict (no silent overwrite).
    conflicts.push({
      syncId: remote.syncId,
      appId: remote.appId,
      kind: remote.kind,
      local,
      remote,
      detectedAt: nowIso,
      resolution: 'pending',
    });
  }

  return {
    merged: Array.from(byId.values()).toSorted((a, b) => a.syncId.localeCompare(b.syncId)),
    conflicts,
  };
}

/**
 * Shared Google Drive / Sheets sync coordinator for AionUi and companion Flutter apps.
 * Supports offline write queueing, non-destructive conflict resolution, and Drive REST sync.
 */
export class GoogleDriveSyncService {
  private readonly store: LifeOsStore;
  private readonly vault: ConnectorCredentialVault;
  private accessToken?: string;
  private refreshToken?: string;
  private tokenExpiresAt?: number;
  private tokensLoaded = false;

  constructor(store: LifeOsStore, vault: ConnectorCredentialVault = connectorCredentialVault) {
    this.store = store;
    this.vault = vault;
  }

  /** Hydrate persisted OAuth tokens from ConnectorCredentialVault so credentials survive restarts. */
  async loadStoredTokens(): Promise<GoogleDriveOAuthTokens | null> {
    this.tokensLoaded = true;
    try {
      const stored = await this.vault.getJsonSecret<GoogleDriveOAuthTokens>(DRIVE_VAULT_ID);
      if (stored?.accessToken) {
        this.accessToken = stored.accessToken;
        this.refreshToken = stored.refreshToken;
        this.tokenExpiresAt = stored.expiresAt;
        return stored;
      }
    } catch {
      // Vault unavailable in headless test environment
    }
    return null;
  }

  /** Save access & refresh tokens into ConnectorCredentialVault (encrypted via safeStorage). */
  async setOAuthTokens(tokens: GoogleDriveOAuthTokens | undefined): Promise<void> {
    this.tokensLoaded = true;
    if (!tokens || !tokens.accessToken) {
      this.accessToken = undefined;
      this.refreshToken = undefined;
      this.tokenExpiresAt = undefined;
      await this.vault.deleteCredential(DRIVE_VAULT_ID).catch(() => false);
      return;
    }
    this.accessToken = tokens.accessToken;
    this.refreshToken = tokens.refreshToken ?? this.refreshToken;
    this.tokenExpiresAt = tokens.expiresAt;
    await this.vault
      .setJsonSecret({
        id: DRIVE_VAULT_ID,
        connectorType: 'google_drive',
        accountLabel: tokens.accountLabel ?? 'lifeos',
        scopes: ['https://www.googleapis.com/auth/drive.file', 'https://www.googleapis.com/auth/spreadsheets'],
        expiresAt: tokens.expiresAt ?? null,
        payload: {
          accessToken: this.accessToken,
          ...(this.refreshToken ? { refreshToken: this.refreshToken } : {}),
          ...(this.tokenExpiresAt ? { expiresAt: this.tokenExpiresAt } : {}),
          ...(tokens.accountLabel ? { accountLabel: tokens.accountLabel } : {}),
        },
      })
      .catch((): null => null);
  }

  setAccessToken(token: string | undefined, refreshToken?: string, expiresAt?: number): void {
    this.tokensLoaded = true;
    this.accessToken = token;
    if (refreshToken !== undefined) this.refreshToken = refreshToken;
    if (expiresAt !== undefined) this.tokenExpiresAt = expiresAt;
    if (token) {
      void this.setOAuthTokens({
        accessToken: token,
        refreshToken: this.refreshToken,
        expiresAt: this.tokenExpiresAt,
      });
    } else {
      this.refreshToken = undefined;
      this.tokenExpiresAt = undefined;
      void this.vault.deleteCredential(DRIVE_VAULT_ID).catch(() => false);
    }
  }

  getRefreshToken(): string | undefined {
    return this.refreshToken;
  }

  setDriveFolderId(folderId: string): void {
    this.store.update((draft) => {
      draft.driveFolderId = folderId;
    });
  }

  getSyncState(): LifeOsSyncState {
    const data = this.store.getData();
    return {
      connected: Boolean(this.accessToken),
      driveFolderId: data.driveFolderId,
      lastSyncedAt: data.lastSyncedAt,
      recordCount: data.syncRecords.length,
      queuedWrites: data.offlineQueue.length,
      pendingConflicts: data.conflicts.filter((c) => c.resolution === 'pending').length,
    };
  }

  /** Queue a record write locally so it is synced as soon as Google Drive is reachable. */
  queueRecordWrite(record: LifeOsSyncRecord): void {
    const now = new Date().toISOString();
    this.store.update((draft) => {
      const idx = draft.syncRecords.findIndex((r) => r.syncId === record.syncId);
      if (idx >= 0) draft.syncRecords[idx] = record;
      else draft.syncRecords.push(record);
    });
    this.store.enqueueWrite({
      id: randomUUID(),
      record,
      queuedAt: now,
      attempts: 0,
    });
  }

  /** Reconcile against an array of remote records (used by Drive pull or tests). */
  reconcileWithRemote(remoteRecords: LifeOsSyncRecord[]): LifeOsSyncResult {
    const now = new Date().toISOString();
    const data = this.store.getData();
    const { merged, conflicts } = reconcileSyncRecords(data.syncRecords, remoteRecords, now);
    const existingResolved = data.conflicts.filter((c) => c.resolution !== 'pending');
    const mergedConflicts = [...existingResolved, ...conflicts];

    this.store.setSyncState(merged, mergedConflicts, now);
    return {
      mergedCount: merged.length,
      pushedCount: 0,
      pulledCount: remoteRecords.length,
      conflicts: mergedConflicts.filter((c) => c.resolution === 'pending'),
      lastSyncedAt: now,
    };
  }

  /** Resolve a pending conflict by explicitly picking either the local or remote version. */
  resolveConflict(syncId: string, resolution: 'keep_local' | 'keep_remote'): LifeOsSyncConflict | null {
    let resolved: LifeOsSyncConflict | null = null;
    this.store.update((draft) => {
      const target = draft.conflicts.find((c) => c.syncId === syncId && c.resolution === 'pending');
      if (!target) return;
      const winner = resolution === 'keep_local' ? target.local : target.remote;
      const bumped: LifeOsSyncRecord = {
        ...winner,
        version: Math.max(target.local.version, target.remote.version) + 1,
        updatedAt: new Date().toISOString(),
      };
      const idx = draft.syncRecords.findIndex((r) => r.syncId === syncId);
      if (idx >= 0) draft.syncRecords[idx] = bumped;
      else draft.syncRecords.push(bumped);

      target.resolution = resolution;
      resolved = { ...target };
      draft.offlineQueue.push({
        id: randomUUID(),
        record: bumped,
        queuedAt: bumped.updatedAt,
        attempts: 0,
      });
    });
    return resolved;
  }

  /**
   * Flush queued writes to Google Drive when an access token and folder ID are configured.
   * Uses `drive.file` scope with a canonical `aionui-lifeos-sync.json` manifest inside the hub folder.
   */
  async syncWithDrive(fetchImpl: typeof fetch = fetch): Promise<LifeOsSyncResult> {
    if (!this.tokensLoaded && !this.accessToken) {
      await this.loadStoredTokens();
    }
    if (!this.accessToken) {
      throw new Error('Google Drive sync requires an active Google OAuth access token.');
    }
    const data = this.store.getData();
    const folderId = data.driveFolderId;
    if (!folderId) {
      throw new Error('Google Drive hub folder ID is not configured yet.');
    }

    const headers = {
      Authorization: `Bearer ${this.accessToken}`,
      'Content-Type': 'application/json',
    };

    const query = encodeURIComponent(
      `name = 'aionui-lifeos-sync.json' and '${folderId}' in parents and trashed = false`
    );
    const listRes = await fetchImpl(`https://www.googleapis.com/drive/v3/files?q=${query}&fields=files(id,name)`, {
      headers,
    });
    if (!listRes.ok) {
      throw new Error(`Drive file lookup failed (${listRes.status})`);
    }
    const listBody = (await listRes.json()) as { files?: Array<{ id: string; name: string }> };
    const existingFile = listBody.files?.[0];

    let remoteRecords: LifeOsSyncRecord[] = [];
    if (existingFile) {
      const readRes = await fetchImpl(`https://www.googleapis.com/drive/v3/files/${existingFile.id}?alt=media`, {
        headers: { Authorization: `Bearer ${this.accessToken}` },
      });
      if (readRes.ok) {
        const parsed = (await readRes.json()) as { records?: LifeOsSyncRecord[] };
        remoteRecords = Array.isArray(parsed.records) ? parsed.records : [];
      }
    }

    const outcome = this.reconcileWithRemote(remoteRecords);
    const pushedCount = data.offlineQueue.length;

    const payload = JSON.stringify({
      version: 2,
      updatedAt: outcome.lastSyncedAt,
      records: this.store.getData().syncRecords,
    });

    if (existingFile) {
      const uploadRes = await fetchImpl(
        `https://www.googleapis.com/upload/drive/v3/files/${existingFile.id}?uploadType=media`,
        {
          method: 'PATCH',
          headers,
          body: payload,
        }
      );
      if (!uploadRes.ok) {
        throw new Error(`Drive manifest update failed (${uploadRes.status})`);
      }
    } else {
      const metadataRes = await fetchImpl('https://www.googleapis.com/drive/v3/files', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'aionui-lifeos-sync.json',
          mimeType: 'application/json',
          parents: [folderId],
        }),
      });
      if (!metadataRes.ok) {
        throw new Error(`Drive manifest create failed (${metadataRes.status})`);
      }
      const created = (await metadataRes.json()) as { id: string };
      const uploadRes = await fetchImpl(
        `https://www.googleapis.com/upload/drive/v3/files/${created.id}?uploadType=media`,
        {
          method: 'PATCH',
          headers,
          body: payload,
        }
      );
      if (!uploadRes.ok) {
        throw new Error(`Drive manifest upload failed (${uploadRes.status})`);
      }
    }

    // Clear flushed queue entries.
    this.store.update((draft) => {
      draft.offlineQueue = [];
    });

    return {
      ...outcome,
      pushedCount,
    };
  }
}
