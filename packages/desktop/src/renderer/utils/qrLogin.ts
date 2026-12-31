/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export type QrLoginErrorCode =
  | 'qrInvalid'
  | 'qrExpired'
  | 'qrAlreadyUsed'
  | 'tooManyAttempts'
  | 'networkError'
  | 'qrFailed';

export type QrLoginUser = {
  id: string;
  username: string;
};

export type QrLoginResult =
  | {
      success: true;
      user?: QrLoginUser;
    }
  | {
      success: false;
      code: QrLoginErrorCode;
      message: string;
    };

type LocationLike = Pick<Location, 'pathname' | 'search' | 'hash'>;

const QR_LOGIN_PATH = '/qr-login';
const QR_LOGIN_ENDPOINT = '/api/auth/qr-login';

/**
 * Extracts a QR login token from either:
 * - pathname `/qr-login?token=...`
 * - hash route `/#/qr-login?token=...` or `#/qr-login?token=...`
 */
export function extractQrLoginTokenFromLocation(loc?: LocationLike): string | null {
  const target = loc ?? (typeof window !== 'undefined' ? window.location : undefined);
  if (!target) return null;

  // Check standard pathname route: /qr-login?token=...
  if (target.pathname === QR_LOGIN_PATH || target.pathname === `${QR_LOGIN_PATH}/`) {
    const params = new URLSearchParams(target.search || '');
    const token = params.get('token')?.trim();
    if (token) return token;
  }

  // Check hash route: #/qr-login?token=...
  const rawHash = target.hash || '';
  if (rawHash) {
    const normalizedHash = rawHash.startsWith('#') ? rawHash.slice(1) : rawHash;
    const [hashPath, hashQuery] = normalizedHash.split('?');
    if ((hashPath === QR_LOGIN_PATH || hashPath === `${QR_LOGIN_PATH}/`) && hashQuery) {
      const params = new URLSearchParams(hashQuery);
      const token = params.get('token')?.trim();
      if (token) return token;
    }
  }

  return null;
}

/**
 * Immediately strips the QR login token from the browser URL so it never lingers in history.
 */
export function stripQrTokenFromUrl(): void {
  if (typeof window === 'undefined' || !window.history?.replaceState) return;
  try {
    window.history.replaceState({}, '', `${window.location.origin}/`);
  } catch (error) {
    console.warn('[qrLogin] Failed to strip QR token from URL:', error);
  }
}

function mapQrLoginErrorCode(status: number, rawMessage?: string, rawCode?: string): QrLoginErrorCode {
  if (status === 429 || rawCode === 'RATE_LIMITED') {
    return 'tooManyAttempts';
  }
  const normalized = (rawMessage || '').toLowerCase();
  if (normalized.includes('expired')) return 'qrExpired';
  if (normalized.includes('already used')) return 'qrAlreadyUsed';
  if (normalized.includes('invalid')) return 'qrInvalid';
  return 'qrFailed';
}

/**
 * Exchanges a one-time QR login token for session cookies via `/api/auth/qr-login`.
 */
export async function exchangeQrLoginToken(token: string): Promise<QrLoginResult> {
  try {
    const response = await fetch(QR_LOGIN_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      credentials: 'include',
      body: JSON.stringify({ qr_token: token }),
    });

    let data: {
      success?: boolean;
      user?: QrLoginUser;
      message?: string;
      error?: string;
      code?: string;
    } | null = null;

    try {
      data = (await response.json()) as {
        success?: boolean;
        user?: QrLoginUser;
        message?: string;
        error?: string;
        code?: string;
      };
    } catch {
      data = null;
    }

    if (response.ok && data?.success) {
      return { success: true, user: data.user };
    }

    const message = data?.message || data?.error || 'QR login failed';
    const code = mapQrLoginErrorCode(response.status, message, data?.code);
    return { success: false, code, message };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Network error. Please try again.';
    return { success: false, code: 'networkError', message };
  }
}
