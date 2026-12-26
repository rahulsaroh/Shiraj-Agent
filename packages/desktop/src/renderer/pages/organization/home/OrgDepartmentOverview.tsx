/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { Button, Empty, Radio, Tag } from '@arco-design/web-react';
import { ArrowRight, Folder, Left, MessageOne, Peoples, Pushpin, Wallet } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import {
  formatCost,
  type CostDateRange,
  type CostModeClassificationContext,
  type CostPeriodPreset,
} from '@/common/costs';
import type { OrgConversation, OrgDepartmentNode, OrgNodeStatus, OrgProject } from '@/types/organization';
import { formatTokenCount } from '@/renderer/components/agent/ContextUsageIndicator';
import { CostPeriodSelector, createDefaultCustomRange, useCostSummary } from '@/renderer/components/costs';
import { costItems } from '@renderer/pages/costs/costReport';
import { useTeamList } from '@renderer/pages/team/hooks/useTeamList';
import { flattenTeams } from '../utils/orgCoherence';
import { ORG_THEME_PALETTE } from '../utils/orgTheme';
import { computeDepartmentCostBreakdown, getScopedChats } from './homeDataUtils';
import type { OrgHomeDateRange } from './types';
import styles from './OrgHome.module.css';

type OrgDepartmentOverviewProps = {
  department: OrgDepartmentNode;
  departments: OrgDepartmentNode[];
  projects: OrgProject[];
  conversations: OrgConversation[];
  nodeStatuses: Record<string, OrgNodeStatus>;
  dateRange: OrgHomeDateRange;
  onChangeDateRange: (range: OrgHomeDateRange) => void;
  onBackHome: () => void;
  onOpenProject: (departmentId: string, projectId: string) => void;
  onOpenDepartmentChat: (departmentId: string) => void;
  onOpenConversation: (conversationId: string) => void;
  isPinned: (pinId: string) => boolean;
  onTogglePinProject: (project: OrgProject) => void;
};

export const OrgDepartmentOverview: React.FC<OrgDepartmentOverviewProps> = ({
  department,
  departments,
  projects,
  conversations,
  nodeStatuses,
  dateRange,
  onChangeDateRange,
  onBackHome,
  onOpenProject,
  onOpenDepartmentChat,
  onOpenConversation,
  isPinned,
  onTogglePinProject,
}) => {
  const { t, i18n } = useTranslation();
  const locale = i18n?.language ?? 'en-US';
  const { teams } = useTeamList();
  const [costPreset, setCostPreset] = useState<CostPeriodPreset>(() =>
    dateRange === '7d' ? 'weekly' : dateRange === '30d' ? 'monthly' : 'all'
  );
  const [costCustomRange, setCostCustomRange] = useState<CostDateRange>(() => createDefaultCustomRange());

  const modeContext = useMemo<CostModeClassificationContext>(() => {
    const orgConversationIds = new Set<string>();
    for (const chat of conversations) {
      orgConversationIds.add(chat.id);
      if (chat.backendConversationId) orgConversationIds.add(chat.backendConversationId);
    }
    const orgProjectIds = new Set(projects.map((p) => p.id));
    const orgTeamIds = new Set<string>();
    for (const dept of departments) {
      for (const team of flattenTeams(dept.teams)) {
        orgTeamIds.add(team.id);
        if (team.backendTeamId) orgTeamIds.add(team.backendTeamId);
      }
    }
    return { orgConversationIds, orgProjectIds, orgTeamIds };
  }, [conversations, projects, departments]);

  const costSummary = useCostSummary({
    scope: 'organization',
    preset: costPreset,
    customRange: costCustomRange,
    modeContext,
  });

  const deptProjects = useMemo(
    () => projects.filter((p) => p.departmentId === department.id),
    [projects, department.id]
  );
  const recentChats = useMemo(
    () => getScopedChats(conversations, { departmentId: department.id }, 6),
    [conversations, department.id]
  );
  const teammates = useMemo(() => {
    const flat = flattenTeams(department.teams);
    const seen = new Set<string>();
    const list: Array<{ id: string; name: string; role: string; teamName: string }> = [];
    for (const team of flat) {
      for (const member of [team.teamLeadAgent, ...team.specialistMembers]) {
        if (!member || seen.has(member.id)) continue;
        seen.add(member.id);
        list.push({
          id: member.id,
          name: member.name,
          role: member.title || member.role || t('team.organization.home.memberRole', { defaultValue: 'Teammate' }),
          teamName: team.name,
        });
      }
    }
    return list;
  }, [department.teams, t]);

  const costData = useMemo(() => {
    const items = costItems(costSummary.data.entries, costSummary.data.runs, {
      departments,
      projects,
      conversations,
      teams,
    });
    return computeDepartmentCostBreakdown(items, department.id, projects, 'all');
  }, [costSummary.data.entries, costSummary.data.runs, departments, projects, conversations, teams, department.id]);

  const status = nodeStatuses[department.id] ?? department.status ?? 'idle';
  const palette = ORG_THEME_PALETTE[status];

  return (
    <div className='flex flex-col gap-16px w-full min-w-0' data-testid='org-department-overview'>
      <div className='flex items-center justify-between gap-12px flex-wrap'>
        <div className='flex items-center gap-8px min-w-0'>
          <Button type='text' size='small' icon={<Left size={14} />} onClick={onBackHome}>
            {t('team.organization.home.breadcrumbHome', { defaultValue: 'Home' })}
          </Button>
          <span className='text-t-tertiary'>/</span>
          <span
            className='size-8px rounded-full shrink-0'
            style={{ backgroundColor: palette.borderColor }}
            aria-hidden='true'
          />
          <h2 className='text-16px font-semibold text-t-primary m-0 truncate' title={department.name}>
            {department.name}
          </h2>
        </div>

        <div className='flex items-center gap-8px flex-wrap'>
          <Radio.Group
            type='button'
            size='small'
            value={dateRange}
            onChange={(val) => onChangeDateRange(val as OrgHomeDateRange)}
          >
            <Radio value='7d'>7d</Radio>
            <Radio value='30d'>30d</Radio>
            <Radio value='90d'>90d</Radio>
            <Radio value='all'>{t('team.organization.home.rangeAll', { defaultValue: 'All' })}</Radio>
          </Radio.Group>
          <Button
            type='primary'
            size='small'
            icon={<MessageOne size={14} />}
            onClick={() => onOpenDepartmentChat(department.id)}
          >
            {t('team.organization.talkToDepartmentHead', { defaultValue: 'Talk to Department Head' })}
          </Button>
        </div>
      </div>

      {department.description && <p className='text-12px text-t-secondary m-0'>{department.description}</p>}

      <section className='flex flex-col gap-10px'>
        <div className={styles.sectionHeader}>
          <div className='flex items-center gap-6px'>
            <Folder size={14} />
            <h3 className={styles.sectionTitle}>
              {t('team.organization.home.projectsSection', { defaultValue: 'Projects' })}
            </h3>
            <Tag size='small' bordered={false}>
              {deptProjects.length}
            </Tag>
          </div>
        </div>

        {deptProjects.length === 0 ? (
          <div className={styles.card}>
            <Empty
              description={t('team.organization.home.noProjectsInDept', {
                defaultValue: 'No projects in this department yet.',
              })}
            />
          </div>
        ) : (
          <div className={styles.cardGrid}>
            {deptProjects.map((project) => {
              const pinId = `project:${project.id}`;
              const pinned = isPinned(pinId);
              const projectStatus = nodeStatuses[project.id] ?? project.status ?? 'idle';
              return (
                <div
                  key={project.id}
                  role='button'
                  tabIndex={0}
                  className={`${styles.card} ${styles.cardInteractive}`}
                  data-testid={`org-dept-project-card-${project.id}`}
                  onClick={() => onOpenProject(department.id, project.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onOpenProject(department.id, project.id);
                    }
                  }}
                >
                  <div className={styles.sectionHeader}>
                    <span className='text-13px font-semibold text-t-primary truncate' title={project.name}>
                      {project.name}
                    </span>
                    <Tag size='small' bordered={false}>
                      {projectStatus}
                    </Tag>
                  </div>
                  {project.description && (
                    <span className='text-12px text-t-secondary line-clamp-2'>{project.description}</span>
                  )}
                  <div className='flex items-center justify-between gap-6px pt-4px border-t border-[var(--color-border-1)] mt-auto'>
                    <Button
                      type='text'
                      size='mini'
                      icon={<Pushpin size={12} theme={pinned ? 'filled' : 'outline'} />}
                      onClick={(e) => {
                        e.stopPropagation();
                        onTogglePinProject(project);
                      }}
                    >
                      {pinned
                        ? t('team.organization.home.pinned', { defaultValue: 'Pinned' })
                        : t('team.organization.home.pin', { defaultValue: 'Pin' })}
                    </Button>
                    <Button
                      type='text'
                      size='mini'
                      icon={<ArrowRight size={12} />}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenProject(department.id, project.id);
                      }}
                    >
                      {t('team.organization.home.open', { defaultValue: 'Open' })}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <div className={styles.panelGrid}>
        <section className={styles.card} data-testid='org-dept-cost-card'>
          <div className={styles.sectionHeader}>
            <div className='flex items-center gap-6px'>
              <Wallet size={14} />
              <h3 className={styles.sectionTitle}>
                {t('team.organization.home.trackedCost', { defaultValue: 'Tracked cost' })}
              </h3>
            </div>
            <Tag size='small' color='arcoblue'>
              {t('team.organization.home.estimatedLabel', { defaultValue: 'Estimate' })}
            </Tag>
          </div>
          <CostPeriodSelector
            size='mini'
            preset={costPreset}
            onPresetChange={setCostPreset}
            customRange={costCustomRange}
            onCustomRangeChange={setCostCustomRange}
            rangeError={costSummary.rangeError}
            loading={costSummary.loading}
            onRefresh={costSummary.refresh}
            testIdPrefix='org-dept-cost'
          />
          <div className='flex items-baseline gap-10px flex-wrap'>
            <span className={styles.statValue}>{formatCost(costData.totals.amount, { locale })}</span>
            <span className={styles.muted}>
              {formatTokenCount(costData.totals.tokens, locale)}{' '}
              {t('costs.settings.colTokens', { defaultValue: 'Tokens' })}
            </span>
            {costData.totals.unknown > 0 && (
              <Tag size='small' color='orange'>
                {costData.totals.unknown}{' '}
                {t('team.organization.home.unknownCostRows', { defaultValue: 'unpriced turns' })}
              </Tag>
            )}
          </div>
          {costData.rows.length === 0 ? (
            <span className={styles.muted}>
              {t('team.organization.home.noCostData', {
                defaultValue: 'No tracked usage recorded in this department for the selected range.',
              })}
            </span>
          ) : (
            <div className='flex flex-col gap-6px'>
              {costData.rows.slice(0, 6).map((row) => (
                <div key={`${row.kind}:${row.id}`} className={styles.listRow}>
                  <div className='flex items-center gap-6px min-w-0'>
                    <Tag size='small' bordered={false}>
                      {row.kind}
                    </Tag>
                    <span className='text-12px text-t-primary truncate'>{row.name}</span>
                  </div>
                  <span className='text-12px text-t-secondary tabular-nums shrink-0'>
                    {row.amount > 0
                      ? formatCost(row.amount)
                      : t('team.organization.home.unknownCost', { defaultValue: 'Unknown' })}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className={styles.card}>
          <div className={styles.sectionHeader}>
            <div className='flex items-center gap-6px'>
              <MessageOne size={14} />
              <h3 className={styles.sectionTitle}>
                {t('team.organization.home.recentChats', { defaultValue: 'Recent chats' })}
              </h3>
            </div>
            <Tag size='small' bordered={false}>
              {recentChats.length}
            </Tag>
          </div>
          {recentChats.length === 0 ? (
            <span className={styles.muted}>
              {t('team.organization.home.noRecentChats', {
                defaultValue: 'No department or project chats yet.',
              })}
            </span>
          ) : (
            <div className='flex flex-col gap-6px'>
              {recentChats.map((chat) => (
                <div key={chat.id} className={styles.listRow}>
                  <span className='text-12px text-t-primary truncate'>{chat.title}</span>
                  <Button type='text' size='mini' onClick={() => onOpenConversation(chat.id)}>
                    {t('team.organization.home.open', { defaultValue: 'Open' })}
                  </Button>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className={styles.card}>
          <div className={styles.sectionHeader}>
            <div className='flex items-center gap-6px'>
              <Peoples size={14} />
              <h3 className={styles.sectionTitle}>
                {t('team.organization.home.teammatesSection', { defaultValue: 'Teammates' })}
              </h3>
            </div>
            <Tag size='small' bordered={false}>
              {teammates.length}
            </Tag>
          </div>
          {teammates.length === 0 ? (
            <span className={styles.muted}>
              {t('team.organization.home.noTeammates', {
                defaultValue: 'No teammates assigned to this department yet.',
              })}
            </span>
          ) : (
            <div className='flex flex-col gap-6px'>
              {teammates.slice(0, 8).map((member) => (
                <div key={member.id} className={styles.listRow}>
                  <div className='flex flex-col min-w-0'>
                    <span className='text-12px font-medium text-t-primary truncate'>{member.name}</span>
                    <span className='text-11px text-t-tertiary truncate'>{member.role}</span>
                  </div>
                  <Tag size='small' bordered={false}>
                    {member.teamName}
                  </Tag>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
