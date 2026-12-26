/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Badge, Button, Input, Message, Tabs, Tag } from '@arco-design/web-react';
import { ApplicationOne, Briefcase, Calendar, Heart, LinkCloud, Send, SunOne, VideoTwo, Voice } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { ecosystem as ecosystemIpc } from '@/common/adapter/ipcBridge';
import { MorningBriefingView } from './briefing';
import { ConnectorsHubView } from './connectors';
import { AppDevDashboard, FreelanceCrmDashboard, LifeHealthDashboard, SocialGrowthDashboard } from './dashboards';
import { Planner2027View } from './planner';
import { useEcosystemOverview } from './store';
import hubStyles from './EcosystemHub.module.css';

export type EcosystemHubTabKey = 'briefing' | 'planner' | 'growth' | 'apps' | 'freelance' | 'life' | 'sync';

export type EcosystemCommandHubProps = {
  initialTab?: EcosystemHubTabKey;
  onTabChange?: (tab: EcosystemHubTabKey) => void;
  onAskJarvis?: (prompt: string) => void;
};

const VALID_TABS: ReadonlySet<string> = new Set(['briefing', 'planner', 'growth', 'apps', 'freelance', 'life', 'sync']);

/** Read `?tab=...` from either `window.location.search` or hash-router `#/organization?tab=...`. */
export function resolveEcosystemTabFromLocation(): EcosystemHubTabKey | null {
  if (typeof window === 'undefined') return null;
  const searchParams = new URLSearchParams(window.location.search);
  const fromSearch = searchParams.get('tab');
  if (fromSearch && VALID_TABS.has(fromSearch)) {
    return fromSearch as EcosystemHubTabKey;
  }
  const hash = window.location.hash || '';
  const qIdx = hash.indexOf('?');
  if (qIdx >= 0) {
    const hashParams = new URLSearchParams(hash.slice(qIdx + 1));
    const fromHash = hashParams.get('tab');
    if (fromHash && VALID_TABS.has(fromHash)) {
      return fromHash as EcosystemHubTabKey;
    }
  }
  return null;
}

export const EcosystemCommandHub: React.FC<EcosystemCommandHubProps> = ({ initialTab, onTabChange, onAskJarvis }) => {
  const { t } = useTranslation();
  const [messageApi, messageContextHolder] = Message.useMessage();
  const [activeTab, setActiveTab] = useState<EcosystemHubTabKey>(
    () => initialTab ?? resolveEcosystemTabFromLocation() ?? 'briefing'
  );
  const [jarvisQuery, setJarvisQuery] = useState<string>('');
  const [sendingJarvis, setSendingJarvis] = useState<boolean>(false);

  const overview = useEcosystemOverview();

  useEffect(() => {
    if (initialTab && VALID_TABS.has(initialTab)) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncFromUrl = (): void => {
      const fromLoc = resolveEcosystemTabFromLocation();
      if (fromLoc) setActiveTab(fromLoc);
    };
    window.addEventListener('hashchange', syncFromUrl);
    window.addEventListener('popstate', syncFromUrl);
    return () => {
      window.removeEventListener('hashchange', syncFromUrl);
      window.removeEventListener('popstate', syncFromUrl);
    };
  }, []);

  const syncTabToLocation = (tab: EcosystemHubTabKey): void => {
    if (typeof window === 'undefined') return;
    try {
      const hash = window.location.hash || '';
      if (hash.startsWith('#/organization')) {
        const qIdx = hash.indexOf('?');
        const basePath = qIdx >= 0 ? hash.slice(0, qIdx) : hash;
        const params = new URLSearchParams(qIdx >= 0 ? hash.slice(qIdx + 1) : '');
        if (params.get('tab') !== tab) {
          params.set('tab', tab);
          window.history.replaceState(
            null,
            '',
            `${window.location.pathname}${window.location.search}${basePath}?${params.toString()}`
          );
        }
      } else if (window.location.pathname.includes('/organization')) {
        const params = new URLSearchParams(window.location.search);
        if (params.get('tab') !== tab) {
          params.set('tab', tab);
          window.history.replaceState(null, '', `${window.location.pathname}?${params.toString()}${hash}`);
        }
      }
    } catch {
      // Safe no-op in restricted test origins
    }
  };

  const handleTabSelect = (key: string): void => {
    if (!VALID_TABS.has(key)) return;
    const next = key as EcosystemHubTabKey;
    setActiveTab(next);
    syncTabToLocation(next);
    onTabChange?.(next);
  };

  const handleSubmitJarvis = async (): Promise<void> => {
    const trimmed = jarvisQuery.trim();
    if (!trimmed) return;
    setSendingJarvis(true);
    try {
      const lower = trimmed.toLowerCase();
      // Support fast inline check-in shortcuts directly into SQLite before handing off to Jarvis
      const moodMatch = /^(?:log\s+)?mood\s+([1-5])\b/i.exec(trimmed);
      const stepsMatch = /^(?:log\s+)?steps\s+(\d{2,6})\b/i.exec(trimmed);
      if (moodMatch) {
        await ecosystemIpc.recordDailyCheckin({ moodScore: Number(moodMatch[1]), source: 'jarvis_omnibox' });
        messageApi.success?.(t('ecosystem.hub.moodLogged', { defaultValue: 'Logged mood check-in to Life OS.' }));
        setJarvisQuery('');
        return;
      }
      if (stepsMatch) {
        await ecosystemIpc.recordDailyCheckin({ steps: Number(stepsMatch[1]), source: 'jarvis_omnibox' });
        messageApi.success?.(t('ecosystem.hub.stepsLogged', { defaultValue: 'Logged daily steps to Life OS.' }));
        setJarvisQuery('');
        return;
      }
      if (lower.includes('good morning')) {
        await ecosystemIpc.refreshMorningBriefing({ kind: 'morning' });
        setActiveTab('briefing');
      }

      if (onAskJarvis) {
        onAskJarvis(trimmed);
      } else if (typeof window !== 'undefined') {
        window.location.hash = `/jarvis?prompt=${encodeURIComponent(trimmed)}`;
      }
      setJarvisQuery('');
    } finally {
      setSendingJarvis(false);
    }
  };

  const waitingApprovals = useMemo(() => {
    const raw = overview.data as unknown as { waitingApprovalsCount?: number } | null;
    return Number(raw?.waitingApprovalsCount ?? 0);
  }, [overview.data]);

  const pausedAll = Boolean(overview.data?.pauseAll);

  return (
    <div className={`flex flex-col gap-4 ${hubStyles.viewRoot}`} data-testid='ecosystem-command-hub'>
      {messageContextHolder}
      {/* Unified Header with Persistent "Ask Jarvis..." Omnibox (#13) */}
      <div className='flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-1 border border-b-light w-full'>
        <div className='flex items-center gap-2 shrink-0'>
          <SunOne size={18} className='text-primary' />
          <div>
            <div className='text-sm font-bold text-t-primary leading-tight'>
              {t('ecosystem.hub.title', { defaultValue: '2027 Ecosystem Command Hub' })}
            </div>
            <div className='text-[11px] text-t-tertiary'>
              {t('ecosystem.hub.subtitle', { defaultValue: 'Life, Side Hustles, Overnight Agents & Wear OS' })}
            </div>
          </div>
          {pausedAll && (
            <Tag size='small' color='orangered'>
              {t('ecosystem.hub.pausedBadge', { defaultValue: 'Overnight Paused' })}
            </Tag>
          )}
        </div>

        {/* Fluid Persistent Ask Jarvis Omnibox */}
        <div className='flex-1 min-w-[min(220px,100%)]'>
          <div className='flex items-center gap-2 w-full'>
            <Input
              className='flex-1 min-w-0'
              value={jarvisQuery}
              onChange={setJarvisQuery}
              onPressEnter={() => void handleSubmitJarvis()}
              prefix={<Voice size={14} className='text-primary' />}
              placeholder={t('ecosystem.hub.askJarvisPlaceholder', {
                defaultValue: 'Ask Jarvis... ("Good morning", "mood 4", "steps 9000", "status of YouTube")',
              })}
              aria-label={t('ecosystem.hub.askJarvisAria', { defaultValue: 'Ask Jarvis omnibox' })}
              allowClear
            />
            <Button
              type='primary'
              size='default'
              icon={<Send size={14} />}
              loading={sendingJarvis}
              aria-label={t('ecosystem.hub.sendJarvis', { defaultValue: 'Send to Jarvis' })}
              onClick={() => void handleSubmitJarvis()}
            >
              {t('ecosystem.hub.askBtn', { defaultValue: 'Ask' })}
            </Button>
          </div>
        </div>

        <div className='flex items-center gap-2 shrink-0'>
          <Button
            type='secondary'
            size='small'
            icon={<Voice size={13} />}
            onClick={() => {
              if (onAskJarvis) onAskJarvis('Good morning Jarvis');
              else if (typeof window !== 'undefined') window.location.hash = '/jarvis';
            }}
          >
            {t('ecosystem.hub.jarvisVoice', { defaultValue: 'Jarvis Voice' })}
          </Button>
        </div>
      </div>

      {/* 7-Pillar Unified Tabs */}
      <Tabs activeTab={activeTab} onChange={handleTabSelect} type='rounded' lazyload className='w-full min-w-0'>
        <Tabs.TabPane
          key='briefing'
          title={
            <span className='inline-flex items-center gap-1.5'>
              <SunOne size={13} />
              <span>{t('ecosystem.hub.tabBriefing', { defaultValue: 'Briefing' })}</span>
              {waitingApprovals > 0 && <Badge count={waitingApprovals} />}
            </span>
          }
        >
          <div className='pt-2 w-full min-w-0'>
            <MorningBriefingView onAskJarvis={onAskJarvis} />
          </div>
        </Tabs.TabPane>

        <Tabs.TabPane
          key='planner'
          title={
            <span className='inline-flex items-center gap-1.5'>
              <Calendar size={13} />
              <span>{t('ecosystem.hub.tabPlanner', { defaultValue: 'Planner 2027' })}</span>
            </span>
          }
        >
          <div className='pt-2 w-full min-w-0'>
            <Planner2027View onAskJarvis={onAskJarvis} />
          </div>
        </Tabs.TabPane>

        <Tabs.TabPane
          key='growth'
          title={
            <span className='inline-flex items-center gap-1.5'>
              <VideoTwo size={13} />
              <span>{t('ecosystem.hub.tabGrowth', { defaultValue: 'Growth (YT/IG)' })}</span>
            </span>
          }
        >
          <div className='pt-2 w-full min-w-0'>
            <SocialGrowthDashboard />
          </div>
        </Tabs.TabPane>

        <Tabs.TabPane
          key='apps'
          title={
            <span className='inline-flex items-center gap-1.5'>
              <ApplicationOne size={13} />
              <span>{t('ecosystem.hub.tabApps', { defaultValue: 'Apps & Web' })}</span>
            </span>
          }
        >
          <div className='pt-2 w-full min-w-0'>
            <AppDevDashboard />
          </div>
        </Tabs.TabPane>

        <Tabs.TabPane
          key='freelance'
          title={
            <span className='inline-flex items-center gap-1.5'>
              <Briefcase size={13} />
              <span>{t('ecosystem.hub.tabFreelance', { defaultValue: 'Freelance' })}</span>
            </span>
          }
        >
          <div className='pt-2 w-full min-w-0'>
            <FreelanceCrmDashboard />
          </div>
        </Tabs.TabPane>

        <Tabs.TabPane
          key='life'
          title={
            <span className='inline-flex items-center gap-1.5'>
              <Heart size={13} />
              <span>{t('ecosystem.hub.tabLife', { defaultValue: 'Life & Health' })}</span>
            </span>
          }
        >
          <div className='pt-2 w-full min-w-0'>
            <LifeHealthDashboard />
          </div>
        </Tabs.TabPane>

        <Tabs.TabPane
          key='sync'
          title={
            <span className='inline-flex items-center gap-1.5'>
              <LinkCloud size={13} />
              <span>{t('ecosystem.hub.tabSync', { defaultValue: 'Apps & Sync' })}</span>
            </span>
          }
        >
          <div className='pt-2 w-full min-w-0'>
            <ConnectorsHubView />
          </div>
        </Tabs.TabPane>
      </Tabs>
    </div>
  );
};

export * from './briefing';
export * from './planner';
export * from './connectors';
export * from './dashboards';
export * from './store';
export default EcosystemCommandHub;
