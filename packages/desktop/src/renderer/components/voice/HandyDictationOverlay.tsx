/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { DictateShortcut } from '@/common/voice/types';
import { useHandyDictation } from '@/renderer/hooks/system/useHandyDictation';
import { isElectronDesktop } from '@/renderer/utils/platform';
import { Button, Message, Popover, Select, Switch, Tag, Tooltip } from '@arco-design/web-react';
import { Close, PauseOne, SettingTwo, Voice } from '@icon-park/react';
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

const BAR_HEIGHT_WEIGHTS = [0.45, 0.75, 1.0, 0.8, 0.5];

export const HandyDictationOverlay: React.FC = () => {
  const { t } = useTranslation();
  const [settingsOpen, setSettingsOpen] = useState(false);

  const {
    settings,
    dictateState,
    audioLevel,
    lastTranscript,
    errorMessage,
    lastTargetType,
    toggleRecording,
    cancelRecording,
    updateSettings,
  } = useHandyDictation();

  useEffect(() => {
    if (errorMessage) {
      Message.error(errorMessage);
    }
  }, [errorMessage]);

  useEffect(() => {
    if (lastTargetType === 'clipboard' && lastTranscript) {
      Message.info(
        t('conversation.chat.handy.copiedClipboard', {
          defaultValue: 'Transcribed & copied to clipboard (no input box focused)',
        })
      );
    }
  }, [lastTargetType, lastTranscript, t]);

  if (!isElectronDesktop()) {
    return null;
  }

  const isRecording = dictateState === 'recording';
  const isTranscribing = dictateState === 'transcribing';

  // When hidden in idle mode, still keep the hook active for keyboard shortcuts
  if (!settings.dictateButtonVisible && dictateState === 'idle') {
    return null;
  }

  const settingsContent = (
    <div className='w-72 flex flex-col gap-3 p-1'>
      <div className='flex items-center justify-between'>
        <span className='text-sm font-medium text-t-primary'>
          {t('conversation.chat.handy.title', { defaultValue: 'Handy Dictate Anywhere' })}
        </span>
        <Tag size='small' color={isRecording ? 'red' : isTranscribing ? 'orange' : 'arcoblue'}>
          {settings.dictateShortcut}
        </Tag>
      </div>

      {lastTranscript && (
        <div className='text-xs text-t-secondary bg-fill-2 rounded px-2 py-1.5 line-clamp-2'>
          &ldquo;{lastTranscript}&rdquo;
        </div>
      )}

      <div className='flex flex-col gap-1'>
        <span className='text-xs text-t-secondary'>
          {t('conversation.chat.handy.shortcutLabel', { defaultValue: 'Dictation Hotkey' })}
        </span>
        <Select
          size='small'
          value={settings.dictateShortcut}
          onChange={(val) => void updateSettings({ dictateShortcut: val as DictateShortcut })}
          options={[
            { value: 'Ctrl+Shift+Space', label: 'Ctrl + Shift + Space' },
            { value: 'Alt+Space', label: 'Alt + Space' },
            { value: 'Ctrl+Shift+D', label: 'Ctrl + Shift + D' },
          ]}
        />
      </div>

      <div className='flex items-center justify-between'>
        <span className='text-xs text-t-primary'>
          {t('conversation.chat.handy.autoSend', { defaultValue: 'Auto-send after dictation' })}
        </span>
        <Switch
          size='small'
          checked={settings.dictateAutoSend}
          onChange={(checked) => void updateSettings({ dictateAutoSend: checked })}
        />
      </div>

      <div className='flex items-center justify-between'>
        <span className='text-xs text-t-primary'>
          {t('conversation.chat.handy.globalHotkey', { defaultValue: 'Global OS Hotkey' })}
        </span>
        <Switch
          size='small'
          checked={settings.dictateGlobalHotkey}
          onChange={(checked) => void updateSettings({ dictateGlobalHotkey: checked })}
        />
      </div>

      <div className='flex items-center justify-between'>
        <span className='text-xs text-t-primary'>
          {t('conversation.chat.handy.showPill', { defaultValue: 'Show Floating Mic Pill' })}
        </span>
        <Switch
          size='small'
          checked={settings.dictateButtonVisible}
          onChange={(checked) => void updateSettings({ dictateButtonVisible: checked })}
        />
      </div>

      <div className='flex flex-col gap-1'>
        <span className='text-xs text-t-secondary'>
          {t('conversation.chat.jarvis.whisperModelLabel', { defaultValue: 'Local Whisper Model' })}
        </span>
        <Select
          size='small'
          value={settings.whisperModel}
          onChange={(val) => void updateSettings({ whisperModel: String(val) })}
          options={[
            { value: 'onnx-community/whisper-tiny', label: 'Whisper Tiny (Fastest)' },
            { value: 'onnx-community/whisper-base', label: 'Whisper Base (Balanced)' },
            { value: 'onnx-community/whisper-small', label: 'Whisper Small (Accurate)' },
          ]}
        />
      </div>
    </div>
  );

  return (
    <div
      data-handy-dictation-overlay
      className='fixed bottom-20 right-5 z-50 flex items-center gap-1.5 rounded-full bg-fill-1 border border-b-base shadow-lg px-2 py-1'
    >
      {isRecording ? (
        <>
          <div className='flex items-center gap-1 px-1.5 h-5' aria-hidden='true'>
            {BAR_HEIGHT_WEIGHTS.map((weight, idx) => {
              const heightPx = Math.max(4, Math.round(4 + audioLevel * weight * 14));
              return (
                <span
                  key={idx}
                  className='w-0.5 rounded-full bg-danger transition-all duration-75'
                  style={{ height: `${heightPx}px` }}
                />
              );
            })}
          </div>
          <span className='text-xs font-medium text-t-primary pr-1'>
            {t('conversation.chat.handy.listening', { defaultValue: 'Listening…' })}
          </span>
          <Tooltip content={t('conversation.chat.handy.stopTooltip', { defaultValue: 'Stop & transcribe' })}>
            <Button
              size='mini'
              shape='circle'
              type='primary'
              status='danger'
              icon={<PauseOne size={13} />}
              onClick={toggleRecording}
              aria-label={t('conversation.chat.handy.stopTooltip', { defaultValue: 'Stop & transcribe' })}
            />
          </Tooltip>
          <Tooltip content={t('conversation.chat.handy.cancelTooltip', { defaultValue: 'Cancel (Esc)' })}>
            <Button
              size='mini'
              shape='circle'
              type='text'
              icon={<Close size={13} />}
              onClick={cancelRecording}
              aria-label={t('conversation.chat.handy.cancelTooltip', { defaultValue: 'Cancel (Esc)' })}
            />
          </Tooltip>
        </>
      ) : isTranscribing ? (
        <div className='flex items-center gap-2 px-2 py-0.5'>
          <span className='w-2 h-2 rounded-full bg-warning animate-pulse' />
          <span className='text-xs font-medium text-t-primary'>
            {t('conversation.chat.handy.transcribing', { defaultValue: 'Transcribing…' })}
          </span>
        </div>
      ) : (
        <>
          <Tooltip
            content={t('conversation.chat.handy.startTooltip', {
              shortcut: settings.dictateShortcut,
              defaultValue: 'Dictate anywhere ({{shortcut}})',
            })}
          >
            <Button size='mini' shape='round' type='text' icon={<Voice size={14} />} onClick={toggleRecording}>
              <span className='text-xs text-t-secondary'>{settings.dictateShortcut}</span>
            </Button>
          </Tooltip>
          <Popover
            trigger='click'
            position='top'
            popupVisible={settingsOpen}
            onVisibleChange={setSettingsOpen}
            content={settingsContent}
          >
            <Tooltip
              content={t('conversation.chat.handy.settingsTooltip', { defaultValue: 'Handy Dictation Settings' })}
            >
              <Button
                size='mini'
                shape='circle'
                type='text'
                icon={<SettingTwo size={13} />}
                aria-label={t('conversation.chat.handy.settingsTooltip', { defaultValue: 'Handy Dictation Settings' })}
              />
            </Tooltip>
          </Popover>
        </>
      )}
    </div>
  );
};
