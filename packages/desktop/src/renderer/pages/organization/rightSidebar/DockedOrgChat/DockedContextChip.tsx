/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, Switch, Tag, Tooltip } from '@arco-design/web-react';
import { CloseSmall, PreviewClose, PreviewOpen } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { ActiveOrgCardContext } from '@/common/lifeos/cardCommandProtocol';
import { getLifeWidgetDefaultTitle, type LifeWidgetId } from '@/common/lifeos/lifeLayoutRules';
import styles from './DockedOrgChat.module.css';

type DockedContextChipProps = {
  context: ActiveOrgCardContext | null;
  pinnedWidgetId: LifeWidgetId | null;
  shareCardContext: boolean;
  onToggleShare: (share: boolean) => void;
  onClearPinnedWidget: () => void;
};

export const DockedContextChip: React.FC<DockedContextChipProps> = ({
  context,
  pinnedWidgetId,
  shareCardContext,
  onToggleShare,
  onClearPinnedWidget,
}) => {
  const { t } = useTranslation();

  if (!context) return null;

  const visibleCount = context.lifeLayout?.visibleWidgets.length;
  const focusWidget = pinnedWidgetId ?? context.focusedWidgetId ?? null;

  return (
    <div className={styles.contextBar} data-testid='docked-chat-context-chip'>
      <div className='flex items-center gap-6px min-w-0 flex-1'>
        {shareCardContext ? (
          <PreviewOpen size={12} className='text-primary shrink-0' />
        ) : (
          <PreviewClose size={12} className='text-t-tertiary shrink-0' />
        )}
        <span className='text-[11px] text-t-secondary truncate'>
          {t('org.dockedChat.viewingPrefix', { defaultValue: 'Viewing' })}:{' '}
          <strong className='text-t-primary'>{context.cardTitle}</strong>
          {typeof visibleCount === 'number' && !context.drilldown
            ? ` · ${t('org.dockedChat.widgetCount', { defaultValue: '{{count}} widgets', count: visibleCount })}`
            : ''}
          {context.drilldown ? ` › ${context.drilldown.title}` : ''}
        </span>
        {focusWidget && (
          <Tag size='small' color='arcoblue' className='!text-[10px] inline-flex items-center gap-2px shrink-0'>
            <span>{getLifeWidgetDefaultTitle(focusWidget)}</span>
            <Button
              type='text'
              size='mini'
              className='!size-14px !p-0 !min-w-0'
              aria-label={t('org.dockedChat.clearWidgetFocus', { defaultValue: 'Clear widget focus' })}
              icon={<CloseSmall size={10} />}
              onClick={onClearPinnedWidget}
            />
          </Tag>
        )}
      </div>
      <Tooltip
        content={
          shareCardContext
            ? t('org.dockedChat.contextSharedTooltip', {
                defaultValue: 'Screen context is shared so this teammate can rearrange cards for you',
              })
            : t('org.dockedChat.contextPausedTooltip', {
                defaultValue: 'Screen context sharing is paused',
              })
        }
      >
        <Switch
          size='small'
          checked={shareCardContext}
          aria-label={t('org.dockedChat.shareContextToggle', { defaultValue: 'Share screen context' })}
          onChange={onToggleShare}
        />
      </Tooltip>
    </div>
  );
};
