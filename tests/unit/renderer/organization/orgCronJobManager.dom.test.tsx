/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrgCronJob, OrgHierarchy } from '@/types/organization';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      let value = (opts?.defaultValue as string) || key;
      if (typeof opts?.date === 'string') value = value.replace('{{date}}', opts.date);
      return value;
    },
  }),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    org: {
      getMasterRoot: vi.fn(async () => '/company/hq'),
      assertWithinScope: vi.fn(async (targetPath: string, allowedRoot: string) => ({
        allowed: targetPath.startsWith(allowedRoot),
        resolved: targetPath,
      })),
      loadData: vi.fn(async () => null),
      saveData: vi.fn(async () => true),
      getProjects: vi.fn(async () => []),
      saveProjects: vi.fn(async () => true),
      getMembers: vi.fn(async () => []),
      onOrgEvent: vi.fn(() => vi.fn()),
    },
  },
}));

import OrgCronJobManager from '@/renderer/pages/organization/components/OrgCronJobManager';
import { resetOrgStoreForTesting, setOrgStoreSnapshot } from '@/renderer/pages/organization/store/useOrgStore';

const hierarchy: OrgHierarchy = {
  rootCeo: {
    id: 'root-ceo',
    name: 'HQ',
    parentId: null,
    workspacePath: '/company/hq',
    status: 'idle',
    lastActiveAt: 1000,
    ceoAgent: {
      id: 'agent-ceo',
      canonicalAgentId: 'c-ceo',
      name: 'CEO',
      role: 'ceo',
      assignedTeamIds: [],
      lastActiveAt: 1000,
      status: 'idle',
    },
  },
  departments: [],
  lastUpdated: 1000,
};

const now = Date.now();
const missedJob: OrgCronJob = {
  id: 'cron-missed',
  departmentId: 'dept-1',
  name: 'Missed job',
  cronExpression: '0 9 * * *',
  taskDirective: 'do missed work',
  enabled: true,
  nextRunAt: now - 10 * 60_000,
  missedRunPolicy: 'run-once-on-resume',
};
const healthyJob: OrgCronJob = {
  id: 'cron-healthy',
  departmentId: 'dept-1',
  name: 'Healthy job',
  cronExpression: '0 9 * * *',
  taskDirective: 'do healthy work',
  enabled: true,
  nextRunAt: now + 60 * 60_000,
};

describe('OrgCronJobManager missed-run labelling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    resetOrgStoreForTesting();
    setOrgStoreSnapshot({ hierarchy, projects: [], cronJobs: [missedJob, healthyJob] });
  });

  afterEach(() => {
    cleanup();
  });

  it('badges only the job with a pending missed run and warns on its delete confirmation', async () => {
    render(<OrgCronJobManager open onClose={vi.fn()} />);

    expect(await screen.findByText(/^Missed run /)).toBeTruthy();
    expect(screen.getAllByText(/Missed run/).length).toBe(1);

    fireEvent.click(screen.getAllByRole('button', { name: 'Delete' })[0]);

    await waitFor(() => {
      expect(screen.getByText(/A missed run is pending/)).toBeTruthy();
    });
  });

  it('shows no missed warning for a healthy job delete confirmation', async () => {
    render(<OrgCronJobManager open onClose={vi.fn()} />);

    await screen.findByText(/^Missed run /);
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete' })[1]);

    await waitFor(() => {
      expect(screen.getByText('Delete this cron job?')).toBeTruthy();
    });
    expect(screen.queryByText(/A missed run is pending/)).toBeNull();
  });
});
