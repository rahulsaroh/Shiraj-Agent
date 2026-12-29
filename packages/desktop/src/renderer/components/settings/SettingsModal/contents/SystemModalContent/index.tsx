import { getOrgChatRetentionDays, setOrgChatRetentionDays } from '@renderer/pages/organization/store/useOrgStore';
/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import { memberHandbook, knowledgeRepo } from '@/common/adapter/ipcBridge';
import type { IGpuStatus, IStartOnBootStatus } from '@/common/adapter/ipcBridge';
import { configService } from '@/common/config/configService';
import { backfillMissingHandbooks } from '@/renderer/utils/memberHandbook/backfillHandbooks';
import AionScrollArea from '@/renderer/components/base/AionScrollArea';
import FeedbackButton from '@/renderer/components/base/FeedbackButton';
import { useCrossSessionMessageEnabled } from '@/renderer/hooks/chat/useCrossSessionMessageEnabled';
import { useOrgStore } from '@/renderer/pages/organization/store/useOrgStore';
import { getClientBusinessSetting, setClientBusinessSetting } from '@/renderer/services/clientBusinessSettings';
import {
  DEFAULT_TEXT_PREVIEW_LIMIT_MB,
  MAX_TEXT_PREVIEW_LIMIT_MB,
  MIN_TEXT_PREVIEW_LIMIT_MB,
  normalizeTextPreviewLimitMb,
} from '@/renderer/utils/file/previewPayload';
import { notifyManualRestartRequired } from '@/renderer/utils/appRestart';
import { isElectronDesktop } from '@/renderer/utils/platform';
import { Alert, Button, Collapse, Form, InputNumber, Message, Modal, Select, Switch } from '@arco-design/web-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import useSWR from 'swr';
import { useSettingsViewMode } from '../../settingsViewContext';
import BrowserNotificationGrant from './BrowserNotificationGrant';
import DevSettings from './DevSettings';
import BrowserDataSection from './BrowserDataSection';
import CompanionAppsSection from './CompanionAppsSection';
import DirInputItem from './DirInputItem';
import PreferenceRow from './PreferenceRow';
import VoiceInputSection from './VoiceInputSection';

/**
 * System settings content component
 *
 * Provides system-level configuration options including language, directory config,
 * and developer tools (dev mode only).
 */
const SystemModalContent: React.FC = () => {
  const { t } = useTranslation();
  const [retentionDays, setRetentionDays] = useState<number | undefined>(getOrgChatRetentionDays);
  const [savedRetentionDays, setSavedRetentionDays] = useState(getOrgChatRetentionDays);
  const isDesktop = isElectronDesktop();
  const [form] = Form.useForm();
  const [modal, modalContextHolder] = Modal.useModal();
  const [error, setError] = useState<string | null>(null);
  const viewMode = useSettingsViewMode();
  const isPageMode = viewMode === 'page';
  const initializingRef = useRef(true);

  const [startOnBoot, setStartOnBoot] = useState<IStartOnBootStatus>({
    supported: false,
    enabled: false,
    isPackaged: false,
    platform: 'web',
  });
  const [closeToTray, setCloseToTray] = useState(false);
  const [orgBackgroundExecution, setOrgBackgroundExecution] = useState<boolean | undefined>();
  const [savingOrgBackgroundExecution, setSavingOrgBackgroundExecution] = useState(false);
  const [gpuStatus, setGpuStatus] = useState<IGpuStatus | null>(null);
  const [notificationEnabled, setNotificationEnabled] = useState(true);
  const [cronNotificationEnabled, setCronNotificationEnabled] = useState(false);
  const [promptTimeout, setPromptTimeout] = useState<number>(300);
  const [agentIdleTimeout, setAgentIdleTimeout] = useState<number>(5);
  const { orgAgentTimeoutSeconds, setOrgAgentTimeoutSeconds } = useOrgStore();
  const [orgTimeoutDraft, setOrgTimeoutDraft] = useState<number | undefined>(orgAgentTimeoutSeconds);
  useEffect(() => setOrgTimeoutDraft(orgAgentTimeoutSeconds), [orgAgentTimeoutSeconds]);
  /**
   * The committed limit — what is stored, and what the field falls back to.
   *
   * The field itself is left uncontrolled while typing. Arco's `InputNumber` skips its
   * internal "user is typing" state whenever a `value` prop is present, and then
   * renders the number it parsed rather than the characters that were entered. `1.` is
   * not a number, so the dot was dropped on the keystroke that produced it and `1.5`
   * came out as `15`.
   *
   * Remounting on commit (via `key`) is what lets an uncontrolled field still show a
   * clamped result: type `0.2`, blur, and the field comes back as the accepted `1`.
   */
  const [previewLimitMb, setPreviewLimitMb] = useState<number>(DEFAULT_TEXT_PREVIEW_LIMIT_MB);
  const previewLimitDraftRef = useRef<string>(String(DEFAULT_TEXT_PREVIEW_LIMIT_MB));
  const [saveUploadToWorkspace, setSaveUploadToWorkspace] = useState(false);
  const [backupDir, setBackupDir] = useState<string>(configService.get('system.backupDir') ?? '');
  const [autoBackup, setAutoBackup] = useState<boolean>(configService.get('system.autoBackup') ?? false);
  const [autoBackupInterval, setAutoBackupInterval] = useState<number>(
    configService.get('system.autoBackupInterval') ?? 24
  );
  const [lastBackupTime, setLastBackupTime] = useState<number | undefined>(configService.get('system.lastBackupTime'));
  const [backingUp, setBackingUp] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [handbookDir, setHandbookDir] = useState<string>('');
  const [backfillingHandbooks, setBackfillingHandbooks] = useState(false);
  const [knowledgeRepoDir, setKnowledgeRepoDir] = useState<string>('');
  const [knowledgeRepoCloudSync, setKnowledgeRepoCloudSync] = useState<{
    isCloudSync: boolean;
    folderName?: string;
    warningMessage?: string;
  } | null>(null);

  useEffect(() => {
    if (!isDesktop) {
      return;
    }

    ipcBridge.application.getStartOnBootStatus
      .invoke()
      .then((result) => {
        if (result.success && result.data) {
          setStartOnBoot(result.data);
        }
      })
      .catch(() => {});

    ipcBridge.application.getGpuStatus
      .invoke()
      .then((result) => {
        if (result.success && result.data) {
          setGpuStatus(result.data);
        }
      })
      .catch(() => {});

    ipcBridge.systemSettings.getOrgBackgroundExecution
      .invoke()
      .then(setOrgBackgroundExecution)
      .catch(() => {});
  }, [isDesktop]);

  useEffect(() => {
    setCloseToTray(configService.get('system.closeToTray') ?? false);
    if (isDesktop) {
      ipcBridge.systemSettings.getCloseToTray
        .invoke()
        .then((enabled) => {
          setCloseToTray(enabled);
          configService.setLocal('system.closeToTray', enabled);
        })
        .catch(() => {});
    }
    setNotificationEnabled(configService.get('system.notificationEnabled') ?? true);
    setCronNotificationEnabled(configService.get('system.cronNotificationEnabled') ?? false);
    setSaveUploadToWorkspace(configService.get('upload.saveToWorkspace') ?? false);
    const savedBackupDir = configService.get('system.backupDir') ?? '';
    setBackupDir(savedBackupDir);
    setAutoBackup(configService.get('system.autoBackup') ?? false);
    setAutoBackupInterval(configService.get('system.autoBackupInterval') ?? 24);
    setLastBackupTime(configService.get('system.lastBackupTime'));
    if (isDesktop) {
      ipcBridge.application.getBackupStatus
        .invoke()
        .then((status) => {
          if (status) {
            if (status.backupDir) {
              setBackupDir(status.backupDir);
              form.setFieldValue('backupDir', status.backupDir);
            }
            setAutoBackup(status.autoBackup);
            setAutoBackupInterval(status.autoBackupInterval);
            setLastBackupTime(status.lastBackupTime);
          }
        })
        .catch(() => {});
      memberHandbook
        .getHandbookDir()
        .then((dir) => {
          if (dir) {
            setHandbookDir(dir);
            form.setFieldValue('handbookDir', dir);
          }
        })
        .catch(() => {});
      knowledgeRepo
        .getCacheDir()
        .then(async (dir) => {
          if (dir) {
            setKnowledgeRepoDir(dir);
            form.setFieldValue('knowledgeRepoDir', dir);
            const syncInfo = await knowledgeRepo.isCloudSyncPath(dir);
            setKnowledgeRepoCloudSync(syncInfo);
          }
        })
        .catch(() => {});
    }
  }, [form, isDesktop]);

  useEffect(() => {
    let cancelled = false;

    const loadAcpTimeouts = async () => {
      try {
        const [storedPromptTimeout, storedAgentIdleTimeout, storedPreviewLimitMb] = await Promise.all([
          getClientBusinessSetting('acp.promptTimeout'),
          getClientBusinessSetting('acp.agentIdleTimeout'),
          getClientBusinessSetting('preview.textSizeLimitMb'),
        ]);
        if (cancelled) {
          return;
        }

        if (typeof storedPromptTimeout === 'number' && storedPromptTimeout > 0) {
          setPromptTimeout(storedPromptTimeout);
        }
        if (typeof storedAgentIdleTimeout === 'number' && storedAgentIdleTimeout > 0) {
          setAgentIdleTimeout(storedAgentIdleTimeout);
        }
        // Normalized rather than range-checked inline: the same clamp guards the
        // stored value, the field, and the size check, so a hand-edited or legacy
        // entry cannot present one limit here and apply another when a file opens.
        if (storedPreviewLimitMb !== undefined) {
          const stored = normalizeTextPreviewLimitMb(storedPreviewLimitMb);
          setPreviewLimitMb(stored);
          previewLimitDraftRef.current = String(stored);
        }
      } catch {
        // Keep the in-memory defaults when backend settings are unavailable.
      }
    };

    void loadAcpTimeouts();

    return () => {
      cancelled = true;
    };
  }, []);

  const handleCloseToTrayChange = useCallback(
    (checked: boolean) => {
      const previous = closeToTray;
      setCloseToTray(checked);
      configService.setLocal('system.closeToTray', checked);

      if (!isDesktop) {
        configService.set('system.closeToTray', checked).catch(() => {
          setCloseToTray(previous);
          configService.setLocal('system.closeToTray', previous);
        });
        return;
      }

      ipcBridge.systemSettings.setCloseToTray.invoke({ enabled: checked }).catch(() => {
        setCloseToTray(previous);
        configService.setLocal('system.closeToTray', previous);
      });
    },
    [closeToTray, isDesktop]
  );

  const handleOrgBackgroundExecutionChange = async (enabled: boolean) => {
    setSavingOrgBackgroundExecution(true);
    try {
      await ipcBridge.systemSettings.setOrgBackgroundExecution.invoke({ enabled });
      setOrgBackgroundExecution(enabled);
    } catch {
      Message.error(t('common.saveFailed'));
    } finally {
      setSavingOrgBackgroundExecution(false);
    }
  };

  const handleHardwareAccelerationChange = useCallback(
    (checked: boolean) => {
      const previous = gpuStatus;
      const optimistic: IGpuStatus = {
        userOverride: checked ? 'force-on' : 'force-off',
        autoDisabled: false,
        crashCount: 0,
        lastCrashAt: gpuStatus?.lastCrashAt ?? null,
      };
      setGpuStatus(optimistic);

      const apply = () => {
        ipcBridge.application.setGpuOverride
          .invoke({ override: checked ? 'force-on' : 'force-off' })
          .then((result) => {
            if (result.success && result.data) {
              setGpuStatus(result.data);
              ipcBridge.application.restart
                .invoke()
                .then((restartResult) => notifyManualRestartRequired(restartResult, t))
                .catch(() => {});
            } else {
              setGpuStatus(previous);
              Message.error(t('settings.hardwareAccelerationUpdateFailed'));
            }
          })
          .catch(() => {
            setGpuStatus(previous);
            Message.error(t('settings.hardwareAccelerationUpdateFailed'));
          });
      };

      modal.confirm({
        title: t('settings.updateConfirm'),
        content: t('settings.hardwareAccelerationRestartConfirm'),
        onOk: apply,
        onCancel: () => setGpuStatus(previous),
      });
    },
    [gpuStatus, modal, t]
  );

  const handleStartOnBootChange = useCallback(
    (checked: boolean) => {
      const previousStatus = startOnBoot;
      setStartOnBoot((prev) => ({ ...prev, enabled: checked }));

      ipcBridge.application.setStartOnBoot
        .invoke({ enabled: checked })
        .then((result) => {
          if (result.success && result.data) {
            setStartOnBoot(result.data);
            return;
          }

          setStartOnBoot(previousStatus);
          Message.error(result.msg || t('settings.startOnBootUpdateFailed'));
        })
        .catch(() => {
          setStartOnBoot(previousStatus);
          Message.error(t('settings.startOnBootUpdateFailed'));
        });
    },
    [startOnBoot, t]
  );

  const handleNotificationEnabledChange = useCallback((checked: boolean) => {
    setNotificationEnabled(checked);
    configService.set('system.notificationEnabled', checked).catch(() => {
      setNotificationEnabled(!checked);
      configService.setLocal('system.notificationEnabled', !checked);
    });
  }, []);

  const handleCronNotificationEnabledChange = useCallback((checked: boolean) => {
    setCronNotificationEnabled(checked);
    configService.set('system.cronNotificationEnabled', checked).catch(() => {
      setCronNotificationEnabled(!checked);
      configService.setLocal('system.cronNotificationEnabled', !checked);
    });
  }, []);

  const handlePromptTimeoutChange = useCallback((val: number | undefined) => {
    setPromptTimeout(val as number);
  }, []);

  const handlePromptTimeoutBlur = useCallback(() => {
    const clamped = Math.max(30, Math.min(3600, promptTimeout || 300));
    setPromptTimeout(clamped);
    void setClientBusinessSetting('acp.promptTimeout', clamped).catch(() => {});
  }, [promptTimeout]);

  const handleAgentIdleTimeoutChange = useCallback((val: number | undefined) => {
    setAgentIdleTimeout(val as number);
  }, []);

  const handleAgentIdleTimeoutBlur = useCallback(() => {
    const clamped = Math.max(1, Math.min(60, agentIdleTimeout || 5));
    setAgentIdleTimeout(clamped);
    void setClientBusinessSetting('acp.agentIdleTimeout', clamped).catch(() => {});
  }, [agentIdleTimeout]);

  /**
   * Keep what the user typed, not a number parsed from it.
   *
   * A decimal is typed one character at a time, and `1.` is a necessary intermediate
   * state on the way to `1.5`. Storing it as a number turns it back into `1`, the
   * controlled value re-renders the field as `"1"`, and the trailing dot is gone
   * before the next keystroke arrives — so `1.5` came out as `15`. Holding the raw
   * string lets the dot survive until the value is actually used.
   *
   * Nothing downstream sees this string: {@link handlePreviewLimitMbBlur} is the only
   * writer, and it normalizes first.
   */
  const handlePreviewLimitMbChange = useCallback((val: number | string) => {
    previewLimitDraftRef.current = val === undefined || val === null ? '' : String(val);
  }, []);

  /**
   * Persist on blur, not on every keystroke: the field is cleared to empty while
   * retyping, and writing that intermediate state would store a limit the user never
   * chose. The clamp runs here too, so the stored value is always one the size check
   * would accept.
   *
   * Only newly opened preview tabs see the new limit — tabs already open captured
   * theirs when they opened. That is deliberate: reclassifying an open tab would move
   * a file being edited into the "too large to show" state mid-edit.
   */
  const handlePreviewLimitMbBlur = useCallback(() => {
    const typed = previewLimitDraftRef.current.trim();
    // An emptied field means "unset", which normalize turns into the default; Number('')
    // would be 0 and clamp up to the minimum instead, silently choosing for the user.
    const clamped = normalizeTextPreviewLimitMb(typed === '' ? undefined : Number(typed));
    setPreviewLimitMb(clamped);
    previewLimitDraftRef.current = String(clamped);
    void setClientBusinessSetting('preview.textSizeLimitMb', clamped).catch(() => {});
  }, []);

  // Cross-session messaging master switch. Unlike its neighbours this one is a
  // typed column on `system_settings`, so it goes through `PATCH /api/settings`
  // (the hook owns that call); `changeLanguage` on this same page is the
  // precedent for the different channel.
  const { enabled: crossSessionMessageEnabled, setEnabled: setCrossSessionMessageEnabled } =
    useCrossSessionMessageEnabled();
  const handleCrossSessionMessageChange = useCallback(
    (checked: boolean) => {
      void setCrossSessionMessageEnabled(checked).catch(() => {
        // The hook already rolled the local state back; surface the failure so
        // the user does not believe a panic button took effect when it did not.
        Message.error(t('settings.crossSessionMessageUpdateFailed'));
      });
    },
    [setCrossSessionMessageEnabled, t]
  );

  const handleSaveUploadToWorkspaceChange = useCallback((checked: boolean) => {
    setSaveUploadToWorkspace(checked);
    configService.set('upload.saveToWorkspace', checked).catch(() => {
      setSaveUploadToWorkspace(!checked);
      configService.setLocal('upload.saveToWorkspace', !checked);
    });
  }, []);

  // Get system directory info
  const { data: systemInfo } = useSWR('system.dir.info', () => ipcBridge.application.systemInfo.invoke());

  // Initialize form data
  useEffect(() => {
    if (systemInfo) {
      initializingRef.current = true;
      const currentEffectiveDir = systemInfo.dataDir || systemInfo.workDir;
      form.setFieldsValue({
        dataDir: currentEffectiveDir,
        workDir: systemInfo.workDir,
        logDir: systemInfo.logDir,
        backupDir: configService.get('system.backupDir') ?? '',
      });
      requestAnimationFrame(() => {
        initializingRef.current = false;
      });
    }
  }, [systemInfo, form]);

  const preferenceItems = [
    {
      key: 'startOnBoot',
      label: t('settings.startOnBoot'),
      description: startOnBoot.supported ? t('settings.startOnBootDesc') : t('settings.startOnBootUnsupported'),
      component: (
        <Switch checked={startOnBoot.enabled} onChange={handleStartOnBootChange} disabled={!startOnBoot.supported} />
      ),
    },
    {
      key: 'closeToTray',
      label: t('settings.closeToTray'),
      component: <Switch checked={closeToTray} onChange={handleCloseToTrayChange} />,
    },
    ...(isDesktop
      ? [
          {
            key: 'orgBackgroundExecution',
            label: t('settings.orgBackgroundExecution'),
            component: (
              <Switch
                aria-label={t('settings.orgBackgroundExecution')}
                checked={orgBackgroundExecution ?? false}
                disabled={orgBackgroundExecution === undefined}
                loading={savingOrgBackgroundExecution}
                onChange={(enabled) => void handleOrgBackgroundExecutionChange(enabled)}
              />
            ),
          },
        ]
      : []),
    ...(isDesktop && gpuStatus
      ? [
          {
            key: 'hardwareAcceleration',
            label: t('settings.hardwareAcceleration'),
            description: gpuStatus.autoDisabled
              ? t('settings.hardwareAccelerationAutoDisabled')
              : t('settings.hardwareAccelerationDesc'),
            component: (
              <Switch
                checked={gpuStatus.userOverride !== 'force-off' && !gpuStatus.autoDisabled}
                onChange={handleHardwareAccelerationChange}
              />
            ),
          },
        ]
      : []),
    {
      key: 'promptTimeout',
      label: t('settings.promptTimeout'),
      component: (
        <InputNumber
          value={promptTimeout}
          onChange={handlePromptTimeoutChange}
          onBlur={handlePromptTimeoutBlur}
          max={3600}
          step={30}
          style={{ width: 120 }}
          suffix='s'
        />
      ),
    },
    {
      key: 'agentIdleTimeout',
      label: t('settings.agentIdleTimeout'),
      description: t('settings.agentIdleTimeoutDesc'),
      component: (
        <InputNumber
          value={agentIdleTimeout}
          onChange={handleAgentIdleTimeoutChange}
          onBlur={handleAgentIdleTimeoutBlur}
          max={60}
          step={5}
          style={{ width: 120 }}
          suffix='min'
        />
      ),
    },
    {
      key: 'orgAgentTimeout',
      label: t('settings.orgAgentTimeout'),
      description: t('settings.orgAgentTimeoutDesc'),
      component: (
        <InputNumber
          aria-label={t('settings.orgAgentTimeout')}
          value={orgTimeoutDraft}
          onChange={(value) => setOrgTimeoutDraft(typeof value === 'number' ? value : undefined)}
          onBlur={() => {
            const value =
              orgTimeoutDraft === undefined
                ? orgAgentTimeoutSeconds
                : Math.max(0, Math.min(3600, Math.round(orgTimeoutDraft)));
            setOrgTimeoutDraft(value);
            setOrgAgentTimeoutSeconds(value);
          }}
          min={0}
          max={3600}
          step={15}
          style={{ width: 120 }}
          suffix='s'
        />
      ),
    },
    {
      key: 'previewTextSizeLimit',
      label: t('settings.previewTextSizeLimit'),
      description: t('settings.previewTextSizeLimitDesc'),
      component: (
        <InputNumber
          key={`preview-limit-${previewLimitMb}`}
          defaultValue={previewLimitMb}
          onChange={handlePreviewLimitMbChange}
          onBlur={handlePreviewLimitMbBlur}
          min={MIN_TEXT_PREVIEW_LIMIT_MB}
          max={MAX_TEXT_PREVIEW_LIMIT_MB}
          step={0.5}
          style={{ width: 120 }}
          suffix='MB'
        />
      ),
    },
    {
      key: 'saveUploadToWorkspace',
      label: t('settings.saveUploadToWorkspace'),
      component: <Switch checked={saveUploadToWorkspace} onChange={handleSaveUploadToWorkspaceChange} />,
    },
    {
      // Positive wording, default on (spec §5.7): every other switch on this
      // page is phrased affirmatively, and a negated one would read as a double
      // negative next to them.
      key: 'crossSessionMessage',
      label: t('settings.crossSessionMessage'),
      description: t('settings.crossSessionMessageDesc'),
      component: <Switch checked={crossSessionMessageEnabled} onChange={handleCrossSessionMessageChange} />,
    },
    ...(isDesktop
      ? [
          {
            key: 'autoBackup',
            label: t('settings.autoBackup'),
            description: t('settings.autoBackupDesc'),
            component: <Switch checked={autoBackup} onChange={(checked) => handleAutoBackupChange(checked)} />,
          },
          {
            key: 'autoBackupInterval',
            label: t('settings.autoBackupInterval'),
            component: (
              <Select
                value={autoBackupInterval}
                disabled={!autoBackup}
                onChange={(val) => handleAutoBackupIntervalChange(val)}
                style={{ width: 180 }}
                options={[
                  { value: 1, label: t('settings.autoBackupEveryHour') },
                  { value: 6, label: t('settings.autoBackupEvery6Hours') },
                  { value: 12, label: t('settings.autoBackupEvery12Hours') },
                  { value: 24, label: t('settings.autoBackupDaily') },
                ]}
              />
            ),
          },
        ]
      : []),
  ];

  const saveDirConfigValidate = (_values: {
    dataDir?: string;
    workDir?: string;
    logDir?: string;
  }): Promise<unknown> => {
    return new Promise((resolve, reject) => {
      modal.confirm({
        title: t('settings.updateConfirm'),
        content: t('settings.dataDirRestartConfirm'),
        onOk: resolve,
        onCancel: reject,
      });
    });
  };

  const savingRef = useRef(false);

  const handleAutoBackupChange = useCallback(
    (checked: boolean) => {
      setAutoBackup(checked);
      void configService.set('system.autoBackup', checked);
      configService.setLocal('system.autoBackup', checked);
      if (isDesktop) {
        void ipcBridge.application.setAutoBackup
          .invoke({ enabled: checked, interval: autoBackupInterval })
          .catch(() => {});
      }
    },
    [autoBackupInterval, isDesktop]
  );

  const handleAutoBackupIntervalChange = useCallback(
    (val: number) => {
      setAutoBackupInterval(val);
      void configService.set('system.autoBackupInterval', val);
      configService.setLocal('system.autoBackupInterval', val);
      if (isDesktop) {
        void ipcBridge.application.setAutoBackup.invoke({ enabled: autoBackup, interval: val }).catch(() => {});
      }
    },
    [autoBackup, isDesktop]
  );

  const handleBackupDirChange = useCallback((newDir: string) => {
    setBackupDir(newDir);
    void configService.set('system.backupDir', newDir);
    configService.setLocal('system.backupDir', newDir);
  }, []);

  const handleBackupData = useCallback(async () => {
    let target = form.getFieldValue('backupDir') || backupDir || configService.get('system.backupDir');
    if (!target) {
      try {
        const data = await ipcBridge.dialog.showOpen.invoke({
          properties: ['openDirectory', 'createDirectory'],
        });
        if (!data?.[0]) return;
        target = data[0];
        form.setFieldValue('backupDir', target);
        handleBackupDirChange(target);
      } catch (err) {
        console.error('Backup folder picker error:', err);
        return;
      }
    }

    setBackingUp(true);
    try {
      const res = await ipcBridge.application.backupData.invoke({ targetDir: target });
      if (res.success) {
        const now = Date.now();
        setLastBackupTime(now);
        void configService.set('system.lastBackupTime', now);
        Message.success(t('settings.backupSuccess', { path: res.backupPath || target }));
      } else {
        Message.error(res.msg ? `${t('settings.backupFailed')}: ${res.msg}` : t('settings.backupFailed'));
      }
    } catch (err) {
      console.error('Backup error:', err);
      Message.error(t('settings.backupFailed'));
    } finally {
      setBackingUp(false);
    }
  }, [backupDir, form, handleBackupDirChange, t]);

  const handleRestoreData = useCallback(async () => {
    try {
      const defaultDir = form.getFieldValue('backupDir') || backupDir;
      const data = await ipcBridge.dialog.showOpen.invoke({
        defaultPath: defaultDir || undefined,
        properties: ['openDirectory'],
      });
      if (!data?.[0]) return;
      const chosenBackup = data[0];

      modal.confirm({
        title: t('settings.restoreConfirm'),
        content: t('settings.restoreConfirmDesc'),
        onOk: async () => {
          setRestoring(true);
          try {
            const res = await ipcBridge.application.restoreData.invoke({ backupPath: chosenBackup });
            if (res.success) {
              Message.success(t('settings.restoreSuccess', { path: res.restoredPath || chosenBackup }));
              const restartResult = await ipcBridge.application.restart.invoke();
              notifyManualRestartRequired(restartResult, t);
            } else {
              Message.error(t('settings.restoreFailed', { error: res.msg || 'Unknown error' }));
            }
          } catch (err) {
            Message.error(t('settings.restoreFailed', { error: String(err) }));
          } finally {
            setRestoring(false);
          }
        },
      });
    } catch (err) {
      console.error('Restore dialog error:', err);
    }
  }, [backupDir, form, modal, t]);

  const handleValuesChange = useCallback(
    async (_changedValue: unknown, allValues: Record<string, string>) => {
      if (initializingRef.current || savingRef.current || !systemInfo) return;
      const { dataDir, workDir, logDir, backupDir: newBackupDir } = allValues;
      if (newBackupDir !== undefined && newBackupDir !== backupDir) {
        handleBackupDirChange(newBackupDir);
      }

      const currentEffectiveDir = systemInfo.dataDir || systemInfo.workDir;
      const dataDirChanged = dataDir !== undefined && dataDir !== currentEffectiveDir;
      const legacyDirsChanged =
        (workDir !== undefined && workDir !== systemInfo.workDir) ||
        (logDir !== undefined && logDir !== systemInfo.logDir);

      const needsRestart = dataDirChanged || legacyDirsChanged;
      if (!needsRestart) return;

      savingRef.current = true;
      setError(null);
      try {
        await saveDirConfigValidate({ dataDir, workDir, logDir });
        await ipcBridge.application.updateSystemInfo.invoke({
          dataDir: dataDir || currentEffectiveDir,
          cacheDir: systemInfo.cacheDir,
          workDir: workDir || systemInfo.workDir,
          logDir: logDir || systemInfo.logDir,
        });
        const restartResult = await ipcBridge.application.restart.invoke();
        notifyManualRestartRequired(restartResult, t);
      } catch (caughtError: unknown) {
        form.setFieldsValue({
          dataDir: currentEffectiveDir,
          workDir: systemInfo.workDir,
          logDir: systemInfo.logDir,
        });
        if (caughtError) {
          setError(caughtError instanceof Error ? caughtError.message : String(caughtError));
        }
      } finally {
        savingRef.current = false;
      }
    },
    [backupDir, form, handleBackupDirChange, saveDirConfigValidate, systemInfo, t]
  );

  const handleHandbookDirChange = useCallback(
    async (newDir: string) => {
      if (!newDir) return;
      try {
        await memberHandbook.setHandbookDir(newDir);
        setHandbookDir(newDir);
        Message.success(t('settings.memberHandbookDirSaved', { defaultValue: 'Member handbooks directory updated' }));
      } catch (err) {
        Message.error(
          t('settings.memberHandbookDirFailed', { defaultValue: 'Failed to update handbook directory: ' }) + String(err)
        );
      }
    },
    [t]
  );

  const handleOpenHandbookFolder = useCallback(async () => {
    try {
      await memberHandbook.openFolder();
    } catch {
      Message.error(t('settings.memberHandbookOpenFailed', { defaultValue: 'Failed to open handbooks folder' }));
    }
  }, [t]);

  const handleCopyHandbookPath = useCallback(async () => {
    try {
      const dir = handbookDir || (await memberHandbook.getHandbookDir());
      if (dir) {
        await navigator.clipboard.writeText(dir);
        Message.success(t('settings.memberHandbookPathCopied', { defaultValue: 'Path copied to clipboard' }));
      }
    } catch {
      Message.error(t('settings.memberHandbookCopyFailed', { defaultValue: 'Failed to copy path' }));
    }
  }, [handbookDir, t]);

  const handleBackfillHandbooks = useCallback(async () => {
    setBackfillingHandbooks(true);
    try {
      const summary = await backfillMissingHandbooks();
      if (summary.createdCount === 0 && summary.skippedCount === 0) {
        Message.info(t('settings.memberHandbookBackfillNone', { defaultValue: 'No members found to backfill' }));
      } else {
        Message.success(
          t('settings.memberHandbookBackfillSuccess', {
            defaultValue: `Backfill completed: ${summary.createdCount} created, ${summary.skippedCount} already existed`,
            created: summary.createdCount,
            skipped: summary.skippedCount,
          })
        );
      }
    } catch (err) {
      Message.error(t('settings.memberHandbookBackfillFailed', { defaultValue: 'Backfill failed: ' }) + String(err));
    } finally {
      setBackfillingHandbooks(false);
    }
  }, [t]);

  const handleKnowledgeRepoDirChange = useCallback(
    async (newDir: string) => {
      try {
        const updatedDir = await knowledgeRepo.setCacheDir(newDir);
        setKnowledgeRepoDir(updatedDir);
        form.setFieldValue('knowledgeRepoDir', updatedDir);
        const syncInfo = await knowledgeRepo.isCloudSyncPath(updatedDir);
        setKnowledgeRepoCloudSync(syncInfo);
        Message.success(
          t('settings.knowledgeRepoCacheDirSaved', { defaultValue: 'Knowledge repos cache directory updated' })
        );
      } catch (err) {
        Message.error(
          t('settings.knowledgeRepoCacheDirFailed', { defaultValue: 'Failed to update cache directory: ' }) +
            String(err)
        );
      }
    },
    [form, t]
  );

  const handleOpenKnowledgeRepoFolder = useCallback(async () => {
    try {
      await knowledgeRepo.openFolder();
    } catch {
      Message.error(t('settings.openFolderFailed', { defaultValue: 'Failed to open folder' }));
    }
  }, [t]);

  const handleCopyKnowledgeRepoPath = useCallback(async () => {
    try {
      const dir = knowledgeRepoDir || (await knowledgeRepo.getCacheDir());
      if (dir) {
        await navigator.clipboard.writeText(dir);
        Message.success(t('settings.knowledgeRepoPathCopied', { defaultValue: 'Path copied to clipboard' }));
      }
    } catch {
      Message.error(t('settings.knowledgeRepoCopyFailed', { defaultValue: 'Failed to copy path' }));
    }
  }, [knowledgeRepoDir, t]);

  return (
    <div className='flex flex-col h-full w-full'>
      {modalContextHolder}

      <AionScrollArea className='flex-1 min-h-0 pb-16px' disableOverflow={isPageMode}>
        <div className={isPageMode ? 'grid grid-cols-1 xl:grid-cols-2 gap-16px items-start' : 'space-y-16px'}>
          <div className='space-y-16px'>
            {isDesktop && <CompanionAppsSection />}
            <div className='px-[12px] md:px-[24px] py-16px bg-2 rd-16px space-y-12px'>
              <div className='w-full flex flex-col divide-y divide-border-2'>
                {preferenceItems.map((item) => (
                  <PreferenceRow key={item.key} label={item.label} description={item.description}>
                    {item.component}
                  </PreferenceRow>
                ))}
              </div>
              {/* Notification settings with collapsible sub-options */}
              <Collapse
                bordered={false}
                activeKey={notificationEnabled ? ['notification'] : []}
                onChange={(_, keys) => {
                  const shouldExpand = (keys as string[]).includes('notification');
                  if (shouldExpand && !notificationEnabled) {
                    handleNotificationEnabledChange(true);
                  } else if (!shouldExpand && notificationEnabled) {
                    handleNotificationEnabledChange(false);
                  }
                }}
                className='[&_.arco-collapse-item]:!border-none [&_.arco-collapse-item-header]:!px-0 [&_.arco-collapse-item-header-title]:!flex-1 [&_.arco-collapse-item-content-box]:!px-0 [&_.arco-collapse-item-content-box]:!pb-0'
              >
                <Collapse.Item
                  name='notification'
                  showExpandIcon={false}
                  header={
                    <div className='flex flex-1 items-center justify-between w-full'>
                      <span className='text-14px text-2 ms-12px'>{t('settings.notification')}</span>
                      <Switch
                        checked={notificationEnabled}
                        onClick={(e) => e.stopPropagation()}
                        onChange={handleNotificationEnabledChange}
                      />
                    </div>
                  }
                >
                  {isDesktop ? (
                    <div className='ps-12px'>
                      <PreferenceRow label={t('settings.cronNotificationEnabled')}>
                        <Switch
                          checked={cronNotificationEnabled}
                          disabled={!notificationEnabled}
                          onChange={handleCronNotificationEnabledChange}
                        />
                      </PreferenceRow>
                    </div>
                  ) : (
                    <BrowserNotificationGrant />
                  )}
                </Collapse.Item>
              </Collapse>
            </div>

            {/* In-app browser: sign-in state and cache */}
            <BrowserDataSection />

            <div className='px-[12px] md:px-[24px] py-8px bg-2 rd-16px'>
              <PreferenceRow
                label={t('settings.orgChatRetention')}
                description={t('settings.orgChatRetentionDescription')}
              >
                <div className='flex items-center gap-2'>
                  <InputNumber
                    aria-label={t('settings.orgChatRetention')}
                    min={0}
                    precision={0}
                    value={retentionDays}
                    onChange={setRetentionDays}
                  />
                  <Button
                    disabled={
                      retentionDays === undefined ||
                      !Number.isSafeInteger(retentionDays) ||
                      retentionDays < 0 ||
                      retentionDays === savedRetentionDays
                    }
                    onClick={() => {
                      if (retentionDays === undefined) return;
                      try {
                        setOrgChatRetentionDays(retentionDays);
                        setSavedRetentionDays(retentionDays);
                      } catch {
                        Message.error(t('common.saveFailed'));
                      }
                    }}
                  >
                    {t('common.save')}
                  </Button>
                </div>
              </PreferenceRow>
            </div>
          </div>

          <div className='space-y-16px'>
            <div className='px-[12px] md:px-[24px] py-16px bg-2 rd-16px'>
              <Form form={form} layout='vertical' className='space-y-16px' onValuesChange={handleValuesChange}>
                <DirInputItem
                  label={t('settings.dataDir')}
                  field='dataDir'
                  extra={
                    <div className='flex flex-wrap items-center justify-between gap-8px mt-6px text-12px text-t-secondary'>
                      <span>{t('settings.dataDirDesc')}</span>
                      <div className='flex items-center gap-8px'>
                        {isDesktop &&
                          Boolean(form.getFieldValue('dataDir') || systemInfo?.dataDir || systemInfo?.workDir) && (
                            <Button
                              size='mini'
                              type='secondary'
                              onClick={() => {
                                const dir = form.getFieldValue('dataDir') || systemInfo?.dataDir || systemInfo?.workDir;
                                if (dir) void ipcBridge.shell.showItemInFolder.invoke(dir);
                              }}
                            >
                              {t('settings.openFolder', { defaultValue: 'Open folder' })}
                            </Button>
                          )}
                      </div>
                    </div>
                  }
                />
                <DirInputItem
                  label={t('settings.backupDir')}
                  field='backupDir'
                  onCustomChange={handleBackupDirChange}
                  extra={
                    <div className='flex flex-wrap items-center justify-between gap-8px mt-6px text-12px text-t-secondary'>
                      <span>
                        {t('settings.backupDirDesc')}
                        {lastBackupTime
                          ? ` · ${t('settings.lastBackupAt', { time: new Date(lastBackupTime).toLocaleString() })}`
                          : ` · ${t('settings.neverBackedUp')}`}
                      </span>
                      <div className='flex flex-wrap items-center gap-8px'>
                        {isDesktop && Boolean(form.getFieldValue('backupDir') || backupDir) && (
                          <Button
                            size='mini'
                            type='secondary'
                            onClick={() => {
                              const dir = form.getFieldValue('backupDir') || backupDir;
                              if (dir) void ipcBridge.shell.showItemInFolder.invoke(dir);
                            }}
                          >
                            {t('settings.openBackupDir')}
                          </Button>
                        )}
                        {isDesktop && (
                          <Button
                            size='mini'
                            type='secondary'
                            loading={restoring}
                            onClick={() => void handleRestoreData()}
                          >
                            {restoring ? t('settings.restoring') : t('settings.restoreFromBackup')}
                          </Button>
                        )}
                        {isDesktop && (
                          <Button
                            size='mini'
                            type='primary'
                            loading={backingUp}
                            onClick={() => void handleBackupData()}
                          >
                            {backingUp ? t('settings.backingUp') : t('settings.backupNow')}
                          </Button>
                        )}
                      </div>
                    </div>
                  }
                />
                <DirInputItem
                  label={t('settings.memberHandbookDir', { defaultValue: 'Member Handbooks Directory' })}
                  field='handbookDir'
                  onCustomChange={handleHandbookDirChange}
                  extra={
                    <div className='flex flex-wrap items-center justify-between gap-8px mt-6px text-12px text-t-secondary'>
                      <span>
                        {t('settings.memberHandbookDirDesc', {
                          defaultValue:
                            'Storage folder for employee handbooks (<userData>/member-handbooks by default)',
                        })}
                      </span>
                      <div className='flex flex-wrap items-center gap-8px'>
                        {isDesktop && (
                          <>
                            <Button size='mini' type='secondary' onClick={() => void handleOpenHandbookFolder()}>
                              {t('settings.openFolder', { defaultValue: 'Open folder' })}
                            </Button>
                            <Button size='mini' type='secondary' onClick={() => void handleCopyHandbookPath()}>
                              {t('settings.copyPath', { defaultValue: 'Copy path' })}
                            </Button>
                            <Button
                              size='mini'
                              type='primary'
                              loading={backfillingHandbooks}
                              onClick={() => void handleBackfillHandbooks()}
                            >
                              {t('settings.backfillHandbooks', { defaultValue: 'Create missing handbooks' })}
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  }
                />
                <DirInputItem
                  label={t('settings.knowledgeRepoCacheDir', { defaultValue: 'Knowledge Repos Cache Directory' })}
                  field='knowledgeRepoDir'
                  onCustomChange={handleKnowledgeRepoDirChange}
                  extra={
                    <div className='flex flex-col gap-8px mt-6px text-12px text-t-secondary'>
                      <div className='flex flex-wrap items-center justify-between gap-8px'>
                        <span>
                          {t('settings.knowledgeRepoCacheDirDesc', {
                            defaultValue:
                              'Local cache folder for cloned knowledge repositories (<dataDir>/knowledge-repos by default)',
                          })}
                        </span>
                        <div className='flex items-center gap-8px'>
                          {isDesktop && (
                            <>
                              <Button size='mini' type='secondary' onClick={() => void handleOpenKnowledgeRepoFolder()}>
                                {t('settings.openFolder', { defaultValue: 'Open folder' })}
                              </Button>
                              <Button size='mini' type='secondary' onClick={() => void handleCopyKnowledgeRepoPath()}>
                                {t('settings.copyPath', { defaultValue: 'Copy path' })}
                              </Button>
                            </>
                          )}
                        </div>
                      </div>
                      {knowledgeRepoCloudSync?.isCloudSync && (
                        <Alert
                          type='warning'
                          content={t('settings.knowledgeRepoCloudSyncWarning', {
                            defaultValue:
                              'Warning: This path is inside a cloud-synced directory ({{folder}}). File locks and sync conflicts may cause clone or update failures.',
                            folder: knowledgeRepoCloudSync.folderName || 'Cloud Storage',
                          })}
                        />
                      )}
                    </div>
                  }
                />
                {error && (
                  <Alert
                    className='mt-16px'
                    type='error'
                    content={
                      <span>
                        {typeof error === 'string' ? error : JSON.stringify(error)}
                        <FeedbackButton module='system-settings' className='ms-6px' />
                      </span>
                    }
                  />
                )}
              </Form>
            </div>

            {/* Voice input (speech-to-text) settings */}
            <VoiceInputSection />

            {/* Developer settings: DevTools + CDP (only visible in dev mode) */}
            <DevSettings />
          </div>
        </div>
      </AionScrollArea>
    </div>
  );
};

export default SystemModalContent;
