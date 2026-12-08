/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Crown } from '@icon-park/react';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import styles from './Sider.module.css';

type SiderCommandCardProps = {
  onNewChat: () => void;
  onOpenChat?: () => void;
  shortcut?: string;
  selected?: boolean;
};

export const SiderCommandCard: React.FC<SiderCommandCardProps> = ({
  onNewChat,
  onOpenChat,
  shortcut,
  selected = false,
}) => {
  const { t } = useTranslation();
  const label = t('team.organization.talkToRootCeo', { defaultValue: 'Talk to Root CEO' });

  return (
    <div
      role='button'
      tabIndex={0}
      onClick={onOpenChat || onNewChat}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          (onOpenChat || onNewChat)();
        }
      }}
      className={classNames(
        'w-full h-36px px-12px flex items-center justify-start gap-8px text-left cursor-pointer select-none',
        styles.commandCard,
        selected && styles.commandCardSelected
      )}
    >
      <Crown
        size={16}
        theme='filled'
        fill='currentColor'
        className='shrink-0 text-[rgb(var(--warning-6))]'
        style={{ lineHeight: 0 }}
      />
      <span className='font-semibold text-13px text-t-primary truncate leading-none flex-1'>{label}</span>
      {Boolean(shortcut?.trim()) && (
        <span className='text-10px font-medium px-5px py-1px rounded bg-fill-2 text-t-secondary border border-[var(--color-border-2)] leading-tight shrink-0'>
          {shortcut}
        </span>
      )}
    </div>
  );
};

export default React.memo(SiderCommandCard);
