/**
 * Tests for OrgContext
 */

import React from 'react';
import { renderHook, act } from '@testing-library/react-native';
import { OrgProvider, useOrg } from '../../src/context/OrgContext';

// Mock dependencies
jest.mock('../../src/services/bridge', () => ({
  bridge: {
    request: jest.fn(),
    on: jest.fn(() => () => {}),
  },
}));

jest.mock('../../src/services/websocket', () => ({
  wsService: {
    onMessage: jest.fn(() => () => {}),
    send: jest.fn(),
  },
}));

jest.mock('../../src/services/notifications', () => ({
  notificationsService: {
    initialize: jest.fn().mockResolvedValue(true),
    getPushToken: jest.fn(() => null),
    notifyApprovalRequest: jest.fn().mockResolvedValue(undefined),
    notifyTaskFailed: jest.fn().mockResolvedValue(undefined),
    notifyTaskCompleted: jest.fn().mockResolvedValue(undefined),
    setBadgeCount: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock('../../src/context/ConnectionContext', () => ({
  useConnection: () => ({
    connectionState: 'connected',
    config: { host: 'localhost', port: '25808', token: 'test-token' },
  }),
}));

describe('OrgContext', () => {
  const wrapper = ({ children }: { children: React.ReactNode }) => <OrgProvider>{children}</OrgProvider>;

  it('should provide initial state', () => {
    const { bridge } = require('../../src/services/bridge');
    bridge.request.mockResolvedValue({});
    const { result } = renderHook(() => useOrg(), { wrapper });

    expect(result.current.departments).toEqual([]);
    expect(result.current.projects).toEqual([]);
    expect(result.current.runningTasks).toEqual([]);
    expect(result.current.approvals).toEqual([]);
    // isLoading starts true because the provider auto-refreshes on mount
    // while connected; it settles back to false once refresh completes.
  });

  it('should send directive via bridge', async () => {
    const { bridge } = require('../../src/services/bridge');
    bridge.request.mockResolvedValue({ ok: true });

    const { result } = renderHook(() => useOrg(), { wrapper });

    let success: boolean = false;
    await act(async () => {
      success = await result.current.sendDirective('Test directive');
    });

    expect(success).toBe(true);
    expect(bridge.request).toHaveBeenCalledWith(
      'org:runDirective',
      expect.objectContaining({
        directive: 'Test directive',
        fromNodeId: 'mobile-device',
        toNodeId: 'root-ceo',
      })
    );
  });

  it('should handle directive failure', async () => {
    const { bridge } = require('../../src/services/bridge');
    bridge.request.mockResolvedValue({ ok: false, error: 'Failed' });

    const { result } = renderHook(() => useOrg(), { wrapper });

    let success: boolean = true;
    await act(async () => {
      success = await result.current.sendDirective('Test directive');
    });

    expect(success).toBe(false);
  });

  it('should respond to approval', () => {
    const { wsService } = require('../../src/services/websocket');

    const { result } = renderHook(() => useOrg(), { wrapper });

    act(() => {
      result.current.respondToApproval('test-request-id', 'allow');
    });

    expect(wsService.send).toHaveBeenCalledWith('org:approval-decision', {
      requestId: 'test-request-id',
      decision: 'allow',
    });
  });

  it('should refresh org state', async () => {
    const { bridge } = require('../../src/services/bridge');
    bridge.request
      .mockResolvedValueOnce({ running: [], busy: false })
      .mockResolvedValueOnce({ departments: [], projects: [] });

    const { result } = renderHook(() => useOrg(), { wrapper });

    await act(async () => {
      await result.current.refresh();
    });

    expect(bridge.request).toHaveBeenCalledWith('org:getRunState', {});
    expect(bridge.request).toHaveBeenCalledWith('org:getFullBundle', {});
  });
});
