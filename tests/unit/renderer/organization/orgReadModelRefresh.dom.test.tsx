/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Phase R2 read model: when the main process mutates Organization state in
 * SQLite it emits `org.stateChanged`; the renderer — which executes nothing
 * itself — refreshes its snapshot from the durable bundle.
 */

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => ({
  handlers: [] as Array<(event: { type: string; payload?: unknown }) => void>,
  bundle: null as unknown,
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    org: {
      saveData: vi.fn(async () => true),
      loadData: vi.fn(async () => null),
      getProjects: vi.fn(async () => []),
      getFullBundle: vi.fn(async () => harness.bundle),
      onOrgEvent: vi.fn((cb: (event: { type: string; payload?: unknown }) => void) => {
        harness.handlers.push(cb);
        return () => {};
      }),
    },
    cron: { runNow: { invoke: vi.fn(async () => ({})) } },
    team: { sendMessage: { invoke: vi.fn(async () => ({})) } },
  },
}));

import {
  getOrgStoreSnapshot,
  resetOrgStoreForTesting,
  useOrgStore,
} from '@/renderer/pages/organization/store/useOrgStore';

function bundleWithDepartment(name: string) {
  const agent = (id: string, agentName: string, role: string) =>
    ({
      id,
      canonicalAgentId: `c-${id}`,
      name: agentName,
      role,
      status: 'idle',
      assignedTeamIds: [],
      lastActiveAt: null,
    }) as never;
  return {
    hierarchy: {
      rootCeo: {
        id: 'root-ceo',
        name: 'Root CEO',
        parentId: null,
        status: 'idle',
        lastActiveAt: null,
        workspacePath: '/root',
        ceoAgent: agent('ceo-1', 'Root CEO', 'ceo'),
      },
      departments: [
        {
          id: 'dept-main',
          name,
          parentDepartmentId: null,
          workspacePath: '/root/main',
          status: 'idle',
          lastActiveAt: null,
          linkedProjects: [],
          departmentCeoAgent: agent('head-1', 'Main Head', 'department_head'),
          teams: [],
        },
      ],
      lastUpdated: 1,
    },
    projects: [],
    members: [agent('member-1', 'Main Member', 'specialist')],
    cronJobs: [],
    conversations: [],
    activeScope: 'organization',
  };
}

beforeEach(() => {
  harness.handlers.length = 0;
  harness.bundle = null;
  if (typeof localStorage !== 'undefined') localStorage.clear();
  resetOrgStoreForTesting();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('org.stateChanged read-model refresh', () => {
  it('applies a main-created department from SQLite without a reload', async () => {
    renderHook(() => useOrgStore());
    expect(getOrgStoreSnapshot().hierarchy.departments.map((d) => d.name)).not.toContain('Main Created Dept');

    harness.bundle = bundleWithDepartment('Main Created Dept');
    act(() => {
      for (const handler of harness.handlers)
        handler({ type: 'org.stateChanged', payload: { timestamp: Date.now() } });
    });

    await vi.waitFor(() => {
      expect(getOrgStoreSnapshot().hierarchy.departments.map((d) => d.name)).toContain('Main Created Dept');
    });
    expect(getOrgStoreSnapshot().members.some((m) => m.name === 'Main Member')).toBe(true);
  });

  it('coalesces a burst of stateChanged events into a consistent snapshot', async () => {
    renderHook(() => useOrgStore());
    harness.bundle = bundleWithDepartment('Burst Dept');
    act(() => {
      for (const handler of harness.handlers) {
        handler({ type: 'org.stateChanged', payload: {} });
        handler({ type: 'org.stateChanged', payload: {} });
        handler({ type: 'org.stateChanged', payload: {} });
      }
    });
    await vi.waitFor(() => {
      expect(getOrgStoreSnapshot().hierarchy.departments.map((d) => d.name)).toContain('Burst Dept');
    });
  });
});
