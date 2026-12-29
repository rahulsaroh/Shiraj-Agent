/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, Card, Tooltip } from '@arco-design/web-react';
import { Drag } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { ConnectorHealthStatus } from '@/common/ecosystem/types';
import { useCardSize } from './cardSizeContext';
import { ECOSYSTEM_PALETTE_VARS } from './echartsSetup';

export type MetricTimeframe = '7d' | '30d' | '90d' | '2027';

export type ProvenanceStatus = ConnectorHealthStatus | 'queued';

export type MetricProvenance = {
  sourceLabel: string;
  status: ProvenanceStatus;
  freshnessLabel?: string;
  queuedCount?: number;
};

export type MetricCardShellProps = {
  title: string;
  icon?: React.ReactNode;
  verdict?: string;
  verdictTone?: 'calm' | 'action_needed' | 'alert';
  timeframe?: MetricTimeframe;
  onCycleTimeframe?: (next: MetricTimeframe) => void;
  provenance?: MetricProvenance;
  draggableHandleProps?: Record<string, unknown>;
  headerExtra?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
};

const TIMEFRAME_ORDER: MetricTimeframe[] = ['7d', '30d', '90d', '2027'];

function nextTimeframe(current: MetricTimeframe): MetricTimeframe {
  const idx = TIMEFRAME_ORDER.indexOf(current);
  return TIMEFRAME_ORDER[(idx + 1) % TIMEFRAME_ORDER.length];
}

function provenanceDotColor(status: ProvenanceStatus): string {
  switch (status) {
    case 'live':
      return ECOSYSTEM_PALETTE_VARS.success;
    case 'cached_stale':
    case 'queued':
      return ECOSYSTEM_PALETTE_VARS.warning;
    case 'auth_required':
    case 'degraded':
      return ECOSYSTEM_PALETTE_VARS.danger;
    default:
      return ECOSYSTEM_PALETTE_VARS.textTertiary;
  }
}

export const MetricCardShell: React.FC<MetricCardShellProps> = ({
  title,
  icon,
  verdict,
  verdictTone = 'calm',
  timeframe,
  onCycleTimeframe,
  provenance,
  draggableHandleProps,
  headerExtra,
  children,
  className,
}) => {
  const { t } = useTranslation();
  const cardSize = useCardSize();
  const isCompact = cardSize.tier === 'xs';

  const statusText = (status: ProvenanceStatus): string => {
    switch (status) {
      case 'live':
        return t('ecosystem.provenance.live', { defaultValue: 'Live' });
      case 'cached_stale':
        return t('ecosystem.provenance.stale', { defaultValue: 'Stale' });
      case 'queued':
        return t('ecosystem.provenance.queued', { defaultValue: 'Queued' });
      case 'auth_required':
        return t('ecosystem.provenance.authRequired', { defaultValue: 'Re-auth needed' });
      case 'offline':
        return t('ecosystem.provenance.offline', { defaultValue: 'Offline' });
      case 'degraded':
        return t('ecosystem.provenance.stale', { defaultValue: 'Degraded' });
      default:
        return t('ecosystem.provenance.unconnected', { defaultValue: 'Not Connected' });
    }
  };

  const verdictBorderVar =
    verdictTone === 'alert'
      ? ECOSYSTEM_PALETTE_VARS.danger
      : verdictTone === 'action_needed'
        ? ECOSYSTEM_PALETTE_VARS.warning
        : ECOSYSTEM_PALETTE_VARS.primary;

  return (
    <Card
      bordered
      className={`rounded-xl bg-1 border-b-light w-full h-full min-w-0 min-h-0 overflow-hidden ${className ?? ''}`}
      bodyStyle={{
        padding: 'var(--card-pad-y, 12px) var(--card-pad-x, 14px)',
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--card-gap, 8px)',
        height: '100%',
        minHeight: 0,
        overflow: 'hidden',
        boxSizing: 'border-box',
      }}
    >
      {/* Header Row */}
      <div className='flex items-center justify-between gap-2 shrink-0'>
        <div className='flex items-center gap-1.5 min-w-0'>
          {draggableHandleProps && (
            <Tooltip content={t('ecosystem.charts.dragToReorder', { defaultValue: 'Drag to reorder' })}>
              <span
                {...draggableHandleProps}
                className='cursor-grab text-t-tertiary flex items-center'
                aria-label={t('ecosystem.charts.dragToReorder', { defaultValue: 'Drag to reorder' })}
              >
                <Drag size={Math.round(14 * cardSize.scale)} />
              </span>
            </Tooltip>
          )}
          {icon && <span className='flex items-center text-primary shrink-0'>{icon}</span>}
          <span
            className='font-semibold text-t-primary truncate leading-tight'
            style={{ fontSize: 'var(--card-title-size, 13.5px)' }}
            title={title}
          >
            {title}
          </span>
        </div>

        <div className='flex items-center gap-1.5 shrink-0'>
          {timeframe && onCycleTimeframe && (
            <Tooltip
              content={t('ecosystem.charts.clickToCycle', { defaultValue: 'Click to cycle 7d / 30d / 90d / 2027' })}
            >
              <Button
                type='secondary'
                size='mini'
                aria-label={`Timeframe ${timeframe}`}
                onClick={() => onCycleTimeframe(nextTimeframe(timeframe))}
              >
                {timeframe}
              </Button>
            </Tooltip>
          )}
          {headerExtra}
        </div>
      </div>

      {/* 1-Line AI Narrative Verdict Slot */}
      {verdict && (
        <div
          className='text-t-secondary rounded-md bg-2 shrink-0 truncate'
          style={{
            borderLeft: `3px solid ${verdictBorderVar}`,
            fontSize: 'var(--card-sub-size, 11px)',
            padding: isCompact ? '3px 7px' : '5px 9px',
          }}
          title={verdict}
        >
          {verdict}
        </div>
      )}

      {/* Main Chart / Content Slot */}
      <div className='w-full min-w-0 flex-1 min-h-0 flex flex-col overflow-hidden'>{children}</div>

      {/* Standardized 1-Line Provenance Footer */}
      {provenance && (
        <div
          className='flex items-center justify-between gap-2 border-t border-b-light text-t-tertiary shrink-0'
          style={{
            fontSize: 'var(--card-sub-size, 10.5px)',
            paddingTop: isCompact ? '4px' : '6px',
          }}
        >
          <span className='inline-flex items-center gap-1.5 truncate'>
            <span
              className='inline-block w-2 h-2 rounded-full shrink-0'
              style={{ backgroundColor: provenanceDotColor(provenance.status) }}
              aria-hidden='true'
            />
            <span className='truncate'>
              {provenance.sourceLabel}
              {' · '}
              {provenance.freshnessLabel ??
                (provenance.status === 'queued' && provenance.queuedCount
                  ? `${provenance.queuedCount} queued`
                  : statusText(provenance.status))}
            </span>
          </span>
        </div>
      )}
    </Card>
  );
};
