/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import path from 'node:path';
import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import { getDataPath } from '@process/utils';
import { createLogger } from '@/common/utils/logger';

const logger = createLogger('connectorCredentialVault');

export type ConnectorCredentialRecord = {
  id: string;
  connectorType: string;
  accountLabel: string;
  scopes: string[];
  expiresAt: number | null;
  updatedAt: number;
  hasSecret: boolean;
  storageMode: 'safeStorage' | 'session_memory' | 'custom_cipher';
};

export type StoredCredentialSecret = ConnectorCredentialRecord & {
  secret: string;
};

export type SetCredentialInput = {
  id: string;
  connectorType: string;
  accountLabel?: string;
  secret: string;
  scopes?: string[];
  expiresAt?: number | null;
};

export type CredentialCipher = {
  isAvailable: () => boolean;
  encrypt: (plaintext: string) => string;
  decrypt: (cipherPayload: string) => string;
};

type CredentialRow = {
  id: string;
  connector_type: string;
  account_label: string;
  encrypted_blob: string;
  scopes: string | null;
  expires_at: number | null;
  updated_at: number;
};

function loadElectronSafeStorage(): {
  isEncryptionAvailable: () => boolean;
  encryptString: (plainText: string) => Buffer;
  decryptString: (encrypted: Buffer) => string;
} | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as {
      safeStorage?: {
        isEncryptionAvailable?: () => boolean;
        encryptString?: (plainText: string) => Buffer;
        decryptString?: (encrypted: Buffer) => string;
      };
    };
    const ss = electron?.safeStorage;
    if (
      ss &&
      typeof ss.isEncryptionAvailable === 'function' &&
      typeof ss.encryptString === 'function' &&
      typeof ss.decryptString === 'function'
    ) {
      return {
        isEncryptionAvailable: () => Boolean(ss.isEncryptionAvailable!()),
        encryptString: (p: string) => ss.encryptString!(p),
        decryptString: (b: Buffer) => ss.decryptString!(b),
      };
    }
  } catch {
    // Headless or Vitest environment without Electron runtime
  }
  return null;
}

/**
 * Shared main-process encrypted credential vault backed by Electron safeStorage
 * (Windows DPAPI / macOS Keychain / Linux libsecret) and SQLite `connector_credentials`.
 *
 * Security invariant:
 * - When `safeStorage.isEncryptionAvailable()` is true, secrets are persisted as
 *   `safe:<base64>` encrypted blobs in SQLite.
 * - When `safeStorage` is unavailable (e.g. Vitest or headless Linux without a
 *   keyring), plaintext is NEVER written to SQLite; it stays strictly in volatile
 *   process memory with an opaque `session_mem:<id>` marker in SQLite.
 * - `listMetadata()` NEVER returns decrypted secret strings.
 */
export class ConnectorCredentialVault {
  private static instance: ConnectorCredentialVault | null = null;
  private driver: ISqliteDriver | null = null;
  private schemaReady = false;
  private readonly sessionMemory = new Map<string, string>();
  private customCipher: CredentialCipher | null = null;

  constructor(options?: { driver?: ISqliteDriver; cipher?: CredentialCipher }) {
    if (options?.driver) this.driver = options.driver;
    if (options?.cipher) this.customCipher = options.cipher;
  }

  public static getInstance(): ConnectorCredentialVault {
    if (!ConnectorCredentialVault.instance) {
      ConnectorCredentialVault.instance = new ConnectorCredentialVault();
    }
    return ConnectorCredentialVault.instance;
  }

  public setDriverForTests(driver: ISqliteDriver | null, cipher?: CredentialCipher | null): void {
    this.driver = driver;
    this.schemaReady = false;
    this.sessionMemory.clear();
    if (cipher !== undefined) {
      this.customCipher = cipher;
    }
  }

  private async getDriver(): Promise<ISqliteDriver | null> {
    if (this.driver) {
      this.ensureBootstrapTable(this.driver);
      return this.driver;
    }
    // Avoid creating production DB files under Vitest unless explicitly injected.
    if ((process.env.VITEST === 'true' || process.env.NODE_ENV === 'test') && !process.versions?.electron) {
      return null;
    }
    try {
      const { BetterSqlite3Driver } = await import('@process/services/database/drivers/BetterSqlite3Driver');
      const dbPath = path.join(getDataPath(), 'aionui.db');
      this.driver = new BetterSqlite3Driver(dbPath);
      this.ensureBootstrapTable(this.driver);
      return this.driver;
    } catch (err) {
      logger.warn('[ConnectorCredentialVault] SQLite driver unavailable; using session memory fallback:', err);
      return null;
    }
  }

  private ensureBootstrapTable(db: ISqliteDriver): void {
    if (this.schemaReady) return;
    db.exec(`
      CREATE TABLE IF NOT EXISTS connector_credentials (
        id TEXT PRIMARY KEY,
        connector_type TEXT NOT NULL,
        account_label TEXT NOT NULL DEFAULT '',
        encrypted_blob TEXT NOT NULL,
        scopes TEXT,
        expires_at INTEGER,
        created_at INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_connector_credentials_type
        ON connector_credentials(connector_type);
    `);
    try {
      const cols = db.prepare('PRAGMA table_info(connector_credentials)').all() as Array<{ name: string }>;
      if (!cols.some((c) => c.name === 'created_at')) {
        db.exec('ALTER TABLE connector_credentials ADD COLUMN created_at INTEGER NOT NULL DEFAULT 0');
      }
    } catch {
      // Ignore pragma inspection errors on non-standard drivers
    }
    this.schemaReady = true;
  }

  private encryptSecret(
    id: string,
    plaintext: string
  ): { blob: string; mode: ConnectorCredentialRecord['storageMode'] } {
    if (!plaintext) {
      return { blob: '', mode: 'session_memory' };
    }

    if (this.customCipher && this.customCipher.isAvailable()) {
      return { blob: `custom:${this.customCipher.encrypt(plaintext)}`, mode: 'custom_cipher' };
    }

    const ss = loadElectronSafeStorage();
    if (ss && ss.isEncryptionAvailable()) {
      const encrypted = ss.encryptString(plaintext);
      return { blob: `safe:${encrypted.toString('base64')}`, mode: 'safeStorage' };
    }

    // Refuse plaintext disk persistence: keep strictly in volatile memory.
    this.sessionMemory.set(id, plaintext);
    return { blob: `session_mem:${id}`, mode: 'session_memory' };
  }

  private decryptSecret(blob: string): { secret: string; mode: ConnectorCredentialRecord['storageMode'] } {
    if (!blob) return { secret: '', mode: 'session_memory' };

    if (blob.startsWith('custom:') && this.customCipher && this.customCipher.isAvailable()) {
      try {
        return { secret: this.customCipher.decrypt(blob.slice('custom:'.length)), mode: 'custom_cipher' };
      } catch {
        return { secret: '', mode: 'custom_cipher' };
      }
    }

    if (blob.startsWith('safe:')) {
      const ss = loadElectronSafeStorage();
      if (ss && ss.isEncryptionAvailable()) {
        try {
          const raw = Buffer.from(blob.slice('safe:'.length), 'base64');
          return { secret: ss.decryptString(raw), mode: 'safeStorage' };
        } catch (err) {
          logger.warn('[ConnectorCredentialVault] Failed to decrypt safeStorage payload:', err);
          return { secret: '', mode: 'safeStorage' };
        }
      }
      return { secret: '', mode: 'safeStorage' };
    }

    if (blob.startsWith('session_mem:')) {
      const key = blob.slice('session_mem:'.length);
      return { secret: this.sessionMemory.get(key) ?? '', mode: 'session_memory' };
    }

    // Reject unrecognized/plaintext blobs defensively
    return { secret: '', mode: 'session_memory' };
  }

  private inferStorageMode(blob: string): ConnectorCredentialRecord['storageMode'] {
    if (blob.startsWith('safe:')) return 'safeStorage';
    if (blob.startsWith('custom:')) return 'custom_cipher';
    return 'session_memory';
  }

  private parseScopes(raw: string | null): string[] {
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === 'string') : [];
    } catch {
      return [];
    }
  }

  /** Store or update an encrypted credential. */
  public async setCredential(input: SetCredentialInput): Promise<ConnectorCredentialRecord> {
    const id = input.id.trim();
    const connectorType = input.connectorType.trim();
    if (!id || !connectorType) {
      throw new Error('Credential id and connectorType are required.');
    }
    const accountLabel = (input.accountLabel ?? '').trim();
    const scopes = Array.isArray(input.scopes) ? input.scopes : [];
    const expiresAt = typeof input.expiresAt === 'number' && Number.isFinite(input.expiresAt) ? input.expiresAt : null;
    const now = Date.now();
    const { blob, mode } = this.encryptSecret(id, input.secret);

    const db = await this.getDriver();
    if (db) {
      db.prepare(
        `INSERT INTO connector_credentials (id, connector_type, account_label, encrypted_blob, scopes, expires_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           connector_type = excluded.connector_type,
           account_label = excluded.account_label,
           encrypted_blob = excluded.encrypted_blob,
           scopes = excluded.scopes,
           expires_at = excluded.expires_at,
           updated_at = excluded.updated_at`
      ).run(id, connectorType, accountLabel, blob, JSON.stringify(scopes), expiresAt, now, now);
    } else if (input.secret) {
      this.sessionMemory.set(id, input.secret);
    }

    return {
      id,
      connectorType,
      accountLabel,
      scopes,
      expiresAt,
      updatedAt: now,
      hasSecret: Boolean(input.secret),
      storageMode: mode,
    };
  }

  /** Retrieve and decrypt a credential by ID. Main-process only. */
  public async getCredential(id: string): Promise<StoredCredentialSecret | null> {
    const db = await this.getDriver();
    if (!db) {
      const mem = this.sessionMemory.get(id);
      if (!mem) return null;
      return {
        id,
        connectorType: id.split(':')[0] || 'unknown',
        accountLabel: '',
        scopes: [],
        expiresAt: null,
        updatedAt: Date.now(),
        hasSecret: true,
        storageMode: 'session_memory',
        secret: mem,
      };
    }

    const row = db.prepare('SELECT * FROM connector_credentials WHERE id = ?').get(id) as CredentialRow | undefined;
    if (!row) return null;

    const { secret, mode } = this.decryptSecret(row.encrypted_blob);
    return {
      id: row.id,
      connectorType: row.connector_type,
      accountLabel: row.account_label,
      scopes: this.parseScopes(row.scopes),
      expiresAt: row.expires_at ?? null,
      updatedAt: Number(row.updated_at),
      hasSecret: Boolean(secret),
      storageMode: mode,
      secret,
    };
  }

  /** Store a structured JSON secret payload (e.g. OAuth accessToken + refreshToken). */
  public async setJsonSecret<T extends Record<string, unknown>>(
    input: Omit<SetCredentialInput, 'secret'> & { payload: T }
  ): Promise<ConnectorCredentialRecord> {
    return this.setCredential({
      id: input.id,
      connectorType: input.connectorType,
      accountLabel: input.accountLabel,
      scopes: input.scopes,
      expiresAt: input.expiresAt,
      secret: JSON.stringify(input.payload),
    });
  }

  /** Retrieve and parse a structured JSON secret payload. */
  public async getJsonSecret<T extends Record<string, unknown>>(id: string): Promise<T | null> {
    const cred = await this.getCredential(id);
    if (!cred?.secret) return null;
    try {
      const parsed = JSON.parse(cred.secret) as unknown;
      return parsed && typeof parsed === 'object' ? (parsed as T) : null;
    } catch {
      return null;
    }
  }

  /** List credential metadata only (NEVER includes decrypted secrets). */
  public async listMetadata(connectorType?: string): Promise<ConnectorCredentialRecord[]> {
    const db = await this.getDriver();
    if (!db) return [];
    const rows = (
      connectorType
        ? db
            .prepare('SELECT * FROM connector_credentials WHERE connector_type = ? ORDER BY updated_at DESC')
            .all(connectorType)
        : db.prepare('SELECT * FROM connector_credentials ORDER BY updated_at DESC').all()
    ) as CredentialRow[];

    return rows.map((row) => ({
      id: row.id,
      connectorType: row.connector_type,
      accountLabel: row.account_label,
      scopes: this.parseScopes(row.scopes),
      expiresAt: row.expires_at ?? null,
      updatedAt: Number(row.updated_at),
      hasSecret: Boolean(row.encrypted_blob),
      storageMode: this.inferStorageMode(row.encrypted_blob),
    }));
  }

  /** Check whether a credential is expired (or within `skewMs` of expiry). */
  public async isExpired(id: string, skewMs = 120_000): Promise<boolean> {
    const db = await this.getDriver();
    if (!db) return false;
    const row = db.prepare('SELECT expires_at FROM connector_credentials WHERE id = ?').get(id) as
      | { expires_at: number | null }
      | undefined;
    if (!row || row.expires_at == null) return false;
    return Date.now() + skewMs >= Number(row.expires_at);
  }

  /** Delete a credential from both SQLite and volatile session memory. */
  public async deleteCredential(id: string): Promise<boolean> {
    this.sessionMemory.delete(id);
    const db = await this.getDriver();
    if (!db) return true;
    const info = db.prepare('DELETE FROM connector_credentials WHERE id = ?').run(id);
    return (info.changes ?? 0) > 0;
  }

  public clearSessionMemory(): void {
    this.sessionMemory.clear();
  }
}

export const connectorCredentialVault = ConnectorCredentialVault.getInstance();
