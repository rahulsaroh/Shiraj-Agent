/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Handle, Position } from '@xyflow/react';
import { Tag, Tooltip, Button, Message } from '@arco-design/web-react';
import { Send, FolderClose, Edit, Lightning, Plus, Minus } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { RootCEO, OrgNodeStatus } from '@/types/organization';
import { ORG_THEME_PALETTE, computeLifecycleStatus, TIER_NEON_THEMES } from '../utils/orgTheme';
import { useOrgStore } from '../store/useOrgStore';
import { OrgModelSelector } from './OrgModelSelector';
import { RobotAvatar } from './RobotAvatar';

export interface RootCeoNodeData {
  rootCeo: RootCEO;
  orientation?: 'TB' | 'LR';
  isDescendantWorking?: boolean;
  isDimmed?: boolean;
  isCollapsed?: boolean;
  onToggleCollapse?: () => void;
  onDispatchToCeo?: (rootCeo: RootCEO) => void;
  onSelectNode?: (nodeId: string, nodeType: 'ceo') => void;
  onSelectMember?: (memberId: string) => void;
  onSetFolder?: (nodeId: string) => void;
  onEditCeo?: () => void;
}

export const RootCeoNode: React.FC<{ data: RootCeoNodeData; selected?: boolean }> = ({ data, selected = false }) => {
  const { t } = useTranslation();
  const {
    rootCeo,
    orientation = 'TB',
    isDescendantWorking,
    onDispatchToCeo,
    onSelectNode,
    onSetFolder,
    onEditCeo,
  } = data;
  const { nodeStatuses, updateAgentModel } = useOrgStore();

  const currentStatus: OrgNodeStatus = nodeStatuses[rootCeo.id] || rootCeo.status || 'idle';
  const effectiveStatus = computeLifecycleStatus(rootCeo.lastActiveAt, currentStatus);
  const theme = ORG_THEME_PALETTE[effectiveStatus];
  const isWorking = effectiveStatus === 'working' || isDescendantWorking;
  const sourceHandlePos = orientation === 'LR' ? Position.Right : Position.Bottom;

  const cyanBorder = TIER_NEON_THEMES.ceo.border;
  const cyanGlow = isWorking
    ? '0 0 24px rgba(6, 182, 212, 0.65), 0 0 4px var(--org-root-ceo)'
    : '0 0 16px rgba(6, 182, 212, 0.35)';

  return (
    <div
      onClick={() => onSelectNode?.(rootCeo.id, 'ceo')}
      style={{
        borderColor: cyanBorder,
        boxShadow: selected ? `0 0 0 2px var(--org-root-ceo), ${cyanGlow}` : cyanGlow,
        backgroundColor: 'rgba(15, 23, 42, 0.85)',
      }}
      className={`group/ceo relative w-360px rounded-16px cursor-pointer text-t-primary backdrop-blur-md border border-solid flex flex-col overflow-hidden transition-all duration-300 ${
        isWorking ? 'working-pulse' : ''
      }`}
    >
      {/* Top Banner with Robot Avatar, CEO Title, User Name, Tagline */}
      <div className='p-14px pb-10px flex items-center justify-between border-b border-info/20 bg-gradient-to-r from-info/40 via-bg-2/40 to-info/20'>
        <div className='flex items-center gap-12px min-w-0'>
          {/* Cyan Glow Robot Avatar */}
          <div
            className='relative rounded-full p-2px transition-all duration-300'
            style={{
              border: `2px solid ${cyanBorder}`,
              boxShadow: isWorking ? '0 0 14px var(--org-root-ceo)' : '0 0 8px rgba(6, 182, 212, 0.4)',
            }}
          >
            <RobotAvatar
              name={rootCeo.ceoAgent.name}
              icon={rootCeo.ceoAgent.icon}
              size={36}
              accentColor={cyanBorder}
              isWorking={isWorking}
            />
          </div>

          <div className='flex flex-col min-w-0'>
            <div className='flex items-center gap-6px'>
              <Tag
                size='small'
                style={{
                  borderColor: cyanBorder,
                  color: 'rgba(var(--org-root-ceo), 0.8)',
                  backgroundColor: 'rgba(var(--org-root-ceo), 0.15)',
                }}
                className='font-bold text-xs px-5px py-0 rounded font-mono'
              >
                {t('team.organization.ceoTitle', { defaultValue: 'CEO' })}
              </Tag>
              <Tooltip content={rootCeo.ceoAgent.name || rootCeo.name}>
                <span className='min-w-0 line-clamp-2 break-words font-bold text-base leading-tight tracking-wide text-t-primary'>
                  {rootCeo.ceoAgent.name || rootCeo.name}
                </span>
              </Tooltip>
            </div>
            <Tooltip content={t('team.organization.ceoTagline', { defaultValue: 'Orchestrates Vision & Growth' })}>
              <span className='text-xs text-info/80 font-medium truncate mt-2px'>
                {t('team.organization.ceoTagline', { defaultValue: 'Orchestrates Vision & Growth' })}
              </span>
            </Tooltip>
          </div>
        </div>

        {/* Action icons */}
        <div className='flex items-center gap-4px shrink-0'>
          {data.onToggleCollapse && (
            <Button
              size='mini'
              type='text'
              className='nodrag !text-t-secondary'
              aria-label={t(data.isCollapsed ? 'team.organization.expand' : 'team.organization.collapse')}
              aria-expanded={!data.isCollapsed}
              icon={data.isCollapsed ? <Plus size={12} /> : <Minus size={12} />}
              onClick={(event) => {
                event.stopPropagation();
                data.onToggleCollapse?.();
              }}
            />
          )}
          {onEditCeo && (
            <Tooltip content='Edit Executive HQ'>
              <Button
                size='mini'
                type='text'
                aria-label='Edit Executive HQ'
                icon={<Edit size={13} className='text-t-secondary hover:text-info' />}
                onClick={(e) => {
                  e.stopPropagation();
                  onEditCeo();
                }}
              />
            </Tooltip>
          )}
        </div>
      </div>

      {/* Main Body */}
      <div className='p-12px flex flex-col gap-8px'>
        <div className='flex items-center justify-between gap-2 text-xs'>
          <div className='flex min-w-0 items-center gap-2 text-t-secondary'>
            <Lightning size={12} className='text-info shrink-0' />
            <Tooltip content={rootCeo.ceoAgent.title || t('team.organization.ceoTitle')}>
              <span className='min-w-0 line-clamp-2 break-words font-mono'>
                {rootCeo.ceoAgent.title || t('team.organization.ceoTitle')}
              </span>
            </Tooltip>
          </div>
          <Tag
            size='small'
            style={{ borderColor: theme.borderColor, color: theme.textColor, backgroundColor: theme.backgroundColor }}
            className='shrink-0 rounded-full text-xs font-semibold'
          >
            {theme.badgeText}
          </Tag>
        </div>
        <div className='flex items-center gap-2'>
          <div className='shrink-0' onClick={(e) => e.stopPropagation()}>
            <OrgModelSelector
              currentModel={rootCeo.ceoAgent.model}
              onSelectModel={(model) => {
                updateAgentModel(rootCeo.ceoAgent.id, model);
                Message.success(`Model updated to ${model.modelName || model.modelId} for Root CEO`);
              }}
            />
          </div>
        </div>

        {/* Master Workspace Root indicator */}
        <div
          onClick={(e) => {
            e.stopPropagation();
            onSetFolder?.(rootCeo.id);
          }}
          className='px-8px py-4px rounded-8px bg-2/40 border border-b-base/50 flex items-center justify-between text-xs hover:border-info/50 cursor-pointer transition-colors group'
          title='Click to configure master organization workspace folder'
        >
          <div className='flex items-center gap-6px min-w-0'>
            <FolderClose
              size={12}
              className={rootCeo.workspacePath ? 'text-info shrink-0' : 'text-t-tertiary shrink-0'}
            />
            <span className='font-mono text-xs truncate text-t-secondary group-hover:text-t-primary'>
              {rootCeo.workspacePath ? `Master: ${rootCeo.workspacePath}` : 'Set Master Folder (Required)'}
            </span>
          </div>
          <span className='text-xs text-info font-mono shrink-0 ml-4px opacity-0 group-hover:opacity-100 transition-opacity'>
            Edit ›
          </span>
        </div>

        {/* Dispatch Task button */}
        <Button
          type='primary'
          size='small'
          icon={<Send size={12} theme='outline' />}
          className='!h-28px !rounded-8px !font-medium !text-xs !w-full !bg-info hover:!bg-info !border-none'
          onClick={(e) => {
            e.stopPropagation();
            onDispatchToCeo?.(rootCeo);
          }}
        >
          Dispatch Task to CEO
        </Button>
      </div>

      {/* Ticker / Status Bar */}
      <div className='px-12px py-5px bg-2/60 border-t border-b-base/80 text-xs font-mono text-t-secondary flex items-center justify-between'>
        <div className='flex items-center gap-6px truncate'>
          <span
            className='size-6px rounded-full shrink-0'
            style={{ backgroundColor: isWorking ? 'var(--org-root-ceo)' : theme.borderColor }}
          />
          <span className='truncate text-t-secondary'>
            {isWorking ? 'Coordinating Organization' : 'Ready for directives'}
          </span>
        </div>
        <span className='text-t-tertiary shrink-0'>
          {rootCeo.lastActiveAt
            ? new Date(rootCeo.lastActiveAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            : 'idle'}
        </span>
      </div>

      {/* React Flow Source Handle */}
      <Handle
        type='source'
        position={sourceHandlePos}
        className='!bg-info !w-10px !h-10px !border-2 !border-b-light hover:!scale-125 transition-transform'
      />
    </div>
  );
};

export function areRootCeoPropsEqual(
  prev: { data: RootCeoNodeData; selected?: boolean },
  next: { data: RootCeoNodeData; selected?: boolean }
): boolean {
  if (prev.selected !== next.selected) return false;
  const p = prev.data;
  const n = next.data;
  if (p.isDimmed !== n.isDimmed) return false;
  if (p.isCollapsed !== n.isCollapsed) return false;
  if (p.isDescendantWorking !== n.isDescendantWorking) return false;
  if (p.orientation !== n.orientation) return false;
  if (p.rootCeo !== n.rootCeo) return false;
  if (p.rootCeo.name !== n.rootCeo.name) return false;
  if (p.rootCeo.status !== n.rootCeo.status) return false;
  if (p.rootCeo.ceoAgent !== n.rootCeo.ceoAgent) return false;
  if (p.rootCeo.ceoAgent.name !== n.rootCeo.ceoAgent.name) return false;
  if (p.rootCeo.ceoAgent.icon !== n.rootCeo.ceoAgent.icon) return false;
  if ((p.rootCeo.ceoAgent as { avatar?: string }).avatar !== (n.rootCeo.ceoAgent as { avatar?: string }).avatar)
    return false;
  if (p.rootCeo.ceoAgent.status !== n.rootCeo.ceoAgent.status) return false;
  return true;
}

export default React.memo(RootCeoNode, areRootCeoPropsEqual);
