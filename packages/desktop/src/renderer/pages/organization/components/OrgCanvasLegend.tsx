/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { useTranslation } from 'react-i18next';

export const OrgCanvasLegend: React.FC = () => {
  const { t } = useTranslation();

  return (
    <div className='box-border flex min-w-0 max-w-full flex-[0_1_auto] flex-col gap-4px rounded-10px border border-slate-700/60 bg-slate-900/80 p-8px select-none'>
      <span className='font-bold text-9px text-slate-400 uppercase tracking-wider font-mono'>
        {t('team.organization.legendTitle', { defaultValue: 'Legend' })}
      </span>

      <div className='flex flex-wrap items-center gap-x-10px gap-y-4px text-10px font-medium [overflow-wrap:anywhere]'>
        {/* CEO */}
        <div className='flex items-center gap-5px'>
          <span className='size-8px rounded-full bg-org-root-ceo shadow-[0_0_8px_var(--org-root-ceo)]' />
          <span className='text-slate-300'>CEO</span>
        </div>

        {/* Department */}
        <div className='flex items-center gap-5px'>
          <span className='size-8px rounded-full bg-org-department shadow-[0_0_8px_var(--org-department)]' />
          <span className='text-slate-300'>
            {t('team.organization.legendDepartment', { defaultValue: 'Department' })}
          </span>
        </div>

        {/* Project */}
        <div className='flex items-center gap-5px'>
          <span className='size-8px rounded-full bg-org-project shadow-[0_0_8px_var(--org-project)]' />
          <span className='text-slate-300'>{t('team.organization.legendProject', { defaultValue: 'Project' })}</span>
        </div>

        {/* Team */}
        <div className='flex items-center gap-5px'>
          <span className='size-8px rounded-full bg-org-team shadow-[0_0_8px_var(--org-team)]' />
          <span className='text-slate-300'>{t('team.organization.legendTeam', { defaultValue: 'Team' })}</span>
        </div>

        {/* Dashed Tether Line */}
        <div className='flex items-center gap-6px'>
          <svg width='20' height='6' className='overflow-visible'>
            <line x1='0' y1='3' x2='20' y2='3' stroke='var(--org-shared)' strokeWidth='2' strokeDasharray='4 2' />
          </svg>
          <span className='text-indigo-300 text-9px'>
            {t('team.organization.legendShared', { defaultValue: 'Works in multiple areas' })}
          </span>
        </div>
      </div>
    </div>
  );
};

export default React.memo(OrgCanvasLegend);
