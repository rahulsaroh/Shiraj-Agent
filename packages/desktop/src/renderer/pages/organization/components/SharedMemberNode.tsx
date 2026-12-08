/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Handle, Position } from '@xyflow/react';
import { Button } from '@arco-design/web-react';
import { Plus, Minus } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { OrgAgentMember } from '@/types/organization';
import AgentMemberPill from './AgentMemberPill';

export interface SharedMemberNodeData {
  member: OrgAgentMember;
  departmentsServed: string[];
  sharedCount: number;
  orientation?: 'TB' | 'LR';
  isDimmed?: boolean;
  isCollapsed?: boolean;
  onToggleCollapse?: () => void;
  onSelectMember?: (memberId: string) => void;
  onHoverMember?: (canonicalId: string | null) => void;
}

export const SharedMemberNode: React.FC<{ data: SharedMemberNodeData; selected?: boolean }> = ({
  data,
  selected = false,
}) => {
  const { t } = useTranslation();
  return (
    <div className='relative'>
      {/* Top source handle for upward tethers to teams/projects */}
      <Handle
        type='target'
        position={data.orientation === 'LR' ? Position.Left : Position.Top}
        className='!bg-indigo-400 !w-8px !h-8px !border-2 !border-slate-900 hover:!scale-125 transition-transform'
      />
      {data.isCollapsed ? (
        <div className='w-220px rounded-8px border border-solid border-line bg-bg-2 p-8px text-t-primary'>
          {data.member.name}
        </div>
      ) : (
        <AgentMemberPill
          member={data.member}
          departmentsServed={data.departmentsServed}
          sharedCount={data.sharedCount}
          variant='card'
          isHighlighted={selected}
          onHover={data.onHoverMember}
          onClick={() => data.onSelectMember?.(data.member.id)}
        />
      )}
      {data.onToggleCollapse && (
        <Button
          size='mini'
          type='text'
          className='nodrag absolute right-0 top-0 !text-t-secondary'
          aria-label={t(data.isCollapsed ? 'team.organization.expand' : 'team.organization.collapse')}
          aria-expanded={!data.isCollapsed}
          icon={data.isCollapsed ? <Plus size={12} /> : <Minus size={12} />}
          onClick={(event) => {
            event.stopPropagation();
            data.onToggleCollapse?.();
          }}
        />
      )}
      <Handle
        type='source'
        position={data.orientation === 'LR' ? Position.Right : Position.Bottom}
        className='!opacity-0 !pointer-events-none'
      />
    </div>
  );
};

export function areSharedMemberPropsEqual(
  prev: { data: SharedMemberNodeData; selected?: boolean },
  next: { data: SharedMemberNodeData; selected?: boolean }
): boolean {
  if (prev.selected !== next.selected) return false;
  const p = prev.data;
  const n = next.data;
  if (p.isDimmed !== n.isDimmed) return false;
  if (p.isCollapsed !== n.isCollapsed) return false;
  if (p.orientation !== n.orientation || p.onSelectMember !== n.onSelectMember || p.onHoverMember !== n.onHoverMember)
    return false;
  if (p.member !== n.member) return false;
  if (p.member.name !== n.member.name) return false;
  if (p.member.icon !== n.member.icon) return false;
  if ((p.member as { avatar?: string }).avatar !== (n.member as { avatar?: string }).avatar) return false;
  if (p.member.status !== n.member.status) return false;
  if (p.member.role !== n.member.role) return false;
  if (p.sharedCount !== n.sharedCount) return false;
  if (p.departmentsServed.length !== n.departmentsServed.length) return false;
  if (p.departmentsServed.some((d, idx) => d !== n.departmentsServed[idx])) return false;
  return true;
}

export default React.memo(SharedMemberNode, areSharedMemberPropsEqual);
