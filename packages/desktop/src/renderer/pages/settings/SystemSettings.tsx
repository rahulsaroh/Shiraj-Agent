/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { useLocation } from 'react-router-dom';
import { Button } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import SystemModalContent from '@/renderer/components/settings/SettingsModal/contents/SystemModalContent';
import AboutModalContent from '@/renderer/components/settings/SettingsModal/contents/AboutModalContent';
import { CostsModalContent } from '@/renderer/components/costs';
import { OPEN_ONBOARDING_EVENT } from '@/renderer/components/onboarding';
import SettingsPageWrapper from './components/SettingsPageWrapper';

const SystemSettings: React.FC = () => {
  const { t } = useTranslation();
  const location = useLocation();
  const isAboutPage = location.pathname === '/settings/about';
  const isCostsPage = location.pathname === '/settings/costs';

  return (
    <SettingsPageWrapper contentClassName={isAboutPage ? 'max-w-640px' : undefined}>
      {isAboutPage ? (
        <AboutModalContent />
      ) : isCostsPage ? (
        <CostsModalContent />
      ) : (
        <>
          <div className='flex justify-end mb-16px'>
            <Button
              onClick={() => window.dispatchEvent(new CustomEvent(OPEN_ONBOARDING_EVENT, { detail: { rerun: true } }))}
            >
              {t('common.onboarding.rerun')}
            </Button>
          </div>
          <SystemModalContent />
        </>
      )}
    </SettingsPageWrapper>
  );
};

export default SystemSettings;
