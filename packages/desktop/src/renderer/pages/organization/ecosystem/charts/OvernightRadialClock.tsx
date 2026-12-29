/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Empty, Tag, Tooltip } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import type { OvernightClockGeometry, RadialClockArc } from '@/common/ecosystem';
import { useCardSize } from './cardSizeContext';
import { ECOSYSTEM_PALETTE_VARS } from './echartsSetup';

export type OvernightRadialClockProps = {
  geometry: OvernightClockGeometry;
  selectedSegmentId?: string | null;
  onSelectSegment?: (segmentId: string | null) => void;
  size?: number;
};

function polarToCartesian(cx: number, cy: number, radius: number, angleDeg: number): { x: number; y: number } {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + radius * Math.cos(rad),
    y: cy + radius * Math.sin(rad),
  };
}

function describeArc(cx: number, cy: number, radius: number, startAngle: number, endAngle: number): string {
  const safeEnd = Math.min(startAngle + 359.5, Math.max(startAngle + 1, endAngle));
  const start = polarToCartesian(cx, cy, radius, safeEnd);
  const end = polarToCartesian(cx, cy, radius, startAngle);
  const largeArc = safeEnd - startAngle <= 180 ? '0' : '1';
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${radius.toFixed(2)} ${radius.toFixed(2)} 0 ${largeArc} 0 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

function statusStrokeVar(status: RadialClockArc['status']): string {
  switch (status) {
    case 'auto_completed':
      return ECOSYSTEM_PALETTE_VARS.success;
    case 'waiting_approval':
      return ECOSYSTEM_PALETTE_VARS.warning;
    case 'failed':
    case 'alert':
      return ECOSYSTEM_PALETTE_VARS.danger;
    default:
      return ECOSYSTEM_PALETTE_VARS.primary;
  }
}

function formatHourLabel(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export const OvernightRadialClock: React.FC<OvernightRadialClockProps> = ({
  geometry,
  selectedSegmentId = null,
  onSelectSegment,
  size = 240,
}) => {
  const { t } = useTranslation();
  const cardSize = useCardSize();
  const renderSize = Math.round(Math.max(130, Math.min(340, size * cardSize.scale)));

  if (geometry.arcs.length === 0) {
    return (
      <div className='flex flex-col items-center justify-center py-6'>
        <Empty
          description={t('ecosystem.briefing.noOvernightRuns', {
            defaultValue: 'No overnight agent activity recorded in this window.',
          })}
        />
      </div>
    );
  }

  const cx = size / 2;
  const cy = size / 2;
  const viewBoxPad = 18;
  const maxRadius = size / 2 - 22;
  const minRadius = Math.max(46, size * 0.24);
  const ringCount = Math.max(1, geometry.rings.length);
  const ringGap = ringCount > 1 ? (maxRadius - minRadius) / (ringCount - 1) : 0;
  const strokeWidth = Math.max(6, Math.min(12, Math.floor((maxRadius - minRadius) / (ringCount + 1)) || 10));

  const quarterLabels = [0, 0.25, 0.5, 0.75].map((ratio, idx) => {
    const ts = geometry.windowStartMs + ratio * (geometry.windowEndMs - geometry.windowStartMs);
    const pos = polarToCartesian(cx, cy, maxRadius + 14, idx * 90);
    return {
      key: idx,
      label: idx === 0 ? formatHourLabel(geometry.windowStartMs) : formatHourLabel(ts),
      x: pos.x,
      y: pos.y,
    };
  });

  const ariaLabel = t('ecosystem.briefing.radialClockAria', {
    defaultValue: `Overnight agent clock: ${geometry.counts.autoCompleted} automatic, ${geometry.counts.waitingApproval} waiting for approval`,
    autoCount: geometry.counts.autoCompleted,
    waitingCount: geometry.counts.waitingApproval,
  });

  return (
    <div className='flex flex-col items-center justify-center gap-2 w-full flex-1 min-h-0 overflow-hidden'>
      <svg
        width={renderSize}
        height={renderSize}
        viewBox={`${-viewBoxPad} ${-viewBoxPad} ${size + viewBoxPad * 2} ${size + viewBoxPad * 2}`}
        preserveAspectRatio='xMidYMid meet'
        role='img'
        aria-label={ariaLabel}
        style={{ width: renderSize, height: 'auto', maxWidth: '100%', maxHeight: '100%' }}
        className='overflow-visible select-none'
      >
        {/* Clock tick labels */}
        {quarterLabels.map((tick) => (
          <text
            key={tick.key}
            x={tick.x}
            y={tick.y}
            textAnchor='middle'
            dominantBaseline='middle'
            fill={ECOSYSTEM_PALETTE_VARS.textTertiary}
            fontSize={10}
          >
            {tick.label}
          </text>
        ))}

        {/* Concentric department ring tracks */}
        {geometry.rings.map((ring) => {
          const radius = maxRadius - ring.ringIndex * ringGap;
          return (
            <circle
              key={`track-${ring.ringIndex}`}
              cx={cx}
              cy={cy}
              r={radius}
              fill='none'
              stroke={ECOSYSTEM_PALETTE_VARS.bgTrack}
              strokeWidth={strokeWidth}
              opacity={0.7}
            />
          );
        })}

        {/* Active overnight work arcs */}
        {geometry.arcs.map((arc) => {
          const radius = maxRadius - arc.ringIndex * ringGap;
          const isSelected = selectedSegmentId === arc.id;
          const dimmed = Boolean(selectedSegmentId) && !isSelected;
          const tooltipText = `${arc.departmentName} · ${arc.title} (${arc.durationMinutes}m · ${arc.status.replace(/_/g, ' ')})`;

          return (
            <Tooltip key={arc.id} content={tooltipText}>
              <path
                d={describeArc(cx, cy, radius, arc.startAngleDeg, arc.endAngleDeg)}
                fill='none'
                stroke={statusStrokeVar(arc.status)}
                strokeWidth={isSelected ? strokeWidth + 3 : strokeWidth}
                strokeLinecap='round'
                opacity={dimmed ? 0.35 : 1}
                className='cursor-pointer transition-opacity duration-150'
                onClick={() => onSelectSegment?.(isSelected ? null : arc.id)}
              />
            </Tooltip>
          );
        })}

        {/* Center summary readout */}
        <text
          x={cx}
          y={cy - 6}
          textAnchor='middle'
          fill={ECOSYSTEM_PALETTE_VARS.textPrimary}
          fontSize={20}
          fontWeight={700}
        >
          {geometry.counts.autoCompleted}
        </text>
        <text x={cx} y={cy + 12} textAnchor='middle' fill={ECOSYSTEM_PALETTE_VARS.textSecondary} fontSize={11}>
          {t('ecosystem.briefing.autoForYouShort', {
            defaultValue: `auto · ${geometry.counts.waitingApproval} for you`,
            waiting: geometry.counts.waitingApproval,
          })}
        </text>
      </svg>

      {/* Concentric department legend */}
      <div className='flex flex-wrap justify-center gap-1.5'>
        {geometry.rings.map((ring) => (
          <Tag key={`legend-${ring.ringIndex}`} size='small' bordered>
            {ring.departmentName} · {ring.arcCount}
          </Tag>
        ))}
      </div>
    </div>
  );
};
