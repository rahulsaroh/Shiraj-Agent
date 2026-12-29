/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Button, Card, Checkbox, Collapse, Empty, Tag } from '@arco-design/web-react';
import { ApplicationOne, Branch, CheckCorrect, Info, Rocket } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { normalizeLaunchCheckCategory, type LaunchReadinessReport } from '@/common/ecosystem';
import type { EcoAppLaunchCheck, EcoAppMetricSnapshot, EcoAppProduct } from '@/common/ecosystem/types';
import { DualOverlayChart } from '../charts/DualOverlayChart';
import { MetricCardShell, type MetricTimeframe } from '../charts/MetricCardShell';
import { PaceVelocityGauge } from '../charts/PaceVelocityGauge';
import { useAppDevReadiness } from '../store';
import { useLifeLayoutStore } from '../store/useLifeLayoutStore';
import hubStyles from '../EcosystemHub.module.css';

type AppSummaryItem = {
  product: EcoAppProduct;
  latestMetrics: EcoAppMetricSnapshot | null;
  readiness: LaunchReadinessReport;
  checks: EcoAppLaunchCheck[];
};

type LocalGitSummary = {
  available: boolean;
  repoPath: string;
  branch: string | null;
  isClean: boolean;
  dirtyCount: number;
  recentCommits: Array<{ sha: string; date: string; author: string; subject: string }>;
};

export const AppDevDashboard: React.FC = () => {
  const { t } = useTranslation();
  const { data, recordLaunchCheck, readLocalGitSummary } = useAppDevReadiness();
  const { layout: lifeLayout, applyCommand: applyLifeCommand } = useLifeLayoutStore();
  const summaries = useMemo(() => (Array.isArray(data) ? (data as AppSummaryItem[]) : []), [data]);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const timeframe: MetricTimeframe = lifeLayout.timeframe;
  const setTimeframe = useCallback(
    (next: MetricTimeframe) => {
      applyLifeCommand({ op: 'set_timeframe', timeframe: next }, 'user');
    },
    [applyLifeCommand]
  );
  const [gitSummary, setGitSummary] = useState<LocalGitSummary | null>(null);

  const activeSummary = useMemo(() => {
    if (summaries.length === 0) return null;
    if (selectedId) {
      const found = summaries.find((s) => s.product.id === selectedId);
      if (found) return found;
    }
    return summaries.find((s) => s.product.isFeaturedActive) ?? summaries[0];
  }, [summaries, selectedId]);

  useEffect(() => {
    const repoPath = activeSummary?.product.repoUrl;
    if (!repoPath || /^https?:\/\//i.test(repoPath)) {
      setGitSummary(null);
      return;
    }
    let cancelled = false;
    void readLocalGitSummary(repoPath, 6).then((res) => {
      if (!cancelled && res.success) {
        setGitSummary(res.data as unknown as LocalGitSummary);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeSummary?.product.repoUrl, readLocalGitSummary]);

  const downloadsChart = useMemo(() => {
    const labels = summaries.map((s) => s.product.name);
    const downloads = summaries.map((s) => s.latestMetrics?.downloadsTotal ?? 0);
    const activeUsers = summaries.map((s) => s.latestMetrics?.activeUsers ?? 0);
    return { labels, downloads, activeUsers };
  }, [summaries]);

  const handleToggleCheck = async (check: EcoAppLaunchCheck, checked: boolean): Promise<void> => {
    await recordLaunchCheck({
      id: check.id,
      productId: check.productId,
      category: check.category,
      label: check.label,
      weight: check.weight,
      completed: checked,
      evidenceUrl: check.evidenceUrl,
    });
  };

  return (
    <div className={`flex flex-col gap-4 ${hubStyles.viewRoot}`}>
      {/* Header */}
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div className='flex items-center gap-2'>
          <Rocket size={18} className='text-primary' />
          <div>
            <h2 className='text-base font-bold text-t-primary m-0'>
              {t('ecosystem.appDev.title', { defaultValue: 'App & Website Launch-Readiness' })}
            </h2>
            <p className='text-xs text-t-secondary m-0'>
              {t('ecosystem.appDev.subtitle', {
                defaultValue: 'Weighted launch rubric, bottleneck coaching, Git velocity, and store downloads.',
              })}
            </p>
          </div>
        </div>
      </div>

      {/* Hero Launch-Readiness 0-100 Card + Bottleneck Callout + Collapsible Rubric */}
      {activeSummary ? (
        <MetricCardShell
          title={`${activeSummary.product.name} — ${t('ecosystem.appDev.readinessTitle', { defaultValue: 'Launch Readiness' })}`}
          icon={<CheckCorrect size={15} />}
          headerExtra={
            <div className='flex items-center gap-1.5'>
              <Tag size='small' color='arcoblue'>
                {activeSummary.product.status}
              </Tag>
              {activeSummary.product.activeVersion && <Tag size='small'>v{activeSummary.product.activeVersion}</Tag>}
            </div>
          }
          provenance={{
            sourceLabel: 'Git / Store CSV / Launch Rubric SQLite',
            status: 'live',
          }}
        >
          <div className={hubStyles.fluidGaugeHero}>
            <PaceVelocityGauge
              variant='ring'
              score={activeSummary.readiness.score}
              label={t('ecosystem.appDev.scoreLabel', { defaultValue: 'Readiness Score' })}
              subtitle={`${activeSummary.latestMetrics?.downloadsTotal ?? 0} downloads · ${activeSummary.latestMetrics?.featuresAddedCount ?? 0} features`}
              tone={
                activeSummary.readiness.score >= 80
                  ? 'success'
                  : activeSummary.readiness.score >= 50
                    ? 'primary'
                    : 'warning'
              }
            />

            <div className='flex flex-col gap-3'>
              {/* Single Bottleneck Coaching Callout Banner */}
              <Alert
                type={activeSummary.readiness.singleBottleneck ? 'warning' : 'success'}
                icon={<Info size={14} />}
                title={t('ecosystem.appDev.bottleneckHeading', { defaultValue: 'Top Launch Bottleneck' })}
                content={
                  activeSummary.readiness.coachingCallout ||
                  t('ecosystem.appDev.allClear', {
                    defaultValue: 'All launch-readiness categories are green and ready for release.',
                  })
                }
              />

              {/* Collapsible "How it is measured" Rubric */}
              <Collapse bordered={false}>
                <Collapse.Item
                  name='rubric'
                  header={t('ecosystem.appDev.howMeasured', { defaultValue: 'How it is measured (Rubric & Checks)' })}
                >
                  <div className='flex flex-col gap-3'>
                    {activeSummary.readiness.methodologySummary && (
                      <div className='text-[11px] text-t-secondary'>{activeSummary.readiness.methodologySummary}</div>
                    )}
                    <div className={hubStyles.fluidCompactGrid}>
                      {activeSummary.readiness.breakdown.map((cat) => (
                        <div key={cat.category} className='p-2 rounded bg-2 border border-b-light text-xs'>
                          <div className='flex items-center justify-between'>
                            <span className='font-medium text-t-primary'>{cat.label}</span>
                            <span className='text-t-secondary font-semibold'>{cat.categoryScore}%</span>
                          </div>
                          <div className='text-[11px] text-t-tertiary'>
                            {cat.completedChecks}/{cat.totalChecks} checks · wt {cat.weightPct}%
                          </div>
                        </div>
                      ))}
                    </div>

                    {activeSummary.checks.length > 0 && (
                      <div className='flex flex-col gap-1.5'>
                        {activeSummary.checks.map((chk) => {
                          const normalizedCat = normalizeLaunchCheckCategory(chk.category);
                          const rubricLabel =
                            activeSummary.readiness.breakdown.find((b) => b.category === normalizedCat)?.label ??
                            normalizedCat;
                          return (
                            <Checkbox
                              key={chk.id}
                              checked={chk.completed}
                              onChange={(val) => void handleToggleCheck(chk, val)}
                            >
                              <span className='text-xs text-t-primary'>
                                [{rubricLabel}] {chk.label}
                              </span>
                            </Checkbox>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </Collapse.Item>
              </Collapse>
            </div>
          </div>
        </MetricCardShell>
      ) : (
        <Card bordered className='rounded-xl bg-1 border-b-light'>
          <Empty
            description={t('ecosystem.appDev.noProducts', {
              defaultValue: 'Add your Flutter apps or websites to track launch readiness and store downloads.',
            })}
          />
        </Card>
      )}

      {/* Active Apps Grid + Downloads Trend */}
      <div className={hubStyles.fluidSplit57}>
        <div className='flex flex-col gap-2.5 min-w-0'>
          <div className='text-xs font-semibold uppercase tracking-wide text-t-tertiary'>
            {t('ecosystem.appDev.activeApps', { defaultValue: 'Active Apps & Websites' })} ({summaries.length})
          </div>
          {summaries.map((item) => {
            const isSelected = activeSummary?.product.id === item.product.id;
            return (
              <Card
                key={item.product.id}
                bordered
                className={`rounded-xl bg-1 cursor-pointer ${isSelected ? 'border-primary' : 'border-b-light'}`}
                bodyStyle={{
                  padding: '12px 14px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                }}
                onClick={() => setSelectedId(item.product.id)}
              >
                <div className='flex items-center gap-2.5 min-w-0'>
                  <ApplicationOne size={16} className='text-primary shrink-0' />
                  <div className='min-w-0'>
                    <div className='text-xs font-semibold text-t-primary truncate'>{item.product.name}</div>
                    <div className='text-[11px] text-t-tertiary'>
                      {item.product.platforms.join(', ') || item.product.kind} ·{' '}
                      {(item.latestMetrics?.downloadsTotal ?? 0).toLocaleString()} downloads
                    </div>
                  </div>
                </div>
                <div className='flex items-center gap-1.5 shrink-0'>
                  <Tag size='small' color={item.readiness.score >= 80 ? 'green' : 'arcoblue'}>
                    {item.readiness.score}/100
                  </Tag>
                  <Button
                    size='mini'
                    type={isSelected ? 'primary' : 'secondary'}
                    onClick={() => setSelectedId(item.product.id)}
                  >
                    {t('ecosystem.appDev.inspect', { defaultValue: 'Inspect' })}
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>

        <div className='flex flex-col gap-4 min-w-0'>
          <MetricCardShell
            title={t('ecosystem.appDev.downloadsTrendTitle', { defaultValue: 'Downloads & Active Users by Product' })}
            timeframe={timeframe}
            onCycleTimeframe={setTimeframe}
            provenance={{
              sourceLabel: 'Play / App Store CSV & Plausible',
              status: summaries.length > 0 ? 'live' : 'unconnected',
            }}
          >
            <DualOverlayChart
              labels={downloadsChart.labels}
              barSeries={{
                name: t('ecosystem.appDev.downloadsSeries', { defaultValue: 'Total Downloads' }),
                data: downloadsChart.downloads,
              }}
              lineSeries={{
                name: t('ecosystem.appDev.activeUsersSeries', { defaultValue: 'Active Users' }),
                data: downloadsChart.activeUsers,
              }}
              ariaLabel='App downloads and active users overlay chart'
            />
          </MetricCardShell>

          {/* Local Git Commits / Shipped Features */}
          <MetricCardShell
            title={t('ecosystem.appDev.gitVelocity', { defaultValue: 'Recent Git Commits & Features Shipped' })}
            icon={<Branch size={15} />}
            provenance={{
              sourceLabel: gitSummary?.branch ? `Local Git (${gitSummary.branch})` : 'Local Git Reader',
              status: gitSummary?.available ? 'live' : 'unconnected',
            }}
          >
            {gitSummary && gitSummary.recentCommits.length > 0 ? (
              <div className='flex flex-col gap-1.5'>
                {gitSummary.recentCommits.map((commit) => (
                  <div
                    key={commit.sha}
                    className='flex items-center justify-between gap-2 text-xs p-2 rounded bg-2 border border-b-light'
                  >
                    <span className='text-t-primary truncate'>{commit.subject}</span>
                    <span className='text-[11px] text-t-tertiary font-mono shrink-0'>
                      {commit.sha.slice(0, 7)} · {commit.date}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className='text-xs text-t-secondary'>
                {t('ecosystem.appDev.gitEmpty', {
                  defaultValue:
                    'Attach a local repository path on your active app product to surface shipped features.',
                })}
              </div>
            )}
          </MetricCardShell>
        </div>
      </div>
    </div>
  );
};
