/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, Empty, Tag, Tooltip } from '@arco-design/web-react';
import { ArrowDown, ArrowUp, CloseSmall, Folder, Lightning, Pushpin } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { OrgDepartmentNode, OrgProject } from '@/types/organization';
import type { OrgHomePin, OrgHomeSourceEvent } from './types';
import { isGymMentorProject } from './homeDataUtils';
import styles from './OrgHome.module.css';

type OrgHomeActiveTabProps = {
  pins: OrgHomePin[];
  events: OrgHomeSourceEvent[];
  departments: OrgDepartmentNode[];
  projects: OrgProject[];
  onOpenProject: (departmentId: string, projectId: string, focusPanel?: string) => void;
  onReorderPin: (fromIndex: number, toIndex: number) => void;
  onUnpin: (pinId: string) => void;
};

export const OrgHomeActiveTab: React.FC<OrgHomeActiveTabProps> = ({
  pins,
  events,
  departments,
  projects,
  onOpenProject,
  onReorderPin,
  onUnpin,
}) => {
  const { t } = useTranslation();
  const deptNameById = new Map(departments.map((d) => [d.id, d.name]));
  const projectById = new Map(projects.map((p) => [p.id, p]));

  return (
    <div className='flex flex-col gap-18px w-full min-w-0' data-testid='org-home-active-tab'>
      <section className='flex flex-col gap-10px'>
        <div className={styles.sectionHeader}>
          <div className='flex items-center gap-6px'>
            <Pushpin size={14} />
            <h2 className={styles.sectionTitle}>
              {t('team.organization.home.pinnedTitle', { defaultValue: 'Pinned views' })}
            </h2>
            <Tag size='small' bordered={false}>
              {pins.length}
            </Tag>
          </div>
          <span className={styles.muted}>
            {t('team.organization.home.pinnedHint', {
              defaultValue: 'Persisted across restarts. Reorder or open directly.',
            })}
          </span>
        </div>

        {pins.length === 0 ? (
          <div className={styles.card}>
            <Empty
              description={t('team.organization.home.noPins', {
                defaultValue:
                  'Nothing pinned yet. Open any project dashboard and pin the project or an individual panel to keep it here.',
              })}
            />
          </div>
        ) : (
          <div className={styles.cardGrid} data-testid='org-home-pins-grid'>
            {pins.map((pin, index) => {
              const project = projectById.get(pin.projectId);
              const deptName = deptNameById.get(pin.departmentId) ?? pin.departmentId;
              const isGym = project ? isGymMentorProject(project) : false;

              return (
                <div key={pin.id} className={styles.card} data-testid={`org-home-pin-card-${pin.id}`}>
                  <div className={styles.sectionHeader}>
                    <div className='flex items-center gap-6px min-w-0'>
                      <Tag size='small' color={pin.kind === 'project' ? 'arcoblue' : 'purple'}>
                        {pin.kind === 'project'
                          ? t('team.organization.home.pinKindProject', { defaultValue: 'Project' })
                          : t('team.organization.home.pinKindPanel', { defaultValue: 'Panel' })}
                      </Tag>
                      <span className='text-13px font-semibold truncate text-t-primary' title={pin.title}>
                        {pin.title}
                      </span>
                    </div>
                    <div className='flex items-center gap-2px shrink-0'>
                      <Tooltip content={t('team.organization.home.moveUp', { defaultValue: 'Move up' })}>
                        <Button
                          type='text'
                          size='mini'
                          disabled={index === 0}
                          icon={<ArrowUp size={12} />}
                          aria-label={t('team.organization.home.moveUp', { defaultValue: 'Move up' })}
                          onClick={() => onReorderPin(index, index - 1)}
                        />
                      </Tooltip>
                      <Tooltip content={t('team.organization.home.moveDown', { defaultValue: 'Move down' })}>
                        <Button
                          type='text'
                          size='mini'
                          disabled={index === pins.length - 1}
                          icon={<ArrowDown size={12} />}
                          aria-label={t('team.organization.home.moveDown', { defaultValue: 'Move down' })}
                          onClick={() => onReorderPin(index, index + 1)}
                        />
                      </Tooltip>
                      <Tooltip content={t('team.organization.home.unpin', { defaultValue: 'Unpin' })}>
                        <Button
                          type='text'
                          size='mini'
                          icon={<CloseSmall size={12} />}
                          aria-label={t('team.organization.home.unpin', { defaultValue: 'Unpin' })}
                          onClick={() => onUnpin(pin.id)}
                        />
                      </Tooltip>
                    </div>
                  </div>

                  <div className='text-12px text-t-secondary truncate'>
                    {deptName}
                    {pin.subtitle ? ` · ${pin.subtitle}` : ''}
                  </div>

                  <div className='flex items-center justify-between gap-8px pt-4px border-t border-[var(--color-border-1)] mt-auto'>
                    <Button
                      type='primary'
                      size='mini'
                      icon={<Folder size={12} />}
                      onClick={() => onOpenProject(pin.departmentId, pin.projectId, pin.panelKey)}
                    >
                      {t('team.organization.home.openPin', { defaultValue: 'Open view' })}
                    </Button>
                    {isGym && (
                      <Tooltip
                        content={t('team.organization.home.openAppSetupHint', {
                          defaultValue: 'Windows build is not yet installed (Phase 3A).',
                        })}
                      >
                        <Button size='mini' type='outline' disabled>
                          {t('team.organization.home.openApp', { defaultValue: 'Open app' })}
                        </Button>
                      </Tooltip>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className='flex flex-col gap-10px'>
        <div className={styles.sectionHeader}>
          <div className='flex items-center gap-6px'>
            <Lightning size={14} />
            <h2 className={styles.sectionTitle}>
              {t('team.organization.home.updatedRecently', { defaultValue: 'Updated recently' })}
            </h2>
          </div>
          <span className={styles.muted}>
            {t('team.organization.home.updatedRecentlyHint', {
              defaultValue: 'Deduplicated source events from connected apps.',
            })}
          </span>
        </div>

        {events.length === 0 ? (
          <div className={styles.card}>
            <Empty
              description={t('team.organization.home.noEvents', {
                defaultValue:
                  'No recent app updates yet. Refresh a connected project source to populate meaningful events here.',
              })}
            />
          </div>
        ) : (
          <div className={styles.threadGrid} data-testid='org-home-events-list'>
            {events.map((evt) => (
              <div key={evt.dedupeKey} className={styles.listRow}>
                <div className='min-w-0 flex flex-col gap-2px'>
                  <div className='flex items-center gap-6px min-w-0'>
                    <span className='text-13px font-medium text-t-primary truncate'>{evt.title}</span>
                    <Tag size='small' bordered={false}>
                      {evt.kind}
                    </Tag>
                  </div>
                  <span className='text-12px text-t-secondary truncate'>{evt.summary}</span>
                </div>
                <div className='flex items-center gap-8px shrink-0'>
                  <span className='text-11px text-t-tertiary tabular-nums'>
                    {new Date(evt.timestamp).toLocaleDateString()}
                  </span>
                  <Button type='text' size='mini' onClick={() => onOpenProject(evt.departmentId, evt.projectId)}>
                    {t('team.organization.home.open', { defaultValue: 'Open' })}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
