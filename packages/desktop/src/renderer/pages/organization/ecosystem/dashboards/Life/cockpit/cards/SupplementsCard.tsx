/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useId, useState } from 'react';
import { Button, Input } from '@arco-design/web-react';
import { CheckSmall } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { LifeSupplementItem } from '@/common/lifeos/lifeCockpitTypes';
import styles from '../Cockpit.module.css';

export type SupplementsCardProps = {
  supplements: LifeSupplementItem[];
  onAddSupplement: (name: string) => void;
  onToggleSupplement: (supplementId: string) => void;
};

function renderSupplementArt(name: string, uid: string): React.ReactNode {
  const lower = name.toLowerCase();
  if (lower.includes('creatine')) {
    return (
      <svg width='38' height='38' viewBox='0 0 38 38' aria-hidden='true'>
        <path d='M8 22 L24 22 L21 30 L11 30 Z' fill='#f5efe6' stroke='#ffb870' strokeWidth='1.2' />
        <ellipse cx='16' cy='21' rx='8' ry='3' fill='#fffaf2' />
        <path d='M24 22 L33 17' stroke='#ff8c3a' strokeWidth='3' strokeLinecap='round' />
      </svg>
    );
  }
  if (lower.includes('vitamin d') || lower.includes('d3')) {
    const gradId = `${uid}-vitd-grad`;
    return (
      <svg width='38' height='38' viewBox='0 0 38 38' aria-hidden='true'>
        <defs>
          <radialGradient id={gradId} cx='35%' cy='30%' r='70%'>
            <stop offset='0%' stopColor='#ffe066' />
            <stop offset='65%' stopColor='#ff9f1a' />
            <stop offset='100%' stopColor='#b35900' />
          </radialGradient>
        </defs>
        <circle cx='19' cy='19' r='13' fill={`url(#${gradId})`} />
        <ellipse cx='14' cy='13' rx='4' ry='2.5' fill='rgba(255,255,255,0.55)' transform='rotate(-25 14 13)' />
      </svg>
    );
  }
  if (lower.includes('omega')) {
    return (
      <svg width='38' height='38' viewBox='0 0 38 38' aria-hidden='true'>
        <ellipse cx='15' cy='20' rx='6' ry='11' fill='#ffb82b' transform='rotate(-18 15 20)' />
        <ellipse cx='23' cy='19' rx='6' ry='11' fill='#ff8c1a' transform='rotate(18 23 19)' />
        <ellipse cx='13' cy='15' rx='2' ry='4' fill='rgba(255,255,255,0.5)' transform='rotate(-18 13 15)' />
      </svg>
    );
  }
  if (lower.includes('zinc')) {
    return (
      <svg width='38' height='38' viewBox='0 0 38 38' aria-hidden='true'>
        <rect x='11' y='6' width='16' height='26' rx='8' fill='#ff6b1a' transform='rotate(28 19 19)' />
        <rect x='11' y='19' width='16' height='13' rx='6' fill='#ffad66' transform='rotate(28 19 19)' />
      </svg>
    );
  }
  return (
    <svg width='38' height='38' viewBox='0 0 38 38' aria-hidden='true'>
      <circle cx='19' cy='19' r='12' fill='#ff9c42' stroke='#ffe0b8' strokeWidth='1.5' />
      <line x1='11' y1='19' x2='27' y2='19' stroke='rgba(255,255,255,0.6)' strokeWidth='1.5' />
    </svg>
  );
}

/** Glossy 3D-styled supplement stack strip with 1-tap toggle, active ember rim, and streak badges. */
export const SupplementsCard: React.FC<SupplementsCardProps> = ({
  supplements,
  onAddSupplement,
  onToggleSupplement,
}) => {
  const { t } = useTranslation();
  const uid = useId();
  const [name, setName] = useState('');
  const add = () => {
    const value = name.trim();
    if (!value || supplements.some((item) => item.name.toLowerCase() === value.toLowerCase())) return;
    onAddSupplement(value);
    setName('');
  };
  const takenCount = supplements.filter((s) => s.takenToday).length;

  return (
    <section className={styles.glassCard} data-testid='cockpit-supplements-card'>
      <div className={styles.cardHeader}>
        <h3 className={styles.cardTitle}>
          {t('ecosystem.lifeCard.cockpit.supplements.title', { defaultValue: 'Supplements' })}
        </h3>
        <span className={styles.cardMeta}>
          {t('ecosystem.lifeCard.cockpit.supplements.takenCount', {
            taken: takenCount,
            total: supplements.length,
            defaultValue: `${takenCount} of ${supplements.length} taken`,
          })}
        </span>
      </div>

      <div className={styles.supGrid}>
        {supplements.map((sup) => (
          <Button
            key={sup.id}
            type='text'
            data-testid={`cockpit-supplement-${sup.id}`}
            aria-pressed={sup.takenToday}
            className={`${styles.supCard} ${sup.takenToday ? styles.supCardTaken : ''}`}
            onClick={() => onToggleSupplement(sup.id)}
          >
            {sup.takenToday && (
              <span className={styles.supCheckBadge} aria-hidden='true'>
                <CheckSmall size={12} />
              </span>
            )}
            {renderSupplementArt(sup.name, `${uid}-${sup.id}`)}
            <span className='text-12px font-bold leading-tight'>{sup.name}</span>
            <span className={styles.cardMeta}>
              {sup.takenToday ? t('ecosystem.lifeCard.cockpit.body.completedBtn') : sup.doseLabel}
            </span>
          </Button>
        ))}
      </div>
      <div className='flex gap-6px mt-auto'>
        <Input
          size='small'
          value={name}
          onChange={setName}
          onPressEnter={add}
          data-testid='supplement-name'
          placeholder={t('ecosystem.lifeCard.supplementName')}
          aria-label={t('ecosystem.lifeCard.supplementName')}
        />
        <Button size='small' type='outline' onClick={add} data-testid='supplement-add'>
          {t('ecosystem.lifeCard.cockpit.timeline.addBtn')}
        </Button>
      </div>
    </section>
  );
};
