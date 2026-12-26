/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, Progress, Tag } from '@arco-design/web-react';
import { PlayOne, SunOne } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { OnboardingStepId } from '@/common/ecosystem';
import styles from './OnboardingChat.module.css';

export type OnboardingResumeBannerProps = {
  percent: number;
  currentStepId: OnboardingStepId;
  onResume: () => void;
};

export const OnboardingResumeBanner: React.FC<OnboardingResumeBannerProps> = ({ percent, currentStepId, onResume }) => {
  const { t } = useTranslation();
  const stepTitle = t(`common.onboarding.steps.${currentStepId}.title`);

  return (
    <div className={styles.resumeBanner} data-testid='onboarding-resume-banner'>
      <div className='flex items-center gap-10px min-w-0 flex-1'>
        <SunOne size={18} className='text-primary shrink-0' />
        <div className='flex flex-col min-w-0'>
          <div className='flex items-center gap-8px flex-wrap'>
            <span className='text-13px font-semibold text-t-primary'>
              {t('common.onboarding.resumeBannerTitle', { percent })}
            </span>
            <Tag size='small' color='arcoblue'>
              {stepTitle}
            </Tag>
          </div>
          <span className='text-12px text-t-secondary truncate'>
            {t('common.onboarding.resumeBannerSubtitle', { step: stepTitle })}
          </span>
        </div>
      </div>

      <div className='flex items-center gap-12px shrink-0'>
        <Progress percent={percent} size='small' style={{ width: 96 }} showText={false} />
        <Button size='small' type='primary' icon={<PlayOne size={13} />} onClick={onResume}>
          {t('common.onboarding.resumeSetup')}
        </Button>
      </div>
    </div>
  );
};

export default OnboardingResumeBanner;
