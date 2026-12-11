/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * R3: OrgProposalCard appears for a fixture proposal, accepts user edits,
 * and approving creates the edited department/project in the real store.
 */

import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { OrgProposalCard } from '@/renderer/pages/organization/components/OrgProposalCard';
import { createDefaultOrgHierarchy } from '@/renderer/pages/organization/utils/defaultOrgSeed';

const holder = vi.hoisted(() => ({ masterRoot: '' }));
const { executeStateToolMock } = vi.hoisted(() => ({
  executeStateToolMock: vi.fn(async (tool: string, args: Record<string, unknown>) => ({
    id: `${tool}-1`,
    name: String(args.name ?? tool),
  })),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    org: {
      saveData: vi.fn(async () => undefined),
      loadData: vi.fn(async () => null),
      getMembers: vi.fn(async () => []),
      saveMembers: vi.fn(async () => undefined),
      getProjects: vi.fn(async () => []),
      saveProjects: vi.fn(async () => true),
      getMasterRoot: vi.fn(async () => holder.masterRoot || null),
      assertWithinScope: vi.fn(async (target: string) => ({ allowed: true, resolved: target })),
      grantWorkspaceFolder: vi.fn(async (target: string) => ({ valid: true, resolvedPath: target })),
      executeStateTool: executeStateToolMock,
    },
    assistants: {
      list: { invoke: vi.fn(async () => []) },
      get: { invoke: vi.fn(async () => null) },
    },
    team: {
      create: { invoke: vi.fn(async () => ({ id: 'backend-team-1' })) },
      update: { invoke: vi.fn(async () => true) },
      get: { invoke: vi.fn(async () => null) },
    },
    conversation: {
      create: { invoke: vi.fn(async () => ({ id: 'conv-1' })) },
      update: { invoke: vi.fn(async () => true) },
    },
    mode: {
      listProviders: { invoke: vi.fn(async () => []) },
    },
  },
}));

vi.mock('@/renderer/services/i18n', () => ({
  default: {
    t: (key: string, opts?: Record<string, unknown>) => (opts?.defaultValue as string) || key,
  },
}));

vi.mock('@arco-design/web-react', async (importOriginal) => {
  const original = (await importOriginal()) as Record<string, unknown>;
  return {
    ...original,
    Message: {
      success: vi.fn(),
      error: vi.fn(),
      warning: vi.fn(),
      info: vi.fn(),
    },
  };
});

describe('R3 OrgProposalCard fixture flow', () => {
  let deptFolder: string;
  let projectFolder: string;

  beforeEach(async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'org-r3-card-'));
    holder.masterRoot = root;
    deptFolder = path.join(root, 'app-builder');
    projectFolder = path.join(deptFolder, 'flutter_app1');
    fs.mkdirSync(projectFolder, { recursive: true });
    fs.writeFileSync(path.join(projectFolder, 'pubspec.yaml'), 'name: flutter_app1\n');

    const { setOrgStoreSnapshot } = await import('@/renderer/pages/organization/store/useOrgStore');
    const hierarchy = createDefaultOrgHierarchy();
    hierarchy.rootCeo.workspacePath = root;
    hierarchy.rootCeo.ceoAgent.workspacePath = root;
    hierarchy.departments = [];
    setOrgStoreSnapshot({
      hierarchy,
      projects: [],
      members: [],
      conversations: [],
      activeScope: 'organization',
    } as never);
  });

  it('appears, edits, and approves into edited department and project', async () => {
    const onApprove = vi.fn();
    const onReject = vi.fn();

    render(
      <OrgProposalCard
        cardData={{
          id: 'r3-card-proposal',
          departments: [
            {
              name: 'app-builder',
              folder: deptFolder,
              description: 'Mobile apps',
              projects: [{ name: 'flutter_app1', folder: projectFolder, description: 'Flutter app' }],
            },
          ],
          suggestedMembers: [],
        }}
        onApprove={onApprove}
        onReject={onReject}
      />
    );

    // Card appears with proposal content.
    expect(screen.getByText('app-builder')).toBeTruthy();
    expect(screen.getByText('flutter_app1')).toBeTruthy();

    // Nothing exists before approval.
    const { getOrgStoreSnapshot } = await import('@/renderer/pages/organization/store/useOrgStore');
    expect(getOrgStoreSnapshot().hierarchy.departments).toHaveLength(0);

    // Edit department + project names in the card.
    fireEvent.click(screen.getByText(/Edit/i));
    const deptInput = screen.getByDisplayValue('app-builder');
    const projectInput = screen.getByDisplayValue('flutter_app1');
    fireEvent.change(deptInput, { target: { value: 'Edited App Department' } });
    fireEvent.change(projectInput, { target: { value: 'Edited Flutter Project' } });

    // Approve: the card delegates creation to the main process (SQLite owner)
    // via typed executeStateTool commands; it executes nothing itself.
    executeStateToolMock.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /Approve/i }));

    await waitFor(() => expect(onApprove).toHaveBeenCalled(), { timeout: 8000 });

    expect(executeStateToolMock).toHaveBeenCalledWith(
      'create_department',
      expect.objectContaining({ name: 'Edited App Department', folder: deptFolder })
    );
    expect(executeStateToolMock).toHaveBeenCalledWith(
      'create_project',
      expect.objectContaining({
        name: 'Edited Flutter Project',
        folder: projectFolder,
        departmentId: 'create_department-1',
      })
    );

    const createdRefs = onApprove.mock.calls[0][0] as Array<{ name: string }>;
    expect(createdRefs.map((ref) => ref.name)).toContain('Edited App Department');
    expect(createdRefs.map((ref) => ref.name)).toContain('Edited Flutter Project');
  }, 20000);
});
