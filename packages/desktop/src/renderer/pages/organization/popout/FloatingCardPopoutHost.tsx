/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Suspense, useEffect, useRef } from 'react';
import { Button, Spin, Tag, Tooltip } from '@arco-design/web-react';
import { Close, FullScreen, FullScreenOne, Minus, OffScreen, OffScreenOne, Pushpin, Return } from '@icon-park/react';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import { extractLifeWidgetIdFromCardKey, resolvePopoutCardDescriptor } from './popoutCardCatalog';
import { PopoutCardProvider } from './PopoutCardContext';
import {
  performOrgCardWindowAction,
  updateFloatingWindowBounds,
  useOrgCardPopoutWindows,
  type ManagedPopoutWindow,
} from './useOrgCardPopoutStore';
import styles from './PopoutCard.module.css';

const LazyLifeView = React.lazy(() =>
  import('../ecosystem/dashboards/Life').then((m) => ({ default: m.LifeEcosystemView }))
);
const LazyOrgHomeView = React.lazy(() => import('../home/OrgHomeView').then((m) => ({ default: m.OrgHomeView })));
const LazyOrgCommandCenter = React.lazy(() =>
  import('../commandCenter').then((m) => ({ default: m.OrgCommandCenter }))
);
const LazyOrgCanvas = React.lazy(() => import('../OrganizationCanvasView'));
const LazyTodayPage = React.lazy(() => import('@renderer/pages/today/TodayPage'));
const LazyOrgHealthDashboard = React.lazy(() => import('../OrgHealthDashboard'));
const LazyAutomationDashboard = React.lazy(() => import('../AutomationDashboard'));
const LazyEmailRoutingPage = React.lazy(() => import('../emailRouting'));
const LazyCostsPage = React.lazy(() => import('@renderer/pages/costs/CostsPage'));
const LazyConnectedAccountsHub = React.lazy(() =>
  import('../ecosystem/connectors').then((m) => ({
    default: () => (
      <div className='p-16px overflow-y-auto h-full bg-1'>
        <m.ConnectedAccountsHub />
      </div>
    ),
  }))
);
const LazySocialBrowserPage = React.lazy(() => import('../socialBrowser/SocialBrowserPage'));
const LazyApprovalsInboxPage = React.lazy(() => import('@renderer/pages/approvals/ApprovalsInboxPage'));
const LazyJarvisHome = React.lazy(() => import('@renderer/pages/jarvis'));

function renderFloatingCardContent(win: ManagedPopoutWindow): React.ReactNode {
  const widgetId = extractLifeWidgetIdFromCardKey(win.cardKey);
  if (widgetId) {
    return <LazyLifeView focusedWidgetId={widgetId} />;
  }
  switch (win.cardKey) {
    case 'life':
      return <LazyLifeView />;
    case 'planner':
      return <LazyLifeView focusedWidgetId='planner_today' />;
    case 'home':
      return <LazyOrgHomeView />;
    case 'command_center':
      return <LazyOrgCommandCenter />;
    case 'canvas':
      return <LazyOrgCanvas />;
    case 'digest':
      return <LazyTodayPage />;
    case 'health':
      return <LazyOrgHealthDashboard />;
    case 'automation':
      return <LazyAutomationDashboard />;
    case 'email_routing':
      return <LazyEmailRoutingPage />;
    case 'costs':
      return <LazyCostsPage />;
    case 'connected_accounts':
      return <LazyConnectedAccountsHub />;
    case 'social_browser':
      return <LazySocialBrowserPage />;
    case 'approvals':
      return <LazyApprovalsInboxPage />;
    case 'jarvis':
      return <LazyJarvisHome home onClose={() => void performOrgCardWindowAction(win.cardKey, 'close')} />;
    default:
      return <LazyLifeView />;
  }
}

const FloatingCardWindowItem: React.FC<{ win: ManagedPopoutWindow }> = ({ win }) => {
  const { t } = useTranslation();
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const resizeRef = useRef<{ startX: number; startY: number; origW: number; origH: number } | null>(null);
  const activePointerCleanupRef = useRef<(() => void) | null>(null);
  const descriptor = resolvePopoutCardDescriptor(win.cardKey, win.title);
  const title = win.title || t(descriptor.titleKey, { defaultValue: descriptor.defaultTitle });

  useEffect(() => {
    return () => {
      activePointerCleanupRef.current?.();
      activePointerCleanupRef.current = null;
    };
  }, []);

  const handleHeaderMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (win.isFullScreen || win.isMaximized) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button')) return;
    void performOrgCardWindowAction(win.cardKey, 'focus');
    activePointerCleanupRef.current?.();
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: win.bounds.x,
      origY: win.bounds.y,
    };

    const onMove = (ev: MouseEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const nextX = Math.max(8, d.origX + (ev.clientX - d.startX));
      const nextY = Math.max(8, d.origY + (ev.clientY - d.startY));
      updateFloatingWindowBounds(win.cardKey, { x: nextX, y: nextY });
    };
    const cleanup = () => {
      dragRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', cleanup);
      if (activePointerCleanupRef.current === cleanup) {
        activePointerCleanupRef.current = null;
      }
    };
    activePointerCleanupRef.current = cleanup;
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', cleanup);
  };

  const handleResizeMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (win.isFullScreen || win.isMaximized) return;
    void performOrgCardWindowAction(win.cardKey, 'focus');
    activePointerCleanupRef.current?.();
    resizeRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origW: win.bounds.width,
      origH: win.bounds.height,
    };

    const onMove = (ev: MouseEvent) => {
      const r = resizeRef.current;
      if (!r) return;
      const nextW = Math.max(420, r.origW + (ev.clientX - r.startX));
      const nextH = Math.max(320, r.origH + (ev.clientY - r.startY));
      updateFloatingWindowBounds(win.cardKey, { width: nextW, height: nextH });
    };
    const cleanup = () => {
      resizeRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', cleanup);
      if (activePointerCleanupRef.current === cleanup) {
        activePointerCleanupRef.current = null;
      }
    };
    activePointerCleanupRef.current = cleanup;
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', cleanup);
  };

  const isExpanded = win.isFullScreen || win.isMaximized;

  return (
    <div
      role='dialog'
      aria-label={title}
      data-testid={`floating-popout-window-${win.cardKey}`}
      data-fullscreen={win.isFullScreen ? 'true' : 'false'}
      data-maximized={win.isMaximized ? 'true' : 'false'}
      className={classNames(styles.floatingWindow, isExpanded && styles.floatingWindowFullscreen)}
      style={{
        left: isExpanded ? undefined : win.bounds.x,
        top: isExpanded ? undefined : win.bounds.y,
        width: isExpanded ? undefined : win.bounds.width,
        height: isExpanded ? undefined : win.bounds.height,
        zIndex: (win.isAlwaysOnTop ? 500 : 0) + win.zIndex,
      }}
      onMouseDown={() => {
        if (!win.isFocused) {
          void performOrgCardWindowAction(win.cardKey, 'focus');
        }
      }}
    >
      <div className={styles.floatingHeader} onMouseDown={handleHeaderMouseDown}>
        <div className='flex items-center gap-8px min-w-0'>
          <span className='text-13px font-semibold text-t-primary truncate'>{title}</span>
          <Tag size='small' bordered={false} color='arcoblue' className='shrink-0'>
            {t('org.popout.popoutBadge', { defaultValue: 'Pop-out' })}
          </Tag>
          {win.isAlwaysOnTop && (
            <Tag size='small' bordered={false} color='orangered'>
              {t('org.popout.pinnedBadge', { defaultValue: 'Pinned' })}
            </Tag>
          )}
          {win.isFullScreen && (
            <Tag size='small' bordered={false} color='green'>
              {t('org.popout.fullscreenBadge', { defaultValue: 'Full Screen' })}
            </Tag>
          )}
        </div>

        <div className='flex items-center gap-4px shrink-0'>
          <Tooltip
            content={
              win.isAlwaysOnTop
                ? t('org.popout.unpinOnTop', { defaultValue: 'Unpin from top' })
                : t('org.popout.pinOnTop', { defaultValue: 'Pin always on top' })
            }
          >
            <Button
              type={win.isAlwaysOnTop ? 'primary' : 'text'}
              size='mini'
              data-testid={`floating-btn-pin-${win.cardKey}`}
              aria-label={
                win.isAlwaysOnTop
                  ? t('org.popout.unpinOnTop', { defaultValue: 'Unpin from top' })
                  : t('org.popout.pinOnTop', { defaultValue: 'Pin always on top' })
              }
              icon={<Pushpin size={13} />}
              onClick={() => void performOrgCardWindowAction(win.cardKey, 'toggle_always_on_top')}
            />
          </Tooltip>

          <Tooltip content={t('org.popout.dockBack', { defaultValue: 'Dock back to main window' })}>
            <Button
              type='text'
              size='mini'
              data-testid={`floating-btn-dock-${win.cardKey}`}
              aria-label={t('org.popout.dockBack', { defaultValue: 'Dock back to main window' })}
              icon={<Return size={13} />}
              onClick={() => void performOrgCardWindowAction(win.cardKey, 'dock_to_main')}
            >
              <span className='text-11px'>{t('common.historyBack', { defaultValue: 'Back' })}</span>
            </Button>
          </Tooltip>

          <Tooltip content={t('org.popout.minimize', { defaultValue: 'Minimize' })}>
            <Button
              type='text'
              size='mini'
              data-testid={`floating-btn-minimize-${win.cardKey}`}
              aria-label={t('org.popout.minimize', { defaultValue: 'Minimize' })}
              icon={<Minus size={13} />}
              onClick={() => void performOrgCardWindowAction(win.cardKey, 'minimize')}
            />
          </Tooltip>

          <Tooltip
            content={
              win.isMaximized
                ? t('org.popout.restore', { defaultValue: 'Restore' })
                : t('org.popout.maximize', { defaultValue: 'Maximize' })
            }
          >
            <Button
              type='text'
              size='mini'
              data-testid={`floating-btn-maximize-${win.cardKey}`}
              aria-label={
                win.isMaximized
                  ? t('org.popout.restore', { defaultValue: 'Restore' })
                  : t('org.popout.maximize', { defaultValue: 'Maximize' })
              }
              icon={win.isMaximized ? <OffScreenOne size={13} /> : <FullScreenOne size={13} />}
              onClick={() => void performOrgCardWindowAction(win.cardKey, win.isMaximized ? 'restore' : 'maximize')}
            />
          </Tooltip>

          <Tooltip
            content={
              win.isFullScreen
                ? t('org.popout.exitFullscreen', { defaultValue: 'Exit Full Screen' })
                : t('org.popout.fullscreen', { defaultValue: 'Full Screen' })
            }
          >
            <Button
              type={win.isFullScreen ? 'primary' : 'text'}
              size='mini'
              data-testid={`floating-btn-fullscreen-${win.cardKey}`}
              aria-label={
                win.isFullScreen
                  ? t('org.popout.exitFullscreen', { defaultValue: 'Exit Full Screen' })
                  : t('org.popout.fullscreen', { defaultValue: 'Full Screen' })
              }
              icon={win.isFullScreen ? <OffScreen size={13} /> : <FullScreen size={13} />}
              onClick={() => void performOrgCardWindowAction(win.cardKey, 'toggle_fullscreen')}
            />
          </Tooltip>

          <Tooltip content={t('org.popout.close', { defaultValue: 'Close window' })}>
            <Button
              type='text'
              size='mini'
              status='danger'
              data-testid={`floating-btn-close-${win.cardKey}`}
              aria-label={t('org.popout.close', { defaultValue: 'Close window' })}
              icon={<Close size={13} />}
              onClick={() => void performOrgCardWindowAction(win.cardKey, 'close')}
            />
          </Tooltip>
        </div>
      </div>

      <div className={styles.floatingBody}>
        <PopoutCardProvider active>
          <Suspense
            fallback={
              <div className='flex items-center justify-center flex-1 p-24px gap-8px text-t-secondary text-xs'>
                <Spin size={18} />
                <span>{t('org.popout.loadingCard', { defaultValue: 'Loading card...' })}</span>
              </div>
            }
          >
            {renderFloatingCardContent(win)}
          </Suspense>
        </PopoutCardProvider>
      </div>

      {!isExpanded && <div className={styles.resizeHandle} onMouseDown={handleResizeMouseDown} aria-hidden='true' />}
    </div>
  );
};

/**
 * WebUI / non-Electron fallback host for floating card windows.
 * Renders resizable/draggable popup overlays so users keep working in the background view.
 */
export const FloatingCardPopoutHost: React.FC = () => {
  const allWindows = useOrgCardPopoutWindows();
  const visibleFloating = allWindows.filter((w) => w.source === 'floating' && !w.isMinimized);

  if (visibleFloating.length === 0) return null;

  return (
    <div className={styles.floatingOverlayRoot} data-testid='floating-card-popout-host'>
      {visibleFloating.map((win) => (
        <FloatingCardWindowItem key={win.cardKey} win={win} />
      ))}
    </div>
  );
};
