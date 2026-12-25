/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Button, Drawer, Input, Space, Steps, Tag } from '@arco-design/web-react';
import { Refresh } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { WeeklyMentorLetterView } from './Year2027HorizonView';

export type SundayResetDrawerProps = {
  visible: boolean;
  mentorLetter?: WeeklyMentorLetterView | null;
  onClose: () => void;
  onConfirmNextWeekTop3?: (priorities: string[]) => void;
};

export const SundayResetDrawer: React.FC<SundayResetDrawerProps> = ({
  visible,
  mentorLetter,
  onClose,
  onConfirmNextWeekTop3,
}) => {
  const { t } = useTranslation();
  const [step, setStep] = useState(1);
  const [p1, setP1] = useState('');
  const [p2, setP2] = useState('');
  const [p3, setP3] = useState('');

  const handleFinish = (): void => {
    const picked = [p1, p2, p3].map((v) => v.trim()).filter(Boolean);
    onConfirmNextWeekTop3?.(picked);
    setStep(1);
    onClose();
  };

  return (
    <Drawer
      width={460}
      visible={visible}
      title={
        <span className='inline-flex items-center gap-2 text-t-primary'>
          <Refresh size={16} />
          {t('ecosystem.planner.sundayResetTitle', { defaultValue: 'Sunday Reset · Weekly Review' })}
        </span>
      }
      onCancel={onClose}
      footer={
        <div className='flex items-center justify-between w-full'>
          {step <= 1 ? (
            <Button onClick={onClose}>{t('common.close', { defaultValue: 'Close' })}</Button>
          ) : (
            <Button onClick={() => setStep((s) => Math.max(1, s - 1))}>
              {t('common.goBack', { defaultValue: 'Back' })}
            </Button>
          )}
          <Space>
            {step < 3 ? (
              <Button type='primary' onClick={() => setStep((s) => Math.min(3, s + 1))}>
                {t('common.next', { defaultValue: 'Next' })}
              </Button>
            ) : (
              <Button type='primary' onClick={handleFinish}>
                {t('ecosystem.planner.lockNextWeek', { defaultValue: 'Lock Next Week Top 3' })}
              </Button>
            )}
          </Space>
        </div>
      }
    >
      <div className='flex flex-col gap-4'>
        <Steps current={step} size='small'>
          <Steps.Step title={t('ecosystem.planner.stepWins', { defaultValue: 'Review' })} />
          <Steps.Step title={t('ecosystem.planner.stepMentor', { defaultValue: 'Mentor' })} />
          <Steps.Step title={t('ecosystem.planner.stepTop3', { defaultValue: 'Top 3' })} />
        </Steps>

        {step === 1 && (
          <div className='p-3 rounded-lg bg-2 border border-b-light text-xs text-t-secondary flex flex-col gap-2'>
            <div className='font-semibold text-t-primary'>
              {mentorLetter?.headline ??
                t('ecosystem.planner.sundayReviewDefault', {
                  defaultValue: 'Celebrate completed wins and clear loose ends before Monday.',
                })}
            </div>
            <div>
              {t('ecosystem.planner.sundayWindow', {
                defaultValue: mentorLetter
                  ? `Week window: ${mentorLetter.weekStartDate} → ${mentorLetter.weekEndDate}`
                  : 'Current ISO week review.',
              })}
            </div>
          </div>
        )}

        {step === 2 && (
          <div className='flex flex-col gap-2'>
            <div className='text-xs font-semibold text-t-primary'>
              {t('ecosystem.planner.recommendedShifts', { defaultValue: 'AI Mentor Recommendations' })}
            </div>
            {(mentorLetter?.recommendedNextWeekActions ?? []).map((item) => (
              <div key={item} className='p-2.5 rounded bg-2 border border-b-light text-xs text-t-primary flex gap-2'>
                <Tag size='small' color='arcoblue'>
                  Tip
                </Tag>
                <span>{item}</span>
              </div>
            ))}
          </div>
        )}

        {step === 3 && (
          <div className='flex flex-col gap-2.5'>
            <div className='text-xs font-semibold text-t-primary'>
              {t('ecosystem.planner.pickTop3NextWeek', { defaultValue: 'Set Next Week Top 3 Priorities' })}
            </div>
            <Input
              value={p1}
              onChange={setP1}
              placeholder={t('ecosystem.planner.priority1Placeholder', {
                defaultValue: '1. Highest-leverage milestone',
              })}
            />
            <Input
              value={p2}
              onChange={setP2}
              placeholder={t('ecosystem.planner.priority2Placeholder', {
                defaultValue: '2. Growth or launch deliverable',
              })}
            />
            <Input
              value={p3}
              onChange={setP3}
              placeholder={t('ecosystem.planner.priority3Placeholder', { defaultValue: '3. Life & health anchor' })}
            />
          </div>
        )}
      </div>
    </Drawer>
  );
};
