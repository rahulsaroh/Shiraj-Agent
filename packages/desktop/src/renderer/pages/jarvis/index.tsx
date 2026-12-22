import type { VoiceModeState } from '@/common/voice/types';
import JarvisVoiceButton from '@/renderer/components/chat/JarvisVoiceButton';
import { Button, Drawer, Input, Select, Tooltip } from '@arco-design/web-react';
import {
  Briefcase,
  Check,
  Close,
  Delete,
  FolderOpen,
  History,
  ListCheckbox,
  NetworkTree,
  PauseOne,
  Robot,
  Schedule,
  Shield,
} from '@icon-park/react';
import classNames from 'classnames';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { resolveAssistantName } from '@/renderer/utils/model/assistantDisplay';
import type { JarvisExecutionMode } from './capabilities';
import { JarvisCanvas3D } from './JarvisCanvas3D';
import { JarvisCore } from './JarvisCore';
import styles from './JarvisHud.module.css';
import { JarvisTelemetry } from './JarvisTelemetry';
import { useJarvisController } from './useJarvisController';

const RULER_TICKS = Array.from({ length: 30 }, (_, index) => String(index + 1).padStart(2, '0'));

function formatFolderName(folderPath: string): string {
  if (!folderPath) return '';
  const parts = folderPath.replace(/[\\/]+$/, '').split(/[\\/]/);
  return parts[parts.length - 1] || folderPath;
}

/** Mounted by the authenticated layout so the same Jarvis session survives app-wide navigation. */
export default function JarvisHome({ home, onClose }: { home: boolean; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const {
    history,
    latest,
    latestDisplay,
    activity,
    submit,
    mode,
    setMode,
    workspace,
    pickWorkspace,
    availableAssistants,
    selectedAssistantId,
    selectedAssistant,
    setSelectedAssistantId,
    availableModels,
    selectedModelKey,
    setSelectedModelKey,
    agentConversationId,
    streamingText,
    activeTools,
    isRunning,
    pendingApproval,
    approvePending,
    denyPending,
    stopAll,
    clearHistory,
  } = useJarvisController();

  const [input, setInput] = useState('');
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [voiceTelemetry, setVoiceTelemetry] = useState<{
    voiceState: VoiceModeState;
    isUserSpeaking: boolean;
    isSpeaking: boolean;
    lastTranscript: string;
  }>({
    voiceState: 'idle',
    isUserSpeaking: false,
    isSpeaking: false,
    lastTranscript: '',
  });
  const end = useRef<HTMLDivElement>(null);

  const handleVoiceStateChange = useCallback(
    (next: { voiceState: VoiceModeState; isUserSpeaking: boolean; isSpeaking: boolean; lastTranscript: string }) => {
      setVoiceTelemetry(next);
    },
    []
  );

  useEffect(() => {
    if (transcriptOpen) {
      end.current?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [history, streamingText, transcriptOpen]);

  const handleSend = useCallback(() => {
    const text = input.trim();
    if (!text) return;
    setInput('');
    void submit(text);
  }, [input, submit]);

  const statusText = pendingApproval
    ? t('conversation.chat.jarvis.awaitingApproval')
    : activeTools.length > 0
      ? activeTools.map((tool) => `${tool.name} (${tool.status})`).join(' · ')
      : activity ||
        (isRunning
          ? t('conversation.chat.jarvis.state.thinking')
          : voiceTelemetry.isUserSpeaking
            ? t('conversation.chat.jarvis.hearing')
            : t(`conversation.chat.jarvis.state.${voiceTelemetry.voiceState}`, {
                defaultValue: voiceTelemetry.voiceState,
              }));

  const isAmberStatus = Boolean(pendingApproval) || isRunning || activeTools.length > 0;
  const activeRulerTick = pendingApproval ? '15' : isRunning ? '18' : voiceTelemetry.isSpeaking ? '12' : '15';

  const selectedModel = useMemo(
    () => availableModels.find((opt) => opt.key === selectedModelKey) ?? null,
    [availableModels, selectedModelKey]
  );

  const selectedAssistantName = useMemo(
    () => (selectedAssistant ? resolveAssistantName(selectedAssistant, i18n.language) : ''),
    [selectedAssistant, i18n.language]
  );

  const activeAgentSummary = useMemo(() => {
    const modelLabel = selectedModel?.modelName || (selectedAssistant ? t('common.defaultModel') : '');
    if (selectedAssistantName && modelLabel) return `${selectedAssistantName} · ${modelLabel}`;
    return selectedAssistantName || modelLabel;
  }, [selectedAssistant, selectedAssistantName, selectedModel, t]);

  const groupedModels = useMemo(() => {
    const groups = new Map<string, { groupName: string; options: typeof availableModels }>();
    for (const opt of availableModels) {
      const existing = groups.get(opt.groupId);
      if (existing) {
        existing.options.push(opt);
      } else {
        groups.set(opt.groupId, { groupName: opt.groupName, options: [opt] });
      }
    }
    return Array.from(groups.entries());
  }, [availableModels]);

  const approvalBanner = pendingApproval && (
    <div
      role='alert'
      className={classNames(
        'flex flex-wrap items-center justify-between gap-12px rounded-10px px-14px py-10px',
        styles.approvalBanner
      )}
    >
      <div className='flex items-center gap-10px min-w-0'>
        <Shield size={18} className='text-warning shrink-0' />
        <div className='flex flex-col min-w-0'>
          <span className='text-sm font-medium text-white'>{pendingApproval.title}</span>
          {pendingApproval.detail && (
            <span className='text-xs text-amber-100/80 truncate max-w-520px font-mono'>{pendingApproval.detail}</span>
          )}
        </div>
      </div>
      <div className='flex items-center gap-8px'>
        <Button size='small' type='primary' icon={<Check size={14} />} onClick={() => void approvePending(false)}>
          {t('codex.permissions.allow_once')}
        </Button>
        <Button size='small' type='outline' onClick={() => void approvePending(true)}>
          {t('codex.permissions.allow_always')}
        </Button>
        <Button size='small' status='danger' icon={<Close size={14} />} onClick={() => void denyPending()}>
          {t('codex.permissions.reject_once')}
        </Button>
      </div>
    </div>
  );

  if (!home) {
    return (
      <section
        className={classNames('flex flex-col shrink-0 px-16px py-10px gap-8px', styles.dockBar)}
        aria-label={t('conversation.chat.jarvis.mode')}
        data-testid='jarvis-controller'
      >
        <div className='flex flex-wrap items-center gap-10px'>
          <JarvisCore
            size='sm'
            voiceState={voiceTelemetry.voiceState}
            isRunning={isRunning}
            isUserSpeaking={voiceTelemetry.isUserSpeaking}
            hasPendingApproval={Boolean(pendingApproval)}
          />
          <div className='flex flex-col min-w-0'>
            <div className='flex items-center gap-8px'>
              <span className={styles.hudBrandTitle}>{t('conversation.chat.jarvis.mode')}</span>
              <span className={classNames(styles.hudStatusBadge, isAmberStatus && styles.hudStatusBadgeAmber)}>
                {statusText}
              </span>
            </div>
            {latestDisplay && !pendingApproval && (
              <div className='text-xs text-cyan-100/75 truncate max-w-520px font-mono' role='status'>
                {streamingText || latestDisplay.content}
              </div>
            )}
          </div>

          <JarvisVoiceButton
            sessionEnabled={voiceEnabled}
            onSessionEnabledChange={setVoiceEnabled}
            rawTranscript
            conversationId={agentConversationId || undefined}
            latestAssistantMessage={latest}
            onSendPrompt={submit}
            onStateChange={handleVoiceStateChange}
          />

          <div className='flex items-center gap-4px ml-auto'>
            {isRunning && (
              <Button
                size='mini'
                type='outline'
                status='danger'
                icon={<PauseOne size={13} />}
                onClick={() => void stopAll()}
              >
                {t('conversation.chat.speech.stopShort')}
              </Button>
            )}
            <Button size='small' type='text' className={styles.hudGhostBtn} onClick={() => void navigate('/jarvis')}>
              {t('common.open')}
            </Button>
            <Button size='small' type='text' className={styles.hudGhostBtn} onClick={onClose}>
              {t('common.close')}
            </Button>
          </div>
        </div>

        {approvalBanner}

        <div className='flex items-center gap-8px'>
          <Input
            data-testid='jarvis-command-input'
            value={input}
            onChange={setInput}
            placeholder={t('conversation.chat.jarvis.commandPlaceholder')}
            onPressEnter={handleSend}
          />
          {(isRunning || voiceTelemetry.isSpeaking) && (
            <Button status='danger' type='outline' icon={<PauseOne size={14} />} onClick={() => void stopAll()}>
              {t('conversation.chat.speech.stopShort')}
            </Button>
          )}
          <Button type='primary' disabled={!input.trim()} onClick={handleSend}>
            {t('common.send')}
          </Button>
        </div>
      </section>
    );
  }

  return (
    <section
      className={classNames('flex flex-col flex-1 min-h-0', styles.hudViewport)}
      aria-label={t('conversation.chat.jarvis.mode')}
      data-testid='jarvis-controller'
    >
      {/* Full-bleed 60fps 3D Holographic Reactor Motion Graphics Layer */}
      <JarvisCanvas3D
        voiceState={voiceTelemetry.voiceState}
        isRunning={isRunning}
        isUserSpeaking={voiceTelemetry.isUserSpeaking}
        hasPendingApproval={Boolean(pendingApproval)}
        activeToolCount={activeTools.length}
      />

      {/* Top Calibration Ruler Strip (01..30) */}
      <div className={styles.rulerStrip} aria-hidden='true'>
        {RULER_TICKS.map((tick) => (
          <span key={tick} className={tick === activeRulerTick ? styles.rulerTickActive : undefined}>
            {tick}
          </span>
        ))}
      </div>

      {/* Tactical HUD Header Bar */}
      <div className={styles.topBar}>
        <JarvisCore
          size='sm'
          voiceState={voiceTelemetry.voiceState}
          isRunning={isRunning}
          isUserSpeaking={voiceTelemetry.isUserSpeaking}
          hasPendingApproval={Boolean(pendingApproval)}
        />
        <span className={styles.hudBrandTitle}>J.A.R.V.I.S.</span>
        <span className={classNames(styles.hudStatusBadge, isAmberStatus && styles.hudStatusBadgeAmber)}>
          {statusText}
        </span>

        <JarvisVoiceButton
          sessionEnabled={voiceEnabled}
          onSessionEnabledChange={setVoiceEnabled}
          rawTranscript
          conversationId={agentConversationId || undefined}
          latestAssistantMessage={latest}
          onSendPrompt={submit}
          onStateChange={handleVoiceStateChange}
        />

        <div className={classNames('flex flex-wrap items-center gap-8px ml-auto', styles.hudControlSelect)}>
          <Select
            size='small'
            aria-label={t('conversation.chat.jarvis.executionMode')}
            style={{ width: 158 }}
            value={mode}
            onChange={(val: JarvisExecutionMode) => setMode(val)}
            options={[
              {
                value: 'agent',
                label: t('conversation.chat.jarvis.autonomousAgent'),
              },
              {
                value: 'organization',
                label: t('team.navigation.organization'),
              },
            ]}
          />
          {mode === 'agent' && (
            <>
              <Tooltip content={workspace || t('conversation.chat.jarvis.pickWorkspaceTooltip')}>
                <Button
                  size='small'
                  type='outline'
                  className={styles.hudGhostBtn}
                  icon={<FolderOpen size={14} />}
                  onClick={() => void pickWorkspace()}
                >
                  {workspace ? formatFolderName(workspace) : t('conversation.chat.jarvis.pickWorkspace')}
                </Button>
              </Tooltip>
              {availableAssistants.length > 0 && (
                <Tooltip content={selectedAssistantName || t('team.organization.defaultCli')}>
                  <Select
                    size='small'
                    aria-label={t('team.organization.defaultCli')}
                    data-testid='jarvis-cli-selector'
                    style={{ minWidth: 150, maxWidth: 220 }}
                    value={selectedAssistantId}
                    onChange={(val: string) => setSelectedAssistantId(val)}
                    showSearch
                    filterOption={(inputValue, option) => {
                      const query = inputValue.trim().toLowerCase();
                      if (!query) return true;
                      const optionProps = option.props as { value?: unknown };
                      const value = String(optionProps.value ?? '');
                      const match = availableAssistants.find((item) => item.id === value);
                      if (!match) return false;
                      return resolveAssistantName(match, i18n.language).toLowerCase().includes(query);
                    }}
                    renderFormat={(_option, value) => {
                      const id = typeof value === 'string' ? value : String(value ?? '');
                      const match = availableAssistants.find((item) => item.id === id);
                      return match ? resolveAssistantName(match, i18n.language) : id;
                    }}
                    dropdownMenuClassName={styles.modelDropdown}
                    triggerProps={{ autoAlignPopupWidth: false, position: 'br' }}
                  >
                    {availableAssistants.map((assistant) => (
                      <Select.Option key={assistant.id} value={assistant.id}>
                        {resolveAssistantName(assistant, i18n.language)}
                      </Select.Option>
                    ))}
                  </Select>
                </Tooltip>
              )}
              {availableModels.length > 0 ? (
                <Tooltip
                  content={selectedModel ? `${selectedModel.modelName} (${selectedModel.groupName})` : undefined}
                >
                  <Select
                    size='small'
                    aria-label={t('common.model')}
                    data-testid='jarvis-model-selector'
                    style={{ minWidth: 200, maxWidth: 320 }}
                    value={selectedModelKey}
                    onChange={(val: string) => setSelectedModelKey(val)}
                    showSearch
                    filterOption={(inputValue, option) => {
                      const query = inputValue.trim().toLowerCase();
                      if (!query) return true;
                      const optionProps = option.props as { value?: unknown };
                      const value = String(optionProps.value ?? '');
                      const match = availableModels.find((item) => item.key === value);
                      if (!match) return false;
                      return (
                        match.modelName.toLowerCase().includes(query) || match.groupName.toLowerCase().includes(query)
                      );
                    }}
                    renderFormat={(_option, value) => {
                      const key = typeof value === 'string' ? value : String(value ?? '');
                      const match = availableModels.find((item) => item.key === key);
                      return match ? match.modelName : key;
                    }}
                    dropdownMenuClassName={styles.modelDropdown}
                    triggerProps={{ autoAlignPopupWidth: false, position: 'br' }}
                  >
                    {groupedModels.map(([groupId, group]) => (
                      <Select.OptGroup key={groupId} label={group.groupName}>
                        {group.options.map((opt) => (
                          <Select.Option key={opt.key} value={opt.key}>
                            {opt.modelName}
                          </Select.Option>
                        ))}
                      </Select.OptGroup>
                    ))}
                  </Select>
                </Tooltip>
              ) : selectedAssistant ? (
                <Button
                  size='small'
                  type='outline'
                  disabled
                  data-testid='jarvis-model-selector'
                  className={styles.hudGhostBtn}
                >
                  {t('common.defaultModel')}
                </Button>
              ) : null}
            </>
          )}
        </div>
      </div>

      {/* Inline Voice & Click Approval Banner */}
      {approvalBanner}

      {/* Left/Right Holographic Telemetry Wings Flanking the 3D Core */}
      <JarvisTelemetry
        voiceState={voiceTelemetry.voiceState}
        isUserSpeaking={voiceTelemetry.isUserSpeaking}
        isRunning={isRunning}
        voiceEnabled={voiceEnabled}
        lastTranscript={voiceTelemetry.lastTranscript}
        mode={mode}
        agentLabel={activeAgentSummary}
        workspace={workspace}
        onPickWorkspace={() => void pickWorkspace()}
        activeTools={activeTools}
        activity={activity}
        streamingText={streamingText}
        latestDisplay={latestDisplay}
        historyCount={history.length}
        onOpenTranscript={() => setTranscriptOpen(true)}
      />

      {/* Bottom Floating Command Input & Circular Glowing HUD Dock */}
      <div className={styles.consoleArea}>
        <div className={styles.commandInputWrap}>
          <Input
            data-testid='jarvis-command-input'
            value={input}
            onChange={setInput}
            placeholder={t('conversation.chat.jarvis.commandPlaceholder')}
            onPressEnter={handleSend}
          />
          {(isRunning || voiceTelemetry.isSpeaking) && (
            <Button
              size='small'
              status='danger'
              type='outline'
              shape='round'
              icon={<PauseOne size={14} />}
              onClick={() => void stopAll()}
            >
              {t('conversation.chat.speech.stopShort')}
            </Button>
          )}
          <Button size='small' type='primary' shape='round' disabled={!input.trim()} onClick={handleSend}>
            {t('common.send')}
          </Button>
        </div>

        <div className={styles.circularDock}>
          <Tooltip content={t('conversation.chat.jarvis.pickWorkspace')}>
            <Button
              shape='circle'
              className={styles.dockOrbBtn}
              aria-label={t('conversation.chat.jarvis.pickWorkspace')}
              icon={<FolderOpen size={18} />}
              onClick={() => void pickWorkspace()}
            />
          </Tooltip>
          <Tooltip content={t('conversation.chat.jarvis.executionMode')}>
            <Button
              shape='circle'
              className={classNames(styles.dockOrbBtn, mode === 'organization' && styles.dockOrbBtnAmber)}
              aria-label={t('conversation.chat.jarvis.executionMode')}
              icon={<Robot size={18} />}
              onClick={() => setMode(mode === 'agent' ? 'organization' : 'agent')}
            />
          </Tooltip>
          <Tooltip content={t('team.navigation.workplace')}>
            <Button
              shape='circle'
              className={styles.dockOrbBtn}
              aria-label={t('team.navigation.workplace')}
              icon={<Briefcase size={18} />}
              onClick={() => void submit('open workplace')}
            />
          </Tooltip>
          <Tooltip content={t('team.navigation.organization')}>
            <Button
              shape='circle'
              className={styles.dockOrbBtn}
              aria-label={t('team.navigation.organization')}
              icon={<NetworkTree size={18} />}
              onClick={() => void submit('open organization')}
            />
          </Tooltip>
          <Tooltip content={t('automation.schedules')}>
            <Button
              shape='circle'
              className={styles.dockOrbBtn}
              aria-label={t('automation.schedules')}
              icon={<Schedule size={18} />}
              onClick={() => void submit('list automations')}
            />
          </Tooltip>
          <Tooltip content={t('team.organization.commandCenter.nav.tasks')}>
            <Button
              shape='circle'
              className={styles.dockOrbBtn}
              aria-label={t('team.organization.commandCenter.nav.tasks')}
              icon={<ListCheckbox size={18} />}
              onClick={() => void submit('list tasks')}
            />
          </Tooltip>
          <Tooltip content={t('conversation.chat.jarvis.transcriptTitle')}>
            <Button
              shape='circle'
              className={styles.dockOrbBtn}
              aria-label={t('conversation.chat.jarvis.transcriptTitle')}
              icon={<History size={18} />}
              onClick={() => setTranscriptOpen(true)}
            />
          </Tooltip>
          <Tooltip content={t('conversation.chat.jarvis.newSession')}>
            <Button
              shape='circle'
              className={classNames(styles.dockOrbBtn, styles.dockOrbBtnAmber)}
              aria-label={t('conversation.chat.jarvis.newSession')}
              icon={<Delete size={18} />}
              onClick={clearHistory}
            />
          </Tooltip>
        </div>
      </div>

      {/* Slide-over Full Transcript Log Drawer */}
      <Drawer
        visible={transcriptOpen}
        title={t('conversation.chat.jarvis.transcriptTitle')}
        width={420}
        footer={null}
        onCancel={() => setTranscriptOpen(false)}
      >
        <div className='flex flex-col gap-10px'>
          {!history.length && !streamingText && (
            <div className='text-sm text-t-secondary'>{t('conversation.chat.jarvis.hudSubtitle')}</div>
          )}
          {history.map((entry) => (
            <div
              key={entry.id}
              className={
                entry.role === 'user'
                  ? 'self-end bg-fill-2 rounded-10px px-12px py-8px max-w-85% whitespace-pre-wrap text-sm text-t-primary'
                  : 'self-start bg-2 border border-b-base rounded-10px px-12px py-8px max-w-85% whitespace-pre-wrap text-sm text-t-primary'
              }
            >
              {entry.content}
            </div>
          ))}
          {streamingText && (
            <div className='self-start bg-2 border border-primary rounded-10px px-12px py-8px max-w-85% whitespace-pre-wrap text-sm text-t-primary'>
              {streamingText}
            </div>
          )}
          <div ref={end} />
        </div>
      </Drawer>
    </section>
  );
}
