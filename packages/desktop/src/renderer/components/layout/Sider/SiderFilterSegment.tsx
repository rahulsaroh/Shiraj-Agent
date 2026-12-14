/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import classNames from 'classnames';
import { Button, Tooltip } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import type { SiderTooltipProps } from '@renderer/utils/ui/siderTooltip';
import styles from './Sider.module.css';

type FilterKey = 'all' | 'active' | 'dormant' | 'shared';

type FilterOption = {
  key: FilterKey;
  label: string;
  count: number;
};

type SiderFilterSegmentProps = {
  activeFilter: FilterKey;
  onChange: (filter: FilterKey) => void;
  options: FilterOption[];
  siderTooltipProps: SiderTooltipProps;
};

export const SiderFilterSegment: React.FC<SiderFilterSegmentProps> = ({
  activeFilter,
  onChange,
  options,
  siderTooltipProps,
}) => {
  const { t } = useTranslation();

  return (
    <div
      className={classNames(
        'flex min-w-0 max-w-full flex-nowrap items-center gap-6px w-full select-none overflow-x-auto py-2px',
        styles.filterSegment
      )}
      role='group'
      aria-label={t('team.organization.filterAria', { defaultValue: 'Filter departments, teams, projects' })}
    >
      {options.map((opt) => {
        const isSelected = activeFilter === opt.key;
        return (
          <Tooltip key={opt.key} {...siderTooltipProps} content={`${opt.label} (${opt.count})`} position='top'>
            <Button
              type='text'
              size='mini'
              onClick={() => onChange(opt.key)}
              className={classNames(
                '!h-24px !px-10px !py-0 inline-flex items-center justify-center gap-4px text-xs leading-none shrink-0',
                isSelected ? `${styles.filterPillActive} !font-semibold` : `${styles.filterPill} !font-medium`
              )}
              aria-pressed={isSelected}
              data-filter-key={opt.key}
            >
              <span className='capitalize leading-none'>{opt.label}</span>
              {(opt.key === 'active' || (opt.count > 0 && !isSelected)) && (
                <>
                  {' '}
                  <span className='text-xs leading-none text-t-secondary tabular-nums'>{opt.count}</span>
                </>
              )}
            </Button>
          </Tooltip>
        );
      })}
    </div>
  );
};

export default React.memo(SiderFilterSegment);
