/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { memo } from 'react';
import { useTranslation } from 'react-i18next';

export interface OrgCanvasStatusSummaryProps {
  counts: { working: number; idle: number; blocked: number };
}

export const OrgCanvasStatusSummary: React.FC<OrgCanvasStatusSummaryProps> = memo(({ counts }) => {
  const { t } = useTranslation();
  const { working, idle, blocked } = counts;

  return (
    <div className='flex min-w-0 max-w-fit flex-col gap-4px rounded-10px border border-b-base/60 bg-2/80 p-8px select-none'>
      <span className='font-bold text-xs text-t-secondary uppercase tracking-wider font-mono'>
        {t('team.organization.legendTitle', { defaultValue: 'Status' })}
      </span>
      <div className='flex items-center gap-x-10px gap-y-4px text-xs font-medium [overflow-wrap:anywhere]'>
        <div className='flex items-center gap-5px'>
          <span className='size-8px rounded-full bg-primary' />
          <span className='text-primary'>{working}</span>
          <span className='text-t-tertiary text-xs'>
            {t('common.orgStates.canvasStatusWorking', { defaultValue: 'working' })}
          </span>
        </div>
        <div className='flex items-center gap-5px'>
          <span className='size-8px rounded-full bg-2' />
          <span className='text-t-secondary'>{idle}</span>
          <span className='text-t-tertiary text-xs'>
            {t('common.orgStates.canvasStatusIdle', { defaultValue: 'idle' })}
          </span>
        </div>
        <div className='flex items-center gap-5px'>
          <span className='size-8px rounded-full bg-danger' />
          <span className='text-danger'>{blocked}</span>
          <span className='text-t-tertiary text-xs'>
            {t('common.orgStates.canvasStatusBlocked', { defaultValue: 'blocked' })}
          </span>
        </div>
      </div>
    </div>
  );
});

OrgCanvasStatusSummary.displayName = 'OrgCanvasStatusSummary';

export default OrgCanvasStatusSummary;
