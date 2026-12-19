/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { OrgRoutingView } from '@renderer/pages/organization/commandCenter/OrgRoutingView';

const { executeStateTool, markRoutingPaneFailed, markRoutingPaneSent, refreshAllTasks, showError } = vi.hoisted(() => ({
  executeStateTool: vi.fn(),
  markRoutingPaneFailed: vi.fn(),
  markRoutingPaneSent: vi.fn(),
  refreshAllTasks: vi.fn(),
  showError: vi.fn(),
}));
let existingTaskId: string | null = null;
let restoredPaneStatus: 'pending' | 'sent' = 'pending';

vi.mock('@/common', () => ({ ipcBridge: { org: { executeStateTool } } }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key }),
}));
vi.mock('@arco-design/web-react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@arco-design/web-react')>()),
  Message: { error: showError, warning: vi.fn(), success: vi.fn() },
}));
vi.mock('@renderer/pages/organization/store/useOrgStore', () => ({
  useOrgStore: () => ({
    hierarchy: {
      departments: [
        {
          id: 'dept-revenue',
          name: 'Revenue',
          teams: [{ id: 'team-billing', name: 'Billing', teamLeadAgent: { id: 'billing-head' } }],
        },
      ],
    },
  }),
}));
vi.mock('@renderer/pages/organization/store/useOrgTelemetryStore', () => ({
  useOrgTelemetryStore: vi.fn(),
}));
vi.mock('@renderer/pages/organization/store/useOrgTasksStore', () => ({
  useOrgTasksStore: () => ({
    allTasks: [],
    refreshAllTasks,
    routingPanes: [
      {
        paneId: 'billing-pane',
        teamId: 'team-billing',
        teamName: 'Billing',
        taskId: existingTaskId,
        senderTeamId: 'team-billing',
        departmentId: 'dept-revenue',
        status: restoredPaneStatus,
        message: 'Write the revenue runbook',
      },
    ],
    markRoutingPaneSent,
    markRoutingPaneFailed,
    markRoutingPaneRouting: vi.fn(),
    focusRoutingPane: vi.fn(),
  }),
}));

it('routes Execute through main and displays the backend rejection on the originating view', async () => {
  existingTaskId = null;
  restoredPaneStatus = 'pending';
  const error = 'Folder-bound assignments require an execution backend that enforces the team folder.';
  executeStateTool.mockResolvedValue({ success: false, dispatched: false, orgTaskId: 'task-billing', error });
  const onOpenTeamChat = vi.fn();
  render(<OrgRoutingView onOpenTeamChat={onOpenTeamChat} />);
  await waitFor(() => expect(refreshAllTasks).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('button', { name: 'Execute' }));

  await waitFor(() => expect(showError).toHaveBeenCalledWith(error));
  expect(executeStateTool).toHaveBeenCalledWith(
    'assign_task',
    {
      text: 'Write the revenue runbook',
      routing_contract: {
        policy: { mode: 'department-led', departmentId: 'dept-revenue', preferTeamId: 'team-billing' },
      },
    },
    { agentId: 'billing-head', deptId: 'dept-revenue' }
  );
  expect(markRoutingPaneSent).not.toHaveBeenCalled();
  expect(markRoutingPaneFailed).toHaveBeenCalledWith('billing-pane', 'task-billing');
  expect(onOpenTeamChat).not.toHaveBeenCalled();
});

it('does not offer Execute for a restored pane that already has a task id', () => {
  existingTaskId = 'task-already-dispatched';
  restoredPaneStatus = 'pending';
  executeStateTool.mockClear();

  render(<OrgRoutingView onOpenTeamChat={vi.fn()} />);

  expect(screen.queryByRole('button', { name: 'Execute' })).not.toBeInTheDocument();
  expect(executeStateTool).not.toHaveBeenCalled();

  existingTaskId = null;
  restoredPaneStatus = 'pending';
});
