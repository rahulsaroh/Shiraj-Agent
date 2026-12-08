/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import { normalizeEntry, sortEntries, type PickerEntry } from '@renderer/components/workspace/webFsPickerUtils';
import { Button, Spin, Tooltip } from '@arco-design/web-react';
import { Down, FileText, FolderClose, FolderOpen, Refresh, Right } from '@icon-park/react';
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

type OrgWorkspaceTreeProps = {
  workspacePath?: string | null;
  onOpenWorkspaceFolder: () => void;
};

/**
 * Lightweight workspace file browser for Organization chat views that are not
 * backed by a Project Explorer host (e.g. Root CEO or Department CEO chats).
 */
export const OrgWorkspaceTree: React.FC<OrgWorkspaceTreeProps> = ({ workspacePath, onOpenWorkspaceFolder }) => {
  const { t } = useTranslation();
  const [rootEntries, setRootEntries] = useState<PickerEntry[]>([]);
  const [loadingRoot, setLoadingRoot] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set());
  const [childrenByDir, setChildrenByDir] = useState<Record<string, PickerEntry[]>>({});
  const [loadingDirs, setLoadingDirs] = useState<Set<string>>(() => new Set());

  const fetchDir = useCallback(
    async (dir: string): Promise<PickerEntry[]> => {
      if (!workspacePath) return [];
      const raw = (await ipcBridge.fs.getFilesByDir.invoke({ dir, root: workspacePath })) as unknown;
      const list = Array.isArray(raw) ? raw.map(normalizeEntry).filter((e): e is PickerEntry => e !== null) : [];
      return sortEntries(list);
    },
    [workspacePath]
  );

  const loadRoot = useCallback(async () => {
    if (!workspacePath) {
      setRootEntries([]);
      setLoadError(false);
      return;
    }
    setLoadingRoot(true);
    setLoadError(false);
    try {
      const entries = await fetchDir(workspacePath);
      setRootEntries(entries);
    } catch {
      setRootEntries([]);
      setLoadError(true);
    } finally {
      setLoadingRoot(false);
    }
  }, [fetchDir, workspacePath]);

  useEffect(() => {
    setExpandedDirs(new Set());
    setChildrenByDir({});
    void loadRoot();
  }, [loadRoot]);

  const handleToggleDir = useCallback(
    async (dirPath: string) => {
      const isExpanded = expandedDirs.has(dirPath);
      if (isExpanded) {
        setExpandedDirs((prev) => {
          const next = new Set(prev);
          next.delete(dirPath);
          return next;
        });
        return;
      }

      setExpandedDirs((prev) => new Set(prev).add(dirPath));
      if (childrenByDir[dirPath]) return;

      setLoadingDirs((prev) => new Set(prev).add(dirPath));
      try {
        const entries = await fetchDir(dirPath);
        setChildrenByDir((prev) => ({ ...prev, [dirPath]: entries }));
      } catch {
        setChildrenByDir((prev) => ({ ...prev, [dirPath]: [] }));
      } finally {
        setLoadingDirs((prev) => {
          const next = new Set(prev);
          next.delete(dirPath);
          return next;
        });
      }
    },
    [childrenByDir, expandedDirs, fetchDir]
  );

  const handleOpenFile = useCallback((filePath: string) => {
    void ipcBridge.shell.openFile.invoke(filePath);
  }, []);

  if (!workspacePath) {
    return (
      <div className='flex flex-col items-center justify-center h-full px-16px py-24px text-center gap-12px'>
        <FolderClose size={28} theme='outline' className='text-t-tertiary' />
        <span className='text-12px text-t-secondary'>
          {t('team.organization.bindFolderClick', { defaultValue: 'Click to bind Organization Folder' })}
        </span>
        <Button size='small' type='primary' onClick={onOpenWorkspaceFolder}>
          {t('conversation.workspace.openFolder', { defaultValue: 'Open Folder' })}
        </Button>
      </div>
    );
  }

  const renderEntries = (entries: PickerEntry[], depth: number): React.ReactNode =>
    entries.map((entry) => {
      const isExpanded = entry.isDir && expandedDirs.has(entry.fullPath);
      const isLoading = entry.isDir && loadingDirs.has(entry.fullPath);
      const children = childrenByDir[entry.fullPath] ?? [];

      return (
        <div key={entry.fullPath}>
          <div
            role='treeitem'
            aria-expanded={entry.isDir ? isExpanded : undefined}
            tabIndex={0}
            onClick={() => {
              if (entry.isDir) {
                void handleToggleDir(entry.fullPath);
              } else {
                handleOpenFile(entry.fullPath);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                if (entry.isDir) {
                  void handleToggleDir(entry.fullPath);
                } else {
                  handleOpenFile(entry.fullPath);
                }
              }
            }}
            style={{ paddingLeft: `${10 + depth * 14}px` }}
            className='flex items-center gap-6px pr-10px py-5px text-12px text-t-primary hover:bg-fill-2 rounded-6px cursor-pointer select-none transition-colors'
            title={entry.fullPath}
          >
            {entry.isDir ? (
              <>
                {isExpanded ? (
                  <Down size={12} theme='outline' className='text-t-tertiary shrink-0' />
                ) : (
                  <Right size={12} theme='outline' className='text-t-tertiary shrink-0' />
                )}
                {isExpanded ? (
                  <FolderOpen size={14} theme='outline' className='text-amber-400 shrink-0' />
                ) : (
                  <FolderClose size={14} theme='outline' className='text-amber-400 shrink-0' />
                )}
              </>
            ) : (
              <>
                <span className='w-12px shrink-0' />
                <FileText size={14} theme='outline' className='text-t-secondary shrink-0' />
              </>
            )}
            <span className='truncate flex-1'>{entry.name}</span>
            {isLoading && <Spin size={12} />}
          </div>
          {entry.isDir && isExpanded && children.length > 0 && <div>{renderEntries(children, depth + 1)}</div>}
        </div>
      );
    });

  return (
    <div className='flex flex-col h-full min-h-0'>
      <div className='flex items-center justify-between gap-6px px-12px py-8px border-b border-[var(--color-border-2)] shrink-0'>
        <Tooltip content={workspacePath}>
          <span className='text-11px font-mono text-t-tertiary truncate flex-1'>{workspacePath}</span>
        </Tooltip>
        <div className='flex items-center gap-2px shrink-0'>
          <Tooltip content={t('common.refresh', { defaultValue: 'Refresh' })}>
            <Button
              type='text'
              size='mini'
              icon={<Refresh size={13} theme='outline' />}
              onClick={() => void loadRoot()}
              aria-label={t('common.refresh', { defaultValue: 'Refresh' })}
            />
          </Tooltip>
          <Tooltip content={t('team.organization.openFolder', { defaultValue: 'Open working folder' })}>
            <Button
              type='text'
              size='mini'
              icon={<FolderOpen size={13} theme='outline' />}
              onClick={onOpenWorkspaceFolder}
              aria-label={t('team.organization.openFolder', { defaultValue: 'Open working folder' })}
            />
          </Tooltip>
        </div>
      </div>

      <div role='tree' className='flex-1 overflow-y-auto p-6px min-h-0'>
        {loadingRoot ? (
          <div className='flex items-center justify-center py-24px'>
            <Spin />
          </div>
        ) : loadError ? (
          <div className='flex flex-col items-center justify-center py-24px px-12px text-center gap-8px'>
            <span className='text-12px text-t-tertiary'>
              {t('team.organization.openFolderFailed', { defaultValue: 'Could not open the working folder' })}
            </span>
            <Button size='mini' type='secondary' onClick={() => void loadRoot()}>
              {t('common.retry', { defaultValue: 'Retry' })}
            </Button>
          </div>
        ) : rootEntries.length === 0 ? (
          <div className='flex items-center justify-center py-24px px-12px text-12px text-t-tertiary'>
            {t('conversation.workspace.empty', { defaultValue: 'No files in workspace' })}
          </div>
        ) : (
          renderEntries(rootEntries, 0)
        )}
      </div>
    </div>
  );
};

export default OrgWorkspaceTree;
