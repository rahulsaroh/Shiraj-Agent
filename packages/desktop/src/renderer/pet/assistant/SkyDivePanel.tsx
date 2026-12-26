/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { SkyDivePhase } from '@/common/desktopControl';
import { Alert, Button, Input, Tag, Tooltip } from '@arco-design/web-react';
import { Caution, Close, PauseOne, Play, Send, Square, Voice, VolumeNotice } from '@icon-park/react';
import React from 'react';
import { useTranslation } from 'react-i18next';
import styles from './PetAssistant.module.css';
import { SkyDiveSettingsPopover } from './SkyDiveSettingsPopover';
import { SkyDiveStepFeed } from './SkyDiveStepFeed';
import type { useSkyDiveSession } from './useSkyDiveSession';

const WAVE_WEIGHTS = [0.45, 0.8, 1, 0.75, 0.5];

const PHASE_KEY: Record<SkyDivePhase, string> = {
  idle: 'pet.skyDive.phaseIdle',
  observing: 'pet.skyDive.phaseObserving',
  planning: 'pet.skyDive.phasePlanning',
  awaiting_approval: 'pet.skyDive.phaseAwaitingApproval',
  acting: 'pet.skyDive.phaseActing',
  verifying: 'pet.skyDive.phaseVerifying',
  paused: 'pet.skyDive.phasePaused',
  completed: 'pet.skyDive.phaseCompleted',
  failed: 'pet.skyDive.phaseFailed',
  aborted: 'pet.skyDive.phaseAborted',
};

const PHASE_COLOR: Record<SkyDivePhase, string> = {
  idle: 'gray',
  observing: 'arcoblue',
  planning: 'arcoblue',
  awaiting_approval: 'orange',
  acting: 'green',
  verifying: 'arcoblue',
  paused: 'orange',
  completed: 'green',
  failed: 'red',
  aborted: 'red',
};

type SkyDivePanelProps = {
  controller: ReturnType<typeof useSkyDiveSession>;
  isCompact: boolean;
};

export const SkyDivePanel: React.FC<SkyDivePanelProps> = ({ controller, isCompact }) => {
  const { t } = useTranslation();
  const {
    capabilities,
    isDesktopControlEnabled,
    isSupported,
    emergencyAborted,
    emergencyHotkey,
    settings,
    visionModels,
    session,
    pausedQuestion,
    pendingApproval,
    isRunning,
    isPaused,
    listening,
    setListening,
    liveTranscript,
    draft,
    updateDraft,
    submitDraft,
    micLevel,
    error,
    voiceState,
    isUserSpeaking,
    isSpeaking,
    autoSendRemainingMs,
    cancelAutoSend,
    stopSpeaking,
    startSession,
    emergencyStopAll,
    pauseSession,
    respondApproval,
    updateSettings,
    updateDesktopControlConfig,
    enableDesktopControl,
    resumeDesktopControl,
  } = controller;

  const phase: SkyDivePhase = session?.phase ?? 'idle';
  const latestStep = session?.steps.at(-1);
  const voiceStateLabel = t(`conversation.chat.jarvis.state.${voiceState}`);

  // Compact HUD mode: minimal active step line + emergency stop button
  if (isCompact) {
    return (
      <div className='flex flex-col gap-8px flex-1 min-h-0' data-testid='skydive-compact-hud'>
        <div className='flex items-center justify-between gap-6px'>
          <Tag size='small' color={PHASE_COLOR[phase]}>
            {t(PHASE_KEY[phase])}
          </Tag>
          {session && (
            <span className='text-11px text-t-secondary tabular-nums'>
              {t('pet.skyDive.stepCount', { current: session.stepCount, max: session.maxSteps })}
            </span>
          )}
        </div>

        <div className='text-12px text-t-primary truncate'>
          {latestStep?.narration || session?.goal || t('pet.skyDive.emptyTitle')}
        </div>

        <div className='flex items-center gap-6px mt-auto'>
          <Button
            long
            size='small'
            type='primary'
            status='danger'
            icon={<Caution size={14} />}
            onClick={() => void emergencyStopAll()}
            data-testid='skydive-emergency-stop'
          >
            {t('settings.desktopControlSettings.emergencyStopButton')}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className='flex flex-col gap-8px flex-1 min-h-0' data-testid='skydive-panel'>
      {/* Status & quick permissions bar */}
      <div className={styles.statusBar}>
        <div className='flex items-center gap-6px min-w-0'>
          <Tag
            size='small'
            color={!isSupported ? 'orange' : emergencyAborted ? 'red' : isDesktopControlEnabled ? 'green' : 'gray'}
          >
            {!isSupported
              ? t('settings.desktopControlSettings.statusDisabled')
              : emergencyAborted
                ? t('settings.desktopControlSettings.statusPaused')
                : isDesktopControlEnabled
                  ? t('settings.desktopControlSettings.statusEnabled')
                  : t('settings.desktopControlSettings.statusDisabled')}
          </Tag>
          {session && (
            <Tag size='small' color={PHASE_COLOR[phase]}>
              {t(PHASE_KEY[phase])}
            </Tag>
          )}
          {session && (
            <span className='text-11px text-t-tertiary tabular-nums'>
              {t('pet.skyDive.stepCount', { current: session.stepCount, max: session.maxSteps })}
            </span>
          )}
        </div>

        <div className='flex items-center gap-4px shrink-0'>
          <Tag size='small' color='gray'>
            {emergencyHotkey}
          </Tag>
          <SkyDiveSettingsPopover
            isSupported={isSupported}
            isDesktopControlEnabled={isDesktopControlEnabled}
            emergencyHotkey={emergencyHotkey}
            settings={settings}
            visionModels={visionModels}
            onToggleDesktopControl={(enabled) => updateDesktopControlConfig({ enabled })}
            onUpdateSettings={updateSettings}
          />
        </div>
      </div>

      {/* Unsupported platform warning */}
      {!isSupported && (
        <Alert
          type='warning'
          showIcon
          content={t('settings.desktopControlSettings.unsupportedPlatform', {
            platform: capabilities?.platform ?? 'unknown',
          })}
        />
      )}

      {/* One-click Enable Desktop Control callout */}
      {isSupported && !isDesktopControlEnabled && (
        <Alert
          type='info'
          showIcon
          content={t('pet.skyDive.enableFirst')}
          action={
            <Button size='mini' type='primary' onClick={() => void enableDesktopControl()}>
              {t('pet.skyDive.enableNow')}
            </Button>
          }
        />
      )}

      {/* Missing vision model warning */}
      {capabilities && !capabilities.hasVisionModel && (
        <Alert type='warning' showIcon content={t('pet.skyDive.noVisionModel')} />
      )}

      {/* Emergency Stop Active Banner */}
      {emergencyAborted && (
        <Alert
          type='error'
          showIcon
          title={t('settings.desktopControlSettings.emergencyActiveTitle')}
          content={t('settings.desktopControlSettings.emergencyActiveDesc')}
          action={
            <Button size='mini' type='primary' onClick={() => void resumeDesktopControl()}>
              {t('settings.desktopControlSettings.resumeButton')}
            </Button>
          }
        />
      )}

      {/* Always-above-the-fold Emergency Stop button while running */}
      {isRunning && (
        <div className='flex items-center gap-6px'>
          <Button
            long
            size='small'
            type='primary'
            status='danger'
            icon={<Caution size={14} />}
            onClick={() => void emergencyStopAll()}
            data-testid='skydive-emergency-stop'
          >
            {t('settings.desktopControlSettings.emergencyStopButton')}
          </Button>
          <Button size='small' icon={<PauseOne size={14} />} onClick={() => void pauseSession()}>
            {t('pet.skyDive.pauseButton')}
          </Button>
        </div>
      )}

      {/* Paused banner awaiting user guidance */}
      {isPaused && (
        <Alert type='warning' showIcon title={t('pet.skyDive.pausedBanner')} content={pausedQuestion || undefined} />
      )}

      {/* Live action step feed & inline approval card */}
      <SkyDiveStepFeed
        steps={session?.steps ?? []}
        pendingApproval={pendingApproval}
        finalSummary={session?.finalSummary}
        onRespondApproval={respondApproval}
        onSelectExample={(goal) => void startSession(goal, 'text')}
      />

      {/* Voice listening / transcribing indicator & live transcript */}
      {(listening || voiceState !== 'idle' || liveTranscript) && (
        <div className={styles.voiceStrip} role='status' aria-live='polite' data-testid='skydive-voice-strip'>
          <div className='flex items-center justify-between gap-6px'>
            <div className='flex items-center gap-6px min-w-0'>
              <div className={styles.waveBars} aria-hidden='true'>
                {WAVE_WEIGHTS.map((weight, idx) => {
                  const heightPx = Math.max(4, Math.round(4 + micLevel * weight * 14));
                  return <span key={idx} className={styles.waveBar} style={{ height: `${heightPx}px` }} />;
                })}
              </div>
              <Tag size='small' color={isUserSpeaking ? 'green' : voiceState === 'error' ? 'red' : 'arcoblue'}>
                {isUserSpeaking ? t('conversation.chat.jarvis.hearing') : voiceStateLabel}
              </Tag>
            </div>

            {autoSendRemainingMs !== null && (
              <Tooltip content={t('conversation.chat.jarvis.cancelAutoSendTooltip')}>
                <Button
                  size='mini'
                  type='outline'
                  status='warning'
                  icon={<Close size={11} />}
                  onClick={() => cancelAutoSend?.(true)}
                  data-testid='skydive-cancel-autosend'
                >
                  {t('conversation.chat.jarvis.sendingIn', {
                    seconds: Math.max(1, Math.ceil(autoSendRemainingMs / 1000)),
                  })}{' '}
                  · {t('conversation.chat.jarvis.cancelAutoSend')}
                </Button>
              </Tooltip>
            )}
          </div>

          {liveTranscript && <div className='text-12px text-t-primary mt-4px'>{liveTranscript}</div>}
        </div>
      )}

      {/* Error banner */}
      {error && (
        <div role='alert' className={styles.error}>
          {error}
        </div>
      )}

      {/* Command input & controls */}
      <Input.TextArea
        maxLength={4000}
        rows={2}
        value={draft}
        onChange={updateDraft}
        placeholder={isPaused ? t('pet.skyDive.pausedPlaceholder') : t('pet.skyDive.placeholder')}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void submitDraft();
          }
        }}
      />

      <div className='flex items-center justify-between gap-6px'>
        <div className='flex items-center gap-6px'>
          <Button
            type={listening ? 'primary' : 'secondary'}
            status={isUserSpeaking ? 'success' : voiceState === 'error' ? 'danger' : 'default'}
            icon={isSpeaking ? <VolumeNotice size={14} /> : <Voice size={14} />}
            aria-pressed={listening}
            title={
              listening
                ? t('conversation.chat.jarvis.disableTooltip', { state: voiceStateLabel })
                : t('conversation.chat.jarvis.enableTooltip')
            }
            onClick={() => setListening(!listening)}
            data-testid='skydive-voice-toggle'
          >
            {listening ? t('pet.skyDive.stopVoice') : t('pet.skyDive.startVoice')}
          </Button>

          {isSpeaking && (
            <Button
              size='small'
              type='outline'
              status='warning'
              icon={<PauseOne size={13} />}
              onClick={stopSpeaking}
              aria-label={t('pet.skyDive.muteNarration')}
              title={t('pet.skyDive.muteNarration')}
            />
          )}
        </div>

        {isRunning ? (
          <Button status='danger' icon={<Square size={14} />} onClick={() => void emergencyStopAll()}>
            {t('team.organization.stop')}
          </Button>
        ) : (
          <Button
            type='primary'
            icon={isPaused ? <Play size={14} /> : <Send size={14} />}
            disabled={!draft.trim() || !isSupported}
            onClick={() => void submitDraft()}
            data-testid='skydive-send-button'
          >
            {isPaused ? t('pet.skyDive.resumeGuidance') : t('common.send')}
          </Button>
        )}
      </div>
    </div>
  );
};
