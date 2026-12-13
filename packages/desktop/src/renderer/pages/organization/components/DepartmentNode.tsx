/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Handle, Position } from '@xyflow/react';
import { Tag, Tooltip, Button } from '@arco-design/web-react';
import { Peoples, Plus, Minus, Edit, FolderPlus, FolderOpen, MessageOne } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { OrgDepartmentNode, OrgNodeStatus } from '@/types/organization';
import { ORG_THEME_PALETTE, computeLifecycleStatus } from '../utils/orgTheme';
import { useOrgStore } from '../store/useOrgStore';
import { RobotAvatar } from './RobotAvatar';

export type DepartmentNodeData = {
  department: OrgDepartmentNode;
  deptIndex?: number;
  isCollapsed?: boolean;
  hasDescendants?: boolean;
  orientation?: 'TB' | 'LR';
  isDescendantWorking?: boolean;
  isDimmed?: boolean;
  onToggleCollapse?: (deptId: string) => void;
  onAddSubTeam?: (deptId: string) => void;
  onAddProject?: (deptId: string) => void;
  onEditDepartment?: (deptId: string) => void;
  onChatDepartmentHead?: (deptId: string) => void;
  onRunTask?: (dept: OrgDepartmentNode) => void;
  onSelectNode?: (nodeId: string, nodeType: 'department') => void;
  onSelectProject?: (projectId: string) => void;
  onSelectMember?: (memberId: string) => void;
  onSetFolder?: (nodeId: string) => void;
};

export const DepartmentNode: React.FC<{ data: DepartmentNodeData; selected?: boolean }> = ({
  data,
  selected = false,
}) => {
  const { t } = useTranslation();
  const {
    department,
    deptIndex = 0,
    isCollapsed = false,
    hasDescendants = false,
    orientation = 'TB',
    isDescendantWorking,
    onToggleCollapse,
    onAddSubTeam,
    onAddProject,
    onEditDepartment,
    onChatDepartmentHead,
    onSelectNode,
  } = data;

  const { nodeStatuses, projects } = useOrgStore();

  const currentStatus: OrgNodeStatus = nodeStatuses[department.id] || department.status || 'idle';
  const effectiveStatus = computeLifecycleStatus(department.lastActiveAt, currentStatus);
  const theme = ORG_THEME_PALETTE[effectiveStatus];
  const isWorking = effectiveStatus === 'working' || isDescendantWorking;

  const baseShadow = theme.boxShadow === 'none' ? undefined : theme.boxShadow;
  const borderGlow = isWorking ? theme.boxShadow : (baseShadow ?? `0 0 14px ${theme.accentColor}80`);

  const targetHandlePos = orientation === 'LR' ? Position.Left : Position.Top;
  const sourceHandlePos = orientation === 'LR' ? Position.Right : Position.Bottom;

  const deptProjects = projects.filter((p) => p.departmentId === department.id);
  const subtitle = department.description || department.departmentCeoAgent.title || `${deptProjects.length} projects`;

  return (
    <div
      onClick={() => onSelectNode?.(department.id, 'department')}
      style={{
        borderColor: theme.borderColor,
        boxShadow: selected ? `0 0 0 2px ${theme.borderColor}, ${borderGlow}` : borderGlow,
        backgroundColor: theme.backgroundColor,
      }}
      className={`group/dept relative w-320px rounded-14px cursor-pointer text-t-primary backdrop-blur-md border border-solid flex flex-col overflow-hidden transition-all duration-300 ${
        isWorking ? 'working-pulse' : ''
      }`}
    >
      <Handle
        type='target'
        position={targetHandlePos}
        className='!w-9px !h-9px !border-2 !border-b-light hover:!scale-125 transition-transform'
        style={{ backgroundColor: theme.borderColor }}
      />

      {/* Header: Icon + Name + Subtitle + Status Tag */}
      <div
        style={{
          borderBottom: `1px solid ${theme.borderColor}44`,
          backgroundColor: theme.backgroundColor,
        }}
        className='p-12px pb-10px flex items-center justify-between'
      >
        <div className='flex items-center gap-10px min-w-0'>
          {/* Department Icon / Robot Avatar */}
          <div
            className='relative rounded-full p-2px shrink-0 transition-all duration-300'
            style={{
              border: `1.5px solid ${theme.borderColor}`,
              boxShadow: isWorking ? `0 0 10px ${theme.accentColor}` : undefined,
            }}
          >
            <RobotAvatar
              name={department.departmentCeoAgent.name}
              icon={department.icon}
              size={30}
              accentColor={theme.accentColor}
              isWorking={isWorking}
            />
          </div>

          <div className='flex flex-col min-w-0'>
            <div className='flex items-center gap-6px'>
              <Tag
                size='small'
                style={{
                  borderColor: theme.borderColor,
                  color: theme.textColor,
                  backgroundColor: `${theme.borderColor}1a`,
                }}
                className='font-bold text-xs px-4px py-0 rounded font-mono'
              >
                {t('team.organization.department', { defaultValue: 'DEPT' })}
              </Tag>
              <span className='font-bold text-sm text-t-primary truncate' title={department.name}>
                {department.name}
              </span>
            </div>
            <div className='flex flex-col items-end gap-1px min-w-0'>
              <span className='font-medium text-xs text-t-secondary truncate' title={department.name}>
                {t('team.organization.cardRoleDepartment', { defaultValue: 'Department' })}
              </span>
              <span
                className='text-xs font-mono text-t-secondary tabular-nums'
                title={t('team.organization.cardMetricProjects', { count: deptProjects.length })}
              >
                {deptProjects.length} projects
              </span>
            </div>
            <span className='text-xs text-t-secondary font-medium truncate mt-1px' title={subtitle}>
              {subtitle}
            </span>
          </div>
        </div>

        {/* Action icons */}
        <div className='flex items-center gap-4px shrink-0'>
          {onEditDepartment && (
            <Tooltip content='Edit Department'>
              <Button
                size='mini'
                type='text'
                aria-label='Edit Department'
                icon={<Edit size={12} className='text-t-secondary hover:text-t-primary' />}
                onClick={(e) => {
                  e.stopPropagation();
                  onEditDepartment(department.id);
                }}
              />
            </Tooltip>
          )}

          {hasDescendants && onToggleCollapse && (
            <Tooltip content={t(isCollapsed ? 'team.organization.expand' : 'team.organization.collapse')}>
              <Button
                size='mini'
                type='text'
                aria-label={t(isCollapsed ? 'team.organization.expand' : 'team.organization.collapse')}
                aria-expanded={!isCollapsed}
                icon={isCollapsed ? <Plus size={12} /> : <Minus size={12} />}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleCollapse(department.id);
                }}
                className='!p-2px !rounded !text-t-secondary hover:!text-t-primary'
              />
            </Tooltip>
          )}
        </div>
      </div>

      {/* Body: Head Agent + Quick Stats / Actions */}
      <div className='p-10px flex flex-col gap-6px'>
        {/* Department Head */}
        <div className='flex items-center justify-between gap-6px px-8px py-4px rounded-8px bg-2/40 border border-b-base/50 text-xs'>
          <div className='flex items-center gap-6px truncate text-t-secondary min-w-0'>
            <Peoples size={12} style={{ color: theme.borderColor }} className='shrink-0' />
            <span className='font-medium truncate'>{department.departmentCeoAgent.name}</span>
          </div>
          <div className='flex items-center gap-4px shrink-0'>
            <span className='text-t-secondary text-xs font-mono'>
              {department.departmentCeoAgent.title ||
                t('team.organization.departmentHead', { defaultValue: 'Department Head' })}
            </span>
            {onChatDepartmentHead && (
              <Tooltip
                content={t('team.organization.talkToDepartmentHead', { defaultValue: 'Talk to Department Head' })}
              >
                <Button
                  size='mini'
                  type='text'
                  icon={<MessageOne size={11} className='text-info hover:text-info' />}
                  aria-label={t('team.organization.talkToDepartmentHead', {
                    defaultValue: 'Talk to Department Head',
                  })}
                  onClick={(e) => {
                    e.stopPropagation();
                    onChatDepartmentHead(department.id);
                  }}
                  className='!p-2px !h-18px !w-18px !rounded hover:!bg-2/60'
                />
              </Tooltip>
            )}
          </div>
        </div>

        {department.workspacePath && (
          <Tooltip content={department.workspacePath}>
            <div className='flex items-center gap-6px px-8px py-4px rounded-8px bg-2/40 border border-b-base/50 text-xs text-t-secondary min-w-0'>
              <FolderOpen size={12} style={{ color: theme.borderColor }} className='shrink-0' />
              <span className='truncate font-mono'>{department.workspacePath}</span>
            </div>
          </Tooltip>
        )}

        {/* Quick add sub-team and project actions */}
        <div className='flex items-center gap-6px mt-2px'>
          <Button
            size='mini'
            type='secondary'
            icon={<Plus size={11} />}
            className='!text-xs !h-24px !rounded-6px flex-1 !bg-2/60 !text-t-secondary !border-b-base hover:!border-b-light'
            onClick={(e) => {
              e.stopPropagation();
              onAddSubTeam?.(department.id);
            }}
          >
            {t('team.organization.addTeammate')}
          </Button>

          <Button
            size='mini'
            type='secondary'
            icon={<FolderPlus size={11} />}
            className='!text-xs !h-24px !rounded-6px flex-1 !bg-2/60 !text-t-secondary !border-b-base hover:!border-b-light'
            onClick={(e) => {
              e.stopPropagation();
              onAddProject?.(department.id);
            }}
          >
            {t('team.organization.addProject', { defaultValue: 'Add Project' })}
          </Button>
        </div>
      </div>

      {/* Footer bar */}
      <div className='px-10px py-4px bg-2/60 border-t border-b-base/80 text-xs font-mono text-t-secondary flex items-center justify-between'>
        <div className='flex items-center gap-5px truncate'>
          <span
            className='size-5px rounded-full shrink-0'
            style={{ backgroundColor: isWorking ? theme.borderColor : theme.borderColor }}
          />
          <span className='truncate text-t-secondary'>
            {isWorking ? 'Department Active' : isCollapsed ? 'Branch Collapsed' : 'Ready'}
          </span>
        </div>
      </div>

      <Handle
        type='source'
        position={sourceHandlePos}
        className='!w-9px !h-9px !border-2 !border-b-light hover:!scale-125 transition-transform'
        style={{ backgroundColor: theme.borderColor }}
      />
    </div>
  );
};

export function areDepartmentPropsEqual(
  prev: { data: DepartmentNodeData; selected?: boolean },
  next: { data: DepartmentNodeData; selected?: boolean }
): boolean {
  if (prev.selected !== next.selected) return false;
  const p = prev.data;
  const n = next.data;
  if (p.isDimmed !== n.isDimmed) return false;
  if (p.isDescendantWorking !== n.isDescendantWorking) return false;
  if (p.isCollapsed !== n.isCollapsed) return false;
  if (p.hasDescendants !== n.hasDescendants) return false;
  if (p.orientation !== n.orientation) return false;
  if (p.deptIndex !== n.deptIndex) return false;
  if (p.department !== n.department) return false;
  if (p.department.name !== n.department.name) return false;
  if (p.department.color !== n.department.color) return false;
  if (p.department.status !== n.department.status) return false;
  if (p.department.teams !== n.department.teams) return false;
  if (p.department.teams.length !== n.department.teams.length) return false;
  return true;
}

export default React.memo(DepartmentNode, areDepartmentPropsEqual);
