/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ISqliteDriver } from '@process/services/database/drivers/ISqliteDriver';
import { createInMemoryTestDb } from '../../pipeline/testDbHelper';
import { ConnectorCredentialVault, type CredentialCipher } from '@process/services/connectors/connectorCredentialVault';
import { LifeOsStore } from '@process/services/lifeos/lifeOsStore';
import { GoogleDriveSyncService } from '@process/services/lifeos/googleDriveSyncService';
import { deliverDigest } from '@/common/digest/digestDelivery';
import type { DigestSummary } from '@/common/digest/types';

function createMockCipher(): CredentialCipher {
  return {
    isAvailable: () => true,
    encrypt: (plain: string) => Buffer.from(`ENC::${plain}`, 'utf8').toString('base64'),
    decrypt: (cipher: string) => {
      const decoded = Buffer.from(cipher, 'base64').toString('utf8');
      if (!decoded.startsWith('ENC::')) throw new Error('bad cipher');
      return decoded.slice('ENC::'.length);
    },
  };
}

describe('ConnectorCredentialVault, Drive token persistence & real digest delivery', () => {
  let db: ISqliteDriver;
  let tmpDir: string;

  beforeEach(() => {
    db = createInMemoryTestDb();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aionui-vault-test-'));
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('encrypts secrets at rest in SQLite, never stores plaintext, and never leaks secrets in listMetadata', async () => {
    const vault = new ConnectorCredentialVault({ driver: db, cipher: createMockCipher() });
    await vault.setCredential({
      id: 'telegram:org-bot',
      connectorType: 'telegram',
      accountLabel: '@shiraj_bot',
      secret: '123456:SUPER_SECRET_BOT_TOKEN',
      scopes: ['bot'],
    });

    // Verify raw SQLite row does NOT contain plaintext secret
    const rawRow = db
      .prepare('SELECT encrypted_blob FROM connector_credentials WHERE id = ?')
      .get('telegram:org-bot') as { encrypted_blob: string };
    expect(rawRow.encrypted_blob).toMatch(/^custom:/);
    expect(rawRow.encrypted_blob).not.toContain('SUPER_SECRET_BOT_TOKEN');

    // Verify decryption round-trip
    const fetched = await vault.getCredential('telegram:org-bot');
    expect(fetched?.secret).toBe('123456:SUPER_SECRET_BOT_TOKEN');
    expect(fetched?.storageMode).toBe('custom_cipher');

    // Verify listMetadata NEVER exposes the secret field
    const meta = await vault.listMetadata('telegram');
    expect(meta).toHaveLength(1);
    expect(meta[0].hasSecret).toBe(true);
    expect('secret' in meta[0]).toBe(false);
  });

  it('refuses plaintext disk persistence when safeStorage is unavailable (session memory fallback)', async () => {
    const vault = new ConnectorCredentialVault({
      driver: db,
      cipher: { isAvailable: () => false, encrypt: () => '', decrypt: () => '' },
    });
    await vault.setCredential({
      id: 'ig:main',
      connectorType: 'instagram',
      secret: 'IG_LIVE_TOKEN_999',
    });

    const rawRow = db.prepare('SELECT encrypted_blob FROM connector_credentials WHERE id = ?').get('ig:main') as {
      encrypted_blob: string;
    };
    expect(rawRow.encrypted_blob).toBe('session_mem:ig:main');
    expect(rawRow.encrypted_blob).not.toContain('IG_LIVE_TOKEN_999');

    const fetched = await vault.getCredential('ig:main');
    expect(fetched?.secret).toBe('IG_LIVE_TOKEN_999');
    expect(fetched?.storageMode).toBe('session_memory');
  });

  it('persists GoogleDriveSyncService OAuth access & refresh tokens in ConnectorCredentialVault across restarts', async () => {
    const vault = new ConnectorCredentialVault({ driver: db, cipher: createMockCipher() });
    const storePath = path.join(tmpDir, 'lifeos-store.json');
    const store = new LifeOsStore(storePath);

    const drive1 = new GoogleDriveSyncService(store, vault);
    await drive1.setOAuthTokens({
      accessToken: 'ya29.access-token-1',
      refreshToken: '1//refresh-token-1',
      expiresAt: Date.now() + 3600_000,
      accountLabel: 'owner@example.com',
    });

    // Simulate app restart with fresh GoogleDriveSyncService instance sharing the same vault
    const drive2 = new GoogleDriveSyncService(new LifeOsStore(storePath), vault);
    const loaded = await drive2.loadStoredTokens();
    expect(loaded?.accessToken).toBe('ya29.access-token-1');
    expect(loaded?.refreshToken).toBe('1//refresh-token-1');
    expect(drive2.getRefreshToken()).toBe('1//refresh-token-1');
    expect(drive2.getSyncState().connected).toBe(true);
  });

  it('deliverDigest never reports telegram as delivered unless the real send succeeds', async () => {
    const sampleDigest: DigestSummary = {
      id: 'digest_test',
      generatedAt: Date.now(),
      periodStart: Date.now() - 86_400_000,
      periodEnd: Date.now(),
      dateString: '2026-12-25',
      runs: { completed: 2, failed: 0, waiting: 0, paused: 0, total: 2, items: [] },
      outputs: [],
      spend: { totalSpend: 0.42, hasUnknown: false, costText: '$0.42' },
      approvals: [],
      markdown: '# Morning Digest',
    };

    const failRes = await deliverDigest(sampleDigest, {
      deliverToChannel: async () => ({ delivered: false, error: 'Bot disabled' }),
    });
    expect(failRes.deliveredChannels).toEqual(['today_panel']);
    expect(failRes.failedChannels).toEqual([{ channel: 'telegram', error: 'Bot disabled' }]);

    const okRes = await deliverDigest(sampleDigest, {
      deliverToChannel: async () => ({ delivered: true }),
    });
    expect(okRes.deliveredChannels).toEqual(['today_panel', 'telegram']);
    expect(okRes.failedChannels).toEqual([]);
  });
});
