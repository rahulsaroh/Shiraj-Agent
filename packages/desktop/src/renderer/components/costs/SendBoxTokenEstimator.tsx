/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { estimateTokenCount, extractTokenMetrics, isContextOnlyUsage, sumTokenUsages } from '@/common/chat/tokenUsage';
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
import { useOptionalTeamTabs } from '@/renderer/pages/team/hooks/TeamTabsContext';
import { formatNumber } from '@/renderer/services/i18n/format';
import { Button, Popover } from '@arco-design/web-react';
import { Finance } from '@icon-park/react';
import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';

export type SendBoxTeammateUsageInput = {
  id: string;
  name: string;
  isLeader?: boolean;
  conversationId?: string;
  conversationIds?: string[];
  modelId?: string;
  modelName?: string;
  color?: string;
  /** Optional pre-aggregated token usage fallback (e.g., from Org store conversations). */
  tokenUsage?: TokenUsageData | null;
};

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
  /** Optional team roster for displaying per-teammate token usage & cost columns on the right. */
  teammates?: SendBoxTeammateUsageInput[];
};

type HydratedConversationUsage = {
  usage: TokenUsageData | null;
  model?: string;
};

type ConversationUsageExtra = {
  turns_token_usage?: Record<string, TokenUsageData>;
  cumulativeTokenUsage?: TokenUsageData;
  cumulative_token_usage?: TokenUsageData;
  lastTokenUsage?: TokenUsageData;
  last_token_usage?: TokenUsageData;
  current_model_id?: string;
  currentModelId?: string;
};

const EMPTY_SPEND = {
  totalSpend: 0,
  hasUnknown: false,
  entryCount: 0,
  totalInputTokens: 0,
  totalOutputTokens: 0,
  totalCachedTokens: 0,
  totalThoughtTokens: 0,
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
  teammates,
}) => {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const locale = i18n?.language ?? 'en-US';
  const priceTable = useSyncExternalStore(subscribePriceTable, loadPriceTable, loadPriceTable);
  const { getSpendForRun, getSpendForRuns } = useCostLedger();
  const teamTabs = useOptionalTeamTabs();
  const ledgerConversationId = costConversationId ?? conversationId;
  const ledgerSpend = ledgerConversationId ? getSpendForRun(ledgerConversationId) : undefined;
  const resolvedModel = useMemo(
    () => resolvePricingModel([modelId, modelName], priceTable),
    [modelId, modelName, priceTable]
  );
  const [quotaPopoverVisible, setQuotaPopoverVisible] = useState(false);
  const [quotaSnapshot, setQuotaSnapshot] = useState<{ key: string; windows: ProviderQuota }>();
  const [hydratedTeammateUsage, setHydratedTeammateUsage] = useState<Record<string, HydratedConversationUsage>>({});
  const quotaKey = JSON.stringify([conversationId, modelKey]);
  const quota = quotaSnapshot?.key === quotaKey ? quotaSnapshot.windows : undefined;

  const teammateRoster = useMemo<SendBoxTeammateUsageInput[]>(() => {
    if (teammates && teammates.length > 0) return teammates;
    if (teamTabs && teamTabs.assistants.length > 0) {
      return teamTabs.assistants.map((assistant) => ({
        id: assistant.slot_id,
        name: assistant.assistant_name,
        isLeader: assistant.role === 'leader',
        conversationId: assistant.conversation_id,
        modelName: assistant.model,
        color: teamTabs.colorOf(assistant.slot_id),
      }));
    }
    return [];
  }, [teammates, teamTabs]);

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

  useEffect(() => {
    if (!quotaPopoverVisible || teammateRoster.length === 0) return;
    const missingConvIds = teammateRoster
      .map((member) => member.conversationId)
      .filter((convId): convId is string => {
        if (!convId) return false;
        if (convId === conversationId || convId === ledgerConversationId) return false;
        if (hydratedTeammateUsage[convId] !== undefined) return false;
        return getSpendForRun(convId).entryCount === 0;
      });
    if (missingConvIds.length === 0) return;

    let active = true;
    void Promise.all(
      missingConvIds.map(async (convId): Promise<readonly [string, HydratedConversationUsage]> => {
        const conv = await conversation.get.invoke({ id: convId }).catch((): null => null);
        if (!conv) return [convId, { usage: null }];
        const extra = conv.extra as ConversationUsageExtra | undefined;
        const turnsMap = extra?.turns_token_usage ?? {};
        const validTurns = Object.fromEntries(
          Object.entries(turnsMap).filter(([, turn]) => turn && !isContextOnlyUsage(turn))
        );
        const usage =
          Object.keys(validTurns).length > 0
            ? sumTokenUsages(validTurns)
            : (extra?.cumulativeTokenUsage ??
              extra?.cumulative_token_usage ??
              extra?.lastTokenUsage ??
              extra?.last_token_usage ??
              null);
        const model =
          extra?.current_model_id ??
          extra?.currentModelId ??
          ((conv as { model?: { use_model?: string } }).model?.use_model || undefined);
        return [convId, { usage, model }] as const;
      })
    ).then((entries) => {
      if (!active) return;
      setHydratedTeammateUsage((prev) => {
        const next = { ...prev };
        for (const [convId, snapshot] of entries) {
          next[convId] = snapshot;
        }
        return next;
      });
    });

    return () => {
      active = false;
    };
  }, [
    quotaPopoverVisible,
    teammateRoster,
    conversationId,
    ledgerConversationId,
    hydratedTeammateUsage,
    getSpendForRun,
  ]);

  const contextTokens = tokenUsage?.context_tokens ?? cumulativeUsage?.context_tokens;
  const contextPercent =
    typeof contextTokens === 'number' && contextLimit > 0 ? Math.min(100, (contextTokens / contextLimit) * 100) : null;

  const teammateRows = useMemo(() => {
    if (teammateRoster.length === 0) return [];
    return teammateRoster.map((member) => {
      const runIds = Array.from(
        new Set([member.conversationId, ...(member.conversationIds ?? [])].filter((id): id is string => Boolean(id)))
      );
      const spend =
        runIds.length > 1 ? getSpendForRuns(runIds) : runIds.length === 1 ? getSpendForRun(runIds[0]) : EMPTY_SPEND;
      const ledgerTokens =
        spend.totalInputTokens + spend.totalOutputTokens + spend.totalCachedTokens + spend.totalThoughtTokens;

      const isCurrentTab = Boolean(
        (member.conversationId &&
          (member.conversationId === conversationId || member.conversationId === ledgerConversationId)) ||
        (member.conversationIds &&
          ((conversationId && member.conversationIds.includes(conversationId)) ||
            (ledgerConversationId && member.conversationIds.includes(ledgerConversationId))))
      );

      let tokens = ledgerTokens;
      let costAmount: number | null =
        spend.entryCount > 0
          ? spend.hasUnknown && spend.totalSpend === 0 && ledgerTokens > 0
            ? null
            : spend.totalSpend
          : 0;
      let estimated = spend.entryCount > 0 && spend.totalSpend > 0;

      if (isCurrentTab && (metrics.total > tokens || (metrics.total === tokens && sessionCost))) {
        tokens = metrics.total;
        costAmount = sessionCost ? sessionCost.amount : tokens > 0 ? null : 0;
        estimated = Boolean(sessionCost?.estimated);
      } else if (spend.entryCount === 0) {
        const hydrated = member.conversationId ? hydratedTeammateUsage[member.conversationId] : undefined;
        const fallbackUsage = hydrated?.usage ?? member.tokenUsage ?? null;
        if (fallbackUsage) {
          const fallbackMetrics = extractTokenMetrics(fallbackUsage);
          tokens = fallbackMetrics.total;
          const memberModel = resolvePricingModel(
            [member.modelId, hydrated?.model, member.modelName, modelId, modelName],
            priceTable
          );
          const fallbackCost = estimateUsageCost(memberModel, fallbackUsage, priceTable);
          costAmount = fallbackCost ? fallbackCost.amount : tokens > 0 ? null : 0;
          estimated = Boolean(fallbackCost?.estimated);
        }
      }

      const formattedCost =
        costAmount === null
          ? '—'
          : tokens === 0 && costAmount === 0
            ? formatCost(0, { locale })
            : `${estimated ? '~' : ''}${formatCostAmount({ amount: costAmount, currency: 'USD' }, locale)}`;

      return {
        id: member.id,
        name: member.name,
        isLeader: Boolean(member.isLeader),
        color: member.color,
        isCurrentTab,
        tokens,
        costAmount,
        estimated,
        formattedTokens: tokens > 0 ? formatTokenCount(tokens, locale) : '0',
        formattedCost,
      };
    });
  }, [
    teammateRoster,
    getSpendForRun,
    getSpendForRuns,
    conversationId,
    ledgerConversationId,
    metrics.total,
    sessionCost,
    hydratedTeammateUsage,
    modelId,
    modelName,
    priceTable,
    locale,
  ]);

  const hasTeammates = teammateRows.length > 0;
  const teamTotalTokens = useMemo(() => teammateRows.reduce((sum, row) => sum + row.tokens, 0), [teammateRows]);
  const teamTotalCostAmount = useMemo(
    () => teammateRows.reduce((sum, row) => sum + (row.costAmount ?? 0), 0),
    [teammateRows]
  );
  const teamTotalFormattedCost = useMemo(() => {
    const allUnpriced = teamTotalTokens > 0 && teammateRows.every((row) => row.tokens === 0 || row.costAmount === null);
    if (allUnpriced) return '—';
    if (teamTotalTokens === 0 && teamTotalCostAmount === 0) return formatCost(0, { locale });
    const anyEstimated = teammateRows.some((row) => row.estimated && (row.costAmount ?? 0) > 0);
    return `${anyEstimated ? '~' : ''}${formatCostAmount({ amount: teamTotalCostAmount, currency: 'USD' }, locale)}`;
  }, [teammateRows, teamTotalTokens, teamTotalCostAmount, locale]);

  const leftBreakdownColumn = (
    <div className={hasTeammates ? 'w-260px shrink-0 flex flex-col gap-6px' : 'flex flex-col gap-6px'}>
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

  const popoverContent = hasTeammates ? (
    <div className='p-8px text-12px flex items-stretch gap-12px'>
      {leftBreakdownColumn}
      <div
        data-testid='sendbox-teammates-panel'
        className='border-l border-l-solid border-b-base pl-12px min-w-260px max-w-320px flex flex-col justify-between gap-6px'
      >
        <div className='flex flex-col gap-6px min-h-0'>
          <div className='flex items-center justify-between gap-12px pb-4px border-b border-b-solid border-b-base'>
            <span className='font-semibold text-t-primary'>
              {t('costs.sendBoxEstimator.teammatesCol', { defaultValue: 'Teammates' })}
            </span>
            <span className='font-medium text-t-secondary whitespace-nowrap'>
              {t('costs.sendBoxEstimator.tokensAndCostCol', { defaultValue: 'Tokens & Cost' })}
            </span>
          </div>
          <div className='max-h-[220px] overflow-y-auto flex flex-col gap-4px pr-2px'>
            {teammateRows.map((row) => (
              <div
                key={row.id}
                data-testid={`sendbox-teammate-row-${row.id}`}
                className='flex items-center justify-between gap-12px text-12px'
              >
                <div className='flex items-center gap-6px min-w-0'>
                  <span
                    aria-hidden
                    className='size-6px rounded-full shrink-0 bg-t-tertiary'
                    style={row.color ? { backgroundColor: row.color } : undefined}
                  />
                  <span
                    className={
                      row.isCurrentTab || row.isLeader
                        ? 'font-medium text-t-primary truncate'
                        : 'text-t-secondary truncate'
                    }
                    title={row.name}
                  >
                    {row.name}
                  </span>
                  {row.isLeader && (
                    <span className='text-10px px-4px py-0.5px rounded bg-fill-2 text-t-secondary shrink-0 leading-tight'>
                      {t('costs.sendBoxEstimator.leadBadge', { defaultValue: 'Lead' })}
                    </span>
                  )}
                </div>
                <span className='tabular-nums whitespace-nowrap shrink-0 text-t-primary'>
                  {row.formattedTokens} · {row.formattedCost}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div
          data-testid='sendbox-teammates-total'
          className='pt-4px border-t border-t-solid border-b-base flex items-center justify-between gap-12px font-medium text-t-primary'
        >
          <span>{t('costs.sendBoxEstimator.teamTotal', { defaultValue: 'Team Total' })}</span>
          <span className='tabular-nums whitespace-nowrap'>
            {teamTotalTokens > 0 ? formatTokenCount(teamTotalTokens, locale) : '0'} · {teamTotalFormattedCost}
          </span>
        </div>
      </div>
    </div>
  ) : (
    <div className='p-8px min-w-260px text-12px'>{leftBreakdownColumn}</div>
  );

  return (
    <Popover
      content={popoverContent}
      position={position}
      trigger='hover'
      style={hasTeammates ? { maxWidth: 'min(640px, 92vw)' } : undefined}
      popupVisible={quotaPopoverVisible}
      onVisibleChange={(visible) => {
        if (!visible) {
          setQuotaSnapshot(undefined);
          setHydratedTeammateUsage({});
        }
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
