/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, Drawer, Message } from '@arco-design/web-react';
import { Left } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { LifeDrilldownTarget } from '@/common/lifeos/cardCommandProtocol';
import type { OrgConversation, OrgDepartmentNode, OrgNodeStatus, OrgProject } from '@/types/organization';
import type { OrgTask } from '@/types/orgTasks';
import { OrgTasksView } from '../../../commandCenter/OrgTasksView';
import { OrgDepartmentOverview } from '../../../home/OrgDepartmentOverview';
import { OrgProjectDashboard } from '../../../home/OrgProjectDashboard';
import type { OrgHomeDateRange, OrgHomeSourceEvent, ProjectConnectionState } from '../../../home/types';
import { openDockedOrgChat } from '../../store';
import { LIFE_WIDGET_DESCRIPTORS, type LifeWidgetRenderContext } from './lifeWidgetRegistry';

type LifeDrilldownDrawerProps = {
  drilldown: LifeDrilldownTarget | null;
  containerRef: React.RefObject<HTMLDivElement | null>;
  departments: OrgDepartmentNode[];
  projects: OrgProject[];
  conversations: OrgConversation[];
  nodeStatuses: Record<string, OrgNodeStatus>;
  dateRange: OrgHomeDateRange;
  connectionsByProject: Record<string, ProjectConnectionState>;
  widgetContext: LifeWidgetRenderContext;
  onChangeDateRange: (range: OrgHomeDateRange) => void;
  onUpdateConnection: (projectId: string, conn: ProjectConnectionState) => void;
  onRecordEvents: (events: OrgHomeSourceEvent[]) => number;
  isPinned: (pinId: string) => boolean;
  onTogglePinProject: (project: OrgProject) => void;
  onTogglePinPanel: (project: OrgProject, panelKey: string, title: string) => void;
  onOpenDepartment: (departmentId: string) => void;
  onOpenProject: (departmentId: string, projectId: string, focusPanel?: string) => void;
  onOpenConversation: (conversationId: string) => void;
  onOpenChatForTask: (task: OrgTask) => void;
  onClose: () => void;
};

export const LifeDrilldownDrawer: React.FC<LifeDrilldownDrawerProps> = ({
  drilldown,
  containerRef,
  departments,
  projects,
  conversations,
  nodeStatuses,
  dateRange,
  connectionsByProject,
  widgetContext,
  onChangeDateRange,
  onUpdateConnection,
  onRecordEvents,
  isPinned,
  onTogglePinProject,
  onTogglePinPanel,
  onOpenDepartment,
  onOpenProject,
  onOpenConversation,
  onOpenChatForTask,
  onClose,
}) => {
  const { t } = useTranslation();
  const [messageApi, messageContextHolder] = Message.useMessage();

  const activeDepartment =
    drilldown?.kind === 'department'
      ? departments.find((d) => d.id === drilldown.id)
      : drilldown?.kind === 'project'
        ? (departments.find((d) => d.id === drilldown.departmentId) ??
          departments.find((d) => projects.some((p) => p.id === drilldown.id && p.departmentId === d.id)))
        : undefined;

  const activeProject = drilldown?.kind === 'project' ? projects.find((p) => p.id === drilldown.id) : undefined;

  const headerTitle = (() => {
    if (!drilldown) return '';
    if (drilldown.kind === 'department') {
      return `${t('ecosystem.lifeCard.title', { defaultValue: 'Life' })} › ${activeDepartment?.name ?? drilldown.title ?? drilldown.id}`;
    }
    if (drilldown.kind === 'project') {
      return `${t('ecosystem.lifeCard.title', { defaultValue: 'Life' })} › ${activeDepartment?.name ?? ''} › ${activeProject?.name ?? drilldown.title ?? drilldown.id}`;
    }
    if (drilldown.kind === 'goal') {
      return `${t('ecosystem.lifeCard.title', { defaultValue: 'Life' })} › ${drilldown.title ?? t('ecosystem.lifeCard.widgetGoals', { defaultValue: 'Goal Tasks' })}`;
    }
    const desc = LIFE_WIDGET_DESCRIPTORS[drilldown.id];
    return `${t('ecosystem.lifeCard.title', { defaultValue: 'Life' })} › ${desc ? t(desc.titleKey, { defaultValue: desc.defaultTitle }) : drilldown.id}`;
  })();

  return (
    <>
      {messageContextHolder}
      <Drawer
        visible={Boolean(drilldown)}
        placement='right'
        width='min(820px, 94%)'
        getPopupContainer={() => containerRef.current ?? document.body}
        style={{ position: 'absolute' }}
        maskStyle={{ position: 'absolute' }}
        footer={null}
        unmountOnExit
        onCancel={onClose}
        title={
          <div className='flex items-center gap-8px min-w-0' data-testid='life-drilldown-header'>
            <Button
              type='text'
              size='mini'
              icon={<Left size={14} />}
              aria-label={t('ecosystem.lifeCard.backToLife', { defaultValue: 'Back to Life' })}
              onClick={onClose}
            />
            <span className='text-sm font-semibold text-t-primary truncate'>{headerTitle}</span>
          </div>
        }
        bodyStyle={{ padding: '16px 20px', overflowY: 'auto' }}
      >
        {drilldown?.kind === 'department' && activeDepartment && (
          <OrgDepartmentOverview
            department={activeDepartment}
            departments={departments}
            projects={projects}
            conversations={conversations}
            nodeStatuses={nodeStatuses}
            dateRange={dateRange}
            onChangeDateRange={onChangeDateRange}
            onBackHome={onClose}
            onOpenProject={(deptId, projId) => onOpenProject(deptId, projId)}
            onOpenDepartmentChat={(deptId) => {
              openDockedOrgChat({ targetKey: `dept:${deptId}` });
              messageApi.info?.(
                t('ecosystem.lifeCard.switchedDockedChat', {
                  defaultValue: 'Switched docked chat to department head.',
                })
              );
            }}
            onOpenConversation={onOpenConversation}
            isPinned={isPinned}
            onTogglePinProject={onTogglePinProject}
          />
        )}

        {drilldown?.kind === 'project' && activeDepartment && activeProject && (
          <OrgProjectDashboard
            department={activeDepartment}
            project={activeProject}
            departments={departments}
            projects={projects}
            conversations={conversations}
            dateRange={dateRange}
            focusPanel={drilldown.focusPanel}
            connectionOverride={connectionsByProject[activeProject.id]}
            onUpdateConnection={onUpdateConnection}
            onRecordEvents={onRecordEvents}
            onBackHome={onClose}
            onBackDepartment={(deptId) => onOpenDepartment(deptId)}
            onOpenProjectChat={() => {
              openDockedOrgChat({ targetKey: `dept:${activeDepartment.id}` });
            }}
            onOpenConversation={onOpenConversation}
            isPinned={isPinned}
            onTogglePinProject={onTogglePinProject}
            onTogglePinPanel={onTogglePinPanel}
          />
        )}

        {drilldown?.kind === 'goal' && <OrgTasksView initialGoalId={drilldown.id} onOpenChat={onOpenChatForTask} />}

        {drilldown?.kind === 'widget' && LIFE_WIDGET_DESCRIPTORS[drilldown.id]?.render(widgetContext)}
      </Drawer>
    </>
  );
};
