/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Down, Right } from '@icon-park/react';

type SiderSectionLabelProps = {
  label: string;
  count: number;
  collapsed: boolean;
  onToggle: () => void;
  action?: React.ReactNode;
};

export const SiderSectionLabel: React.FC<SiderSectionLabelProps> = ({ label, count, collapsed, onToggle, action }) => {
  return (
    <div className='flex items-center justify-between px-10px h-28px select-none'>
      <div
        role='button'
        tabIndex={0}
        className='flex items-center gap-5px text-t-secondary hover:text-t-primary cursor-pointer transition-colors'
        onClick={onToggle}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onToggle();
          }
        }}
        aria-expanded={!collapsed}
      >
        <span className='text-11px font-semibold uppercase tracking-wider'>
          {label} ({count})
        </span>
        {collapsed ? <Right size={11} theme='outline' /> : <Down size={11} theme='outline' />}
      </div>
      {action && <div className='flex items-center shrink-0'>{action}</div>}
    </div>
  );
};

export default React.memo(SiderSectionLabel);
