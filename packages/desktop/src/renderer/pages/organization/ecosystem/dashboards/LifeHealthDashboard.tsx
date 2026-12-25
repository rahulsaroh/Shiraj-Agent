/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Card, InputNumber, Radio, Tag } from '@arco-design/web-react';
import { Cpu, Cup, Heart, Moon, Play, Pause, Sport } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import {
  buildYearInPixelsGrid,
  type MountainClimbHabitStatus,
  type ReadinessScoreResult,
  type RollingWeeksHeatmap,
} from '@/common/ecosystem';
import type { EcoHealthDailyLog, EcoStepsDaily } from '@/common/ecosystem/types';
import { ActivityHeatmap } from '../charts/ActivityHeatmap';
import { DualOverlayChart } from '../charts/DualOverlayChart';
import { ECOSYSTEM_PALETTE_VARS } from '../charts/echartsSetup';
import { MetricCardShell, type MetricTimeframe } from '../charts/MetricCardShell';
import { PaceVelocityGauge } from '../charts/PaceVelocityGauge';
import { useLifeHealthDashboard } from '../store';

type LifeHealthPayloadShape = {
  dateKey: string;
  todayHealth: EcoHealthDailyLog | null;
  todaySteps: EcoStepsDaily | null;
  readiness: ReadinessScoreResult;
  habits: MountainClimbHabitStatus[];
  heatmap38w: RollingWeeksHeatmap;
  recentWorkoutsCount7d: number;
};

const MOOD_LEVELS = [
  { score: 1, label: 'Low' },
  { score: 2, label: 'Tired' },
  { score: 3, label: 'Steady' },
  { score: 4, label: 'Good' },
  { score: 5, label: 'Peak' },
];

const AI_SPECIALISTS = [
  {
    id: 'coach',
    role: 'Coach',
    focus: 'Progressive overload, Gym Mentor volume & step pacing',
    status: 'Ready',
  },
  {
    id: 'recovery',
    role: 'Recovery',
    focus: 'Sleep debt, HRV/readiness guardrails & mobility reset',
    status: 'Monitoring',
  },
  {
    id: 'mindset',
    role: 'Mindset',
    focus: 'Mood journal patterns, 4-7-8 reset & shame-free consistency',
    status: 'Active',
  },
];

type BreathPhase = { label: string; seconds: number };
const BREATH_CYCLE: BreathPhase[] = [
  { label: 'Inhale gently', seconds: 4 },
  { label: 'Hold softly', seconds: 7 },
  { label: 'Exhale slowly', seconds: 8 },
];

export const LifeHealthDashboard: React.FC = () => {
  const { t } = useTranslation();
  const { dashboard, recordDailyCheckin } = useLifeHealthDashboard();
  const payload = dashboard.data as LifeHealthPayloadShape | null;

  const [timeframe, setTimeframe] = useState<MetricTimeframe>('30d');
  const [heatmapView, setHeatmapView] = useState<'weeks' | 'pixels'>('weeks');
  const [moodScore, setMoodScore] = useState<number>(payload?.todayHealth?.moodScore ?? 4);
  const [energyScore, setEnergyScore] = useState<number>(payload?.todayHealth?.energyScore ?? 4);
  const [sleepHours, setSleepHours] = useState<number>(payload?.todayHealth?.sleepHours ?? 7.5);
  const [waterGlasses, setWaterGlasses] = useState<number>(payload?.todayHealth?.waterGlasses ?? 4);
  const [prescriptionApplied, setPrescriptionApplied] = useState<boolean>(false);
  const [savingCheckin, setSavingCheckin] = useState<boolean>(false);

  // 4-7-8 Breathing Reset Pacer
  const [breathingActive, setBreathingActive] = useState<boolean>(false);
  const [breathStepIdx, setBreathStepIdx] = useState<number>(0);
  const [breathCountdown, setBreathCountdown] = useState<number>(BREATH_CYCLE[0].seconds);

  useEffect(() => {
    if (payload?.todayHealth) {
      if (payload.todayHealth.moodScore != null) setMoodScore(payload.todayHealth.moodScore);
      if (payload.todayHealth.energyScore != null) setEnergyScore(payload.todayHealth.energyScore);
      if (payload.todayHealth.sleepHours != null) setSleepHours(payload.todayHealth.sleepHours);
      setWaterGlasses(payload.todayHealth.waterGlasses);
    }
  }, [payload?.todayHealth]);

  useEffect(() => {
    if (!breathingActive) return;
    const timer = setInterval(() => {
      setBreathCountdown((prev) => {
        if (prev > 1) return prev - 1;
        setBreathStepIdx((idx) => {
          const nextIdx = (idx + 1) % BREATH_CYCLE.length;
          setBreathCountdown(BREATH_CYCLE[nextIdx].seconds);
          return nextIdx;
        });
        return 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [breathingActive]);

  const readiness: ReadinessScoreResult = payload?.readiness ?? {
    score: 72,
    band: 'ready',
    factors: { sleepPct: 78, movementPct: 74, moodEnergyPct: 70, habitsPct: 72 },
    summary: 'Aim for a focused 45m strength session and 8,000+ steps today.',
  };

  const todaySteps = payload?.todaySteps?.steps ?? payload?.todayHealth?.steps ?? 0;
  const stepsGoal = Math.max(1, payload?.todaySteps?.goalSteps ?? 8000);
  const filledStepDots = Math.min(10, Math.round((todaySteps / stepsGoal) * 10));
  const exerciseMinutes = payload?.todayHealth?.exerciseMinutes ?? 0;

  const yearPixelsGrid = useMemo(() => {
    const year = Number((payload?.dateKey ?? '2027-01-01').slice(0, 4)) || 2027;
    const dailyValues: Record<string, number> = {};
    for (const cell of payload?.heatmap38w?.cells ?? []) {
      dailyValues[cell.dateKey] = cell.value;
    }
    if (payload?.dateKey && moodScore) {
      dailyValues[payload.dateKey] = moodScore;
    }
    return buildYearInPixelsGrid(dailyValues, year);
  }, [payload?.dateKey, payload?.heatmap38w, moodScore]);

  const weeklyActivitySeries = useMemo(() => {
    const recent = (payload?.heatmap38w?.cells ?? []).slice(-7);
    if (recent.length === 0) {
      return {
        labels: [payload?.dateKey ?? 'Today'],
        minutes: [exerciseMinutes],
        steps: [todaySteps],
      };
    }
    return {
      labels: recent.map((c) => c.dateKey.slice(5)),
      minutes: recent.map((c, idx) => (idx === recent.length - 1 ? exerciseMinutes : c.value * 12)),
      steps: recent.map((c, idx) => (idx === recent.length - 1 ? todaySteps : c.value * 1500)),
    };
  }, [payload?.heatmap38w, payload?.dateKey, exerciseMinutes, todaySteps]);

  const handleSaveCheckin = async (overrides?: {
    water?: number;
    sleep?: number;
    mood?: number;
    energy?: number;
  }): Promise<void> => {
    setSavingCheckin(true);
    try {
      await recordDailyCheckin({
        dateKey: payload?.dateKey,
        moodScore: overrides?.mood ?? moodScore,
        energyScore: overrides?.energy ?? energyScore,
        sleepHours: overrides?.sleep ?? sleepHours,
        waterGlasses: overrides?.water ?? waterGlasses,
        source: 'aionui',
      });
    } finally {
      setSavingCheckin(false);
    }
  };

  const handlePourGlass = (): void => {
    const next = waterGlasses + 1;
    setWaterGlasses(next);
    void handleSaveCheckin({ water: next });
  };

  const handleApplyPrescription = async (): Promise<void> => {
    await handleSaveCheckin();
    setPrescriptionApplied(true);
  };

  const currentBreath = BREATH_CYCLE[breathStepIdx];

  return (
    <div className='flex flex-col gap-4 w-full'>
      {/* Header */}
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div className='flex items-center gap-2'>
          <Heart size={18} className='text-primary' />
          <div>
            <h2 className='text-base font-bold text-t-primary m-0'>
              {t('ecosystem.life.title', { defaultValue: 'Life & Health Department OS' })}
            </h2>
            <p className='text-xs text-t-secondary m-0'>
              {t('ecosystem.life.subtitle', {
                defaultValue: 'Morning readiness, Gym Mentor workouts, Wear OS steps, mood journal & recovery tools.',
              })}
            </p>
          </div>
        </div>
      </div>

      {/* Morning Readiness Hero + 1-Click AI Prescription CTA (#16) */}
      <MetricCardShell
        title={t('ecosystem.life.readinessHero', { defaultValue: 'Morning Readiness & AI Prescription' })}
        icon={<Heart size={15} />}
        headerExtra={
          <Tag
            size='small'
            color={readiness.band === 'optimal' ? 'green' : readiness.band === 'ready' ? 'arcoblue' : 'orangered'}
          >
            {readiness.band.toUpperCase()}
          </Tag>
        }
        provenance={{
          sourceLabel: 'Gym Mentor Sheet · Watch Steps · Daily Check-in',
          status: payload?.todayHealth || payload?.todaySteps ? 'live' : 'unconnected',
        }}
      >
        <div className='grid grid-cols-1 md:grid-cols-[150px_1fr] gap-4 items-center'>
          <PaceVelocityGauge
            variant='ring'
            score={readiness.score}
            label={t('ecosystem.life.readinessScore', { defaultValue: 'Readiness' })}
            subtitle={`${payload?.recentWorkoutsCount7d ?? 0} workouts (7d)`}
            tone={readiness.band === 'optimal' ? 'success' : readiness.band === 'ready' ? 'primary' : 'warning'}
          />

          <div className='flex flex-col gap-3'>
            <div className='text-sm font-medium text-t-primary'>{readiness.summary}</div>
            <div className='flex flex-wrap items-center gap-2'>
              <Button
                type='primary'
                size='small'
                loading={savingCheckin}
                onClick={() => void handleApplyPrescription()}
              >
                {prescriptionApplied
                  ? t('ecosystem.life.prescriptionApplied', { defaultValue: 'AI Prescription Applied Today' })
                  : t('ecosystem.life.applyPrescription', { defaultValue: 'Apply 1-Click AI Prescription' })}
              </Button>
              <Tag size='small'>Sleep {sleepHours}h</Tag>
              <Tag size='small'>Exercise {exerciseMinutes}m</Tag>
              <Tag size='small'>{todaySteps.toLocaleString()} steps</Tag>
            </div>
            {prescriptionApplied && (
              <Alert
                type='success'
                content={t('ecosystem.life.prescriptionSaved', {
                  defaultValue: 'Synced readiness check-in into Today Plan & Life Department log.',
                })}
              />
            )}
          </div>
        </div>
      </MetricCardShell>

      {/* Exercise Minutes & Steps Chart + 10-Dot Steps Progress Row */}
      <div className='grid grid-cols-1 lg:grid-cols-12 gap-4'>
        <div className='lg:col-span-7'>
          <MetricCardShell
            title={t('ecosystem.life.movementChart', { defaultValue: 'Exercise Minutes & Steps Correlation' })}
            icon={<Sport size={15} />}
            timeframe={timeframe}
            onCycleTimeframe={setTimeframe}
            provenance={{
              sourceLabel: 'Gym Mentor Sheet · Watch Steps',
              status: todaySteps > 0 || exerciseMinutes > 0 ? 'live' : 'unconnected',
            }}
          >
            <div className='flex flex-col gap-3'>
              <DualOverlayChart
                labels={weeklyActivitySeries.labels}
                barSeries={{
                  name: t('ecosystem.life.exerciseMinSeries', { defaultValue: 'Exercise (min)' }),
                  data: weeklyActivitySeries.minutes,
                }}
                lineSeries={{
                  name: t('ecosystem.life.stepsSeries', { defaultValue: 'Steps' }),
                  data: weeklyActivitySeries.steps,
                }}
                goalTarget={{ label: '45m', value: 45 }}
                height={210}
                ariaLabel='Exercise minutes and daily steps overlay chart'
              />

              {/* 10-Dot Steps Progress Row */}
              <div className='flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-2 border border-b-light'>
                <div className='flex items-center gap-1.5' aria-label={`Steps progress: ${todaySteps} of ${stepsGoal}`}>
                  {Array.from({ length: 10 }, (_, idx) => (
                    <span
                      key={idx}
                      className='inline-block w-3 h-3 rounded-full'
                      style={{
                        backgroundColor:
                          idx < filledStepDots ? ECOSYSTEM_PALETTE_VARS.success : ECOSYSTEM_PALETTE_VARS.bgTrack,
                      }}
                    />
                  ))}
                </div>
                <span className='text-xs font-medium text-t-primary'>
                  {todaySteps.toLocaleString()} / {stepsGoal.toLocaleString()}{' '}
                  {t('ecosystem.life.stepsUnit', { defaultValue: 'steps' })}
                </span>
              </div>
            </div>
          </MetricCardShell>
        </div>

        {/* Tactile 5-Point Mood & Energy + Sleep + Hydration + 4-7-8 Breathing Pacer */}
        <div className='lg:col-span-5 flex flex-col gap-4'>
          <MetricCardShell
            title={t('ecosystem.life.checkinTitle', { defaultValue: 'Mood, Energy, Sleep & Hydration' })}
            provenance={{
              sourceLabel: 'Habit Flow Mood_Log · Tactile Check-in',
              status: 'live',
            }}
          >
            <div className='flex flex-col gap-3'>
              <div>
                <div className='text-[11px] font-medium text-t-secondary mb-1'>
                  {t('ecosystem.life.moodLabel', { defaultValue: 'Mental State / Mood (1–5)' })}
                </div>
                <div className='flex flex-wrap gap-1.5'>
                  {MOOD_LEVELS.map((m) => (
                    <Button
                      key={m.score}
                      size='mini'
                      type={moodScore === m.score ? 'primary' : 'secondary'}
                      onClick={() => {
                        setMoodScore(m.score);
                        void handleSaveCheckin({ mood: m.score });
                      }}
                    >
                      {m.score} · {m.label}
                    </Button>
                  ))}
                </div>
              </div>

              <div>
                <div className='text-[11px] font-medium text-t-secondary mb-1'>
                  {t('ecosystem.life.energyLabel', { defaultValue: 'Energy Level (1–5)' })}
                </div>
                <div className='flex flex-wrap gap-1.5'>
                  {[1, 2, 3, 4, 5].map((lvl) => (
                    <Button
                      key={lvl}
                      size='mini'
                      type={energyScore === lvl ? 'primary' : 'secondary'}
                      onClick={() => {
                        setEnergyScore(lvl);
                        void handleSaveCheckin({ energy: lvl });
                      }}
                    >
                      {lvl}/5
                    </Button>
                  ))}
                </div>
              </div>

              <div className='grid grid-cols-2 gap-2.5 pt-1'>
                <div className='p-2.5 rounded-lg bg-2 border border-b-light flex flex-col gap-1.5'>
                  <div className='flex items-center gap-1.5 text-xs font-medium text-t-primary'>
                    <Moon size={13} className='text-primary' />
                    <span>{t('ecosystem.life.sleepWidget', { defaultValue: 'Sleep (hrs)' })}</span>
                  </div>
                  <InputNumber
                    size='small'
                    min={0}
                    max={16}
                    step={0.5}
                    value={sleepHours}
                    onChange={(val) => {
                      const next = typeof val === 'number' ? val : 7.5;
                      setSleepHours(next);
                      void handleSaveCheckin({ sleep: next });
                    }}
                  />
                </div>

                <div className='p-2.5 rounded-lg bg-2 border border-b-light flex flex-col justify-between gap-1.5'>
                  <div className='flex items-center justify-between text-xs font-medium text-t-primary'>
                    <span className='inline-flex items-center gap-1'>
                      <Cup size={13} className='text-primary' />
                      {t('ecosystem.life.hydrationWidget', { defaultValue: 'Hydration' })}
                    </span>
                    <Tag size='small' color='arcoblue'>
                      {waterGlasses} / 8
                    </Tag>
                  </div>
                  <Button size='mini' type='outline' onClick={handlePourGlass}>
                    {t('ecosystem.life.pourGlass', { defaultValue: '+ Pour a glass' })}
                  </Button>
                </div>
              </div>

              {/* 4-7-8 Breathing Reset Pacer (#03, #15) */}
              <div className='p-2.5 rounded-lg bg-2 border border-b-light flex items-center justify-between gap-2'>
                <div className='flex flex-col'>
                  <span className='text-xs font-semibold text-t-primary'>
                    {t('ecosystem.life.breathingTitle', { defaultValue: '4-7-8 Breathing Reset Pacer' })}
                  </span>
                  <span className='text-[11px] text-t-secondary'>
                    {breathingActive
                      ? `${currentBreath.label} · ${breathCountdown}s`
                      : t('ecosystem.life.breathingIdle', { defaultValue: 'Inhale 4s · Hold 7s · Exhale 8s' })}
                  </span>
                </div>
                <Button
                  size='small'
                  type={breathingActive ? 'secondary' : 'primary'}
                  icon={breathingActive ? <Pause size={12} /> : <Play size={12} />}
                  onClick={() => {
                    if (breathingActive) {
                      setBreathingActive(false);
                    } else {
                      setBreathStepIdx(0);
                      setBreathCountdown(BREATH_CYCLE[0].seconds);
                      setBreathingActive(true);
                    }
                  }}
                >
                  {breathingActive
                    ? t('ecosystem.life.pausePacer', { defaultValue: 'Pause' })
                    : t('ecosystem.life.startPacer', { defaultValue: 'Start Reset' })}
                </Button>
              </div>
            </div>
          </MetricCardShell>
        </div>
      </div>

      {/* 38-Week Consistency Heatmap & Mood Year in Pixels (#09, #15) */}
      <MetricCardShell
        title={t('ecosystem.life.consistencyTitle', { defaultValue: 'Consistency Heatmap & Mood Year in Pixels' })}
        headerExtra={
          <Radio.Group
            type='button'
            size='mini'
            value={heatmapView}
            onChange={(val: 'weeks' | 'pixels') => setHeatmapView(val)}
          >
            <Radio value='weeks'>{t('ecosystem.life.weeks38', { defaultValue: '38-Week Habit Grid' })}</Radio>
            <Radio value='pixels'>{t('ecosystem.life.yearPixels', { defaultValue: 'Year in Pixels' })}</Radio>
          </Radio.Group>
        }
        provenance={{
          sourceLabel: 'HabitTracker.gsheet · Habit Flow Mood_Log',
          status: 'live',
        }}
      >
        {heatmapView === 'weeks' && payload?.heatmap38w ? (
          <ActivityHeatmap
            mode='weeks'
            heatmap={payload.heatmap38w}
            unitLabel={t('ecosystem.life.habitsUnit', { defaultValue: 'habits' })}
            accent='success'
          />
        ) : (
          <ActivityHeatmap
            mode='year_in_pixels'
            grid={yearPixelsGrid}
            unitLabel={t('ecosystem.life.moodUnit', { defaultValue: 'mood score' })}
            accent='primary'
          />
        )}
      </MetricCardShell>

      {/* Embedded Life AI Team Specialist Strip (Coach, Recovery, Mindset) */}
      <Card
        bordered
        className='rounded-xl bg-1 border-b-light'
        bodyStyle={{ padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}
      >
        <div className='flex items-center gap-2'>
          <Cpu size={15} className='text-primary' />
          <span className='text-xs font-semibold uppercase tracking-wide text-t-tertiary'>
            {t('ecosystem.life.aiTeamStrip', { defaultValue: 'Embedded Life AI Team Specialists' })}
          </span>
        </div>
        <div className='grid grid-cols-1 md:grid-cols-3 gap-3'>
          {AI_SPECIALISTS.map((spec) => (
            <div key={spec.id} className='p-2.5 rounded-lg bg-2 border border-b-light flex flex-col gap-1'>
              <div className='flex items-center justify-between'>
                <span className='text-xs font-semibold text-t-primary'>{spec.role}</span>
                <Tag size='small' color='green'>
                  {spec.status}
                </Tag>
              </div>
              <span className='text-[11px] text-t-secondary'>{spec.focus}</span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
};
