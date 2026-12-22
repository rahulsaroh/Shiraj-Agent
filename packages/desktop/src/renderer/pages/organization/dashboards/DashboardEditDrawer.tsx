/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, Drawer, Input, Message, Radio, Switch, Tag } from '@arco-design/web-react';
import { History, Send, Undo } from '@icon-park/react';
import type { OrgHomeDateRange } from '../home/types';
import { resolveAllowedAppLaunch } from './phaseAdapters';
import type { DashboardEditCommand, DashboardEditHistoryEntry, DashboardLayoutConfig, DashboardPanelId } from './types';

type DashboardEditDrawerProps = {
  visible: boolean;
  onClose: () => void;
  scopeKey: string;
  projectId: string;
  projectName: string;
  layout: DashboardLayoutConfig;
  hasSharedDraft: boolean;
  history: DashboardEditHistoryEntry[];
  onApplyCommand: (command: DashboardEditCommand, actor: 'user' | 'department_head') => void;
  onUndo: () => boolean;
  onStageSharedDraft: () => void;
  onPublishSharedDraft: () => boolean;
};

const PANEL_LABELS: Record<DashboardPanelId, string> = {
  connections: 'Connections',
  workouts: 'Workout overview',
  habits: 'Habits & Daily OS',
  sync: 'Launcher & Sync',
  cost: 'Project cost',
  chats: 'Project chats',
};

export const DashboardEditDrawer: React.FC<DashboardEditDrawerProps> = ({
  visible,
  onClose,
  scopeKey: _scopeKey,
  projectId,
  projectName,
  layout,
  hasSharedDraft,
  history,
  onApplyCommand,
  onUndo,
  onStageSharedDraft,
  onPublishSharedDraft,
}) => {
  const hiddenSet = new Set(layout.hiddenPanels);

  const handleOpenAppFromHead = () => {
    const res = resolveAllowedAppLaunch({
      projectId,
      projectName,
      appId: 'ai_gym_mentor',
      action: 'open',
      source: 'department_head',
    });
    if (res.ok) Message.success(res.message);
    else Message.warning(res.message);
  };

  return (
    <Drawer
      width={360}
      visible={visible}
      onCancel={onClose}
      footer={null}
      title={
        <div className='flex items-center gap-6px'>
          <span>Department head & layout</span>
          <Tag size='small' color='arcoblue'>
            Phase 6
          </Tag>
        </div>
      }
    >
      <div className='flex flex-col gap-16px'>
        <div className='flex items-center gap-8px flex-wrap'>
          <Button
            size='mini'
            type='outline'
            icon={<Undo size={12} />}
            onClick={() => {
              if (!onUndo()) Message.info('Nothing to undo.');
            }}
          >
            Undo
          </Button>
          <Button size='mini' type='outline' onClick={onStageSharedDraft}>
            Preview shared
          </Button>
          {hasSharedDraft && (
            <Button
              size='mini'
              type='primary'
              onClick={() => {
                if (onPublishSharedDraft()) Message.success('Published shared department view.');
              }}
            >
              Publish
            </Button>
          )}
        </div>

        <div className='flex flex-col gap-8px'>
          <span className='text-12px font-semibold text-t-primary'>Chart range</span>
          <Radio.Group
            type='button'
            size='mini'
            value={layout.chartRange}
            onChange={(val) =>
              onApplyCommand({ type: 'set_chart_range', range: val as OrgHomeDateRange }, 'department_head')
            }
          >
            <Radio value='7d'>7d</Radio>
            <Radio value='30d'>30d</Radio>
            <Radio value='90d'>90d</Radio>
            <Radio value='all'>All</Radio>
          </Radio.Group>
        </div>

        <div className='flex flex-col gap-8px'>
          <span className='text-12px font-semibold text-t-primary'>Filter project chats</span>
          <Input
            size='small'
            placeholder='Filter chats by keyword...'
            value={layout.chatFilter}
            onChange={(query) => onApplyCommand({ type: 'set_chat_filter', query }, 'user')}
          />
        </div>

        <div className='flex flex-col gap-8px'>
          <span className='text-12px font-semibold text-t-primary'>Visible sections</span>
          {layout.panelOrder.map((panelId) => (
            <div key={panelId} className='flex items-center justify-between text-12px'>
              <span>{PANEL_LABELS[panelId]}</span>
              <Switch
                size='small'
                checked={!hiddenSet.has(panelId)}
                onChange={(checked) =>
                  onApplyCommand({ type: 'toggle_section', panelId, visible: checked }, 'department_head')
                }
              />
            </div>
          ))}
        </div>

        <div className='flex flex-col gap-8px pt-8px border-t border-[var(--color-border-2)]'>
          <span className='text-12px font-semibold text-t-primary'>Scoped head actions</span>
          <Button size='small' type='outline' icon={<Send size={12} />} onClick={handleOpenAppFromHead}>
            Ask head to open app
          </Button>
        </div>

        <div className='flex flex-col gap-6px pt-8px border-t border-[var(--color-border-2)]'>
          <div className='flex items-center gap-6px text-12px font-semibold text-t-primary'>
            <History size={13} />
            <span>Recent edits</span>
          </div>
          {history.length === 0 ? (
            <span className='text-11px text-t-tertiary'>No dashboard edits yet.</span>
          ) : (
            history.slice(0, 6).map((entry) => (
              <div key={entry.id} className='text-11px text-t-secondary flex items-center justify-between gap-6px'>
                <span className='truncate'>{entry.summary}</span>
                <Tag size='small' bordered={false}>
                  {entry.actor}
                </Tag>
              </div>
            ))
          )}
        </div>
      </div>
    </Drawer>
  );
};
