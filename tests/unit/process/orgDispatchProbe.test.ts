/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const backendFetchMock = vi.hoisted(() => vi.fn());
const getOrgBackendPortMock = vi.hoisted(() => vi.fn(() => 12345));

vi.mock('@/process/services/org/orgBackendClient', () => ({
  getOrgBackendPort: getOrgBackendPortMock,
  orgBackendFetch: backendFetchMock,
  orgBackendJson: vi.fn(),
}));

import { probeCoreConversation } from '@/process/services/org/orgDispatchReconciliation';

describe('probeCoreConversation', () => {
  beforeEach(() => {
    backendFetchMock.mockReset();
    getOrgBackendPortMock.mockReset();
    getOrgBackendPortMock.mockReturnValue(12345);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reuses a conversation when the backend returns success', async () => {
    backendFetchMock.mockResolvedValue(Response.json({}, { status: 200 }));

    await expect(probeCoreConversation('conv-1')).resolves.toBe('exists');
  });

  it('reports only a definitive not-found response as missing', async () => {
    backendFetchMock.mockResolvedValue(Response.json({}, { status: 404 }));

    await expect(probeCoreConversation('conv-1')).resolves.toBe('missing');
  });

  it('does not discard a conversation on a server error', async () => {
    backendFetchMock.mockResolvedValue(Response.json({}, { status: 500 }));

    await expect(probeCoreConversation('conv-1')).resolves.toBe('unknown');
  });

  it('does not discard a conversation when the request fails', async () => {
    backendFetchMock.mockRejectedValue(new Error('backend unavailable'));

    await expect(probeCoreConversation('conv-1')).resolves.toBe('unknown');
  });

  it('skips the request when no backend port is available', async () => {
    getOrgBackendPortMock.mockReturnValue(undefined);

    await expect(probeCoreConversation('conv-1')).resolves.toBe('unknown');
    expect(backendFetchMock).not.toHaveBeenCalled();
  });
});
