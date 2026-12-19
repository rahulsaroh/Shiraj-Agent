import { ArtifactPanel } from '@renderer/pages/organization/ArtifactPanel';
import type { WorkArtifact } from '@/common/types/run/artifact';
import { act, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { vi } from 'vitest';

vi.mock('@/common', () => ({
  ipcBridge: {
    dialog: { showOpen: { invoke: vi.fn() } },
    shell: { openExternal: { invoke: vi.fn(async () => true) } },
  },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }) }));

const { ipcBridge } = await import('@/common');
const picker = vi.mocked(ipcBridge.dialog.showOpen.invoke);
const openExternal = vi.mocked(ipcBridge.shell.openExternal.invoke);
const scope = { projectId: 'p1', runId: 'r1' };
const artifact: WorkArtifact = {
  ...scope,
  id: 'a1',
  kind: 'file',
  name: 'report.txt',
  path: 'report.txt',
  updatedAt: 1_700_000_000_000,
};

it('registers a picked file through the injected API and refreshes metadata', async () => {
  const listArtifacts = vi.fn().mockResolvedValue([artifact]).mockResolvedValueOnce([]);
  const registerArtifact = vi.fn().mockResolvedValue(artifact);
  picker.mockResolvedValue(['/workspace/report.txt']);
  const user = (await import('@testing-library/user-event')).default.setup();
  render(<ArtifactPanel {...scope} rootPath='/workspace' api={{ listArtifacts, registerArtifact }} />);
  await waitFor(() => expect(listArtifacts).toHaveBeenCalledWith(scope));
  await act(async () => {
    await user.click(screen.getByRole('button', { name: 'fileSelection.selectFile' }));
  });
  expect(picker).toHaveBeenCalledWith({ properties: ['openFile'], defaultPath: '/workspace' });
  expect(registerArtifact).toHaveBeenCalledWith({ ...scope, kind: 'file', path: '/workspace/report.txt' });
  expect(await screen.findByText('report.txt', { selector: 'strong' })).toBeInTheDocument();
});

it('opens the clicked preview line in VS Code at that line, never for plain artifacts', async () => {
  const listArtifacts = vi.fn().mockResolvedValue([artifact]);
  const readArtifactPreview = vi.fn().mockResolvedValue('first\nsecond line\nthird');
  const user = (await import('@testing-library/user-event')).default.setup();
  render(<ArtifactPanel {...scope} api={{ listArtifacts, readArtifactPreview }} />);
  await act(async () => {
    await user.click(await screen.findByRole('button', { name: 'preview.preview' }));
  });
  await act(async () => {
    await user.click(screen.getByRole('button', { name: 'second line' }));
  });
  expect(openExternal).toHaveBeenCalledWith('vscode://file/report.txt:2');
});

it('shows failure without attempting to read file contents', async () => {
  const api = { listArtifacts: vi.fn().mockResolvedValue([]), registerArtifact: vi.fn() };
  picker.mockResolvedValue(['/workspace/outside.txt']);
  api.registerArtifact.mockRejectedValue(new Error('outside root'));
  const user = (await import('@testing-library/user-event')).default.setup();
  render(<ArtifactPanel {...scope} api={api} />);
  await act(async () => {
    await user.click(screen.getByRole('button', { name: 'fileSelection.selectFile' }));
  });
  expect(screen.getByText('common.error')).toBeInTheDocument();
  expect(screen.queryByText('No file bytes')).not.toBeInTheDocument();
});
