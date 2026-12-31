/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@arco-design/web-react';
import { Undo } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { LifeWaterState } from '@/common/lifeos/lifeCockpitTypes';
import styles from '../Cockpit.module.css';

export type WaterGlassCardProps = {
  water: LifeWaterState;
  canUndo: boolean;
  onAddWater: (amountOz: number) => void;
  onUndoWater: () => void;
};

const QUICK_AMOUNTS = [4, 18, 24] as const;

/** Translucent SVG water glass with animated ice-blue liquid level, pouring stream, quick-add pills, and undo. */
export const WaterGlassCard: React.FC<WaterGlassCardProps> = ({ water, canUndo, onAddWater, onUndoWater }) => {
  const { t } = useTranslation();
  const uid = useId();
  const liquidGradId = `${uid}-water-grad`;
  const clipId = `${uid}-glass-clip`;
  const [pouring, setPouring] = useState(false);
  const [pourSeq, setPourSeq] = useState(0);
  const pourTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (pourSeq === 0) return;
    if (pourTimerRef.current !== null) {
      window.clearTimeout(pourTimerRef.current);
    }
    setPouring(true);
    pourTimerRef.current = window.setTimeout(() => {
      setPouring(false);
      pourTimerRef.current = null;
    }, 650);
    return () => {
      if (pourTimerRef.current !== null) {
        window.clearTimeout(pourTimerRef.current);
        pourTimerRef.current = null;
      }
    };
  }, [pourSeq]);

  const goal = water.goalOz > 0 ? water.goalOz : 64;
  const pct = Math.max(0, Math.min(1, water.consumedOz / goal));
  const fillHeight = Math.round(pct * 76);
  const fillY = 98 - fillHeight;

  const handleAdd = (amount: number) => {
    setPourSeq((prev) => prev + 1);
    onAddWater(amount);
  };

  return (
    <section className={styles.glassCard} data-testid='cockpit-water-card'>
      <div className={styles.cardHeader}>
        <h3 className={styles.cardTitle}>{t('ecosystem.lifeCard.cockpit.water.title', { defaultValue: 'Water' })}</h3>
        <Button
          type='text'
          size='mini'
          disabled={!canUndo}
          data-testid='cockpit-water-undo'
          aria-label={t('ecosystem.lifeCard.cockpit.water.undo', { defaultValue: 'Undo last water log' })}
          icon={<Undo size={13} />}
          onClick={onUndoWater}
        />
      </div>

      <div className={styles.waterWrap}>
        <svg className={styles.waterGlassSvg} viewBox='0 0 82 112' aria-hidden='true'>
          <defs>
            <linearGradient id={liquidGradId} x1='0' y1='0' x2='0' y2='1'>
              <stop offset='0%' stopColor='#62c4ff' />
              <stop offset='100%' stopColor='#0e6fd8' />
            </linearGradient>
            <clipPath id={clipId}>
              <path d='M16 18 L66 18 L60 100 Q41 105 22 100 Z' />
            </clipPath>
          </defs>
          {pouring && (
            <line
              x1='41'
              y1='0'
              x2='41'
              y2={fillY + 2}
              stroke='#62c4ff'
              strokeWidth='4'
              strokeLinecap='round'
              className={styles.pourStream}
            />
          )}
          <g clipPath={`url(#${clipId})`}>
            <rect
              x='14'
              y={fillY}
              width='54'
              height={fillHeight + 10}
              fill={`url(#${liquidGradId})`}
              opacity='0.88'
              className={styles.waterLiquidRect}
            />
            {pct > 0 && (
              <ellipse
                cx='41'
                cy={fillY}
                rx='25'
                ry='3.5'
                fill='#a8e0ff'
                opacity='0.65'
                className={styles.waterLiquidEllipse}
              />
            )}
          </g>
          <path
            d='M16 18 L66 18 L60 100 Q41 105 22 100 Z'
            fill='var(--cockpit-card-subtle)'
            stroke='var(--cockpit-glass-stroke)'
            strokeWidth='2'
          />
          <line
            x1='24'
            y1='26'
            x2='27'
            y2='92'
            stroke='var(--cockpit-glass-highlight)'
            strokeWidth='2'
            strokeLinecap='round'
          />
        </svg>

        <div className='flex flex-col gap-10px flex-1 min-w-0'>
          <div>
            <div className={styles.waterAmountBig} data-testid='cockpit-water-amount'>
              {water.consumedOz}
            </div>
            <div className={styles.cardMeta}>
              {t('ecosystem.lifeCard.cockpit.water.ofGoalOz', {
                goal,
                defaultValue: `of ${goal} oz`,
              })}
            </div>
          </div>

          <div className='flex flex-wrap gap-6px'>
            {QUICK_AMOUNTS.map((amt) => (
              <Button
                key={amt}
                size='mini'
                type='outline'
                shape='round'
                data-testid={`cockpit-water-add-${amt}`}
                onClick={() => handleAdd(amt)}
              >
                +{amt}
              </Button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
};
