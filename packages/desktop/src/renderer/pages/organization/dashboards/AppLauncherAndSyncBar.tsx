/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Alert, Button, Message, Radio, Tag } from '@arco-design/web-react';
import { ApplicationOne, Browser, CloseSmall, Refresh } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import styles from '../home/OrgHome.module.css';
import { resolveAllowedAppLaunch } from './phaseAdapters';
import type { EmbeddedAppTabState, ProjectOpenMode, SyncConflictRecord } from './types';

type AppLauncherAndSyncBarProps = {
  projectId: string;
  projectName: string;
  openMode: ProjectOpenMode;
  onChangeOpenMode: (mode: ProjectOpenMode) => void;
  conflicts: SyncConflictRecord[];
  mergedCount: number;
  onResolveConflict: (syncId: string, resolution: 'keep_local' | 'keep_remote') => void;
  embeddedTab: EmbeddedAppTabState | null;
  onOpenEmbeddedTab: (tab: EmbeddedAppTabState) => void;
  onCloseEmbeddedTab: () => void;
};

export const AppLauncherAndSyncBar: React.FC<AppLauncherAndSyncBarProps> = ({
  projectId,
  projectName,
  openMode,
  onChangeOpenMode,
  conflicts,
  mergedCount,
  onResolveConflict,
  embeddedTab,
  onOpenEmbeddedTab,
  onCloseEmbeddedTab,
}) => {
  const { t } = useTranslation();

  const handleLaunch = (action: 'open' | 'start_workout', source: 'button' | 'department_head') => {
    if (openMode === 'embedded_tab' && action === 'open') {
      onOpenEmbeddedTab({
        open: true,
        appId: 'ai_gym_mentor',
        title: 'Gym Mentor (Web Tab)',
        origin: 'https://gym-mentor.local',
        projectId,
      });
      return;
    }

    const res = resolveAllowedAppLaunch({
      projectId,
      projectName,
      appId: 'ai_gym_mentor',
      action,
      source,
    });
    if (res.ok) Message.success(res.message);
    else Message.warning(res.message);
  };

  const pendingConflicts = conflicts.filter((c) => !c.resolution || c.resolution === 'pending');

  return (
    <section className={styles.card} data-testid='org-sync-and-launch-panel'>
      <div className={styles.sectionHeader}>
        <div className='flex items-center gap-6px'>
          <ApplicationOne size={14} />
          <h3 className={styles.sectionTitle}>
            {t('team.organization.home.launcherAndSync', { defaultValue: 'App launcher & cross-device sync' })}
          </h3>
          <Tag size='small' bordered={false}>
            {mergedCount} records
          </Tag>
          {pendingConflicts.length > 0 && (
            <Tag size='small' color='orange'>
              {pendingConflicts.length} conflict(s)
            </Tag>
          )}
        </div>

        <Radio.Group
          type='button'
          size='mini'
          value={openMode}
          onChange={(val) => onChangeOpenMode(val as ProjectOpenMode)}
        >
          <Radio value='windows_app'>Windows app</Radio>
          <Radio value='embedded_tab'>In-app tab</Radio>
        </Radio.Group>
      </div>

      <div className='flex items-center gap-8px flex-wrap'>
        <Button
          size='small'
          type='primary'
          icon={<ApplicationOne size={13} />}
          onClick={() => handleLaunch('open', 'button')}
        >
          Open Gym Mentor
        </Button>
        <Button
          size='small'
          type='outline'
          icon={<Refresh size={13} />}
          onClick={() => handleLaunch('start_workout', 'button')}
        >
          Start workout
        </Button>
        <Button
          size='small'
          type='text'
          icon={<Browser size={13} />}
          onClick={() => handleLaunch('open', 'department_head')}
        >
          Test head request
        </Button>
      </div>

      <Alert
        type='info'
        content='Allowlisted launch active. Phase 3A note: Visual Studio Desktop C++ toolchain is not installed on this machine, so the Gym Mentor Windows binary is not built yet.'
      />

      {pendingConflicts.length > 0 && (
        <div className='flex flex-col gap-6px'>
          <span className={styles.muted}>Concurrent edit conflicts detected (no silent overwrite):</span>
          {pendingConflicts.map((conflict) => (
            <div key={conflict.syncId} className={styles.listRow}>
              <div className='flex flex-col min-w-0'>
                <span className='text-12px font-medium text-t-primary truncate'>{conflict.syncId}</span>
                <span className='text-11px text-t-tertiary truncate'>
                  Local: {conflict.local.summary} · Remote: {conflict.remote.summary}
                </span>
              </div>
              <div className='flex items-center gap-4px shrink-0'>
                <Button size='mini' type='outline' onClick={() => onResolveConflict(conflict.syncId, 'keep_local')}>
                  Keep local
                </Button>
                <Button size='mini' type='primary' onClick={() => onResolveConflict(conflict.syncId, 'keep_remote')}>
                  Keep remote
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {embeddedTab?.open && embeddedTab.projectId === projectId && (
        <div className='border border-[var(--color-border-2)] rounded-8px p-12px bg-[var(--color-fill-1)] flex flex-col gap-8px'>
          <div className={styles.sectionHeader}>
            <div className='flex items-center gap-6px'>
              <Browser size={14} />
              <span className='text-12px font-semibold text-t-primary'>{embeddedTab.title}</span>
              <Tag size='small' color='arcoblue'>
                {embeddedTab.origin}
              </Tag>
            </div>
            <Button size='mini' type='text' icon={<CloseSmall size={12} />} onClick={onCloseEmbeddedTab}>
              Close tab
            </Button>
          </div>
          <span className='text-12px text-t-secondary'>
            Phase 7 isolated tab prototype. Origin-locked to the registered trusted web build. Native Windows launch
            remains available above.
          </span>
        </div>
      )}
    </section>
  );
};
