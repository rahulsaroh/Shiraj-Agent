/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Button, Dropdown, Menu, Modal, Input, Radio } from '@arco-design/web-react';
import { Down, MoreOne, NetworkTree, Plus, Up } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { getOrganizationResetBackup, getOrganizationResetSummary, useOrgStore } from '../store/useOrgStore';
import { runDemoDelegation, type DemoDelegationResult } from '../utils/orgDemoTour';
import { downloadTextContent } from '@/renderer/utils/file/download';

type OrgCanvasToolbarProps = {
  direction: 'TB' | 'LR';
  onToggleDirection: () => void;
  onFitView: () => void;
  onToggleExpandAll: () => void;
  isAllExpanded: boolean;
  onNewRootDepartment: () => void;
  onNewProject: () => void;
  onOpenSeedModal: () => void;
};

export const OrgCanvasToolbar: React.FC<OrgCanvasToolbarProps> = ({
  direction,
  onToggleDirection,
  onFitView,
  onToggleExpandAll,
  isAllExpanded,
  onNewRootDepartment,
  onNewProject,
  onOpenSeedModal,
}) => {
  const { t } = useTranslation();
  const [minimized, setMinimized] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [demoOpen, setDemoOpen] = useState(false);
  const [demoDirective, setDemoDirective] = useState('');
  const [demoResult, setDemoResult] = useState<DemoDelegationResult | null>(null);
  const toggleLabel = minimized
    ? t('team.organization.restoreCommandCenter', { defaultValue: 'Restore controls' })
    : t('team.organization.minimizeCommandCenter', { defaultValue: 'Minimize' });
  const { resetToDefault, orgViewMode, setOrgViewMode, activeFilter, setActiveFilter, hierarchy, projects } =
    useOrgStore();

  const openDemoMode = () => {
    if (!demoDirective.trim()) {
      const firstProject = projects?.[0];
      const firstDepartment = hierarchy?.departments?.[0];
      setDemoDirective(
        firstProject
          ? `Add a splash screen to ${firstProject.name}`
          : firstDepartment
            ? `Work with the ${firstDepartment.name} department`
            : 'Improve my organization'
      );
    }
    setDemoResult(null);
    setDemoOpen(true);
  };

  const runDemoPreview = () => {
    if (!hierarchy) return;
    setDemoResult(runDemoDelegation({ hierarchy, projects: projects ?? [], directive: demoDirective }));
  };

  const resetSummary = resetOpen ? getOrganizationResetSummary() : null;

  return (
    <div className='z-10 mx-auto box-border flex max-h-[48%] w-full max-w-1280px shrink-0 flex-col gap-4px px-8px pb-8px'>
      <div className='flex min-h-0 flex-col overflow-hidden rounded-12px border border-primary/60 bg-[var(--color-bg-2)] shadow-sm'>
        <div className='flex shrink-0 items-center justify-between gap-8px px-8px py-4px border-b border-[var(--color-border-2)]'>
          <div className='flex min-w-0 items-center gap-6px text-t-primary'>
            <NetworkTree size={15} className='shrink-0 text-primary' />
            <div className='min-w-0 truncate text-sm font-semibold' title={t('team.organization.canvasCommandCenter')}>
              {t('team.organization.canvasCommandCenter', { defaultValue: '2D Org Command Center' })}
            </div>
          </div>
          <Button
            size='mini'
            type='text'
            className='shrink-0 text-t-secondary'
            icon={minimized ? <Up size={14} /> : <Down size={14} />}
            aria-label={toggleLabel}
            title={toggleLabel}
            onClick={() => setMinimized((value) => !value)}
            aria-expanded={!minimized}
          />
        </div>
        <div hidden={minimized} className={minimized ? 'hidden' : 'flex min-h-0 items-center gap-8px p-6px'}>
          <div className='flex min-w-0 items-center gap-8px overflow-x-auto'>
            <Radio.Group
              type='button'
              size='small'
              value={orgViewMode}
              onChange={(view) => setOrgViewMode(view)}
              className='shrink-0'
            >
              <Radio value='chat'>{t('team.organization.chatView', { defaultValue: 'Chat' })}</Radio>
              <Radio value='split'>{t('team.organization.splitView', { defaultValue: 'Split' })}</Radio>
              <Radio value='canvas'>{t('team.organization.canvasView', { defaultValue: 'Canvas' })}</Radio>
              <Radio value='command_center'>{t('team.organization.commandCenterView')}</Radio>
            </Radio.Group>
            <Radio.Group
              type='button'
              size='small'
              value={activeFilter}
              onChange={setActiveFilter}
              className='shrink-0'
            >
              {(['all', 'active', 'dormant', 'shared'] as const).map((filter) => (
                <Radio key={filter} value={filter}>
                  {t(`team.organization.filter${filter.charAt(0).toUpperCase()}${filter.slice(1)}`)}
                </Radio>
              ))}
            </Radio.Group>
          </div>
          <Button
            className='ms-auto shrink-0'
            size='small'
            type='primary'
            icon={<Plus size={13} />}
            onClick={onNewRootDepartment}
          >
            {t('team.organization.addDepartment')}
          </Button>
          <Dropdown
            trigger='click'
            position='br'
            droplist={
              <Menu
                onClickMenuItem={(key) => {
                  if (key === 'direction') onToggleDirection();
                  if (key === 'fit') onFitView();
                  if (key === 'expand') onToggleExpandAll();
                  if (key === 'project') onNewProject();
                  if (key === 'templates') onOpenSeedModal();
                  if (key === 'demo') openDemoMode();
                  if (key === 'reset') setResetOpen(true);
                }}
              >
                <Menu.Item key='direction'>
                  {t(direction === 'TB' ? 'team.organization.verticalLayout' : 'team.organization.horizontalLayout')}
                </Menu.Item>
                <Menu.Item key='fit'>{t('team.organization.fitView', { defaultValue: 'Fit view' })}</Menu.Item>
                <Menu.Item key='expand'>
                  {t(isAllExpanded ? 'team.organization.collapseAll' : 'team.organization.expandAll')}
                </Menu.Item>
                <Menu.Item key='project'>{t('team.organization.addProject')}</Menu.Item>
                <Menu.Item key='templates'>{t('team.organization.templatesAction')}</Menu.Item>
                <Menu.Item key='demo'>{t('team.organization.demoAction')}</Menu.Item>
                <Menu.Item key='reset'>{t('team.organization.resetAction', { defaultValue: 'Reset' })}</Menu.Item>
              </Menu>
            }
          >
            <Button
              size='small'
              type='secondary'
              className='shrink-0'
              icon={<MoreOne size={16} />}
              aria-label={t('team.organization.moreActions', { defaultValue: 'More actions' })}
            />
          </Dropdown>
        </div>

        <Modal
          visible={resetOpen}
          title={t('team.organization.resetTitle', { defaultValue: 'Reset Organization' })}
          onCancel={() => setResetOpen(false)}
          footer={
            <>
              <Button onClick={() => setResetOpen(false)}>{t('common.cancel')}</Button>
              <Button
                onClick={() => {
                  const backup = getOrganizationResetBackup();
                  downloadTextContent(JSON.stringify(backup, null, 2), 'organization-backup.json', 'application/json');
                }}
              >
                {t('team.organization.resetExport', { defaultValue: 'Export backup' })}
              </Button>
              <Button
                type='primary'
                status='danger'
                onClick={() => {
                  resetToDefault();
                  setResetOpen(false);
                  setTimeout(onFitView, 100);
                }}
              >
                {t('team.organization.resetAction', { defaultValue: 'Reset' })}
              </Button>
            </>
          }
        >
          <div className='flex flex-col gap-10px text-sm text-t-primary'>
            <div>
              {t('team.organization.resetDetails', {
                defaultValue:
                  'Resetting replaces the Organization hierarchy, projects, chats, and scheduled jobs with their defaults. Export a backup first if you need a copy.',
              })}
            </div>
            <div className='font-semibold'>
              {t('team.organization.resetExportFirst', { defaultValue: 'Export a backup first — recommended.' })}
            </div>
            {resetSummary ? (
              <div className='flex flex-col gap-4px rounded-8px border border-border-2 bg-fill-2 p-10px text-xs'>
                <div className='font-semibold'>
                  {t('team.organization.resetWillDelete', {
                    defaultValue: 'This will delete the following current organization data:',
                  })}
                </div>
                <div>
                  {t('team.organization.resetDepartments', {
                    defaultValue: 'Departments ({{count}}): {{names}}',
                    count: resetSummary.departmentCount,
                    names: resetSummary.departments.length > 0 ? resetSummary.departments.join(', ') : '—',
                  })}
                </div>
                <div>
                  {t('team.organization.resetProjects', {
                    defaultValue: 'Projects ({{count}}): {{names}}',
                    count: resetSummary.projects.length,
                    names: resetSummary.projects.length > 0 ? resetSummary.projects.join(', ') : '—',
                  })}
                </div>
                <div>
                  {t('team.organization.resetChats', {
                    defaultValue: 'Chats ({{count}})',
                    count: resetSummary.conversations,
                  })}
                </div>
                <div>
                  {t('team.organization.resetJobs', {
                    defaultValue: 'Scheduled jobs ({{count}})',
                    count: resetSummary.cronJobs,
                  })}
                </div>
              </div>
            ) : null}
          </div>
        </Modal>

        <Modal
          visible={demoOpen}
          title={t('team.organization.demoTitle', { defaultValue: 'Demo Mode — preview only' })}
          onCancel={() => setDemoOpen(false)}
          footer={
            <>
              <Button onClick={() => setDemoOpen(false)}>{t('common.cancel')}</Button>
              <Button type='primary' onClick={runDemoPreview}>
                {t('team.organization.demoRun', { defaultValue: 'Run demo preview' })}
              </Button>
            </>
          }
        >
          <div className='flex flex-col gap-10px'>
            <div className='rounded-8px border border-primary/40 bg-primary-light-1 p-10px text-sm text-t-primary'>
              {t('team.organization.demoDetails', {
                defaultValue:
                  'Demo Mode runs on a throwaway in-memory copy of your organization. It changes no real data and calls no model.',
              })}
            </div>
            <Input.TextArea
              rows={2}
              value={demoDirective}
              onChange={(value) => setDemoDirective(value)}
              placeholder={t('team.organization.demoDirective', { defaultValue: 'Demo directive' })}
              aria-label={t('team.organization.demoDirective', { defaultValue: 'Demo directive' })}
            />
            {demoResult ? (
              <div className='flex flex-col gap-6px'>
                {demoResult.steps.map((step, index) => (
                  <div key={index} className='rounded-6px border border-border-2 bg-fill-2 p-8px text-xs'>
                    <div className='font-semibold text-t-primary'>
                      {step.fromName} → {step.toName}
                    </div>
                    <div className='text-t-secondary'>{step.message}</div>
                    {step.workspacePath ? (
                      <div className='truncate font-mono text-xs text-t-tertiary'>{step.workspacePath}</div>
                    ) : null}
                  </div>
                ))}
                <div className='text-xs text-t-secondary'>{demoResult.synthesis}</div>
              </div>
            ) : null}
          </div>
        </Modal>
      </div>
    </div>
  );
};

export default React.memo(OrgCanvasToolbar);
