/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { useCostLedger } from '@/common/costs';
import { TokenOptimizationSettingsCard } from './TokenOptimizationSettingsCard';
import { TokenSavingsDashboardCard } from './TokenSavingsDashboardCard';
import styles from './TokenOptimizationPanel.module.css';

/**
 * Centralized Token Optimization panel shared across Workplace and Organization:
 * exposes configurable settings alongside a dashboard separating actual measured
 * token usage & cache metrics from estimated pre-context optimization savings.
 */
export const TokenOptimizationPanel: React.FC = () => {
  const { allTimeSpend } = useCostLedger();
  const denom = allTimeSpend.totalInputTokens + allTimeSpend.totalCachedTokens;
  const measuredCacheHitRatio = denom > 0 ? allTimeSpend.totalCachedTokens / denom : 0;

  return (
    <div className={styles.panel} data-testid='token-optimization-panel'>
      <div className={styles.panelGrid}>
        <TokenOptimizationSettingsCard measuredCacheHitRatio={measuredCacheHitRatio} />
        <TokenSavingsDashboardCard />
      </div>
    </div>
  );
};

export { TokenOptimizationSettingsCard } from './TokenOptimizationSettingsCard';
export { TokenSavingsDashboardCard } from './TokenSavingsDashboardCard';
