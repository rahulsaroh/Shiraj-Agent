import { Button, Collapse } from '@arco-design/web-react';
import { Attention } from '@icon-park/react';
import type { ReactNode } from 'react';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { classifyChatError } from './chatError';

type ErrorCardProps = {
  payload: string;
  onCopy: () => void;
  onRetry?: () => void;
  onResume?: () => void;
  onOpenSettings?: () => void;
  modelAction?: ReactNode;
};

export default function ErrorCard({ payload, onCopy, onRetry, onResume, onOpenSettings, modelAction }: ErrorCardProps) {
  const { t } = useTranslation();
  const kind = classifyChatError(payload);
  const showSettings = kind === 'access' || kind === 'unknown';
  return (
    <section className='min-w-0 max-w-full rounded-lg border border-danger/45 bg-1 p-3 text-sm text-t-primary'>
      <div className='flex items-center gap-2 font-semibold'>
        <Attention aria-hidden='true' theme='outline' className='text-danger shrink-0' />
        {t(`common.chatError.${kind}.title`)}
      </div>
      <p className='m-0 mt-1 text-t-secondary'>{t(`common.chatError.${kind}.cause`)}</p>
      {(onRetry || onResume || modelAction || (showSettings && onOpenSettings)) && (
        <div className='mt-2 flex flex-wrap items-center gap-2'>
          {onRetry && (
            <Button size='small' onClick={onRetry}>
              {t('common.retry')}
            </Button>
          )}
          {onResume && (
            <Button size='small' type='text' onClick={onResume}>
              {t('team.organization.resume')}
            </Button>
          )}
          {modelAction}
          {showSettings && onOpenSettings && (
            <Button size='small' type='text' onClick={onOpenSettings}>
              {t('team.organization.goToSettings')}
            </Button>
          )}
        </div>
      )}
      <Collapse bordered={false} className='mt-2'>
        <Collapse.Item name='diagnostic' header={t('common.error_details')}>
          <pre className='m-0 max-h-40 overflow-auto whitespace-pre-wrap break-all text-xs'>{payload}</pre>
          <Button className='mt-2' size='small' onClick={onCopy}>
            {t('common.copy')}
          </Button>
        </Collapse.Item>
      </Collapse>
    </section>
  );
}
