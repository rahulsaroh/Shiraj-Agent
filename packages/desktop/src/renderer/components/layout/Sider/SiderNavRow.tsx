/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button } from '@arco-design/web-react';
import classNames from 'classnames';
import type { ReactNode } from 'react';
import styles from './Sider.module.css';

type SiderNavRowProps = {
  icon: ReactNode;
  label: string;
  selected?: boolean;
  badge?: ReactNode;
  badgeCount?: number;
  isLiveBadge?: boolean;
  onClick?: () => void;
  badgeClassName?: string;
};

export const SiderNavRow: React.FC<SiderNavRowProps> = ({
  icon,
  label,
  selected = false,
  badge,
  badgeCount,
  isLiveBadge = false,
  onClick,
  badgeClassName,
}) => {
  const showBadge = Boolean(badge) || (badgeCount !== undefined && badgeCount > 0);

  return (
    <Button
      type='text'
      onClick={onClick}
      className={classNames(
        '!w-full !h-34px !px-10px !py-0 flex items-center justify-start gap-8px text-left cursor-pointer select-none',
        styles.navRow,
        selected && styles.navRowSelected
      )}
    >
      <span
        className={classNames(
          'size-20px flex items-center justify-center shrink-0 line-height-0',
          selected ? 'text-primary' : 'text-t-secondary'
        )}
      >
        {icon}
      </span>
      <span className='text-xs font-medium text-t-primary truncate leading-none'>{label}</span>
      {showBadge && (
        <span
          className={classNames(
            'ms-auto inline-flex items-center gap-4px text-xs font-medium px-7px py-2px rounded-6px shrink-0 leading-none border',
            isLiveBadge
              ? 'bg-[color-mix(in_srgb,var(--primary)_12%,var(--bg-1))] text-[var(--brand-hover)] border-[color-mix(in_srgb,var(--primary)_35%,transparent)]'
              : 'bg-[var(--bg-1)] text-t-secondary border-[var(--color-border-2)]',
            badgeClassName
          )}
        >
          {isLiveBadge && <span className='size-5px rounded-full bg-primary shrink-0' />}
          {badge ?? `${badgeCount} active`}
        </span>
      )}
    </Button>
  );
};

export default React.memo(SiderNavRow);
