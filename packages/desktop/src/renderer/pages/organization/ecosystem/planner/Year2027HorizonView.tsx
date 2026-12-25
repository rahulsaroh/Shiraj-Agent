/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Button, Card, Tag } from '@arco-design/web-react';
import { Fire, Send, Target } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import {
  buildPolarBalanceWheel,
  buildRollingWeeksHeatmap,
  buildYearCountdownSparkline,
  type PolarBalanceWheelResult,
} from '@/common/ecosystem';
import { ActivityHeatmap } from '../charts/ActivityHeatmap';
import { MetricCardShell } from '../charts/MetricCardShell';
import { PolarBalanceWheel } from '../charts/PolarBalanceWheel';

export type WeeklyMentorLetterView = {
  weekStartDate: string;
  weekEndDate: string;
  headline: string;
  letterMarkdown: string;
  recommendedNextWeekActions: string[];
  balanceWheel?: PolarBalanceWheelResult;
};

export type Year2027HorizonViewProps = {
  referenceDateKey: string;
  activityValuesByDate: Record<string, number>;
  mentorLetter?: WeeklyMentorLetterView | null;
  stats2027: {
    habitsActive: number;
    workouts7d: number;
    appsTracked: number;
    channelsTracked: number;
    stepsToday: number;
    freelanceActive: number;
  };
  onAskJarvisPlan?: (prompt: string) => void;
};

export const Year2027HorizonView: React.FC<Year2027HorizonViewProps> = ({
  referenceDateKey,
  activityValuesByDate,
  mentorLetter,
  stats2027,
  onAskJarvisPlan,
}) => {
  const { t } = useTranslation();
  const [selectedPillarId, setSelectedPillarId] = useState<string | null>(null);

  const countdown = buildYearCountdownSparkline(referenceDateKey, 2027, activityValuesByDate);
  const heatmap52w = buildRollingWeeksHeatmap(activityValuesByDate, 52, referenceDateKey);

  const balanceWheel =
    mentorLetter?.balanceWheel ??
    buildPolarBalanceWheel([
      {
        id: 'health',
        label: 'Life & Health',
        currentScore: Math.min(100, stats2027.workouts7d * 20),
        previousScore: 60,
      },
      { id: 'habits', label: 'Habits', currentScore: Math.min(100, stats2027.habitsActive * 15), previousScore: 65 },
      { id: 'apps', label: 'Apps & Web', currentScore: Math.min(100, stats2027.appsTracked * 25), previousScore: 55 },
      {
        id: 'growth',
        label: 'YouTube & IG',
        currentScore: Math.min(100, stats2027.channelsTracked * 30),
        previousScore: 50,
      },
      {
        id: 'freelance',
        label: 'Freelance',
        currentScore: Math.min(100, stats2027.freelanceActive * 25),
        previousScore: 60,
      },
    ]);

  const numberMosaic = [
    { label: t('ecosystem.planner.numHabits', { defaultValue: 'Active Habits' }), value: stats2027.habitsActive },
    { label: t('ecosystem.planner.numWorkouts', { defaultValue: 'Workouts (7d)' }), value: stats2027.workouts7d },
    { label: t('ecosystem.planner.numApps', { defaultValue: 'Apps & Web' }), value: stats2027.appsTracked },
    {
      label: t('ecosystem.planner.numChannels', { defaultValue: 'YT / IG Channels' }),
      value: stats2027.channelsTracked,
    },
    { label: t('ecosystem.planner.numLeads', { defaultValue: 'Active Deals' }), value: stats2027.freelanceActive },
    { label: t('ecosystem.planner.numWeeksLeft', { defaultValue: '2027 Weeks Left' }), value: countdown.weeksLeft },
  ];

  return (
    <div className='flex flex-col gap-4'>
      {/* 52-Week Energy Matrix + Polar Life & Business Balance Wheel */}
      <div className='grid grid-cols-1 xl:grid-cols-3 gap-4'>
        <div className='xl:col-span-2'>
          <MetricCardShell
            title={t('ecosystem.planner.energyMatrixTitle', {
              defaultValue: `52-Week Energy Matrix · ${countdown.weeksLeft} WEEKS LEFT`,
            })}
            icon={<Fire size={15} />}
            verdict={countdown.footerLabel}
            provenance={{ sourceLabel: 'Unified Habit & Workout Activity', status: 'live' }}
          >
            <ActivityHeatmap
              mode='weeks'
              heatmap={heatmap52w}
              unitLabel={t('ecosystem.charts.points', { defaultValue: 'points' })}
              accent='success'
            />
          </MetricCardShell>
        </div>

        <MetricCardShell
          title={t('ecosystem.planner.balanceWheelTitle', { defaultValue: '2027 Balance Wheel' })}
          icon={<Target size={15} />}
          verdict={
            balanceWheel.weakestPillar
              ? t('ecosystem.planner.weakestPillarHint', {
                  defaultValue: `Focus lever: ${balanceWheel.weakestPillar.label} (${balanceWheel.weakestPillar.currentScore}/100)`,
                })
              : undefined
          }
          provenance={{ sourceLabel: 'Dotted contour = previous period', status: 'live' }}
        >
          <PolarBalanceWheel
            wheel={balanceWheel}
            selectedPillarId={selectedPillarId}
            onSelectPillar={setSelectedPillarId}
          />
        </MetricCardShell>
      </div>

      {/* 2027 IN NUMBERS Mosaic */}
      <Card bordered className='rounded-xl bg-1 border-b-light' bodyStyle={{ padding: '14px 16px' }}>
        <div className='text-xs font-semibold uppercase tracking-wider text-t-tertiary mb-3'>
          {t('ecosystem.planner.inNumbersHeading', { defaultValue: '2027 IN NUMBERS' })}
        </div>
        <div className='grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5'>
          {numberMosaic.map((tile) => (
            <div key={tile.label} className='p-3 rounded-lg bg-2 border border-b-light text-center'>
              <div className='text-xl font-bold text-t-primary'>{tile.value}</div>
              <div className='text-[11px] text-t-secondary mt-0.5'>{tile.label}</div>
            </div>
          ))}
        </div>
      </Card>

      {/* AI Weekly Mentor Letter Card with "Let Jarvis plan it" */}
      <MetricCardShell
        title={t('ecosystem.planner.mentorLetterTitle', { defaultValue: 'AI Weekly Mentor Letter' })}
        icon={<Send size={15} />}
        verdict={
          mentorLetter?.headline ??
          t('ecosystem.planner.mentorLetterFallback', {
            defaultValue: 'Weekly executive reflection synthesizing work execution, workouts, and habits.',
          })
        }
        headerExtra={
          <Button
            size='mini'
            type='primary'
            onClick={() =>
              onAskJarvisPlan?.(
                `Use my Weekly Mentor Letter to build next week Top 3 priorities: ${mentorLetter?.headline ?? '2027 Weekly Reset'}`
              )
            }
          >
            {t('ecosystem.planner.letJarvisPlan', { defaultValue: 'Let Jarvis plan it' })}
          </Button>
        }
        provenance={{ sourceLabel: 'Root CEO Mentor Engine', status: 'live' }}
      >
        <div className='flex flex-col gap-2 text-xs text-t-secondary'>
          {(mentorLetter?.recommendedNextWeekActions ?? []).length > 0 ? (
            <div className='flex flex-col gap-1.5'>
              {mentorLetter!.recommendedNextWeekActions.map((action) => (
                <div
                  key={action}
                  className='p-2 rounded bg-2 border border-b-light text-t-primary flex items-center gap-2'
                >
                  <Tag size='small' color='arcoblue'>
                    Next
                  </Tag>
                  <span>{action}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className='p-2.5 rounded bg-2 border border-b-light'>
              {t('ecosystem.planner.mentorLetterEmpty', {
                defaultValue:
                  'Run Sunday Reset or log this week’s habits and check-ins to generate your Mentor Letter.',
              })}
            </div>
          )}
        </div>
      </MetricCardShell>
    </div>
  );
};
