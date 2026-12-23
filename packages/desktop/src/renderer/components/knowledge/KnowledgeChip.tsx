/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Tag, Tooltip } from '@arco-design/web-react';
import { BookOne, Refresh, Attention, CheckOne, Close } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { useMemberKnowledge } from './useMemberKnowledge';

export type KnowledgeChipProps = {
  memberKey: string;
  memberName?: string;
  onClick?: () => void;
  className?: string;
  showWhenEmpty?: boolean;
  /** Icon-only badge mode for narrow containers like TeamTabs so teammate names are never truncated. */
  compact?: boolean;
};

export const KnowledgeChip: React.FC<KnowledgeChipProps> = ({
  memberKey,
  memberName,
  onClick,
  className = '',
  showWhenEmpty = false,
  compact = false,
}) => {
  const { t } = useTranslation();
  const { assignedRepos, status, loading } = useMemberKnowledge(memberKey);

  if (assignedRepos.length === 0) {
    if (!showWhenEmpty) return null;
    return (
      <Tag
        size='small'
        className={`cursor-pointer select-none text-11px hover:opacity-85 ${className}`}
        icon={<BookOne theme='outline' size='12' />}
        onClick={(e) => {
          e.stopPropagation();
          onClick?.();
        }}
      >
        {t('team.knowledgeRepos.chipLabel', { defaultValue: 'Knowledge' })}
      </Tag>
    );
  }

  const repoNames = assignedRepos.map((r) => r.name).join(', ');
  const failedRepo = assignedRepos.find((r) => r.syncStatus === 'failed' || r.syncStatus === 'error');
  const statusLabel =
    status === 'updating'
      ? t('team.knowledgeRepos.status.syncing', { defaultValue: 'Updating...' })
      : status === 'failed'
        ? `${t('team.knowledgeRepos.status.failed', { defaultValue: 'Failed' })}${failedRepo?.syncError ? `: ${failedRepo.syncError}` : ''}`
        : status === 'needs_attention'
          ? t('team.knowledgeRepos.status.needsAttention', { defaultValue: 'Needs attention' })
          : t('team.knowledgeRepos.status.ready', { defaultValue: 'Ready' });

  const statusColor =
    status === 'updating'
      ? 'arcoblue'
      : status === 'failed'
        ? 'red'
        : status === 'needs_attention'
          ? 'orange'
          : 'green';

  const statusIcon =
    status === 'updating' ? (
      <Refresh theme='outline' size='12' className='animate-spin' />
    ) : status === 'failed' ? (
      <Close theme='outline' size='12' />
    ) : status === 'needs_attention' ? (
      <Attention theme='outline' size='12' />
    ) : (
      <CheckOne theme='outline' size='12' />
    );

  const tooltipText = `${memberName || memberKey} — Knowledge: ${repoNames} (${statusLabel})`;

  if (compact) {
    return (
      <Tooltip content={tooltipText} position='top'>
        <Tag
          color={statusColor}
          size='small'
          className={`shrink-0 cursor-pointer select-none text-10px !px-4px !h-18px !leading-18px flex items-center gap-2px hover:opacity-85 transition-opacity ${className}`}
          icon={statusIcon}
          aria-label={tooltipText}
          onClick={(e) => {
            e.stopPropagation();
            onClick?.();
          }}
        >
          {assignedRepos.length > 1 ? assignedRepos.length : null}
        </Tag>
      </Tooltip>
    );
  }

  return (
    <Tooltip content={tooltipText} position='top'>
      <Tag
        color={statusColor}
        size='small'
        className={`shrink-0 cursor-pointer select-none text-11px flex items-center gap-4px hover:opacity-85 transition-opacity ${className}`}
        icon={statusIcon}
        onClick={(e) => {
          e.stopPropagation();
          onClick?.();
        }}
      >
        <span className='font-medium'>{t('team.knowledgeRepos.chipLabel', { defaultValue: 'Knowledge' })}:</span>
        <span className='max-w-90px truncate'>{repoNames}</span>
      </Tag>
    </Tooltip>
  );
};
