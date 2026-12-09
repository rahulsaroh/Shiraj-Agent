/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import { Button, Input } from '@arco-design/web-react';
import { Edit, Check, Close } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { useOrgStore } from '../store/useOrgStore';

export const OrgCanvasTitleBlock: React.FC = () => {
  const { t } = useTranslation();
  const { hierarchy, updateRootCeo } = useOrgStore();

  const currentOrgName =
    hierarchy.rootCeo.name || t('team.organization.orgTitleDefault', { defaultValue: 'AI Organization Structure' });
  const [isEditing, setIsEditing] = useState(false);
  const [titleValue, setTitleValue] = useState(currentOrgName);
  const subtitle = t('team.organization.orgSubtitleDefault', {
    defaultValue: 'A Hierarchical, Multi-Project, Cross-Team Collaboration Model',
  });

  useEffect(() => {
    setTitleValue(
      hierarchy.rootCeo.name || t('team.organization.orgTitleDefault', { defaultValue: 'AI Organization Structure' })
    );
  }, [hierarchy.rootCeo.name, t]);

  const handleSave = () => {
    const trimmed = titleValue.trim();
    if (trimmed && trimmed !== hierarchy.rootCeo.name) {
      updateRootCeo({ name: trimmed });
    }
    setIsEditing(false);
  };

  const handleCancel = () => {
    setTitleValue(currentOrgName);
    setIsEditing(false);
  };

  return (
    <div className='flex min-w-0 flex-[1_1_220px] flex-col gap-2px p-8px rounded-10px bg-slate-900/80 border border-slate-700/60 select-none'>
      <div className='flex min-w-0 items-center gap-8px'>
        {isEditing ? (
          <div className='flex min-w-0 flex-1 flex-wrap items-center gap-4px'>
            <Input
              size='mini'
              value={titleValue}
              onChange={setTitleValue}
              onPressEnter={handleSave}
              autoFocus
              className='!w-auto min-w-0 flex-[1_1_100px] !bg-slate-800 !text-slate-100 !text-13px !font-bold !h-26px'
            />
            <Button
              type='text'
              size='mini'
              icon={<Check size={14} />}
              aria-label={t('common.save')}
              onClick={handleSave}
              className='text-success'
            />
            <Button
              type='text'
              size='mini'
              icon={<Close size={14} />}
              aria-label={t('common.cancel')}
              onClick={handleCancel}
            />
          </div>
        ) : (
          <Button
            type='text'
            size='mini'
            className='min-w-0 max-w-full !justify-start !px-0'
            title={t('common.edit')}
            aria-label={`${t('common.edit')} ${currentOrgName}`}
            onClick={() => setIsEditing(true)}
          >
            <span className='min-w-0 truncate font-bold text-14px text-slate-100' title={currentOrgName}>
              {currentOrgName}
            </span>
            <Edit size={12} className='ms-6px shrink-0 text-t-secondary' />
          </Button>
        )}
      </div>

      <span className='truncate text-10px text-slate-400 leading-tight font-medium' title={subtitle}>
        {subtitle}
      </span>
    </div>
  );
};

export default React.memo(OrgCanvasTitleBlock);
