/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Tag } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import type { PaceVelocityGaugeMetrics } from '@/common/ecosystem';
import { ECOSYSTEM_PALETTE_VARS } from './echartsSetup';

export type PaceVelocityGaugeProps =
  | {
      variant?: 'pace';
      metrics: PaceVelocityGaugeMetrics;
      label: string;
      unit?: string;
      size?: number;
    }
  | {
      variant: 'ring';
      score: number;
      label: string;
      subtitle?: string;
      tone?: 'primary' | 'success' | 'warning' | 'danger';
      size?: number;
    };

function polarToXY(cx: number, cy: number, r: number, angleDeg: number): { x: number; y: number } {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function arcPath(cx: number, cy: number, r: number, startAngle: number, endAngle: number): string {
  const clampedEnd = Math.max(startAngle + 0.5, endAngle);
  const start = polarToXY(cx, cy, r, clampedEnd);
  const end = polarToXY(cx, cy, r, startAngle);
  const largeArc = clampedEnd - startAngle > 180 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r.toFixed(2)} ${r.toFixed(2)} 0 ${largeArc} 0 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

export const PaceVelocityGauge: React.FC<PaceVelocityGaugeProps> = (props) => {
  const { t } = useTranslation();

  if (props.variant === 'ring') {
    const size = props.size ?? 128;
    const score = Math.max(0, Math.min(100, Math.round(props.score)));
    const strokeWidth = 10;
    const radius = (size - strokeWidth * 2) / 2;
    const circumference = 2 * Math.PI * radius;
    const offset = circumference - (score / 100) * circumference;
    const toneVar =
      props.tone === 'success'
        ? ECOSYSTEM_PALETTE_VARS.success
        : props.tone === 'warning'
          ? ECOSYSTEM_PALETTE_VARS.warning
          : props.tone === 'danger'
            ? ECOSYSTEM_PALETTE_VARS.danger
            : ECOSYSTEM_PALETTE_VARS.primary;

    return (
      <div className='flex flex-col items-center gap-1.5'>
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          role='img'
          aria-label={`${props.label}: ${score} out of 100`}
        >
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill='none'
            stroke={ECOSYSTEM_PALETTE_VARS.bgTrack}
            strokeWidth={strokeWidth}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill='none'
            stroke={toneVar}
            strokeWidth={strokeWidth}
            strokeLinecap='round'
            strokeDasharray={circumference}
            strokeDashoffset={offset}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
          />
          <text
            x={size / 2}
            y={size / 2 - 2}
            textAnchor='middle'
            fill={ECOSYSTEM_PALETTE_VARS.textPrimary}
            fontSize={22}
            fontWeight={700}
          >
            {score}
          </text>
          <text
            x={size / 2}
            y={size / 2 + 15}
            textAnchor='middle'
            fill={ECOSYSTEM_PALETTE_VARS.textTertiary}
            fontSize={10}
          >
            / 100
          </text>
        </svg>
        <div className='text-xs font-medium text-t-primary text-center'>{props.label}</div>
        {props.subtitle && <div className='text-[11px] text-t-secondary text-center'>{props.subtitle}</div>}
      </div>
    );
  }

  const { metrics, label, unit = '', size = 210 } = props;
  const cx = size / 2;
  const cy = size * 0.56;
  const radius = size * 0.39;
  const startAngle = -110; // spans 220° (-110° -> +110°)
  const endAngle = 110;
  const fillAngle = startAngle + metrics.gaugeFillDeg;
  const markerAngle = startAngle + metrics.paceMarkerDeg;

  const statusColorVar =
    metrics.paceStatus === 'ahead'
      ? ECOSYSTEM_PALETTE_VARS.success
      : metrics.paceStatus === 'behind'
        ? ECOSYSTEM_PALETTE_VARS.warning
        : ECOSYSTEM_PALETTE_VARS.primary;

  const tagColor =
    metrics.paceStatus === 'ahead' ? 'green' : metrics.paceStatus === 'behind' ? 'orangered' : 'arcoblue';
  const markerOuter = polarToXY(cx, cy, radius + 7, markerAngle);
  const markerInner = polarToXY(cx, cy, radius - 7, markerAngle);
  const deltaSign = metrics.aheadBehindDelta >= 0 ? '+' : '';

  return (
    <div className='flex flex-col items-center gap-2'>
      <svg
        width={size}
        height={Math.round(size * 0.72)}
        viewBox={`0 0 ${size} ${Math.round(size * 0.72)}`}
        role='img'
        aria-label={`${label}: ${metrics.percentOfTarget}% of target, ${metrics.paceStatus.replace('_', ' ')}`}
      >
        {/* 220° Track */}
        <path
          d={arcPath(cx, cy, radius, startAngle, endAngle)}
          fill='none'
          stroke={ECOSYSTEM_PALETTE_VARS.bgTrack}
          strokeWidth={12}
          strokeLinecap='round'
        />

        {/* Progress Arc */}
        {metrics.gaugeFillDeg > 0 && (
          <path
            d={arcPath(cx, cy, radius, startAngle, fillAngle)}
            fill='none'
            stroke={statusColorVar}
            strokeWidth={12}
            strokeLinecap='round'
          />
        )}

        {/* Expected-pace marker tick */}
        <line
          x1={markerInner.x}
          y1={markerInner.y}
          x2={markerOuter.x}
          y2={markerOuter.y}
          stroke={ECOSYSTEM_PALETTE_VARS.textPrimary}
          strokeWidth={2.5}
          strokeLinecap='round'
        />

        <text
          x={cx}
          y={cy - 4}
          textAnchor='middle'
          fill={ECOSYSTEM_PALETTE_VARS.textPrimary}
          fontSize={24}
          fontWeight={700}
        >
          {Math.round(metrics.percentOfTarget)}%
        </text>
        <text x={cx} y={cy + 15} textAnchor='middle' fill={ECOSYSTEM_PALETTE_VARS.textSecondary} fontSize={11}>
          {metrics.current} / {metrics.target} {unit}
        </text>
      </svg>

      <div className='flex items-center gap-2'>
        <span className='text-xs font-medium text-t-primary'>{label}</span>
        <Tag size='small' color={tagColor}>
          {metrics.paceStatus === 'ahead'
            ? t('ecosystem.charts.paceAhead', { defaultValue: 'Ahead of pace' })
            : metrics.paceStatus === 'behind'
              ? t('ecosystem.charts.paceBehind', { defaultValue: 'Behind pace' })
              : t('ecosystem.charts.paceOnTrack', { defaultValue: 'On track' })}
        </Tag>
      </div>

      <div className='grid grid-cols-3 gap-2 w-full text-center text-[11px] bg-1 rounded-md p-2 border border-b-light'>
        <div>
          <div className='text-t-tertiary'>{t('ecosystem.charts.vsPace', { defaultValue: 'vs Pace' })}</div>
          <div className='font-semibold text-t-primary'>
            {deltaSign}
            {metrics.aheadBehindDelta}
          </div>
        </div>
        <div>
          <div className='text-t-tertiary'>{t('ecosystem.charts.neededPerDay', { defaultValue: 'Needed/day' })}</div>
          <div className='font-semibold text-t-primary'>{metrics.neededPerDay}</div>
        </div>
        <div>
          <div className='text-t-tertiary'>{t('ecosystem.charts.projected', { defaultValue: 'Projected' })}</div>
          <div className='font-semibold text-t-primary'>{metrics.projectedAtThisPace}</div>
        </div>
      </div>
    </div>
  );
};
