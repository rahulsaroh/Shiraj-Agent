/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import { buildVscodeFileUrl } from '@renderer/utils/file/fileUrls';
import { Button, Checkbox, Modal, Popconfirm, Spin, Tag } from '@arco-design/web-react';
import {
  allRecoveryPaths,
  clampRestoreLine,
  defaultRecoverySelection,
  filterSelectedEntries,
  toggleRecoveryPath,
} from '@renderer/pages/organization/utils/recoverySelection';
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import useSWR from 'swr';
import type {
  OrgRecoveryCreate,
  OrgRecoveryInfo,
  OrgRecoveryRestore,
  OrgRecoveryRestorePlanEntry,
  OrgRecoveryScope,
} from '@/common/types/run/recovery';

type RecoveryPanelProps = OrgRecoveryScope & {
  className?: string;
  createRecovery?: (request: OrgRecoveryCreate) => Promise<{ success: boolean }>;
  listRecovery: (scope: OrgRecoveryScope) => Promise<OrgRecoveryInfo>;
  restoreRecovery: (request: OrgRecoveryRestore) => Promise<{ success: boolean }>;
  planRestore?: (request: OrgRecoveryRestore) => Promise<OrgRecoveryRestorePlanEntry[]>;
  createWorktree?: (scope: OrgRecoveryScope) => Promise<unknown>;
  removeWorktree?: (request: OrgRecoveryScope & { worktreePath: string }) => Promise<{ success: boolean }>;
};

/** Display checkpoints and offer previewed, confirmed manifest recovery. */
export default function RecoveryPanel({
  rootPath,
  runId,
  workProjectId,
  className,
  listRecovery,
  restoreRecovery,
  planRestore,
  createRecovery,
  createWorktree,
  removeWorktree,
}: RecoveryPanelProps) {
  const { t } = useTranslation();
  const [selectedRestorePaths, setSelectedRestorePaths] = useState<ReadonlySet<string>>(new Set());
  const [restoring, setRestoring] = useState(false);
  const [status, setStatus] = useState<'success' | 'error'>();
  const [restorePlan, setRestorePlan] = useState<{
    checkpointId: string;
    entries: OrgRecoveryRestorePlanEntry[];
  }>();
  const scope = { rootPath, runId, workProjectId };
  const { data, error, isLoading, mutate } = useSWR(
    rootPath && workProjectId ? ['org-recovery', workProjectId, rootPath, runId] : null,
    () => listRecovery(scope)
  );

  async function restore(checkpointId: string, filePath: string): Promise<void> {
    if (!planRestore) return;
    setRestoring(true);
    setStatus(undefined);
    try {
      const entries = await planRestore({ ...scope, checkpointId, selectedPaths: [filePath] });
      const entry = entries.find(({ path }) => path === filePath);
      if (!entry) throw new Error('Restore preview unavailable');
      const response = await restoreRecovery({
        ...scope,
        checkpointId,
        selectedPaths: [filePath],
        expectedCurrentDigests: entry.currentDigest ? { [filePath]: entry.currentDigest } : {},
      });
      if (!response.success) throw new Error('Restore failed');
      setStatus('success');
      await mutate();
    } catch {
      setStatus('error');
    } finally {
      setRestoring(false);
    }
  }

  /** Preview a whole-checkpoint restore, then confirm with reviewed digests. */
  async function previewRestore(checkpointId: string, paths: string[]): Promise<void> {
    if (!planRestore) return;
    setRestoring(true);
    setStatus(undefined);
    try {
      const entries = await planRestore({ ...scope, checkpointId, selectedPaths: paths });
      setSelectedRestorePaths(defaultRecoverySelection(entries));
      setRestorePlan({ checkpointId, entries });
    } catch {
      setStatus('error');
    } finally {
      setRestoring(false);
    }
  }

  async function confirmPlannedRestore(): Promise<void> {
    if (!restorePlan) return;
    const { checkpointId } = restorePlan;
    const entries = filterSelectedEntries(restorePlan.entries, selectedRestorePaths);
    if (entries.length === 0) return;
    const expectedCurrentDigests: Record<string, string> = {};
    for (const entry of entries) {
      if (entry.currentDigest) expectedCurrentDigests[entry.path] = entry.currentDigest;
    }
    setRestoring(true);
    setStatus(undefined);
    try {
      const response = await restoreRecovery({
        ...scope,
        checkpointId,
        selectedPaths: entries.map(({ path }) => path),
        expectedCurrentDigests,
      });
      if (!response.success) throw new Error('Restore failed');
      setStatus('success');
      setRestorePlan(undefined);
      await mutate();
    } catch {
      setStatus('error');
      setRestorePlan(undefined);
    } finally {
      setRestoring(false);
    }
  }

  async function manageWorktree(action: 'create' | 'remove'): Promise<void> {
    setRestoring(true);
    setStatus(undefined);
    try {
      if (action === 'create') {
        await createWorktree?.(scope);
      } else if (data?.worktreeInfo?.rootPath) {
        await removeWorktree?.({ ...scope, worktreePath: data.worktreeInfo.rootPath });
      }
      await mutate();
      setStatus('success');
    } catch {
      setStatus('error');
    } finally {
      setRestoring(false);
    }
  }

  async function create(): Promise<void> {
    if (!createRecovery || restoring) return;
    setRestoring(true);
    setStatus(undefined);
    try {
      const selectedPaths = await ipcBridge.dialog.showOpen.invoke({
        defaultPath: rootPath,
        properties: ['openFile', 'multiSelections'],
      });
      if (!selectedPaths?.length) return;
      const response = await createRecovery({ ...scope, selectedPaths });
      if (!response.success) throw new Error('Checkpoint creation failed');
      await mutate();
      setStatus('success');
    } catch {
      setStatus('error');
    } finally {
      setRestoring(false);
    }
  }

  return (
    <section className={className} aria-label={t('common.restore')}>
      <Button onClick={() => void mutate()} disabled={!rootPath || !workProjectId || restoring} loading={isLoading}>
        {t('common.refresh')}
      </Button>
      {createRecovery && (
        <Button onClick={() => void create()} disabled={restoring}>
          {t('fileSelection.selectFile')}
        </Button>
      )}
      {isLoading && <Spin />}
      {status === 'success' && <div role='status'>{t('common.success')}</div>}
      {(error || status === 'error') && <div role='alert'>{t('common.error')}</div>}
      {data?.worktreeInfo && (
        <div>
          <span>{data.worktreeInfo.branch ?? data.worktreeInfo.head ?? data.worktreeInfo.rootPath}</span>
          {removeWorktree && data.worktreeInfo.rootPath.includes('.aionui-worktrees') && (
            <Button size='small' status='danger' disabled={restoring} onClick={() => void manageWorktree('remove')}>
              {t('common.removeWorktree')}
            </Button>
          )}
        </div>
      )}
      {createWorktree && (
        <Button size='small' disabled={restoring} onClick={() => void manageWorktree('create')}>
          {t('common.createWorktree')}
        </Button>
      )}
      {data?.checkpoints.map((checkpointId) => (
        <div key={checkpointId}>{checkpointId}</div>
      ))}
      {data?.manifests.map(({ checkpointId, title, files }) => (
        <section key={checkpointId} className='mt-2'>
          <h3>{title || checkpointId}</h3>
          {planRestore && files.length > 0 && (
            <Button
              size='small'
              status='danger'
              disabled={restoring}
              onClick={() =>
                void previewRestore(
                  checkpointId,
                  files.map(({ path }) => path)
                )
              }
            >
              {t('common.restoreAll')}
            </Button>
          )}
          <ul>
            {files.map(({ path }) => (
              <li key={path} className='flex items-center gap-2'>
                <span className='break-all'>{path}</span>
                <Popconfirm
                  title={
                    <>
                      <div>{t('team.handbook.revertConfirm')}</div>
                      <div>{path}</div>
                    </>
                  }
                  okText={t('common.confirm')}
                  cancelText={t('common.cancel')}
                  onOk={() => restore(checkpointId, path)}
                >
                  <Button size='small' status='danger' disabled={restoring}>
                    {t('common.restore')}
                  </Button>
                </Popconfirm>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {restorePlan && (
        <Modal
          title={t('common.restore')}
          visible
          confirmLoading={restoring}
          okText={t('common.confirm')}
          cancelText={t('common.cancel')}
          okButtonProps={{ disabled: restoring || selectedRestorePaths.size === 0 }}
          onOk={() => void confirmPlannedRestore()}
          onCancel={() => setRestorePlan(undefined)}
        >
          <div className='flex items-center gap-2 py-2'>
            <Button size='small' onClick={() => setSelectedRestorePaths(allRecoveryPaths(restorePlan.entries))}>
              {t('common.selectAll')}
            </Button>
            <Button size='small' onClick={() => setSelectedRestorePaths(new Set())}>
              {t('common.deselectAll')}
            </Button>
            <span>{t('common.selectedCount', { count: selectedRestorePaths.size })}</span>
          </div>
          <ul className='m-0 list-none p-0'>
            {restorePlan.entries.map((entry) => (
              <li key={entry.path} className='flex flex-wrap items-center gap-2 py-1'>
                <Checkbox
                  checked={selectedRestorePaths.has(entry.path)}
                  onChange={(checked) => {
                    if (checked) {
                      setSelectedRestorePaths((prev) => new Set(prev).add(entry.path));
                    } else {
                      setSelectedRestorePaths((prev) => toggleRecoveryPath(prev, entry.path));
                    }
                  }}
                />
                <span className='break-all'>{entry.path}</span>
                {entry.conflict ? (
                  <Tag color='red'>{t('common.conflict')}</Tag>
                ) : (
                  <Tag color='green'>{t('common.success')}</Tag>
                )}
                {entry.conflict && entry.currentDigest !== null && (
                  <Button
                    size='mini'
                    onClick={() =>
                      void ipcBridge.shell.openExternal
                        .invoke(
                          buildVscodeFileUrl(
                            `${rootPath.replace(/[\\/]+$/, '')}/${entry.path}`,
                            clampRestoreLine(entry) === undefined ? undefined : { line: clampRestoreLine(entry) }
                          )
                        )
                        .catch(() => setStatus('error'))
                    }
                  >
                    {t('automation.automation.openInVscode')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </Modal>
      )}
    </section>
  );
}
