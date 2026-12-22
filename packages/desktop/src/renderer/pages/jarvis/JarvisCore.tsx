import type { VoiceModeState } from '@/common/voice/types';
import { Voice } from '@icon-park/react';
import classNames from 'classnames';
import React from 'react';
import styles from './JarvisHud.module.css';

type JarvisCoreProps = {
  size?: 'sm' | 'md' | 'lg';
  voiceState: VoiceModeState;
  isRunning: boolean;
  isUserSpeaking: boolean;
  hasPendingApproval: boolean;
};

const SIZE_DIMENSIONS = {
  sm: { box: 32, center: 20, icon: 13 },
  md: { box: 44, center: 28, icon: 16 },
  lg: { box: 128, center: 62, icon: 30 },
} as const;

/** Animated Arc-Reactor inspired HUD core reflecting Jarvis voice and execution telemetry. */
export const JarvisCore: React.FC<JarvisCoreProps> = ({
  size = 'lg',
  voiceState,
  isRunning,
  isUserSpeaking,
  hasPendingApproval,
}) => {
  const dim = SIZE_DIMENSIONS[size];
  const stateClass = hasPendingApproval
    ? styles.coreApproval
    : voiceState === 'error'
      ? styles.coreError
      : voiceState === 'speaking'
        ? styles.coreSpeaking
        : isRunning || voiceState === 'thinking' || voiceState === 'transcribing'
          ? styles.coreThinking
          : voiceState === 'listening'
            ? styles.coreListening
            : styles.coreIdle;

  const active = isRunning || voiceState === 'thinking' || voiceState === 'transcribing' || voiceState === 'speaking';
  const pulsing = isUserSpeaking || voiceState === 'speaking' || isRunning || hasPendingApproval;

  return (
    <div
      className={classNames(styles.coreContainer, stateClass, active && styles.coreActive, pulsing && styles.corePulse)}
      style={{ width: dim.box, height: dim.box }}
      aria-hidden='true'
    >
      <span className={styles.outerRing} />
      <span className={styles.innerRing} />
      <span className={styles.coreGlow} />
      <span className={styles.coreCenter} style={{ width: dim.center, height: dim.center }}>
        <Voice size={dim.icon} />
      </span>
    </div>
  );
};
