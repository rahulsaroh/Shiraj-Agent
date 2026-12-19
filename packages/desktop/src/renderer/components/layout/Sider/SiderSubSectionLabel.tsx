/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Down, Right } from '@icon-park/react';
import { useTranslation } from 'react-i18next';

type SiderSubSectionLabelProps = {
  label: string;
  count: number;
  collapsed?: boolean;
  onToggle?: () => void;
  action?: React.ReactNode;
};

export const SiderSubSectionLabel: React.FC<SiderSubSectionLabelProps> = ({
  label,
  count,
  collapsed,
  onToggle,
  action,
}) => {
  const { t } = useTranslation();
  const translatedLabel = t(label, { defaultValue: label });

  if (!onToggle) {
    return (
      <div className='flex items-center gap-4px px-8px py-2px text-xs font-semibold uppercase tracking-wider text-t-tertiary'>
        <span>
          {translatedLabel} ({count})
        </span>
        {action && <div className='ms-auto flex items-center shrink-0'>{action}</div>}
      </div>
    );
  }

  return (
    <div className='flex items-center gap-4px px-8px py-2px'>
      <div
        role='button'
        tabIndex={0}
        onClick={onToggle}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onToggle();
          }
        }}
        aria-expanded={!collapsed}
        aria-label={`${
          collapsed
            ? t('team.organization.expand', { defaultValue: 'Expand' })
            : t('team.organization.collapse', { defaultValue: 'Collapse' })
        }: ${translatedLabel}`}
        className='flex flex-1 min-w-0 items-center gap-4px text-xs font-semibold uppercase tracking-wider text-t-tertiary hover:text-t-primary cursor-pointer select-none transition-colors'
      >
        {collapsed ? <Right size={10} theme='outline' /> : <Down size={10} theme='outline' />}
        <span>
          {translatedLabel} ({count})
        </span>
      </div>
      {action && (
        <div className='ms-auto flex items-center shrink-0' onClick={(e) => e.stopPropagation()}>
          {action}
        </div>
      )}
    </div>
  );
};

export default React.memo(SiderSubSectionLabel);
