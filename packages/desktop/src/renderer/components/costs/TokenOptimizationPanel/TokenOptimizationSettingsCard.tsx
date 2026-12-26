/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Message, Slider, Space, Switch, Tag, Typography } from '@arco-design/web-react';
import { EditableNumberInput } from '@/renderer/components/settings/EditableNumberInput';
import { Refresh, Undo } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import {
  assessPromptCacheRisk,
  useTokenOptimization,
  type RtkStatus,
  type TokenOptimizationSettings,
} from '@/common/costs/optimization';
import styles from './TokenOptimizationPanel.module.css';

const { Text } = Typography;

type TokenOptimizationSettingsCardProps = {
  /** Measured cache hit ratio (0..1) from actual ledger usage to contextualize threshold risk. */
  measuredCacheHitRatio: number;
};

export const TokenOptimizationSettingsCard: React.FC<TokenOptimizationSettingsCardProps> = ({
  measuredCacheHitRatio,
}) => {
  const { t } = useTranslation();
  const { settings, updateSettings, resetSettings } = useTokenOptimization();
  const [rtkStatus, setRtkStatus] = useState<RtkStatus | null>(null);
  const [checkingRtk, setCheckingRtk] = useState(false);

  const persistPatch = useCallback(
    (patch: Partial<TokenOptimizationSettings>) => {
      const next = updateSettings(patch);
      if (ipcBridge.tokenOptimization?.setSettings?.invoke) {
        void ipcBridge.tokenOptimization.setSettings.invoke(next).catch(() => {});
      }
    },
    [updateSettings]
  );

  const handleReset = useCallback(() => {
    const next = resetSettings();
    if (ipcBridge.tokenOptimization?.setSettings?.invoke) {
      void ipcBridge.tokenOptimization.setSettings.invoke(next).catch(() => {});
    }
    Message.info(t('costs.optimization.resetSuccess'));
  }, [resetSettings, t]);

  const refreshRtkStatus = useCallback(async (forceRefresh = false) => {
    if (!ipcBridge.tokenOptimization?.getRtkStatus?.invoke) return;
    setCheckingRtk(true);
    try {
      const status = await ipcBridge.tokenOptimization.getRtkStatus.invoke({ forceRefresh });
      setRtkStatus(status);
    } catch {
      setRtkStatus({ available: false, version: null, binaryPath: null, checkedAt: Date.now() });
    } finally {
      setCheckingRtk(false);
    }
  }, []);

  useEffect(() => {
    void refreshRtkStatus(false);
  }, [refreshRtkStatus]);

  const cacheRisk = assessPromptCacheRisk(settings.autoCompactThreshold, measuredCacheHitRatio);
  const disabled = !settings.enabled;

  const strategyToggles: Array<{
    key: keyof Pick<
      TokenOptimizationSettings,
      | 'smartToolLimitsEnabled'
      | 'rtkEnabled'
      | 'duplicateDetectionEnabled'
      | 'microcompactEnabled'
      | 'autoCompactEnabled'
    >;
    title: string;
    desc: string;
    extra?: React.ReactNode;
  }> = [
    {
      key: 'smartToolLimitsEnabled',
      title: t('costs.optimization.features.smartLimits.title'),
      desc: t('costs.optimization.features.smartLimits.desc'),
    },
    {
      key: 'rtkEnabled',
      title: t('costs.optimization.features.rtk.title'),
      desc: t('costs.optimization.features.rtk.desc'),
      extra: (
        <Space size={6} className='mt-6px'>
          <Tag size='small' color={rtkStatus?.available ? 'green' : 'gray'} data-testid='rtk-status-tag'>
            {rtkStatus?.available
              ? t('costs.optimization.rtkInstalled', { version: rtkStatus.version || 'rtk' })
              : t('costs.optimization.rtkNotInstalled')}
          </Tag>
          <Button
            size='mini'
            type='text'
            loading={checkingRtk}
            icon={<Refresh size={12} />}
            onClick={() => void refreshRtkStatus(true)}
          >
            {t('costs.optimization.recheckRtk')}
          </Button>
        </Space>
      ),
    },
    {
      key: 'duplicateDetectionEnabled',
      title: t('costs.optimization.features.duplicateDetection.title'),
      desc: t('costs.optimization.features.duplicateDetection.desc'),
    },
    {
      key: 'microcompactEnabled',
      title: t('costs.optimization.features.microcompact.title'),
      desc: t('costs.optimization.features.microcompact.desc'),
    },
    {
      key: 'autoCompactEnabled',
      title: t('costs.optimization.features.autoCompact.title'),
      desc: t('costs.optimization.features.autoCompact.desc'),
    },
  ];

  return (
    <Card
      size='small'
      title={t('costs.optimization.settingsTitle')}
      extra={
        <Button size='mini' type='text' icon={<Undo size={12} />} onClick={handleReset}>
          {t('costs.settings.resetDefaults')}
        </Button>
      }
    >
      <Text type='secondary' className='block text-12px mb-8px'>
        {t('costs.optimization.settingsSubtitle')}
      </Text>

      <div className={styles.settingRow}>
        <div className={styles.settingMeta}>
          <Text bold>{t('costs.optimization.enableLabel')}</Text>
          <Text type='secondary' className='text-12px'>
            {t('costs.optimization.enableDesc')}
          </Text>
        </div>
        <Switch
          checked={settings.enabled}
          data-testid='token-opt-enable-switch'
          onChange={(checked) => persistPatch({ enabled: checked })}
        />
      </div>

      <div className={styles.settingRow}>
        <div className={styles.settingMeta}>
          <Text bold>{t('costs.optimization.keepRecentLabel')}</Text>
          <Text type='secondary' className='text-12px'>
            {t('costs.optimization.keepRecentDesc')}
          </Text>
        </div>
        <EditableNumberInput
          aria-label={t('costs.optimization.keepRecentLabel')}
          size='small'
          min={1}
          max={25}
          step={1}
          precision={0}
          allowEmpty={false}
          disabled={disabled}
          value={settings.keepRecentToolResults}
          style={{ width: 92 }}
          data-testid='token-opt-keep-recent-input'
          onChange={(val) => {
            if (typeof val === 'number' && Number.isFinite(val)) {
              persistPatch({ keepRecentToolResults: val });
            }
          }}
        />
      </div>

      <div className={styles.settingRow}>
        <div className={styles.settingMeta}>
          <Text bold>{t('costs.optimization.autoCompactThresholdLabel')}</Text>
          <Text type='secondary' className='text-12px'>
            {t('costs.optimization.autoCompactThresholdDesc')}
          </Text>
        </div>
        <div className={styles.sliderWrap}>
          <Slider
            min={40}
            max={95}
            step={5}
            disabled={disabled || !settings.autoCompactEnabled}
            value={settings.autoCompactThreshold}
            style={{ flex: 1 }}
            onChange={(val) => {
              const num = Array.isArray(val) ? val[0] : val;
              if (typeof num === 'number') {
                persistPatch({ autoCompactThreshold: num });
              }
            }}
          />
          <Tag size='small' color={cacheRisk === 'high' ? 'orange' : 'arcoblue'}>
            {settings.autoCompactThreshold}%
          </Tag>
        </div>
      </div>

      {cacheRisk !== 'low' && settings.enabled && settings.autoCompactEnabled && (
        <Alert
          type='warning'
          className='my-8px'
          data-testid='token-opt-cache-warning'
          content={t('costs.optimization.cacheWarning', {
            threshold: settings.autoCompactThreshold,
            cacheRate: Math.round(measuredCacheHitRatio * 100),
          })}
        />
      )}

      <div className={styles.settingRow}>
        <div className={styles.settingMeta}>
          <Text bold>{t('costs.optimization.protectErrorsLabel')}</Text>
          <Text type='secondary' className='text-12px'>
            {t('costs.optimization.protectErrorsDesc')}
          </Text>
        </div>
        <Switch
          disabled={disabled}
          checked={settings.protectRecentErrors}
          data-testid='token-opt-protect-errors-switch'
          onChange={(checked) => persistPatch({ protectRecentErrors: checked })}
        />
      </div>

      <div className={styles.settingRow}>
        <div className={styles.settingMeta}>
          <Text bold>{t('costs.optimization.showNotificationsLabel')}</Text>
          <Text type='secondary' className='text-12px'>
            {t('costs.optimization.showNotificationsDesc')}
          </Text>
        </div>
        <Switch
          disabled={disabled}
          checked={settings.showNotifications}
          data-testid='token-opt-notifications-switch'
          onChange={(checked) => persistPatch({ showNotifications: checked })}
        />
      </div>

      <div className={styles.featureGrid}>
        {strategyToggles.map((item) => (
          <div key={item.key} className={styles.featureTile}>
            <div className={styles.settingMeta}>
              <Text bold className='text-13px'>
                {item.title}
              </Text>
              <Text type='secondary' className='text-12px'>
                {item.desc}
              </Text>
              {item.extra}
            </div>
            <Switch
              size='small'
              disabled={disabled}
              checked={settings[item.key]}
              onChange={(checked) => persistPatch({ [item.key]: checked })}
            />
          </div>
        ))}
      </div>
    </Card>
  );
};
