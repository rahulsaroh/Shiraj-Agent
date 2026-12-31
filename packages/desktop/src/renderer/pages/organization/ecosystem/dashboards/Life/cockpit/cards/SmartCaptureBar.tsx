/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { Button, Input, Message } from '@arco-design/web-react';
import { BookOpen, Calendar, WaterLevel, Lightning, MedicineBottleOne, Peoples, Undo, Voice } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { SmartCaptureAction, SmartCaptureParseResult } from '@/common/lifeos/lifeCockpitTypes';
import styles from '../Cockpit.module.css';

export type SmartCaptureBarProps = {
  previewSmartCapture: (input: string) => SmartCaptureParseResult;
  onApply: (input: string) => { appliedCount: number; labels: string[] };
  canUndo: boolean;
  onUndo: () => unknown;
};

const KIND_ICONS: Record<SmartCaptureAction['kind'], React.ReactNode> = {
  supplement_take: <MedicineBottleOne size={12} />,
  water_add: <WaterLevel size={12} />,
  reading_pages: <BookOpen size={12} />,
  person_contact: <Peoples size={12} />,
  task_add: <Calendar size={12} />,
  workout_complete: <Lightning size={12} />,
};

/** One-sentence multi-intent NLP capture bar with live preview chips and 1-click undo. */
export const SmartCaptureBar: React.FC<SmartCaptureBarProps> = ({ previewSmartCapture, onApply, canUndo, onUndo }) => {
  const { t } = useTranslation();
  const [value, setValue] = useState('');
  const [lastSummary, setLastSummary] = useState<string | null>(null);
  const [messageApi, messageHolder] = Message.useMessage();

  const parsed = useMemo(() => previewSmartCapture(value), [previewSmartCapture, value]);

  const handleSubmit = () => {
    if (!value.trim() || parsed.actions.length === 0) return;
    const result = onApply(value);
    if (result.appliedCount > 0) {
      const msg = t('ecosystem.lifeCard.cockpit.capture.appliedToast', {
        count: result.appliedCount,
        defaultValue: `Added ${result.appliedCount} thing(s)`,
      });
      setLastSummary(msg);
      messageApi.success?.(msg);
      setValue('');
    }
  };

  const handleUndo = () => {
    onUndo();
    setLastSummary(null);
    messageApi.info?.(t('ecosystem.lifeCard.cockpit.capture.undoneToast', { defaultValue: 'Undid last capture.' }));
  };

  return (
    <div className={styles.captureShell}>
      {messageHolder}
      <div className={styles.captureBarRow}>
        <Input
          value={value}
          data-testid='cockpit-capture-input'
          className={styles.captureInput}
          placeholder={t('ecosystem.lifeCard.cockpit.capture.placeholder', {
            defaultValue: 'Type your day in one sentence… e.g. took zinc, read 20 pages, call Mom',
          })}
          onChange={(next) => setValue(next)}
          onPressEnter={handleSubmit}
          allowClear
        />
        <Button
          type='text'
          size='small'
          shape='circle'
          aria-label={t('ecosystem.lifeCard.cockpit.capture.voiceHint', { defaultValue: 'Voice input hint' })}
          icon={<Voice size={15} />}
          onClick={() =>
            messageApi.info?.(
              t('ecosystem.lifeCard.cockpit.capture.voiceComingSoon', {
                defaultValue: 'Type a sentence to auto-sort tasks, supplements, water & reading.',
              })
            )
          }
        />
        <Button
          type='primary'
          size='small'
          shape='round'
          data-testid='cockpit-capture-submit'
          disabled={parsed.actions.length === 0}
          onClick={handleSubmit}
        >
          {t('ecosystem.lifeCard.cockpit.capture.addBtn', { defaultValue: 'Add' })}
        </Button>
      </div>

      {parsed.chips.length > 0 && (
        <div className={styles.capturePreviewRow} data-testid='cockpit-capture-preview'>
          {parsed.chips.map((chip) => (
            <span key={chip.id} className={styles.captureChip}>
              {KIND_ICONS[chip.kind]}
              <span>{chip.label}</span>
            </span>
          ))}
        </div>
      )}

      {(lastSummary || canUndo) && parsed.chips.length === 0 && (
        <div className='flex items-center gap-8px'>
          {lastSummary && <span className={styles.cardMeta}>{lastSummary}</span>}
          {canUndo && (
            <Button
              type='text'
              size='mini'
              data-testid='cockpit-capture-undo'
              icon={<Undo size={12} />}
              onClick={handleUndo}
            >
              {t('ecosystem.lifeCard.cockpit.capture.undoBtn', { defaultValue: 'Undo' })}
            </Button>
          )}
        </div>
      )}
    </div>
  );
};
