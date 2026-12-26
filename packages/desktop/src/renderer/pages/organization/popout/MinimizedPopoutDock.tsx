/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, Tooltip } from '@arco-design/web-react';
import { Close, FullScreen, Windows } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { performOrgCardWindowAction, useOrgCardPopoutWindows } from './useOrgCardPopoutStore';
import styles from './PopoutCard.module.css';

/**
 * Compact bottom dock pill shown in the main window whenever any pop-out card
 * (native Electron window or WebUI floating overlay) is minimized.
 */
export const MinimizedPopoutDock: React.FC = () => {
  const { t } = useTranslation();
  const windows = useOrgCardPopoutWindows();
  const minimized = windows.filter((w) => w.isMinimized);

  if (minimized.length === 0) return null;

  return (
    <nav
      className={styles.minimizedDock}
      data-testid='minimized-popout-dock'
      aria-label={t('org.popout.minimizedDockLabel', { defaultValue: 'Minimized Cards' })}
    >
      <span className='inline-flex items-center gap-4px text-11px font-medium text-t-secondary shrink-0 px-4px'>
        <Windows size={12} />
        {t('org.popout.minimizedDockLabel', { defaultValue: 'Minimized Cards' })}
      </span>

      {minimized.map((win) => (
        <div key={win.cardKey} className={styles.minimizedPill} data-testid={`minimized-popout-pill-${win.cardKey}`}>
          <Tooltip content={t('org.popout.restore', { defaultValue: 'Restore' })}>
            <Button
              type='text'
              size='mini'
              className='!px-4px !h-22px text-xs font-medium text-t-primary'
              data-testid={`minimized-popout-restore-${win.cardKey}`}
              onClick={() => void performOrgCardWindowAction(win.cardKey, 'restore')}
            >
              {win.title}
            </Button>
          </Tooltip>
          <Tooltip content={t('org.popout.fullscreen', { defaultValue: 'Full Screen' })}>
            <Button
              type='text'
              size='mini'
              className='!px-2px !h-20px'
              data-testid={`minimized-popout-fullscreen-${win.cardKey}`}
              aria-label={`${t('org.popout.fullscreen', { defaultValue: 'Full Screen' })} ${win.title}`}
              icon={<FullScreen size={11} />}
              onClick={() => void performOrgCardWindowAction(win.cardKey, 'fullscreen')}
            />
          </Tooltip>
          <Tooltip content={t('org.popout.close', { defaultValue: 'Close window' })}>
            <Button
              type='text'
              size='mini'
              status='danger'
              className='!px-2px !h-20px'
              data-testid={`minimized-popout-close-${win.cardKey}`}
              aria-label={`${t('org.popout.close', { defaultValue: 'Close window' })} ${win.title}`}
              icon={<Close size={11} />}
              onClick={() => void performOrgCardWindowAction(win.cardKey, 'close')}
            />
          </Tooltip>
        </div>
      ))}
    </nav>
  );
};
