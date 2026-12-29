/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { formatCost, getSpendThresholdStatus, useCostLedger, type SpendThresholdLevel } from '@/common/costs';
import { formatTokenCount } from '@/renderer/components/agent/ContextUsageIndicator';
import { Tag, Tooltip } from '@arco-design/web-react';
import { Finance } from '@icon-park/react';
import React from 'react';
import { useTranslation } from 'react-i18next';

export type SessionCostBadgeProps = {
  /** Optional explicit budget limit (USD) for this session; falls back to the run budget in the ledger. */
  budgetLimit?: number | null;
  /** Active conversation / session ID (standalone chat). */
  compact?: boolean;
  conversationId?: string | null;
  /** Multiple conversation IDs to sum (e.g. all team members in the current team chat/task). */
  conversationIds?: string[];
  /** Optional click handler (e.g., navigate to /settings/costs) */
  onClick?: () => void;
};

const TAG_COLOR_BY_LEVEL: Record<SpendThresholdLevel, string> = {
  none: 'arcoblue',
  normal: 'arcoblue',
  warning: 'orange',
  critical: 'orangered',
  exceeded: 'red',
};

/**
 * Top-bar session cost badge.
 * Always starts at $0.00 on a new chat and automatically fills as turns are recorded
 * for the active conversation session (or across all team members in a team chat).
 * Surfaces 70% warning, 85% critical, and >=100% exceeded states when a budget limit applies.
 */
export const SessionCostBadge: React.FC<SessionCostBadgeProps> = ({
  budgetLimit,
  compact,
  conversationId,
  conversationIds,
  onClick,
}) => {
  const { t, i18n } = useTranslation();
  const locale = i18n?.language ?? 'en-US';
  const { budgets, getSpendForRun, getSpendForRuns } = useCostLedger();

  const spend =
    conversationIds && conversationIds.length > 0
      ? getSpendForRuns(conversationIds)
      : conversationId
        ? getSpendForRun(conversationId)
        : {
            totalSpend: 0,
            hasUnknown: false,
            entryCount: 0,
            totalInputTokens: 0,
            totalOutputTokens: 0,
            totalCachedTokens: 0,
            totalThoughtTokens: 0,
          };

  const resolvedBudgetLimit =
    budgetLimit !== undefined
      ? budgetLimit
      : conversationId && (!conversationIds || conversationIds.length === 0)
        ? (budgets.find((b) => b.scope_type === 'run' && b.scope_id === conversationId)?.amount ?? null)
        : null;

  const thresholdStatus = getSpendThresholdStatus(spend.totalSpend, resolvedBudgetLimit);
  const tagColor = TAG_COLOR_BY_LEVEL[thresholdStatus.level];
  const hasThresholdAlert =
    thresholdStatus.level === 'warning' || thresholdStatus.level === 'critical' || thresholdStatus.level === 'exceeded';

  const formattedAmount = formatCost(spend.totalSpend, { locale });
  const totalTokens =
    spend.totalInputTokens + spend.totalOutputTokens + spend.totalCachedTokens + spend.totalThoughtTokens;

  const baseLabel =
    spend.entryCount > 0
      ? `${t('costs.sessionBadge.prefix', { defaultValue: 'Session' })}: ~${formattedAmount}`
      : `${t('costs.sessionBadge.prefix', { defaultValue: 'Session' })}: ${formattedAmount}`;

  const label = hasThresholdAlert ? `${baseLabel} (${thresholdStatus.percentUsed}%)` : baseLabel;

  const baseTooltip =
    spend.entryCount > 0
      ? t('costs.sessionBadge.tooltipWithUsage', {
          defaultValue:
            'Estimated cost for this chat session ({{tokens}} tokens · {{turns}} turns). Click for details.',
          tokens: formatTokenCount(totalTokens, locale),
          turns: spend.entryCount,
        })
      : t('costs.sessionBadge.tooltipEmpty', {
          defaultValue: 'Estimated API cost for this chat session. Starts at 0 and updates as you chat.',
        });

  const formattedLimit = thresholdStatus.limit !== null ? formatCost(thresholdStatus.limit, { locale }) : null;
  const thresholdTooltip =
    thresholdStatus.level === 'exceeded' && formattedLimit
      ? t('costs.sessionBadge.tooltipExceeded', {
          defaultValue: 'Budget exceeded ({{percent}}% of {{limit}} limit).',
          percent: thresholdStatus.percentUsed,
          limit: formattedLimit,
        })
      : thresholdStatus.level === 'critical' && formattedLimit
        ? t('costs.sessionBadge.tooltipCritical', {
            defaultValue: 'High spend alert ({{percent}}% of {{limit}} limit).',
            percent: thresholdStatus.percentUsed,
            limit: formattedLimit,
          })
        : thresholdStatus.level === 'warning' && formattedLimit
          ? t('costs.sessionBadge.tooltipWarning', {
              defaultValue: 'Approaching budget limit ({{percent}}% of {{limit}} limit).',
              percent: thresholdStatus.percentUsed,
              limit: formattedLimit,
            })
          : null;

  const tooltipText = thresholdTooltip ? `${baseTooltip} ${thresholdTooltip}` : baseTooltip;

  const compactText = `${spend.entryCount > 0 ? '~' : ''}${formattedAmount}${hasThresholdAlert ? ` (${thresholdStatus.percentUsed}%)` : ''}`;

  return (
    <Tooltip content={tooltipText} position='bottom'>
      <Tag
        color={tagColor}
        size='small'
        icon={<Finance size={12} theme='outline' />}
        className='cursor-pointer font-medium tabular-nums'
        aria-label={label}
        data-testid='session-cost-badge'
        data-spend-level={thresholdStatus.level}
        data-spend-percent={thresholdStatus.limit !== null ? String(thresholdStatus.percentUsed) : undefined}
        onClick={onClick}
      >
        {compact ? compactText : label}
      </Tag>
    </Tooltip>
  );
};
