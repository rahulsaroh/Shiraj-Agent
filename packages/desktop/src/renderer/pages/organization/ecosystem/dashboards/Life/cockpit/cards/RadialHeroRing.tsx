/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useId } from 'react';
import { Button } from '@arco-design/web-react';
import { Brain, Briefcase, Lightning, Peoples } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { LifePillarKey, LifePillarSummary } from '@/common/lifeos/lifeCockpitTypes';
import styles from '../Cockpit.module.css';

export type RadialHeroRingProps = {
  pillars: LifePillarSummary;
  onSelectPillar?: (pillar: LifePillarKey) => void;
};

const PILLAR_ICONS: Record<LifePillarKey, React.ReactNode> = {
  body: <Lightning size={12} />,
  mind: <Brain size={12} />,
  work: <Briefcase size={12} />,
  people: <Peoples size={12} />,
};

const PILLAR_POS_CLASS: Record<LifePillarKey, string> = {
  body: styles.pillarTop,
  mind: styles.pillarRight,
  work: styles.pillarBottom,
  people: styles.pillarLeft,
};

function arcPath(cx: number, cy: number, r: number, startDeg: number, endDeg: number): string {
  const rad = (deg: number) => ((deg - 90) * Math.PI) / 180;
  const x1 = cx + r * Math.cos(rad(startDeg));
  const y1 = cy + r * Math.sin(rad(startDeg));
  const x2 = cx + r * Math.cos(rad(endDeg));
  const y2 = cy + r * Math.sin(rad(endDeg));
  const large = endDeg - startDeg > 180 ? 1 : 0;
  return `M ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2}`;
}

/** 4-segment luminous SVG hero ring floating over the volcanic ember peak. */
export const RadialHeroRing: React.FC<RadialHeroRingProps> = ({ pillars, onSelectPillar }) => {
  const { t } = useTranslation();
  const uid = useId();
  const volcanoBodyId = `${uid}-volcano-body`;
  const volcanoLavaId = `${uid}-volcano-lava`;
  const glowFilterId = `${uid}-ember-glow`;
  const radius = 84;
  const cx = 112;
  const cy = 112;
  const segmentDefs: Array<{ key: LifePillarKey; start: number; end: number }> = [
    { key: 'body', start: -38, end: 38 },
    { key: 'mind', start: 52, end: 128 },
    { key: 'work', start: 142, end: 218 },
    { key: 'people', start: 232, end: 308 },
  ];

  return (
    <div className={styles.heroRingCard} data-testid='cockpit-hero-ring'>
      {/* Stylized molten volcano silhouette rising under the ring */}
      <svg className={styles.volcanoPeak} viewBox='0 0 440 120' fill='none' aria-hidden='true'>
        <defs>
          <linearGradient id={volcanoBodyId} x1='0' y1='0' x2='0' y2='1'>
            <stop offset='0%' stopColor='#3a2216' />
            <stop offset='100%' stopColor='#120e0b' stopOpacity='0.95' />
          </linearGradient>
          <radialGradient id={volcanoLavaId} cx='50%' cy='10%' r='55%'>
            <stop offset='0%' stopColor='#ffb266' stopOpacity='0.95' />
            <stop offset='35%' stopColor='#ff6b1a' stopOpacity='0.6' />
            <stop offset='100%' stopColor='#ff6b1a' stopOpacity='0' />
          </radialGradient>
        </defs>
        <ellipse cx='220' cy='28' rx='118' ry='48' fill={`url(#${volcanoLavaId})`} />
        <path d='M10 120 L165 34 L196 22 L244 22 L275 34 L430 120 Z' fill={`url(#${volcanoBodyId})`} />
        <path
          d='M196 22 L220 32 L244 22 M212 30 L202 68 M224 31 L248 76 M220 32 L218 88'
          stroke='#ff8c3a'
          strokeWidth='2'
          strokeLinecap='round'
          opacity='0.78'
        />
      </svg>

      <div className={styles.heroRingSvgWrap}>
        <svg
          width='224'
          height='224'
          viewBox='0 0 224 224'
          className={pillars.allDone ? styles.heroRingCelebration : undefined}
          role='img'
          aria-label={t('ecosystem.lifeCard.cockpit.heroRingAria', {
            defaultValue: `${pillars.overallPct}% of today done`,
          })}
        >
          <defs>
            <filter id={glowFilterId} x='-30%' y='-30%' width='160%' height='160%'>
              <feGaussianBlur stdDeviation='4' result='blur' />
              <feMerge>
                <feMergeNode in='blur' />
                <feMergeNode in='SourceGraphic' />
              </feMerge>
            </filter>
          </defs>
          {segmentDefs.map((seg) => {
            const score = pillars.scores[seg.key];
            const span = seg.end - seg.start;
            const filledEnd = seg.start + (span * score.pct) / 100;
            return (
              <g key={seg.key}>
                <path
                  d={arcPath(cx, cy, radius, seg.start, seg.end)}
                  stroke='var(--cockpit-track)'
                  strokeWidth='10'
                  strokeLinecap='round'
                  fill='none'
                />
                {score.pct > 0 && (
                  <path
                    d={arcPath(cx, cy, radius, seg.start, filledEnd)}
                    stroke={score.completed ? '#ff9c4a' : '#ff6b1a'}
                    strokeWidth='10'
                    strokeLinecap='round'
                    fill='none'
                    filter={`url(#${glowFilterId})`}
                  />
                )}
              </g>
            );
          })}
        </svg>

        <div className={styles.heroRingCenter}>
          <div className={styles.heroPercent}>{pillars.overallPct}%</div>
          <div className={styles.heroSubtext}>
            {pillars.allDone
              ? t('ecosystem.lifeCard.cockpit.allDoneToday', { defaultValue: 'Everything done' })
              : t('ecosystem.lifeCard.cockpit.ofTodayDone', { defaultValue: 'of today done' })}
          </div>
        </div>

        {pillars.ordered.map((score) => (
          <Button
            key={score.pillar}
            type='text'
            size='mini'
            data-testid={`cockpit-pillar-${score.pillar}`}
            className={`${styles.pillarBadge} ${PILLAR_POS_CLASS[score.pillar]} ${
              score.completed ? styles.pillarBadgeDone : ''
            }`}
            onClick={() => onSelectPillar?.(score.pillar)}
          >
            {PILLAR_ICONS[score.pillar]}
            <span>
              {t(`ecosystem.lifeCard.cockpit.pillars.${score.pillar}`, { defaultValue: score.label })} {score.pct}%
            </span>
          </Button>
        ))}
      </div>
      <p className={styles.ringExplanation}>{t('ecosystem.lifeCard.ringExplanation')}</p>
    </div>
  );
};
