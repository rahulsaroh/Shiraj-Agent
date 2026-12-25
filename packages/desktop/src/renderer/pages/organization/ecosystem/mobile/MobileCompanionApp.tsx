/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Button, Tag } from '@arco-design/web-react';
import { CheckOne, Plus, Shield, SunOne, Voice } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { useEcosystemConnectorsAndJobs, useEcosystemOverview, useLifeHealthDashboard, useMorningBriefing } from '../store';
import { MobileBriefingTab } from './MobileBriefingTab';
import { MobileJarvisTab } from './MobileJarvisTab';
import { MobileLogTab } from './MobileLogTab';
import { MobileOrgTab, type MobileApprovalItem } from './MobileOrgTab';
import { MobileTodayTab } from './MobileTodayTab';
import { mobileOfflineQueue, type MobileOfflineQueue } from './offlineQueue';

export type MobileTabId = 'briefing' | 'today' | 'jarvis' | 'log' | 'org';

export type MobileCompanionAppProps = {
  queue?: MobileOfflineQueue;
  initialTab?: MobileTabId;
};

export const MobileCompanionApp: React.FC<MobileCompanionAppProps> = ({
  queue = mobileOfflineQueue,
  initialTab = 'briefing',
}) => {
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState<MobileTabId>(initialTab);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine !== false : true
  );
  const [pendingCount, setPendingCount] = useState<number>(0);

  const overview = useEcosystemOverview();
  const briefing = useMorningBriefing({ kind: 'morning' });
  const life = useLifeHealthDashboard();
  const ops = useEcosystemConnectorsAndJobs();

  useEffect(() => {
    const unsubscribe = queue.subscribe(setPendingCount);
    const handleOnline = () => {
      setIsOnline(true);
      void queue.flush();
    };
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    const isElectronHost =
      typeof window !== 'undefined' &&
      (Boolean((window as unknown as { electronAPI?: unknown }).electronAPI) || window.location.protocol === 'file:');

    if (!isElectronHost && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/m/sw.js').catch((): void => undefined);
    }

    return () => {
      unsubscribe();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [queue]);

  const rawBriefing = (briefing.data ?? {}) as {
    snapshot?: {
      verdictHeadline?: string;
      autoActionsCount?: number;
      waitingApprovalsCount?: number;
      overnightSpendUsd?: number;
      nightlyBudgetUsd?: number;
      yesterdaySteps?: number;
      yesterdayGymMinutes?: number;
      morningEnergyPct?: number | null;
      spokenSummary?: string;
    };
    waitingForYou?: MobileApprovalItem[];
    todaySplit?: {
      humanTop3?: Array<{ id: string; title: string; status: string }>;
    };
  };

  const navItems: Array<{ id: MobileTabId; label: string; icon: React.ReactNode }> = [
    { id: 'briefing', label: t('ecosystem.mobile.tabBriefing', { defaultValue: 'Briefing' }), icon: <SunOne size={16} /> },
    { id: 'today', label: t('ecosystem.mobile.tabToday', { defaultValue: 'Today' }), icon: <CheckOne size={16} /> },
    { id: 'jarvis', label: t('ecosystem.mobile.tabJarvis', { defaultValue: 'Jarvis' }), icon: <Voice size={16} /> },
    { id: 'log', label: t('ecosystem.mobile.tabLog', { defaultValue: 'Log' }), icon: <Plus size={16} /> },
    { id: 'org', label: t('ecosystem.mobile.tabOrg', { defaultValue: 'Org' }), icon: <Shield size={16} /> },
  ];

  return (
    <div className='min-h-screen w-full bg-base flex flex-col items-center'>
      <div className='w-full max-w-[430px] min-h-screen flex flex-col bg-base border-x border-b-light'>
        {/* Top Online / Offline Sync Status Bar */}
        <header className='sticky top-0 z-20 px-4 py-2.5 bg-1 border-b border-b-light flex items-center justify-between'>
          <span className='text-sm font-bold text-t-primary'>AionUi 2027</span>
          <div className='flex items-center gap-1.5'>
            <Tag size='small' color={isOnline ? 'green' : 'orangered'}>
              {isOnline
                ? t('ecosystem.mobile.onlinePill', { defaultValue: 'Online' })
                : t('ecosystem.mobile.offlinePill', { defaultValue: 'Offline' })}
            </Tag>
            {pendingCount > 0 && (
              <Tag size='small' color='arcoblue'>
                {pendingCount} queued
              </Tag>
            )}
          </div>
        </header>

        {/* Scrollable Active Tab Content */}
        <main className='flex-1 p-3 pb-20 overflow-y-auto'>
          {activeTab === 'briefing' && (
            <MobileBriefingTab
              verdictHeadline={
                rawBriefing.snapshot?.verdictHeadline ??
                t('ecosystem.briefing.defaultVerdict', {
                  defaultValue: 'All clear this morning. Ready to focus on your Top 3.',
                })
              }
              autoActionsCount={rawBriefing.snapshot?.autoActionsCount ?? 0}
              waitingApprovalsCount={rawBriefing.snapshot?.waitingApprovalsCount ?? 0}
              overnightSpendUsd={rawBriefing.snapshot?.overnightSpendUsd ?? 0}
              nightlyBudgetUsd={rawBriefing.snapshot?.nightlyBudgetUsd ?? 5}
              yesterdaySteps={rawBriefing.snapshot?.yesterdaySteps ?? 0}
              yesterdayGymMinutes={rawBriefing.snapshot?.yesterdayGymMinutes ?? 0}
              pauseAll={ops.pauseAll}
              initialEnergyPct={rawBriefing.snapshot?.morningEnergyPct ?? 70}
              onTogglePauseAll={(paused) => void ops.togglePauseAll(paused)}
              onEnergyChange={(pct) => void briefing.setMorningEnergy(pct)}
            />
          )}

          {activeTab === 'today' && (
            <MobileTodayTab
              top3Tasks={rawBriefing.todaySplit?.humanTop3 ?? []}
              habits={life.mountainHabits.data ?? []}
              onCompleteTask={(taskId) => {
                void queue.enqueue({
                  appId: 'aionui_mobile_pwa',
                  entityType: 'task_complete',
                  entityId: taskId,
                  op: 'upsert',
                  payload: { taskId, completed: true },
                });
              }}
              onToggleHabit={(habitId, completed) => {
                void life.logHabitCompletion({ habitId, completed });
                void queue.enqueue({
                  appId: 'habit_tracker',
                  entityType: 'habit_log',
                  entityId: `habit:${habitId}:${new Date().toISOString().slice(0, 10)}`,
                  op: 'upsert',
                  payload: { habitId, completed },
                });
              }}
            />
          )}

          {activeTab === 'jarvis' && (
            <MobileJarvisTab
              spokenSummary={
                rawBriefing.snapshot?.spokenSummary ?? 'Good morning. Your command briefing is ready.'
              }
              onSubmitPrompt={async (text) => {
                await queue.enqueue({
                  appId: 'aionui_mobile_pwa',
                  entityType: 'jarvis_note',
                  entityId: `jarvis:${Date.now()}`,
                  op: 'upsert',
                  payload: { text },
                });
              }}
            />
          )}

          {activeTab === 'log' && (
            <MobileLogTab
              onQueueEvent={async (event) => {
                await queue.enqueue(event);
                if (isOnline) void queue.flush();
              }}
            />
          )}

          {activeTab === 'org' && (
            <MobileOrgTab
              approvals={rawBriefing.waitingForYou ?? []}
              kpis={{
                channelsCount: overview.data?.socialChannelsCount ?? 0,
                appsCount: overview.data?.appProductsCount ?? 0,
                activeDealsCount: overview.data?.freelanceLeadsActiveCount ?? 0,
                dailySpendUsd: overview.data?.dailySpendUsd ?? 0,
              }}
              onApprovePublish={async (item) => {
                await queue.enqueue({
                  appId: 'aionui_mobile_pwa',
                  entityType: 'jarvis_note',
                  entityId: `approve:${item.id}`,
                  op: 'upsert',
                  payload: { publishRecordId: item.id, previewBindingHash: item.previewBindingHash },
                });
              }}
              onRetryJob={async (item) => {
                await ops.runJobNow({
                  jobId: item.id,
                  name: item.title,
                  directive: `Retry dead-letter job: ${item.title}`,
                });
              }}
            />
          )}
        </main>

        {/* Thumb-First 5-Tab Bottom Navigation (>= 44px tap targets) */}
        <nav
          aria-label={t('ecosystem.mobile.bottomNavAria', { defaultValue: 'Mobile navigation' })}
          className='sticky bottom-0 z-20 grid grid-cols-5 gap-1 p-1.5 bg-1 border-t border-b-light'
        >
          {navItems.map((tab) => (
            <Button
              key={tab.id}
              type={activeTab === tab.id ? 'primary' : 'text'}
              size='small'
              aria-label={tab.label}
              className='flex flex-col items-center justify-center min-h-[44px] px-1'
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.icon}
              <span className='text-[10px] leading-tight mt-0.5'>{tab.label}</span>
            </Button>
          ))}
        </nav>
      </div>
    </div>
  );
};
