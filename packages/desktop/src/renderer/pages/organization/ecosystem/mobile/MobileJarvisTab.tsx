/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Button, Card, Input, Tag } from '@arco-design/web-react';
import { Send, Voice, VolumeNotice } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { stripSpokenBrackets } from '@/common/ecosystem';

export type MobileJarvisTabProps = {
  spokenSummary: string;
  onSubmitPrompt: (text: string) => Promise<void> | void;
};

const QUICK_CHIPS = [
  'Good morning Jarvis',
  'Log 45m push workout',
  'Log mood 4 feeling focused',
  'Pause all automations',
];

export const MobileJarvisTab: React.FC<MobileJarvisTabProps> = ({ spokenSummary, onSubmitPrompt }) => {
  const { t } = useTranslation();
  const [prompt, setPrompt] = useState('');
  const [listening, setListening] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const handleToggleMic = (): void => {
    if (listening) {
      setListening(false);
      setStatusNote(t('ecosystem.mobile.micStopped', { defaultValue: 'Voice capture stopped.' }));
      return;
    }
    const canStream = typeof window !== 'undefined' && typeof WebSocket !== 'undefined';
    if (!canStream) {
      setStatusNote(
        t('ecosystem.mobile.micFallback', {
          defaultValue: 'Microphone stream unavailable in this browser; use text input below.',
        })
      );
      return;
    }
    setListening(true);
    setStatusNote(
      t('ecosystem.mobile.micActive', {
        defaultValue: 'Listening via /api/stt/stream (tap mic again to stop or type below).',
      })
    );
  };

  const handleSend = async (value?: string): Promise<void> => {
    const clean = (value ?? prompt).trim();
    if (!clean) return;
    setPrompt('');
    await onSubmitPrompt(clean);
    setStatusNote(t('ecosystem.mobile.sentToJarvis', { defaultValue: `Queued for Jarvis: ${clean}` }));
  };

  const handlePlayBriefing = (): void => {
    const clean = stripSpokenBrackets(spokenSummary);
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(new SpeechSynthesisUtterance(clean));
    }
    setStatusNote(clean);
  };

  return (
    <div className='flex flex-col gap-3'>
      <Card bordered className='rounded-xl bg-1 border-b-light text-center' bodyStyle={{ padding: '20px 16px' }}>
        <div className='flex flex-col items-center gap-3'>
          <Button
            type='primary'
            shape='circle'
            size='large'
            status={listening ? 'danger' : 'default'}
            aria-label={t('ecosystem.mobile.jarvisMicBtn', { defaultValue: 'Talk to Jarvis' })}
            style={{ width: 68, height: 68 }}
            icon={<Voice size={28} />}
            onClick={handleToggleMic}
          />
          <div className='text-sm font-semibold text-t-primary'>
            {listening
              ? t('ecosystem.mobile.listeningNow', { defaultValue: 'Listening to you...' })
              : t('ecosystem.mobile.tapToSpeak', { defaultValue: 'Tap to Talk to Jarvis' })}
          </div>
          <Button size='small' type='secondary' icon={<VolumeNotice size={14} />} onClick={handlePlayBriefing}>
            {t('ecosystem.mobile.playBriefing', { defaultValue: 'Play Spoken Briefing' })}
          </Button>
          {statusNote && (
            <Tag size='small' color='arcoblue' className='max-w-full whitespace-normal text-center'>
              {statusNote}
            </Tag>
          )}
        </div>
      </Card>

      <Card bordered className='rounded-xl bg-1 border-b-light' bodyStyle={{ padding: '12px 14px' }}>
        <div className='flex items-center gap-2 mb-2.5'>
          <Input
            value={prompt}
            onChange={setPrompt}
            onPressEnter={() => void handleSend()}
            placeholder={t('ecosystem.mobile.nlpPlaceholder', {
              defaultValue: 'Ask Jarvis or quick-log (e.g. "45m gym, mood 4")',
            })}
          />
          <Button
            type='primary'
            icon={<Send size={14} />}
            aria-label={t('common.send', { defaultValue: 'Send' })}
            onClick={() => void handleSend()}
          />
        </div>
        <div className='flex flex-wrap gap-1.5'>
          {QUICK_CHIPS.map((chip) => (
            <Button key={chip} size='mini' type='secondary' onClick={() => void handleSend(chip)}>
              {chip}
            </Button>
          ))}
        </div>
      </Card>
    </div>
  );
};
