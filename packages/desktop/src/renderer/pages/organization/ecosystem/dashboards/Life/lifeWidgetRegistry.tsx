/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Button, Empty, Radio, Skeleton, Tag } from '@arco-design/web-react';
import {
  ApplicationOne,
  Calendar,
  Heart,
  LinkCloud,
  Mail,
  NetworkTree,
  Shield,
  SunOne,
  Target,
  Time,
  VideoTwo,
} from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { ecosystem as ecosystemIpc } from '@/common/adapter/ipcBridge';
import type { LifeDrilldownTarget } from '@/common/lifeos/cardCommandProtocol';
import type { LifeWidgetId } from '@/common/lifeos/lifeLayoutRules';
import type { OrgConversation, OrgDepartmentNode, OrgNodeStatus, OrgProject } from '@/types/organization';
import { OrgGoalsView } from '../../../commandCenter/OrgGoalsView';
import { OrgHomeActiveTab } from '../../../home/OrgHomeActiveTab';
import { OrgHomeDepartmentsTab } from '../../../home/OrgHomeDepartmentsTab';
import type { OrgHomePin, OrgHomeSourceEvent } from '../../../home/types';
import { OrgHealthDashboard } from '../../../OrgHealthDashboard';
import { TriageApprovalQueuePanel } from '../../../triage';
import { MorningBriefingView } from '../../briefing';
import { ConnectorsHubView } from '../../connectors';
import { Planner2027View } from '../../planner';
import { AppDevDashboard } from '../AppDevDashboard';
import { FreelanceCrmDashboard } from '../FreelanceCrmDashboard';
import { LifeHealthDashboard } from '../LifeHealthDashboard';
import { SocialGrowthDashboard } from '../SocialGrowthDashboard';
import { ScheduledTasksWidget } from './ScheduledTasksWidget';

type DigestAccountSummaryShape = {
  provider: string;
  accountLabel?: string;
  displayName?: string;
  accountHandle?: string;
  total?: number;
  messagesTotal?: number;
  notificationsTotal?: number;
  useful?: number;
  usefulCount?: number;
  urgentCount?: number;
  needsReplyCount?: number;
  noise?: number;
  noiseCount?: number;
};

type DigestDomainSummaryShape = {
  total?: number;
  totalMessages?: number;
  totalNotifications?: number;
  useful?: number;
  usefulCount?: number;
  urgentCount?: number;
  needsReplyCount?: number;
  noise?: number;
  noiseCount?: number;
  byAccount?: DigestAccountSummaryShape[];
};

export type DailyPersonalDigestRow = {
  dateKey?: string;
  totalNotifications?: number;
  usefulCount?: number;
  noiseCount?: number;
  pendingRepliesCount?: number;
  byAccount?: Array<{
    provider: string;
    accountLabel: string;
    total: number;
    useful: number;
    noise: number;
  }>;
  summary?: string;
  /** Canonical EcoDailyPersonalDigest fields from `@/common/triage`. */
  mailSummary?: DigestDomainSummaryShape;
  messagingSummary?: DigestDomainSummaryShape;
  socialDigest?: DigestDomainSummaryShape;
  approvalsSummary?: { pendingCount?: number; pendingApprovalCount?: number };
  spokenBriefingSummary?: string | null;
};

function domainTotal(p: DigestDomainSummaryShape | undefined): number {
  if (!p) return 0;
  if (typeof p.total === 'number') return p.total;
  return Number(p.totalMessages ?? 0) + Number(p.totalNotifications ?? 0);
}

function domainUseful(p: DigestDomainSummaryShape | undefined): number {
  if (!p) return 0;
  if (typeof p.useful === 'number') return p.useful;
  return Number(p.usefulCount ?? 0) + Number(p.urgentCount ?? 0) + Number(p.needsReplyCount ?? 0);
}

function domainNoise(p: DigestDomainSummaryShape | undefined): number {
  if (!p) return 0;
  if (typeof p.noise === 'number') return p.noise;
  return Number(p.noiseCount ?? 0);
}

function normalizeDigestRow(raw: DailyPersonalDigestRow | null): DailyPersonalDigestRow | null {
  if (!raw) return null;
  if (raw.totalNotifications != null || (raw.byAccount && raw.byAccount.length > 0)) return raw;
  const parts = [raw.mailSummary, raw.messagingSummary, raw.socialDigest].filter(Boolean);
  if (parts.length === 0 && !raw.spokenBriefingSummary) return null;
  const total = parts.reduce((sum, p) => sum + domainTotal(p), 0);
  const useful = parts.reduce((sum, p) => sum + domainUseful(p), 0);
  const noise = parts.reduce((sum, p) => sum + domainNoise(p), 0);
  const mergedAccounts = parts
    .flatMap((p) => p?.byAccount ?? [])
    .map((acct) => ({
      provider: acct.provider,
      accountLabel: acct.accountLabel || acct.displayName || acct.accountHandle || acct.provider,
      total:
        typeof acct.total === 'number'
          ? acct.total
          : Number(acct.messagesTotal ?? 0) + Number(acct.notificationsTotal ?? 0),
      useful:
        typeof acct.useful === 'number'
          ? acct.useful
          : Number(acct.usefulCount ?? 0) + Number(acct.urgentCount ?? 0) + Number(acct.needsReplyCount ?? 0),
      noise: typeof acct.noise === 'number' ? acct.noise : Number(acct.noiseCount ?? 0),
    }));
  return {
    ...raw,
    totalNotifications: total,
    usefulCount: useful,
    noiseCount: noise,
    pendingRepliesCount:
      raw.approvalsSummary?.pendingApprovalCount ?? raw.approvalsSummary?.pendingCount ?? raw.pendingRepliesCount,
    byAccount: mergedAccounts.length > 0 ? mergedAccounts : raw.byAccount,
    summary: raw.summary ?? raw.spokenBriefingSummary ?? undefined,
  };
}

type OptionalDigestBridge = {
  getDailyPersonalDigest?: (
    dateKey?: string
  ) => Promise<{ success?: boolean; data?: DailyPersonalDigestRow | null } | DailyPersonalDigestRow | null>;
};

/**
 * Daily Notifications & Personal Digest widget slot.
 * Reads from `eco_daily_personal_digest` via optional `ecosystem.getDailyPersonalDigest` IPC once landed,
 * and renders a clean ready-to-connect placeholder slot until accounts/digest data exist.
 */
export const DailyInboxDigestWidget: React.FC<{
  onOpenConnectors: () => void;
  onOpenSocialBrowser?: () => void;
}> = ({ onOpenConnectors, onOpenSocialBrowser }) => {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(true);
  const [digest, setDigest] = useState<DailyPersonalDigestRow | null>(null);

  useEffect(() => {
    let active = true;
    const bridge = ecosystemIpc as unknown as OptionalDigestBridge;
    if (typeof bridge?.getDailyPersonalDigest !== 'function') {
      setLoading(false);
      return;
    }
    void bridge
      .getDailyPersonalDigest()
      .then((res) => {
        if (!active) return;
        const raw =
          res && typeof res === 'object' && 'data' in res
            ? (res.data ?? null)
            : ((res as DailyPersonalDigestRow | null) ?? null);
        setDigest(normalizeDigestRow(raw));
      })
      .catch(() => {
        if (active) setDigest(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (loading) {
    return <Skeleton text={{ rows: 3 }} animation />;
  }

  if (digest && (digest.totalNotifications != null || (digest.byAccount && digest.byAccount.length > 0))) {
    return (
      <div className='flex flex-col gap-10px' data-testid='life-daily-inbox-digest-live'>
        <div className='grid grid-cols-3 gap-8px'>
          <div className='p-8px rounded-8px bg-2 border border-b-light'>
            <div className='text-[11px] text-t-tertiary'>
              {t('ecosystem.lifeCard.digestTotal', { defaultValue: 'Total' })}
            </div>
            <div className='text-16px font-bold text-t-primary tabular-nums'>{digest.totalNotifications ?? 0}</div>
          </div>
          <div className='p-8px rounded-8px bg-2 border border-b-light'>
            <div className='text-[11px] text-t-tertiary'>
              {t('ecosystem.lifeCard.digestUseful', { defaultValue: 'Useful' })}
            </div>
            <div className='text-16px font-bold text-success tabular-nums'>{digest.usefulCount ?? 0}</div>
          </div>
          <div className='p-8px rounded-8px bg-2 border border-b-light'>
            <div className='text-[11px] text-t-tertiary'>
              {t('ecosystem.lifeCard.digestNoise', { defaultValue: 'Noise' })}
            </div>
            <div className='text-16px font-bold text-t-secondary tabular-nums'>{digest.noiseCount ?? 0}</div>
          </div>
        </div>
        {digest.summary && <p className='m-0 text-xs text-t-secondary'>{digest.summary}</p>}
        {digest.byAccount && digest.byAccount.length > 0 && (
          <div className='flex flex-col gap-6px'>
            {digest.byAccount.map((acct) => (
              <div
                key={`${acct.provider}:${acct.accountLabel}`}
                className='flex items-center justify-between gap-8px px-10px py-6px rounded-8px bg-2 border border-b-light text-xs'
              >
                <div className='flex items-center gap-6px min-w-0'>
                  <Tag size='small' bordered={false}>
                    {acct.provider}
                  </Tag>
                  <span className='font-medium text-t-primary truncate'>{acct.accountLabel}</span>
                </div>
                <span className='text-t-secondary tabular-nums shrink-0'>
                  {acct.useful} / {acct.total}
                </span>
              </div>
            ))}
          </div>
        )}
        <TriageApprovalQueuePanel compact approvedChannel='life_card' />
      </div>
    );
  }

  return (
    <div className='flex flex-col gap-10px' data-testid='life-daily-inbox-digest-placeholder'>
      <div className='flex flex-wrap gap-6px'>
        <Tag size='small' bordered={false}>
          {t('ecosystem.lifeCard.channelMail', { defaultValue: 'Mail' })}
        </Tag>
        <Tag size='small' bordered={false}>
          {t('ecosystem.lifeCard.channelWhatsapp', { defaultValue: 'WhatsApp Web' })}
        </Tag>
        <Tag size='small' bordered={false}>
          {t('ecosystem.lifeCard.channelInstagram', { defaultValue: 'Instagram' })}
        </Tag>
        <Tag size='small' bordered={false}>
          {t('ecosystem.lifeCard.channelFacebook', { defaultValue: 'Facebook' })}
        </Tag>
      </div>
      <Empty
        description={t('ecosystem.lifeCard.digestEmpty', {
          defaultValue:
            'Daily notification triage (useful vs noise counts and pending reply approvals across Mail, WhatsApp, Instagram & Facebook) will appear here once accounts sync to the personal digest.',
        })}
      />
      <TriageApprovalQueuePanel compact approvedChannel='life_card' />
      <div className='flex flex-wrap justify-end gap-8px'>
        {onOpenSocialBrowser && (
          <Button size='mini' type='primary' onClick={onOpenSocialBrowser}>
            {t('ecosystem.lifeCard.openSocialBrowser', { defaultValue: 'Open Social Browser' })}
          </Button>
        )}
        <Button size='mini' type='outline' icon={<LinkCloud size={12} />} onClick={onOpenConnectors}>
          {t('ecosystem.lifeCard.connectSources', { defaultValue: 'Connect accounts' })}
        </Button>
      </div>
    </div>
  );
};

const AppsAndFreelanceCombinedWidget: React.FC = () => {
  const { t } = useTranslation();
  const [subView, setSubView] = useState<'apps' | 'freelance'>('apps');

  return (
    <div className='flex flex-col gap-10px'>
      <Radio.Group
        type='button'
        size='mini'
        value={subView}
        onChange={(val) => setSubView(val as 'apps' | 'freelance')}
      >
        <Radio value='apps'>{t('ecosystem.hub.tabApps', { defaultValue: 'Apps & Web' })}</Radio>
        <Radio value='freelance'>{t('ecosystem.hub.tabFreelance', { defaultValue: 'Freelance' })}</Radio>
      </Radio.Group>
      {subView === 'apps' ? <AppDevDashboard /> : <FreelanceCrmDashboard />}
    </div>
  );
};

export type LifeWidgetRenderContext = {
  departments: OrgDepartmentNode[];
  projects: OrgProject[];
  conversations: OrgConversation[];
  nodeStatuses: Record<string, OrgNodeStatus>;
  pins: OrgHomePin[];
  events: OrgHomeSourceEvent[];
  onOpenDrilldown: (target: LifeDrilldownTarget) => void;
  onReorderPin: (fromIndex: number, toIndex: number) => void;
  onUnpin: (pinId: string) => void;
  onAskJarvis: (prompt: string) => void;
  onOpenSocialBrowser?: () => void;
  onOpenConversation?: (conversationId: string) => void;
  onOpenAutomation?: () => void;
};

export type LifeWidgetDescriptor = {
  id: LifeWidgetId;
  titleKey: string;
  defaultTitle: string;
  icon: React.ReactNode;
  render: (ctx: LifeWidgetRenderContext) => React.ReactNode;
};

export const LIFE_WIDGET_DESCRIPTORS: Record<LifeWidgetId, LifeWidgetDescriptor> = {
  health_readiness: {
    id: 'health_readiness',
    titleKey: 'ecosystem.lifeCard.widgetHealth',
    defaultTitle: 'Health & Readiness',
    icon: <Heart size={15} />,
    render: () => <LifeHealthDashboard />,
  },
  planner_today: {
    id: 'planner_today',
    titleKey: 'ecosystem.lifeCard.widgetPlanner',
    defaultTitle: 'Planners & Habits',
    icon: <Calendar size={15} />,
    render: (ctx) => <Planner2027View onAskJarvis={ctx.onAskJarvis} />,
  },
  goals_milestones: {
    id: 'goals_milestones',
    titleKey: 'ecosystem.lifeCard.widgetGoals',
    defaultTitle: 'Goals & Milestones',
    icon: <Target size={15} />,
    render: (ctx) => (
      <OrgGoalsView
        onNavigateTasks={(goalId) => ctx.onOpenDrilldown({ kind: 'goal', id: goalId, title: 'Goal Tasks' })}
      />
    ),
  },
  youtube_social: {
    id: 'youtube_social',
    titleKey: 'ecosystem.lifeCard.widgetSocial',
    defaultTitle: 'YouTube & Social Channels',
    icon: <VideoTwo size={15} />,
    render: () => <SocialGrowthDashboard />,
  },
  departments_projects: {
    id: 'departments_projects',
    titleKey: 'ecosystem.lifeCard.widgetOrg',
    defaultTitle: 'Departments & Projects',
    icon: <NetworkTree size={15} />,
    render: (ctx) => (
      <div className='flex flex-col gap-14px'>
        {ctx.pins.length > 0 && (
          <OrgHomeActiveTab
            pins={ctx.pins}
            events={ctx.events}
            departments={ctx.departments}
            projects={ctx.projects}
            onOpenProject={(departmentId, projectId, focusPanel) => {
              const proj = ctx.projects.find((p) => p.id === projectId);
              ctx.onOpenDrilldown({
                kind: 'project',
                departmentId,
                id: projectId,
                focusPanel,
                title: proj?.name ?? projectId,
              });
            }}
            onReorderPin={ctx.onReorderPin}
            onUnpin={ctx.onUnpin}
          />
        )}
        <OrgHomeDepartmentsTab
          departments={ctx.departments}
          projects={ctx.projects}
          conversations={ctx.conversations}
          nodeStatuses={ctx.nodeStatuses}
          onOpenDepartment={(departmentId) => {
            const dept = ctx.departments.find((d) => d.id === departmentId);
            ctx.onOpenDrilldown({
              kind: 'department',
              id: departmentId,
              title: dept?.name ?? departmentId,
            });
          }}
        />
      </div>
    ),
  },
  scheduled_tasks: {
    id: 'scheduled_tasks',
    titleKey: 'ecosystem.lifeCard.widgetScheduledTasks',
    defaultTitle: 'Scheduled Tasks',
    icon: <Time size={15} />,
    render: (ctx) => (
      <ScheduledTasksWidget
        departments={ctx.departments}
        projects={ctx.projects}
        conversations={ctx.conversations}
        onOpenDrilldown={ctx.onOpenDrilldown}
        onOpenConversation={ctx.onOpenConversation}
        onOpenAutomation={ctx.onOpenAutomation}
      />
    ),
  },
  briefing_approvals: {
    id: 'briefing_approvals',
    titleKey: 'ecosystem.lifeCard.widgetBriefing',
    defaultTitle: 'Morning Briefing & Approvals',
    icon: <SunOne size={15} />,
    render: (ctx) => <MorningBriefingView onAskJarvis={ctx.onAskJarvis} />,
  },
  apps_freelance: {
    id: 'apps_freelance',
    titleKey: 'ecosystem.lifeCard.widgetAppsFreelance',
    defaultTitle: 'Apps, Web & Freelance',
    icon: <ApplicationOne size={15} />,
    render: () => <AppsAndFreelanceCombinedWidget />,
  },
  daily_inbox_digest: {
    id: 'daily_inbox_digest',
    titleKey: 'ecosystem.lifeCard.widgetDigest',
    defaultTitle: 'Daily Notifications & Triage',
    icon: <Mail size={15} />,
    render: (ctx) => (
      <DailyInboxDigestWidget
        onOpenSocialBrowser={ctx.onOpenSocialBrowser}
        onOpenConnectors={() =>
          ctx.onOpenDrilldown({
            kind: 'widget',
            id: 'connectors_sync',
            title: 'Connected Apps & Devices',
          })
        }
      />
    ),
  },
  org_ops_health: {
    id: 'org_ops_health',
    titleKey: 'ecosystem.lifeCard.widgetOps',
    defaultTitle: 'System Health, Automation & Costs',
    icon: <Shield size={15} />,
    render: () => <OrgHealthDashboard embedded />,
  },
  connectors_sync: {
    id: 'connectors_sync',
    titleKey: 'ecosystem.lifeCard.widgetConnectors',
    defaultTitle: 'Connected Apps & Devices',
    icon: <LinkCloud size={15} />,
    render: () => <ConnectorsHubView />,
  },
};
