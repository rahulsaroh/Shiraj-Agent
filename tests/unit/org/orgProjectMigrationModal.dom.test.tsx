/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrgProject } from '@/types/organization';
import { OrgProjectMigrationModal } from '@/renderer/pages/organization/commandCenter/OrgProjectMigrationModal';

type MigrationPreviewResponse = {
  conversationsToMigrate: number;
  directivesToMigrate: number;
  folderConflict: string | null;
  projectFolderPath: string | null;
  existingTeamRootPath: string | null;
};

type MigrateRequest = {
  projectId: string;
  teamId: string;
  options?: { folderReview?: { useProjectFolder?: boolean; acceptExistingTeamRoot?: boolean } };
};

const previewMock =
  vi.fn<(params: { projectId: string; teamId: string }) => Promise<MigrationPreviewResponse | undefined>>();
const migrateMock = vi.fn<(params: MigrateRequest) => Promise<{ success?: boolean; error?: string } | undefined>>();

const PROJECT: OrgProject = {
  id: 'project-1',
  name: 'Alpha',
  departmentId: 'dept-x',
  teamIds: [],
  status: 'active',
  workspacePath: 'C:\\projects\\alpha',
};

const PROJECT_FOLDER = 'C:\\projects\\alpha';
const TEAM_ROOT = 'C:\\teams\\resolved-team';

// Mirrors the blocking messages produced by orgTeamPermanenceService (getFolderConflict).
const boundaryConflict =
  'Conflicting team folder boundary for team-resolved: existing "C:\\teams\\resolved-team" differs from project folder "C:\\projects\\alpha". Review required before migration.';
const revocationConflict =
  'Team folder authorization for team-resolved was explicitly revoked; review required before migrating project-1.';

const orgStoreState = {
  hierarchy: {
    departments: [
      {
        id: 'dept-x',
        name: 'Alpha Dept',
        teams: [
          { id: 'team-resolved', name: 'Resolved Team' },
          { id: 'team-other', name: 'Other Team' },
        ],
      },
    ],
  },
};

vi.mock('@/renderer/pages/organization/store/useOrgStore', () => ({
  useOrgStore: () => orgStoreState,
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      const template = typeof options?.defaultValue === 'string' ? options.defaultValue : key;
      return template.replace(/\{\{(\w+)\}\}/g, (_match, token: string) => String(options?.[token] ?? `{{${token}}}`));
    },
  }),
}));

// Keep Arco real (Modal/Button/Radio/Alert) except Select, which renders as a native <select>
// so team choice stays deterministic in jsdom instead of driving the popup dropdown.
vi.mock('@arco-design/web-react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@arco-design/web-react')>();
  const ReactModule = await import('react');
  const Select = ({
    options = [],
    value,
    onChange,
    placeholder,
  }: {
    options?: { label: string; value: string }[];
    value?: string;
    onChange?: (value: string) => void;
    placeholder?: string;
  }) =>
    ReactModule.createElement(
      'select',
      {
        'aria-label': placeholder ?? 'destination team',
        value: value ?? '',
        onChange: (event: React.ChangeEvent<HTMLSelectElement>) => onChange?.(event.target.value),
      },
      [
        ReactModule.createElement('option', { key: '__empty__', value: '' }, ''),
        ...options.map((option) =>
          ReactModule.createElement('option', { key: option.value, value: option.value }, option.label)
        ),
      ]
    );
  return { ...actual, Select };
});

const onCloseMock = vi.fn();

const selectTeam = (teamId = 'team-resolved') => {
  fireEvent.change(screen.getByLabelText('Select destination team'), { target: { value: teamId } });
};

beforeEach(() => {
  previewMock.mockReset();
  migrateMock.mockReset();
  onCloseMock.mockReset();
  (window as unknown as { electronAPI: unknown }).electronAPI = {
    orgTeamMigrationPreview: previewMock,
    orgTeamMigrationMigrate: migrateMock,
  };
});

afterEach(cleanup);

describe('OrgProjectMigrationModal renderer flow', () => {
  it('keeps apply blocked until an explicit review choice is made for a folder conflict', async () => {
    previewMock.mockResolvedValue({
      conversationsToMigrate: 2,
      directivesToMigrate: 1,
      folderConflict: boundaryConflict,
      projectFolderPath: PROJECT_FOLDER,
      existingTeamRootPath: TEAM_ROOT,
    });

    render(<OrgProjectMigrationModal project={PROJECT} onClose={onCloseMock} />);
    selectTeam();

    expect(await screen.findByText(boundaryConflict)).toBeInTheDocument();
    expect(screen.getByText('2 conversations, 1 directives will be migrated')).toBeInTheDocument();

    const applyButton = screen.getByRole('button', { name: 'Migrate' });
    expect(applyButton).toBeDisabled();
    fireEvent.click(applyButton);
    expect(migrateMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('radio', { name: 'Keep the project folder as the team folder' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Migrate' })).toBeEnabled());

    fireEvent.click(screen.getByRole('button', { name: 'Migrate' }));
    await waitFor(() =>
      expect(migrateMock).toHaveBeenCalledWith({
        projectId: 'project-1',
        teamId: 'team-resolved',
        options: { folderReview: { useProjectFolder: true } },
      })
    );
  });

  it('does not apply when the user cancels after reviewing a conflict', async () => {
    previewMock.mockResolvedValue({
      conversationsToMigrate: 1,
      directivesToMigrate: 0,
      folderConflict: boundaryConflict,
      projectFolderPath: PROJECT_FOLDER,
      existingTeamRootPath: TEAM_ROOT,
    });

    render(<OrgProjectMigrationModal project={PROJECT} onClose={onCloseMock} />);
    selectTeam();

    expect(await screen.findByText(boundaryConflict)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'Accept the existing team folder without changing it' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Migrate' })).toBeEnabled());

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onCloseMock).toHaveBeenCalledTimes(1);
    expect(migrateMock).not.toHaveBeenCalled();
  });

  it('sends acceptExistingTeamRoot when the existing team root is the reviewed choice', async () => {
    previewMock.mockResolvedValue({
      conversationsToMigrate: 3,
      directivesToMigrate: 2,
      folderConflict: boundaryConflict,
      projectFolderPath: PROJECT_FOLDER,
      existingTeamRootPath: TEAM_ROOT,
    });
    migrateMock.mockResolvedValue({ success: true });

    render(<OrgProjectMigrationModal project={PROJECT} onClose={onCloseMock} />);
    selectTeam();

    expect(await screen.findByText(boundaryConflict)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'Accept the existing team folder without changing it' }));
    fireEvent.click(screen.getByRole('button', { name: 'Migrate' }));

    await waitFor(() =>
      expect(migrateMock).toHaveBeenCalledWith({
        projectId: 'project-1',
        teamId: 'team-resolved',
        options: { folderReview: { acceptExistingTeamRoot: true } },
      })
    );
    expect(await screen.findByText('Migration completed.')).toBeInTheDocument();
  });

  it('cannot apply a revoked folder authorization even after review', async () => {
    previewMock.mockResolvedValue({
      conversationsToMigrate: 1,
      directivesToMigrate: 1,
      folderConflict: revocationConflict,
      projectFolderPath: PROJECT_FOLDER,
      existingTeamRootPath: null,
    });
    migrateMock.mockResolvedValue({ success: false, error: revocationConflict });

    render(<OrgProjectMigrationModal project={PROJECT} onClose={onCloseMock} />);
    selectTeam();

    expect(await screen.findByText(revocationConflict)).toBeInTheDocument();

    const existingRootOption = screen.getByRole('radio', {
      name: 'Accept the existing team folder without changing it',
    });
    expect(existingRootOption).toBeDisabled();
    fireEvent.click(existingRootOption);

    const applyButton = screen.getByRole('button', { name: 'Migrate' });
    expect(applyButton).toBeDisabled();
    fireEvent.click(applyButton);
    expect(migrateMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('radio', { name: 'Keep the project folder as the team folder' }));
    fireEvent.click(screen.getByRole('button', { name: 'Migrate' }));

    await waitFor(() =>
      expect(migrateMock).toHaveBeenCalledWith({
        projectId: 'project-1',
        teamId: 'team-resolved',
        options: { folderReview: { useProjectFolder: true } },
      })
    );

    await waitFor(() => expect(screen.getAllByText(revocationConflict).length).toBeGreaterThanOrEqual(2));
    expect(screen.queryByText('Migration completed.')).not.toBeInTheDocument();
  });
});
