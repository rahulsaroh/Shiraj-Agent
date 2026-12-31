/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useHandyAutoSendSetting, useHandyMicInput } from '@/renderer/hooks/system/useHandyMicInput';
import { Button, Message, Popover, Switch, Tag, Tooltip } from '@arco-design/web-react';
import { Close, Config, Square, Voice } from '@icon-park/react';
import React, { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

type HandyMicButtonProps = {
  conversationId?: string;
  getDraft?: () => string;
  onDraftChange?: (value: string) => void;
  onSend: (transcript: string) => Promise<unknown> | unknown;
  disabled?: boolean;
};

/**
 * In-app microphone button that streams raw audio incrementally through
 * Handy's selected streaming GGUF model (`transcribe-cpp`) when available
 * (or falls back to Web Speech API), auto-writes live words directly into the
 * chat input box, and either auto-submits the finalized transcript via `onSend`
 * or leaves it in the input for review depending on the persisted
 * `dictateAutoSend` toggle. Always stays visible so users never lose access
 * to voice dictation or its status.
 */
const HandyMicButton: React.FC<HandyMicButtonProps> = ({
  conversationId,
  getDraft,
  onDraftChange,
  onSend,
  disabled = false,
}) => {
  const { t } = useTranslation();
  const [autoSend, setAutoSend] = useHandyAutoSendSetting();
  const [settingsOpen, setSettingsOpen] = useState(false);

  const handleError = useCallback((message: string) => {
    if (message.includes('restarted to load the updated preload bridge')) {
      Message.warning(message);
    } else {
      Message.error(message);
    }
  }, []);

  const { state, backendMode, liveText, toggle, cancel } = useHandyMicInput({
    conversationId,
    autoSend,
    getDraft,
    onDraftChange,
    onSend,
    onError: handleError,
  });

  const isRecording = state === 'recording';
  const isTranscribing = state === 'transcribing';
  const isUnavailable = backendMode === 'unavailable';
  const isBrowserFallback = backendMode === 'browser';

  const tooltip = isRecording
    ? autoSend
      ? t('conversation.chat.handyMic.finishAndSend', { defaultValue: 'Finish & send (Handy)' })
      : t('conversation.chat.handyMic.finishAndInsert', { defaultValue: 'Finish & keep in input (Handy)' })
    : isTranscribing
      ? t('conversation.chat.handyMic.transcribing', { defaultValue: 'Finalizing with Handy...' })
      : isUnavailable
        ? t('conversation.chat.handyMic.restartRequired', {
            defaultValue: 'Handy live streaming needs an app restart to load the updated bridge',
          })
        : autoSend
          ? t('conversation.chat.handyMic.start', {
              defaultValue: 'Dictate with Handy (auto-writes & auto-sends after pause or second click; Esc to cancel)',
            })
          : t('conversation.chat.handyMic.startManual', {
              defaultValue: 'Dictate with Handy (auto-writes into input; auto-send off; Esc to cancel)',
            });

  const popoverContent = (
    <div className='w-260px flex flex-col gap-10px p-4px'>
      <div className='flex items-center justify-between'>
        <span className='font-semibold text-13px text-t-primary'>
          {t('conversation.chat.handyMic.settingsTitle', { defaultValue: 'Handy Voice Dictation' })}
        </span>
        <Tag size='small' color={autoSend ? 'green' : 'gray'}>
          {autoSend
            ? t('conversation.chat.handyMic.autoSendOn', { defaultValue: 'Auto-send ON' })
            : t('conversation.chat.handyMic.autoSendOff', { defaultValue: 'Auto-send OFF' })}
        </Tag>
      </div>
      {isUnavailable && (
        <div className='text-11.5px text-warning-6 leading-16px' data-testid='handy-mic-backend-warning'>
          {t('conversation.chat.handyMic.restartRequiredHint', {
            defaultValue: 'Restart the desktop app to activate Handy live streaming.',
          })}
        </div>
      )}
      {isBrowserFallback && (
        <div className='text-11.5px text-t-secondary leading-16px' data-testid='handy-mic-backend-fallback'>
          {t('conversation.chat.handyMic.browserFallbackHint', {
            defaultValue:
              'Using browser speech recognition fallback. Restart the desktop app for local Handy streaming.',
          })}
        </div>
      )}
      <div className='flex items-center justify-between gap-8px'>
        <span className='text-12px text-t-primary'>
          {t('conversation.chat.handyMic.autoSendLabel', { defaultValue: 'Auto-send after speaking' })}
        </span>
        <Switch
          size='small'
          checked={autoSend}
          onChange={setAutoSend}
          aria-label={t('conversation.chat.handyMic.autoSendLabel', { defaultValue: 'Auto-send after speaking' })}
          data-testid='handy-mic-autosend-switch'
        />
      </div>
      <div className='text-11.5px text-t-secondary leading-16px'>
        {autoSend
          ? t('conversation.chat.handyMic.autoSendOnHint', {
              defaultValue: 'Words auto-write into the chat box and send automatically after you pause.',
            })
          : t('conversation.chat.handyMic.autoSendOffHint', {
              defaultValue: 'Words auto-write into the chat box so you can review or edit before sending.',
            })}
      </div>
    </div>
  );

  return (
    <div className='inline-flex items-center gap-2px'>
      {(isRecording || isTranscribing) && liveText && (
        <Tag
          size='small'
          color='arcoblue'
          role='status'
          aria-live='polite'
          data-testid='handy-mic-live-text'
          className='max-w-260px truncate'
        >
          {liveText}
        </Tag>
      )}
      <Tooltip content={tooltip}>
        <Button
          shape='circle'
          size='small'
          type={isRecording ? 'primary' : 'text'}
          status={isRecording ? 'danger' : state === 'error' || isUnavailable ? 'warning' : 'default'}
          loading={isTranscribing}
          disabled={disabled || isTranscribing}
          aria-label={tooltip}
          data-testid='handy-mic-button'
          icon={isRecording ? <Square size={14} theme='filled' /> : <Voice size={16} />}
          onClick={toggle}
        />
      </Tooltip>
      <Popover
        trigger='click'
        position='top'
        popupVisible={settingsOpen}
        onVisibleChange={setSettingsOpen}
        content={popoverContent}
      >
        <Tooltip content={t('conversation.chat.handyMic.settingsTooltip', { defaultValue: 'Handy dictation options' })}>
          <Button
            shape='circle'
            size='mini'
            type='text'
            aria-label={t('conversation.chat.handyMic.settingsTooltip', { defaultValue: 'Handy dictation options' })}
            data-testid='handy-mic-settings-button'
            icon={<Config size={12} />}
            className='!w-20px !h-20px !p-0 text-t-secondary hover:text-t-primary'
          />
        </Tooltip>
      </Popover>
      {(isRecording || isTranscribing) && (
        <Tooltip content={t('conversation.chat.handyMic.cancel', { defaultValue: 'Cancel recording' })}>
          <Button
            shape='circle'
            size='small'
            type='text'
            aria-label={t('conversation.chat.handyMic.cancel', { defaultValue: 'Cancel recording' })}
            data-testid='handy-mic-cancel-button'
            icon={<Close size={13} />}
            onClick={cancel}
          />
        </Tooltip>
      )}
    </div>
  );
};

export default HandyMicButton;
