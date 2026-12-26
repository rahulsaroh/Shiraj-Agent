/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ConnectedAccountStatus } from '@/common/triage/types';
import { refreshGoogleAccessToken } from '../../oauth/googleOAuthService';
import type { ConnectorCredentialVault } from '../connectorCredentialVault';
import { createConnectorHttpError, type ConnectorSourceStatus } from '../connectorRuntime';
import type { MailOAuthSecret } from './types';

/** Redact `access_token=<value>` query params from error messages so tokens never leak across logs or IPC. */
export function redactAccessTokenFromError(message: string): string {
  return message.replace(/([?&]access_token=)[^&\s"']+/gi, '$1[REDACTED]');
}

/** Map ConnectorRuntime source status + lastError into canonical `eco_connected_accounts.status`. */
export function mapRuntimeStatusToAccountStatus(
  sourceStatus: ConnectorSourceStatus,
  lastError?: string | null
): ConnectedAccountStatus {
  if (sourceStatus === 'auth_required') return 'auth_required';
  if (sourceStatus === 'offline') return 'offline';
  if (lastError && /\b429\b|rate[- ]?limit/i.test(lastError)) return 'rate_limited';
  if (sourceStatus === 'live') return 'live';
  if (sourceStatus === 'stale') return 'cached_stale';
  return 'degraded';
}

/** Wrap OAuth refresh 400/401/invalid_grant errors as HTTP 401 so ConnectorRuntime trips AUTH_REQUIRED. */
export function wrapOAuthRefreshError(providerLabel: string, err: unknown): Error {
  const msg = err instanceof Error ? err.message : String(err);
  if (/\((?:400|401)\)|invalid_grant|unauthorized/i.test(msg)) {
    return createConnectorHttpError(msg, { httpStatus: 401 });
  }
  return err instanceof Error ? err : new Error(`${providerLabel} token refresh failed: ${msg}`);
}

/**
 * Shared Gmail vault token resolver used by both `GmailInboxAdapter` and `FreelanceConnector`.
 *
 * Security & reliability invariants:
 * - `JSON.parse` is isolated so refresh/vault errors NEVER fall back to returning raw JSON (which contains `refreshToken`/`clientSecret`).
 * - Legacy non-JSON raw bearer strings remain supported.
 * - Expired tokens without a `refreshToken` fail fast with HTTP 401 (`auth_required`).
 * - Refresh 400/401/invalid_grant errors are wrapped with `httpStatus: 401` so `ConnectorRuntime` marks `AUTH_REQUIRED`.
 */
export async function resolveGmailVaultAccessToken(params: {
  vault: ConnectorCredentialVault;
  candidateIds: string[];
  fetchImpl?: typeof fetch;
  nowMs?: number;
}): Promise<string> {
  const nowMs = params.nowMs ?? Date.now();
  let lastAuthError: Error | null = null;

  for (const id of params.candidateIds) {
    const cred = await params.vault.getCredential(id);
    if (!cred?.secret) continue;

    const rawSecret = cred.secret.trim();
    if (!rawSecret) continue;

    let parsed: MailOAuthSecret | null = null;
    try {
      const candidate: unknown = JSON.parse(rawSecret);
      if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
        parsed = candidate as MailOAuthSecret;
      } else {
        continue;
      }
    } catch {
      // Legacy raw bearer token string (non-JSON)
      return rawSecret;
    }

    if (typeof parsed.accessToken !== 'string') {
      continue;
    }

    const isExpired = typeof parsed.expiresAt === 'number' && nowMs + 60_000 >= parsed.expiresAt;
    if (isExpired) {
      if (typeof parsed.refreshToken === 'string' && parsed.refreshToken.trim()) {
        let refreshed: Awaited<ReturnType<typeof refreshGoogleAccessToken>>;
        try {
          refreshed = await refreshGoogleAccessToken({
            refreshToken: parsed.refreshToken,
            clientId: parsed.clientId,
            clientSecret: parsed.clientSecret,
            fetchImpl: params.fetchImpl,
          });
        } catch (err) {
          throw wrapOAuthRefreshError('Google', err);
        }

        const nextExpiresAt = refreshed.expiresIn ? nowMs + refreshed.expiresIn * 1000 : null;
        await params.vault.setJsonSecret({
          id,
          connectorType: 'gmail',
          accountLabel: cred.accountLabel || parsed.email || id,
          scopes: cred.scopes,
          expiresAt: nextExpiresAt,
          payload: {
            ...parsed,
            accessToken: refreshed.accessToken,
            expiresAt: nextExpiresAt,
          },
        });
        return refreshed.accessToken;
      }

      lastAuthError = createConnectorHttpError(
        `Gmail OAuth access token expired for ${id} and no refreshToken is available.`,
        { httpStatus: 401 }
      );
      continue;
    }

    if (parsed.accessToken.trim()) return parsed.accessToken.trim();
  }

  if (lastAuthError) {
    throw lastAuthError;
  }
  throw createConnectorHttpError('Gmail OAuth token missing in ConnectorCredentialVault.', { httpStatus: 401 });
}
