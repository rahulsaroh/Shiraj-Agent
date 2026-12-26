/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  SkyDiveAction,
  SkyDiveApprovalDecision,
  SkyDivePendingApproval,
  SkyDiveRiskLevel,
  SkyDiveStepRecord,
} from '@/common/desktopControl';
import { Button, Tag } from '@arco-design/web-react';
import {
  ApplicationOne,
  CheckOne,
  Click,
  Computer,
  Globe,
  Help,
  Keyboard,
  Move,
  MoveOne,
  Rocket,
  Shield,
  Time,
} from '@icon-park/react';
import React, { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import styles from './PetAssistant.module.css';

type SkyDiveStepFeedProps = {
  steps: SkyDiveStepRecord[];
  pendingApproval: SkyDivePendingApproval | null;
  finalSummary?: string;
  onRespondApproval: (decision: SkyDiveApprovalDecision['decision']) => Promise<void>;
  onSelectExample: (goal: string) => void;
};

function renderActionIcon(action: SkyDiveAction): React.ReactNode {
  switch (action.type) {
    case 'click':
      return <Click size={14} />;
    case 'move':
    case 'drag':
      return <Move size={14} />;
    case 'scroll':
      return <MoveOne size={14} />;
    case 'type':
    case 'hotkey':
      return <Keyboard size={14} />;
    case 'focus_window':
      return <Computer size={14} />;
    case 'launch_app':
      return <ApplicationOne size={14} />;
    case 'open_url':
      return <Globe size={14} />;
    case 'wait':
      return <Time size={14} />;
    case 'ask_user':
      return <Help size={14} />;
    case 'done':
      return <CheckOne size={14} />;
    default:
      return <Rocket size={14} />;
  }
}

const RISK_COLOR: Record<SkyDiveRiskLevel, string> = {
  safe_observe: 'arcoblue',
  low_risk_act: 'blue',
  high_risk_act: 'orange',
  blocked: 'red',
};

const RISK_KEY: Record<SkyDiveRiskLevel, string> = {
  safe_observe: 'pet.skyDive.riskSafe',
  low_risk_act: 'pet.skyDive.riskLow',
  high_risk_act: 'pet.skyDive.riskHigh',
  blocked: 'pet.skyDive.riskBlocked',
};

const STEP_STATUS_COLOR: Record<SkyDiveStepRecord['status'], string> = {
  planned: 'gray',
  awaiting_approval: 'orange',
  running: 'arcoblue',
  succeeded: 'green',
  denied: 'red',
  failed: 'red',
  aborted: 'red',
};

const STEP_STATUS_KEY: Record<SkyDiveStepRecord['status'], string> = {
  planned: 'pet.skyDive.stepPlanned',
  awaiting_approval: 'pet.skyDive.stepAwaiting',
  running: 'pet.skyDive.stepRunning',
  succeeded: 'pet.skyDive.stepSucceeded',
  denied: 'pet.skyDive.stepDenied',
  failed: 'pet.skyDive.stepFailed',
  aborted: 'pet.skyDive.stepAborted',
};

export const SkyDiveStepFeed: React.FC<SkyDiveStepFeedProps> = ({
  steps,
  pendingApproval,
  finalSummary,
  onRespondApproval,
  onSelectExample,
}) => {
  const { t } = useTranslation();
  const feedRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (feedRef.current) {
      feedRef.current.scrollTop = feedRef.current.scrollHeight;
    }
  }, [steps, pendingApproval, finalSummary]);

  // Keyboard shortcuts when an inline approval card is active
  useEffect(() => {
    if (!pendingApproval) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isEditing =
        target?.tagName === 'TEXTAREA' || target?.tagName === 'INPUT' || target?.isContentEditable === true;

      if (event.key === 'Escape') {
        event.preventDefault();
        void onRespondApproval('deny');
        return;
      }
      if (isEditing) return;

      if (event.key === 'Enter') {
        event.preventDefault();
        void onRespondApproval('allow_once');
      } else if (event.key === 'a' || event.key === 'A') {
        event.preventDefault();
        void onRespondApproval('allow_session_low_risk');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onRespondApproval, pendingApproval]);

  return (
    <div ref={feedRef} className={styles.feed} role='log' aria-live='polite'>
      {steps.length === 0 && !pendingApproval && !finalSummary && (
        <div className={styles.empty}>
          <Rocket size={26} />
          <strong className='text-13px text-t-primary'>{t('pet.skyDive.emptyTitle')}</strong>
          <span className='text-12px text-center text-t-secondary'>{t('pet.skyDive.emptyHint')}</span>
          <div className='flex flex-wrap justify-center gap-6px mt-6px'>
            <Button size='mini' type='outline' onClick={() => onSelectExample(t('pet.skyDive.exampleInspect'))}>
              {t('pet.skyDive.exampleInspect')}
            </Button>
            <Button size='mini' type='outline' onClick={() => onSelectExample(t('pet.skyDive.exampleWindows'))}>
              {t('pet.skyDive.exampleWindows')}
            </Button>
          </div>
        </div>
      )}

      {steps.map((step) => (
        <div key={step.stepIndex} className={styles.stepCard} data-testid={`skydive-step-${step.stepIndex}`}>
          <div className='flex items-center justify-between gap-6px'>
            <div className='flex items-center gap-6px min-w-0'>
              <span className='text-t-secondary shrink-0'>{renderActionIcon(step.action)}</span>
              <span className='text-12px font-medium text-t-primary truncate'>
                {step.narration || step.thought || step.action.type}
              </span>
            </div>
            <div className='flex items-center gap-4px shrink-0'>
              <Tag size='small' color={RISK_COLOR[step.risk]}>
                {t(RISK_KEY[step.risk])}
              </Tag>
              <Tag size='small' color={STEP_STATUS_COLOR[step.status]}>
                {t(STEP_STATUS_KEY[step.status])}
              </Tag>
            </div>
          </div>

          {step.thought && step.narration && step.thought !== step.narration && (
            <div className='text-11px text-t-secondary mt-4px'>{step.thought}</div>
          )}

          {step.thumbnailBase64 && (
            <img
              src={`data:image/jpeg;base64,${step.thumbnailBase64}`}
              alt={t('pet.skyDive.previewAlt')}
              className={styles.stepThumbnail}
            />
          )}

          {step.error && <div className={`${styles.error} text-11px mt-4px`}>{step.error}</div>}
        </div>
      ))}

      {pendingApproval && (
        <div className={styles.approvalCard} data-testid='skydive-approval-card'>
          <div className='flex items-center justify-between gap-6px mb-4px'>
            <div className='flex items-center gap-6px'>
              <Shield size={15} />
              <strong className='text-12px text-t-primary'>{t('pet.skyDive.approvalTitle')}</strong>
            </div>
            <Tag size='small' color={RISK_COLOR[pendingApproval.risk]}>
              {t(RISK_KEY[pendingApproval.risk])}
            </Tag>
          </div>
          <div className='text-12px font-medium text-t-primary'>{pendingApproval.summary}</div>
          {pendingApproval.reason && <div className='text-11px text-t-secondary mt-2px'>{pendingApproval.reason}</div>}
          <div className='flex flex-wrap items-center justify-end gap-6px mt-8px'>
            <Button size='mini' onClick={() => void onRespondApproval('deny')}>
              {t('common.deny')}
            </Button>
            <Button size='mini' onClick={() => void onRespondApproval('allow_session_low_risk')}>
              {t('pet.skyDive.allowSessionLowRisk')}
            </Button>
            <Button size='mini' type='primary' onClick={() => void onRespondApproval('allow_once')}>
              {t('pet.skyDive.allowOnce')}
            </Button>
          </div>
        </div>
      )}

      {finalSummary && !pendingApproval && (
        <div className={styles.summaryCard} data-testid='skydive-summary'>
          <div className='flex items-center gap-6px text-12px font-medium text-t-primary mb-2px'>
            <CheckOne size={14} />
            <span>{t('pet.skyDive.sessionComplete')}</span>
          </div>
          <div className='text-12px text-t-secondary'>{finalSummary}</div>
        </div>
      )}
    </div>
  );
};
