/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SWRConfig } from 'swr';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import RunsInbox from '@renderer/pages/organization/RunsInbox';

const getUserConversations = vi.hoisted(() => vi.fn());
const onRunProgress = vi.hoisted(() => vi.fn(() => () => {}));

vi.mock('@/common', () => ({
  ipcBridge: {
    database: { getUserConversations: { invoke: getUserConversations } },
    org: { onRunProgress },
    conversation: { stop: { invoke: vi.fn() } },
  },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }),
}));

describe('RunsInbox', () => {
  const originalElectronAPI = window.electronAPI;

  beforeEach(() => {
    getUserConversations.mockResolvedValue({ items: [] });
  });

  afterEach(() => {
    window.electronAPI = originalElectronAPI;
    vi.clearAllMocks();
  });

  it('renders pendingPermission and planSummary lines when present and omits them when absent', async () => {
    window.electronAPI = {
      ...originalElectronAPI,
      orgListRuns: vi.fn().mockResolvedValue([
        {
          runId: 'run-1',
          source: 'org',
          status: 'running',
          label: 'Deploy release',
          parentId: 'proj-1',
          startedAt: 1000,
          updatedAt: 2000,
          completedAt: null,
          recovered: false,
          pendingPermission: { tool: 'bash', description: 'npm run deploy' },
          planSummary: ['Milestone 1: Build', 'Milestone 2: Verify'],
        },
        {
          runId: 'run-2',
          source: 'org',
          status: 'completed',
          label: 'Simple check',
          parentId: null,
          startedAt: 1000,
          updatedAt: 1500,
          completedAt: 1500,
          recovered: false,
        },
      ]),
    };

    render(
      <MemoryRouter>
        <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
          <RunsInbox />
        </SWRConfig>
      </MemoryRouter>
    );

    expect(await screen.findByText('Deploy release')).toBeTruthy();
    expect(screen.getByText('automation.pendingPermission')).toBeTruthy();
    expect(screen.getByText(/bash: npm run deploy/)).toBeTruthy();
    expect(screen.getByText(/automation\.planSummary: Milestone 1: Build · Milestone 2: Verify/)).toBeTruthy();
    expect(screen.getByText('Simple check')).toBeTruthy();
    expect(screen.queryAllByText('automation.pendingPermission')).toHaveLength(1);
  });
});
