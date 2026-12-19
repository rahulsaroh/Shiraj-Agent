/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import RecoveryPanel from '@renderer/pages/organization/RecoveryPanel';

const openExternal = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock('@/common', () => ({ ipcBridge: { shell: { openExternal: { invoke: openExternal } } } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

describe('recovery confirmation', () => {
  it('opens a text conflict at its line and a binary conflict by path', async () => {
    const listRecovery = vi.fn().mockResolvedValue({
      checkpoints: [],
      worktreeInfo: null,
      manifests: [
        {
          checkpointId: 'org-manifest-1',
          files: [{ path: 'src/file.ts' }, { path: 'image.bin' }, { path: 'missing.ts' }],
        },
      ],
    });
    const planRestore = vi.fn().mockResolvedValue([
      { path: 'src/file.ts', conflict: true, currentDigest: 'present', conflictLine: 12 },
      { path: 'image.bin', conflict: true, currentDigest: 'present' },
      { path: 'missing.ts', conflict: true, currentDigest: null },
    ]);
    const user = userEvent.setup();
    render(
      <RecoveryPanel
        rootPath='C:/conflict project'
        workProjectId='conflict-project'
        listRecovery={listRecovery}
        restoreRecovery={vi.fn()}
        planRestore={planRestore}
      />
    );
    const [preview] = await screen.findAllByRole('button', { name: 'common.restoreAll' });
    await user.click(preview);
    const [textConflict, binaryConflict] = await screen.findAllByRole('button', {
      name: 'automation.automation.openInVscode',
    });
    await user.click(textConflict);
    await user.click(binaryConflict);
    expect(openExternal.mock.calls).toEqual([
      ['vscode://file/C:/conflict%20project/src/file.ts:12'],
      ['vscode://file/C:/conflict%20project/image.bin'],
    ]);
    expect(screen.getAllByRole('button', { name: 'automation.automation.openInVscode' })).toHaveLength(2);
  });

  it('requires explicit confirmation and forwards reviewed single-file digest', async () => {
    const listRecovery = vi.fn().mockResolvedValue({
      checkpoints: [],
      worktreeInfo: null,
      manifests: [{ checkpointId: 'org-manifest-1', files: [{ path: 'src/file.ts' }] }],
    });
    const restoreRecovery = vi.fn().mockResolvedValue({ success: true });
    const planRestore = vi
      .fn()
      .mockResolvedValue([{ path: 'src/file.ts', conflict: true, currentDigest: 'current-digest' }]);
    const user = userEvent.setup();
    render(
      <RecoveryPanel
        rootPath='C:/project'
        workProjectId='project-1'
        runId='run-1'
        listRecovery={listRecovery}
        restoreRecovery={restoreRecovery}
        planRestore={planRestore}
      />
    );
    await user.click(await screen.findByRole('button', { name: 'common.restore' }));
    expect(restoreRecovery).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'common.confirm' }));
    await waitFor(() =>
      expect(restoreRecovery).toHaveBeenCalledWith({
        rootPath: 'C:/project',
        workProjectId: 'project-1',
        runId: 'run-1',
        checkpointId: 'org-manifest-1',
        selectedPaths: ['src/file.ts'],
        expectedCurrentDigests: { 'src/file.ts': 'current-digest' },
      })
    );
  });

  it('confirms a whole-checkpoint restore with per-file conflict digests', async () => {
    const listRecovery = vi.fn().mockResolvedValue({
      checkpoints: [],
      worktreeInfo: null,
      manifests: [
        {
          checkpointId: 'org-manifest-1',
          files: [{ path: 'src/file.ts' }, { path: 'README.md' }],
        },
      ],
    });
    const planRestore = vi.fn().mockResolvedValue([
      { path: 'src/file.ts', conflict: true, currentDigest: 'ts-digest', conflictLine: 4 },
      { path: 'README.md', conflict: false, currentDigest: 'readme-digest' },
    ]);
    const restoreRecovery = vi.fn().mockResolvedValue({ success: true });
    const user = userEvent.setup();
    render(
      <RecoveryPanel
        rootPath='C:/project'
        workProjectId='project-1'
        runId='run-1'
        listRecovery={listRecovery}
        restoreRecovery={restoreRecovery}
        planRestore={planRestore}
      />
    );

    await user.click(await screen.findByRole('button', { name: 'common.restoreAll' }));
    expect(screen.getAllByText('src/file.ts')).not.toHaveLength(0);
    expect(screen.getAllByText('README.md')).not.toHaveLength(0);
    expect(restoreRecovery).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'common.confirm' }));
    await waitFor(() =>
      expect(restoreRecovery).toHaveBeenCalledWith({
        rootPath: 'C:/project',
        workProjectId: 'project-1',
        runId: 'run-1',
        checkpointId: 'org-manifest-1',
        selectedPaths: ['src/file.ts'],
        expectedCurrentDigests: { 'src/file.ts': 'ts-digest' },
      })
    );
  });

  it('restores only the paths checked in the preview, if one file is unchecked', async () => {
    const listRecovery = vi.fn().mockResolvedValue({
      checkpoints: [],
      worktreeInfo: null,
      manifests: [
        {
          checkpointId: 'org-manifest-1',
          files: [{ path: 'src/file.ts' }, { path: 'README.md' }],
        },
      ],
    });
    const planRestore = vi.fn().mockResolvedValue([
      { path: 'src/file.ts', conflict: true, currentDigest: 'ts-digest' },
      { path: 'README.md', conflict: true, currentDigest: 'readme-digest' },
    ]);
    const restoreRecovery = vi.fn().mockResolvedValue({ success: true });
    const user = userEvent.setup();
    render(
      <RecoveryPanel
        rootPath='C:/project'
        workProjectId='project-1'
        runId='run-1'
        listRecovery={listRecovery}
        restoreRecovery={restoreRecovery}
        planRestore={planRestore}
      />
    );

    await user.click(await screen.findByRole('button', { name: 'common.restoreAll' }));
    const checkboxes = document.querySelectorAll('input[type="checkbox"]');
    expect(checkboxes).toHaveLength(2);
    // Uncheck the first file (src/file.ts); README.md stays selected.
    await user.click(checkboxes[0]);

    await user.click(screen.getByRole('button', { name: 'common.confirm' }));
    await waitFor(() =>
      expect(restoreRecovery).toHaveBeenCalledWith(
        expect.objectContaining({
          checkpointId: 'org-manifest-1',
          selectedPaths: ['README.md'],
          expectedCurrentDigests: { 'README.md': 'readme-digest' },
        })
      )
    );
  });

  it('does not restore when only refreshing', async () => {
    const listRecovery = vi.fn().mockResolvedValue({ checkpoints: [], manifests: [], worktreeInfo: null });
    const restoreRecovery = vi.fn().mockRejectedValue(new Error('denied'));
    const user = userEvent.setup();
    render(
      <RecoveryPanel
        rootPath='C:/project'
        workProjectId='project-1'
        listRecovery={listRecovery}
        restoreRecovery={restoreRecovery}
      />
    );
    await user.click(await screen.findByRole('button', { name: 'common.refresh' }));
    expect(restoreRecovery).not.toHaveBeenCalled();
  });
});
