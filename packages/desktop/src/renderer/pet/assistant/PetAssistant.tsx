import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Input, Radio, Select } from '@arco-design/web-react';
import { Close, FullScreenOne, Minus, OffScreenOne, Refresh, Robot, Send, Square, Voice } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import useSWR from 'swr';
import { ipcBridge } from '@/common';
import type { PetAssistantMode } from '@/common/desktopControl';
import { useJarvisVoice } from '@renderer/hooks/system/useJarvisVoice';
import { loadRoster, runningTasks, type Recipient } from './assistantData';
import styles from './PetAssistant.module.css';
import { SkyDivePanel } from './SkyDivePanel';
import { useSkyDiveSession } from './useSkyDiveSession';

type Turn = { id: string; prompt: string; answer?: string; failed?: boolean };
type Approval = { id: string; description: string; optionId?: string };
type Thread = { turns: Turn[]; draft: string; session?: string };

function readInitialLaunchParams(): { mode: PetAssistantMode; autoListen: boolean } {
  try {
    const params = new URLSearchParams(window.location.search);
    const mode: PetAssistantMode = params.get('mode') === 'skydive' ? 'skydive' : 'teams';
    const autoListen = mode === 'skydive' && params.get('listen') === '1';
    return { mode, autoListen };
  } catch {
    return { mode: 'teams', autoListen: false };
  }
}

function TeamChat({
  recipient,
  onBusy,
  threads,
}: {
  recipient: Recipient;
  onBusy: (busy: boolean) => void;
  threads: Map<string, Thread>;
}) {
  const { t } = useTranslation();
  const key = JSON.stringify([recipient.toNodeId, recipient.targetId]);
  const previous = threads.get(key);
  const [draft, setDraft] = useState(previous?.draft ?? '');
  const [turns, setTurns] = useState<Turn[]>(previous?.turns ?? []);
  const [stream, setStream] = useState('');
  const [listening, setListening] = useState(false);
  useEffect(() => window.electronAPI?.onPetMinimized?.(() => setListening(false)), []);
  const [pending, setPending] = useState(false);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [error, setError] = useState('');
  const active = useRef('');
  const session = useRef(previous?.session);
  useEffect(() => {
    threads.set(key, { draft, turns, session: session.current });
  }, [threads, key, draft, turns]);
  const feed = useRef<HTMLDivElement>(null);
  const last = turns.at(-1);
  useEffect(() => {
    if (feed.current) feed.current.scrollTop = feed.current.scrollHeight;
  }, [turns, approvals, stream]);
  useEffect(
    () =>
      ipcBridge.org.onOrgEvent(({ type, payload }) => {
        if (!active.current || payload?.runId !== 'run-' + active.current) return;
        if (type === 'org.directiveActivity' && payload.phase === 'responding' && typeof payload.text === 'string') {
          const delta = payload.text;
          setStream((prev) => (payload.replace ? delta : prev + delta));
        }
        if (type === 'org.approvalRequested' && typeof payload.requestId === 'string') {
          const options: unknown[] = Array.isArray(payload.options) ? payload.options : [];
          const once = options.find(
            (o): o is { kind: string; option_id: string } =>
              !!o &&
              typeof o === 'object' &&
              'kind' in o &&
              o.kind === 'allow_once' &&
              'option_id' in o &&
              typeof o.option_id === 'string'
          );
          const approval = {
            id: payload.requestId,
            description: [payload.agentName, payload.toolName, payload.description].filter(Boolean).join(' · '),
            optionId: once?.option_id,
          };
          setApprovals((prev) => (prev.some((a) => a.id === approval.id) ? prev : [...prev, approval]));
        }
      }),
    []
  );
  async function decide(approval: Approval, allowed: boolean) {
    try {
      const reply = await ipcBridge.org.decideDirectivePermission({
        requestId: approval.id,
        allowed,
        optionId: allowed ? approval.optionId : undefined,
      });
      if (!reply.ok) setError(t('common.failed'));
      setApprovals((prev) => prev.filter((a) => a.id !== approval.id));
    } catch (err) {
      setError(String(err));
    }
  }
  async function submit(text: string, typed = false): Promise<void | false> {
    const prompt = text.trim();
    if (!prompt || active.current) return false;
    const id = crypto.randomUUID();
    active.current = id;
    setPending(true);
    setStream('');
    setError('');
    if (typed) setDraft('');
    setTurns((prev) => [...prev, { id, prompt }]);
    try {
      const { label: _label, ...address } = recipient;
      const reply = await ipcBridge.org.runDirective({
        ...address,
        fromNodeId: 'user',
        directive: prompt,
        depth: 0,
        idempotencyKey: id,
        backendConversationId: session.current,
      });
      if (reply.success && reply.conversationId) session.current = reply.conversationId;
      const answer = reply.summary || t(reply.success ? 'team.organization.statusDone' : 'common.failed');
      setTurns((prev) => prev.map((turn) => (turn.id === id ? { ...turn, answer, failed: !reply.success } : turn)));
    } catch (err) {
      setTurns((prev) => prev.map((turn) => (turn.id === id ? { ...turn, answer: String(err), failed: true } : turn)));
    } finally {
      active.current = '';
      setPending(false);
      setApprovals([]);
    }
  }
  const voice = useJarvisVoice({
    sessionEnabled: listening,
    onSendPrompt: (prompt) => submit(prompt),
    latestAssistantMessage: last?.answer && !last.failed ? { id: last.id, content: last.answer } : null,
  });
  useEffect(() => onBusy(pending || listening), [pending, listening, onBusy]);
  const state = t(`conversation.chat.jarvis.state.${voice.voiceState}`);
  const approval = approvals[0];
  return (
    <>
      <div ref={feed} className={styles.feed} role='log'>
        {!turns.length && (
          <div className={styles.empty}>
            <Robot size={28} />
            {recipient.label}
          </div>
        )}
        {turns.map((turn) => (
          <React.Fragment key={turn.id}>
            <div className={styles.prompt}>{turn.prompt}</div>
            <div className={turn.failed ? styles.error : styles.answer}>
              {turn.answer ?? (stream || t('team.organization.processingDirective'))}
            </div>
          </React.Fragment>
        ))}
        {approval && (
          <div className={styles.answer}>
            {approval.description}
            <div className='flex gap-2 mt-2'>
              <Button size='small' onClick={() => void decide(approval, false)}>
                {t('common.deny')}
              </Button>
              {approval.optionId && (
                <Button size='small' type='primary' onClick={() => void decide(approval, true)}>
                  {t('common.approve')}
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
      {(error || voice.errorMessage) && (
        <div role='alert' className={styles.error}>
          {error || voice.errorMessage}
        </div>
      )}
      <Input.TextArea
        maxLength={10000}
        rows={2}
        value={draft}
        onChange={setDraft}
        placeholder={t('team.routing.messagePlaceholder')}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void submit(draft, true);
          }
        }}
      />
      <div className='flex items-center justify-between'>
        <Button
          type={listening ? 'primary' : 'secondary'}
          status={voice.isUserSpeaking ? 'success' : 'default'}
          icon={<Voice />}
          aria-pressed={listening}
          title={
            listening
              ? t('conversation.chat.jarvis.disableTooltip', { state })
              : t('conversation.chat.jarvis.enableTooltip')
          }
          onClick={() => setListening(!listening)}
        >
          {listening ? state : t('conversation.chat.speech.recordTooltip')}
        </Button>
        {pending ? (
          <Button
            status='danger'
            icon={<Square />}
            onClick={() => {
              if (active.current)
                void ipcBridge.org.cancel({ runId: 'run-' + active.current }).catch((err) => setError(String(err)));
            }}
          >
            {t('team.organization.stop')}
          </Button>
        ) : (
          <Button
            type='primary'
            icon={<Send />}
            disabled={!draft.trim() || pending}
            onClick={() => void submit(draft, true)}
          >
            {t('common.send')}
          </Button>
        )}
      </div>
    </>
  );
}

export default function PetAssistant() {
  const { t } = useTranslation();
  const [initialLaunch] = useState(readInitialLaunchParams);
  const [activeMode, setActiveMode] = useState<PetAssistantMode>(initialLaunch.mode);
  const [armListenSignal, setArmListenSignal] = useState<number>(0);
  const [isCompact, setIsCompact] = useState<boolean>(false);
  const autoCompactedRef = useRef<boolean>(false);
  const prevRunningRef = useRef<boolean>(false);

  const [threads] = useState(() => new Map<string, Thread>());
  const roster = useSWR('pet-roster', loadRoster, { revalidateOnFocus: false });
  const tasks = useSWR('pet-tasks', runningTasks, { refreshInterval: 5000, dedupingInterval: 1000 });
  const [selected, setSelected] = useState<string>();
  const choices = roster.data ?? [];
  const recipient = selected ? choices.find((item) => item.toNodeId === selected) : choices[0];
  const [teamBusy, setTeamBusy] = useState(false);

  const applyCompact = useCallback((next: boolean) => {
    setIsCompact(next);
    window.electronAPI?.setPetAssistantCompact?.(next);
  }, []);

  const skyDive = useSkyDiveSession({
    active: activeMode === 'skydive',
    initialListening: initialLaunch.autoListen,
    armListenSignal,
  });

  // Subscribe to main-process open-mode & global summon hotkey events
  useEffect(() => {
    const unsubOpenMode = window.electronAPI?.onPetOpenMode?.(({ mode, autoListen }) => {
      setActiveMode(mode);
      if (mode === 'skydive') {
        autoCompactedRef.current = false;
        applyCompact(false);
        if (autoListen) {
          setArmListenSignal((n) => n + 1);
        }
      } else {
        autoCompactedRef.current = false;
        applyCompact(false);
      }
    });

    const unsubHotkey = window.electronAPI?.onSkyDiveHotkeyTriggered?.((evt) => {
      if (evt.action === 'summon_voice') {
        setActiveMode('skydive');
        autoCompactedRef.current = false;
        applyCompact(false);
        setArmListenSignal((n) => n + 1);
      }
    });

    return () => {
      unsubOpenMode?.();
      unsubHotkey?.();
    };
  }, [applyCompact]);

  // Respect shortcutEnabled setting when not actively executing
  useEffect(() => {
    if (!skyDive.settings.shortcutEnabled && activeMode === 'skydive' && !skyDive.isRunning) {
      setActiveMode('teams');
      applyCompact(false);
    }
  }, [activeMode, applyCompact, skyDive.isRunning, skyDive.settings.shortcutEnabled]);

  // Auto-compact HUD while executing Sky Dive; always expand when user approval or guidance is needed
  useEffect(() => {
    if (activeMode !== 'skydive') {
      prevRunningRef.current = false;
      if (isCompact) {
        autoCompactedRef.current = false;
        applyCompact(false);
      }
      return;
    }

    if (skyDive.needsAttention) {
      if (isCompact) {
        autoCompactedRef.current = false;
        applyCompact(false);
      }
      prevRunningRef.current = skyDive.isRunning;
      return;
    }

    if (skyDive.isRunning && !prevRunningRef.current && skyDive.settings.autoCompact) {
      autoCompactedRef.current = true;
      applyCompact(true);
    } else if (!skyDive.isRunning && prevRunningRef.current && autoCompactedRef.current) {
      autoCompactedRef.current = false;
      applyCompact(false);
    }

    prevRunningRef.current = skyDive.isRunning;
  }, [activeMode, applyCompact, isCompact, skyDive.isRunning, skyDive.needsAttention, skyDive.settings.autoCompact]);

  const handleModeChange = (nextMode: PetAssistantMode) => {
    setActiveMode(nextMode);
    if (nextMode !== 'skydive' && isCompact) {
      autoCompactedRef.current = false;
      applyCompact(false);
    }
  };

  const handleToggleCompact = () => {
    autoCompactedRef.current = false;
    applyCompact(!isCompact);
  };

  const busy = activeMode === 'teams' ? teamBusy : skyDive.isRunning;

  return (
    <main className={styles.panel}>
      <header className={styles.header}>
        <Robot size={20} />
        {skyDive.settings.shortcutEnabled ? (
          <Radio.Group
            type='button'
            size='mini'
            aria-label={t('pet.skyDive.modeSwitcher')}
            value={activeMode}
            onChange={(value) => handleModeChange(value as PetAssistantMode)}
          >
            <Radio value='skydive'>{t('pet.skyDive.tab')}</Radio>
            <Radio value='teams'>{t('pet.skyDive.teamsTab')}</Radio>
          </Radio.Group>
        ) : (
          <strong>{t('conversation.chat.jarvis.title')}</strong>
        )}
        <span className='flex-1' />
        {activeMode === 'skydive' && (
          <Button
            type='text'
            size='small'
            aria-label={isCompact ? t('pet.skyDive.expand') : t('pet.skyDive.compact')}
            title={isCompact ? t('pet.skyDive.expand') : t('pet.skyDive.compact')}
            icon={isCompact ? <FullScreenOne size={14} /> : <OffScreenOne size={14} />}
            onClick={handleToggleCompact}
            data-testid='pet-compact-toggle'
          />
        )}
        <Button
          type='text'
          size='small'
          aria-label={t('common.refresh')}
          disabled={busy}
          icon={<Refresh />}
          onClick={() => {
            if (activeMode === 'skydive') {
              void skyDive.refreshSkyDive();
            } else {
              void Promise.allSettled([roster.mutate(), tasks.mutate()]);
            }
          }}
        />
        <Button
          type='text'
          size='small'
          title={t('common.minimize')}
          aria-label={t('common.minimize')}
          icon={<Minus />}
          onClick={() => window.electronAPI?.minimizePet?.()}
        />
        <Button
          type='text'
          size='small'
          aria-label={t('common.close')}
          icon={<Close />}
          onClick={() => window.close()}
        />
      </header>

      {activeMode === 'skydive' ? (
        <SkyDivePanel controller={skyDive} isCompact={isCompact} />
      ) : (
        <>
          <section className={styles.tasks}>
            <strong>
              {t('common.tray.runningTasks')} · {tasks.data?.length ?? '…'}
            </strong>
            <div className={styles.rows}>
              {tasks.error
                ? t('common.loadFailed')
                : !tasks.data
                  ? t('common.loading')
                  : tasks.data.length === 0
                    ? t('team.routing.noTasks')
                    : tasks.data.map((task) => {
                        const target =
                          choices.find((item) => item.teamId && item.teamId === task.teamId) ??
                          choices.find((item) => item.toNodeId === task.departmentId);
                        const owner = [target?.label ?? task.departmentId, task.ownerName].filter(Boolean).join(' · ');
                        return (
                          <Button
                            className={styles.row}
                            type='text'
                            key={task.id}
                            disabled={!target || teamBusy}
                            onClick={() => setSelected(target?.toNodeId)}
                          >
                            <span title={task.title}>{task.title}</span>
                            <small>{owner}</small>
                          </Button>
                        );
                      })}
            </div>
          </section>
          <Select
            showSearch
            aria-label={t('team.organization.teams')}
            disabled={teamBusy}
            value={recipient?.toNodeId}
            onChange={setSelected}
            placeholder={
              roster.isLoading
                ? t('common.loading')
                : roster.error
                  ? t('common.loadFailed')
                  : t('team.sider.emptyTitle')
            }
            options={choices.map((item) => ({ label: item.label, value: item.toNodeId }))}
          />
          {recipient && (
            <TeamChat
              key={JSON.stringify([recipient.toNodeId, recipient.targetId])}
              recipient={recipient}
              onBusy={setTeamBusy}
              threads={threads}
            />
          )}
        </>
      )}
    </main>
  );
}
