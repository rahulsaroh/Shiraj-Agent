/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Alert, Button, Dropdown, Menu, Tag, Tooltip } from '@arco-design/web-react';
import {
  ArrowDown,
  ArrowUp,
  Drag,
  EfferentThree,
  FullScreen,
  MessageOne,
  More,
  PreviewClose,
  Right,
  Down,
  Column,
} from '@icon-park/react';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import type { LifeWidgetDensity, LifeWidgetId, LifeWidgetSpan } from '@/common/lifeos/lifeLayoutRules';
import { CardSizeProvider, computeCardCssVars, useMeasuredCardSize } from '../../charts/cardSizeContext';
import styles from './LifeEcosystem.module.css';

type WidgetErrorBoundaryProps = {
  widgetTitle: string;
  retryLabel: string;
  fallbackMessage: string;
  children: React.ReactNode;
};

type WidgetErrorBoundaryState = {
  hasError: boolean;
  message: string;
};

class WidgetErrorBoundary extends React.Component<WidgetErrorBoundaryProps, WidgetErrorBoundaryState> {
  constructor(props: WidgetErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): WidgetErrorBoundaryState {
    return { hasError: true, message: error?.message || '' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className='p-12px' data-testid='life-widget-error-boundary'>
          <Alert
            type='error'
            title={this.props.widgetTitle}
            content={this.state.message || this.props.fallbackMessage}
            action={
              <Button size='mini' type='primary' onClick={() => this.setState({ hasError: false, message: '' })}>
                {this.props.retryLabel}
              </Button>
            }
          />
        </div>
      );
    }
    return this.props.children;
  }
}

export type LifeWidgetFrameProps = {
  id: LifeWidgetId;
  title: string;
  icon: React.ReactNode;
  statusTag?: { label: string; color?: string };
  span: LifeWidgetSpan;
  /** Effective 12-column span (3–12) used for CSS Grid placement. */
  colSpan?: number;
  /** Optional explicit body height in px. */
  heightPx?: number;
  density: LifeWidgetDensity;
  isFirst: boolean;
  isLast: boolean;
  highlighted: boolean;
  dragging?: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onToggleSpan: () => void;
  onResize?: (next: { colSpan?: number | null; heightPx?: number | null }) => void;
  onChangeDensity: (density: LifeWidgetDensity) => void;
  onHide: () => void;
  onAskInChat: () => void;
  onExpandDrilldown: () => void;
  onPopOut?: () => void;
  onDragStart?: (id: LifeWidgetId) => void;
  onDragOver?: (id: LifeWidgetId, e: React.DragEvent) => void;
  onDrop?: (targetId: LifeWidgetId) => void;
  onDragEnd?: () => void;
  children: React.ReactNode;
};

export const LifeWidgetFrame: React.FC<LifeWidgetFrameProps> = ({
  id,
  title,
  icon,
  statusTag,
  span,
  colSpan,
  heightPx,
  density,
  isFirst,
  isLast,
  highlighted,
  dragging = false,
  onMoveUp,
  onMoveDown,
  onToggleSpan,
  onResize,
  onChangeDensity,
  onHide,
  onAskInChat,
  onExpandDrilldown,
  onPopOut,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  children,
}) => {
  const { t } = useTranslation();
  const isCollapsed = density === 'collapsed';
  const sectionRef = useRef<HTMLElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const bodyInnerRef = useRef<HTMLDivElement | null>(null);
  const [liveColSpan, setLiveColSpan] = useState<number | null>(null);
  const [liveHeightPx, setLiveHeightPx] = useState<number | null>(null);
  const [resizingMode, setResizingMode] = useState<'width' | 'height' | 'both' | null>(null);

  const resolvedColSpan = liveColSpan ?? colSpan ?? (span === 'full' ? 12 : 6);
  const resolvedHeightPx = liveHeightPx ?? heightPx;
  const effectiveSpan: LifeWidgetSpan = resolvedColSpan >= 9 ? 'full' : 'half';
  const isHeightConstrained = !isCollapsed && resolvedHeightPx != null;

  const widgetCardSize = useMeasuredCardSize(bodyRef, {
    isHeightConstrained,
    baseScale: density === 'compact' ? 0.88 : 1,
    hintHeightPx: resolvedHeightPx,
    innerRef: bodyInnerRef,
  });

  const bodyStyle = useMemo<React.CSSProperties>(() => {
    const vars = computeCardCssVars(widgetCardSize);
    if (resolvedHeightPx != null) {
      return { ...vars, height: resolvedHeightPx, maxHeight: resolvedHeightPx };
    }
    return vars;
  }, [widgetCardSize, resolvedHeightPx]);

  const startResize = useCallback(
    (mode: 'width' | 'height' | 'both', e: React.MouseEvent) => {
      if (!onResize) return;
      e.preventDefault();
      e.stopPropagation();

      const sectionEl = sectionRef.current;
      const gridEl = sectionEl?.parentElement;
      const bodyEl = bodyRef.current;
      const startX = e.clientX;
      const startY = e.clientY;
      const startCols = colSpan ?? (span === 'full' ? 12 : 6);
      const startHeight = heightPx ?? bodyEl?.getBoundingClientRect().height ?? 360;
      const gridWidth = Math.max(320, gridEl?.getBoundingClientRect().width ?? 960);
      const colWidth = gridWidth / 12;

      let latestCols = startCols;
      let latestHeight = Math.round(startHeight);

      setResizingMode(mode);

      const handleMouseMove = (moveEvent: MouseEvent) => {
        if (mode === 'width' || mode === 'both') {
          const deltaX = moveEvent.clientX - startX;
          const nextCols = Math.max(3, Math.min(12, Math.round(startCols + deltaX / colWidth)));
          latestCols = nextCols;
          setLiveColSpan(nextCols);
        }
        if (mode === 'height' || mode === 'both') {
          const deltaY = moveEvent.clientY - startY;
          const nextHeight = Math.max(220, Math.min(1400, Math.round(startHeight + deltaY)));
          latestHeight = nextHeight;
          setLiveHeightPx(nextHeight);
        }
      };

      const handleMouseUp = () => {
        window.removeEventListener('mousemove', handleMouseMove);
        window.removeEventListener('mouseup', handleMouseUp);
        setResizingMode(null);
        setLiveColSpan(null);
        setLiveHeightPx(null);
        const payload: { colSpan?: number; heightPx?: number } = {};
        if (mode === 'width' || mode === 'both') payload.colSpan = latestCols;
        if (mode === 'height' || mode === 'both') payload.heightPx = latestHeight;
        onResize(payload);
      };

      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
    },
    [colSpan, heightPx, onResize, span]
  );

  const cellStyle = {
    '--widget-col-span': String(resolvedColSpan),
  } as React.CSSProperties;

  return (
    <section
      ref={sectionRef}
      id={`life-widget-${id}`}
      data-testid={`life-widget-${id}`}
      data-widget-span={effectiveSpan}
      data-widget-col-span={resolvedColSpan}
      data-widget-density={density}
      aria-label={title}
      style={cellStyle}
      draggable={!resizingMode}
      onDragStart={(e) => {
        if (resizingMode) {
          e.preventDefault();
          return;
        }
        onDragStart?.(id);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        onDragOver?.(id, e);
      }}
      onDrop={(e) => {
        e.preventDefault();
        onDrop?.(id);
      }}
      onDragEnd={() => onDragEnd?.()}
      className={classNames(
        styles.widgetCell,
        effectiveSpan === 'full' ? styles.widgetCellFull : styles.widgetCellHalf
      )}
    >
      <div
        className={classNames(
          styles.widgetCard,
          highlighted && styles.widgetHighlighted,
          dragging && styles.widgetDragging,
          resizingMode && styles.widgetResizing
        )}
      >
        <div className={styles.widgetHeader}>
          <div className='flex items-center gap-6px min-w-0 flex-1'>
            <span
              className={styles.dragHandle}
              title={t('ecosystem.lifeCard.dragToReorder', { defaultValue: 'Drag to reorder' })}
            >
              <Drag size={13} />
            </span>
            <Button
              type='text'
              size='mini'
              className='!p-0 !size-20px shrink-0'
              aria-label={
                isCollapsed
                  ? t('ecosystem.lifeCard.expandWidget', { defaultValue: 'Expand widget' })
                  : t('ecosystem.lifeCard.collapseWidget', { defaultValue: 'Collapse widget' })
              }
              icon={isCollapsed ? <Right size={12} /> : <Down size={12} />}
              onClick={() => onChangeDensity(isCollapsed ? 'expanded' : 'collapsed')}
            />
            <span className='text-primary shrink-0 inline-flex items-center'>{icon}</span>
            <h3 className='m-0 text-13px font-semibold text-t-primary truncate' title={title}>
              {title}
            </h3>
            {statusTag && (
              <Tag size='small' bordered={false} color={statusTag.color} className='shrink-0 !text-[10px]'>
                {statusTag.label}
              </Tag>
            )}
          </div>

          <div className='flex items-center gap-2px shrink-0'>
            <Tooltip
              content={t('ecosystem.lifeCard.askInChat', { defaultValue: 'Discuss or organize in docked chat' })}
            >
              <Button
                type='text'
                size='mini'
                data-testid={`life-widget-ask-${id}`}
                aria-label={t('ecosystem.lifeCard.askInChat', { defaultValue: 'Ask in chat' })}
                icon={<MessageOne size={13} />}
                onClick={onAskInChat}
              />
            </Tooltip>

            <Tooltip
              content={
                span === 'full'
                  ? t('ecosystem.lifeCard.setHalfWidth', { defaultValue: 'Switch to half width' })
                  : t('ecosystem.lifeCard.setFullWidth', { defaultValue: 'Switch to full width' })
              }
            >
              <Button
                type='text'
                size='mini'
                data-testid={`life-widget-span-${id}`}
                aria-label={
                  span === 'full'
                    ? t('ecosystem.lifeCard.setHalfWidth', { defaultValue: 'Half width' })
                    : t('ecosystem.lifeCard.setFullWidth', { defaultValue: 'Full width' })
                }
                icon={<Column size={13} />}
                onClick={onToggleSpan}
              />
            </Tooltip>

            {onPopOut && (
              <Tooltip content={t('org.popout.popOutCard', { defaultValue: 'Open in pop-out window' })}>
                <Button
                  type='text'
                  size='mini'
                  data-testid={`life-widget-popout-${id}`}
                  aria-label={t('org.popout.popOutCard', { defaultValue: 'Open in pop-out window' })}
                  icon={<EfferentThree size={13} />}
                  onClick={onPopOut}
                />
              </Tooltip>
            )}

            <Tooltip content={t('ecosystem.lifeCard.openDrilldown', { defaultValue: 'Expand full view in drawer' })}>
              <Button
                type='text'
                size='mini'
                data-testid={`life-widget-expand-${id}`}
                aria-label={t('ecosystem.lifeCard.openDrilldown', { defaultValue: 'Expand full view' })}
                icon={<FullScreen size={13} />}
                onClick={onExpandDrilldown}
              />
            </Tooltip>

            <Dropdown
              trigger='click'
              position='br'
              droplist={
                <Menu
                  onClickMenuItem={(key) => {
                    if (key === 'up') onMoveUp();
                    else if (key === 'down') onMoveDown();
                    else if (key === 'compact') onChangeDensity('compact');
                    else if (key === 'expanded') onChangeDensity('expanded');
                    else if (key === 'collapsed') onChangeDensity('collapsed');
                    else if (key === 'width_4') onResize?.({ colSpan: 4 });
                    else if (key === 'width_6') onResize?.({ colSpan: 6 });
                    else if (key === 'width_8') onResize?.({ colSpan: 8 });
                    else if (key === 'width_12') onResize?.({ colSpan: 12 });
                    else if (key === 'reset_size') onResize?.({ colSpan: null, heightPx: null });
                    else if (key === 'hide') onHide();
                  }}
                >
                  <Menu.Item key='up' disabled={isFirst}>
                    <span className='inline-flex items-center gap-6px'>
                      <ArrowUp size={12} />
                      {t('ecosystem.lifeCard.moveUp', { defaultValue: 'Move up' })}
                    </span>
                  </Menu.Item>
                  <Menu.Item key='down' disabled={isLast}>
                    <span className='inline-flex items-center gap-6px'>
                      <ArrowDown size={12} />
                      {t('ecosystem.lifeCard.moveDown', { defaultValue: 'Move down' })}
                    </span>
                  </Menu.Item>
                  <Menu.Item key='compact'>
                    {t('ecosystem.lifeCard.densityCompact', { defaultValue: 'Compact view' })}
                  </Menu.Item>
                  <Menu.Item key='expanded'>
                    {t('ecosystem.lifeCard.densityExpanded', { defaultValue: 'Expanded view' })}
                  </Menu.Item>
                  <Menu.Item key='collapsed'>
                    {t('ecosystem.lifeCard.densityCollapsed', { defaultValue: 'Collapse body' })}
                  </Menu.Item>
                  {onResize && (
                    <>
                      <Menu.Item key='width_4'>
                        {t('ecosystem.lifeCard.widthThird', { defaultValue: 'Width: 1/3 (4 cols)' })}
                      </Menu.Item>
                      <Menu.Item key='width_6'>
                        {t('ecosystem.lifeCard.widthHalf', { defaultValue: 'Width: 1/2 (6 cols)' })}
                      </Menu.Item>
                      <Menu.Item key='width_8'>
                        {t('ecosystem.lifeCard.widthTwoThirds', { defaultValue: 'Width: 2/3 (8 cols)' })}
                      </Menu.Item>
                      <Menu.Item key='width_12'>
                        {t('ecosystem.lifeCard.widthFull', { defaultValue: 'Width: Full canvas (12 cols)' })}
                      </Menu.Item>
                      <Menu.Item key='reset_size'>
                        {t('ecosystem.lifeCard.resetWidgetSize', { defaultValue: 'Reset widget size' })}
                      </Menu.Item>
                    </>
                  )}
                  <Menu.Item key='hide'>
                    <span className='inline-flex items-center gap-6px text-danger'>
                      <PreviewClose size={12} />
                      {t('ecosystem.lifeCard.hideWidget', { defaultValue: 'Hide widget' })}
                    </span>
                  </Menu.Item>
                </Menu>
              }
            >
              <Button
                type='text'
                size='mini'
                data-testid={`life-widget-menu-${id}`}
                aria-label={t('ecosystem.lifeCard.widgetOptions', { defaultValue: 'Widget options' })}
                icon={<More size={13} />}
              />
            </Dropdown>
          </div>
        </div>

        {!isCollapsed && (
          <div
            ref={bodyRef}
            data-widget-card-scale={widgetCardSize.scale}
            data-widget-card-tier={widgetCardSize.tier}
            className={classNames(
              density === 'compact' ? styles.widgetBodyCompact : styles.widgetBodyExpanded,
              resolvedHeightPx != null && styles.widgetBodyCustomHeight
            )}
            style={bodyStyle}
          >
            <CardSizeProvider value={widgetCardSize}>
              <div ref={bodyInnerRef} className={styles.widgetBodyInner}>
                <WidgetErrorBoundary
                  widgetTitle={title}
                  retryLabel={t('common.retry', { defaultValue: 'Retry' })}
                  fallbackMessage={t('common.unknownError', { defaultValue: 'Unexpected widget error' })}
                >
                  {children}
                </WidgetErrorBoundary>
              </div>
            </CardSizeProvider>
          </div>
        )}

        {onResize && !isCollapsed && (
          <>
            <div
              role='separator'
              aria-orientation='vertical'
              aria-label={t('ecosystem.lifeCard.resizeWidth', { defaultValue: 'Drag to resize widget width' })}
              data-testid={`life-widget-resize-width-${id}`}
              className={styles.resizeHandleRight}
              title={t('ecosystem.lifeCard.resizeWidthHint', {
                defaultValue: 'Drag to resize width · Double-click to toggle full width',
              })}
              onMouseDown={(e) => startResize('width', e)}
              onDoubleClick={(e) => {
                e.stopPropagation();
                onToggleSpan();
              }}
            />
            <div
              role='separator'
              aria-orientation='horizontal'
              aria-label={t('ecosystem.lifeCard.resizeHeight', { defaultValue: 'Drag to resize widget height' })}
              data-testid={`life-widget-resize-height-${id}`}
              className={styles.resizeHandleBottom}
              title={t('ecosystem.lifeCard.resizeHeightHint', {
                defaultValue: 'Drag to resize height · Double-click for auto height',
              })}
              onMouseDown={(e) => startResize('height', e)}
              onDoubleClick={(e) => {
                e.stopPropagation();
                onResize({ heightPx: null });
              }}
            />
            <div
              role='presentation'
              data-testid={`life-widget-resize-corner-${id}`}
              className={styles.resizeHandleCorner}
              title={t('ecosystem.lifeCard.resizeCornerHint', {
                defaultValue: 'Drag corner to resize width & height · Double-click to reset size',
              })}
              onMouseDown={(e) => startResize('both', e)}
              onDoubleClick={(e) => {
                e.stopPropagation();
                onResize({ colSpan: null, heightPx: null });
              }}
            />
          </>
        )}

        {resizingMode && (
          <div className={styles.resizeBadge} data-testid={`life-widget-resize-badge-${id}`}>
            {resolvedColSpan === 12 ? 'Full (12/12)' : `${resolvedColSpan}/12 cols`}
            {resolvedHeightPx != null ? ` · ${resolvedHeightPx}px` : ''}
          </div>
        )}
      </div>
    </section>
  );
};
