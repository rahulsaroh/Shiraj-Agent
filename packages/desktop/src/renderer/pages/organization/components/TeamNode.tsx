/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Handle, Position } from '@xyflow/react';
import { Button, Tag, Tooltip } from '@arco-design/web-react';
import { Plus, Minus, Workbench } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { OrgTeamNode, OrgNodeStatus } from '@/types/organization';
import { ORG_THEME_PALETTE, computeLifecycleStatus } from '../utils/orgTheme';
import { useOrgStore } from '../store/useOrgStore';
import AgentMemberPill from './AgentMemberPill';

export interface TeamNodeData {
  team: OrgTeamNode;
  departmentName?: string;
  orientation?: 'TB' | 'LR';
  sharedCountsMap?: Record<string, number>;
  isDescendantWorking?: boolean;
  isDimmed?: boolean;
  isCollapsed?: boolean;
  externalMembers?: boolean;
  onToggleCollapse?: (teamId: string) => void;
  onSelectNode?: (nodeId: string, nodeType: 'team') => void;
  onSelectMember?: (memberId: string) => void;
}

const formatAgentName = (name: string): string => (/^aion\s*cli$/i.test(name) ? 'Shiraj CLI' : name);

export const TeamNode: React.FC<{ data: TeamNodeData; selected?: boolean }> = ({ data, selected = false }) => {
  const { t } = useTranslation();
  const {
    team,
    departmentName = '',
    orientation = 'TB',
    sharedCountsMap = {},
    isDescendantWorking,
    isCollapsed = false,
    onToggleCollapse,
    onSelectNode,
    onSelectMember,
  } = data;
  const { nodeStatuses, setHoveredCanonicalAgentId, setSelectedCanonicalAgentId } = useOrgStore();

  const currentStatus: OrgNodeStatus = nodeStatuses[team.id] || team.status || 'idle';
  const effectiveStatus = computeLifecycleStatus(team.lastActiveAt, currentStatus);
  const theme = ORG_THEME_PALETTE[effectiveStatus];
  const isWorking = effectiveStatus === 'working' || isDescendantWorking;

  const baseShadow = theme.boxShadow === 'none' ? undefined : theme.boxShadow;
  const borderGlow = isWorking ? theme.boxShadow : (baseShadow ?? `0 0 14px ${theme.accentColor}80`);

  const targetHandlePos = orientation === 'LR' ? Position.Left : Position.Top;
  const sourceHandlePos = orientation === 'LR' ? Position.Right : Position.Bottom;

  const allMembers = team.specialistMembers || [];

  return (
    <div
      onClick={() => onSelectNode?.(team.id, 'team')}
      style={{
        borderColor: theme.borderColor,
        boxShadow: selected ? `0 0 0 2px ${theme.borderColor}, ${borderGlow}` : borderGlow,
        backgroundColor: theme.backgroundColor,
      }}
      className={`group/team relative w-280px rounded-12px cursor-pointer text-t-primary backdrop-blur-md border border-solid flex flex-col overflow-hidden transition-all duration-300 ${
        isWorking ? 'working-pulse' : ''
      }`}
    >
      <Handle
        type='target'
        position={targetHandlePos}
        className='!w-8px !h-8px !border-2 !border-b-light hover:!scale-125 transition-transform'
        style={{ backgroundColor: theme.borderColor }}
      />

      {/* Header: Team name + Status badge */}
      <div className='px-10px py-8px border-b border-b-base/50 bg-2/60 flex items-center justify-between'>
        <div className='flex items-center gap-6px min-w-0'>
          <span
            className='size-20px rounded-8px shrink-0 border border-b-base/50 bg-2/40 flex items-center justify-center'
            style={{ borderColor: theme.borderColor, backgroundColor: theme.backgroundColor }}
          >
            <Workbench size={12} theme='outline' fill={theme.textColor} />
          </span>
          <span className='font-bold text-xs text-t-primary truncate' title={team.name}>
            {team.name}
          </span>
        </div>
        <div className='flex flex-col items-end gap-1px min-w-0'>
          <span className='font-medium text-xs text-t-secondary truncate' title={team.name}>
            {t('team.organization.cardRoleTeam', { defaultValue: 'Team' })}
          </span>
          {team.specialistMembers?.length !== undefined && (
            <span
              className='text-xs font-mono text-t-secondary tabular-nums'
              title={t('team.organization.cardMetricSpecialists', { count: team.specialistMembers.length })}
            >
              {team.specialistMembers.length} specialists
            </span>
          )}
        </div>

        {onToggleCollapse && (
          <Tooltip content={t(isCollapsed ? 'team.organization.expand' : 'team.organization.collapse')}>
            <Button
              size='mini'
              type='text'
              className='nodrag !text-t-secondary'
              aria-label={t(isCollapsed ? 'team.organization.expand' : 'team.organization.collapse')}
              aria-expanded={!isCollapsed}
              icon={isCollapsed ? <Plus size={12} /> : <Minus size={12} />}
              onClick={(event) => {
                event.stopPropagation();
                onToggleCollapse(team.id);
              }}
            />
          </Tooltip>
        )}
        <Tag
          size='small'
          style={{
            borderColor: theme.borderColor,
            color: theme.textColor,
            backgroundColor: `${theme.borderColor}1a`,
          }}
          className='text-xs font-semibold px-4px py-0 rounded font-mono shrink-0'
        >
          {t('team.organization.team', { defaultValue: 'TEAM' })}
        </Tag>
      </div>

      {/* Body: Team Lead + Members Avatar Row */}
      <div className={data.externalMembers ? 'hidden' : 'p-8px flex flex-col gap-6px'}>
        {/* Team Lead Indicator */}
        <div className='flex items-center justify-between px-6px py-3px rounded bg-2/40 border border-b-base/50 text-xs'>
          <div
            className='flex items-center gap-4px truncate min-w-0 hover:text-primary transition-colors'
            onClick={(e) => {
              e.stopPropagation();
              onSelectMember?.(team.teamLeadAgent.id);
            }}
          >
            <span className='text-primary font-mono text-xs'>LEAD:</span>
            <span className='font-medium text-t-primary truncate'>{formatAgentName(team.teamLeadAgent.name)}</span>
          </div>
          {team.hrCoordinatorAgent && (
            <span
              className='text-t-secondary text-xs font-mono shrink-0 hover:text-info transition-colors cursor-pointer'
              onClick={(e) => {
                e.stopPropagation();
                onSelectMember?.(team.hrCoordinatorAgent!.id);
              }}
              title={team.hrCoordinatorAgent.name}
            >
              {`HR: ${team.hrCoordinatorAgent.name.split(' ')[0]}`}
            </span>
          )}
        </div>

        {/* Members Roster List */}
        {!isCollapsed && (
          <div className='flex flex-col gap-4px pt-2px'>
            {allMembers.length === 0 ? (
              <span className='text-xs text-t-tertiary italic px-2px'>No specialists assigned</span>
            ) : (
              allMembers.map((spec) => (
                <div
                  key={spec.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedCanonicalAgentId(spec.canonicalAgentId);
                    onSelectMember?.(spec.id);
                  }}
                  className='flex items-center justify-between px-6px py-3px rounded bg-2/40 border border-b-base/40 text-xs hover:border-primary/50 hover:bg-2/80 transition-colors cursor-pointer group/spec'
                  title={`${spec.name} (${spec.title || spec.role})`}
                >
                  <div className='flex items-center gap-5px truncate min-w-0 mr-4px'>
                    <span className='size-6px rounded-full bg-org-team shrink-0 shadow-[0_0_6px_var(--org-team)]' />
                    <span className='font-medium text-t-primary truncate group-hover/spec:text-primary'>
                      {formatAgentName(spec.name)}
                    </span>
                  </div>
                  <Tag
                    size='small'
                    className='text-xs font-mono shrink-0 px-4px py-0 rounded bg-2/80 text-primary border border-primary/30'
                  >
                    {spec.title || spec.role}
                  </Tag>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      <Handle
        type='source'
        position={sourceHandlePos}
        className='!w-8px !h-8px !border-2 !border-b-light hover:!scale-125 transition-transform'
        style={{ backgroundColor: theme.borderColor }}
      />
      {/* Additional target handle at bottom for tether connections from shared members */}
      <Handle
        type='target'
        position={Position.Bottom}
        id='bottom-target'
        className='!w-6px !h-6px !opacity-0 !pointer-events-none'
      />
    </div>
  );
};

export function areTeamPropsEqual(
  prev: { data: TeamNodeData; selected?: boolean },
  next: { data: TeamNodeData; selected?: boolean }
): boolean {
  if (prev.selected !== next.selected) return false;
  const p = prev.data;
  const n = next.data;
  if (p.isDimmed !== n.isDimmed) return false;
  if (p.isDescendantWorking !== n.isDescendantWorking) return false;
  if (p.isCollapsed !== n.isCollapsed) return false;
  if (p.orientation !== n.orientation) return false;
  if (p.departmentName !== n.departmentName) return false;
  if (p.sharedCountsMap !== n.sharedCountsMap) return false;
  if (p.team !== n.team) return false;
  if (p.team.name !== n.team.name) return false;
  if ((p.team as { avatar?: string }).avatar !== (n.team as { avatar?: string }).avatar) return false;
  if ((p.team as { color?: string }).color !== (n.team as { color?: string }).color) return false;
  if (p.team.status !== n.team.status) return false;
  if (p.team.specialistMembers !== n.team.specialistMembers) return false;
  if (p.team.specialistMembers.length !== n.team.specialistMembers.length) return false;
  if (p.team.teamLeadAgent !== n.team.teamLeadAgent) return false;
  if (p.team.teamLeadAgent.icon !== n.team.teamLeadAgent.icon) return false;
  if ((p.team.teamLeadAgent as { avatar?: string }).avatar !== (n.team.teamLeadAgent as { avatar?: string }).avatar)
    return false;
  return true;
}

export default React.memo(TeamNode, areTeamPropsEqual);
