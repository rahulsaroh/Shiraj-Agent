/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, Empty, Tooltip } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import type { PolarBalanceWheelResult } from '@/common/ecosystem';
import { useCardSize } from './cardSizeContext';
import { ECOSYSTEM_PALETTE_VARS, PILLAR_SERIES_VARS } from './echartsSetup';

export type PolarBalanceWheelProps = {
  wheel: PolarBalanceWheelResult;
  size?: number;
  selectedPillarId?: string | null;
  onSelectPillar?: (pillarId: string) => void;
};

function polarPoint(cx: number, cy: number, r: number, angleDeg: number): { x: number; y: number } {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function wedgePath(cx: number, cy: number, r: number, startAngle: number, endAngle: number): string {
  const p1 = polarPoint(cx, cy, r, startAngle);
  const p2 = polarPoint(cx, cy, r, endAngle);
  const largeArc = endAngle - startAngle > 180 ? 1 : 0;
  return `M ${cx} ${cy} L ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} A ${r.toFixed(2)} ${r.toFixed(2)} 0 ${largeArc} 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)} Z`;
}

export const PolarBalanceWheel: React.FC<PolarBalanceWheelProps> = ({
  wheel,
  size = 248,
  selectedPillarId = null,
  onSelectPillar,
}) => {
  const { t } = useTranslation();
  const cardSize = useCardSize();
  const renderSize = Math.round(Math.max(140, Math.min(340, size * cardSize.scale)));

  if (wheel.slices.length === 0) {
    return (
      <Empty
        description={t('ecosystem.charts.noPillars', {
          defaultValue: 'No life or business pillars available yet.',
        })}
      />
    );
  }

  const cx = size / 2;
  const cy = size / 2;
  const viewBoxPad = 24;
  const maxR = size / 2 - 30;
  const innerR = 26;

  const scaleR = (score: number): number => innerR + (Math.max(0, Math.min(100, score)) / 100) * (maxR - innerR);

  // Dotted previous-period baseline polygon connecting each slice midpoint
  const baselinePoints = wheel.slices
    .map((slice) => {
      const midAngle = (slice.startAngleDeg + slice.endAngleDeg) / 2;
      const pt = polarPoint(cx, cy, scaleR(slice.previousScore), midAngle);
      return `${pt.x.toFixed(2)},${pt.y.toFixed(2)}`;
    })
    .join(' ');

  const deltaPrefix = wheel.averageDelta > 0 ? '+' : '';
  const ariaLabel = t('ecosystem.charts.balanceWheelAria', {
    defaultValue: `Life and business balance wheel average score ${wheel.averageScore} out of 100`,
    score: wheel.averageScore,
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
        {/* Concentric reference rings (25 / 50 / 75 / 100) */}
        {[25, 50, 75, 100].map((pct) => (
          <circle
            key={pct}
            cx={cx}
            cy={cy}
            r={scaleR(pct)}
            fill='none'
            stroke={ECOSYSTEM_PALETTE_VARS.border}
            strokeWidth={1}
            opacity={0.45}
          />
        ))}

        {/* Live-reactive pillar wedges */}
        {wheel.slices.map((slice, idx) => {
          const fillToken = slice.colorToken || PILLAR_SERIES_VARS[idx % PILLAR_SERIES_VARS.length];
          const isSelected = selectedPillarId === slice.id;
          const r = scaleR(slice.currentScore);
          const midAngle = (slice.startAngleDeg + slice.endAngleDeg) / 2;
          const labelPt = polarPoint(cx, cy, maxR + 16, midAngle);
          const sign = slice.delta > 0 ? '+' : '';
          const tip = `${slice.label}: ${slice.currentScore}/100 (prev ${slice.previousScore}, ${sign}${slice.delta})`;

          return (
            <g key={slice.id}>
              <Tooltip content={tip}>
                <path
                  d={wedgePath(cx, cy, r, slice.startAngleDeg + 1, slice.endAngleDeg - 1)}
                  fill={fillToken}
                  fillOpacity={selectedPillarId && !isSelected ? 0.25 : 0.72}
                  stroke={ECOSYSTEM_PALETTE_VARS.bgBase}
                  strokeWidth={isSelected ? 2.5 : 1.5}
                  className='cursor-pointer transition-opacity duration-150'
                  onClick={() => onSelectPillar?.(slice.id)}
                />
              </Tooltip>
              <text
                x={labelPt.x}
                y={labelPt.y}
                textAnchor='middle'
                dominantBaseline='middle'
                fill={ECOSYSTEM_PALETTE_VARS.textSecondary}
                fontSize={10}
              >
                {slice.label}
              </text>
            </g>
          );
        })}

        {/* Dotted previous-period baseline contour */}
        <polygon
          points={baselinePoints}
          fill='none'
          stroke={ECOSYSTEM_PALETTE_VARS.textPrimary}
          strokeWidth={1.75}
          strokeDasharray='4 3'
          opacity={0.75}
          pointerEvents='none'
        />

        {/* Center score badge */}
        <circle
          cx={cx}
          cy={cy}
          r={innerR}
          fill={ECOSYSTEM_PALETTE_VARS.bgSurface}
          stroke={ECOSYSTEM_PALETTE_VARS.border}
          strokeWidth={1}
        />
        <text
          x={cx}
          y={cy - 3}
          textAnchor='middle'
          fill={ECOSYSTEM_PALETTE_VARS.textPrimary}
          fontSize={15}
          fontWeight={700}
        >
          {wheel.averageScore}
        </text>
        <text
          x={cx}
          y={cy + 11}
          textAnchor='middle'
          fill={wheel.averageDelta >= 0 ? ECOSYSTEM_PALETTE_VARS.success : ECOSYSTEM_PALETTE_VARS.warning}
          fontSize={10}
        >
          {deltaPrefix}
          {wheel.averageDelta}
        </text>
      </svg>

      {/* Accessible interactive pillar selector pills */}
      <div className='flex flex-wrap justify-center gap-1'>
        {wheel.slices.map((slice) => (
          <Button
            key={slice.id}
            size='mini'
            type={selectedPillarId === slice.id ? 'primary' : 'secondary'}
            onClick={() => onSelectPillar?.(slice.id)}
          >
            {slice.label} · {slice.currentScore}
          </Button>
        ))}
      </div>
    </div>
  );
};
