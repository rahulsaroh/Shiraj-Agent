/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Message } from '@arco-design/web-react';
import { OrgRdFactoryView } from '@renderer/pages/organization/rdFactory/OrgRdFactoryView';

const mockList = vi.fn();
const mockAdd = vi.fn();
const mockSyncRepo = vi.fn();
const mockOpenFolder = vi.fn();
const mockGetAssignment = vi.fn();
const mockSetAssignment = vi.fn();
const mockOnProgress = vi.fn(() => () => {});
const mockExecuteStateTool = vi.fn();

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? _key,
  }),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    knowledgeRepo: {
      list: (...args: unknown[]) => mockList(...args),
      add: (...args: unknown[]) => mockAdd(...args),
      syncRepo: (...args: unknown[]) => mockSyncRepo(...args),
      openFolder: (...args: unknown[]) => mockOpenFolder(...args),
      getAssignment: (...args: unknown[]) => mockGetAssignment(...args),
      setAssignment: (...args: unknown[]) => mockSetAssignment(...args),
      onProgress: (...args: unknown[]) => mockOnProgress(...args),
    },
    org: {
      executeStateTool: (...args: unknown[]) => mockExecuteStateTool(...args),
    },
  },
}));

vi.mock('@renderer/pages/organization/store/useOrgStore', () => ({
  useOrgStore: () => ({
    hierarchy: {
      rootCeo: {
        id: 'root-ceo',
        name: 'Root CEO',
        parentId: null,
        ceoAgent: { id: 'ceo', name: 'CEO' },
        status: 'idle',
        lastActiveAt: null,
      },
      departments: [
        {
          id: 'dept-rd',
          name: 'R&D Department',
          parentDepartmentId: null,
          departmentCeoAgent: { id: 'rd-head', name: 'RD Head', role: 'department_head' },
          teams: [],
          linkedProjects: [],
          status: 'idle',
          lastActiveAt: null,
        },
        {
          id: 'dept-yt',
          name: 'YouTube Department',
          parentDepartmentId: null,
          departmentCeoAgent: { id: 'yt-head', name: 'YT Head', role: 'department_head' },
          teams: [
            {
              id: 'team-yt-1',
              departmentId: 'dept-yt',
              name: 'Channel 1 Team',
              teamLeadAgent: { id: 'yt-lead-1', name: 'YT Lead', role: 'team_lead' },
              specialistMembers: [],
              status: 'idle',
              lastActiveAt: null,
              workspacePath: 'C:\\Projects\\YT1',
            },
          ],
          linkedProjects: [],
          status: 'idle',
          lastActiveAt: null,
        },
      ],
      lastUpdated: 1,
    },
    members: [],
  }),
}));

describe('OrgRdFactoryView', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(Message, 'success').mockImplementation(() => () => {});
    vi.spyOn(Message, 'warning').mockImplementation(() => () => {});
    vi.spyOn(Message, 'error').mockImplementation(() => () => {});
    mockList.mockResolvedValue([
      {
        id: 'repo-1',
        name: 'video-pipeline',
        gitUrl: 'https://github.com/acme/video-pipeline',
        ref: 'main',
        cachePath: 'C:\\RD\\video-pipeline',
        syncStatus: 'ready',
        updatePolicy: 'auto',
        trustStatus: 'trusted',
        manifest: {
          alwaysOnRules: [
            { id: 'r1', name: 'rule1', relativePath: 'RULES.md', content: '', sizeBytes: 10, priority: 1 },
          ],
          onDemandSkills: [{ id: 's1', name: 'ffmpeg-edit', description: 'Video edit', relativePath: 'SKILL.md' }],
          setupFiles: [],
          estimatedTokens: 100,
        },
        createdAt: 1,
        updatedAt: 1,
      },
    ]);
    mockAdd.mockResolvedValue({
      id: 'repo-2',
      name: 'audio-tools',
      gitUrl: 'https://github.com/acme/audio-tools',
      cachePath: 'C:\\RD\\audio-tools',
    });
    mockExecuteStateTool.mockResolvedValue({ success: true });
    mockGetAssignment.mockResolvedValue(undefined);
    mockSetAssignment.mockResolvedValue(undefined);
  });

  it('renders ingested R&D repos and allows ingesting new GitHub repo URLs', async () => {
    render(<OrgRdFactoryView />);

    await waitFor(() => {
      expect(screen.getByText('video-pipeline')).toBeTruthy();
      expect(screen.getByText('ffmpeg-edit')).toBeTruthy();
    });

    const textarea = screen.getByPlaceholderText(/repo-one/i);
    fireEvent.change(textarea, { target: { value: 'https://github.com/acme/audio-tools' } });

    const ingestBtn = screen.getByRole('button', { name: /Ingest Repos/i });
    fireEvent.click(ingestBtn);

    await waitFor(() => {
      expect(mockAdd).toHaveBeenCalledWith({
        name: 'audio-tools',
        gitUrl: 'https://github.com/acme/audio-tools',
        ref: undefined,
      });
      expect(mockExecuteStateTool).toHaveBeenCalledWith('attach_repo_team', {
        repo_url: 'https://github.com/acme/audio-tools',
        department_id: 'dept-rd',
        name: 'audio-tools',
        folder: 'C:\\RD\\audio-tools',
        checkout_path: 'C:\\RD\\audio-tools',
      });
    });
  });
});
