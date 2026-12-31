/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { render, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider, useAuth } from '@/renderer/hooks/context/AuthContext';
import { exchangeQrLoginToken, extractQrLoginTokenFromLocation, stripQrTokenFromUrl } from '@/renderer/utils/qrLogin';

describe('SPA QR login flow helpers', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  describe('extractQrLoginTokenFromLocation', () => {
    it('extracts token from standard pathname /qr-login?token=...', () => {
      const token = extractQrLoginTokenFromLocation({
        pathname: '/qr-login',
        search: '?token=abc-123-xyz',
        hash: '',
      });
      expect(token).toBe('abc-123-xyz');
    });

    it('extracts token from hash route /#/qr-login?token=...', () => {
      const token = extractQrLoginTokenFromLocation({
        pathname: '/',
        search: '',
        hash: '#/qr-login?token=hash-token-456',
      });
      expect(token).toBe('hash-token-456');
    });

    it('returns null for non-QR routes or missing token', () => {
      expect(extractQrLoginTokenFromLocation({ pathname: '/guid', search: '?token=abc', hash: '' })).toBeNull();
      expect(extractQrLoginTokenFromLocation({ pathname: '/qr-login', search: '', hash: '' })).toBeNull();
      expect(extractQrLoginTokenFromLocation({ pathname: '/', search: '', hash: '#/login' })).toBeNull();
    });
  });

  describe('stripQrTokenFromUrl', () => {
    it('replaces history entry with origin root so token never lingers', () => {
      const replaceStateSpy = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
      stripQrTokenFromUrl();
      expect(replaceStateSpy).toHaveBeenCalledWith({}, '', `${window.location.origin}/`);
    });
  });

  describe('exchangeQrLoginToken', () => {
    it('sends snake_case qr_token with credentials: include and returns user on success', async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          user: { id: 'u1', username: 'admin' },
        }),
      });
      global.fetch = fetchMock as unknown as typeof fetch;

      const result = await exchangeQrLoginToken('tok-999');

      expect(fetchMock).toHaveBeenCalledWith('/api/auth/qr-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ qr_token: 'tok-999' }),
      });
      expect(result).toEqual({
        success: true,
        user: { id: 'u1', username: 'admin' },
      });
    });

    it('maps expired, used, invalid, and 429 rate-limited errors', async () => {
      const cases = [
        { status: 400, payload: { success: false, message: 'QR token expired' }, expectedCode: 'qrExpired' },
        { status: 400, payload: { success: false, message: 'QR token already used' }, expectedCode: 'qrAlreadyUsed' },
        { status: 400, payload: { success: false, message: 'Invalid QR token' }, expectedCode: 'qrInvalid' },
        {
          status: 429,
          payload: { success: false, code: 'RATE_LIMITED', message: 'Too many requests' },
          expectedCode: 'tooManyAttempts',
        },
      ] as const;

      for (const c of cases) {
        global.fetch = vi.fn().mockResolvedValue({
          ok: false,
          status: c.status,
          json: async () => c.payload,
        }) as unknown as typeof fetch;

        const res = await exchangeQrLoginToken('bad-token');
        expect(res.success).toBe(false);
        if (!res.success) {
          expect(res.code).toBe(c.expectedCode);
        }
      }
    });

    it('handles network rejection cleanly', async () => {
      global.fetch = vi.fn().mockRejectedValue(new Error('Network down')) as unknown as typeof fetch;

      const res = await exchangeQrLoginToken('tok-net');
      expect(res).toEqual({
        success: false,
        code: 'networkError',
        message: 'Network down',
      });
    });
  });

  describe('AuthProvider QR boot integration', () => {
    const originalHash = window.location.hash;
    let savedElectronApi: unknown;

    beforeEach(() => {
      savedElectronApi = (window as Window & { electronAPI?: unknown }).electronAPI;
      delete (window as Window & { electronAPI?: unknown }).electronAPI;
    });

    afterEach(() => {
      if (savedElectronApi !== undefined) {
        (window as Window & { electronAPI?: unknown }).electronAPI = savedElectronApi;
      }
      window.location.hash = originalHash;
      delete (window as Window & { __websocketReconnect?: () => void }).__websocketReconnect;
    });

    it('exchanges hash /#/qr-login?token=... on boot, strips URL, reconnects WS, and navigates to #/guid', async () => {
      const replaceStateSpy = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
      const reconnectSpy = vi.fn();
      (window as Window & { __websocketReconnect?: () => void }).__websocketReconnect = reconnectSpy;
      window.location.hash = '#/qr-login?token=boot-ok-123';

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ success: true, user: { id: 'u1', username: 'admin' } }),
      }) as unknown as typeof fetch;

      let observed: { status: string; username?: string; qrError?: string | null } = { status: '' };
      const Probe: React.FC = () => {
        const auth = useAuth();
        observed = { status: auth.status, username: auth.user?.username, qrError: auth.qrLoginError?.code ?? null };
        return null;
      };

      render(React.createElement(AuthProvider, null, React.createElement(Probe)));

      await waitFor(() => {
        expect(observed.status).toBe('authenticated');
      });

      expect(replaceStateSpy).toHaveBeenCalledWith({}, '', `${window.location.origin}/`);
      expect(global.fetch).toHaveBeenCalledWith('/api/auth/qr-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ qr_token: 'boot-ok-123' }),
      });
      expect(observed.username).toBe('admin');
      expect(observed.qrError).toBeNull();
      expect(reconnectSpy).toHaveBeenCalledTimes(1);
      expect(window.location.hash).toBe('#/guid');
    });

    it('surfaces qrLoginError and stays unauthenticated without redirecting to #/guid on expired token', async () => {
      vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
      window.location.hash = '#/qr-login?token=boot-expired-999';

      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        json: async () => ({ success: false, error: 'QR token expired' }),
      }) as unknown as typeof fetch;

      let observed: { status: string; qrError?: string | null } = { status: '' };
      const Probe: React.FC = () => {
        const auth = useAuth();
        observed = { status: auth.status, qrError: auth.qrLoginError?.code ?? null };
        return null;
      };

      render(React.createElement(AuthProvider, null, React.createElement(Probe)));

      await waitFor(() => {
        expect(observed.status).toBe('unauthenticated');
      });

      expect(observed.qrError).toBe('qrExpired');
      expect(window.location.hash).not.toBe('#/guid');
    });
  });
});
