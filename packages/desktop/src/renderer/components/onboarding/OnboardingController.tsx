/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useOrgStore } from '@/renderer/pages/organization/store/useOrgStore';
import { OPEN_ONBOARDING_EVENT } from './OnboardingWizard';
import { openOnboardingFlow, refreshOnboardingSnapshot, type OnboardingOpenDetail } from './useOnboardingChat';

/**
 * Headless onboarding v2 controller mounted at app root (replaces blocking OnboardingWizard modal).
 * Listens for `OPEN_ONBOARDING_EVENT`, opens/resumes the guided chat flow, and navigates to Organization Home.
 */
export const OnboardingController: React.FC = () => {
  const navigate = useNavigate();
  const { setOrgViewMode } = useOrgStore();

  useEffect(() => {
    void refreshOnboardingSnapshot();
  }, []);

  useEffect(() => {
    const handleOpen = (event: Event) => {
      const detail = (event as CustomEvent<OnboardingOpenDetail | undefined>).detail;
      void openOnboardingFlow(detail);
      setOrgViewMode('home');
      void navigate('/organization');
    };

    window.addEventListener(OPEN_ONBOARDING_EVENT, handleOpen);
    return () => window.removeEventListener(OPEN_ONBOARDING_EVENT, handleOpen);
  }, [navigate, setOrgViewMode]);

  return null;
};

export default OnboardingController;
