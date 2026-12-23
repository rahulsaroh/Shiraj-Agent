/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { createContext, useContext, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, Popover } from '@arco-design/web-react';
import { More, Peoples } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import classNames from 'classnames';

const PaneName = createContext<string | undefined>(undefined);
const SetPaneName = createContext<React.Dispatch<React.SetStateAction<string | undefined>> | undefined>(undefined);

/** Show the resolved conversation identity without changing the saved title. */
export function PaneTitle({ fallback, className }: { fallback: string; className: string }) {
  const name = useContext(PaneName);
  if (name)
    return (
      <div className='flex items-center min-w-0 flex-1 gap-8px text-t-primary'>
        <Peoples size={17} className='shrink-0' aria-hidden='true' />
        <span className='truncate text-15px font-600' title={name}>
          {name}
        </span>
      </div>
    );
  return (
    <span className={className} title={fallback}>
      {fallback}
    </span>
  );
}

const PaneTarget = createContext<HTMLDivElement | null | undefined>(undefined);
const PaneRef = createContext<React.RefCallback<HTMLDivElement> | undefined>(undefined);

/** Keep the toolbar in the title bar of its own split pane, including mixed-scope splits. */
export function PaneHeaderProvider({ children }: React.PropsWithChildren) {
  const [name, setName] = useState<string>();
  const [target, setTarget] = useState<HTMLDivElement | null>(null);
  return (
    <PaneTarget.Provider value={target}>
      <PaneRef.Provider value={setTarget}>
        <SetPaneName.Provider value={setName}>
          <PaneName.Provider value={name}>{children}</PaneName.Provider>
        </SetPaneName.Provider>
      </PaneRef.Provider>
    </PaneTarget.Provider>
  );
}

/** Mount point between the pane title and its add/close actions. */
export function PaneActions() {
  return <div ref={useContext(PaneRef)} className='ms-auto shrink-0 empty:hidden' />;
}

/** Resolve the desktop application title slot for a single chat. */
function useAppChatTitleTarget(enabled: boolean) {
  const paneTarget = useContext(PaneTarget);
  const [target, setTarget] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!enabled || paneTarget !== undefined) {
      setTarget(null);
      return;
    }
    const update = () => setTarget(document.getElementById('app-titlebar-org-chat'));
    update();
    const titlebar = document.querySelector('.app-titlebar');
    if (!titlebar) return;
    const observer = new MutationObserver(update);
    observer.observe(titlebar, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [enabled, paneTarget]);
  return enabled && paneTarget === undefined ? target : null;
}

/** Show a project identity in the desktop title bar while retaining its chat title. */
export function AppChatTitle({ children }: React.PropsWithChildren) {
  const target = useAppChatTitleTarget(Boolean(children));
  return target && createPortal(children, target);
}

/** Share the outer title row without moving the chat or its state between panes. */
export function HeaderRow({
  title,
  appTitle,
  moveTitleToAppBar = false,
  children,
}: React.PropsWithChildren<{
  title: React.ReactNode;
  appTitle?: React.ReactNode;
  moveTitleToAppBar?: boolean;
}>) {
  const target = useContext(PaneTarget);
  const appTarget = useAppChatTitleTarget(moveTitleToAppBar);
  if (target !== undefined) return target && createPortal(children, target);
  return (
    <div
      data-testid='unified-team-header-top'
      data-header-row
      className='flex items-center gap-8px h-34px px-8px min-w-0 shrink-0 bg-1'
    >
      {!appTarget && (
        <div className='flex items-center gap-6px min-w-0 flex-1 truncate text-13px font-medium text-t-primary'>
          {title}
        </div>
      )}
      {appTarget && createPortal(appTitle ?? title, appTarget)}
      {children}
    </div>
  );
}

/** Measure the pane, independent of the window size or the width of the actions. */
export function HeaderTools({
  primary,
  pinned,
  children,
  expandAt = 1050,
}: React.PropsWithChildren<{ primary?: React.ReactNode; pinned?: React.ReactNode; expandAt?: number }>) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(Infinity);
  useLayoutEffect(() => {
    const row = ref.current?.closest('[data-header-row]');
    if (!row || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const next = row.clientWidth;
      if (next) setWidth(next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, []);
  const compact = width < 520;
  const actions = (
    <div className='flex items-center flex-wrap gap-4px max-w-300px'>
      {compact && primary}
      {children}
    </div>
  );
  return (
    <div ref={ref} className='flex shrink-0 items-center gap-4px'>
      {!compact && primary}
      {pinned}
      {width >= expandAt ? (
        children
      ) : (
        <Popover unmountOnExit={false} trigger='click' position='br' content={actions}>
          <Button
            type='text'
            size='small'
            aria-label={t('common.more')}
            title={t('common.more')}
            icon={<More size={16} />}
          />
        </Popover>
      )}
    </div>
  );
}

export type UnifiedTeamHeaderProps = {
  title?: React.ReactNode;
  controlsSlot?: React.ReactNode;
  tabsSlot?: React.ReactNode;
  paneTitle?: string;
  appTitle?: React.ReactNode;
  moveTitleToAppBar?: boolean;
  className?: string;
};

/** Share the pane title bar while keeping the member strip directly below it. */
export function UnifiedTeamHeader({
  title,
  controlsSlot,
  tabsSlot,
  paneTitle,
  appTitle,
  moveTitleToAppBar,
  className,
}: UnifiedTeamHeaderProps) {
  const setName = useContext(SetPaneName);
  useLayoutEffect(() => {
    if (!setName || !paneTitle) return;
    setName(paneTitle);
    return () => setName(undefined);
  }, [setName, paneTitle]);
  return (
    <div
      data-testid='unified-team-header'
      className={classNames('flex flex-col shrink-0 w-full min-w-0 bg-1', className)}
    >
      <HeaderRow title={title} appTitle={appTitle} moveTitleToAppBar={moveTitleToAppBar}>
        {controlsSlot}
      </HeaderRow>
      {tabsSlot && (
        <div
          data-testid='unified-team-header-tabs'
          className={classNames(
            'flex items-center box-border min-w-0 border-b border-solid border-[var(--color-border-2)]',
            paneTitle ? 'h-48px bg-fill-1' : 'h-40px'
          )}
        >
          {tabsSlot}
        </div>
      )}
    </div>
  );
}

export default UnifiedTeamHeader;
