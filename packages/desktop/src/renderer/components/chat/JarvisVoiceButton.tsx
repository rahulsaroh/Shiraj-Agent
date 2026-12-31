/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { VoiceComputePreference, VoiceModeState, VoiceTtsEngine } from '@/common/voice/types';
import { DEFAULT_VOICE_SETTINGS } from '@/common/voice/types';
import { useJarvisVoice } from '@/renderer/hooks/system/useJarvisVoice';
import { EDGE_VOICE_OPTIONS, KOKORO_VOICE_OPTIONS, kokoroTtsService } from '@/renderer/services/voice/KokoroTtsService';
import { isElectronDesktop } from '@/renderer/utils/platform';
import { Button, Popover, Select, Switch, Tag, Tooltip } from '@arco-design/web-react';
import { Config, PauseOne, VolumeNotice } from '@icon-park/react';
import React, { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

type JarvisVoiceButtonProps = {
  /** Only active/focused conversations may play TTS replies. */
  active?: boolean;
  /** Called before enabling voice output so parent views focus this chat. */
  onActivateVoice?: () => void;
  sessionEnabled?: boolean;
  onSessionEnabledChange?: (enabled: boolean) => void;
  /** Retained for caller compatibility; speech input is handled externally by Handy. */
  rawTranscript?: boolean;
  onLiveTranscript?: (text: string | null) => void;
  onCommitTranscript?: (transcript: string) => void;
  cancelAutoSendSignal?: number;
  conversationId?: string;
  latestAssistantMessage?: { id: string; content: string } | null;
  onSendPrompt?: (prompt: string, memoryContext?: string) => Promise<void | false> | void;
  onStateChange?: (state: {
    voiceState: VoiceModeState;
    isUserSpeaking: boolean;
    isSpeaking: boolean;
    lastTranscript: string;
  }) => void;
};

const STATE_COLOR_MAP: Record<VoiceModeState, string> = {
  idle: 'gray',
  listening: 'arcoblue',
  transcribing: 'orange',
  thinking: 'purple',
  speaking: 'green',
  error: 'red',
};

export const JarvisVoiceCaptureBlockedContext = createContext(false);

const JarvisVoiceControls: React.FC<JarvisVoiceButtonProps> = ({
  active = true,
  onActivateVoice,
  conversationId,
  latestAssistantMessage,
  onStateChange,
  sessionEnabled,
  onSessionEnabledChange,
}) => {
  const { t } = useTranslation();
  const backend = useSyncExternalStore(kokoroTtsService.subscribeBackend, kokoroTtsService.getBackend);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const { settings, voiceState, isSpeaking, toggleVoiceMode, updateSettings, stopSpeaking } = useJarvisVoice({
    active,
    conversationId,
    latestAssistantMessage,
    onStateChange,
    sessionEnabled,
  });

  useEffect(() => {
    if (!isElectronDesktop()) {
      return;
    }
    if (settings.autoSpeak && settings.enabled && settings.ttsEngine === 'edge') {
      void window.electronAPI?.voiceWarmup?.().catch(() => {});
    }
  }, [settings.autoSpeak, settings.enabled, settings.ttsEngine]);

  if (!isElectronDesktop()) {
    return null;
  }

  const stateLabel = t(`conversation.chat.jarvis.state.${voiceState}`, {
    defaultValue: isSpeaking ? 'Speaking...' : 'Voice Replies Off',
  });

  const handleToggle = () => {
    if (onSessionEnabledChange) {
      if (!sessionEnabled) {
        onActivateVoice?.();
      }
      onSessionEnabledChange(!sessionEnabled);
      return;
    }
    if (!settings.enabled) {
      onActivateVoice?.();
    }
    void toggleVoiceMode();
  };

  const popoverContent = (
    <div className='w-300px flex flex-col gap-12px p-4px'>
      <div className='flex items-center justify-between'>
        <span className='font-semibold text-14px text-t-primary'>
          {t('conversation.chat.jarvis.outputTitle', { defaultValue: 'Voice Replies (TTS)' })}
        </span>
        <Tag size='small' color={STATE_COLOR_MAP[voiceState] ?? 'gray'}>
          {stateLabel}
        </Tag>
      </div>

      <div className='text-12px text-t-secondary'>
        {t('conversation.chat.jarvis.handyInputHint', {
          defaultValue: 'Speech input is handled by the official Handy app (Settings → System → Companion Apps).',
        })}
      </div>

      <div className='flex items-center justify-between'>
        <span className='text-13px text-t-primary'>
          {t('conversation.chat.jarvis.autoSpeak', { defaultValue: 'Speak Replies' })}
        </span>
        <Switch
          size='small'
          checked={settings.autoSpeak}
          onChange={(checked) => void updateSettings({ autoSpeak: checked })}
        />
      </div>

      <div className='flex flex-col gap-4px'>
        <span className='text-12px text-t-secondary'>
          {t('conversation.chat.jarvis.ttsEngineLabel', { defaultValue: 'Voice Engine' })}
        </span>
        <Select
          size='small'
          value={settings.ttsEngine ?? 'edge'}
          onChange={(val) => void updateSettings({ ttsEngine: val as VoiceTtsEngine })}
          options={[
            { label: 'Edge TTS (Online)', value: 'edge' },
            { label: 'Kokoro-82M (Local)', value: 'kokoro' },
          ]}
        />
      </div>

      {(settings.ttsEngine ?? 'edge') === 'edge' ? (
        <div className='flex flex-col gap-4px'>
          <span className='text-12px text-t-secondary'>
            {t('conversation.chat.jarvis.edgeVoiceLabel', { defaultValue: 'Edge Voice' })}
          </span>
          <Select
            size='small'
            value={settings.edgeVoice ?? DEFAULT_VOICE_SETTINGS.edgeVoice}
            onChange={(val) => void updateSettings({ edgeVoice: String(val) })}
            options={EDGE_VOICE_OPTIONS.map((v) => ({ label: v.label, value: v.value }))}
          />
        </div>
      ) : (
        <>
          <div className='flex flex-col gap-4px'>
            <span className='text-12px text-t-secondary'>
              {t('conversation.chat.jarvis.kokoroVoiceLabel', { defaultValue: 'Kokoro Voice' })}
            </span>
            <Select
              size='small'
              value={settings.kokoroVoice ?? DEFAULT_VOICE_SETTINGS.kokoroVoice}
              onChange={(val) => void updateSettings({ kokoroVoice: String(val) })}
              options={KOKORO_VOICE_OPTIONS.map((v) => ({ label: v.label, value: v.value }))}
            />
          </div>
          <div className='flex flex-col gap-4px'>
            <span className='text-12px text-t-secondary'>
              {t('conversation.chat.jarvis.compute.label', { defaultValue: 'Speech synthesis compute' })}
            </span>
            <Select
              size='small'
              value={settings.localComputePreference ?? 'auto'}
              onChange={(val) => void updateSettings({ localComputePreference: val as VoiceComputePreference })}
              options={[
                {
                  label: t('conversation.chat.jarvis.compute.auto', { defaultValue: 'Automatic (prefer GPU)' }),
                  value: 'auto',
                },
                {
                  label: t('conversation.chat.jarvis.compute.gpu', { defaultValue: 'Prefer GPU (experimental)' }),
                  value: 'gpu',
                },
                { label: t('conversation.chat.jarvis.compute.cpu', { defaultValue: 'CPU' }), value: 'cpu' },
              ]}
            />
            {backend && (
              <span className='text-11px text-t-tertiary'>
                {t(`conversation.chat.jarvis.compute.${backend}`, { defaultValue: `Last used: ${backend}` })}
              </span>
            )}
          </div>
        </>
      )}

      {isSpeaking && (
        <Button size='small' icon={<PauseOne size={14} />} onClick={stopSpeaking}>
          {t('conversation.chat.jarvis.stopSpeaking', { defaultValue: 'Stop Speaking' })}
        </Button>
      )}
    </div>
  );

  return (
    <div className='inline-flex items-center gap-4px'>
      <Tooltip
        content={
          settings.enabled
            ? stateLabel
            : t('conversation.chat.jarvis.enableReplies', { defaultValue: 'Enable Voice Replies (TTS)' })
        }
      >
        <Button
          shape='circle'
          size='small'
          type={settings.enabled ? 'primary' : 'text'}
          aria-label={t('conversation.chat.jarvis.outputTitle', { defaultValue: 'Voice Replies (TTS)' })}
          icon={<VolumeNotice size={16} />}
          onClick={handleToggle}
        />
      </Tooltip>
      <Popover
        trigger='click'
        position='top'
        popupVisible={settingsOpen}
        onVisibleChange={setSettingsOpen}
        content={popoverContent}
      >
        <Button
          shape='circle'
          size='small'
          type='text'
          aria-label={t('conversation.chat.jarvis.settings', { defaultValue: 'Voice Reply Settings' })}
          icon={<Config size={14} />}
        />
      </Popover>
    </div>
  );
};

const JarvisVoiceButton: React.FC<JarvisVoiceButtonProps> = (props) => {
  const captureBlocked = useContext(JarvisVoiceCaptureBlockedContext);
  return captureBlocked && props.sessionEnabled === undefined ? null : <JarvisVoiceControls {...props} />;
};

export default JarvisVoiceButton;
