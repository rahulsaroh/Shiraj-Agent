/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getFilesByDir: vi.fn(),
  openFile: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? _key,
  }),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    fs: {
      getFilesByDir: {
        invoke: mocks.getFilesByDir,
      },
    },
    shell: {
      openFile: {
        invoke: mocks.openFile,
      },
    },
  },
}));

import { OrgChatRightSidebar } from '@renderer/pages/organization/rightSidebar/OrgChatRightSidebar';

describe('OrgChatRightSidebar', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getFilesByDir.mockResolvedValue([]);
    mocks.openFile.mockResolvedValue(undefined);
  });

  it('renders nothing when collapsed', () => {
    const { container } = render(
      <OrgChatRightSidebar
        collapsed
        onToggle={vi.fn()}
        workspacePath='/tmp/apps'
        agentName='App Development Head'
        agentRole='Department CEO'
        isCeoChat={false}
        onOpenWorkspaceFolder={vi.fn()}
      />
    );

    expect(container.firstChild).toBeNull();
    expect(mocks.getFilesByDir).not.toHaveBeenCalled();
  });

  it('renders agent context and workspace files when expanded', async () => {
    mocks.getFilesByDir.mockResolvedValueOnce([
      { name: 'src', full_path: '/tmp/apps/src', is_dir: true },
      { name: 'README.md', full_path: '/tmp/apps/README.md', is_dir: false },
    ]);
    mocks.getFilesByDir.mockResolvedValueOnce([
      { name: 'index.ts', full_path: '/tmp/apps/src/index.ts', is_dir: false },
    ]);

    render(
      <OrgChatRightSidebar
        collapsed={false}
        onToggle={vi.fn()}
        workspacePath='/tmp/apps'
        agentName='App Development Head'
        agentRole='Department CEO'
        departmentName='App Development'
        projectName='App Development Head'
        isCeoChat={false}
        onOpenWorkspaceFolder={vi.fn()}
      />
    );

    expect(screen.getByTestId('org-chat-right-sidebar')).toBeInTheDocument();
    expect(screen.getByText('App Development Head')).toBeInTheDocument();
    expect(screen.getByText('Department CEO')).toBeInTheDocument();
    expect(screen.getByText('App Development')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('src')).toBeInTheDocument();
      expect(screen.getByText('README.md')).toBeInTheDocument();
    });

    // Click file opens it via shell.openFile
    await act(async () => {
      fireEvent.click(screen.getByText('README.md'));
    });
    expect(mocks.openFile).toHaveBeenCalledWith('/tmp/apps/README.md');

    // Click folder expands and lazy-loads children
    await act(async () => {
      fireEvent.click(screen.getByText('src'));
    });
    await waitFor(() => {
      expect(screen.getByText('index.ts')).toBeInTheDocument();
    });
  });

  it('shows bind folder prompt when workspacePath is missing', () => {
    const onOpenWorkspaceFolder = vi.fn();
    render(
      <OrgChatRightSidebar
        collapsed={false}
        onToggle={vi.fn()}
        workspacePath={null}
        agentName='Root CEO'
        isCeoChat
        onOpenWorkspaceFolder={onOpenWorkspaceFolder}
      />
    );

    const openBtn = screen.getByRole('button', { name: 'Open Folder' });
    fireEvent.click(openBtn);
    expect(onOpenWorkspaceFolder).toHaveBeenCalledTimes(1);
  });
});
