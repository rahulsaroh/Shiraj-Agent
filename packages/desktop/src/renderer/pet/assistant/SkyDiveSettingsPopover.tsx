/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { SkyDiveApprovalMode, SkyDiveSettings, SkyDiveVisionModelOption } from '@/common/desktopControl';
import { Button, Popover, Select, Switch, Tag } from '@arco-design/web-react';
import { SettingTwo } from '@icon-park/react';
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';

type SkyDiveSettingsPopoverProps = {
  isSupported: boolean;
  isDesktopControlEnabled: boolean;
  emergencyHotkey: string;
  settings: SkyDiveSettings;
  visionModels: SkyDiveVisionModelOption[];
  onToggleDesktopControl: (enabled: boolean) => Promise<unknown>;
  onUpdateSettings: (patch: Partial<SkyDiveSettings>) => Promise<unknown>;
};

export const SkyDiveSettingsPopover: React.FC<SkyDiveSettingsPopoverProps> = ({
  isSupported,
  isDesktopControlEnabled,
  emergencyHotkey,
  settings,
  visionModels,
  onToggleDesktopControl,
  onUpdateSettings,
}) => {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);

  const modelOptions = [
    { value: 'auto', label: t('pet.skyDive.visionModelAuto') },
    ...visionModels.map((model) => ({ value: model.id, label: model.label })),
  ];

  const content = (
    <div className='w-72 flex flex-col gap-10px p-4px'>
      <div className='flex items-center justify-between gap-8px'>
        <span className='text-13px font-medium text-t-primary'>{t('pet.skyDive.settingsTitle')}</span>
        <Tag size='small' color='red'>
          {emergencyHotkey}
        </Tag>
      </div>

      <div className='flex items-center justify-between gap-8px'>
        <span className='text-12px text-t-primary'>{t('settings.desktopControlSettings.enableLabel')}</span>
        <Switch
          size='small'
          aria-label={t('settings.desktopControlSettings.enableLabel')}
          checked={isDesktopControlEnabled}
          disabled={!isSupported}
          onChange={(checked) => void onToggleDesktopControl(checked)}
        />
      </div>

      <div className='flex flex-col gap-4px'>
        <span className='text-12px text-t-secondary'>{t('pet.skyDive.approvalMode')}</span>
        <Select
          size='small'
          aria-label={t('pet.skyDive.approvalMode')}
          value={settings.approvalMode}
          onChange={(value) => void onUpdateSettings({ approvalMode: value as SkyDiveApprovalMode })}
          options={[
            { value: 'always_ask', label: t('pet.skyDive.approvalAlwaysAsk') },
            { value: 'smart_guard', label: t('pet.skyDive.approvalSmartGuard') },
            { value: 'autonomous', label: t('pet.skyDive.approvalAutonomous') },
          ]}
        />
      </div>

      <div className='flex flex-col gap-4px'>
        <span className='text-12px text-t-secondary'>{t('pet.skyDive.visionModel')}</span>
        <Select
          size='small'
          aria-label={t('pet.skyDive.visionModel')}
          value={settings.visionModel}
          onChange={(value) => void onUpdateSettings({ visionModel: String(value) })}
          options={modelOptions}
        />
      </div>

      <div className='flex items-center justify-between gap-8px'>
        <span className='text-12px text-t-primary'>{t('pet.skyDive.autoCompact')}</span>
        <Switch
          size='small'
          aria-label={t('pet.skyDive.autoCompact')}
          checked={settings.autoCompact}
          onChange={(checked) => void onUpdateSettings({ autoCompact: checked })}
        />
      </div>

      <div className='flex items-center justify-between gap-8px'>
        <span className='text-12px text-t-primary'>{t('pet.skyDive.humanCursorGlide')}</span>
        <Switch
          size='small'
          aria-label={t('pet.skyDive.humanCursorGlide')}
          checked={settings.humanCursorGlide}
          onChange={(checked) => void onUpdateSettings({ humanCursorGlide: checked })}
        />
      </div>

      <div className='flex items-center justify-between gap-8px'>
        <span className='text-12px text-t-primary'>{t('pet.skyDive.speakNarration')}</span>
        <Switch
          size='small'
          aria-label={t('pet.skyDive.speakNarration')}
          checked={settings.speakStepNarration}
          onChange={(checked) => void onUpdateSettings({ speakStepNarration: checked })}
        />
      </div>
    </div>
  );

  return (
    <Popover trigger='click' position='br' popupVisible={visible} onVisibleChange={setVisible} content={content}>
      <Button
        type='text'
        size='mini'
        icon={<SettingTwo size={15} />}
        aria-label={t('pet.skyDive.settingsTitle')}
        title={t('pet.skyDive.settingsTitle')}
      />
    </Popover>
  );
};
