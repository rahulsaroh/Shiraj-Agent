/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Button, Checkbox, Input, InputNumber, Message, Radio, Tag } from '@arco-design/web-react';
import { ArrowLeft, ArrowRight, CheckOne, FolderOpen, Iphone, PauseOne } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import {
  ALL_ONBOARDING_PILLARS,
  type EcoCompanionDevice,
  type OnboardingLiveConnections,
  type OnboardingPillar,
  type OnboardingState,
  type OnboardingStepDescriptor,
  type OnboardingStepId,
  type OnboardingThemePreference,
  type UserPersonalizationProfile,
} from '@/common/ecosystem';
import { SYSTEM_THEME_ID } from '@/common/theme/constants';
import { useOptionalThemeContext } from '@/renderer/hooks/context/ThemeContext';
import { addRecentWorkspace } from '@/renderer/components/workspace/recentWorkspaces';
import { useOrgStore } from '@/renderer/pages/organization/store/useOrgStore';
import { DeviceQrPairingModal } from '@/renderer/pages/organization/ecosystem/connectors/DeviceQrPairingModal';
import { OnboardingAccountActions } from './OnboardingAccountActions';
import styles from './OnboardingChat.module.css';

export type OnboardingStepComposerProps = {
  step: OnboardingStepDescriptor;
  state: OnboardingState;
  liveConnections: OnboardingLiveConnections;
  saving: boolean;
  canGoBack: boolean;
  onCompleteStep: (
    stepId: OnboardingStepId,
    params?: {
      profile?: Partial<UserPersonalizationProfile>;
      selectedPillars?: OnboardingPillar[];
      summaryText?: string;
      finishAll?: boolean;
    }
  ) => Promise<void>;
  onSkipStep: (stepId: OnboardingStepId) => Promise<void>;
  onGoBack: () => Promise<void>;
  onPauseAndExplore: () => Promise<void>;
  onRefreshSnapshot: () => Promise<unknown>;
};

const ACCOUNT_STEPS: ReadonlySet<OnboardingStepId> = new Set([
  'model_provider',
  'mcp_servers',
  'google_workspace',
  'github_account',
  'youtube_account',
  'social_accounts',
]);

export const OnboardingStepComposer: React.FC<OnboardingStepComposerProps> = ({
  step,
  state,
  liveConnections,
  saving,
  canGoBack,
  onCompleteStep,
  onSkipStep,
  onGoBack,
  onPauseAndExplore,
  onRefreshSnapshot,
}) => {
  const { t } = useTranslation();
  const [messageApi, messageContextHolder] = Message.useMessage();
  const themeContext = useOptionalThemeContext();
  const { hierarchy, updateRootCeo } = useOrgStore();

  // Step 1: profile_identity
  const [displayName, setDisplayName] = useState(state.profile.displayName);
  const [roleFocus, setRoleFocus] = useState(state.profile.roleFocus);

  // Step 2: profile_rhythm
  const [timezone, setTimezone] = useState(state.profile.timezone);
  const [morningBriefingHour, setMorningBriefingHour] = useState(state.profile.morningBriefingHour);
  const [sleepStartHour, setSleepStartHour] = useState(state.profile.sleepStartHour);
  const [sleepEndHour, setSleepEndHour] = useState(state.profile.sleepEndHour);
  const [overnightBudgetUsd, setOvernightBudgetUsd] = useState(state.profile.overnightBudgetUsd);

  // Step 3: master_workspace
  const [masterFolder, setMasterFolder] = useState(
    hierarchy.rootCeo.workspacePath || liveConnections.masterRootPath || ''
  );
  const [browsingFolder, setBrowsingFolder] = useState(false);

  // Step 4: appearance_pillars
  const [themePref, setThemePref] = useState<OnboardingThemePreference>(state.profile.theme);
  const [pillars, setPillars] = useState<OnboardingPillar[]>(state.selectedPillars);

  // Steps 5-10: latest safe redacted summary from inline account action
  const [accountActionSummary, setAccountActionSummary] = useState<string | null>(null);

  // Step 11: companion QR modal
  const [qrVisible, setQrVisible] = useState(false);
  const [companionDevices, setCompanionDevices] = useState<EcoCompanionDevice[]>([]);

  useEffect(() => {
    setDisplayName(state.profile.displayName);
    setRoleFocus(state.profile.roleFocus);
    setTimezone(state.profile.timezone);
    setMorningBriefingHour(state.profile.morningBriefingHour);
    setSleepStartHour(state.profile.sleepStartHour);
    setSleepEndHour(state.profile.sleepEndHour);
    setOvernightBudgetUsd(state.profile.overnightBudgetUsd);
    setThemePref(state.profile.theme);
    setPillars(state.selectedPillars);
  }, [state.profile, state.selectedPillars]);

  useEffect(() => {
    const resolvedRoot = hierarchy.rootCeo.workspacePath || liveConnections.masterRootPath || '';
    if (resolvedRoot) setMasterFolder(resolvedRoot);
  }, [hierarchy.rootCeo.workspacePath, liveConnections.masterRootPath]);

  useEffect(() => {
    setAccountActionSummary(null);
  }, [step.id]);

  useEffect(() => {
    if (step.id !== 'companion_summary') return;
    let active = true;
    void ipcBridge.ecosystem
      .listCompanionDevices()
      .then((res) => {
        if (active && res.success && Array.isArray(res.data)) {
          setCompanionDevices(res.data);
        }
      })
      .catch((): void => undefined);
    return () => {
      active = false;
    };
  }, [step.id, qrVisible]);

  const applyThemeChoice = async (choice: OnboardingThemePreference) => {
    setThemePref(choice);
    if (!themeContext) return;
    if (choice === 'system') {
      await themeContext.selectTheme(SYSTEM_THEME_ID);
    } else {
      await themeContext.setTheme(choice);
    }
  };

  const handlePickMasterFolder = async () => {
    setBrowsingFolder(true);
    try {
      const res = await ipcBridge.org.pickMasterRoot(masterFolder || undefined);
      if (res.cancelled) return;
      if (!res.success || !res.masterRoot) {
        messageApi.error?.(res.error || t('common.orgStates.errorDescription'));
        return;
      }
      setMasterFolder(res.masterRoot);
      updateRootCeo({ workspacePath: res.masterRoot });
      addRecentWorkspace(res.masterRoot);
      await onRefreshSnapshot();
    } catch (err) {
      messageApi.error?.(err instanceof Error ? err.message : t('common.orgStates.errorDescription'));
    } finally {
      setBrowsingFolder(false);
    }
  };

  const pillarLabel = (pillar: OnboardingPillar): string => {
    switch (pillar) {
      case 'apps_dev':
        return t('common.onboarding.steps.appearance_pillars.pillarApps');
      case 'youtube_social':
        return t('common.onboarding.steps.appearance_pillars.pillarSocial');
      case 'freelance':
        return t('common.onboarding.steps.appearance_pillars.pillarFreelance');
      case 'life_health':
        return t('common.onboarding.steps.appearance_pillars.pillarLife');
    }
  };

  const handlePrimaryContinue = async () => {
    switch (step.id) {
      case 'profile_identity': {
        const cleanName = displayName.trim();
        const cleanRole = roleFocus.trim();
        const summary = [cleanName, cleanRole].filter(Boolean).join(' · ') || t('common.onboarding.configured');
        await onCompleteStep('profile_identity', {
          profile: { displayName: cleanName, roleFocus: cleanRole },
          summaryText: summary,
        });
        return;
      }
      case 'profile_rhythm': {
        const cleanTz = timezone.trim() || state.profile.timezone;
        const summary = `${cleanTz} · ${String(morningBriefingHour).padStart(2, '0')}:00 · ${String(sleepStartHour).padStart(2, '0')}:00–${String(sleepEndHour).padStart(2, '0')}:00 · $${overnightBudgetUsd}/night`;
        await onCompleteStep('profile_rhythm', {
          profile: {
            timezone: cleanTz,
            morningBriefingHour,
            sleepStartHour,
            sleepEndHour,
            overnightBudgetUsd,
          },
          summaryText: summary,
        });
        return;
      }
      case 'master_workspace': {
        const summary = masterFolder
          ? t('common.onboarding.steps.master_workspace.selectedHint', { path: masterFolder })
          : t('common.onboarding.configured');
        await onCompleteStep('master_workspace', { summaryText: summary });
        return;
      }
      case 'appearance_pillars': {
        await applyThemeChoice(themePref);
        const selectedLabels = pillars.map(pillarLabel).join(', ');
        const summary = `${t(`common.onboarding.theme.${themePref}`)}${selectedLabels ? ` · ${selectedLabels}` : ''}`;
        await onCompleteStep('appearance_pillars', {
          profile: { theme: themePref },
          selectedPillars: pillars,
          summaryText: summary,
        });
        return;
      }
      case 'companion_summary': {
        await onCompleteStep('companion_summary', {
          summaryText: t('common.onboarding.steps.companion_summary.completedBubble'),
          finishAll: true,
        });
        return;
      }
      default: {
        await onCompleteStep(step.id, {
          summaryText:
            accountActionSummary ??
            `${t(`common.onboarding.steps.${step.id}.title`)} · ${t('common.onboarding.configured')}`,
        });
      }
    }
  };

  const renderStepInputs = () => {
    if (ACCOUNT_STEPS.has(step.id)) {
      return (
        <OnboardingAccountActions
          stepId={step.id}
          liveConnections={liveConnections}
          onConnectedSummary={(summary) => setAccountActionSummary(summary)}
          onRefreshSnapshot={onRefreshSnapshot}
        />
      );
    }

    switch (step.id) {
      case 'profile_identity': {
        const focusChips = [
          t('common.onboarding.steps.profile_identity.chipBuilder'),
          t('common.onboarding.steps.profile_identity.chipCreator'),
          t('common.onboarding.steps.profile_identity.chipFreelancer'),
          t('common.onboarding.steps.profile_identity.chipExecutive'),
        ];
        return (
          <div className='flex flex-col gap-10px'>
            <div className={styles.formGrid}>
              <div className='flex flex-col gap-4px'>
                <span className='text-12px font-medium text-t-primary'>
                  {t('common.onboarding.steps.profile_identity.nameLabel')}
                </span>
                <Input
                  value={displayName}
                  onChange={setDisplayName}
                  placeholder={t('common.onboarding.steps.profile_identity.namePlaceholder')}
                  aria-label={t('common.onboarding.steps.profile_identity.nameLabel')}
                />
              </div>
              <div className='flex flex-col gap-4px'>
                <span className='text-12px font-medium text-t-primary'>
                  {t('common.onboarding.steps.profile_identity.roleLabel')}
                </span>
                <Input
                  value={roleFocus}
                  onChange={setRoleFocus}
                  placeholder={t('common.onboarding.steps.profile_identity.rolePlaceholder')}
                  aria-label={t('common.onboarding.steps.profile_identity.roleLabel')}
                />
              </div>
            </div>
            <div className='flex flex-wrap gap-6px'>
              {focusChips.map((chip) => (
                <Button
                  key={chip}
                  size='mini'
                  type={roleFocus === chip ? 'primary' : 'secondary'}
                  onClick={() => setRoleFocus(chip)}
                >
                  {chip}
                </Button>
              ))}
            </div>
          </div>
        );
      }

      case 'profile_rhythm':
        return (
          <div className={styles.formGrid}>
            <div className='flex flex-col gap-4px'>
              <span className='text-12px font-medium text-t-primary'>
                {t('common.onboarding.steps.profile_rhythm.timezoneLabel')}
              </span>
              <Input
                size='small'
                value={timezone}
                onChange={setTimezone}
                aria-label={t('common.onboarding.steps.profile_rhythm.timezoneLabel')}
              />
            </div>
            <div className='flex flex-col gap-4px'>
              <span className='text-12px font-medium text-t-primary'>
                {t('common.onboarding.steps.profile_rhythm.briefingHourLabel')}
              </span>
              <InputNumber
                size='small'
                min={0}
                max={23}
                value={morningBriefingHour}
                onChange={(val) => setMorningBriefingHour(typeof val === 'number' ? val : 8)}
              />
            </div>
            <div className='flex flex-col gap-4px'>
              <span className='text-12px font-medium text-t-primary'>
                {t('common.onboarding.steps.profile_rhythm.sleepStartLabel')}
              </span>
              <InputNumber
                size='small'
                min={0}
                max={23}
                value={sleepStartHour}
                onChange={(val) => setSleepStartHour(typeof val === 'number' ? val : 23)}
              />
            </div>
            <div className='flex flex-col gap-4px'>
              <span className='text-12px font-medium text-t-primary'>
                {t('common.onboarding.steps.profile_rhythm.sleepEndLabel')}
              </span>
              <InputNumber
                size='small'
                min={0}
                max={23}
                value={sleepEndHour}
                onChange={(val) => setSleepEndHour(typeof val === 'number' ? val : 7)}
              />
            </div>
            <div className='flex flex-col gap-4px'>
              <span className='text-12px font-medium text-t-primary'>
                {t('common.onboarding.steps.profile_rhythm.budgetLabel')}
              </span>
              <InputNumber
                size='small'
                min={0}
                max={200}
                step={1}
                prefix='$'
                value={overnightBudgetUsd}
                onChange={(val) => setOvernightBudgetUsd(typeof val === 'number' ? val : 5)}
              />
            </div>
          </div>
        );

      case 'master_workspace':
        return (
          <div className='flex flex-col gap-10px'>
            <div className='flex items-center gap-8px flex-wrap'>
              <Input
                value={masterFolder}
                readOnly
                placeholder={t('common.onboarding.masterFolder.pathPlaceholder')}
                className='flex-1 min-w-200px'
                aria-label={t('common.onboarding.masterFolder.title')}
              />
              <Button
                type='primary'
                icon={<FolderOpen size={14} />}
                loading={browsingFolder}
                onClick={() => void handlePickMasterFolder()}
              >
                {masterFolder
                  ? t('common.onboarding.steps.master_workspace.changeFolder')
                  : t('common.onboarding.masterFolder.browse')}
              </Button>
            </div>
            {masterFolder && (
              <Tag size='small' color='green' className='self-start'>
                <span className='inline-flex items-center gap-4px'>
                  <CheckOne size={12} />
                  {t('common.onboarding.steps.master_workspace.selectedHint', { path: masterFolder })}
                </span>
              </Tag>
            )}
          </div>
        );

      case 'appearance_pillars':
        return (
          <div className='flex flex-col gap-12px'>
            <div className='flex flex-col gap-6px'>
              <span className='text-12px font-medium text-t-primary'>{t('common.onboarding.theme.title')}</span>
              <Radio.Group
                type='button'
                size='small'
                value={themePref}
                onChange={(val) => void applyThemeChoice(val as OnboardingThemePreference)}
              >
                <Radio value='light'>{t('common.onboarding.theme.light')}</Radio>
                <Radio value='dark'>{t('common.onboarding.theme.dark')}</Radio>
                <Radio value='system'>{t('common.onboarding.theme.system')}</Radio>
              </Radio.Group>
            </div>

            <div className='flex flex-col gap-6px'>
              <span className='text-12px font-medium text-t-primary'>
                {t('common.onboarding.steps.appearance_pillars.pillarsLabel')}
              </span>
              <div className={styles.cardChoiceGrid}>
                {ALL_ONBOARDING_PILLARS.map((pillar) => {
                  const selected = pillars.includes(pillar);
                  const toggle = () => {
                    setPillars((prev) =>
                      prev.includes(pillar) ? prev.filter((item) => item !== pillar) : [...prev, pillar]
                    );
                  };
                  return (
                    <div
                      key={pillar}
                      className={`${styles.choiceCard} ${selected ? styles.choiceCardSelected : ''}`}
                      onClick={toggle}
                    >
                      <Checkbox checked={selected} onClick={(e) => e.stopPropagation()} onChange={toggle}>
                        <span className='text-12px font-semibold text-t-primary'>{pillarLabel(pillar)}</span>
                      </Checkbox>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        );

      case 'companion_summary':
        return (
          <div className='flex flex-col gap-12px'>
            <div className={styles.summaryGrid}>
              <div className={styles.summaryTile}>
                <span className='text-11px text-t-tertiary'>{t('common.onboarding.readyMasterFolder')}</span>
                <span className='text-13px font-semibold text-t-primary truncate'>
                  {masterFolder || t('common.onboarding.notConfigured')}
                </span>
              </div>
              <div className={styles.summaryTile}>
                <span className='text-11px text-t-tertiary'>{t('common.onboarding.readyCredentials')}</span>
                <span className='text-13px font-semibold text-t-primary'>{liveConnections.credentialCount}</span>
              </div>
              <div className={styles.summaryTile}>
                <span className='text-11px text-t-tertiary'>{t('common.onboarding.readyChannels')}</span>
                <span className='text-13px font-semibold text-t-primary'>{liveConnections.socialChannelsCount}</span>
              </div>
              <div className={styles.summaryTile}>
                <span className='text-11px text-t-tertiary'>{t('common.onboarding.readyDevices')}</span>
                <span className='text-13px font-semibold text-t-primary'>
                  {Math.max(liveConnections.companionDevicesCount, companionDevices.length)}
                </span>
              </div>
            </div>

            <div>
              <Button size='small' type='outline' icon={<Iphone size={14} />} onClick={() => setQrVisible(true)}>
                {t('common.onboarding.steps.companion_summary.pairQrButton')}
              </Button>
            </div>

            <DeviceQrPairingModal
              visible={qrVisible}
              onClose={() => setQrVisible(false)}
              devices={companionDevices}
              onDevicesChanged={() => {
                void onRefreshSnapshot();
              }}
            />
          </div>
        );
    }
  };

  const isSummary = step.id === 'companion_summary';

  return (
    <div className={styles.composerDock} data-testid='onboarding-step-composer'>
      {messageContextHolder}
      {renderStepInputs()}

      <div className={styles.composerFooter}>
        <div className='flex items-center gap-8px flex-wrap'>
          <Button
            size='small'
            type='secondary'
            icon={<ArrowLeft size={13} />}
            disabled={!canGoBack || saving}
            onClick={() => void onGoBack()}
          >
            {t('common.onboarding.back')}
          </Button>
          {step.skippable && (
            <Button size='small' type='text' disabled={saving} onClick={() => void onSkipStep(step.id)}>
              {t('common.onboarding.skipStep')}
            </Button>
          )}
        </div>

        <div className='flex items-center gap-8px flex-wrap'>
          <Button
            size='small'
            type='outline'
            icon={<PauseOne size={13} />}
            disabled={saving}
            onClick={() => void onPauseAndExplore()}
          >
            {t('common.onboarding.pauseAndExplore')}
          </Button>
          <Button
            size='small'
            type='primary'
            loading={saving}
            icon={isSummary ? <CheckOne size={13} /> : <ArrowRight size={13} />}
            onClick={() => void handlePrimaryContinue()}
          >
            {isSummary ? t('common.onboarding.enterOs') : t('common.onboarding.next')}
          </Button>
        </div>
      </div>
    </div>
  );
};
