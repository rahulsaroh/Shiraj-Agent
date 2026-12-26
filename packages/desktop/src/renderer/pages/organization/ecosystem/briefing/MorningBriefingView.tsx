/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { Alert, Button, Card, Empty, Message, Progress, Slider, Spin, Switch, Tag } from '@arco-design/web-react';
import {
  AlarmClock,
  ApplicationOne,
  Briefcase,
  CheckOne,
  Heart,
  Lightning,
  Mail,
  Moon,
  PauseOne,
  PlayOne,
  Refresh,
  RobotOne,
  Shield,
  SunOne,
  VideoTwo,
  VolumeNotice,
} from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import {
  adaptWorkloadForEnergy,
  buildOvernightClockGeometry,
  calculateDailyExecutionScore,
  humanizeEntityId,
  isTaskCompleted,
  stripSpokenBrackets,
  type DailyExecutionScoreResult,
  type MorningBriefingSnapshot,
  type OvernightClockGeometry,
  type TodayTaskSplit,
} from '@/common/ecosystem';
import type { EcoDailyPersonalDigest } from '@/common/triage/types';
import { MetricCardShell } from '../charts/MetricCardShell';
import { OvernightRadialClock } from '../charts/OvernightRadialClock';
import { PaceVelocityGauge } from '../charts/PaceVelocityGauge';
import { useEcosystemConnectorsAndJobs, useEntityNameMaps, useMorningBriefing } from '../store';
import { ApprovalGuardrailDrawer, type ApprovalQueueItemView } from './ApprovalGuardrailDrawer';
import { CloseTheDayModal } from './CloseTheDayModal';
import hubStyles from '../EcosystemHub.module.css';

type RawBriefingPayload = {
  snapshot?: MorningBriefingSnapshot;
  clockGeometry?: OvernightClockGeometry;
  waitingForYou?: ApprovalQueueItemView[];
  todaySplit?: TodayTaskSplit;
  dailyExecutionScore?: DailyExecutionScoreResult;
  personalDigest?: EcoDailyPersonalDigest | null;
};

export type MorningBriefingViewProps = {
  dateKey?: string;
  onSpeakBriefing?: (spokenSummary: string) => void;
  onAskJarvis?: (prompt: string) => void;
  onApproveAiPlan?: () => Promise<void> | void;
  onApproveQueueItem?: (item: ApprovalQueueItemView) => Promise<void> | void;
  onRejectQueueItem?: (item: ApprovalQueueItemView) => Promise<void> | void;
};

const SPECIALIST_STRIP = [
  {
    id: 'youtube',
    label: 'YouTube Strategist',
    prompt: 'Review overnight YouTube scripts and channel growth velocity.',
    icon: <VideoTwo size={15} />,
  },
  {
    id: 'instagram',
    label: 'Instagram Studio',
    prompt: 'Show drafted Instagram reels waiting for approval.',
    icon: <Lightning size={15} />,
  },
  {
    id: 'apps',
    label: 'App & Web Lead',
    prompt: 'Check App Launch-Readiness bottlenecks across Flutter apps.',
    icon: <ApplicationOne size={15} />,
  },
  {
    id: 'freelance',
    label: 'Freelance Scout',
    prompt: 'Review high-match Upwork and Freelancer draft proposals.',
    icon: <Briefcase size={15} />,
  },
  {
    id: 'life',
    label: 'Life & Health Coach',
    prompt: 'Check my Gym Mentor workouts, Habit Tracker progress, and readiness.',
    icon: <Heart size={15} />,
  },
] as const;

function getGreetingByHour(): { label: string; isEvening: boolean } {
  const hr = new Date().getHours();
  if (hr < 12) return { label: 'Good Morning', isEvening: false };
  if (hr < 17) return { label: 'Good Afternoon', isEvening: false };
  return { label: 'Good Evening', isEvening: true };
}

export const MorningBriefingView: React.FC<MorningBriefingViewProps> = ({
  dateKey,
  onSpeakBriefing,
  onAskJarvis,
  onApproveAiPlan,
  onApproveQueueItem,
  onRejectQueueItem,
}) => {
  const { t } = useTranslation();
  const [messageApi, messageContextHolder] = Message.useMessage();
  const briefing = useMorningBriefing({ dateKey, kind: 'morning' });
  const ops = useEcosystemConnectorsAndJobs();
  const entityNames = useEntityNameMaps();
  const departmentNames = entityNames.data?.departments;

  const [selectedSegmentId, setSelectedSegmentId] = useState<string | null>(null);
  const [activeApproval, setActiveApproval] = useState<ApprovalQueueItemView | null>(null);
  const [closeDayOpen, setCloseDayOpen] = useState(false);
  const [localEnergy, setLocalEnergy] = useState<number | null>(null);
  const [approvingPlan, setApprovingPlan] = useState(false);

  const payload = (briefing.data ?? {}) as RawBriefingPayload;
  const snapshot = payload.snapshot ?? null;
  const waitingForYou = payload.waitingForYou ?? [];
  const personalDigest = payload.personalDigest ?? null;
  const todaySplit = payload.todaySplit ?? {
    humanTop3: [],
    humanLater: [],
    humanQuickWins: [],
    aiAutonomous: [],
    shared: [],
    suggestedDelegations: [],
    effectiveTop3Cap: 3,
    buckets: { morning: [], afternoon: [], evening: [], unscheduled: [] },
  };

  const clockGeometry = useMemo<OvernightClockGeometry>(() => {
    const base =
      payload.clockGeometry ??
      buildOvernightClockGeometry(
        snapshot?.clockSegments ?? [],
        snapshot?.sleepWindowStart ?? Date.now() - 14 * 3600 * 1000,
        snapshot?.sleepWindowEnd ?? Date.now()
      );
    // Keep radial clock center "for you" count 1:1 aligned with the Waiting-For-You queue & Overnight Actions card
    return {
      ...base,
      counts: {
        ...base.counts,
        waitingApproval: waitingForYou.length,
      },
      arcs: base.arcs.map((arc) => ({
        ...arc,
        departmentName: humanizeEntityId(arc.departmentName, departmentNames) || arc.departmentName,
      })),
    };
  }, [payload.clockGeometry, snapshot, waitingForYou.length, departmentNames]);

  const dailyScore =
    payload.dailyExecutionScore ??
    calculateDailyExecutionScore({
      top3Completed: todaySplit.humanTop3.filter((task) => isTaskCompleted(task.status)).length,
      top3Total: todaySplit.humanTop3.length,
      habitsCompleted: snapshot?.yesterdayHabitsCompleted ?? 0,
      habitsTotal: snapshot?.yesterdayHabitsTotal ?? 0,
    });

  const energyValue = localEnergy ?? snapshot?.morningEnergyPct ?? 70;
  const energyPlan = useMemo(() => adaptWorkloadForEnergy(energyValue), [energyValue]);
  const greeting = getGreetingByHour();

  const spendUsd = snapshot?.overnightSpendUsd ?? 0;
  const budgetCapUsd = snapshot?.nightlyBudgetUsd ?? 5;
  const spendPct = Math.min(100, Math.round((spendUsd / Math.max(0.01, budgetCapUsd)) * 100));

  const handleSpeak = (): void => {
    const cleanText = stripSpokenBrackets(
      snapshot?.spokenSummary ?? snapshot?.verdictHeadline ?? 'Good morning. Your command briefing is ready.'
    );
    if (onSpeakBriefing) {
      onSpeakBriefing(cleanText);
      return;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const utter = new SpeechSynthesisUtterance(cleanText);
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utter);
    }
  };

  const handleEnergyCommit = async (val: number | number[]): Promise<void> => {
    const pct = Array.isArray(val) ? val[0] : val;
    setLocalEnergy(pct);
    const res = await briefing.setMorningEnergy(pct);
    if (res.success) {
      messageApi.success?.(
        t('ecosystem.briefing.energyUpdated', {
          defaultValue: `Morning energy set to ${pct}%. Workload adapted.`,
          pct,
        })
      );
    }
  };

  const handleApproveDailyPlan = async (): Promise<void> => {
    setApprovingPlan(true);
    try {
      if (onApproveAiPlan) {
        await onApproveAiPlan();
      } else {
        for (const task of todaySplit.aiAutonomous.filter((item) => !isTaskCompleted(item.status))) {
          await ops.runJobNow({
            sourceId: task.id,
            name: task.title,
            directive: task.title,
            departmentId: task.departmentId ?? null,
          });
        }
      }
      messageApi.success?.(
        t('ecosystem.briefing.aiPlanApproved', {
          defaultValue: 'AI Daily Plan queued for execution.',
        })
      );
    } finally {
      setApprovingPlan(false);
    }
  };

  const verdictTone: 'calm' | 'action_needed' | 'alert' =
    (snapshot?.alertsCount ?? 0) > 0 ? 'alert' : waitingForYou.length > 0 ? 'action_needed' : 'calm';

  if (briefing.loading && !snapshot) {
    return (
      <div className='flex items-center justify-center py-12'>
        <Spin />
      </div>
    );
  }

  return (
    <div className='flex flex-col gap-4 w-full min-w-0'>
      {messageContextHolder}
      {/* Living Time-of-Day Header + AI 1-Line Narrative Verdict + Safety Pause */}
      <Card bordered className='rounded-xl bg-1 border-b-light'>
        <div className='flex flex-wrap items-center justify-between gap-3'>
          <div className='flex items-center gap-3 min-w-0'>
            <div className='w-10 h-10 rounded-full bg-2 border border-b-light flex items-center justify-center text-primary shrink-0'>
              {greeting.isEvening ? <Moon size={20} /> : <SunOne size={20} />}
            </div>
            <div className='min-w-0'>
              <div className='text-base font-bold text-t-primary'>
                {t('ecosystem.briefing.greetingTitle', {
                  defaultValue: `${greeting.label}, Command Briefing`,
                })}
              </div>
              <div className='text-xs text-t-secondary'>
                {snapshot?.verdictHeadline ??
                  t('ecosystem.briefing.defaultVerdict', {
                    defaultValue: 'All clear this morning. Ready to focus on your Top 3.',
                  })}
              </div>
              {snapshot?.verdictSubtext && (
                <div className='text-[11px] text-t-tertiary mt-0.5'>{snapshot.verdictSubtext}</div>
              )}
            </div>
          </div>

          <div className='flex flex-wrap items-center gap-2'>
            <div className='inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-2 border border-b-light'>
              <span className='text-xs text-t-secondary inline-flex items-center gap-1'>
                {ops.pauseAll ? <PauseOne size={13} /> : <PlayOne size={13} />}
                {ops.pauseAll
                  ? t('ecosystem.automation.pausedBadge', { defaultValue: 'All Paused' })
                  : t('ecosystem.automation.pauseAll', { defaultValue: 'Pause All' })}
              </span>
              <Switch
                size='small'
                checked={ops.pauseAll}
                aria-label={t('ecosystem.automation.pauseAll', { defaultValue: 'Pause All' })}
                onChange={(checked) => {
                  void ops.togglePauseAll(checked);
                }}
              />
            </div>

            <Button type='secondary' size='small' icon={<VolumeNotice size={14} />} onClick={handleSpeak}>
              {t('ecosystem.briefing.speakBriefing', { defaultValue: 'Speak Briefing' })}
            </Button>

            <Button
              type='secondary'
              size='small'
              icon={<Refresh size={14} />}
              loading={briefing.loading}
              onClick={() => void briefing.refresh()}
            >
              {t('common.refresh', { defaultValue: 'Refresh' })}
            </Button>

            <Button type='primary' size='small' icon={<Moon size={14} />} onClick={() => setCloseDayOpen(true)}>
              {t('ecosystem.briefing.closeDayBtn', { defaultValue: 'Close the day' })}
            </Button>
          </div>
        </div>

        {ops.pauseAll && (
          <div className='mt-3'>
            <Alert
              type='warning'
              content={t('ecosystem.automation.pausedBanner', {
                defaultValue:
                  'Global safety pause is active. Scheduled automations and manual runs are halted until resumed.',
              })}
            />
          </div>
        )}
      </Card>

      {/* 4-Card Overnight Status Strip */}
      <div className={hubStyles.fluidFitGrid}>
        <MetricCardShell
          title={t('ecosystem.briefing.overnightActionsCard', { defaultValue: 'Overnight Actions' })}
          icon={<RobotOne size={15} />}
          verdictTone={verdictTone}
          provenance={{ sourceLabel: 'Overnight Queue', status: ops.pauseAll ? 'offline' : 'live' }}
        >
          <div className='flex items-baseline justify-between'>
            <span className='text-2xl font-bold text-t-primary'>{snapshot?.autoActionsCount ?? 0}</span>
            <Tag color={waitingForYou.length > 0 ? 'orangered' : 'green'} size='small'>
              {waitingForYou.length} {t('ecosystem.briefing.forYou', { defaultValue: 'for you' })}
            </Tag>
          </div>
          <div className='text-[11px] text-t-secondary mt-1'>
            {t('ecosystem.briefing.autoCompletedCaption', {
              defaultValue: 'Completed automatically while you slept',
            })}
          </div>
        </MetricCardShell>

        <MetricCardShell
          title={t('ecosystem.briefing.overnightSpendCard', { defaultValue: 'Overnight Spend vs Cap' })}
          icon={<Shield size={15} />}
          provenance={{ sourceLabel: 'SQLite Cost Ledger', status: 'live' }}
        >
          <div className='flex items-baseline justify-between mb-1'>
            <span className='text-xl font-bold text-t-primary'>${spendUsd.toFixed(2)}</span>
            <span className='text-xs text-t-secondary'>/ ${budgetCapUsd.toFixed(2)}</span>
          </div>
          <Progress percent={spendPct} status={spendPct >= 90 ? 'error' : 'normal'} showText={false} size='small' />
        </MetricCardShell>

        <MetricCardShell
          title={t('ecosystem.briefing.yesterdayLifeCard', { defaultValue: 'Yesterday Mobile Life' })}
          icon={<Heart size={15} />}
          provenance={{ sourceLabel: 'Gym Mentor · Habit Tracker · Steps', status: 'live' }}
        >
          <div className='grid grid-cols-2 gap-1.5 text-xs'>
            <div className='p-1.5 rounded bg-2'>
              <div className='text-[10px] text-t-tertiary'>{t('ecosystem.life.steps', { defaultValue: 'Steps' })}</div>
              <div className='font-semibold text-t-primary'>
                {(snapshot?.yesterdaySteps ?? 0).toLocaleString('en-US')}
              </div>
            </div>
            <div className='p-1.5 rounded bg-2'>
              <div className='text-[10px] text-t-tertiary'>
                {t('ecosystem.life.workout', { defaultValue: 'Workout' })}
              </div>
              <div className='font-semibold text-t-primary'>{snapshot?.yesterdayGymMinutes ?? 0}m</div>
            </div>
            <div className='p-1.5 rounded bg-2'>
              <div className='text-[10px] text-t-tertiary'>
                {t('ecosystem.life.habits', { defaultValue: 'Habits' })}
              </div>
              <div className='font-semibold text-t-primary'>
                {snapshot?.yesterdayHabitsCompleted ?? 0}/{snapshot?.yesterdayHabitsTotal ?? 0}
              </div>
            </div>
            <div className='p-1.5 rounded bg-2'>
              <div className='text-[10px] text-t-tertiary'>{t('ecosystem.life.mood', { defaultValue: 'Mood' })}</div>
              <div className='font-semibold text-t-primary'>
                {snapshot?.yesterdayMoodScore != null ? `${snapshot.yesterdayMoodScore}/5` : '—'}
              </div>
            </div>
          </div>
        </MetricCardShell>

        <MetricCardShell
          title={t('ecosystem.briefing.dayScoreCard', { defaultValue: 'Daily Execution Score' })}
          icon={<CheckOne size={15} />}
          provenance={{ sourceLabel: '80% Top 3 · 20% Habits', status: 'live' }}
        >
          <div className='flex justify-center'>
            <PaceVelocityGauge
              variant='ring'
              size={92}
              score={dailyScore.score}
              label={t('ecosystem.briefing.scoreBand', { defaultValue: dailyScore.band })}
              tone={dailyScore.score >= 75 ? 'success' : dailyScore.score >= 45 ? 'primary' : 'warning'}
            />
          </div>
        </MetricCardShell>
      </div>

      {/* Personal Daily Digest (Mail, WhatsApp/Messaging, Multi-Account FB + IG Useful vs Noise) */}
      {personalDigest && (
        <MetricCardShell
          title={t('ecosystem.briefing.personalDigestTitle', { defaultValue: 'Personal Inbox & Social Digest' })}
          icon={<Mail size={15} />}
          provenance={{
            sourceLabel: t('ecosystem.briefing.personalDigestSource', {
              defaultValue: 'Mail · Messaging · Multi-Account Social',
            }),
            status: 'live',
          }}
        >
          <div className={`${hubStyles.fluidCompactGrid} text-xs`}>
            <div className='p-2 rounded bg-2 border border-b-light'>
              <div className='text-[11px] text-t-tertiary'>
                {t('ecosystem.briefing.personalDigestMail', { defaultValue: 'Mail' })}
              </div>
              <div className='font-semibold text-t-primary mt-0.5'>
                {personalDigest.mailSummary.totalUnread}{' '}
                {t('ecosystem.briefing.personalDigestUnread', { defaultValue: 'unread' })}
              </div>
              <div className='text-[11px] text-t-secondary'>
                {personalDigest.mailSummary.urgentCount + personalDigest.mailSummary.needsReplyCount}{' '}
                {t('ecosystem.briefing.personalDigestActionable', { defaultValue: 'actionable' })} ·{' '}
                {personalDigest.mailSummary.noiseCount}{' '}
                {t('ecosystem.briefing.personalDigestNoise', { defaultValue: 'noise' })}
              </div>
            </div>

            <div className='p-2 rounded bg-2 border border-b-light'>
              <div className='text-[11px] text-t-tertiary'>
                {t('ecosystem.briefing.personalDigestMessaging', { defaultValue: 'WhatsApp & Messaging' })}
              </div>
              <div className='font-semibold text-t-primary mt-0.5'>
                {personalDigest.messagingSummary.totalUnread}{' '}
                {t('ecosystem.briefing.personalDigestUnread', { defaultValue: 'unread' })}
              </div>
              <div className='text-[11px] text-t-secondary'>
                {personalDigest.messagingSummary.urgentCount + personalDigest.messagingSummary.needsReplyCount}{' '}
                {t('ecosystem.briefing.personalDigestActionable', { defaultValue: 'actionable' })} ·{' '}
                {personalDigest.messagingSummary.noiseCount}{' '}
                {t('ecosystem.briefing.personalDigestNoise', { defaultValue: 'noise' })}
              </div>
            </div>

            <div className='p-2 rounded bg-2 border border-b-light'>
              <div className='text-[11px] text-t-tertiary'>
                {t('ecosystem.briefing.personalDigestSocial', { defaultValue: 'Facebook & Instagram' })}
              </div>
              <div className='font-semibold text-t-primary mt-0.5'>
                {personalDigest.socialDigest.totalNotifications}{' '}
                {t('ecosystem.briefing.personalDigestNotifications', { defaultValue: 'alerts' })} ·{' '}
                {personalDigest.socialDigest.totalUnread}{' '}
                {t('ecosystem.briefing.personalDigestDms', { defaultValue: 'DMs' })}
              </div>
              <div className='text-[11px] text-t-secondary'>
                {personalDigest.socialDigest.urgentCount +
                  personalDigest.socialDigest.needsReplyCount +
                  personalDigest.socialDigest.usefulCount}{' '}
                {t('ecosystem.briefing.personalDigestUseful', { defaultValue: 'useful' })} ·{' '}
                {personalDigest.socialDigest.noiseCount}{' '}
                {t('ecosystem.briefing.personalDigestNoise', { defaultValue: 'noise' })}
              </div>
            </div>
          </div>

          {personalDigest.socialDigest.byAccount.length > 0 && (
            <div className='flex flex-wrap gap-1.5 mt-2'>
              {personalDigest.socialDigest.byAccount.map((acct) => (
                <Tag key={acct.accountId} size='small'>
                  {acct.displayName}: {acct.urgentCount + acct.needsReplyCount + acct.usefulCount}{' '}
                  {t('ecosystem.briefing.personalDigestUseful', { defaultValue: 'useful' })} / {acct.noiseCount}{' '}
                  {t('ecosystem.briefing.personalDigestNoise', { defaultValue: 'noise' })} · {acct.messagesUnread}{' '}
                  {t('ecosystem.briefing.personalDigestDms', { defaultValue: 'DMs' })}
                </Tag>
              ))}
            </div>
          )}
        </MetricCardShell>
      )}

      {/* Kestrel Concentric Overnight Radial Clock + Synced Activity Feed */}
      <div className={hubStyles.fluidTwoColGrid}>
        <MetricCardShell
          title={t('ecosystem.briefing.radialClockTitle', { defaultValue: 'Overnight Agent Clock' })}
          icon={<AlarmClock size={15} />}
          verdict={t('ecosystem.briefing.radialClockHint', {
            defaultValue: 'Click any ring arc to highlight its run in the overnight feed.',
          })}
          provenance={{ sourceLabel: 'Durable Job Queue & Run State', status: 'live' }}
        >
          <OvernightRadialClock
            geometry={clockGeometry}
            selectedSegmentId={selectedSegmentId}
            onSelectSegment={setSelectedSegmentId}
          />
        </MetricCardShell>

        <MetricCardShell
          title={t('ecosystem.briefing.overnightFeedTitle', { defaultValue: 'Overnight Activity Feed' })}
          icon={<RobotOne size={15} />}
          provenance={{ sourceLabel: `${clockGeometry.arcs.length} segments`, status: 'live' }}
        >
          {clockGeometry.arcs.length === 0 ? (
            <Empty
              description={t('ecosystem.briefing.noOvernightFeed', {
                defaultValue: 'No overnight runs yet. Arm overnight agents in Close the Day.',
              })}
            />
          ) : (
            <div className='flex flex-col gap-2 max-h-[280px] overflow-y-auto pr-1'>
              {clockGeometry.arcs.map((arc) => {
                const isSelected = selectedSegmentId === arc.id;
                return (
                  <div
                    key={arc.id}
                    className={`p-2.5 rounded-lg border transition-colors cursor-pointer ${
                      isSelected ? 'bg-2 border-primary' : 'bg-1 border-b-light'
                    }`}
                    onClick={() => setSelectedSegmentId(isSelected ? null : arc.id)}
                  >
                    <div className='flex items-center justify-between gap-2'>
                      <span className='text-xs font-semibold text-t-primary truncate'>{arc.title}</span>
                      <Tag
                        size='small'
                        color={
                          arc.status === 'auto_completed'
                            ? 'green'
                            : arc.status === 'waiting_approval'
                              ? 'orangered'
                              : arc.status === 'failed'
                                ? 'red'
                                : 'arcoblue'
                        }
                      >
                        {arc.status.replace(/_/g, ' ')}
                      </Tag>
                    </div>
                    <div className='text-[11px] text-t-secondary mt-0.5'>
                      {arc.departmentName} · {arc.durationMinutes}m
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </MetricCardShell>
      </div>

      {/* Waiting for You Approval Queue + Morning Energy + Today AI-vs-Human Plan */}
      <div className={hubStyles.fluidTwoColGrid}>
        <MetricCardShell
          title={t('ecosystem.briefing.waitingForYouTitle', { defaultValue: 'Waiting for you' })}
          icon={<Shield size={15} />}
          verdictTone={waitingForYou.length > 0 ? 'action_needed' : 'calm'}
          verdict={
            waitingForYou.length > 0
              ? t('ecosystem.briefing.waitingCountVerdict', {
                  defaultValue: `${waitingForYou.length} item(s) held safely at guardrail gate.`,
                  count: waitingForYou.length,
                })
              : t('ecosystem.briefing.waitingZeroVerdict', {
                  defaultValue: 'No items waiting for approval.',
                })
          }
          provenance={{ sourceLabel: 'Publish & Proposal Guardrails', status: 'live' }}
        >
          {waitingForYou.length === 0 ? (
            <Empty
              description={t('ecosystem.briefing.queueClear', {
                defaultValue: 'Approval queue is clear.',
              })}
            />
          ) : (
            <div className='flex flex-col gap-2'>
              {waitingForYou.map((item) => (
                <div
                  key={item.id}
                  className='flex items-center justify-between gap-2 p-2.5 rounded-lg bg-2 border border-b-light'
                >
                  <div className='min-w-0'>
                    <div className='text-xs font-semibold text-t-primary truncate'>{item.title}</div>
                    <div className='text-[11px] text-t-secondary flex items-center gap-2 mt-0.5'>
                      <span>{item.platform}</span>
                      <span>
                        {item.guardrailsPassed}/{item.guardrailsTotal} guardrails
                      </span>
                    </div>
                  </div>
                  <Button size='mini' type='primary' onClick={() => setActiveApproval(item)}>
                    {t('ecosystem.briefing.reviewBtn', { defaultValue: 'Review' })}
                  </Button>
                </div>
              ))}
            </div>
          )}
        </MetricCardShell>

        <MetricCardShell
          title={t('ecosystem.briefing.todayActionPlanTitle', { defaultValue: "Today's Action Plan" })}
          icon={<Lightning size={15} />}
          verdict={energyPlan.guidance}
          headerExtra={
            <Button
              size='mini'
              type='primary'
              loading={approvingPlan}
              disabled={ops.pauseAll || todaySplit.aiAutonomous.length === 0}
              onClick={() => void handleApproveDailyPlan()}
            >
              {t('ecosystem.briefing.approveAiPlan', { defaultValue: 'Approve AI Daily Plan' })}
            </Button>
          }
          provenance={{
            sourceLabel: `Energy ${energyValue}% · Cap Top ${energyPlan.recommendedTop3Cap}`,
            status: 'live',
          }}
        >
          {/* 1-Second Interactive Morning Energy Slider */}
          <div className='p-2.5 rounded-lg bg-2 border border-b-light mb-3'>
            <div className='flex items-center justify-between text-xs mb-1'>
              <span className='font-medium text-t-primary'>
                {t('ecosystem.briefing.morningEnergyLabel', { defaultValue: 'Morning Energy' })}
              </span>
              <Tag
                size='small'
                color={energyPlan.mode === 'peak' ? 'green' : energyPlan.mode === 'steady' ? 'arcoblue' : 'orangered'}
              >
                {energyValue}% · {energyPlan.mode}
              </Tag>
            </div>
            <Slider
              value={energyValue}
              min={0}
              max={100}
              step={5}
              onChange={(val) => setLocalEnergy(Array.isArray(val) ? val[0] : val)}
              onAfterChange={(val) => void handleEnergyCommit(val)}
            />
          </div>

          {/* Human Top 3 vs AI Autonomous Split */}
          <div className={hubStyles.fluidCompactGrid}>
            <div className='flex flex-col gap-1.5'>
              <div className='text-xs font-semibold text-t-primary'>
                {t('ecosystem.briefing.yourTop3', {
                  defaultValue: `Your Top ${todaySplit.effectiveTop3Cap} (Human)`,
                })}
              </div>
              {todaySplit.humanTop3.length === 0 ? (
                <div className='text-xs text-t-tertiary'>
                  {t('ecosystem.briefing.noHumanTasks', { defaultValue: 'No human Top 3 tasks assigned yet.' })}
                </div>
              ) : (
                todaySplit.humanTop3.map((task) => (
                  <div key={task.id} className='p-2 rounded bg-2 border border-b-light text-xs text-t-primary'>
                    {task.title}
                  </div>
                ))
              )}
            </div>

            <div className='flex flex-col gap-1.5'>
              <div className='text-xs font-semibold text-t-primary'>
                {t('ecosystem.briefing.aiQueue', { defaultValue: 'AI Autonomous Queue' })}
              </div>
              {todaySplit.aiAutonomous.length === 0 ? (
                <div className='text-xs text-t-tertiary'>
                  {t('ecosystem.briefing.noAiTasks', { defaultValue: 'No AI tasks queued for today.' })}
                </div>
              ) : (
                todaySplit.aiAutonomous.map((task) => (
                  <div key={task.id} className='p-2 rounded bg-2 border border-b-light text-xs text-t-secondary'>
                    {task.title}
                  </div>
                ))
              )}
            </div>
          </div>
        </MetricCardShell>
      </div>

      {/* AI Team Specialist Strip */}
      <Card bordered className='rounded-xl bg-1 border-b-light' bodyStyle={{ padding: '12px 16px' }}>
        <div className='flex items-center justify-between mb-2'>
          <span className='text-xs font-semibold text-t-primary'>
            {t('ecosystem.briefing.aiTeamStrip', { defaultValue: 'AI Team Specialists' })}
          </span>
          <span className='text-[11px] text-t-tertiary'>
            {t('ecosystem.briefing.aiTeamHint', { defaultValue: 'Click any specialist to brief or delegate' })}
          </span>
        </div>
        <div className={hubStyles.fluidCompactGrid}>
          {SPECIALIST_STRIP.map((agent) => (
            <Button
              key={agent.id}
              type='secondary'
              size='small'
              className='flex items-center justify-start gap-2 h-auto py-2'
              onClick={() => onAskJarvis?.(agent.prompt)}
            >
              <span className='text-primary'>{agent.icon}</span>
              <span className='truncate text-xs'>{agent.label}</span>
            </Button>
          ))}
        </div>
      </Card>

      <ApprovalGuardrailDrawer
        visible={Boolean(activeApproval)}
        item={activeApproval}
        onClose={() => setActiveApproval(null)}
        onApprove={async (item) => {
          if (onApproveQueueItem) {
            await onApproveQueueItem(item);
          }
          messageApi.success?.(t('ecosystem.briefing.approvedToast', { defaultValue: `Approved: ${item.title}` }));
          await briefing.refresh();
        }}
        onRetryJob={async (item) => {
          await ops.runJobNow({
            jobId: item.id,
            name: item.title,
            directive: `Retry dead-letter job: ${item.title}`,
          });
          messageApi.info?.(t('ecosystem.briefing.retriedJobToast', { defaultValue: `Queued retry: ${item.title}` }));
          await briefing.refresh();
        }}
        onReject={async (item) => {
          if (onRejectQueueItem) {
            await onRejectQueueItem(item);
          }
          messageApi.info?.(t('ecosystem.briefing.rejectedToast', { defaultValue: `Held: ${item.title}` }));
          await briefing.refresh();
        }}
      />

      <CloseTheDayModal
        visible={closeDayOpen}
        overnightQueueCount={todaySplit.aiAutonomous.length}
        nightlyBudgetUsd={budgetCapUsd}
        onClose={() => setCloseDayOpen(false)}
        onSubmit={async (input) => {
          const res = await briefing.closeTheDay(input);
          if (res.success) {
            messageApi.success?.(
              t('ecosystem.briefing.closedDayToast', {
                defaultValue: 'Day closed. Overnight agents armed within your nightly USD cap.',
              })
            );
          }
        }}
      />
    </div>
  );
};
