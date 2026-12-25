/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, Input, Radio } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import type { NetworkKindFilter } from '../utils/orgNetworkGraph';

export type OrgCanvasMode = 'tree' | 'network' | 'focus_2027';

type Props = {
  mode: OrgCanvasMode;
  kind: NetworkKindFilter;
  query: string;
  showReporting: boolean;
  collapsed: boolean;
  onModeChange: (mode: OrgCanvasMode) => void;
  onKindChange: (kind: NetworkKindFilter) => void;
  onQueryChange: (query: string) => void;
  onShowReportingChange: (show: boolean) => void;
  onReset: () => void;
};

const KINDS: NetworkKindFilter[] = ['all', 'department', 'project', 'team', 'member'];

export const OrgNetworkToolbar: React.FC<Props> = ({
  mode,
  kind,
  query,
  showReporting,
  collapsed,
  onModeChange,
  onKindChange,
  onQueryChange,
  onShowReportingChange,
  onReset,
}) => {
  const { t } = useTranslation();
  return (
    <div className='flex flex-wrap items-center justify-center gap-x-12px gap-y-8px'>
      <Radio.Group type='button' value={mode} onChange={onModeChange} size='small'>
        <Radio value='tree'>{t('common.orgStates.treeMode', { defaultValue: 'Tree' })}</Radio>
        <Radio value='network'>{t('common.orgStates.networkMode', { defaultValue: 'Network' })}</Radio>
        <Radio value='focus_2027'>{t('ecosystem.canvas.focusMapToggle', { defaultValue: '2027 Focus Map' })}</Radio>
      </Radio.Group>
      {mode === 'network' && (
        <>
          <Radio.Group type='button' value={kind} onChange={onKindChange} size='small'>
            {KINDS.map((value) => (
              <Radio value={value} key={value}>
                {t(`common.orgStates.networkFilters.${value}`, { defaultValue: value })}
              </Radio>
            ))}
          </Radio.Group>
          <Input.Search
            allowClear
            value={query}
            onChange={onQueryChange}
            placeholder={t('common.orgStates.networkSearch', { defaultValue: 'Search entities' })}
            className='w-180px'
          />
          <Radio.Group
            type='button'
            value={showReporting ? 'on' : 'off'}
            onChange={(value) => onShowReportingChange(value === 'on')}
            size='small'
          >
            <Radio value='off'>{t('common.orgStates.reportingOff', { defaultValue: 'No reporting' })}</Radio>
            <Radio value='on'>{t('common.orgStates.reportingOn', { defaultValue: 'Reporting' })}</Radio>
          </Radio.Group>
          <Button size='small' onClick={onReset}>
            {t('common.orgStates.networkReset', { defaultValue: 'Reset' })}
          </Button>
          {collapsed && (
            <span className='text-12px text-t-secondary'>
              {t('common.orgStates.networkCollapsed', { defaultValue: 'Double-click a node to expand it' })}
            </span>
          )}
        </>
      )}
    </div>
  );
};
