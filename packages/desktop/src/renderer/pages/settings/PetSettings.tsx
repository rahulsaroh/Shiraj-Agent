/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Button, Input, Message, Radio, Switch } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { systemSettings } from '@/common/adapter/ipcBridge';
import { configService } from '@/common/config/configService';
import { DEFAULT_SKY_DIVE_SETTINGS, type SkyDiveSettings } from '@/common/desktopControl';
import { useDesktopControlStatus } from '@/renderer/components/desktopControl/useDesktopControlStatus';
import { isElectronDesktop } from '@/renderer/utils/platform';
import SettingsPageWrapper from './components/SettingsPageWrapper';
import PreferenceRow from '@/renderer/components/settings/SettingsModal/contents/SystemModalContent/PreferenceRow';
import AionScrollArea from '@/renderer/components/base/AionScrollArea';
import { useSettingsViewMode } from '@/renderer/components/settings/SettingsModal/settingsViewContext';

const PetSettings: React.FC = () => {
  const [enabled, setEnabled] = useState(false);
  const [enabledResolved, setEnabledResolved] = useState(false);
  const [size, setSize] = useState(280);
  const [dnd, setDnd] = useState(false);
  const [confirmEnabled, setConfirmEnabled] = useState(true);
  const [skyDiveSettings, setSkyDiveSettings] = useState<SkyDiveSettings>(DEFAULT_SKY_DIVE_SETTINGS);
  const [summonHotkeyDraft, setSummonHotkeyDraft] = useState<string | null>(null);
  const { status: desktopControlStatus, updateConfig: updateDesktopControlConfig } = useDesktopControlStatus();
  const { t } = useTranslation();
  const viewMode = useSettingsViewMode();
  const isPageMode = viewMode === 'page';
  const isDesktop = isElectronDesktop();

  useEffect(() => {
    let active = true;
    setSize(configService.get('pet.size') ?? 280);
    setDnd(configService.get('pet.dnd') ?? false);
    setConfirmEnabled(configService.get('pet.confirmEnabled') ?? true);
    systemSettings.getPetEnabled
      .invoke()
      .then((value) => {
        if (!active) return;
        setEnabled(value);
        setEnabledResolved(true);
      })
      .catch(() => {
        // IPC failure: fall back to the locked default (OFF); never fall back to ON,
        // which would reintroduce the "UI lies" state this fix eliminates.
        if (!active) return;
        setEnabled(false);
        setEnabledResolved(true);
      });
    window.electronAPI
      ?.skyDiveGetSettings?.()
      .then((res) => {
        if (!active) return;
        if (res?.success && res.data) {
          setSkyDiveSettings(res.data);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleEnabledChange = useCallback((checked: boolean) => {
    setEnabled(checked);
    configService.setLocal('pet.enabled', checked);
    systemSettings.setPetEnabled.invoke({ enabled: checked }).catch(() => {
      setEnabled(!checked);
      configService.setLocal('pet.enabled', !checked);
    });
  }, []);

  const handleSizeChange = useCallback(
    (val: number) => {
      const prevSize = size;
      setSize(val);
      configService.setLocal('pet.size', val);
      systemSettings.setPetSize.invoke({ size: val }).catch(() => {
        setSize(prevSize);
        configService.setLocal('pet.size', prevSize);
      });
    },
    [size]
  );

  const handleDndChange = useCallback((checked: boolean) => {
    setDnd(checked);
    configService.setLocal('pet.dnd', checked);
    systemSettings.setPetDnd.invoke({ dnd: checked }).catch(() => {
      setDnd(!checked);
      configService.setLocal('pet.dnd', !checked);
    });
  }, []);

  const handleConfirmEnabledChange = useCallback((checked: boolean) => {
    setConfirmEnabled(checked);
    configService.setLocal('pet.confirmEnabled', checked);
    systemSettings.setPetConfirmEnabled.invoke({ enabled: checked }).catch(() => {
      setConfirmEnabled(!checked);
      configService.setLocal('pet.confirmEnabled', !checked);
    });
  }, []);

  const updateSkyDiveSetting = useCallback(async (patch: Partial<SkyDiveSettings>) => {
    let previous = DEFAULT_SKY_DIVE_SETTINGS;
    setSkyDiveSettings((current) => {
      previous = current;
      return { ...current, ...patch };
    });
    try {
      const res = await window.electronAPI?.skyDiveUpdateSettings?.(patch);
      if (res?.success && res.data) {
        setSkyDiveSettings(res.data);
        return res.data;
      }
      if (res && !res.success) {
        setSkyDiveSettings(previous);
      }
    } catch {
      setSkyDiveSettings(previous);
    }
    return null;
  }, []);

  const effectiveSummonHotkey = summonHotkeyDraft ?? skyDiveSettings.summonHotkey;

  const handleSaveSummonHotkey = useCallback(async () => {
    const trimmed = effectiveSummonHotkey.trim();
    if (!trimmed) return;
    const updated = await updateSkyDiveSetting({ summonHotkey: trimmed });
    if (updated) {
      setSummonHotkeyDraft(null);
      Message.success(t('pet.skyDive.hotkeySaved'));
    }
  }, [effectiveSummonHotkey, t, updateSkyDiveSetting]);

  const handleDesktopControlToggle = useCallback(
    async (checked: boolean) => {
      const next = await updateDesktopControlConfig({ enabled: checked });
      if (next) {
        Message.success(
          checked
            ? t('settings.desktopControlSettings.enabledToast')
            : t('settings.desktopControlSettings.disabledToast')
        );
      }
    },
    [t, updateDesktopControlConfig]
  );

  if (!isDesktop) {
    return (
      <SettingsPageWrapper>
        <AionScrollArea className='flex-1 min-h-0 pb-16px' disableOverflow={isPageMode}>
          <div className='space-y-16px'>
            <div className='px-[12px] md:px-[24px] py-16px bg-2 rd-16px'>
              <p className='m-0 text-13px text-t-secondary'>{t('pet.desktopOnly')}</p>
            </div>
          </div>
        </AionScrollArea>
      </SettingsPageWrapper>
    );
  }

  const preferenceItems = [
    {
      key: 'enabled',
      label: t('pet.enable'),
      component: (
        <Switch
          checked={enabled}
          loading={!enabledResolved}
          disabled={!enabledResolved}
          onChange={handleEnabledChange}
        />
      ),
    },
    {
      key: 'size',
      label: t('pet.size'),
      component: (
        <Radio.Group value={size} onChange={handleSizeChange} disabled={!enabled}>
          <Radio value={200}>{t('pet.sizeSmall', { px: 200 })}</Radio>
          <Radio value={280}>{t('pet.sizeMedium', { px: 280 })}</Radio>
          <Radio value={360}>{t('pet.sizeLarge', { px: 360 })}</Radio>
        </Radio.Group>
      ),
    },
    {
      key: 'dnd',
      label: t('pet.dnd'),
      description: t('pet.dndDescription'),
      component: <Switch checked={dnd} onChange={handleDndChange} disabled={!enabled} />,
    },
    {
      key: 'confirmBubble',
      label: t('pet.confirmBubble'),
      description: t('pet.confirmBubbleDescription'),
      component: <Switch checked={confirmEnabled} onChange={handleConfirmEnabledChange} disabled={!enabled} />,
    },
    {
      key: 'skyDiveShortcut',
      label: t('pet.skyDive.enableShortcut'),
      description: t('pet.skyDive.enableShortcutDesc'),
      component: (
        <Switch
          checked={skyDiveSettings.shortcutEnabled}
          onChange={(checked) => void updateSkyDiveSetting({ shortcutEnabled: checked })}
        />
      ),
    },
    {
      key: 'skyDiveAutoCompact',
      label: t('pet.skyDive.autoCompact'),
      description: t('pet.skyDive.autoCompactDesc'),
      component: (
        <Switch
          checked={skyDiveSettings.autoCompact}
          disabled={!skyDiveSettings.shortcutEnabled}
          onChange={(checked) => void updateSkyDiveSetting({ autoCompact: checked })}
        />
      ),
    },
    {
      key: 'skyDiveHotkey',
      label: t('pet.skyDive.hotkey'),
      description: t('pet.skyDive.hotkeyDesc'),
      component: (
        <div className='flex items-center gap-8px'>
          <Input
            size='small'
            aria-label={t('pet.skyDive.hotkey')}
            value={effectiveSummonHotkey}
            disabled={!skyDiveSettings.shortcutEnabled}
            onChange={setSummonHotkeyDraft}
            style={{ width: 170 }}
          />
          <Button
            size='small'
            type='primary'
            disabled={!skyDiveSettings.shortcutEnabled}
            onClick={() => void handleSaveSummonHotkey()}
          >
            {t('common.save')}
          </Button>
        </div>
      ),
    },
    {
      key: 'desktopControlEnabled',
      label: t('settings.desktopControlSettings.enableLabel'),
      description: t('settings.desktopControlSettings.enableDesc'),
      component: (
        <Switch
          checked={Boolean(desktopControlStatus?.enabled)}
          disabled={!desktopControlStatus?.supported}
          onChange={(checked) => void handleDesktopControlToggle(checked)}
        />
      ),
    },
  ];

  return (
    <SettingsPageWrapper>
      <AionScrollArea className='flex-1 min-h-0 pb-16px' disableOverflow={isPageMode}>
        <div className='space-y-16px'>
          <div className='px-[12px] md:px-[24px] py-16px bg-2 rd-16px'>
            <div className='grid w-full grid-cols-1 xl:grid-cols-2 gap-x-32px gap-y-4px'>
              {preferenceItems.map((item, index) => {
                const isLast = index === preferenceItems.length - 1;
                const lastXlRowCount = preferenceItems.length % 2 === 0 ? 2 : 1;
                const isInLastXlRow = index >= preferenceItems.length - lastXlRowCount;
                return (
                  <div
                    key={item.key}
                    className={`border-0 border-solid border-border-2 ${
                      isLast ? '' : isInLastXlRow ? 'border-b xl:border-b-0' : 'border-b'
                    }`}
                  >
                    <PreferenceRow label={item.label} description={item.description}>
                      {item.component}
                    </PreferenceRow>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </AionScrollArea>
    </SettingsPageWrapper>
  );
};

export default PetSettings;
