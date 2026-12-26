/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Button, Tag, Tooltip } from '@arco-design/web-react';
import { Close, FullScreen, FullScreenOne, Minus, OffScreen, OffScreenOne, Pushpin, Return } from '@icon-park/react';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import type { OrgCardWindowInfo } from '@/common/lifeos/orgCardWindowTypes';
import { resolvePopoutCardDescriptor } from './popoutCardCatalog';
import { performOrgCardWindowAction, useOrgCardPopoutWindow } from './useOrgCardPopoutStore';
import styles from './PopoutCard.module.css';

export type PopoutCardWindowChromeProps = {
  cardKey: string;
  titleOverride?: string | null;
};

type WindowElectronGetApi = {
  orgCardWindowGet?: (
    cardKey: string
  ) => Promise<{ success: true; data: OrgCardWindowInfo | null } | { success: false; error: string }>;
};

/**
 * Compact header bar rendered at the top of a dedicated pop-out card window (`?popout=1&cardKey=...`).
 * Provides 1-click Minimize, Maximize/Restore, Full Screen, Always-on-Top Pin, Dock Back to Main Window, and Close.
 */
export const PopoutCardWindowChrome: React.FC<PopoutCardWindowChromeProps> = ({ cardKey, titleOverride }) => {
  const { t } = useTranslation();
  const storeWindow = useOrgCardPopoutWindow(cardKey);
  const [fetchedInfo, setFetchedInfo] = useState<OrgCardWindowInfo | null>(null);

  useEffect(() => {
    let active = true;
    const api =
      typeof window !== 'undefined'
        ? (window as unknown as { electronAPI?: WindowElectronGetApi }).electronAPI
        : undefined;
    if (typeof api?.orgCardWindowGet !== 'function') return;
    void api
      .orgCardWindowGet(cardKey)
      .then((res) => {
        if (active && res.success && res.data) {
          setFetchedInfo(res.data);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [cardKey]);

  const info = storeWindow ?? fetchedInfo;
  const descriptor = resolvePopoutCardDescriptor(cardKey);
  const displayTitle =
    titleOverride || info?.title || t(descriptor.titleKey, { defaultValue: descriptor.defaultTitle });
  const isMaximized = Boolean(info?.isMaximized);
  const isFullScreen = Boolean(info?.isFullScreen);
  const isAlwaysOnTop = Boolean(info?.isAlwaysOnTop);

  const runAction = (action: Parameters<typeof performOrgCardWindowAction>[1]) => {
    void performOrgCardWindowAction(cardKey, action).then((res) => {
      if (res.success && res.data) {
        setFetchedInfo(res.data);
      }
    });
  };

  return (
    <header className={styles.chromeBar} data-testid='popout-card-window-chrome' data-card-key={cardKey}>
      <div className='flex items-center gap-8px min-w-0'>
        <span className='text-13px font-semibold text-t-primary truncate' data-testid='popout-chrome-title'>
          {displayTitle}
        </span>
        <Tag size='small' bordered={false} color='arcoblue' className='shrink-0'>
          {t('org.popout.popoutBadge', { defaultValue: 'Pop-out' })}
        </Tag>
        {isAlwaysOnTop && (
          <Tag size='small' bordered={false} color='orangered' className='shrink-0' data-testid='popout-pinned-badge'>
            {t('org.popout.pinnedBadge', { defaultValue: 'Pinned' })}
          </Tag>
        )}
        {isFullScreen && (
          <Tag size='small' bordered={false} color='green' className='shrink-0' data-testid='popout-fullscreen-badge'>
            {t('org.popout.fullscreenBadge', { defaultValue: 'Full Screen' })}
          </Tag>
        )}
      </div>

      <div className={classNames('flex items-center gap-4px shrink-0', styles.chromeNoDrag)}>
        <Tooltip
          content={
            isAlwaysOnTop
              ? t('org.popout.unpinOnTop', { defaultValue: 'Unpin from top' })
              : t('org.popout.pinOnTop', { defaultValue: 'Pin always on top' })
          }
        >
          <Button
            type={isAlwaysOnTop ? 'primary' : 'text'}
            size='mini'
            data-testid='popout-btn-pin'
            aria-label={
              isAlwaysOnTop
                ? t('org.popout.unpinOnTop', { defaultValue: 'Unpin from top' })
                : t('org.popout.pinOnTop', { defaultValue: 'Pin always on top' })
            }
            aria-pressed={isAlwaysOnTop}
            icon={<Pushpin size={13} />}
            onClick={() => runAction('toggle_always_on_top')}
          />
        </Tooltip>

        <Tooltip content={t('org.popout.dockBack', { defaultValue: 'Dock back to main window' })}>
          <Button
            type='text'
            size='mini'
            data-testid='popout-btn-dock-back'
            aria-label={t('org.popout.dockBack', { defaultValue: 'Dock back to main window' })}
            icon={<Return size={13} />}
            onClick={() => runAction('dock_to_main')}
          >
            <span className='text-11px'>{t('common.historyBack', { defaultValue: 'Back' })}</span>
          </Button>
        </Tooltip>

        <Tooltip content={t('org.popout.minimize', { defaultValue: 'Minimize' })}>
          <Button
            type='text'
            size='mini'
            data-testid='popout-btn-minimize'
            aria-label={t('org.popout.minimize', { defaultValue: 'Minimize' })}
            icon={<Minus size={13} />}
            onClick={() => runAction('minimize')}
          />
        </Tooltip>

        <Tooltip
          content={
            isMaximized
              ? t('org.popout.restore', { defaultValue: 'Restore' })
              : t('org.popout.maximize', { defaultValue: 'Maximize' })
          }
        >
          <Button
            type='text'
            size='mini'
            data-testid='popout-btn-maximize'
            aria-label={
              isMaximized
                ? t('org.popout.restore', { defaultValue: 'Restore' })
                : t('org.popout.maximize', { defaultValue: 'Maximize' })
            }
            icon={isMaximized ? <OffScreenOne size={13} /> : <FullScreenOne size={13} />}
            onClick={() => runAction(isMaximized ? 'restore' : 'maximize')}
          />
        </Tooltip>

        <Tooltip
          content={
            isFullScreen
              ? t('org.popout.exitFullscreen', { defaultValue: 'Exit Full Screen' })
              : t('org.popout.fullscreen', { defaultValue: 'Full Screen' })
          }
        >
          <Button
            type={isFullScreen ? 'primary' : 'text'}
            size='mini'
            data-testid='popout-btn-fullscreen'
            aria-label={
              isFullScreen
                ? t('org.popout.exitFullscreen', { defaultValue: 'Exit Full Screen' })
                : t('org.popout.fullscreen', { defaultValue: 'Full Screen' })
            }
            aria-pressed={isFullScreen}
            icon={isFullScreen ? <OffScreen size={13} /> : <FullScreen size={13} />}
            onClick={() => runAction('toggle_fullscreen')}
          />
        </Tooltip>

        <Tooltip content={t('org.popout.close', { defaultValue: 'Close window' })}>
          <Button
            type='text'
            size='mini'
            status='danger'
            data-testid='popout-btn-close'
            aria-label={t('org.popout.close', { defaultValue: 'Close window' })}
            icon={<Close size={13} />}
            onClick={() => runAction('close')}
          />
        </Tooltip>
      </div>
    </header>
  );
};
