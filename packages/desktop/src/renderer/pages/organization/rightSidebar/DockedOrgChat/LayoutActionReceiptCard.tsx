/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, Tag } from '@arco-design/web-react';
import { CheckOne, CloseSmall, Undo } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { LayoutCommandReceipt } from '@/common/lifeos/cardCommandProtocol';

type LayoutActionReceiptCardProps = {
  receipt: LayoutCommandReceipt;
  onUndo?: () => void;
  onDismiss?: () => void;
};

export const LayoutActionReceiptCard: React.FC<LayoutActionReceiptCardProps> = ({ receipt, onUndo, onDismiss }) => {
  const { t } = useTranslation();

  return (
    <div
      data-testid={`layout-action-receipt-${receipt.id}`}
      className='flex items-center justify-between gap-8px px-8px py-6px rounded-8px bg-1 border border-b-light text-xs'
    >
      <div className='flex items-center gap-6px min-w-0'>
        <CheckOne size={14} theme='filled' className='text-success shrink-0' />
        <Tag size='small' bordered={false} color='arcoblue' className='!text-[10px] shrink-0'>
          {receipt.target === 'sidebar'
            ? t('org.dockedChat.receiptSidebar', { defaultValue: 'Sidebar' })
            : t('org.dockedChat.receiptLayout', { defaultValue: 'Layout' })}
        </Tag>
        <span className='text-t-primary truncate' title={receipt.summary}>
          {receipt.summary}
        </span>
      </div>
      <div className='flex items-center gap-4px shrink-0'>
        {receipt.undoable && onUndo && (
          <Button
            size='mini'
            type='outline'
            icon={<Undo size={11} />}
            data-testid={`layout-action-undo-${receipt.id}`}
            onClick={onUndo}
          >
            {t('org.dockedChat.undoAction', { defaultValue: 'Undo' })}
          </Button>
        )}
        {onDismiss && (
          <Button
            size='mini'
            type='text'
            icon={<CloseSmall size={11} />}
            aria-label={t('common.close', { defaultValue: 'Close' })}
            onClick={onDismiss}
          />
        )}
      </div>
    </div>
  );
};
