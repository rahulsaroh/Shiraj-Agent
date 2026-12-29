/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Button, Tooltip } from '@arco-design/web-react';
import { Down, Drag, PreviewClose, Right } from '@icon-park/react';
import classNames from 'classnames';
import { CardSizeProvider, computeCardCssVars, useMeasuredCardSize } from '../charts/cardSizeContext';
import { clampHealthColSpan, clampHealthHeightPx, type HealthCardId } from './lifeHealthCanvasLayout';
import styles from './LifeHealthCanvas.module.css';

export type ResizableHealthCardProps = {
  id: HealthCardId;
  label: string;
  colSpan: number;
  rowSpan?: number;
  minColSpan?: number;
  heightPx?: number;
  collapsed?: boolean;
  dragging?: boolean;
  dropTarget?: boolean;
  onResize: (id: HealthCardId, next: { colSpan?: number; heightPx?: number | null }) => void;
  onToggleCollapse: (id: HealthCardId) => void;
  onHide: (id: HealthCardId) => void;
  onDragStart: (id: HealthCardId) => void;
  onDragOver: (id: HealthCardId) => void;
  onDrop: (targetId: HealthCardId) => void;
  onDragEnd: () => void;
  children: React.ReactNode;
};

const WIDTH_PRESETS: Array<{ label: string; cols: number; title: string }> = [
  { label: '1/3', cols: 4, title: 'One-third width (4/12)' },
  { label: '1/2', cols: 6, title: 'Half width (6/12)' },
  { label: '2/3', cols: 8, title: 'Two-thirds width (8/12)' },
  { label: 'Full', cols: 12, title: 'Full canvas width (12/12)' },
];

export const ResizableHealthCard: React.FC<ResizableHealthCardProps> = ({
  id,
  label,
  colSpan,
  rowSpan = 1,
  minColSpan = 3,
  heightPx,
  collapsed = false,
  dragging = false,
  dropTarget = false,
  onResize,
  onToggleCollapse,
  onHide,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  children,
}) => {
  const cellRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const contentViewportRef = useRef<HTMLDivElement | null>(null);
  const contentInnerRef = useRef<HTMLDivElement | null>(null);
  const [liveCols, setLiveCols] = useState<number | null>(null);
  const [liveHeight, setLiveHeight] = useState<number | null>(null);
  const [resizingMode, setResizingMode] = useState<'width' | 'height' | 'both' | null>(null);

  const activeCols = liveCols ?? colSpan;
  const activeHeight = liveHeight ?? heightPx;
  const effectiveRowSpan = !collapsed && activeHeight == null && activeCols <= 8 ? Math.max(1, rowSpan) : 1;
  const isHeightConstrained = !collapsed && activeHeight != null;
  const contentHeightHint = isHeightConstrained && activeHeight != null ? Math.max(120, activeHeight - 30) : undefined;

  const cardSize = useMeasuredCardSize(contentViewportRef, {
    isHeightConstrained,
    hintHeightPx: contentHeightHint,
    innerRef: contentInnerRef,
  });

  const frameStyle = useMemo<React.CSSProperties>(() => {
    const vars = computeCardCssVars(cardSize);
    if (!collapsed && activeHeight != null) {
      return { ...vars, height: activeHeight };
    }
    return vars;
  }, [cardSize, collapsed, activeHeight]);

  // At medium container widths (580px-1039px), keep narrow 1/3 cards readable at 6 cols (2-up),
  // while honoring half/wide/full spans so cards fill the canvas without collapsing to 1 column.
  const mediumCols = activeCols <= 4 ? 6 : activeCols >= 10 ? 12 : activeCols;

  const startResize = useCallback(
    (mode: 'width' | 'height' | 'both', e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();

      const cellEl = cellRef.current;
      const gridEl = cellEl?.parentElement;
      const frameEl = frameRef.current;
      const startX = e.clientX;
      const startY = e.clientY;
      const startCols = colSpan;
      const startHeight = heightPx ?? frameEl?.getBoundingClientRect().height ?? 320;
      const gridWidth = Math.max(320, gridEl?.getBoundingClientRect().width ?? 960);
      const colWidth = gridWidth / 12;

      let latestCols = startCols;
      let latestHeight = Math.round(startHeight);

      setResizingMode(mode);

      const handleMouseMove = (moveEvent: MouseEvent) => {
        if (mode === 'width' || mode === 'both') {
          const deltaX = moveEvent.clientX - startX;
          latestCols = clampHealthColSpan(startCols + deltaX / colWidth, minColSpan);
          setLiveCols(latestCols);
        }
        if (mode === 'height' || mode === 'both') {
          const deltaY = moveEvent.clientY - startY;
          latestHeight = clampHealthHeightPx(startHeight + deltaY);
          setLiveHeight(latestHeight);
        }
      };

      const handleMouseUp = () => {
        window.removeEventListener('mousemove', handleMouseMove);
        window.removeEventListener('mouseup', handleMouseUp);
        setResizingMode(null);
        setLiveCols(null);
        setLiveHeight(null);
        const update: { colSpan?: number; heightPx?: number } = {};
        if (mode === 'width' || mode === 'both') update.colSpan = latestCols;
        if (mode === 'height' || mode === 'both') update.heightPx = latestHeight;
        onResize(id, update);
      };

      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
    },
    [colSpan, heightPx, id, minColSpan, onResize]
  );

  const cellStyle = {
    '--card-col-span': String(activeCols),
    '--card-col-span-md': String(mediumCols),
    '--card-row-span': String(effectiveRowSpan),
  } as React.CSSProperties;

  return (
    <div
      ref={cellRef}
      data-testid={`health-canvas-card-${id}`}
      data-col-span={activeCols}
      data-row-span={effectiveRowSpan}
      data-height-px={activeHeight ?? 'auto'}
      data-collapsed={collapsed ? 'true' : 'false'}
      data-card-scale={cardSize.scale}
      data-card-tier={cardSize.tier}
      style={cellStyle}
      className={styles.cardCell}
      onDragOver={(e) => {
        e.preventDefault();
        onDragOver(id);
      }}
      onDrop={(e) => {
        e.preventDefault();
        onDrop(id);
      }}
    >
      <div
        ref={frameRef}
        className={classNames(
          styles.cardFrame,
          isHeightConstrained && styles.cardFrameFixedHeight,
          resizingMode && styles.cardFrameResizing,
          dragging && styles.cardFrameDragging,
          dropTarget && styles.cardFrameDropTarget
        )}
        style={frameStyle}
      >
        <div
          className={styles.cardChromeBar}
          draggable={!resizingMode}
          onDragStart={(e) => {
            if (resizingMode) {
              e.preventDefault();
              return;
            }
            e.dataTransfer.effectAllowed = 'move';
            onDragStart(id);
          }}
          onDragEnd={onDragEnd}
        >
          <div className={styles.cardChromeLeft}>
            <span className={styles.dragGrip} title='Drag to reorder card'>
              <Drag size={12} />
            </span>
            <Button
              type='text'
              size='mini'
              className='!p-0 !size-18px shrink-0'
              aria-label={collapsed ? `Expand ${label}` : `Collapse ${label}`}
              icon={collapsed ? <Right size={11} /> : <Down size={11} />}
              onClick={() => onToggleCollapse(id)}
            />
            <span className={styles.cardChromeLabel} title={label}>
              {label}
            </span>
          </div>

          <div className={styles.cardChromeActions}>
            {WIDTH_PRESETS.filter((preset) => preset.cols >= minColSpan).map((preset) => (
              <Tooltip key={preset.cols} content={preset.title}>
                <button
                  type='button'
                  data-testid={`health-card-size-${id}-${preset.cols}`}
                  className={classNames(styles.sizePillBtn, activeCols === preset.cols && styles.sizePillBtnActive)}
                  onClick={(e) => {
                    e.stopPropagation();
                    onResize(id, { colSpan: preset.cols });
                  }}
                >
                  {preset.label}
                </button>
              </Tooltip>
            ))}
            <Tooltip content={`Hide ${label}`}>
              <Button
                type='text'
                size='mini'
                className='!p-0 !size-20px'
                aria-label={`Hide ${label}`}
                data-testid={`health-card-hide-${id}`}
                icon={<PreviewClose size={11} />}
                onClick={(e) => {
                  e.stopPropagation();
                  onHide(id);
                }}
              />
            </Tooltip>
          </div>
        </div>

        {!collapsed && (
          <div ref={contentViewportRef} className={styles.cardContent}>
            <CardSizeProvider value={cardSize}>
              <div ref={contentInnerRef} className={styles.cardContentInner}>
                {children}
              </div>
            </CardSizeProvider>
          </div>
        )}

        {!collapsed && (
          <>
            <div
              role='separator'
              aria-orientation='vertical'
              aria-label={`Resize ${label} width`}
              data-testid={`health-card-resize-width-${id}`}
              className={styles.handleRight}
              title='Drag to resize width · Double-click to toggle half/full'
              onMouseDown={(e) => startResize('width', e)}
              onDoubleClick={(e) => {
                e.stopPropagation();
                onResize(id, { colSpan: activeCols >= 12 ? 6 : 12 });
              }}
            />
            <div
              role='separator'
              aria-orientation='horizontal'
              aria-label={`Resize ${label} height`}
              data-testid={`health-card-resize-height-${id}`}
              className={styles.handleBottom}
              title='Drag to resize height · Double-click for auto height'
              onMouseDown={(e) => startResize('height', e)}
              onDoubleClick={(e) => {
                e.stopPropagation();
                onResize(id, { heightPx: null });
              }}
            />
            <div
              role='presentation'
              data-testid={`health-card-resize-corner-${id}`}
              className={styles.handleCorner}
              title='Drag corner to resize width & height · Double-click to reset height'
              onMouseDown={(e) => startResize('both', e)}
              onDoubleClick={(e) => {
                e.stopPropagation();
                onResize(id, { heightPx: null });
              }}
            />
          </>
        )}

        {resizingMode && (
          <div className={styles.resizePill} data-testid={`health-card-resize-badge-${id}`}>
            {activeCols === 12 ? 'Full (12/12)' : `${activeCols}/12 cols`}
            {activeHeight != null ? ` · ${activeHeight}px` : ''}
          </div>
        )}
      </div>
    </div>
  );
};
