/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import type { INotificationClickPayload } from '@/common/adapter/ipcBridge';

const navigateMock = vi.fn();
const clickHandlers: Array<(payload: INotificationClickPayload) => void> = [];
const selectOrgTargetMock = vi.fn(() => false);
const getSnapshotConversationMock = vi.fn(() => undefined as { extra?: Record<string, unknown> } | undefined);
const getConversationInvokeMock = vi.fn();

vi.mock('react-router-dom', () => ({
  useNavigate: () => navigateMock,
}));

vi.mock('@/renderer/pages/organization/store/useOrgStore', () => ({
  selectOrganizationTargetForBackend: (args: { conversationId?: string; teamId?: string }) => selectOrgTargetMock(args),
}));

vi.mock('@/renderer/pages/conversation/GroupedHistory/hooks/useConversationListSync', () => ({
  getSnapshotConversation: (id: string) => getSnapshotConversationMock(id),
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
    conversation: {
      get: {
        invoke: (args: { id: string }) => getConversationInvokeMock(args),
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
  selectOrgTargetMock.mockReset().mockReturnValue(false);
  getSnapshotConversationMock.mockReset().mockReturnValue(undefined);
  getConversationInvokeMock.mockReset().mockResolvedValue(null);
  clickHandlers.length = 0;
});

describe('useNotificationClick', () => {
  it('navigates to the specific conversation when conversation_id is present', async () => {
    renderHook(() => useNotificationClick());
    emitClick({ conversation_id: 'conv/123' });
    await waitFor(() => {
      expect(navigateMock).toHaveBeenCalledWith('/conversation/conv%2F123');
    });
  });

  it('routes to /organization when conversation belongs to an Organization chat', () => {
    selectOrgTargetMock.mockReturnValue(true);
    renderHook(() => useNotificationClick());
    emitClick({ conversation_id: 'org-conv-1' });
    expect(selectOrgTargetMock).toHaveBeenCalledWith({ conversationId: 'org-conv-1', teamId: undefined });
    expect(navigateMock).toHaveBeenCalledWith('/organization?conversationId=org-conv-1');
  });

  it('routes to /team/:id with conversationId when conversation belongs to a Workplace team', () => {
    getSnapshotConversationMock.mockReturnValue({ extra: { team_id: 'team-42' } });
    renderHook(() => useNotificationClick());
    emitClick({ conversation_id: 'slot-conv-9' });
    expect(navigateMock).toHaveBeenCalledWith('/team/team-42?conversationId=slot-conv-9');
  });

  it('routes to /organization when async conversation lookup reveals an Organization team', async () => {
    getConversationInvokeMock.mockResolvedValue({ extra: { team_id: 'org-team-7' } });
    selectOrgTargetMock.mockReturnValueOnce(false).mockReturnValueOnce(true);
    renderHook(() => useNotificationClick());
    emitClick({ conversation_id: 'org-slot-conv-7' });
    await waitFor(() => {
      expect(selectOrgTargetMock).toHaveBeenLastCalledWith({
        conversationId: 'org-slot-conv-7',
        teamId: 'org-team-7',
      });
      expect(navigateMock).toHaveBeenCalledWith('/organization?conversationId=org-slot-conv-7');
    });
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
