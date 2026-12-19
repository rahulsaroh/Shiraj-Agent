/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type UpdateCall = { id: string; status: string };

const updateCalls: UpdateCall[] = [];
const createCalls: Record<string, unknown>[] = [];
let updateImpl: (input: UpdateCall) => Promise<unknown> = async (input) => ({ success: true, id: input.id });
let storedTasks: Record<string, unknown>[] = [];

vi.mock('@/common', () => ({
  ipcBridge: {
    orgTasks: {
      list: async () => ({ tasks: storedTasks, total: storedTasks.length }),
      create: async (input: Record<string, unknown>) => {
        createCalls.push(input);
        const created = { id: `task-${createCalls.length}`, status: 'planned' };
        storedTasks.push(created);
        return { success: true, ...created };
      },
      update: async (input: Record<string, unknown>) => {
        const call = { id: String(input.id), status: String(input.status) };
        updateCalls.push(call);
        return updateImpl(call);
      },
      getAll: async () => ({ tasks: storedTasks, total: storedTasks.length }),
      getByTeamId: async () => [],
      getReport: async () => ({ tasks: [], stats: {} }),
    },
    org: {
      triggerReadyDependentTasks: async () => undefined,
      getHierarchy: async () => ({ departments: [], projects: [], members: [] }),
      getGoals: async () => [],
    },
    onOrgTaskChanged: { receive: async () => undefined },
  },
}));

import { useOrgTasksStore } from '@/renderer/pages/organization/store/useOrgTasksStore';

function useStore() {
  return renderHook(() => useOrgTasksStore());
}

/**
 * The store keeps a single module-scope `state` object, so each test needs a
 * fresh module registry to avoid leaking panes between cases.
 */
async function loadFreshStore() {
  vi.resetModules();
  const mod = await import('@/renderer/pages/organization/store/useOrgTasksStore');
  return mod.useOrgTasksStore;
}

function openPane(
  hook: ReturnType<typeof useStore>,
  overrides: { teamId?: string; teamName?: string; message?: string; senderTeamId?: string } = {}
) {
  return act(() => {
    hook.result.current.openRoutingPane({
      paneId: `pane-${overrides.teamId ?? 'alpha'}`,
      teamId: overrides.teamId ?? 'team-alpha',
      teamName: overrides.teamName ?? 'Alpha',
      senderTeamId: overrides.senderTeamId ?? 'sender-beta',
      departmentId: null,
      message: overrides.message ?? 'ship the routing pane restore',
      status: 'pending',
      taskId: null,
    });
  });
}

describe('routing pane restoration across command-center tab switches', () => {
  beforeEach(() => {
    updateCalls.length = 0;
    createCalls.length = 0;
    storedTasks = [];
    updateImpl = async (input) => ({ success: true, id: input.id });
  });

  it('keeps the pane mounted when OrgRoutingView remounts after a tab switch', async () => {
    const useFresh = await loadFreshStore();
    const first = renderHook(() => useFresh());
    openPane(first, { teamId: 'team-alpha', teamName: 'Alpha' });
    const paneId = first.result.current.routingActivePaneId;

    // OrgCommandCenter renders `{tab === 'routing' && <OrgRoutingView/>}`, so switching
    // tabs unmounts the whole view. Store state must survive that unmount.
    first.unmount();
    const second = renderHook(() => useFresh());

    expect(second.result.current.routingPanes).toHaveLength(1);
    expect(second.result.current.routingPanes[0]).toMatchObject({
      paneId,
      teamId: 'team-alpha',
      message: 'ship the routing pane restore',
    });
    expect(second.result.current.routingActivePaneId).toBe(paneId);
  });

  it('keeps both panes side by side on remount', async () => {
    const useFresh = await loadFreshStore();
    const hook = renderHook(() => useFresh());
    openPane(hook, { teamId: 'team-alpha', teamName: 'Alpha' });
    openPane(hook, { teamId: 'team-gamma', teamName: 'Gamma' });
    hook.unmount();

    const remounted = renderHook(() => useFresh());
    expect(remounted.result.current.routingPanes.map((p) => p.teamName)).toEqual(['Alpha', 'Gamma']);
  });

  it('records the backend task id on the pane that survives a remount', async () => {
    await loadFreshStore();
    const hook = useStore();
    openPane(hook);
    const paneId = hook.result.current.routingActivePaneId!;
    act(() => {
      hook.result.current.markRoutingPaneSent(paneId, 'task-99');
    });

    expect(hook.result.current.routingPanes[0]).toMatchObject({ paneId, taskId: 'task-99', status: 'sent' });
  });

  it('closes only the targeted pane and re-focuses a survivor', async () => {
    await loadFreshStore();
    const hook = useStore();
    openPane(hook, { teamId: 'team-alpha' });
    openPane(hook, { teamId: 'team-gamma' });
    const alphaPaneId = hook.result.current.routingPanes[0]!.paneId;
    const gammaPaneId = hook.result.current.routingPanes[1]!.paneId;
    act(() => {
      hook.result.current.focusRoutingPane(alphaPaneId);
    });

    act(() => {
      hook.result.current.closeRoutingPane(gammaPaneId);
    });

    expect(hook.result.current.routingPanes.map((p) => p.paneId)).toEqual([alphaPaneId]);
    expect(hook.result.current.routingActivePaneId).toBe(alphaPaneId);
  });

  it('refocuses the surviving pane when the active one is closed', async () => {
    await loadFreshStore();
    const hook = useStore();
    openPane(hook, { teamId: 'team-alpha' });
    openPane(hook, { teamId: 'team-gamma' });
    const activePaneId = hook.result.current.routingActivePaneId!;
    const survivorPaneId = hook.result.current.routingPanes.find((p) => p.paneId !== activePaneId)!.paneId;

    act(() => {
      hook.result.current.closeRoutingPane(activePaneId);
    });

    expect(hook.result.current.routingActivePaneId).toBe(survivorPaneId);
  });
});

describe('reopen persists real backend task status', () => {
  beforeEach(() => {
    updateCalls.length = 0;
    createCalls.length = 0;
    storedTasks = [];
    updateImpl = async (input) => ({ success: true, id: input.id });
  });

  it('writes in_progress to the org task when reopening', async () => {
    storedTasks = [{ id: 'task-99', status: 'completed' }];
    const useFresh = await loadFreshStore();
    const hook = renderHook(() => useFresh());

    await act(async () => {
      await hook.result.current.reopenRoutingTask('task-99');
    });

    expect(updateCalls).toEqual([{ id: 'task-99', status: 'in_progress' }]);
    expect(hook.result.current.isRoutingTaskReopened('task-99')).toBe(true);
  });

  it('rolls back the optimistic mirror when the backend rejects the reopen', async () => {
    updateImpl = async () => {
      throw new Error('FOREIGN KEY constraint failed');
    };
    const useFresh = await loadFreshStore();
    const hook = renderHook(() => useFresh());

    let rejected = false;
    try {
      await act(async () => {
        await hook.result.current.reopenRoutingTask('task-77');
      });
    } catch {
      rejected = true;
    }

    expect(rejected).toBe(true);
    expect(hook.result.current.routingReopenedTaskIds).not.toContain('task-77');
    expect(hook.result.current.isRoutingTaskReopened('task-77')).toBe(false);
  });

  it('skips the backend write for silent reopen checks', async () => {
    const useFresh = await loadFreshStore();
    const hook = renderHook(() => useFresh());

    await act(async () => {
      await hook.result.current.reopenRoutingTask('task-88', { silent: true });
    });

    expect(updateCalls).toHaveLength(0);
    expect(hook.result.current.isRoutingTaskReopened('task-88')).toBe(true);
  });

  it('restores an already-running pane from backend task state on remount', async () => {
    storedTasks = [{ id: 'task-55', teamId: 'team-alpha', status: 'in_progress' }];
    const useFresh = await loadFreshStore();
    const hook = renderHook(() => useFresh());
    act(() => {
      hook.result.current.openRoutingPane({
        paneId: 'pane-alpha',
        teamId: 'team-alpha',
        teamName: 'Alpha',
        senderTeamId: 'sender-beta',
        departmentId: null,
        message: 'resumed work',
        status: 'pending',
        taskId: 'task-55',
      });
    });
    hook.unmount();

    const remounted = renderHook(() => useFresh());
    const mod = await import('@/renderer/pages/organization/store/useOrgTasksStore');
    await act(async () => {
      await mod.refreshAllOrgTasks();
    });
    await waitFor(() => expect(remounted.result.current.routingPanes[0]?.status).toBe('sent'));
    expect(remounted.result.current.routingPanes[0]).toMatchObject({ teamId: 'team-alpha', taskId: 'task-55' });
    expect(updateCalls).toHaveLength(0);
  });
});

afterEach(() => {
  vi.useRealTimers();
});
