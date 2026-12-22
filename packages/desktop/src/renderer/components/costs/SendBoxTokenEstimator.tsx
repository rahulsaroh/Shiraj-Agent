/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { estimateTokenCount, extractTokenMetrics, isContextOnlyUsage } from '@/common/chat/tokenUsage';
import { conversation } from '@/common/adapter/ipcBridge';
import type { TokenUsageData } from '@/common/config/storage';
import {
  calculateCost,
  estimateUsageCost,
  formatCost,
  loadPriceTable,
  resolvePriceEntry,
  resolvePricingModel,
  subscribePriceTable,
  useCostLedger,
} from '@/common/costs';
import { formatCostAmount, formatTokenCount } from '@/renderer/components/agent/ContextUsageIndicator';
import { formatNumber } from '@/renderer/services/i18n/format';
import { Button, Popover } from '@arco-design/web-react';
import { Finance } from '@icon-park/react';
import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';

export type SendBoxTokenEstimatorProps = {
  /** Conversation whose active provider account supplies the quota. */
  conversationId?: string;
  /** Ledger conversation/run ID when it differs from the quota conversationId (e.g. Org chat). */
  costConversationId?: string;
  position?: 'top' | 'bottom';
  /** Stable selection identity, including the provider when the picker has one. */
  modelKey?: string;
  /** Current draft text inside the input box */
  draftText: string;
  /** Active model ID or display label */
  modelName?: string;
  /** Canonical provider model ID used for pricing. */
  modelId?: string;
  /** Latest turn token usage snapshot */
  tokenUsage?: TokenUsageData | null;
  /** Cumulative session token usage */
  cumulativeUsage?: TokenUsageData | null;
  /** Individual reported turns, when available. */
  turnsUsage?: Record<string, TokenUsageData>;
  /** Optional context window limit */
  contextLimit?: number;
};

const PROVIDER_QUOTA_WINDOWS = [
  [300, 'costs.quota.fiveHour'],
  [1440, 'costs.quota.daily'],
  [10080, 'costs.quota.weekly'],
] as const;
type ProviderQuota = Awaited<ReturnType<typeof conversation.getProviderQuota.invoke>>;

/**
 * Compact model-aware token, API cost, and remaining quota estimator rendered
 * inside the chat SendBox toolbar.
 */
export const SendBoxTokenEstimator: React.FC<SendBoxTokenEstimatorProps> = ({
  conversationId,
  costConversationId,
  position = 'top',
  modelKey,
  draftText,
  modelName,
  modelId,
  tokenUsage,
  cumulativeUsage,
  turnsUsage,
  contextLimit = 0,
}) => {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const locale = i18n?.language ?? 'en-US';
  const priceTable = useSyncExternalStore(subscribePriceTable, loadPriceTable, loadPriceTable);
  const { getSpendForRun } = useCostLedger();
  const ledgerConversationId = costConversationId ?? conversationId;
  const ledgerSpend = ledgerConversationId ? getSpendForRun(ledgerConversationId) : undefined;
  const resolvedModel = useMemo(
    () => resolvePricingModel([modelId, modelName], priceTable),
    [modelId, modelName, priceTable]
  );
  const [quotaPopoverVisible, setQuotaPopoverVisible] = useState(false);
  const [quotaSnapshot, setQuotaSnapshot] = useState<{ key: string; windows: ProviderQuota }>();
  const quotaKey = JSON.stringify([conversationId, modelKey]);
  const quota = quotaSnapshot?.key === quotaKey ? quotaSnapshot.windows : undefined;

  useEffect(() => {
    if (!quotaPopoverVisible || !conversationId) return;
    let active = true;
    const updateQuota = (windows: ProviderQuota) => {
      if (active) setQuotaSnapshot({ key: quotaKey, windows: Array.isArray(windows) ? windows : [] });
    };
    void conversation.getProviderQuota.invoke({ conversation_id: conversationId }).then(updateQuota, () => {
      updateQuota([]);
    });
    return () => {
      active = false;
    };
  }, [conversationId, quotaKey, quotaPopoverVisible]);

  const quotaRows = PROVIDER_QUOTA_WINDOWS.flatMap(([minutes, label]) => {
    const window = quota?.find(
      ({ windowMinutes, remainingPercent }) =>
        windowMinutes === minutes &&
        Number.isFinite(remainingPercent) &&
        remainingPercent >= 0 &&
        remainingPercent <= 100
    );
    return window ? [{ minutes, label, remainingPercent: window.remainingPercent }] : [];
  });

  const contextOnly =
    isContextOnlyUsage(tokenUsage) &&
    !Object.values(cumulativeUsage?.breakdown ?? {}).some((value) => typeof value === 'number' && value > 0);
  const activeUsage = contextOnly ? tokenUsage : (cumulativeUsage ?? tokenUsage ?? null);
  const turns = Object.values(turnsUsage ?? {});
  const unreportedTurns = turns.filter(isContextOnlyUsage).length;
  const metrics = useMemo(() => extractTokenMetrics(activeUsage), [activeUsage]);
  const priceEntry = useMemo(() => resolvePriceEntry(resolvedModel, priceTable), [resolvedModel, priceTable]);

  const estimatedSessionCost = useMemo(
    () => estimateUsageCost(resolvedModel, activeUsage, priceTable),
    [resolvedModel, activeUsage, priceTable]
  );
  const sessionCost =
    estimatedSessionCost && !estimatedSessionCost.estimated
      ? estimatedSessionCost
      : ledgerSpend && ledgerSpend.entryCount > 0
        ? { amount: ledgerSpend.totalSpend, currency: 'USD', estimated: true }
        : estimatedSessionCost;

  const draftTokens = useMemo(() => estimateTokenCount(draftText), [draftText]);
  const draftCost = useMemo(
    () => (draftTokens > 0 ? calculateCost(resolvedModel, draftTokens, 0, priceTable) : 0),
    [resolvedModel, draftTokens, priceTable]
  );

  const formattedSessionCost = sessionCost
    ? `${sessionCost.estimated ? '~' : ''}${formatCostAmount(
        { amount: sessionCost.amount, currency: sessionCost.currency },
        locale
      )}`
    : metrics.total > 0
      ? '—'
      : formatCost(0, { locale });

  const pillLabel = useMemo(() => {
    const tokenPart =
      metrics.total > 0
        ? `${activeUsage?.estimated ? '~' : ''}${formatTokenCount(metrics.total, locale)}`
        : draftTokens > 0
          ? `~${formatTokenCount(draftTokens, locale)}`
          : '0';
    const draftSuffix = metrics.total > 0 && draftTokens > 0 ? ` (+~${formatTokenCount(draftTokens, locale)})` : '';
    return `${tokenPart}${draftSuffix} · ${formattedSessionCost}`;
  }, [activeUsage?.estimated, metrics.total, draftTokens, formattedSessionCost, locale]);

  const contextTokens = tokenUsage?.context_tokens ?? cumulativeUsage?.context_tokens;
  const contextPercent =
    typeof contextTokens === 'number' && contextLimit > 0 ? Math.min(100, (contextTokens / contextLimit) * 100) : null;

  const popoverContent = (
    <div className='p-8px min-w-260px text-12px flex flex-col gap-6px'>
      <div className='flex items-center justify-between gap-8px pb-4px border-b border-b-solid border-b-base'>
        <span className='font-semibold text-t-primary'>
          {t('costs.sendBoxEstimator.title', { defaultValue: 'Session Token & Cost Estimate' })}
        </span>
        <span className='text-t-secondary truncate max-w-120px' title={resolvedModel}>
          {modelName || t('costs.sendBoxEstimator.defaultModel', { defaultValue: 'Default' })}
        </span>
      </div>

      <div className='flex flex-col gap-3px'>
        <div className='flex justify-between items-center text-t-primary font-medium'>
          <span>{t('costs.sendBoxEstimator.sessionCost', { defaultValue: 'Estimated session cost' })}</span>
          <span data-testid='sendbox-estimated-cost'>{formattedSessionCost}</span>
        </div>
        {unreportedTurns > 0 && turns.length > unreportedTurns && (
          <div className='text-11px text-t-secondary'>
            {t('conversation.contextUsage.recordedTurns', { count: turns.length - unreportedTurns })} ·{' '}
            {unreportedTurns} {t('conversation.contextUsage.notReported')}
          </div>
        )}
        <div className='flex justify-between items-center text-t-secondary'>
          <span>
            {contextOnly
              ? t('conversation.contextUsage.contextWindow')
              : t('conversation.contextUsage.total', { defaultValue: 'Total' })}
          </span>
          <span>{formatNumber(metrics.total, locale)}</span>
        </div>
        <div className='flex justify-between items-center text-t-secondary'>
          <span>{t('conversation.contextUsage.input', { defaultValue: 'Input' })}</span>
          <span>
            {activeUsage?.breakdown?.input_tokens === undefined || contextOnly
              ? '—'
              : formatNumber(metrics.input, locale)}
          </span>
        </div>
        <div className='flex justify-between items-center text-t-secondary'>
          <span>{t('conversation.contextUsage.output', { defaultValue: 'Output' })}</span>
          <span>
            {activeUsage?.breakdown?.output_tokens === undefined || contextOnly
              ? '—'
              : formatNumber(metrics.output, locale)}
          </span>
        </div>
        {metrics.cache > 0 && (
          <div className='flex justify-between items-center text-t-secondary'>
            <span>{t('conversation.contextUsage.cache', { defaultValue: 'Cache' })}</span>
            <span>{formatNumber(metrics.cache, locale)}</span>
          </div>
        )}
        {metrics.thought > 0 && (
          <div className='flex justify-between items-center text-t-secondary'>
            <span>{t('conversation.contextUsage.thought', { defaultValue: 'Thinking' })}</span>
            <span>{formatNumber(metrics.thought, locale)}</span>
          </div>
        )}
        {contextPercent !== null && (
          <div className='flex justify-between items-center text-t-secondary'>
            <span>{t('conversation.contextUsage.contextWindow', { defaultValue: 'Context' })}</span>
            <span>{contextPercent.toFixed(1)}%</span>
          </div>
        )}
      </div>

      {draftTokens > 0 && (
        <div className='pt-4px border-t border-t-solid border-b-base flex flex-col gap-2px'>
          <div className='flex justify-between items-center text-t-secondary'>
            <span>{t('costs.sendBoxEstimator.draftTokens', { defaultValue: 'Draft input' })}</span>
            <span>
              ~{formatNumber(draftTokens, locale)}
              {draftCost !== null && draftCost > 0
                ? ` (~${formatCostAmount({ amount: draftCost, currency: 'USD' }, locale)})`
                : ''}
            </span>
          </div>
        </div>
      )}

      <div className='pt-4px border-t border-t-solid border-b-base flex flex-col gap-5px'>
        <span className='font-medium text-t-primary'>{t('costs.quota.remainingTitle')}</span>
        {quotaRows.length === 0 && (
          <div className='text-11px text-t-secondary'>
            {conversationId && quota === undefined ? t('common.loading') : t('costs.quota.providerUnavailable')}
          </div>
        )}
        {quotaRows.map(({ minutes, label, remainingPercent }) => {
          const percentage = formatNumber(remainingPercent / 100, locale, {
            style: 'percent',
            maximumFractionDigits: 1,
          });

          return (
            <div key={minutes} className='flex items-center justify-between gap-8px text-11px'>
              <span className='text-t-secondary'>{t(label)}</span>
              <span className='tabular-nums text-t-primary'>{percentage}</span>
            </div>
          );
        })}
      </div>

      <div className='pt-4px border-t border-t-solid border-b-base text-11px text-t-tertiary flex justify-between gap-8px'>
        <span>{t('costs.sendBoxEstimator.ratesPerM', { defaultValue: 'Rates / 1M tok' })}</span>
        <span>
          In ${priceEntry.inputPricePerM} · Out ${priceEntry.outputPricePerM}
        </span>
      </div>
    </div>
  );

  return (
    <Popover
      content={popoverContent}
      position={position}
      trigger='hover'
      popupVisible={quotaPopoverVisible}
      onVisibleChange={(visible) => {
        if (!visible) setQuotaSnapshot(undefined);
        setQuotaPopoverVisible(visible);
      }}
    >
      <Button
        type='text'
        size='mini'
        shape='round'
        data-testid='sendbox-token-estimator'
        onClick={() => void navigate('/settings/costs')}
        className='sendbox-token-estimator-pill !px-12px !h-30px flex items-center gap-6px text-12px rounded-full'
      >
        <Finance size={14} theme='outline' className='shrink-0' />
        <span className='tabular-nums whitespace-nowrap'>{pillLabel}</span>
      </Button>
    </Popover>
  );
};
