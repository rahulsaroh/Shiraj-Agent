/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Phase 2: the routing pane layout survives an app reload. The panes the user
 * left open are persisted through the scoped org storage IPC and restored on
 * the next boot; closed panes stay closed, backend tasks without a saved pane
 * are never opened on their own, hydration dispatches nothing, and an explicit
 * reopen can rebuild a pane from the durable task link.
 */

import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type UpdateCall = { id: string; status: string };

/** Storage key used by useOrgTasksStore for the saved routing pane layout. */
const ROUTING_PANES_STORAGE_KEY = 'org.routingPanes';

const updateCalls: UpdateCall[] = [];
const createCalls: Record<string, unknown>[] = [];
let updateImpl: (input: UpdateCall) => Promise<unknown> = async (input) => ({ success: true, id: input.id });
let storedTasks: Record<string, unknown>[] = [];
let savedPanePayload: string | null = null;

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
      loadData: async (key: string) => (key === ROUTING_PANES_STORAGE_KEY ? savedPanePayload : null),
      saveData: async (key: string, value: string) => {
        if (key === ROUTING_PANES_STORAGE_KEY) savedPanePayload = value;
        return true;
      },
      triggerReadyDependentTasks: async () => undefined,
      getHierarchy: async () => ({ departments: [], projects: [], members: [] }),
      getGoals: async () => [],
    },
    onOrgTaskChanged: { receive: async () => undefined },
  },
}));

function savedLayout(): { panes: Array<Record<string, unknown>>; activePaneId: string | null } | null {
  return savedPanePayload ? JSON.parse(savedPanePayload) : null;
}

function seedSavedLayout(panes: Array<Record<string, unknown>>, activePaneId: string | null): void {
  savedPanePayload = JSON.stringify({ version: 1, panes, activePaneId });
}

/**
 * The store keeps a single module-scope `state` object (plus one-shot
 * hydration flags), so each test needs a fresh module registry.
 */
async function loadFreshStore() {
  vi.resetModules();
  return import('@/renderer/pages/organization/store/useOrgTasksStore');
}

/** Boot like the app does: mount the store hook, then wait for hydration. */
async function bootStore() {
  const mod = await loadFreshStore();
  const hook = renderHook(() => mod.useOrgTasksStore());
  await act(async () => {
    await mod.hydrateRoutingPanes();
  });
  return { mod, hook };
}

const sentPane = {
  paneId: 'pane-team-alpha',
  teamId: 'team-alpha',
  teamName: 'Alpha',
  senderTeamId: 'sender-beta',
  departmentId: null,
  message: 'ship the routing pane restore',
  status: 'sent',
  taskId: 'task-1',
};

describe('routing pane layout persistence across app reload', () => {
  beforeEach(() => {
    updateCalls.length = 0;
    createCalls.length = 0;
    storedTasks = [];
    savedPanePayload = null;
    updateImpl = async (input) => ({ success: true, id: input.id });
  });

  it('restores saved panes with identity and active pane, then reconciles backend statuses', async () => {
    storedTasks = [
      { id: 'task-1', status: 'completed', teamId: 'team-alpha', title: 'done work' },
      { id: 'task-orphan', status: 'in_progress', teamId: 'team-zeta', title: 'no saved pane' },
    ];
    const pendingPane = {
      paneId: 'pane-team-beta',
      teamId: 'team-beta',
      teamName: 'Beta',
      senderTeamId: null,
      departmentId: 'dept-1',
      message: 'waiting for instruction',
      status: 'pending',
      taskId: null,
    };
    seedSavedLayout([sentPane, pendingPane], 'pane-team-beta');

    const { hook } = await bootStore();

    const panes = hook.result.current.routingPanes;
    expect(panes).toHaveLength(2);
    // The sent pane's task has completed in the backend: status is reconciled.
    expect(panes[0]).toMatchObject({
      paneId: 'pane-team-alpha',
      teamId: 'team-alpha',
      teamName: 'Alpha',
      senderTeamId: 'sender-beta',
      taskId: 'task-1',
      status: 'completed',
    });
    expect(panes[1]).toMatchObject({ paneId: 'pane-team-beta', taskId: null, status: 'pending' });
    expect(hook.result.current.routingActivePaneId).toBe('pane-team-beta');
    // The orphan backend task is not opened as a pane on its own.
    expect(panes.some((pane) => pane.teamId === 'team-zeta')).toBe(false);
  });

  it('keeps a closed pane closed: it is dropped from storage and not resurrected on reload', async () => {
    seedSavedLayout([sentPane], 'pane-team-alpha');
    const { hook } = await bootStore();
    expect(hook.result.current.routingPanes).toHaveLength(1);

    act(() => {
      hook.result.current.closeRoutingPane('pane-team-alpha');
    });

    await waitFor(() => expect(savedLayout()?.panes).toEqual([]));
    expect(savedLayout()?.activePaneId).toBeNull();

    // Reload with the payload the close produced.
    const { hook: reloaded } = await bootStore();
    expect(reloaded.result.current.routingPanes).toHaveLength(0);
    expect(reloaded.result.current.routingActivePaneId).toBeNull();
  });

  it('hydration never dispatches and never opens backend tasks without a saved pane', async () => {
    storedTasks = [
      { id: 'task-1', status: 'in_progress', teamId: 'team-alpha', title: 'work' },
      { id: 'task-2', status: 'planned', teamId: 'team-beta', title: 'other' },
    ];
    seedSavedLayout([sentPane], 'pane-team-alpha');

    const { hook } = await bootStore();

    expect(hook.result.current.routingPanes).toHaveLength(1);
    expect(hook.result.current.routingPanes[0].taskId).toBe('task-1');
    // Nothing was created or re-dispatched, and no backend task was reopened.
    expect(createCalls).toHaveLength(0);
    expect(updateCalls).toHaveLength(0);
  });

  it('restores a pane caught mid-routing as failed so it cannot silently re-dispatch', async () => {
    seedSavedLayout(
      [{ ...sentPane, paneId: 'pane-team-x', teamId: 'team-x', status: 'routing', taskId: null }],
      'pane-team-x'
    );

    const { hook } = await bootStore();

    expect(hook.result.current.routingPanes).toHaveLength(1);
    expect(hook.result.current.routingPanes[0].status).toBe('failed');
  });

  it('rebuilds a missing pane from the durable task link on explicit reopen', async () => {
    storedTasks = [{ id: 'task-5', status: 'completed', teamId: 'team-alpha', title: 'reopened work' }];
    seedSavedLayout([], null); // the user had closed everything before the reload

    const { hook } = await bootStore();
    expect(hook.result.current.routingPanes).toHaveLength(0);

    await act(async () => {
      await hook.result.current.reopenRoutingTask('task-5');
    });

    const panes = hook.result.current.routingPanes;
    expect(panes).toHaveLength(1);
    expect(panes[0]).toMatchObject({
      teamId: 'team-alpha',
      teamName: 'team-alpha',
      status: 'sent',
      taskId: 'task-5',
      message: 'reopened work',
    });
    expect(hook.result.current.routingActivePaneId).toBe(panes[0].paneId);
    expect(updateCalls).toContainEqual({ id: 'task-5', status: 'in_progress' });
    await waitFor(() => expect(savedLayout()?.panes).toHaveLength(1));

    // A second reopen does not create a duplicate pane.
    await act(async () => {
      await hook.result.current.reopenRoutingTask('task-5');
    });
    expect(hook.result.current.routingPanes).toHaveLength(1);
  });
});
