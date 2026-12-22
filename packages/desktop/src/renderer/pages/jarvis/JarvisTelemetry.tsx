import type { VoiceModeState } from '@/common/voice/types';
import { useOrgStore } from '@/renderer/pages/organization/store/useOrgStore';
import { Button, Tooltip } from '@arco-design/web-react';
import { FolderOpen, History, Robot } from '@icon-park/react';
import classNames from 'classnames';
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { JarvisExecutionMode } from './capabilities';
import styles from './JarvisHud.module.css';
import type { JarvisToolActivity } from './useJarvisAgent';
import type { JarvisEntry } from './useJarvisController';

type JarvisTelemetryProps = {
  voiceState: VoiceModeState;
  isUserSpeaking: boolean;
  isRunning: boolean;
  voiceEnabled: boolean;
  lastTranscript: string;
  mode: JarvisExecutionMode;
  agentLabel?: string;
  workspace: string;
  onPickWorkspace: () => void;
  activeTools: JarvisToolActivity[];
  activity: string;
  streamingText: string;
  latestDisplay: JarvisEntry | null;
  historyCount: number;
  onOpenTranscript: () => void;
};

function shortPath(folderPath: string): string {
  if (!folderPath) return '';
  const parts = folderPath.replace(/[\\/]+$/, '').split(/[\\/]/);
  return parts[parts.length - 1] || folderPath;
}

const EQ_BARS = [0.35, 0.72, 0.5, 0.92, 0.64, 0.85, 0.42, 0.76, 0.55];

/** Left and right Stark holographic telemetry wings flanking the 3D reactor core. */
export const JarvisTelemetry: React.FC<JarvisTelemetryProps> = ({
  voiceState,
  isUserSpeaking,
  isRunning,
  voiceEnabled,
  lastTranscript,
  mode,
  agentLabel,
  workspace,
  onPickWorkspace,
  activeTools,
  activity,
  streamingText,
  latestDisplay,
  historyCount,
  onOpenTranscript,
}) => {
  const { t } = useTranslation();
  const { hierarchy, cronJobs } = useOrgStore();
  const departmentCount = hierarchy.departments.length;
  const activeAutomationCount = cronJobs.filter((job) => job.enabled).length;

  const neuralPower = isRunning ? 98 : voiceState === 'speaking' ? 94 : voiceEnabled ? 88 : 64;
  const readoutText = streamingText || latestDisplay?.content || t('conversation.chat.jarvis.hudSubtitle');

  return (
    <div className='relative z-10 flex-1 min-h-0 flex items-center justify-between px-20px py-12px pointer-events-none'>
      {/* Left Holographic Telemetry Wing */}
      <aside className='w-272px max-w-30% hidden md:flex flex-col gap-16px pointer-events-auto'>
        {/* Circular Neural Voice Gauge */}
        <div className={classNames('rounded-10px p-14px flex items-center gap-14px', styles.hudPanel)}>
          <div className={styles.miniRadar}>
            <svg viewBox='0 0 88 88' className='w-76px h-76px' aria-hidden='true'>
              <circle cx='44' cy='44' r='38' className={styles.radarTrack} />
              <circle
                cx='44'
                cy='44'
                r='38'
                className={classNames(styles.radarArc, isRunning && styles.radarArcAmber)}
                strokeDasharray={`${Math.round((neuralPower / 100) * 238)} 238`}
              />
              <circle cx='44' cy='44' r='28' className={styles.radarInnerDashed} />
            </svg>
            <span className={styles.radarValue}>{neuralPower}%</span>
          </div>
          <div className='flex flex-col gap-4px min-w-0 flex-1'>
            <span className={styles.hudLabel}>{t('conversation.chat.jarvis.neuralLink')}</span>
            <span className={styles.hudMetric}>
              {isUserSpeaking
                ? t('conversation.chat.jarvis.hearing')
                : t(`conversation.chat.jarvis.state.${voiceState}`, { defaultValue: voiceState }).toUpperCase()}
            </span>
            <div className='flex items-end gap-3px h-18px mt-2px' aria-hidden='true'>
              {EQ_BARS.map((heightRatio, idx) => (
                <span
                  key={idx}
                  className={classNames(
                    styles.eqBar,
                    (isUserSpeaking || voiceState === 'speaking' || isRunning) && styles.eqBarActive
                  )}
                  style={{
                    height: `${Math.round(heightRatio * 100)}%`,
                    animationDelay: `${idx * 90}ms`,
                  }}
                />
              ))}
            </div>
          </div>
        </div>

        {/* Chamfered Angled System Status Bars */}
        <div className='flex flex-col gap-10px'>
          <div className={classNames(styles.chamferBar, mode === 'agent' ? styles.chamferCyan : styles.chamferAmber)}>
            <span className={styles.chamferTag}>{t('conversation.chat.jarvis.coreProtocol')}</span>
            <span className={styles.chamferValue}>
              {mode === 'agent'
                ? t('conversation.chat.jarvis.autonomousAgent').toUpperCase()
                : t('team.navigation.organization').toUpperCase()}
            </span>
          </div>

          {mode === 'agent' && agentLabel && (
            <Tooltip content={agentLabel}>
              <div className={classNames(styles.chamferBar, styles.chamferCyan)}>
                <span className={styles.chamferTag}>{t('common.model').toUpperCase()}</span>
                <span className={classNames(styles.chamferValue, 'truncate max-w-160px')}>{agentLabel}</span>
              </div>
            </Tooltip>
          )}

          <Tooltip content={workspace || t('conversation.chat.jarvis.pickWorkspaceTooltip')}>
            <div className={classNames(styles.chamferBar, styles.chamferCyan)}>
              <span className={styles.chamferTag}>{t('conversation.chat.jarvis.pickWorkspace').toUpperCase()}</span>
              <Button
                size='mini'
                type='text'
                className={styles.hudGhostBtn}
                icon={<FolderOpen size={13} />}
                onClick={onPickWorkspace}
              >
                {workspace ? shortPath(workspace) : t('conversation.chat.jarvis.selectTarget')}
              </Button>
            </div>
          </Tooltip>

          <div
            className={classNames(
              styles.chamferBar,
              activeTools.length > 0 || isRunning ? styles.chamferAmberActive : styles.chamferAmber
            )}
          >
            <span className={styles.chamferTag}>
              {activeTools.length > 0
                ? t('conversation.chat.jarvis.activeTools')
                : t('conversation.chat.jarvis.telemetry')}
            </span>
            <span className={styles.chamferValue}>
              {activeTools.length > 0
                ? activeTools.map((tool) => `${tool.name}: ${tool.status}`).join(' · ')
                : activity || (isRunning ? 'PROCESSING...' : 'STANDBY')}
            </span>
          </div>
        </div>

        {lastTranscript && (
          <div className={classNames('rounded-8px px-12px py-8px', styles.hudPanel)}>
            <div className={styles.hudLabel}>{t('conversation.chat.jarvis.voiceInput')}</div>
            <div className='text-xs text-cyan-100/90 mt-4px line-clamp-2 font-mono'>&ldquo;{lastTranscript}&rdquo;</div>
          </div>
        )}
      </aside>

      {/* Center transparent zone for the 3D Holographic Reactor Core + live center callout */}
      <div className='flex-1 flex flex-col items-center justify-end self-stretch pb-10px pointer-events-none'>
        {activeTools.length > 0 && (
          <div className={classNames('px-14px py-6px rounded-full flex items-center gap-8px', styles.centerToolPill)}>
            <Robot size={14} />
            <span className='font-mono text-xs tracking-wider uppercase'>
              {activeTools.map((tool) => `${tool.name} · ${tool.status}`).join(' | ')}
            </span>
          </div>
        )}
      </div>

      {/* Right Holographic Telemetry Wing */}
      <aside className='w-300px max-w-32% hidden md:flex flex-col gap-16px pointer-events-auto'>
        {/* Subsystems Matrix Block */}
        <div className={classNames('rounded-10px p-14px flex flex-col gap-10px', styles.hudPanelAmber)}>
          <div className='flex items-center justify-between'>
            <span className={styles.hudLabelAmber}>{t('conversation.chat.jarvis.subsystems')}</span>
            <span className={styles.hudCodeTag}>MK-VII</span>
          </div>
          <div className='grid grid-cols-2 gap-8px'>
            <div className={styles.statTile}>
              <span className={styles.statNumber}>{departmentCount}</span>
              <span className={styles.statCaption}>{t('team.navigation.organization')}</span>
            </div>
            <div className={styles.statTile}>
              <span className={styles.statNumber}>{activeAutomationCount}</span>
              <span className={styles.statCaption}>{t('automation.schedules')}</span>
            </div>
          </div>
        </div>

        {/* Holographic Output Readout Panel */}
        <div className={classNames('rounded-10px p-14px flex flex-col gap-8px max-h-290px', styles.hudPanel)}>
          <div className='flex items-center justify-between border-b border-cyan-500/20 pb-6px'>
            <span className={styles.hudLabel}>{t('conversation.chat.jarvis.liveReadout')}</span>
            <Button
              size='mini'
              type='text'
              className={styles.hudGhostBtn}
              icon={<History size={13} />}
              onClick={onOpenTranscript}
            >
              {t('conversation.chat.jarvis.transcriptLog')} ({historyCount})
            </Button>
          </div>
          <div
            className={classNames(
              'overflow-y-auto text-xs leading-relaxed whitespace-pre-wrap font-mono',
              styles.readoutScroll
            )}
            role='log'
            aria-live='polite'
          >
            {readoutText}
          </div>
        </div>
      </aside>
    </div>
  );
};
