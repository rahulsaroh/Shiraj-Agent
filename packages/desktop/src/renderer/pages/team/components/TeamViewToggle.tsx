/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button } from '@arco-design/web-react';
import { AllApplication, Lightning, Square, ViewGridList } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { TeamViewMode } from '../hooks/useTeamViewMode';

type Props = {
  value: TeamViewMode;
  parallelDisabled?: boolean;
  showLabel?: boolean;
  onChange: (mode: TeamViewMode) => void;
};

/**
 * 并行 / 活跃 / 单聊 / 看板视图切换 —— 放在标题行右侧的分段控件。
 * 并行：所有成员并排；活跃：仅显示队长和正在工作的成员；单聊：全屏当前选中成员。
 */
const TeamViewToggle: React.FC<Props> = ({ value, onChange, parallelDisabled, showLabel }) => {
  const { t } = useTranslation();
  const options: Array<{ mode: TeamViewMode; icon: React.ReactNode; label: string }> = [
    {
      mode: 'parallel',
      icon: <AllApplication theme='outline' size='15' fill='currentColor' />,
      label: t('team.view.parallel', { defaultValue: 'Parallel' }),
    },
    {
      mode: 'active',
      icon: <Lightning theme='outline' size='15' fill='currentColor' />,
      label: t('team.view.active', { defaultValue: 'Active only' }),
    },
    {
      mode: 'single',
      icon: <Square theme='outline' size='15' fill='currentColor' />,
      label: t('team.view.single', { defaultValue: 'Single' }),
    },
    {
      mode: 'board',
      icon: <ViewGridList theme='outline' size='15' fill='currentColor' />,
      label: t('team.view.board', { defaultValue: 'Board' }),
    },
  ];

  return (
    <div className='flex items-center gap-6px' data-testid='team-view-toggle'>
      {showLabel && <span className='text-12px text-t-tertiary'>{t('team.view.label')}</span>}
      <div className='flex items-center gap-2px p-2px rounded-8px bg-2'>
        {options.map((opt) => {
          const selected = value === opt.mode;
          return (
            <Button
              key={opt.mode}
              type='text'
              size='small'
              aria-pressed={selected}
              disabled={(opt.mode === 'parallel' || opt.mode === 'active') && parallelDisabled}
              data-testid={`team-view-toggle-${opt.mode}`}
              data-selected={selected ? 'true' : 'false'}
              aria-label={opt.label}
              title={opt.label}
              onClick={() => onChange(opt.mode)}
              className={`!inline-flex items-center justify-center !p-0 !h-26px !w-28px rounded-6px border-none cursor-pointer transition-colors duration-150 ${
                selected
                  ? showLabel
                    ? '!bg-[color:color-mix(in_srgb,var(--brand)_60%,var(--color-text-3))] !text-[color:var(--color-white)] !rounded-6px'
                    : '!bg-fill-3 !text-primary shadow-[inset_0_-2px_var(--brand)]'
                  : '!bg-transparent !text-[color:var(--color-text-3)] hover:text-[color:var(--color-text-1)] hover:bg-[color:var(--bg-3)]'
              }`}
            >
              {opt.icon}
            </Button>
          );
        })}
      </div>
    </div>
  );
};

export default TeamViewToggle;
