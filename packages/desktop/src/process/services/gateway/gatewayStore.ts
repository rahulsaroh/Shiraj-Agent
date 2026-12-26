/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { app, safeStorage } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import type { GatewayAccount, GatewayCombo, GatewayTelemetryLog } from '@/common/types/gateway/gatewayTypes';

const MAX_SAVED_LOGS = 2000;
const ENCRYPTED_PREFIX = 'enc:v1:';
const LOG_WRITE_DEBOUNCE_MS = 500;

function canEncrypt(): boolean {
  try {
    return (
      typeof safeStorage !== 'undefined' &&
      typeof safeStorage.isEncryptionAvailable === 'function' &&
      safeStorage.isEncryptionAvailable()
    );
  } catch {
    return false;
  }
}

function encryptSecret(value: string): string {
  if (!value || value.startsWith(ENCRYPTED_PREFIX) || !canEncrypt()) {
    return value;
  }
  return `${ENCRYPTED_PREFIX}${safeStorage.encryptString(value).toString('base64')}`;
}

type UndecryptableSecrets = {
  apiKey?: string;
  refreshToken?: string;
};

type DecryptResult = {
  plaintext: string;
  wasEncrypted: boolean;
  decryptFailed: boolean;
  rawCiphertext?: string;
};

function decryptSecret(value: string): DecryptResult {
  if (!value || !value.startsWith(ENCRYPTED_PREFIX)) {
    return { plaintext: value, wasEncrypted: false, decryptFailed: false };
  }
  if (!canEncrypt()) {
    console.warn('[GatewayStore] Encrypted secret found but OS safeStorage encryption is unavailable');
    return { plaintext: '', wasEncrypted: true, decryptFailed: true, rawCiphertext: value };
  }
  try {
    const buf = Buffer.from(value.slice(ENCRYPTED_PREFIX.length), 'base64');
    return { plaintext: safeStorage.decryptString(buf), wasEncrypted: true, decryptFailed: false };
  } catch (err) {
    console.error('[GatewayStore] Failed to decrypt stored secret:', err);
    return { plaintext: '', wasEncrypted: true, decryptFailed: true, rawCiphertext: value };
  }
}

function serializeAccountForDisk(account: GatewayAccount, preserved?: UndecryptableSecrets): GatewayAccount {
  const copy: GatewayAccount = {
    ...account,
    apiKey: !account.apiKey && preserved?.apiKey ? preserved.apiKey : encryptSecret(account.apiKey),
  };
  if (account.oauth) {
    copy.oauth = {
      ...account.oauth,
      refreshToken:
        !account.oauth.refreshToken && preserved?.refreshToken
          ? preserved.refreshToken
          : account.oauth.refreshToken
            ? encryptSecret(account.oauth.refreshToken)
            : account.oauth.refreshToken,
    };
  }
  return copy;
}

function writeFileAtomicSync(filePath: string, data: string): void {
  const tmpFile = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}.tmp`;
  try {
    fs.writeFileSync(tmpFile, data, { encoding: 'utf-8', mode: 0o600 });
    fs.renameSync(tmpFile, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    } catch {
      // Ignore temp cleanup error
    }
    throw err;
  }
}

async function writeFileAtomicAsync(filePath: string, data: string): Promise<void> {
  const tmpFile = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}.tmp`;
  try {
    await fs.promises.writeFile(tmpFile, data, { encoding: 'utf-8', mode: 0o600 });
    await fs.promises.rename(tmpFile, filePath);
  } catch (err) {
    try {
      await fs.promises.unlink(tmpFile);
    } catch {
      // Ignore temp cleanup error
    }
    throw err;
  }
}

export class GatewayStore {
  private baseDir: string;
  private configFile: string;
  private logsFile: string;

  private accounts: Map<string, GatewayAccount> = new Map();
  private undecryptableSecrets: Map<string, UndecryptableSecrets> = new Map();
  private combos: Map<string, GatewayCombo> = new Map();
  private logs: GatewayTelemetryLog[] = [];
  private logWriteTimer: ReturnType<typeof setTimeout> | null = null;
  private logWriteInFlight: Promise<void> | null = null;
  private logWriteDirty = false;

  constructor() {
    if (typeof app !== 'undefined' && app.getPath) {
      this.baseDir = path.join(app.getPath('userData'), 'gateway');
    } else {
      this.baseDir = path.join(process.cwd(), 'temp', 'gateway');
    }

    this.configFile = path.join(this.baseDir, 'gateway-config.json');
    this.logsFile = path.join(this.baseDir, 'gateway-logs.json');

    this.ensureDir();
    this.load();

    if (typeof app !== 'undefined' && typeof app.on === 'function') {
      app.on('will-quit', () => {
        this.flushLogsSync();
      });
    }
  }

  private ensureDir(): void {
    if (!fs.existsSync(this.baseDir)) {
      fs.mkdirSync(this.baseDir, { recursive: true });
    }
  }

  private load(): void {
    let shouldMigrateConfig = false;
    try {
      if (fs.existsSync(this.configFile)) {
        const raw = fs.readFileSync(this.configFile, 'utf-8');
        const data = JSON.parse(raw);
        if (Array.isArray(data.accounts)) {
          this.accounts.clear();
          this.undecryptableSecrets.clear();
          const encryptionReady = canEncrypt();
          for (const rawAcc of data.accounts as GatewayAccount[]) {
            const acc: GatewayAccount = { ...rawAcc };
            const preserved: UndecryptableSecrets = {};
            if (typeof acc.apiKey === 'string' && acc.apiKey.length > 0) {
              const decoded = decryptSecret(acc.apiKey);
              acc.apiKey = decoded.plaintext;
              if (decoded.decryptFailed && decoded.rawCiphertext) {
                preserved.apiKey = decoded.rawCiphertext;
              } else if (!decoded.wasEncrypted && encryptionReady) {
                shouldMigrateConfig = true;
              }
            }
            if (acc.oauth?.refreshToken) {
              const decodedRefresh = decryptSecret(acc.oauth.refreshToken);
              acc.oauth = { ...acc.oauth, refreshToken: decodedRefresh.plaintext };
              if (decodedRefresh.decryptFailed && decodedRefresh.rawCiphertext) {
                preserved.refreshToken = decodedRefresh.rawCiphertext;
              } else if (!decodedRefresh.wasEncrypted && encryptionReady) {
                shouldMigrateConfig = true;
              }
            }
            if (preserved.apiKey || preserved.refreshToken) {
              this.undecryptableSecrets.set(acc.id, preserved);
            }
            this.accounts.set(acc.id, acc);
          }
        }
        if (Array.isArray(data.combos)) {
          this.combos.clear();
          for (const c of data.combos) {
            this.combos.set(c.id, c);
          }
        }
      }
    } catch (err) {
      console.error('[GatewayStore] Error loading config:', err);
    }

    if (shouldMigrateConfig) {
      this.saveConfig();
    }

    try {
      if (fs.existsSync(this.logsFile)) {
        const rawLogs = fs.readFileSync(this.logsFile, 'utf-8');
        const logsData = JSON.parse(rawLogs);
        if (Array.isArray(logsData)) {
          this.logs = logsData.slice(0, MAX_SAVED_LOGS);
        }
      }
    } catch (err) {
      console.error('[GatewayStore] Error loading logs:', err);
    }
  }

  private saveConfig(): void {
    try {
      this.ensureDir();
      const data = {
        accounts: Array.from(this.accounts.values()).map((acc) =>
          serializeAccountForDisk(acc, this.undecryptableSecrets.get(acc.id))
        ),
        combos: Array.from(this.combos.values()),
      };
      writeFileAtomicSync(this.configFile, JSON.stringify(data, null, 2));
    } catch (err) {
      console.error('[GatewayStore] Failed to save config:', err);
    }
  }

  private scheduleLogSave(): void {
    this.logWriteDirty = true;
    if (this.logWriteTimer !== null) return;
    this.logWriteTimer = setTimeout(() => {
      this.logWriteTimer = null;
      void this.flushLogs();
    }, LOG_WRITE_DEBOUNCE_MS);
    if (typeof this.logWriteTimer.unref === 'function') {
      this.logWriteTimer.unref();
    }
  }

  async flushLogs(): Promise<void> {
    if (this.logWriteTimer !== null) {
      clearTimeout(this.logWriteTimer);
      this.logWriteTimer = null;
    }
    if (this.logWriteInFlight) {
      await this.logWriteInFlight;
    }
    if (!this.logWriteDirty) return;

    const run = (async () => {
      while (this.logWriteDirty) {
        this.logWriteDirty = false;
        try {
          this.ensureDir();
          const snapshot = JSON.stringify(this.logs);
          // oxlint-disable-next-line eslint/no-await-in-loop
          await writeFileAtomicAsync(this.logsFile, snapshot);
        } catch (err) {
          console.error('[GatewayStore] Failed to save logs:', err);
        }
      }
    })();

    this.logWriteInFlight = run;
    try {
      await run;
    } finally {
      this.logWriteInFlight = null;
    }
  }

  flushLogsSync(): void {
    if (this.logWriteTimer !== null) {
      clearTimeout(this.logWriteTimer);
      this.logWriteTimer = null;
    }
    if (!this.logWriteDirty) return;
    this.logWriteDirty = false;
    try {
      this.ensureDir();
      writeFileAtomicSync(this.logsFile, JSON.stringify(this.logs));
    } catch (err) {
      console.error('[GatewayStore] Failed to flush logs synchronously:', err);
    }
  }

  // --- Accounts ---

  getAccounts(): GatewayAccount[] {
    return Array.from(this.accounts.values());
  }

  getAccount(id: string): GatewayAccount | undefined {
    return this.accounts.get(id);
  }

  saveAccount(account: GatewayAccount): void {
    const preserved = this.undecryptableSecrets.get(account.id);
    if (preserved) {
      if (account.apiKey) {
        delete preserved.apiKey;
      }
      if (account.oauth?.refreshToken) {
        delete preserved.refreshToken;
      }
      if (!preserved.apiKey && !preserved.refreshToken) {
        this.undecryptableSecrets.delete(account.id);
      }
    }
    this.accounts.set(account.id, account);
    this.saveConfig();
  }

  deleteAccount(id: string): void {
    this.undecryptableSecrets.delete(id);
    this.accounts.delete(id);
    this.saveConfig();
  }

  updateAccountQuota(
    id: string,
    quota: GatewayAccount['quotaRemaining'],
    status?: GatewayAccount['status'],
    cooldownUntil?: number
  ): void {
    const acc = this.accounts.get(id);
    if (!acc) return;
    if (quota) {
      acc.quotaRemaining = { ...acc.quotaRemaining, ...quota };
    }
    if (status) {
      acc.status = status;
    }
    if (cooldownUntil !== undefined) {
      acc.cooldownUntil = cooldownUntil;
    }
    this.accounts.set(id, acc);
    this.saveConfig();
  }

  // --- Combos ---

  getCombos(): GatewayCombo[] {
    return Array.from(this.combos.values());
  }

  getCombo(id: string): GatewayCombo | undefined {
    return this.combos.get(id);
  }

  saveCombo(combo: GatewayCombo): void {
    this.combos.set(combo.id, combo);
    this.saveConfig();
  }

  deleteCombo(id: string): void {
    this.combos.delete(id);
    this.saveConfig();
  }

  // --- Telemetry Logs ---

  getLogs(limit = 100, offset = 0): { logs: GatewayTelemetryLog[]; total: number } {
    return {
      logs: this.logs.slice(offset, offset + limit),
      total: this.logs.length,
    };
  }

  addLog(log: GatewayTelemetryLog): void {
    this.logs.unshift(log);
    if (this.logs.length > MAX_SAVED_LOGS) {
      this.logs = this.logs.slice(0, MAX_SAVED_LOGS);
    }
    this.scheduleLogSave();
  }

  clearLogs(): void {
    this.logs = [];
    this.scheduleLogSave();
  }
}
