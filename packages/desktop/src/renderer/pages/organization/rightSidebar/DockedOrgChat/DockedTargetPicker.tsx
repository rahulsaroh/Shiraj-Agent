/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo } from 'react';
import { Select, Tag } from '@arco-design/web-react';
import { Crown, User } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { OrgAgentMember, OrgHierarchy } from '@/types/organization';
import type { ActiveOrgCardContext } from '@/common/lifeos/cardCommandProtocol';
import { TEAM_MEMBER_PALETTE } from '@/renderer/pages/team/identity/teamMemberColors';
import { listOrganizationTeammates } from '../../utils/orgRoster';
import { ORG_THEME_PALETTE } from '../../utils/orgTheme';

export type DockedChatPersonOption = {
  key: string;
  targetType: 'ceo' | 'department_head' | 'member';
  targetId: string;
  agent: OrgAgentMember;
  name: string;
  roleLabel: string;
  departmentName?: string;
  color: string;
  group: 'suggested' | 'leadership' | 'teammates';
};

type DockedTargetPickerProps = {
  hierarchy: OrgHierarchy;
  members: OrgAgentMember[];
  activeCardContext: ActiveOrgCardContext | null;
  selectedKey: string | null;
  onSelect: (option: DockedChatPersonOption) => void;
};

function pickColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  const palette = TEAM_MEMBER_PALETTE;
  const entry = palette[hash % palette.length];
  return entry ?? 'var(--primary)';
}

/** Build the grouped 1:1 person list (Suggested, Leadership, Teammates) for the docked chat picker. */
export function buildDockedChatPersonOptions(
  hierarchy: OrgHierarchy,
  members: OrgAgentMember[],
  activeCardContext: ActiveOrgCardContext | null
): DockedChatPersonOption[] {
  const options: DockedChatPersonOption[] = [];
  const seenKeys = new Set<string>();
  const deptNameById = new Map(hierarchy.departments.map((d) => [d.id, d.name]));

  const addOption = (opt: Omit<DockedChatPersonOption, 'color'>): void => {
    if (seenKeys.has(opt.key)) return;
    seenKeys.add(opt.key);
    options.push({ ...opt, color: pickColor(opt.targetId || opt.name) });
  };

  // Determine suggested person keys based on open card / focused widget / drilldown
  const suggestedDeptId = activeCardContext?.drilldown?.kind === 'department' ? activeCardContext.drilldown.id : null;
  const focusedWidget = activeCardContext?.focusedWidgetId ?? null;

  const isSuggestedDepartment = (deptName: string, deptId: string): boolean => {
    if (suggestedDeptId && deptId === suggestedDeptId) return true;
    const lower = deptName.toLowerCase();
    if (focusedWidget === 'health_readiness' || focusedWidget === 'planner_today') {
      return lower.includes('life') || lower.includes('health');
    }
    if (focusedWidget === 'youtube_social' || focusedWidget === 'daily_inbox_digest') {
      return (
        lower.includes('youtube') || lower.includes('social') || lower.includes('content') || lower.includes('growth')
      );
    }
    if (focusedWidget === 'apps_freelance') {
      return lower.includes('app') || lower.includes('dev') || lower.includes('freelance') || lower.includes('eng');
    }
    return false;
  };

  // 1. Root CEO (always suggested on overview/health/costs/life screens)
  if (hierarchy.rootCeo?.ceoAgent) {
    const ceo = hierarchy.rootCeo.ceoAgent;
    addOption({
      key: `ceo:${ceo.id}`,
      targetType: 'ceo',
      targetId: 'root-ceo',
      agent: ceo,
      name: ceo.name || 'Root CEO',
      roleLabel: ceo.title || 'Root CEO',
      group: 'suggested',
    });
  }

  // 2. Chief of Staff
  if (hierarchy.rootCeo?.chiefOfStaffAgent) {
    const cos = hierarchy.rootCeo.chiefOfStaffAgent;
    addOption({
      key: `member:${cos.id}`,
      targetType: 'member',
      targetId: cos.id,
      agent: cos,
      name: cos.name,
      roleLabel: cos.title || cos.role || 'Chief of Staff',
      group: 'leadership',
    });
  }

  // 3. Department Heads
  for (const dept of hierarchy.departments) {
    const head = dept.departmentCeoAgent || dept.pmAgent;
    if (!head) continue;
    const suggested = isSuggestedDepartment(dept.name, dept.id);
    addOption({
      key: `dept:${dept.id}`,
      targetType: 'department_head',
      targetId: dept.id,
      agent: head,
      name: head.name,
      roleLabel: head.title || 'Department Head',
      departmentName: dept.name,
      group: suggested ? 'suggested' : 'leadership',
    });
  }

  // 4. Individual Teammates / People across all departments & pools
  const teammates = listOrganizationTeammates(hierarchy.departments, members);
  const headAgentIds = new Set(options.map((o) => o.agent.id));
  for (const person of teammates) {
    if (!person?.id || headAgentIds.has(person.id)) continue;
    const deptName = person.departmentId ? deptNameById.get(person.departmentId) : undefined;
    const lowerRole = `${person.name} ${person.title ?? ''} ${person.role ?? ''}`.toLowerCase();
    const suggested =
      (focusedWidget === 'health_readiness' && (lowerRole.includes('coach') || lowerRole.includes('health'))) ||
      (focusedWidget === 'youtube_social' && (lowerRole.includes('youtube') || lowerRole.includes('social')));
    addOption({
      key: `member:${person.id}`,
      targetType: 'member',
      targetId: person.id,
      agent: person,
      name: person.name,
      roleLabel: person.title || person.role || 'Teammate',
      departmentName: deptName,
      group: suggested ? 'suggested' : 'teammates',
    });
  }

  return options;
}

export const DockedTargetPicker: React.FC<DockedTargetPickerProps> = ({
  hierarchy,
  members,
  activeCardContext,
  selectedKey,
  onSelect,
}) => {
  const { t } = useTranslation();

  const options = useMemo(
    () => buildDockedChatPersonOptions(hierarchy, members, activeCardContext),
    [hierarchy, members, activeCardContext]
  );

  const grouped = useMemo(() => {
    const suggested = options.filter((o) => o.group === 'suggested');
    const leadership = options.filter((o) => o.group === 'leadership');
    const teammates = options.filter((o) => o.group === 'teammates');
    return { suggested, leadership, teammates };
  }, [options]);

  const optionByKey = useMemo(() => new Map(options.map((o) => [o.key, o])), [options]);
  const resolvedValue = selectedKey && optionByKey.has(selectedKey) ? selectedKey : options[0]?.key;

  const renderOption = (opt: DockedChatPersonOption) => {
    const statusPalette = ORG_THEME_PALETTE[opt.agent.status] ?? ORG_THEME_PALETTE.idle;
    return (
      <Select.Option key={opt.key} value={opt.key} extra={opt}>
        <div className='flex items-center justify-between gap-6px min-w-0 py-1px'>
          <div className='flex items-center gap-6px min-w-0'>
            <span
              className='inline-flex items-center justify-center size-18px rounded-full text-[10px] font-semibold shrink-0 bg-fill-2 text-t-primary'
              style={{ border: `1.5px solid ${opt.color}` }}
              aria-hidden='true'
            >
              {opt.targetType === 'ceo' ? <Crown size={10} /> : opt.name.slice(0, 1).toUpperCase()}
            </span>
            <div className='flex flex-col min-w-0 leading-tight'>
              <span className='text-xs font-medium text-t-primary truncate'>{opt.name}</span>
              <span className='text-[10px] text-t-tertiary truncate'>
                {opt.roleLabel}
                {opt.departmentName ? ` · ${opt.departmentName}` : ''}
              </span>
            </div>
          </div>
          <span
            className='size-6px rounded-full shrink-0'
            style={{ backgroundColor: statusPalette.borderColor }}
            aria-hidden='true'
          />
        </div>
      </Select.Option>
    );
  };

  return (
    <Select
      size='small'
      showSearch
      bordered={false}
      value={resolvedValue}
      data-testid='docked-chat-target-picker'
      aria-label={t('org.dockedChat.pickPerson', { defaultValue: 'Choose teammate or person' })}
      placeholder={t('org.dockedChat.pickPerson', { defaultValue: 'Choose teammate or person' })}
      className='flex-1 min-w-0'
      filterOption={(inputValue, option) => {
        const extra = (option.props as { extra?: DockedChatPersonOption })?.extra;
        if (!extra) return false;
        const q = inputValue.trim().toLowerCase();
        return (
          extra.name.toLowerCase().includes(q) ||
          extra.roleLabel.toLowerCase().includes(q) ||
          (extra.departmentName?.toLowerCase().includes(q) ?? false)
        );
      }}
      renderFormat={(opt) => {
        const key = typeof opt === 'string' ? opt : String((opt as { value?: string })?.value ?? '');
        const matched = optionByKey.get(key);
        if (!matched) {
          return (
            <span className='inline-flex items-center gap-4px text-xs text-t-secondary'>
              <User size={12} />
              {t('org.dockedChat.pickPerson', { defaultValue: 'Choose person' })}
            </span>
          );
        }
        return (
          <div className='flex items-center gap-6px min-w-0'>
            <span
              className='inline-flex items-center justify-center size-18px rounded-full text-[10px] font-semibold shrink-0 bg-fill-2 text-t-primary'
              style={{ border: `1.5px solid ${matched.color}` }}
            >
              {matched.targetType === 'ceo' ? <Crown size={10} /> : matched.name.slice(0, 1).toUpperCase()}
            </span>
            <span className='text-xs font-semibold text-t-primary truncate'>{matched.name}</span>
            {matched.departmentName && (
              <Tag size='small' bordered={false} className='!text-[10px] !px-4px shrink-0'>
                {matched.departmentName}
              </Tag>
            )}
          </div>
        );
      }}
      onChange={(val) => {
        const picked = optionByKey.get(String(val));
        if (picked) onSelect(picked);
      }}
    >
      {grouped.suggested.length > 0 && (
        <Select.OptGroup label={t('org.dockedChat.groupSuggested', { defaultValue: 'Suggested for this screen' })}>
          {grouped.suggested.map(renderOption)}
        </Select.OptGroup>
      )}
      {grouped.leadership.length > 0 && (
        <Select.OptGroup label={t('org.dockedChat.groupLeadership', { defaultValue: 'Leadership' })}>
          {grouped.leadership.map(renderOption)}
        </Select.OptGroup>
      )}
      {grouped.teammates.length > 0 && (
        <Select.OptGroup label={t('org.dockedChat.groupTeammates', { defaultValue: 'Teammates & People' })}>
          {grouped.teammates.map(renderOption)}
        </Select.OptGroup>
      )}
    </Select>
  );
};
