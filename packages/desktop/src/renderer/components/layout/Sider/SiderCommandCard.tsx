/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button } from '@arco-design/web-react';
import { Crown } from '@icon-park/react';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import styles from './Sider.module.css';

type SiderCommandCardProps = {
  onNewChat: () => void;
  onOpenChat?: () => void;
  shortcut?: string;
  selected?: boolean;
  endAction?: React.ReactNode;
};

export const SiderCommandCard: React.FC<SiderCommandCardProps> = ({
  onNewChat,
  onOpenChat,
  shortcut,
  selected = false,
  endAction,
}) => {
  const { t } = useTranslation();
  const label = t('team.organization.talkToRootCeo', { defaultValue: 'Talk to Root CEO' });

  return (
    <div
      className={classNames(
        'w-full h-30px pr-4px flex items-center gap-2px select-none',
        styles.commandCard,
        selected && styles.commandCardSelected
      )}
    >
      <Button
        type='text'
        className='!h-full !pl-8px !pr-2px !justify-start flex-1 min-w-0 gap-5px'
        onClick={onOpenChat || onNewChat}
      >
        <Crown
          size={14}
          theme='filled'
          fill='currentColor'
          className='shrink-0 !text-warning'
          style={{ lineHeight: 0 }}
        />
        <span className='font-semibold text-xs text-t-primary truncate leading-none'>{label}</span>
        {Boolean(shortcut?.trim()) && (
          <span className='text-xs font-medium px-4px py-0.5px rounded bg-fill-2 text-t-secondary border border-[var(--color-border-2)] leading-tight shrink-0'>
            {shortcut}
          </span>
        )}
      </Button>
      {endAction}
    </div>
  );
};

export default React.memo(SiderCommandCard);
