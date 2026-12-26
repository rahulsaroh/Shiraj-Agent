/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import OrganizationSiderContent from '@/renderer/components/layout/Sider/OrganizationSiderContent';
import OrgCronJobManager from '@/renderer/pages/organization/components/OrgCronJobManager';

const { mockAddOrgCronJob, mockRemoveOrgCronJob, mockToggleCronJob, mockRunOrgCronJob, mockUpdateOrgCronJob } =
  vi.hoisted(() => ({
    mockAddOrgCronJob: vi.fn(),
    mockRemoveOrgCronJob: vi.fn(),
    mockToggleCronJob: vi.fn(),
    mockRunOrgCronJob: vi.fn(),
    mockUpdateOrgCronJob: vi.fn(),
  }));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, opts?: { defaultValue?: string }) => opts?.defaultValue || _key,
  }),
}));

vi.mock('@arco-design/web-react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@arco-design/web-react')>();
  return {
    ...actual,
    Message: {
      success: vi.fn(),
      error: vi.fn(),
      info: vi.fn(),
      warning: vi.fn(),
    },
  };
});

vi.mock('@/renderer/pages/organization/store/useOrgStore', () => ({
  useOrgStore: () => ({
    hierarchy: {
      rootCeo: {
        id: 'root-ceo',
        name: 'Root CEO',
        parentId: null,
        ceoAgent: {
          id: 'agent-ceo',
          canonicalAgentId: 'canonical-ceo',
          name: 'Dr. Evelyn Vance',
          role: 'ceo',
          assignedTeamIds: [],
          lastActiveAt: null,
          status: 'idle',
        },
        lastActiveAt: null,
        status: 'idle',
      },
      departments: [
        {
          id: 'dept-media',
          name: 'Media Production',
          parentId: 'root-ceo',
          departmentCeoAgent: {
            id: 'head-media',
            canonicalAgentId: 'canonical-head-media',
            name: 'Media Head',
            role: 'department_head',
            assignedTeamIds: [],
            lastActiveAt: null,
            status: 'idle',
          },
          teams: [
            {
              id: 'team-yt',
              departmentId: 'dept-media',
              name: 'YouTube Creation & Posting',
              teamLeadAgent: {
                id: 'lead-yt',
                canonicalAgentId: 'canonical-lead-yt',
                name: 'YT Lead',
                role: 'team_lead',
                assignedTeamIds: ['team-yt'],
                lastActiveAt: null,
                status: 'idle',
              },
              specialistMembers: [],
              linkedProjectId: 'proj-yt',
              lastActiveAt: null,
              status: 'idle',
            },
          ],
          linkedProjects: [],
          lastActiveAt: null,
          status: 'idle',
        },
      ],
      lastUpdated: Date.now(),
    },
    projects: [
      {
        id: 'proj-yt',
        name: 'YouTube Channel',
        departmentId: 'dept-media',
        teamIds: ['team-yt'],
        status: 'active',
      },
    ],
    conversations: [],
    cronJobs: [],
    nodeStatuses: {},
    updateNodeStatus: vi.fn(),
    addOrgConversation: vi.fn(),
    addDepartment: vi.fn(),
    updateDepartment: vi.fn(),
    addSubTeam: vi.fn(),
    addOrgProject: vi.fn(),
    addTeamMember: vi.fn(),
    updateRootCeo: vi.fn(),
    selectedDepartmentId: null,
    selectedTeamId: null,
    selectedProjectId: null,
    setSelectedDepartment: vi.fn(),
    setSelectedTeam: vi.fn(),
    setSelectedProject: vi.fn(),
    clearOrgSelection: vi.fn(),
    orgViewMode: 'canvas',
    setOrgViewMode: vi.fn(),
    selectedConversationId: null,
    setSelectedConversationId: vi.fn(),
    addOrgCronJob: mockAddOrgCronJob,
    removeOrgCronJob: mockRemoveOrgCronJob,
    toggleCronJob: mockToggleCronJob,
    runOrgCronJob: mockRunOrgCronJob,
    updateOrgCronJob: mockUpdateOrgCronJob,
  }),
}));

describe('Org Automations UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders Org Automations in the sidebar even when no cron jobs exist yet', () => {
    render(
      <MemoryRouter>
        <OrganizationSiderContent collapsed={false} siderTooltipProps={{ mini: true } as never} />
        <Routes>
          <Route path='/automation' element={<OrgCronJobManager open={true} onClose={vi.fn()} />} />
        </Routes>
      </MemoryRouter>
    );

    const moreViewsToggle = screen.getByTestId('sider-org-quick-links-more-toggle');
    fireEvent.click(moreViewsToggle);
    const automationsEntry = screen.getByRole('button', { name: 'Automation' });
    expect(automationsEntry).toBeTruthy();
    fireEvent.click(automationsEntry, { altKey: true });
    expect(screen.getByText('Org Automations & Schedules')).toBeTruthy();
  });

  it('creates a weekly organization cron job with freshSession enabled by default', () => {
    render(<OrgCronJobManager open={true} onClose={vi.fn()} />);

    const nameInput = screen.getByPlaceholderText('e.g. Weekly YouTube Video Creation & Upload');
    const directiveInput = screen.getByPlaceholderText(
      'e.g. Research trending topics, script, generate, and post this week’s YouTube video'
    );

    fireEvent.change(nameInput, { target: { value: 'Weekly YT Video' } });
    fireEvent.change(directiveInput, { target: { value: 'Generate and upload weekly YouTube video' } });

    const submitBtn = screen.getByText('Create Scheduled Automation');
    fireEvent.click(submitBtn);

    expect(mockAddOrgCronJob).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Weekly YT Video',
        departmentId: 'dept-media',
        cronExpression: '0 9 * * MON',
        taskDirective: 'Generate and upload weekly YouTube video',
        freshSession: true,
        enabled: true,
      })
    );
  });

  it('does not create a cron job when name or directive is missing', () => {
    render(<OrgCronJobManager open={true} onClose={vi.fn()} />);
    fireEvent.click(screen.getByText('Create Scheduled Automation'));
    expect(mockAddOrgCronJob).not.toHaveBeenCalled();
  });
});
