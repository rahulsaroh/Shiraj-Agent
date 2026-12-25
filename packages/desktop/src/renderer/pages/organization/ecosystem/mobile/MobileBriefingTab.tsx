/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Card, Progress, Slider, Switch, Tag } from '@arco-design/web-react';
import { PauseOne, PlayOne, SunOne } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { adaptWorkloadForEnergy } from '@/common/ecosystem';

export type MobileBriefingTabProps = {
  verdictHeadline: string;
  autoActionsCount: number;
  waitingApprovalsCount: number;
  overnightSpendUsd: number;
  nightlyBudgetUsd: number;
  yesterdaySteps: number;
  yesterdayGymMinutes: number;
  pauseAll: boolean;
  initialEnergyPct?: number;
  onTogglePauseAll: (paused: boolean) => void;
  onEnergyChange: (energyPct: number) => void;
};

export const MobileBriefingTab: React.FC<MobileBriefingTabProps> = ({
  verdictHeadline,
  autoActionsCount,
  waitingApprovalsCount,
  overnightSpendUsd,
  nightlyBudgetUsd,
  yesterdaySteps,
  yesterdayGymMinutes,
  pauseAll,
  initialEnergyPct = 70,
  onTogglePauseAll,
  onEnergyChange,
}) => {
  const { t } = useTranslation();
  const [energy, setEnergy] = useState(initialEnergyPct);
  useEffect(() => {
    setEnergy(initialEnergyPct);
  }, [initialEnergyPct]);
  const energyPlan = adaptWorkloadForEnergy(energy);
  const spendPct = Math.min(100, Math.round((overnightSpendUsd / Math.max(0.01, nightlyBudgetUsd)) * 100));

  return (
    <div className='flex flex-col gap-3'>
      {/* Compact Living Sky Verdict Card */}
      <Card bordered className='rounded-xl bg-1 border-b-light' bodyStyle={{ padding: '14px' }}>
        <div className='flex items-start gap-2.5'>
          <div className='w-9 h-9 rounded-full bg-2 border border-b-light flex items-center justify-center text-primary shrink-0'>
            <SunOne size={18} />
          </div>
          <div className='min-w-0'>
            <div className='text-sm font-bold text-t-primary'>
              {t('ecosystem.mobile.briefingTitle', { defaultValue: 'Good Morning Briefing' })}
            </div>
            <div className='text-xs text-t-secondary mt-0.5'>{verdictHeadline}</div>
          </div>
        </div>
      </Card>

      {/* Global Pause All Safety Bar */}
      <Card bordered className='rounded-xl bg-1 border-b-light' bodyStyle={{ padding: '12px 14px' }}>
        <div className='flex items-center justify-between gap-2'>
          <div className='flex items-center gap-2 text-xs font-semibold text-t-primary'>
            {pauseAll ? <PauseOne size={15} /> : <PlayOne size={15} />}
            <span>
              {pauseAll
                ? t('ecosystem.automation.pausedBadge', { defaultValue: 'All Paused' })
                : t('ecosystem.automation.pauseAll', { defaultValue: 'Pause All Automations' })}
            </span>
          </div>
          <Switch
            checked={pauseAll}
            aria-label={t('ecosystem.automation.pauseAll', { defaultValue: 'Pause All' })}
            onChange={onTogglePauseAll}
          />
        </div>
      </Card>

      {/* 1-Second Morning Energy Slider */}
      <Card bordered className='rounded-xl bg-1 border-b-light' bodyStyle={{ padding: '12px 14px' }}>
        <div className='flex items-center justify-between text-xs mb-1'>
          <span className='font-semibold text-t-primary'>
            {t('ecosystem.briefing.morningEnergyLabel', { defaultValue: 'Morning Energy' })}
          </span>
          <Tag size='small' color={energyPlan.mode === 'peak' ? 'green' : energyPlan.mode === 'steady' ? 'arcoblue' : 'orangered'}>
            {energy}% · Top {energyPlan.recommendedTop3Cap}
          </Tag>
        </div>
        <Slider
          value={energy}
          min={0}
          max={100}
          step={5}
          onChange={(v) => setEnergy(Array.isArray(v) ? v[0] : v)}
          onAfterChange={(v) => onEnergyChange(Array.isArray(v) ? v[0] : v)}
        />
        <div className='text-[11px] text-t-secondary'>{energyPlan.guidance}</div>
      </Card>

      {/* Overnight & Yesterday Pulse Strip */}
      <div className='grid grid-cols-2 gap-2.5'>
        <Card bordered className='rounded-xl bg-1 border-b-light' bodyStyle={{ padding: '12px' }}>
          <div className='text-[11px] text-t-tertiary'>
            {t('ecosystem.mobile.overnightRuns', { defaultValue: 'Overnight Runs' })}
          </div>
          <div className='text-lg font-bold text-t-primary mt-0.5'>{autoActionsCount} auto</div>
          <div className='text-[11px] text-t-secondary'>{waitingApprovalsCount} waiting</div>
        </Card>

        <Card bordered className='rounded-xl bg-1 border-b-light' bodyStyle={{ padding: '12px' }}>
          <div className='text-[11px] text-t-tertiary'>
            {t('ecosystem.mobile.overnightSpend', { defaultValue: 'Overnight Spend' })}
          </div>
          <div className='text-lg font-bold text-t-primary mt-0.5'>${overnightSpendUsd.toFixed(2)}</div>
          <Progress percent={spendPct} size='small' showText={false} />
        </Card>

        <Card bordered className='rounded-xl bg-1 border-b-light' bodyStyle={{ padding: '12px' }}>
          <div className='text-[11px] text-t-tertiary'>
            {t('ecosystem.mobile.yesterdaySteps', { defaultValue: 'Yesterday Steps' })}
          </div>
          <div className='text-lg font-bold text-t-primary mt-0.5'>{yesterdaySteps.toLocaleString('en-US')}</div>
        </Card>

        <Card bordered className='rounded-xl bg-1 border-b-light' bodyStyle={{ padding: '12px' }}>
          <div className='text-[11px] text-t-tertiary'>
            {t('ecosystem.mobile.yesterdayGym', { defaultValue: 'Gym Mentor' })}
          </div>
          <div className='text-lg font-bold text-t-primary mt-0.5'>{yesterdayGymMinutes}m</div>
        </Card>
      </div>
    </div>
  );
};
