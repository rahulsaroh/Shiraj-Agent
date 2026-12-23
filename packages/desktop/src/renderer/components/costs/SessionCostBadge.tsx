/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { formatCost, useCostLedger } from '@/common/costs';
import { formatTokenCount } from '@/renderer/components/agent/ContextUsageIndicator';
import { Tag, Tooltip } from '@arco-design/web-react';
import { Finance } from '@icon-park/react';
import React from 'react';
import { useTranslation } from 'react-i18next';

export type SessionCostBadgeProps = {
  /** Active conversation / session ID (standalone chat). */
  compact?: boolean;
  conversationId?: string | null;
  /** Multiple conversation IDs to sum (e.g. all team members in the current team chat/task). */
  conversationIds?: string[];
  /** Optional click handler (e.g., navigate to /settings/costs) */
  onClick?: () => void;
};

/**
 * Top-bar session cost badge.
 * Always starts at $0.00 on a new chat and automatically fills as turns are recorded
 * for the active conversation session (or across all team members in a team chat).
 */
export const SessionCostBadge: React.FC<SessionCostBadgeProps> = ({
  compact,
  conversationId,
  conversationIds,
  onClick,
}) => {
  const { t, i18n } = useTranslation();
  const locale = i18n?.language ?? 'en-US';
  const { getSpendForRun, getSpendForRuns } = useCostLedger();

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

  const formattedAmount = formatCost(spend.totalSpend, { locale });
  const totalTokens =
    spend.totalInputTokens + spend.totalOutputTokens + spend.totalCachedTokens + spend.totalThoughtTokens;

  const label =
    spend.entryCount > 0
      ? `${t('costs.sessionBadge.prefix', { defaultValue: 'Session' })}: ~${formattedAmount}`
      : `${t('costs.sessionBadge.prefix', { defaultValue: 'Session' })}: ${formattedAmount}`;

  const tooltipText =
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

  return (
    <Tooltip content={tooltipText} position='bottom'>
      <Tag
        color='arcoblue'
        size='small'
        icon={<Finance size={12} theme='outline' />}
        className='cursor-pointer font-medium tabular-nums'
        aria-label={label}
        data-testid='session-cost-badge'
        onClick={onClick}
      >
        {compact ? (spend.entryCount > 0 ? '~' : '') + formattedAmount : label}
      </Tag>
    </Tooltip>
  );
};
