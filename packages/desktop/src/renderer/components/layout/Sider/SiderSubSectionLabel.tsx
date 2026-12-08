/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Down, Right } from '@icon-park/react';
import { useTranslation } from 'react-i18next';

interface SiderSubSectionLabelProps {
  label: string;
  count: number;
  collapsed?: boolean;
  onToggle?: () => void;
}

export const SiderSubSectionLabel: React.FC<SiderSubSectionLabelProps> = ({ label, count, collapsed, onToggle }) => {
  const { t } = useTranslation();
  const translatedLabel = t(label, { defaultValue: label });

  if (!onToggle) {
    return (
      <div className='px-8px py-2px text-10px font-semibold uppercase tracking-wider text-t-tertiary'>
        {translatedLabel} ({count})
      </div>
    );
  }

  return (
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
      className='flex items-center gap-4px px-8px py-2px text-10px font-semibold uppercase tracking-wider text-t-tertiary hover:text-t-primary cursor-pointer select-none transition-colors'
    >
      {collapsed ? <Right size={10} theme='outline' /> : <Down size={10} theme='outline' />}
      <span>
        {translatedLabel} ({count})
      </span>
    </div>
  );
};

export default React.memo(SiderSubSectionLabel);
