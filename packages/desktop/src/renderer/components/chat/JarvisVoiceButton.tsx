/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  HandyStatus,
  VoiceComputePreference,
  VoiceModeState,
  VoiceSttEngine,
  VoiceTtsEngine,
} from '@/common/voice/types';
import { DEFAULT_VOICE_SETTINGS, VOICE_TURN_PAUSES_MS } from '@/common/voice/types';
import { useJarvisVoice } from '@/renderer/hooks/system/useJarvisVoice';
import { EDGE_VOICE_OPTIONS, KOKORO_VOICE_OPTIONS, kokoroTtsService } from '@/renderer/services/voice/KokoroTtsService';
import { isElectronDesktop } from '@/renderer/utils/platform';
import { Button, Drawer, Empty, Input, Message, Popover, Select, Switch, Tag, Tooltip } from '@arco-design/web-react';
import { Close, Config, Delete, PauseOne, Voice, VolumeNotice } from '@icon-park/react';
import React, { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

type JarvisVoiceButtonProps = {
  /** Only active/focused conversations may capture mic input or play TTS replies. */
  active?: boolean;
  /** Called before enabling voice so parent views (e.g. parallel team slots) focus this chat. */
  onActivateVoice?: () => void;
  sessionEnabled?: boolean;
  onSessionEnabledChange?: (enabled: boolean) => void;
  rawTranscript?: boolean;
  /** Live/buffered draft text shown in the composer input box. */
  onLiveTranscript?: (text: string | null) => void;
  /** Commits buffered draft text as editable input when auto-send is cancelled. */
  onCommitTranscript?: (transcript: string) => void;
  /** Increment from composer (typing / manual submit) to cancel pending auto-send. */
  cancelAutoSendSignal?: number;
  conversationId?: string;
  latestAssistantMessage?: { id: string; content: string } | null;
  onSendPrompt: (prompt: string, memoryContext?: string) => Promise<void | false> | void;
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
  onSendPrompt,
  onStateChange,
  sessionEnabled,
  onSessionEnabledChange,
  rawTranscript,
  onLiveTranscript,
  onCommitTranscript,
  cancelAutoSendSignal,
}) => {
  const { t, i18n } = useTranslation();
  const seconds = new Intl.NumberFormat(i18n?.language, { style: 'unit', unit: 'second' });
  const backend = useSyncExternalStore(kokoroTtsService.subscribeBackend, kokoroTtsService.getBackend);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [memoryDrawerOpen, setMemoryDrawerOpen] = useState(false);
  const [handyStatus, setHandyStatus] = useState<HandyStatus | null>(null);
  const [handyStatusState, setHandyStatusState] = useState<'idle' | 'loading' | 'ready' | 'error' | 'unavailable'>(
    'idle'
  );
  const [handyStatusError, setHandyStatusError] = useState<string | null>(null);

  const {
    settings,
    voiceState,
    memories,
    lastTranscript,
    listenHint,
    errorMessage,
    isSpeaking,
    isUserSpeaking,
    autoSendRemainingMs,
    cancelAutoSend,
    toggleVoiceMode,
    updateSettings,
    stopSpeaking,
    deleteMemory,
    clearMemories,
  } = useJarvisVoice({
    active,
    conversationId,
    latestAssistantMessage,
    onSendPrompt,
    onLiveTranscript,
    onCommitTranscript,
    cancelAutoSendSignal,
    onStateChange,
    sessionEnabled,
    rawTranscript,
  });

  useEffect(() => {
    if (errorMessage) {
      Message.error(`Jarvis Voice: ${errorMessage}`);
    }
  }, [errorMessage]);

  useEffect(() => {
    if (!isElectronDesktop()) {
      return;
    }
    if (!settingsOpen && !settings.enabled) {
      return;
    }
    if (!window.electronAPI?.voiceGetHandyStatus) {
      setHandyStatusState('unavailable');
      setHandyStatusError('Restart AionUi to activate the Handy IPC bridge.');
      return;
    }
    let active = true;
    setHandyStatusState('loading');
    setHandyStatusError(null);
    void window.electronAPI
      .voiceGetHandyStatus()
      .then((res) => {
        if (!active) return;
        if (res?.success && res.data) {
          setHandyStatus(res.data);
          setHandyStatusState('ready');
        } else {
          setHandyStatusState('error');
          setHandyStatusError(res?.error || 'Could not query Handy status.');
        }
      })
      .catch((err) => {
        if (!active) return;
        setHandyStatusState('error');
        setHandyStatusError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      active = false;
    };
  }, [settingsOpen, settings.enabled]);

  if (!isElectronDesktop()) {
    return null;
  }

  const stateLabel = t(`conversation.chat.jarvis.state.${voiceState}`, {
    defaultValue: voiceState,
  });

  const settingsContent = (
    <div className='w-72 flex flex-col gap-3 p-1'>
      <div className='flex items-center justify-between'>
        <span className='text-sm font-medium text-t-primary'>
          {t('conversation.chat.jarvis.title', { defaultValue: 'Jarvis Local Voice' })}
        </span>
        <Tag color={STATE_COLOR_MAP[voiceState]} size='small'>
          {stateLabel}
        </Tag>
      </div>

      {lastTranscript && (
        <div className='text-xs text-t-secondary bg-fill-2 rounded px-2 py-1.5 line-clamp-2'>
          &ldquo;{lastTranscript}&rdquo;
        </div>
      )}

      {errorMessage && <div className='text-xs text-danger bg-fill-2 rounded px-2 py-1.5'>{errorMessage}</div>}

      <div className='flex items-center justify-between'>
        <span className='text-xs text-t-primary'>
          {t('conversation.chat.jarvis.handsFree', { defaultValue: 'Hands-Free VAD' })}
        </span>
        <Switch
          size='small'
          checked={settings.handsFree}
          onChange={(checked) => void updateSettings({ handsFree: checked })}
        />
      </div>

      <div className='flex items-center justify-between'>
        <span className='text-xs text-t-primary'>
          {t('conversation.chat.jarvis.wakeWord', { defaultValue: 'Wake Word (“Hey Jarvis”)' })}
        </span>
        <Switch
          size='small'
          aria-label={t('conversation.chat.jarvis.wakeWord', { defaultValue: 'Wake Word (“Hey Jarvis”)' })}
          checked={settings.wakeWordEnabled === true}
          disabled={!settings.handsFree}
          onChange={(wakeWordEnabled) => void updateSettings({ wakeWordEnabled })}
        />
      </div>

      <div className='flex items-center justify-between'>
        <span className='text-xs text-t-primary'>
          {t('conversation.chat.jarvis.submitMode', { defaultValue: 'Voice Submit' })}
        </span>
        <Select
          size='small'
          aria-label={t('conversation.chat.jarvis.submitMode', { defaultValue: 'Voice Submit' })}
          value={settings.autoSubmit === false ? 'manual' : 'auto'}
          disabled={!settings.handsFree}
          onChange={(mode) => void updateSettings({ autoSubmit: mode !== 'manual' })}
          options={[
            {
              value: 'auto',
              label: t('conversation.chat.jarvis.submitModeAuto', { defaultValue: 'Auto Submit' }),
            },
            {
              value: 'manual',
              label: t('conversation.chat.jarvis.submitModeManual', { defaultValue: 'Manual Submit' }),
            },
          ]}
        />
      </div>

      <div className='flex items-center justify-between'>
        <span className='text-xs text-t-primary'>{t('conversation.chat.jarvis.waitForOver')}</span>
        <Switch
          size='small'
          aria-label={t('conversation.chat.jarvis.waitForOver')}
          checked={settings.waitForOver === true}
          disabled={!settings.handsFree || settings.autoSubmit === false}
          onChange={(waitForOver) => void updateSettings({ waitForOver })}
        />
      </div>

      <div className='flex items-center justify-between'>
        <span className='text-xs text-t-primary'>{t('conversation.chat.jarvis.turnPause')}</span>
        <Select
          size='small'
          aria-label={t('conversation.chat.jarvis.turnPause')}
          value={settings.turnPauseMs ?? DEFAULT_VOICE_SETTINGS.turnPauseMs}
          disabled={!settings.handsFree || settings.waitForOver}
          onChange={(turnPauseMs) => void updateSettings({ turnPauseMs })}
          options={VOICE_TURN_PAUSES_MS.map((value) => ({ value, label: seconds.format(value / 1000) }))}
        />
      </div>

      <div className='flex items-center justify-between'>
        <span className='text-xs text-t-primary'>
          {t('conversation.chat.jarvis.autoSpeak', { defaultValue: 'Speak Replies (Kokoro)' })}
        </span>
        <Switch
          size='small'
          checked={settings.autoSpeak}
          onChange={(checked) => void updateSettings({ autoSpeak: checked })}
        />
      </div>

      <div className='flex items-center justify-between'>
        <span className='text-xs text-t-primary'>{t('conversation.chat.jarvis.bargeIn')}</span>
        <Switch
          size='small'
          checked={settings.bargeIn}
          onChange={(checked) => void updateSettings({ bargeIn: checked })}
        />
      </div>

      <div className='flex items-center justify-between'>
        <span className='text-xs text-t-primary'>
          {t('conversation.chat.jarvis.adaptiveMemory', { defaultValue: 'Learn & Adapt' })}
        </span>
        <Switch
          size='small'
          checked={settings.adaptiveMemoryEnabled}
          onChange={(checked) => void updateSettings({ adaptiveMemoryEnabled: checked })}
        />
      </div>

      <div className='flex flex-col gap-1'>
        <span className='text-xs text-t-secondary'>
          {t('conversation.chat.jarvis.sttEngineLabel', { defaultValue: 'Speech Recognition' })}
        </span>
        <Select
          size='small'
          value={settings.sttEngine}
          onChange={(val) => void updateSettings({ sttEngine: val as VoiceSttEngine })}
          options={[
            { value: 'handy', label: 'Handy / Nemotron 3.5 (Recommended)' },
            { value: 'sidecar', label: 'Native Sidecar / Nemotron (HTTP)' },
            { value: 'local', label: '100% Local (Whisper ONNX)' },
            { value: 'gemini', label: 'Google Gemini Audio (Best Hindi/Hinglish)' },
          ]}
        />
      </div>

      {settings.sttEngine === 'handy' ? (
        <div className='flex flex-col gap-2 bg-fill-2 rounded p-2'>
          <div className='flex items-center justify-between gap-2'>
            <span className='text-xs font-medium text-t-primary'>Handy Nemotron Status</span>
            <Tag
              size='small'
              color={
                handyStatusState === 'loading' || handyStatusState === 'idle'
                  ? 'gray'
                  : handyStatusState === 'unavailable' || handyStatusState === 'error'
                    ? 'red'
                    : handyStatus?.running
                      ? 'green'
                      : handyStatus?.installed
                        ? 'arcoblue'
                        : 'orange'
              }
            >
              {handyStatusState === 'loading' || handyStatusState === 'idle'
                ? 'Checking...'
                : handyStatusState === 'unavailable'
                  ? 'Restart App'
                  : handyStatusState === 'error'
                    ? 'Check Failed'
                    : handyStatus?.running
                      ? 'Running'
                      : handyStatus?.installed
                        ? 'Installed'
                        : 'Not Installed'}
            </Tag>
          </div>
          {handyStatusError && <div className='text-11px text-danger'>{handyStatusError}</div>}
          <div className='flex items-center justify-between gap-2 text-11px text-t-secondary'>
            <span>Listening: Nemotron 3.5 Q8_0</span>
            <span>Speaking: {settings.ttsEngine === 'edge' ? 'Edge TTS' : 'Kokoro-82M'}</span>
          </div>
          <div className='text-11px text-t-tertiary'>
            In-app mic uses a Nemotron HTTP sidecar when running, or falls back to local Whisper automatically.
          </div>
          {handyStatus?.suggestedModels && handyStatus.suggestedModels.length > 0 && (
            <div className='flex flex-col gap-1.5 pt-1 border-t border-t-solid border-b-base'>
              <span className='text-11px font-medium text-t-secondary'>Suggested Models</span>
              {handyStatus.suggestedModels.map((model) => (
                <div key={model.id} className='flex items-center justify-between gap-2 text-11px'>
                  <div className='flex flex-col min-w-0'>
                    <span className='text-t-primary truncate' title={model.description}>
                      {model.name}
                    </span>
                    <span className='text-t-tertiary'>
                      {model.sizeLabel} · {model.languages}
                    </span>
                  </div>
                  {model.installed ? (
                    <Tag size='small' color='green'>
                      Ready
                    </Tag>
                  ) : (
                    <a
                      href={model.downloadUrl}
                      target='_blank'
                      rel='noreferrer'
                      className='text-primary hover:underline shrink-0'
                    >
                      Download
                    </a>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : settings.sttEngine === 'local' ? (
        <div className='flex flex-col gap-1'>
          <span className='text-xs text-t-secondary'>
            {t('conversation.chat.jarvis.whisperModelLabel', { defaultValue: 'Local Model' })}
          </span>
          <Select
            size='small'
            value={settings.whisperModel}
            onChange={(val) => void updateSettings({ whisperModel: String(val) })}
            options={[
              {
                value: 'onnx-community/whisper-large-v3-turbo',
                label: 'Whisper Large v3 Turbo (Best Hindi/Hinglish)',
              },
              { value: 'onnx-community/whisper-small', label: 'Whisper Small (Balanced Hindi/Hinglish)' },
              { value: 'onnx-community/whisper-base', label: 'Whisper Base (Fastest)' },
            ]}
          />
        </div>
      ) : settings.sttEngine === 'sidecar' ? (
        <div className='flex flex-col gap-2'>
          <div className='flex flex-col gap-1'>
            <span className='text-xs text-t-secondary'>Sidecar Endpoint</span>
            <Input
              size='small'
              value={settings.sidecarEndpoint ?? DEFAULT_VOICE_SETTINGS.sidecarEndpoint}
              placeholder='http://127.0.0.1:8178/inference'
              onChange={(val) => void updateSettings({ sidecarEndpoint: val })}
            />
          </div>
          <div className='flex flex-col gap-1'>
            <span className='text-xs text-t-secondary'>Sidecar Model</span>
            <Select
              size='small'
              value={settings.sidecarModel ?? DEFAULT_VOICE_SETTINGS.sidecarModel}
              onChange={(val) => void updateSettings({ sidecarModel: String(val) })}
              options={[
                {
                  value: 'nvidia/nemotron-3.5-asr-streaming-0.6b',
                  label: 'Nemotron 3.5 ASR Streaming 0.6B',
                },
                { value: 'nvidia/parakeet-tdt-0.6b-v3', label: 'Parakeet TDT 0.6B v3' },
                { value: 'whisper-large-v3-turbo', label: 'Whisper Large v3 Turbo (whisper.cpp)' },
              ]}
            />
          </div>
        </div>
      ) : (
        <div className='flex flex-col gap-1'>
          <span className='text-xs text-t-secondary'>
            {t('conversation.chat.jarvis.geminiKeyLabel', { defaultValue: 'Gemini API Key (optional if env set)' })}
          </span>
          <Input.Password
            size='small'
            value={settings.geminiApiKey ?? ''}
            placeholder='AIza...'
            onChange={(val) => void updateSettings({ geminiApiKey: val })}
          />
        </div>
      )}

      <div className='flex flex-col gap-1'>
        <span className='text-xs text-t-secondary'>
          {t('conversation.chat.jarvis.languageLabel', { defaultValue: 'Speech Language' })}
        </span>
        <Select
          size='small'
          value={settings.language}
          onChange={(val) => void updateSettings({ language: String(val) })}
          options={[
            { value: 'auto', label: 'Auto (Hindi + English)' },
            { value: 'hi', label: 'Hindi / Hinglish (हिन्दी)' },
            { value: 'en', label: 'English' },
          ]}
        />
      </div>

      <div className='flex flex-col gap-1'>
        <span className='text-xs text-t-secondary'>
          {t('conversation.chat.jarvis.ttsEngineLabel', { defaultValue: 'Voice Engine' })}
        </span>
        <Select
          size='small'
          value={settings.ttsEngine ?? 'edge'}
          onChange={(val) => void updateSettings({ ttsEngine: val as VoiceTtsEngine })}
          options={[
            { value: 'edge', label: 'Edge Neural (Free · Natural Hindi + English)' },
            { value: 'kokoro', label: 'Kokoro Local (100% Offline · English)' },
          ]}
        />
      </div>

      <div className='flex flex-col gap-1'>
        <span className='text-xs text-t-secondary'>
          {t('conversation.chat.jarvis.voiceLabel', { defaultValue: 'Voice' })}
        </span>
        {(settings.ttsEngine ?? 'edge') === 'edge' ? (
          <Select
            size='small'
            value={settings.edgeVoice ?? DEFAULT_VOICE_SETTINGS.edgeVoice}
            onChange={(val) => void updateSettings({ edgeVoice: String(val) })}
            options={EDGE_VOICE_OPTIONS}
          />
        ) : (
          <Select
            size='small'
            value={settings.kokoroVoice}
            onChange={(val) => void updateSettings({ kokoroVoice: String(val) })}
            options={KOKORO_VOICE_OPTIONS}
          />
        )}
      </div>

      <div className='flex flex-col gap-1'>
        <span className='text-xs text-t-secondary'>{t('conversation.chat.jarvis.compute.label')}</span>
        <Select
          size='small'
          aria-label={t('conversation.chat.jarvis.compute.label')}
          value={settings.localComputePreference}
          onChange={(value: VoiceComputePreference) => void updateSettings({ localComputePreference: value })}
          options={[
            { value: 'cpu', label: t('conversation.chat.jarvis.compute.cpu') },
            { value: 'auto', label: t('conversation.chat.jarvis.compute.auto') },
            { value: 'gpu', label: t('conversation.chat.jarvis.compute.gpu') },
          ]}
        />
        {backend !== 'idle' && (
          <span className='text-xs text-t-secondary'>{t(`conversation.chat.jarvis.compute.${backend}`)}</span>
        )}
      </div>

      <div className='flex items-center justify-between pt-1 border-t border-border-1'>
        <Button
          size='mini'
          type='text'
          onClick={() => {
            setSettingsOpen(false);
            setMemoryDrawerOpen(true);
          }}
        >
          {t('conversation.chat.jarvis.viewMemories', {
            defaultValue: `Learned Memories (${memories.length})`,
            count: memories.length,
          })}
        </Button>

        {isSpeaking && (
          <Button size='mini' type='outline' status='warning' icon={<PauseOne size={14} />} onClick={stopSpeaking}>
            {t('conversation.chat.jarvis.stopSpeaking', { defaultValue: 'Mute' })}
          </Button>
        )}
      </div>
    </div>
  );

  return (
    <>
      <div className='flex items-center gap-0.5 min-w-0 max-w-full'>
        <Tooltip
          content={
            settings.enabled
              ? t('conversation.chat.jarvis.disableTooltip', {
                  defaultValue: `Jarvis Voice: ${stateLabel} (Click to stop)`,
                  state: stateLabel,
                })
              : t('conversation.chat.jarvis.enableTooltip', {
                  defaultValue: 'Enable Jarvis Local Voice Mode',
                })
          }
        >
          <Button
            type={settings.enabled ? 'primary' : 'text'}
            status={voiceState === 'error' ? 'danger' : undefined}
            size='small'
            shape='circle'
            className={
              !settings.enabled
                ? '!size-28px !p-0 text-t-secondary hover:text-t-primary shrink-0'
                : '!size-28px !p-0 shrink-0'
            }
            onClick={() => {
              if (!settings.enabled) {
                onActivateVoice?.();
              }
              if (onSessionEnabledChange) {
                onSessionEnabledChange(!settings.enabled);
              } else {
                void toggleVoiceMode();
              }
            }}
            icon={isSpeaking ? <VolumeNotice size={15} /> : <Voice size={15} />}
            aria-label={t('conversation.chat.jarvis.title', { defaultValue: 'Jarvis Local Voice' })}
            data-testid='jarvis-voice-toggle'
          />
        </Tooltip>

        {settings.enabled && autoSendRemainingMs !== null ? (
          <Tooltip content={t('conversation.chat.jarvis.cancelAutoSendTooltip')}>
            <Button
              type='outline'
              status='warning'
              size='mini'
              shape='round'
              className='mx-0.5 flex items-center gap-1 min-w-0 max-w-160px truncate'
              onClick={() => cancelAutoSend(true)}
              aria-live='polite'
              data-testid='jarvis-auto-send-countdown'
              icon={<Close size={12} />}
            >
              {t('conversation.chat.jarvis.sendingIn', {
                seconds: Math.max(1, Math.ceil(autoSendRemainingMs / 1000)),
              })}{' '}
              · {t('conversation.chat.jarvis.cancelAutoSend')}
            </Button>
          </Tooltip>
        ) : (
          settings.enabled && (
            <Tag
              size='small'
              color={
                isUserSpeaking
                  ? 'green'
                  : voiceState === 'listening' && listenHint
                    ? 'orange'
                    : STATE_COLOR_MAP[voiceState]
              }
              className='mx-0.5 select-none min-w-0 max-w-140px overflow-hidden text-ellipsis whitespace-nowrap'
            >
              {isUserSpeaking
                ? t('conversation.chat.jarvis.hearing', { defaultValue: 'Hearing you...' })
                : voiceState === 'listening' && listenHint
                  ? listenHint
                  : stateLabel}
            </Tag>
          )
        )}

        <Popover
          trigger='click'
          position='top'
          popupVisible={settingsOpen}
          onVisibleChange={setSettingsOpen}
          content={settingsContent}
        >
          <Button
            type='text'
            size='mini'
            shape='circle'
            className='!size-28px !p-0 text-t-secondary hover:text-t-primary shrink-0'
            icon={<Config size={15} />}
            aria-label={t('conversation.chat.jarvis.settingsTooltip', { defaultValue: 'Jarvis Voice Settings' })}
            data-testid='jarvis-voice-settings'
          />
        </Popover>
      </div>

      <Drawer
        title={t('conversation.chat.jarvis.memoriesTitle', { defaultValue: 'Jarvis Learned Memories' })}
        visible={memoryDrawerOpen}
        onCancel={() => setMemoryDrawerOpen(false)}
        footer={
          memories.length > 0 ? (
            <Button status='danger' size='small' onClick={() => void clearMemories()}>
              {t('conversation.chat.jarvis.clearMemories', { defaultValue: 'Clear All Memories' })}
            </Button>
          ) : null
        }
        width={420}
      >
        {memories.length === 0 ? (
          <Empty
            description={t('conversation.chat.jarvis.noMemories', {
              defaultValue: 'Talk naturally — Jarvis will remember your preferences and habits here.',
            })}
          />
        ) : (
          <div className='flex flex-col gap-2'>
            {memories.map((mem) => (
              <div
                key={mem.id}
                className='flex items-start justify-between gap-2 p-2.5 rounded bg-fill-2 border border-border-1'
              >
                <div className='flex flex-col gap-1 min-w-0'>
                  <div className='flex items-center gap-1.5'>
                    <Tag size='small' color='arcoblue'>
                      {mem.category}
                    </Tag>
                    <span className='text-xs text-t-secondary'>×{mem.hitCount}</span>
                  </div>
                  <span className='text-sm text-t-primary break-words'>{mem.content}</span>
                </div>
                <Button
                  type='text'
                  size='mini'
                  status='danger'
                  icon={<Delete size={14} />}
                  onClick={() => void deleteMemory(mem.id)}
                  aria-label={t('common.delete', { defaultValue: 'Delete' })}
                />
              </div>
            ))}
          </div>
        )}
      </Drawer>
    </>
  );
};

const JarvisVoiceButton: React.FC<JarvisVoiceButtonProps> = (props) => {
  const captureBlocked = useContext(JarvisVoiceCaptureBlockedContext);
  return captureBlocked && props.sessionEnabled === undefined ? null : <JarvisVoiceControls {...props} />;
};

export default JarvisVoiceButton;
