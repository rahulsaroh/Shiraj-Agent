/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, Tooltip } from '@arco-design/web-react';
import { BookOpen, Calendar, Flag, Lightning, Peoples, SunOne, ViewGridCard } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { LifeRailSection } from '@/common/lifeos/lifeCockpitTypes';
import styles from './Cockpit.module.css';

type RailItemConfig = {
  id: LifeRailSection;
  labelKey: string;
  defaultLabel: string;
  icon: React.ReactNode;
};

const RAIL_ITEMS: RailItemConfig[] = [
  { id: 'today', labelKey: 'ecosystem.lifeCard.cockpit.rail.today', defaultLabel: 'Today', icon: <SunOne size={18} /> },
  { id: 'week', labelKey: 'ecosystem.lifeCard.cockpit.rail.week', defaultLabel: 'Week', icon: <Calendar size={18} /> },
  { id: 'body', labelKey: 'ecosystem.lifeCard.cockpit.rail.body', defaultLabel: 'Body', icon: <Lightning size={18} /> },
  {
    id: 'reading',
    labelKey: 'ecosystem.lifeCard.cockpit.rail.reading',
    defaultLabel: 'Reading',
    icon: <BookOpen size={18} />,
  },
  { id: 'goals', labelKey: 'ecosystem.lifeCard.cockpit.rail.goals', defaultLabel: 'Goals', icon: <Flag size={18} /> },
  {
    id: 'people',
    labelKey: 'ecosystem.lifeCard.cockpit.rail.people',
    defaultLabel: 'People',
    icon: <Peoples size={18} />,
  },
  { id: 'org', labelKey: 'ecosystem.lifeCard.cockpit.rail.org', defaultLabel: 'Org', icon: <ViewGridCard size={18} /> },
];

export type CockpitRailProps = {
  activeSection: LifeRailSection;
  onSelectSection: (section: LifeRailSection) => void;
};

/** Persistent left navigation rail for the futuristic Life OS cockpit. */
export const CockpitRail: React.FC<CockpitRailProps> = ({ activeSection, onSelectSection }) => {
  const { t } = useTranslation();

  return (
    <nav
      className={styles.rail}
      data-testid='cockpit-rail'
      aria-label={t('ecosystem.lifeCard.cockpit.rail.ariaLabel', { defaultValue: 'Life OS navigation' })}
    >
      <div className={styles.railBrand} aria-hidden='true'>
        <SunOne size={20} />
      </div>

      <div className={styles.railNavList}>
        {RAIL_ITEMS.map((item) => {
          const isActive = activeSection === item.id;
          const label = t(item.labelKey, { defaultValue: item.defaultLabel });
          return (
            <Tooltip key={item.id} content={label} position='right'>
              <Button
                type='text'
                data-testid={`cockpit-rail-${item.id}`}
                aria-current={isActive ? 'page' : undefined}
                className={`${styles.railItemBtn} ${isActive ? styles.railItemActive : ''}`}
                onClick={() => onSelectSection(item.id)}
              >
                {item.icon}
                <span className={styles.railLabel}>{label}</span>
              </Button>
            </Tooltip>
          );
        })}
      </div>
    </nav>
  );
};
