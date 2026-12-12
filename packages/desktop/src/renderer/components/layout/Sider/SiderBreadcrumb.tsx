/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, Tooltip } from '@arco-design/web-react';
import { Close, Peoples } from '@icon-park/react';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import type { SiderTooltipProps } from '@renderer/utils/ui/siderTooltip';
import { formatNumber } from '@/renderer/services/i18n/format';

type BreadcrumbPart = {
  label: string;
  id: string | null;
  type: 'dept' | 'team' | 'project';
};

type SiderBreadcrumbProps = {
  parts: BreadcrumbPart[];
  onSelect: (part: BreadcrumbPart) => void;
  onClear: () => void;
  onOpenMembers?: () => void;
  membersCount?: number;
  siderTooltipProps: SiderTooltipProps;
};

export const SiderBreadcrumb: React.FC<SiderBreadcrumbProps> = ({
  parts,
  onSelect,
  onClear,
  onOpenMembers,
  membersCount,
  siderTooltipProps,
}) => {
  const { t } = useTranslation();

  if (parts.length === 0 && !onOpenMembers) return null;

  return (
    <div
      className='px-8px py-4px flex items-center justify-between gap-4px min-h-28px'
      role='navigation'
      aria-label={t('team.organization.breadcrumbAria', { defaultValue: 'Organization drill-down' })}
    >
      <div className='flex items-center gap-4px overflow-x-auto flex-1 min-w-0 no-scrollbar'>
        <Tooltip
          {...siderTooltipProps}
          content={t('team.organization.allDepartments', { defaultValue: 'All Departments' })}
          position='bottom'
        >
          <Button
            type='text'
            size='mini'
            className={classNames(
              '!px-7px !h-22px rounded-6px shrink-0 leading-none border text-11px transition-colors',
              parts.length === 0
                ? '!bg-[var(--bg-1)] !text-t-primary !border-[var(--color-border-2)] !font-medium'
                : '!bg-transparent !text-t-secondary hover:!text-t-primary !border-transparent hover:!bg-fill-2'
            )}
            onClick={() => onSelect({ label: '', id: null, type: 'dept' })}
            aria-label={t('team.organization.allDepartments', { defaultValue: 'All Departments' })}
          >
            <span>{t('team.organization.allDepartmentsShort', { defaultValue: 'All' })}</span>
          </Button>
        </Tooltip>
        {parts.map((part, idx) => {
          const isLast = idx === parts.length - 1;
          return (
            <span
              key={part.id ?? idx}
              className={classNames(
                'inline-flex items-center gap-3px h-22px px-7px rounded-6px border text-11px shrink-0 transition-colors max-w-130px',
                isLast
                  ? 'bg-[var(--bg-1)] border-[var(--color-border-3)] text-t-primary font-medium'
                  : 'bg-[var(--bg-1)]/70 border-[var(--color-border-2)] text-t-secondary'
              )}
            >
              <Button
                type='text'
                size='mini'
                className='!p-0 !h-auto !min-w-0 truncate hover:!text-primary !bg-transparent border-none breadcrumb-btn leading-none'
                onClick={(e) => {
                  e.stopPropagation();
                  onSelect(part);
                }}
                title={part.label}
              >
                <span className='text-11px truncate max-w-96px text-inherit'>{part.label}</span>
              </Button>
              {isLast && (
                <Button
                  type='text'
                  size='mini'
                  className='!p-0 !size-14px !min-w-0 flex items-center justify-center text-t-tertiary hover:text-t-primary !bg-transparent border-none shrink-0 leading-none'
                  onClick={(e) => {
                    e.stopPropagation();
                    if (idx === 0) {
                      onClear();
                    } else {
                      onSelect(parts[idx - 1]);
                    }
                  }}
                  aria-label={t('team.organization.clearFilter', { defaultValue: 'Clear filter' })}
                >
                  <Close size={10} theme='outline' />
                </Button>
              )}
            </span>
          );
        })}
      </div>
      {onOpenMembers && (
        <Tooltip
          {...siderTooltipProps}
          content={`${t('team.allMembers', { defaultValue: 'All members' })}${membersCount !== undefined ? ` (${membersCount})` : ''}`}
          position='top'
        >
          <Button
            type='text'
            size='mini'
            className='!px-6px !h-22px rounded-6px bg-[var(--bg-1)] border border-[var(--color-border-2)] text-t-secondary hover:text-t-primary hover:bg-fill-2 flex items-center gap-4px shrink-0 leading-none'
            onClick={onOpenMembers}
            aria-label={t('team.allMembers', { defaultValue: 'All members' })}
          >
            <Peoples size={12} theme='outline' />
            {membersCount !== undefined && (
              <span className='text-10px tabular-nums'>
                {formatNumber(membersCount, undefined, { notation: 'compact' })}
              </span>
            )}
          </Button>
        </Tooltip>
      )}
    </div>
  );
};

export default React.memo(SiderBreadcrumb);
