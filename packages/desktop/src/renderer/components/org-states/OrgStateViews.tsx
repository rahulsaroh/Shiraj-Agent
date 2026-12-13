/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, Spin } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { Attention, Inbox } from '@icon-park/react';

export type OrgStateAction = {
  label: string;
  onClick: () => void;
};

export type OrgEmptyStateProps = {
  title: string;
  description: string;
  icon?: React.ReactNode;
  primaryAction?: OrgStateAction;
  secondaryAction?: OrgStateAction;
};

export const OrgEmptyState: React.FC<OrgEmptyStateProps> = ({
  title,
  description,
  icon,
  primaryAction,
  secondaryAction,
}) => {
  return (
    <div role='status' className='flex flex-col items-center justify-center gap-10px py-40px px-16px text-center'>
      <span className='text-t-tertiary'>{icon ?? <Inbox size={36} theme='outline' />}</span>
      <div className='text-15px font-semibold text-t-primary'>{title}</div>
      <div className='text-13px text-t-secondary max-w-[420px]'>{description}</div>
      {(primaryAction || secondaryAction) && (
        <div className='flex items-center gap-8px pt-4px'>
          {secondaryAction && <Button onClick={secondaryAction.onClick}>{secondaryAction.label}</Button>}
          {primaryAction && (
            <Button type='primary' onClick={primaryAction.onClick}>
              {primaryAction.label}
            </Button>
          )}
        </div>
      )}
    </div>
  );
};

export type OrgLoadingStateProps = {
  label?: string;
};

export const OrgLoadingState: React.FC<OrgLoadingStateProps> = ({ label }) => {
  const { t } = useTranslation();
  return (
    <div role='status' aria-live='polite' className='flex items-center justify-center gap-10px py-40px'>
      <Spin loading />
      <span className='text-13px text-t-secondary'>{label ?? t('common.orgStates.loading')}</span>
    </div>
  );
};

/** V4 skeleton rows: shimmer bars for list loading (sidebar teams/history, panels). */
export const SkeletonRows: React.FC<{ rows?: number }> = ({ rows = 4 }) => (
  <div className='flex flex-col gap-8px px-12px py-8px' data-testid='skeleton-rows' aria-hidden='true'>
    {Array.from({ length: rows }).map((_, i) => (
      <div
        key={i}
        className='h-28px rd-6px'
        style={{
          width: `${88 - i * 9}%`,
          background:
            'linear-gradient(90deg, var(--color-fill-2) 0%, var(--color-fill-3) 50%, var(--color-fill-2) 100%)',
          backgroundSize: '200% 100%',
          animation: 'message-list-skeleton-shimmer 1.4s ease-in-out infinite',
        }}
      />
    ))}
    <style>{`@keyframes message-list-skeleton-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }`}</style>
  </div>
);

export type OrgErrorStateProps = {
  message?: string;
  onRetry?: () => void;
};

export const OrgErrorState: React.FC<OrgErrorStateProps> = ({ message, onRetry }) => {
  const { t } = useTranslation();
  return (
    <div role='alert' className='flex flex-col items-center justify-center gap-10px py-40px px-16px text-center'>
      <span className='text-[var(--danger)]'>
        <Attention size={36} theme='outline' />
      </span>
      <div className='text-15px font-semibold text-t-primary'>{t('common.orgStates.errorTitle')}</div>
      <div className='text-13px text-t-secondary max-w-[420px]'>
        {message?.trim() ? message : t('common.orgStates.errorDescription')}
      </div>
      {onRetry && (
        <Button type='primary' onClick={onRetry}>
          {t('common.orgStates.retry')}
        </Button>
      )}
    </div>
  );
};

export default OrgEmptyState;
