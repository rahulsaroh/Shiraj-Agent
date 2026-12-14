/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { useTranslation } from 'react-i18next';
import { OrgEmptyState } from '@/renderer/components/org-states';

export const OrgCanvasEmptyState: React.FC<{
  hasContent: boolean;
  onSeed: () => void;
  onTalkToRootCeo?: () => void;
}> = ({ hasContent, onSeed, onTalkToRootCeo }) => {
  const { t } = useTranslation();
  if (hasContent) return null;
  return (
    <OrgEmptyState
      title={t('common.orgStates.canvasEmptyTitle')}
      description={t('common.orgStates.canvasEmptyDescription')}
      primaryAction={
        onTalkToRootCeo
          ? {
              label: t('team.organization.talkToRootCeo', { defaultValue: 'Talk to Root CEO' }),
              onClick: onTalkToRootCeo,
            }
          : { label: t('common.orgStates.canvasSeed'), onClick: onSeed }
      }
      secondaryAction={onTalkToRootCeo ? { label: t('common.orgStates.canvasSeed'), onClick: onSeed } : undefined}
    />
  );
};

export const OrgCanvasLegend: React.FC = () => {
  const { t } = useTranslation();

  return (
    <div className='box-border flex min-w-0 max-w-full flex-[0_1_auto] flex-col gap-4px rounded-10px border border-b-base/60 bg-2/80 p-8px select-none'>
      <span className='font-bold text-xs text-t-secondary uppercase tracking-wider font-mono'>
        {t('team.organization.legendTitle', { defaultValue: 'Legend' })}
      </span>

      <div className='flex flex-wrap items-center gap-x-10px gap-y-4px text-xs font-medium [overflow-wrap:anywhere]'>
        {/* CEO */}
        <div className='flex items-center gap-5px'>
          <span className='size-8px rounded-full bg-org-root-ceo shadow-[0_0_8px_var(--org-root-ceo)]' />
          <span className='text-t-secondary'>CEO</span>
        </div>

        {/* Department */}
        <div className='flex items-center gap-5px'>
          <span className='size-8px rounded-full bg-org-department shadow-[0_0_8px_var(--org-department)]' />
          <span className='text-t-secondary'>
            {t('team.organization.legendDepartment', { defaultValue: 'Department' })}
          </span>
        </div>

        {/* Project */}
        <div className='flex items-center gap-5px'>
          <span className='size-8px rounded-full bg-org-project shadow-[0_0_8px_var(--org-project)]' />
          <span className='text-t-secondary'>{t('team.organization.legendProject', { defaultValue: 'Project' })}</span>
        </div>

        {/* Team */}
        <div className='flex items-center gap-5px'>
          <span className='size-8px rounded-full bg-org-team shadow-[0_0_8px_var(--org-team)]' />
          <span className='text-t-secondary'>{t('team.organization.legendTeam', { defaultValue: 'Team' })}</span>
        </div>

        {/* Dashed Tether Line */}
        <div className='flex items-center gap-6px'>
          <svg width='20' height='6' className='overflow-visible'>
            <line x1='0' y1='3' x2='20' y2='3' stroke='var(--org-shared)' strokeWidth='2' strokeDasharray='4 2' />
          </svg>
          <span className='text-[var(--info-text)] text-xs'>
            {t('team.organization.legendShared', { defaultValue: 'Works in multiple areas' })}
          </span>
        </div>
      </div>
    </div>
  );
};

export default React.memo(OrgCanvasLegend);
