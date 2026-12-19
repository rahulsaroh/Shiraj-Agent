/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { INotificationClickPayload } from '@/common/adapter/ipcBridge';

const navigateMock = vi.fn();
const clickHandlers: Array<(payload: INotificationClickPayload) => void> = [];

vi.mock('react-router-dom', () => ({
  useNavigate: () => navigateMock,
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    notification: {
      clicked: {
        on: (handler: (payload: INotificationClickPayload) => void) => {
          clickHandlers.push(handler);
          return () => {
            const idx = clickHandlers.indexOf(handler);
            if (idx >= 0) clickHandlers.splice(idx, 1);
          };
        },
      },
    },
  },
}));

import { useNotificationClick } from '@/renderer/hooks/system/notification/useNotificationClick';

const emitClick = (payload: INotificationClickPayload) => {
  for (const handler of clickHandlers) {
    handler(payload);
  }
};

beforeEach(() => {
  navigateMock.mockClear();
  clickHandlers.length = 0;
});

describe('useNotificationClick', () => {
  it('navigates to the specific conversation when conversation_id is present', () => {
    renderHook(() => useNotificationClick());
    emitClick({ conversation_id: 'conv/123' });
    expect(navigateMock).toHaveBeenCalledWith('/conversation/conv%2F123');
  });

  it('navigates to the specific run query when run_id is present', () => {
    renderHook(() => useNotificationClick());
    emitClick({ run_id: 'run-42' });
    expect(navigateMock).toHaveBeenCalledWith('/runs?runId=run-42');
  });

  it('prefers explicit route when provided (e.g. approvals)', () => {
    renderHook(() => useNotificationClick());
    emitClick({ run_id: 'run-42', route: '/approvals' });
    expect(navigateMock).toHaveBeenCalledWith('/approvals');
  });

  it('unsubscribes cleanly on unmount', () => {
    const { unmount } = renderHook(() => useNotificationClick());
    expect(clickHandlers).toHaveLength(1);
    unmount();
    expect(clickHandlers).toHaveLength(0);
  });
});
