/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Button, Input, Modal, Tag } from '@arco-design/web-react';
import { Moon } from '@icon-park/react';
import { useTranslation } from 'react-i18next';

export type CloseTheDayModalProps = {
  visible: boolean;
  overnightQueueCount: number;
  nightlyBudgetUsd: number;
  onClose: () => void;
  onSubmit: (input: { reflection?: string; nextOvernightNotes?: string }) => Promise<void> | void;
};

export const CloseTheDayModal: React.FC<CloseTheDayModalProps> = ({
  visible,
  overnightQueueCount,
  nightlyBudgetUsd,
  onClose,
  onSubmit,
}) => {
  const { t } = useTranslation();
  const [reflection, setReflection] = useState('');
  const [nextOvernightNotes, setNextOvernightNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleConfirm = async (): Promise<void> => {
    setSubmitting(true);
    try {
      await onSubmit({
        reflection: reflection.trim() || undefined,
        nextOvernightNotes: nextOvernightNotes.trim() || undefined,
      });
      setReflection('');
      setNextOvernightNotes('');
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      visible={visible}
      title={
        <span className='inline-flex items-center gap-2 text-t-primary'>
          <Moon size={16} />
          {t('ecosystem.briefing.closeDayTitle', { defaultValue: 'Close the Day & Hand Off to Overnight Agents' })}
        </span>
      }
      onCancel={onClose}
      footer={
        <div className='flex items-center justify-end gap-2'>
          <Button onClick={onClose} disabled={submitting}>
            {t('common.cancel', { defaultValue: 'Cancel' })}
          </Button>
          <Button type='primary' loading={submitting} onClick={() => void handleConfirm()}>
            {t('ecosystem.briefing.closeDayConfirm', { defaultValue: 'Close Day & Arm Overnight Queue' })}
          </Button>
        </div>
      }
    >
      <div className='flex flex-col gap-3'>
        <div className='flex items-center justify-between p-2.5 rounded-md bg-2 border border-b-light text-xs'>
          <span className='text-t-secondary'>
            {t('ecosystem.briefing.overnightPreviewLabel', { defaultValue: 'Overnight autonomous queue ready' })}
          </span>
          <div className='flex items-center gap-1.5'>
            <Tag size='small' color='arcoblue'>
              {overnightQueueCount} {t('ecosystem.briefing.jobsLabel', { defaultValue: 'jobs' })}
            </Tag>
            <Tag size='small' color='green'>
              ${nightlyBudgetUsd.toFixed(2)} {t('ecosystem.briefing.capLabel', { defaultValue: 'cap' })}
            </Tag>
          </div>
        </div>

        <div className='flex flex-col gap-1'>
          <label className='text-xs font-medium text-t-primary'>
            {t('ecosystem.briefing.eveningReflectionLabel', { defaultValue: 'Quick evening reflection (optional)' })}
          </label>
          <Input.TextArea
            value={reflection}
            onChange={setReflection}
            autoSize={{ minRows: 2, maxRows: 4 }}
            placeholder={t('ecosystem.briefing.eveningReflectionPlaceholder', {
              defaultValue: 'What went well today? Any wins or blockers to remember tomorrow?',
            })}
          />
        </div>

        <div className='flex flex-col gap-1'>
          <label className='text-xs font-medium text-t-primary'>
            {t('ecosystem.briefing.overnightNotesLabel', {
              defaultValue: 'Notes for tonight’s AI agents (optional)',
            })}
          </label>
          <Input.TextArea
            value={nextOvernightNotes}
            onChange={setNextOvernightNotes}
            autoSize={{ minRows: 2, maxRows: 4 }}
            placeholder={t('ecosystem.briefing.overnightNotesPlaceholder', {
              defaultValue: 'e.g. Draft tomorrow’s YouTube Shorts hooks and summarize Gym Mentor PRs.',
            })}
          />
        </div>
      </div>
    </Modal>
  );
};
