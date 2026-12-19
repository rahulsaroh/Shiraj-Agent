/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SWRConfig } from 'swr';
import { ArtifactPanel } from '@/renderer/pages/organization/ArtifactPanel';
import { buildVscodeFileUrl } from '@renderer/utils/file/fileUrls';

const mocks = vi.hoisted(() => ({
  openFile: vi.fn(),
  openExternal: vi.fn(),
  launchPreview: vi.fn(),
  hasPreviewContext: { value: false },
}));

vi.mock('@/common', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/common')>();
  return {
    ...actual,
    ipcBridge: {
      ...(actual as { ipcBridge?: object }).ipcBridge,
      shell: {
        openFile: { invoke: mocks.openFile },
        openExternal: { invoke: mocks.openExternal },
      },
      dialog: { showOpen: { invoke: vi.fn() } },
    },
  };
});

vi.mock('@renderer/hooks/file/usePreviewLauncher', () => ({
  usePreviewLauncher: () => ({ launchPreview: mocks.launchPreview }),
}));

vi.mock('@renderer/pages/conversation/Preview/context/PreviewContext', () => ({
  useOptionalPreviewContext: () => (mocks.hasPreviewContext.value ? { openPreview: vi.fn() } : null),
}));

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>();
  return { ...actual, useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) };
});

const FILE_ARTIFACT = {
  id: 'a1',
  runId: 'run-1',
  projectId: 'proj-1',
  name: 'report.md',
  updatedAt: 1700000000000,
  kind: 'file' as const,
  path: '/proj/report.md',
  checkpointId: 'ckpt-9',
};
const LINK_ARTIFACT = {
  id: 'a2',
  runId: 'run-1',
  projectId: 'proj-1',
  name: 'Site',
  updatedAt: 1700000001000,
  kind: 'external' as const,
  url: 'https://example.com/out',
};

const api = {
  listArtifacts: vi.fn(),
  registerArtifact: vi.fn(),
  readArtifactPreview: vi.fn(),
};

function renderPanel() {
  return render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <ArtifactPanel projectId='proj-1' runId='run-1' rootPath='/proj' api={api} />
    </SWRConfig>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.hasPreviewContext.value = false;
  mocks.launchPreview.mockResolvedValue(undefined);
  mocks.openFile.mockResolvedValue(undefined);
  mocks.openExternal.mockResolvedValue(undefined);
  api.listArtifacts.mockResolvedValue([FILE_ARTIFACT, LINK_ARTIFACT]);
  api.readArtifactPreview.mockResolvedValue('# Report\nbody');
});

describe('ArtifactPanel', () => {
  it('lists artifacts with checkpoint lineage and opens them via the shell bridge', async () => {
    renderPanel();
    expect(await screen.findByText('report.md')).toBeTruthy();
    expect(screen.getByText(/automation\.checkpoint.*ckpt-9/)).toBeTruthy();
    const [fileBtn, linkBtn] = await screen.findAllByText('common.open');
    fireEvent.click(fileBtn);
    await waitFor(() => expect(mocks.openFile).toHaveBeenCalledWith('/proj/report.md'));
    fireEvent.click(linkBtn);
    await waitFor(() => expect(mocks.openExternal).toHaveBeenCalledWith('https://example.com/out'));
  });

  it('surfaces an error when opening an artifact fails', async () => {
    mocks.openFile.mockRejectedValue(new Error('no handler'));
    renderPanel();
    await screen.findByText('report.md');
    const [fileBtn] = await screen.findAllByText('common.open');
    fireEvent.click(fileBtn);
    expect(await screen.findByText('common.error')).toBeTruthy();
  });

  it('previews file content through the main-side read and opens in VS Code', async () => {
    renderPanel();
    await screen.findByText('report.md');
    fireEvent.click(await screen.findByText('preview.preview'));
    await waitFor(() =>
      expect(api.readArtifactPreview).toHaveBeenCalledWith(expect.objectContaining({ artifactId: 'a1' }))
    );
    expect(await screen.findByText(/Report/)).toBeTruthy();
    fireEvent.click(await screen.findByText('automation.automation.openInVscode'));
    await waitFor(() => expect(mocks.openExternal).toHaveBeenCalledWith('vscode://file//proj/report.md'));
  });

  it('shows preview for an artifact whose fixture ids differ from the panel scope (service enforces)', async () => {
    api.listArtifacts.mockResolvedValue([{ ...FILE_ARTIFACT, id: 'other-run', runId: 'run-2', projectId: 'proj-2' }]);
    renderPanel();
    fireEvent.click(await screen.findByText('preview.preview'));
    await waitFor(() =>
      expect(api.readArtifactPreview).toHaveBeenCalledWith(expect.objectContaining({ artifactId: 'other-run' }))
    );
  });

  it('routes rich preview through the conversation launcher when context exists', async () => {
    mocks.hasPreviewContext.value = true;
    api.listArtifacts.mockResolvedValue([{ ...FILE_ARTIFACT, id: 'a2', path: '/proj/chart.png' }]);
    renderPanel();
    fireEvent.click(await screen.findByText('preview.preview'));
    await waitFor(() =>
      expect(mocks.launchPreview).toHaveBeenCalledWith({
        originalPath: '/proj/chart.png',
        contentType: 'image',
        editable: false,
      })
    );
    expect(api.readArtifactPreview).not.toHaveBeenCalled();
  });

  it('falls back to OS-open labelled button for rich artifacts without context', async () => {
    api.listArtifacts.mockResolvedValue([{ ...FILE_ARTIFACT, id: 'a2', path: '/proj/chart.png' }]);
    renderPanel();
    fireEvent.click(await screen.findByText('automation.automation.openExternally'));
    await waitFor(() => expect(mocks.openFile).toHaveBeenCalledWith('/proj/chart.png'));
    expect(mocks.launchPreview).not.toHaveBeenCalled();
    expect(api.readArtifactPreview).not.toHaveBeenCalled();
  });
});

describe('VS Code file URL', () => {
  it('normalizes a Windows path and encodes URL delimiters in the filename', () => {
    expect(buildVscodeFileUrl('C:\\my project\\file#1.ts')).toBe('vscode://file/C:/my%20project/file%231.ts');
  });

  it('appends one-based line and optional column coordinates', () => {
    expect(buildVscodeFileUrl('/project/file.ts', { line: 7 })).toBe('vscode://file//project/file.ts:7');
    expect(buildVscodeFileUrl('/project/file.ts', { line: 7, column: 2 })).toBe('vscode://file//project/file.ts:7:2');
  });

  it('omits invalid coordinates', () => {
    expect(buildVscodeFileUrl('/project/file.ts', { line: 0, column: 2 })).toBe('vscode://file//project/file.ts');
    expect(buildVscodeFileUrl('/project/file.ts', { line: 7, column: -1 })).toBe('vscode://file//project/file.ts:7');
  });
});
