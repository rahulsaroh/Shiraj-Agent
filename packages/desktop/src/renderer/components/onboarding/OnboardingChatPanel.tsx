/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef } from 'react';
import { Button, Progress, Tag } from '@arco-design/web-react';
import { CheckOne, PauseOne, RobotOne, SunOne } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { OnboardingChapterId, OnboardingStepDescriptor } from '@/common/ecosystem';
import { OnboardingStepComposer } from './OnboardingStepComposer';
import { useOnboardingChat } from './useOnboardingChat';
import styles from './OnboardingChat.module.css';

export type OnboardingChatPanelProps = {
  variant?: 'hero' | 'drawer';
};

const CHAPTER_ORDER: readonly OnboardingChapterId[] = ['personalize', 'ai_brain', 'accounts'] as const;

export const OnboardingChatPanel: React.FC<OnboardingChatPanelProps> = ({ variant = 'hero' }) => {
  const { t } = useTranslation();
  const chat = useOnboardingChat({
    skipLabel: t('common.onboarding.stepSkippedBubble'),
    redactedLabel: t('common.onboarding.secretRedacted'),
  });

  const streamEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    streamEndRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'end' });
  }, [chat.messages.length, chat.currentStep.id]);

  const completedSet = new Set(chat.state.completedSteps);
  const skippedSet = new Set(chat.state.skippedSteps);

  const groupedChapters = CHAPTER_ORDER.map((chapterId) => ({
    id: chapterId,
    steps: chat.activeSteps.filter((step) => step.chapter === chapterId),
  })).filter((group) => group.steps.length > 0);

  const renderStepLabel = (step: OnboardingStepDescriptor) => t(`common.onboarding.steps.${step.id}.title`);

  const chatThreadSection = (
    <div className={variant === 'hero' ? styles.chatPane : styles.drawerPane} data-testid='onboarding-chat-panel'>
      <div className={styles.chatTopBar}>
        <div className='flex items-center gap-8px min-w-0'>
          <SunOne size={16} className='text-primary shrink-0' />
          <span className='text-14px font-semibold text-t-primary truncate'>
            {t(`common.onboarding.steps.${chat.currentStep.id}.title`)}
          </span>
          <Tag size='small' color='arcoblue'>
            {t(`common.onboarding.chapters.${chat.currentStep.chapter}`)}
          </Tag>
        </div>
        <div className='flex items-center gap-10px shrink-0'>
          <span className='text-12px text-t-tertiary tabular-nums'>
            {t('common.onboarding.progressLabel', {
              handled: chat.progress.handledCount,
              total: chat.progress.totalActiveSteps,
            })}
          </span>
          {variant === 'drawer' && (
            <Progress percent={chat.progress.percent} size='small' style={{ width: 88 }} showText={false} />
          )}
        </div>
      </div>

      <div className={styles.messageStream} data-testid='onboarding-message-stream'>
        {chat.messages.map((msg) => {
          if (msg.role === 'assistant') {
            const isCurrent = msg.status === 'current';
            return (
              <div
                key={msg.id}
                className={styles.messageRowAssistant}
                data-testid={isCurrent ? 'onboarding-current-question' : `onboarding-question-${msg.stepId}`}
              >
                <span className={styles.avatarBadge} aria-hidden='true'>
                  <RobotOne size={15} />
                </span>
                <div className={`${styles.assistantBubble} ${isCurrent ? styles.assistantBubbleCurrent : ''}`}>
                  <div className='text-11px font-semibold text-t-tertiary mb-4px'>
                    {t(`common.onboarding.steps.${msg.stepId}.title`)}
                  </div>
                  <div>{t(`common.onboarding.steps.${msg.stepId}.question`)}</div>
                </div>
              </div>
            );
          }

          return (
            <div key={msg.id} className={styles.messageRowUser} data-testid={`onboarding-reply-${msg.stepId}`}>
              <div className={`${styles.userBubble} ${msg.status === 'skipped' ? styles.userBubbleSkipped : ''}`}>
                {msg.text}
              </div>
            </div>
          );
        })}
        <div ref={streamEndRef} />
      </div>

      <OnboardingStepComposer
        step={chat.currentStep}
        state={chat.state}
        liveConnections={chat.liveConnections}
        saving={chat.saving}
        canGoBack={chat.canGoBack}
        onCompleteStep={chat.completeStep}
        onSkipStep={chat.skipStep}
        onGoBack={chat.goBack}
        onPauseAndExplore={chat.pauseAndExplore}
        onRefreshSnapshot={chat.refresh}
      />
    </div>
  );

  if (variant === 'drawer') {
    return chatThreadSection;
  }

  return (
    <div className={styles.heroLayout} data-testid='onboarding-hero-panel'>
      <aside className={styles.chapterRail}>
        <div className={styles.railHeader}>
          <div className='flex items-center gap-8px'>
            <SunOne size={18} className='text-primary shrink-0' />
            <h2 className='text-16px font-bold text-t-primary m-0'>{t('common.onboarding.title')}</h2>
          </div>
          <p className='text-12px text-t-secondary m-0'>{t('common.onboarding.subtitle')}</p>
          <div className='flex items-center justify-between text-11px text-t-tertiary mt-4px'>
            <span>
              {t('common.onboarding.progressLabel', {
                handled: chat.progress.handledCount,
                total: chat.progress.totalActiveSteps,
              })}
            </span>
            <span className='tabular-nums font-semibold text-t-primary'>{chat.progress.percent}%</span>
          </div>
          <Progress percent={chat.progress.percent} size='small' showText={false} />
        </div>

        <div className='flex flex-col gap-12px'>
          {groupedChapters.map((group) => (
            <div key={group.id} className={styles.chapterGroup}>
              <span className={styles.chapterTitle}>{t(`common.onboarding.chapters.${group.id}`)}</span>
              {group.steps.map((step) => {
                const isActive = step.id === chat.currentStep.id;
                const isDone = completedSet.has(step.id);
                const isSkipped = skippedSet.has(step.id);
                return (
                  <div
                    key={step.id}
                    role='button'
                    tabIndex={0}
                    className={`${styles.stepItem} ${isActive ? styles.stepItemActive : ''} ${isDone ? styles.stepItemDone : ''}`}
                    onClick={() => void chat.jumpToStep(step.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        void chat.jumpToStep(step.id);
                      }
                    }}
                  >
                    <span className='truncate'>{renderStepLabel(step)}</span>
                    {isDone ? (
                      <CheckOne size={13} className='text-success shrink-0' />
                    ) : isSkipped ? (
                      <Tag size='small' bordered={false}>
                        {t('common.onboarding.skipStep')}
                      </Tag>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ))}
        </div>

        <div className={styles.readinessBox}>
          <span className='text-12px font-semibold text-t-primary'>{t('common.onboarding.readySummaryTitle')}</span>
          <div className={styles.readinessRow}>
            <span>{t('common.onboarding.readyMasterFolder')}</span>
            <Tag size='small' color={chat.liveConnections.masterRootConfigured ? 'green' : 'gray'}>
              {chat.liveConnections.masterRootConfigured
                ? t('common.onboarding.configured')
                : t('common.onboarding.notConfigured')}
            </Tag>
          </div>
          <div className={styles.readinessRow}>
            <span>{t('common.onboarding.readyCredentials')}</span>
            <span className='font-semibold text-t-primary tabular-nums'>{chat.liveConnections.credentialCount}</span>
          </div>
          <div className={styles.readinessRow}>
            <span>{t('common.onboarding.readyChannels')}</span>
            <span className='font-semibold text-t-primary tabular-nums'>
              {chat.liveConnections.socialChannelsCount}
            </span>
          </div>
          <Button
            size='small'
            type='outline'
            icon={<PauseOne size={13} />}
            className='mt-4px'
            onClick={() => void chat.pauseAndExplore()}
          >
            {t('common.onboarding.pauseAndExplore')}
          </Button>
        </div>
      </aside>

      {chatThreadSection}
    </div>
  );
};

export default OnboardingChatPanel;
