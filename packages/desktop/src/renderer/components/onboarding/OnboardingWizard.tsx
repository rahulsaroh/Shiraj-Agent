/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Checkbox, Input, Message, Modal, Radio } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { FolderOpen } from '@icon-park/react';
import { ipcBridge } from '@/common';
import { webui } from '@/common/adapter/ipcBridge';
import { SYSTEM_THEME_ID } from '@/common/theme/constants';
import { useOptionalThemeContext } from '@/renderer/hooks/context/ThemeContext';
import { useOrgStore } from '@/renderer/pages/organization/store/useOrgStore';
import { addRecentWorkspace } from '@/renderer/components/workspace/recentWorkspaces';

export const ONBOARDING_COMPLETED_KEY = 'shiraj-onboarding-completed';
export const OPEN_ONBOARDING_EVENT = 'open-onboarding-wizard';

export type OnboardingRecord = {
  completedAt: string;
  skippedSteps: string[];
  theme: 'light' | 'dark' | 'system';
  defaultAgent: string | null;
  masterFolder: string | null;
  providerKeyProvided: boolean;
  webuiPasswordSet: boolean;
  ceoProposal: boolean;
};

export function hasCompletedOnboarding(): boolean {
  try {
    return Boolean(localStorage.getItem(ONBOARDING_COMPLETED_KEY));
  } catch {
    return true;
  }
}

const STEP_IDS = ['provider', 'agent', 'theme', 'webui', 'masterFolder', 'ceo'] as const;
type StepId = (typeof STEP_IDS)[number];

const STEP_TITLE_KEY: Record<StepId, string> = {
  provider: 'common.onboarding.provider.title',
  agent: 'common.onboarding.agent.title',
  theme: 'common.onboarding.theme.title',
  webui: 'common.onboarding.webui.title',
  masterFolder: 'common.onboarding.masterFolder.title',
  ceo: 'common.onboarding.ceo.title',
};

export const OnboardingWizard: React.FC = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const themeContext = useOptionalThemeContext();
  const { updateRootCeo } = useOrgStore();
  const [visible, setVisible] = useState(() => !hasCompletedOnboarding());
  const [stepIndex, setStepIndex] = useState(0);
  const [apiKey, setApiKey] = useState('');
  const [providerKeyProvided, setProviderKeyProvided] = useState(false);
  const [agentName, setAgentName] = useState('');
  const [themeChoice, setThemeChoice] = useState<'light' | 'dark' | 'system'>('system');
  const [webuiPassword, setWebuiPassword] = useState('');
  const [webuiPasswordSet, setWebuiPasswordSet] = useState(false);
  const [masterFolder, setMasterFolder] = useState('');
  const [ceoProposal, setCeoProposal] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const visitedRef = useRef<Set<StepId>>(new Set([STEP_IDS[0]]));

  useEffect(() => {
    const reopen = () => {
      visitedRef.current = new Set([STEP_IDS[0]]);
      setStepIndex(0);
      setVisible(true);
    };
    window.addEventListener(OPEN_ONBOARDING_EVENT, reopen);
    return () => window.removeEventListener(OPEN_ONBOARDING_EVENT, reopen);
  }, []);

  const applyTheme = useCallback(
    async (choice: 'light' | 'dark' | 'system') => {
      if (!themeContext) return;
      if (choice === 'system') {
        await themeContext.selectTheme(SYSTEM_THEME_ID);
      } else {
        await themeContext.setTheme(choice);
      }
    },
    [themeContext]
  );

  const finish = useCallback(
    (skippedAllRemaining: boolean) => {
      const skippedSteps = STEP_IDS.filter((id) => skippedAllRemaining || !visitedRef.current.has(id));
      const record: OnboardingRecord = {
        completedAt: new Date().toISOString(),
        skippedSteps: [...skippedSteps],
        theme: themeChoice,
        defaultAgent: agentName.trim() || null,
        masterFolder: masterFolder || null,
        providerKeyProvided,
        webuiPasswordSet,
        ceoProposal,
      };
      try {
        localStorage.setItem(ONBOARDING_COMPLETED_KEY, JSON.stringify(record));
      } catch {
        // Completion still recorded in-memory for this session.
      }
      window.dispatchEvent(new CustomEvent('onboarding-complete', { detail: record }));
      setApiKey('');
      setWebuiPassword('');
      setVisible(false);
      if (ceoProposal) {
        navigate('/organization');
        window.setTimeout(() => window.dispatchEvent(new CustomEvent('open-ceo-chat')), 300);
      }
    },
    [agentName, ceoProposal, masterFolder, navigate, providerKeyProvided, themeChoice, webuiPasswordSet]
  );

  const handleBrowseFolder = async () => {
    try {
      setBrowsing(true);
      const res = await ipcBridge.org.pickMasterRoot();
      if (res.cancelled) return;
      if (!res.success || !res.masterRoot) {
        Message.error(res.error || t('common.orgStates.errorDescription'));
        return;
      }
      setMasterFolder(res.masterRoot);
      updateRootCeo({ workspacePath: res.masterRoot });
      addRecentWorkspace(res.masterRoot);
    } catch (error) {
      Message.error(error instanceof Error ? error.message : t('common.orgStates.errorDescription'));
    } finally {
      setBrowsing(false);
    }
  };

  const handleNext = async () => {
    const current: StepId = STEP_IDS[stepIndex];
    if (current === 'provider') {
      setProviderKeyProvided(apiKey.trim().length > 0);
      setApiKey('');
    }
    if (current === 'theme') {
      await applyTheme(themeChoice);
    }
    if (current === 'webui' && webuiPassword) {
      try {
        await webui.changePassword.invoke({ newPassword: webuiPassword });
        setWebuiPasswordSet(true);
        setWebuiPassword('');
      } catch (error) {
        Message.error(error instanceof Error ? error.message : t('common.orgStates.errorDescription'));
        return;
      }
    }
    if (stepIndex >= STEP_IDS.length - 1) {
      finish(false);
      return;
    }
    const nextIndex = stepIndex + 1;
    visitedRef.current.add(STEP_IDS[nextIndex]);
    setStepIndex(nextIndex);
  };

  if (!visible) return null;

  const current: StepId = STEP_IDS[stepIndex];
  const isLast = stepIndex === STEP_IDS.length - 1;

  const renderStepContent = () => {
    switch (current) {
      case 'provider':
        return (
          <div className='flex flex-col gap-12px'>
            <div className='text-14px text-t-secondary'>{t('common.onboarding.provider.description')}</div>
            <label className='text-12px font-medium text-t-primary'>
              {t('common.onboarding.provider.apiKeyLabel')}
            </label>
            <Input.Password
              value={apiKey}
              onChange={setApiKey}
              placeholder={t('common.onboarding.provider.apiKeyPlaceholder')}
              visibilityToggle
            />
            <div className='text-12px text-t-tertiary'>{t('common.onboarding.provider.note')}</div>
            <Button
              type='text'
              className='self-start !px-0'
              onClick={() => {
                finish(false);
                navigate('/settings/agent');
              }}
            >
              {t('common.onboarding.provider.title')}
            </Button>
          </div>
        );
      case 'agent':
        return (
          <div className='flex flex-col gap-12px'>
            <div className='text-14px text-t-secondary'>{t('common.onboarding.agent.description')}</div>
            <label className='text-12px font-medium text-t-primary'>{t('common.onboarding.agent.title')}</label>
            <Input value={agentName} onChange={setAgentName} placeholder={t('common.onboarding.agent.title')} />
          </div>
        );
      case 'theme':
        return (
          <div className='flex flex-col gap-12px'>
            <div className='text-14px text-t-secondary'>{t('common.onboarding.theme.description')}</div>
            <Radio.Group value={themeChoice} onChange={(value: 'light' | 'dark' | 'system') => setThemeChoice(value)}>
              <Radio value='light'>{t('common.onboarding.theme.light')}</Radio>
              <Radio value='dark'>{t('common.onboarding.theme.dark')}</Radio>
              <Radio value='system'>{t('common.onboarding.theme.system')}</Radio>
            </Radio.Group>
          </div>
        );
      case 'webui':
        return (
          <div className='flex flex-col gap-12px'>
            <div className='text-14px text-t-secondary'>{t('common.onboarding.webui.description')}</div>
            <label className='text-12px font-medium text-t-primary'>{t('common.onboarding.webui.passwordLabel')}</label>
            <Input.Password
              value={webuiPassword}
              onChange={setWebuiPassword}
              placeholder={t('common.onboarding.webui.passwordPlaceholder')}
              visibilityToggle
            />
            <div className='text-12px text-t-tertiary'>{t('common.onboarding.webui.hint')}</div>
          </div>
        );
      case 'masterFolder':
        return (
          <div className='flex flex-col gap-12px'>
            <div className='text-14px text-t-secondary'>{t('common.onboarding.masterFolder.description')}</div>
            <div className='flex items-center gap-8px'>
              <Input
                value={masterFolder}
                readOnly
                placeholder={t('common.onboarding.masterFolder.pathPlaceholder')}
                className='flex-1'
              />
              <Button
                type='primary'
                icon={<FolderOpen size={14} />}
                loading={browsing}
                onClick={() => void handleBrowseFolder()}
              >
                {t('common.onboarding.masterFolder.browse')}
              </Button>
            </div>
          </div>
        );
      case 'ceo':
        return (
          <div className='flex flex-col gap-12px'>
            <div className='text-14px text-t-secondary'>{t('common.onboarding.ceo.description')}</div>
            <Checkbox checked={ceoProposal} onChange={setCeoProposal}>
              {t('common.onboarding.ceo.proposal')}
            </Checkbox>
          </div>
        );
    }
  };

  return (
    <Modal
      visible={visible}
      title={t('common.onboarding.title')}
      closable={false}
      maskClosable={false}
      footer={null}
      unmountOnExit
      style={{ maxWidth: 560 }}
    >
      <div className='flex flex-col gap-16px'>
        <div className='text-12px text-t-tertiary'>
          {t('common.onboarding.subtitle')} ({stepIndex + 1} / {STEP_IDS.length})
        </div>
        <h3 className='text-16px font-semibold text-t-primary m-0'>{t(STEP_TITLE_KEY[current])}</h3>
        {renderStepContent()}
        <div className='flex items-center justify-between pt-8px'>
          <Button type='text' onClick={() => finish(true)}>
            {t('common.onboarding.skip')}
          </Button>
          <div className='flex items-center gap-8px'>
            <Button disabled={stepIndex === 0} onClick={() => setStepIndex((prev) => Math.max(0, prev - 1))}>
              {t('common.onboarding.back')}
            </Button>
            <Button type='primary' onClick={() => void handleNext()}>
              {isLast ? t('common.onboarding.finish') : t('common.onboarding.next')}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
};

export default OnboardingWizard;
