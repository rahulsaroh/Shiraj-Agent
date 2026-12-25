/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Button, Tooltip } from '@arco-design/web-react';
import { Down, Up } from '@icon-park/react';
import React, { useId, useMemo, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import type { TokenUsageCost, TokenUsageData } from '@/common/config/storage';
import { extractTokenMetrics, isContextOnlyUsage, sumTokenUsages } from '@/common/chat/tokenUsage';
import { estimateUsageCost, loadPriceTable, subscribePriceTable } from '@/common/costs';
import { formatCurrency, formatNumber } from '@/renderer/services/i18n/format';
import { useConfig } from '@/renderer/hooks/config/useConfig';

type ContextUsageIndicatorProps = {
  tokenUsage: TokenUsageData | null;
  context_limit: number;
  cumulativeUsage?: TokenUsageData | null;
  turnsUsage?: Record<string, TokenUsageData>;
  modelName?: string;
  providerName?: string;
  tokensSaved?: number;
  onCompact?: () => void;
  compactDisabled?: boolean;
  className?: string;
};

const validCount = (value: number | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** Displays reported usage separately from the current context occupancy. */
const ContextUsageIndicator: React.FC<ContextUsageIndicatorProps> = ({
  tokenUsage,
  context_limit,
  cumulativeUsage,
  turnsUsage,
  modelName,
  providerName,
  tokensSaved,
  onCompact,
  compactDisabled = false,
  className = '',
}) => {
  const { t, i18n } = useTranslation();
  const [showChatTokenUsage] = useConfig('ui.showChatTokenUsage');
  const priceTable = useSyncExternalStore(subscribePriceTable, loadPriceTable, loadPriceTable);
  const locale = i18n?.language ?? 'en-US';
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  // ACP's `used` is context occupancy. Only its explicit input/output counters
  // describe a turn; summing occupancy snapshots would inflate chat usage.
  const history = useMemo(
    () =>
      Object.entries(turnsUsage ?? {}).flatMap(([id, turn]): Array<[string, TokenUsageData]> => {
        if (!validCount(turn.total_tokens) || isContextOnlyUsage(turn)) return [];
        if (turn.context_tokens === undefined) return [[id, turn]];
        const input = turn.breakdown?.input_tokens;
        const output = turn.breakdown?.output_tokens;
        if (!validCount(input) || !validCount(output)) return [];
        const metrics = extractTokenMetrics(turn);
        return [[id, { ...turn, total_tokens: input + output + metrics.cache + metrics.thought }]];
      }),
    [turnsUsage]
  );
  const recordedUsage = useMemo(() => (history.length ? sumTokenUsages(Object.fromEntries(history)) : null), [history]);
  const recentHistory = history.slice(-24);
  const maxTokens = Math.max(1, ...recentHistory.map(([, usage]) => usage.total_tokens));
  const hasReportedBreakdown = (value: TokenUsageData | null | undefined): boolean =>
    Boolean(value?.breakdown && Object.values(value.breakdown).some((count) => typeof count === 'number' && count > 0));
  const contextOnly = Boolean(isContextOnlyUsage(tokenUsage) && history.length === 0);
  const preferExactCumulative = Boolean(
    !contextOnly &&
    cumulativeUsage &&
    !cumulativeUsage.estimated &&
    !isContextOnlyUsage(cumulativeUsage) &&
    hasReportedBreakdown(cumulativeUsage) &&
    cumulativeUsage.total_tokens > 0 &&
    (!recordedUsage || recordedUsage.estimated || cumulativeUsage.total_tokens > recordedUsage.total_tokens)
  );
  const usage = preferExactCumulative
    ? cumulativeUsage
    : (recordedUsage ?? (contextOnly ? tokenUsage : (cumulativeUsage ?? tokenUsage)));
  if (showChatTokenUsage === false || !usage) return null;

  const breakdown = contextOnly ? undefined : usage.breakdown;
  // Session cost: prefer latest provider-reported snapshot (including explicit $0.00); otherwise estimate from model pricing.
  const reportedCost = tokenUsage?.cost ?? usage.cost;
  const hasReportedCost = Boolean(reportedCost && validCount(reportedCost.amount));
  const estimatedCost = hasReportedCost ? null : estimateUsageCost(modelName, usage, priceTable);
  const cost = hasReportedCost
    ? reportedCost
    : estimatedCost
      ? { amount: estimatedCost.amount, currency: estimatedCost.currency }
      : undefined;
  const isCostEstimated = !hasReportedCost && Boolean(estimatedCost?.estimated);
  const contextTokens = tokenUsage?.context_tokens ?? cumulativeUsage?.context_tokens;
  const hasContext = validCount(contextTokens) && Number.isFinite(context_limit) && context_limit > 0;
  const percentage = hasContext ? (contextTokens / context_limit) * 100 : 0;
  const estimated = preferExactCumulative ? false : usage.estimated || history.some(([, turn]) => turn.estimated);
  const rows = [
    [t('conversation.contextUsage.input'), breakdown?.input_tokens],
    [t('conversation.contextUsage.output'), breakdown?.output_tokens],
    [t('conversation.contextUsage.cachedRead'), breakdown?.cached_read_tokens],
    [t('conversation.contextUsage.cachedWrite'), breakdown?.cached_write_tokens],
    [
      t('conversation.contextUsage.cache'),
      estimated && breakdown?.cached_tokens === 0 ? undefined : breakdown?.cached_tokens,
    ],
    [t('conversation.contextUsage.thought'), breakdown?.thought_tokens],
  ] as const;
  const summary = rows.filter(([, value]) => validCount(value)).slice(0, 3);

  return (
    <section
      data-testid='context-usage-indicator'
      className={`shrink-0 mb-8px rounded-12px border border-solid border-b-base bg-fill-0 overflow-hidden text-12px ${className}`}
    >
      <div className='flex items-center justify-between gap-8px px-12px py-6px'>
        <div className='min-w-0 flex-1'>
          <div className='flex items-center gap-8px min-w-0'>
            <span className='font-medium text-t-primary shrink-0'>
              {contextOnly ? t('conversation.contextUsage.contextWindow') : t('conversation.contextUsage.chatTotal')}
            </span>
            <span data-testid='chat-window-token-usage' className='text-t-primary font-semibold shrink-0'>
              {estimated ? '≈ ' : ''}
              {formatTokenCount(usage.total_tokens, locale)}
            </span>
            {modelName && (
              <span className='truncate text-t-secondary' title={modelName}>
                {modelName}
              </span>
            )}
          </div>
          <div className='flex flex-wrap gap-x-12px gap-y-2px text-t-secondary mt-3px'>
            {summary.map(([label, value]) => (
              <span key={label}>
                {label} {estimated ? '≈ ' : ''}
                {formatTokenCount(value!, locale)}
              </span>
            ))}
            {hasContext && (
              <span>
                {t('conversation.contextUsage.contextWindow')} {formatPercentage(percentage, locale)}
              </span>
            )}
            {validCount(tokensSaved) && tokensSaved > 0 && (
              <span data-testid='context-usage-tokens-saved' className='text-success font-medium'>
                {t('conversation.contextUsage.saved', { tokens: formatTokenCount(tokensSaved, locale) })}
              </span>
            )}
          </div>
          {estimated && <div className='text-t-secondary mt-3px'>{t('conversation.contextUsage.estimatedNotice')}</div>}
        </div>
        <div className='flex items-center gap-4px shrink-0'>
          {onCompact && (
            <Tooltip content={t('conversation.contextUsage.compactTooltip')}>
              <Button
                type='text'
                size='mini'
                disabled={compactDisabled}
                data-testid='context-usage-compact-btn'
                onClick={onCompact}
              >
                {t('conversation.contextUsage.compact')}
              </Button>
            </Tooltip>
          )}
          <Button
            type='text'
            size='small'
            aria-label={t('conversation.contextUsage.usageDetails')}
            aria-expanded={expanded}
            aria-controls={detailsId}
            icon={expanded ? <Up aria-hidden /> : <Down aria-hidden />}
            onClick={() => setExpanded((value) => !value)}
          />
        </div>
      </div>
      <div id={detailsId} hidden={!expanded} className='px-12px pb-12px max-h-320px overflow-y-auto'>
        <div className='border-t border-t-solid border-b-base pt-8px flex flex-col gap-8px'>
          <div className='flex flex-wrap items-start justify-between gap-8px'>
            <div className='min-w-0 break-all'>
              {providerName && <div className='text-t-secondary'>{providerName}</div>}
              <div className='font-medium text-t-primary'>
                {t('conversation.contextUsage.currentModel')}: {modelName || t('conversation.contextUsage.notReported')}
              </div>
            </div>
            <div className='text-t-secondary'>
              {t('conversation.contextUsage.recordedTurns', { count: history.length })}
              {cost && validCount(cost.amount) && (
                <span>
                  {' '}
                  · {isCostEstimated ? '≈ ' : ''}
                  {formatCostAmount(cost, locale)}
                </span>
              )}
            </div>
          </div>
          {recentHistory.length > 0 && (
            <div>
              <div className='text-t-secondary mb-4px'>{t('conversation.contextUsage.recentTurns')}</div>
              <div
                role='img'
                aria-label={t('conversation.contextUsage.recentTurns')}
                className='flex items-end gap-3px h-32px'
              >
                {recentHistory.map(([id, turn], index) => (
                  <div
                    key={id}
                    title={`${history.length - recentHistory.length + index + 1}: ${turn.estimated ? '≈ ' : ''}${formatNumber(turn.total_tokens, locale)}`}
                    className='flex-1 max-w-20px rounded-t-3px'
                    style={{
                      height: `${Math.max(6, (turn.total_tokens / maxTokens) * 100)}%`,
                      backgroundColor: turn.estimated ? 'var(--color-fill-4)' : 'rgb(var(--primary-6))',
                    }}
                  />
                ))}
              </div>
            </div>
          )}
          <dl className='grid grid-cols-2 gap-x-16px gap-y-4px m-0 text-t-secondary'>
            {rows.map(([label, value]) => (
              <React.Fragment key={label}>
                <dt>{label}</dt>
                <dd className='m-0 text-end text-t-primary'>
                  {validCount(value)
                    ? `${estimated ? '≈ ' : ''}${formatNumber(value, locale)}`
                    : t('conversation.contextUsage.notReported')}
                </dd>
              </React.Fragment>
            ))}
            <dt>{t('conversation.contextUsage.sessionCost')}</dt>
            <dd className='m-0 text-end text-t-primary'>
              {cost && validCount(cost.amount)
                ? `${isCostEstimated ? '≈ ' : ''}${formatCostAmount(cost, locale)}`
                : t('conversation.contextUsage.notReported')}
            </dd>
          </dl>
          <div className='text-t-secondary'>
            {hasContext ? (
              <>
                <div className='flex justify-between gap-8px mb-4px'>
                  <span>{t('conversation.contextUsage.contextWindow')}</span>
                  <span>
                    {formatTokenCount(contextTokens, locale)} / {formatTokenCount(context_limit, locale)} ·{' '}
                    {formatPercentage(percentage, locale)}
                  </span>
                </div>
                <div
                  role='progressbar'
                  aria-label={t('conversation.contextUsage.contextWindow')}
                  aria-valuenow={Math.min(100, percentage)}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className='h-4px rounded-full bg-fill-2 overflow-hidden'
                >
                  <div
                    className='h-full rounded-full'
                    style={{
                      width: `${Math.min(100, percentage)}%`,
                      backgroundColor:
                        percentage > 90
                          ? 'rgb(var(--danger-6))'
                          : percentage > 70
                            ? 'rgb(var(--warning-6))'
                            : 'rgb(var(--primary-6))',
                    }}
                  />
                </div>
              </>
            ) : (
              t('conversation.contextUsage.contextUnavailable')
            )}
          </div>
        </div>
      </div>
    </section>
  );
};

/**
 * Smallest amount that four fraction digits can still render honestly. Below
 * it, rounding to 4dp yields 0, and the currency's own minimum fraction digits
 * (2 for USD) then print it as "$0.00".
 */
const SUB_UNIT_PRECISION_FLOOR = 0.0001;

/**
 * Format an agent-reported cumulative session cost in the app language,
 * e.g. "$0.42" (en-US) or "0,42 $" (de-DE).
 *
 * Four fraction digits suit an ordinary session cost, but a single cheap turn
 * can bill fractions of a cent, and at that size `maximumFractionDigits: 4`
 * rounds to zero and renders "$0.00" — indistinguishable from free. Amounts
 * below the floor therefore switch to significant digits, which keeps the
 * charge visible ("$0.00003") without turning "$1,234.5678" into "$1,200" the
 * way significant digits would if applied across the whole range.
 *
 * Falls back to "0.4200 USD" when the currency code is not renderable.
 */
export function formatCostAmount(cost: TokenUsageCost, locale?: string): string {
  const isVisibleAtFourDigits = cost.amount === 0 || Math.abs(cost.amount) >= SUB_UNIT_PRECISION_FLOOR;
  const options: Intl.NumberFormatOptions = isVisibleAtFourDigits
    ? { maximumFractionDigits: 4 }
    : { maximumSignificantDigits: 2 };
  return formatCurrency(cost.amount, cost.currency, locale, options);
}

/**
 * Format the context-usage percentage in the app language, e.g. "4.8%" (en-US)
 * or "4,8 %" (fr-FR).
 */
export function formatPercentage(value: number, locale?: string): string {
  return formatNumber(value / 100, locale, {
    style: 'percent',
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
}

/**
 * Format a token count as a compact "12.6K" / "1.2M" string.
 *
 * The K/M suffixes stay as-is — `Intl` compact notation is unusable here
 * (de-DE renders 12600 as "12.600", indistinguishable from a grouped integer) —
 * but the decimal separator follows the app language, so the popover does not
 * mix "0,42 $" with "12.6K".
 *
 * @param count token count
 * @param locale app language (`i18n.language`)
 * @param hideZeroDecimals drop a trailing zero decimal (1.0M → 1M), default false
 */
export function formatTokenCount(count: number, locale?: string, hideZeroDecimals = false): string {
  const withSuffix = (value: number, suffix: string): string => {
    // Keep the original rounding rule: a value that renders as "x.0" at one
    // decimal collapses to the floored integer.
    if (hideZeroDecimals && value.toFixed(1).endsWith('.0')) {
      return `${formatNumber(Math.floor(value), locale, { maximumFractionDigits: 0 })}${suffix}`;
    }
    return `${formatNumber(value, locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}${suffix}`;
  };

  if (count >= 1_000_000) return withSuffix(count / 1_000_000, 'M');
  if (count >= 1_000) return withSuffix(count / 1_000, 'K');
  return formatNumber(count, locale, { maximumFractionDigits: 0 });
}

export default ContextUsageIndicator;
