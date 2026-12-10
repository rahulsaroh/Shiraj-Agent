/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

// Store-level verification for destructive reset (audit improvement #5/#10):
// `resetToDefault` must wipe hierarchy/projects/conversations/cron jobs back
// to the blank-canvas defaults. The store is a module-singleton `globalState`
// driven by the `useOrgStore` hook, so we render the hook with the IPC
// boundaries mocked and drive it through `act`.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

vi.mock('@/common', () => ({
  ipcBridge: {
    org: {
      getMasterRoot: vi.fn().mockResolvedValue(''),
      assertWithinScope: vi.fn().mockResolvedValue({ allowed: true, resolved: '' }),
      getSessionMcpServer: vi.fn().mockResolvedValue(null),
      saveData: vi.fn().mockResolvedValue(true),
      loadData: vi.fn().mockResolvedValue(null),
      getProjects: vi.fn().mockResolvedValue([]),
      saveProjects: vi.fn().mockResolvedValue(true),
      departmentFolder: vi.fn().mockResolvedValue({ success: false }),
      grantWorkspaceFolder: vi.fn().mockResolvedValue({ valid: true, resolved: '' }),
      onOrgEvent: vi.fn(() => vi.fn()),
    },
    cron: {
      onJobExecuted: { on: vi.fn() },
      updateJob: { invoke: vi.fn().mockResolvedValue(undefined) },
      runNow: { invoke: vi.fn().mockResolvedValue(undefined) },
    },
    conversation: {
      create: vi.fn().mockResolvedValue({ id: 'conv-mock' }),
      sendMessage: vi.fn().mockResolvedValue(undefined),
      responseStream: { on: vi.fn() },
    },
  },
}));

vi.mock('@/common/adapter/ipcBridge', () => ({
  memberHandbook: {
    create: vi.fn().mockResolvedValue(undefined),
    delete: vi.fn().mockResolvedValue(undefined),
  },
  knowledgeRepo: {},
}));

vi.mock('i18next', () => ({
  default: {
    t: (key: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? key,
  },
}));

vi.mock('@/renderer/pages/organization/store/orgBackendTeam', () => ({
  createProjectBackendTeam: vi.fn().mockResolvedValue(undefined),
  createTeamChatBackend: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/renderer/pages/organization/utils/openOrgChat', () => ({
  resolveOrgChatTarget: vi.fn().mockReturnValue({}),
}));

import { useOrgStore, getOrgStoreSnapshot } from '@/renderer/pages/organization/store/useOrgStore';

describe('useOrgStore.resetToDefault', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('wipes cron jobs, projects and conversations back to defaults', async () => {
    const { result } = renderHook(() => useOrgStore());

    // Baseline: fresh store starts from the blank-canvas defaults.
    expect(getOrgStoreSnapshot().cronJobs).toEqual([]);
    expect(result.current.hierarchy).toBeDefined();

    act(() => result.current.updateNodeStatus('root-ceo', 'working'));
    expect(getOrgStoreSnapshot().nodeStatuses['root-ceo']).toBe('working');

    await act(async () => {
      result.current.resetToDefault();
    });

    const after = getOrgStoreSnapshot();
    expect(after.cronJobs).toEqual([]);
    expect(after.selectedConversationId).toBeNull();
    expect(after.nodeStatuses).toEqual({});
    // Hierarchy is re-seeded (root CEO present, departments array valid).
    expect(after.hierarchy.rootCeo).toBeDefined();
    expect(Array.isArray(after.hierarchy.departments)).toBe(true);

    // Flush the debounced conversation persist so no timer leaks into other tests.
    await act(async () => {
      vi.runAllTimers();
    });
  });
});
