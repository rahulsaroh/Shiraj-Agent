import { enforceDesktopControlPrompt } from '@/common/desktopControl';
import { parseTeamAdmin } from '@/common/team/teamAdmin';
import { showAdmin } from '@renderer/pages/team/admin/showAdmin';
import { ipcBridge } from '@/common';
import { stripSpokenBrackets } from '@/common/ecosystem';
import { parseCronExpression } from '@/common/org/orgCronRules';
import {
  flushPendingConversations,
  getOrganizationConversation,
  getOrgStoreSnapshot,
  useOrgStore,
} from '@/renderer/pages/organization/store/useOrgStore';
import type { OrgConversationMessage } from '@/types/organization';
import {
  hasProjectTeam,
  isRootCeoConversation,
  resolveProjectHead,
} from '@/renderer/pages/organization/utils/openOrgChat';
import { buildHistoryFallback } from '@/renderer/pages/organization/utils/agentTurn';
import { flattenTeams } from '@/renderer/pages/organization/utils/orgCoherence';
import { kokoroTtsService } from '@/renderer/services/voice/KokoroTtsService';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  destinations,
  findMatchingEntities,
  findNamedEntity,
  resolveJarvisCommand,
  resolveNamedTarget,
  resolveRecentChatFallback,
  type JarvisExecutionMode,
} from './capabilities';
import { useJarvisAgent, type JarvisPendingConfirmation } from './useJarvisAgent';

export type JarvisEntry = { id: string; role: 'user' | 'assistant'; content: string };

export type JarvisPendingApproval =
  | JarvisPendingConfirmation
  | {
      source: 'organization';
      requestId: string;
      title: string;
      detail?: string;
    }
  | {
      source: 'desktopControl';
      requestId: string;
      title: string;
      detail?: string;
    };

type WorkTarget = {
  name: string;
  agentId: string;
  targetType: 'ceo' | 'department_head' | 'project_head' | 'team_lead';
  departmentId?: string;
  projectId?: string;
  teamId?: string;
  orgTeamId?: string;
  chatId?: string;
  conversationId?: string;
};

const HISTORY_KEY = 'aion:jarvis:history';
const HISTORY_UPDATED = 'aion:jarvis:history-updated';
const TARGET_KEY = 'aion:jarvis:target';
const MODE_KEY = 'aion:jarvis:mode';
const RUNS_KEY = 'aion:jarvis:runs';

function readMode(): JarvisExecutionMode {
  try {
    const saved = localStorage.getItem(MODE_KEY);
    if (saved === 'organization' || saved === 'agent') return saved;
  } catch {
    // Storage unavailable.
  }
  return 'agent';
}

function saveMode(mode: JarvisExecutionMode) {
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {
    // Storage unavailable.
  }
}

function readTeamRuns(): Map<string, string> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(RUNS_KEY) || '{}');
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      return new Map(
        Object.entries(raw as Record<string, unknown>).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string'
        )
      );
    }
  } catch {
    // Ignore invalid storage.
  }
  return new Map();
}

function saveTeamRuns(runs: Map<string, string>) {
  try {
    localStorage.setItem(RUNS_KEY, JSON.stringify(Object.fromEntries(runs.entries())));
  } catch {
    // Storage unavailable.
  }
}

function readTarget(): WorkTarget | null {
  try {
    const saved = JSON.parse(localStorage.getItem(TARGET_KEY) || 'null') as WorkTarget | null;
    if (!saved || typeof saved.agentId !== 'string' || typeof saved.name !== 'string') return null;
    const snapshot = getOrgStoreSnapshot();
    if (saved.targetType === 'ceo' && saved.agentId === snapshot.hierarchy.rootCeo.ceoAgent.id) return saved;
    if (saved.targetType === 'project_head' && snapshot.projects.some((project) => project.id === saved.projectId))
      return saved;
    if (
      saved.targetType === 'department_head' &&
      snapshot.hierarchy.departments.some(
        (department) => department.id === saved.departmentId && department.departmentCeoAgent.id === saved.agentId
      )
    )
      return saved;
    if (
      saved.targetType === 'team_lead' &&
      snapshot.hierarchy.departments.some(
        (department) =>
          department.id === saved.departmentId &&
          flattenTeams(department.teams).some(
            (team) => team.id === saved.orgTeamId && team.teamLeadAgent.id === saved.agentId
          )
      )
    )
      return saved;
  } catch {
    // An old or unavailable target is resolved again from the Organization graph.
  }
  return null;
}

function saveTarget(target: WorkTarget) {
  try {
    localStorage.setItem(TARGET_KEY, JSON.stringify(target));
  } catch {
    /* Storage unavailable. */
  }
}

function readHistory(): JarvisEntry[] {
  try {
    const history: unknown = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
    if (Array.isArray(history))
      return history.filter(
        (item): item is JarvisEntry =>
          item &&
          typeof item.id === 'string' &&
          typeof item.content === 'string' &&
          ['user', 'assistant'].includes(item.role)
      );
  } catch {
    // Storage may be unavailable in private sessions.
  }
  return [];
}

/** Owns the Jarvis autonomous agent session, Organization delegation, approvals, and live telemetry. */
export function useJarvisController() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const {
    setActiveScope,
    setCommandCenterTab,
    setOrgViewMode,
    setSelectedConversationId,
    setSelectedDepartment,
    setSelectedProject,
    setSelectedTeam,
    openChat,
    openProjectTeamChat,
    openDepartmentTeamChat,
    openTeamChat,
    addOrgCronJob,
    updateOrgCronJob,
    addOrgConversation,
    setConversationWorking,
    recordTeamChatPrompt,
  } = useOrgStore();

  const agent = useJarvisAgent();
  const [mode, setModeState] = useState<JarvisExecutionMode>(readMode);
  const [history, setHistory] = useState<JarvisEntry[]>(readHistory);
  const [latest, setLatest] = useState<JarvisEntry | null>(null);
  const [latestDisplay, setLatestDisplay] = useState<JarvisEntry | null>(() => {
    const existing = readHistory();
    return [...existing].toReversed().find((item) => item.role === 'assistant') ?? null;
  });
  const [pending, setPending] = useState(0);
  const [pendingOrgApproval, setPendingOrgApproval] = useState<{
    source: 'organization';
    requestId: string;
    title: string;
    detail?: string;
  } | null>(null);
  const [pendingDesktopApproval, setPendingDesktopApproval] = useState<{
    source: 'desktopControl';
    requestId: string;
    title: string;
    detail?: string;
  } | null>(null);
  const mounted = useRef(true);
  const [initialTarget] = useState(readTarget);
  const target = useRef<WorkTarget | null>(initialTarget);
  const teamRuns = useRef<Map<string, string>>(readTeamRuns());
  const [activity, setActivity] = useState('');

  const setMode = useCallback((nextMode: JarvisExecutionMode) => {
    setModeState(nextMode);
    saveMode(nextMode);
  }, []);

  useEffect(() => {
    mounted.current = true;
    const refresh = () => setHistory(readHistory());
    window.addEventListener(HISTORY_UPDATED, refresh);
    return () => {
      mounted.current = false;
      window.removeEventListener(HISTORY_UPDATED, refresh);
    };
  }, []);

  // Track Organization approval requests so Jarvis can approve/deny them by voice or HUD.
  useEffect(() => {
    return ipcBridge.org.onApprovalRequest((request) => {
      if (!mounted.current) return;
      setPendingOrgApproval({
        source: 'organization',
        requestId: request.requestId,
        title: request.reason || request.kind,
        detail: request.command || request.filePath || request.cwd,
      });
    });
  }, []);

  // Track Desktop Control approval requests & emergency stops for hands-free voice approval.
  useEffect(() => {
    const unsubApproval = window.electronAPI?.onDesktopControlApprovalRequested?.((request) => {
      if (!mounted.current) return;
      setPendingDesktopApproval({
        source: 'desktopControl',
        requestId: request.id,
        title: request.summary,
        detail: request.details,
      });
    });
    const unsubStop = window.electronAPI?.onDesktopControlEmergencyStopped?.(() => {
      if (!mounted.current) return;
      setPendingDesktopApproval(null);
    });
    return () => {
      unsubApproval?.();
      unsubStop?.();
    };
  }, []);

  const append = useCallback((entry: JarvisEntry) => {
    const next = [...readHistory(), entry].slice(-200);
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
    } catch {
      if (mounted.current) setHistory((current) => [...current, entry]);
      return;
    }
    window.dispatchEvent(new Event(HISTORY_UPDATED));
  }, []);

  const reply = useCallback(
    (content: string, options?: { speak?: boolean }) => {
      const entry: JarvisEntry = { id: crypto.randomUUID(), role: 'assistant', content };
      append(entry);
      if (mounted.current) {
        setLatestDisplay(entry);
        if (options?.speak !== false) {
          setLatest(entry);
        }
      }
    },
    [append]
  );

  useEffect(() => {
    const onRun = (event: Parameters<Parameters<typeof ipcBridge.team.runUpdated.on>[0]>[0]) => {
      const name = teamRuns.current.get(event.team_run_id);
      if (!name) return;
      setActivity(`${name}: ${event.status}`);
      if (['completed', 'cancelled', 'failed'].includes(event.status)) {
        teamRuns.current.delete(event.team_run_id);
        saveTeamRuns(teamRuns.current);
        reply(`${name}: ${event.status}`);
      }
    };
    const subscriptions = [
      ipcBridge.team.runUpdated,
      ipcBridge.team.runCompleted,
      ipcBridge.team.runCancelled,
      ipcBridge.team.runFailed,
    ].map((event) => event.on(onRun));
    return () => subscriptions.forEach((unsubscribe) => unsubscribe());
  }, [reply]);

  const pendingApproval: JarvisPendingApproval | null = useMemo(
    () => pendingDesktopApproval ?? agent.pendingConfirmation ?? pendingOrgApproval,
    [pendingDesktopApproval, agent.pendingConfirmation, pendingOrgApproval]
  );

  const approvePending = useCallback(
    async (always = false): Promise<boolean> => {
      if (pendingDesktopApproval) {
        const res = await window.electronAPI?.desktopControlRespondApproval?.({
          id: pendingDesktopApproval.requestId,
          approved: true,
          alwaysAllow: always,
        });
        setPendingDesktopApproval(null);
        return Boolean(res?.success ? res.data : true);
      }
      if (agent.pendingConfirmation) {
        return await agent.respondConfirmation(true, always);
      }
      if (pendingOrgApproval) {
        ipcBridge.org.sendApprovalDecision({
          requestId: pendingOrgApproval.requestId,
          decision: always ? 'allow_always' : 'allow',
        });
        setPendingOrgApproval(null);
        return true;
      }
      return false;
    },
    [pendingDesktopApproval, agent, pendingOrgApproval]
  );

  const denyPending = useCallback(async (): Promise<boolean> => {
    if (pendingDesktopApproval) {
      await window.electronAPI?.desktopControlRespondApproval?.({
        id: pendingDesktopApproval.requestId,
        approved: false,
      });
      setPendingDesktopApproval(null);
      return true;
    }
    if (agent.pendingConfirmation) {
      return await agent.respondConfirmation(false);
    }
    if (pendingOrgApproval) {
      ipcBridge.org.sendApprovalDecision({
        requestId: pendingOrgApproval.requestId,
        decision: 'deny',
      });
      setPendingOrgApproval(null);
      return true;
    }
    return false;
  }, [pendingDesktopApproval, agent, pendingOrgApproval]);

  const stopAll = useCallback(async () => {
    kokoroTtsService.stop();
    setPendingDesktopApproval(null);
    if (window.electronAPI?.desktopControlGetStatus && window.electronAPI?.desktopControlEmergencyStop) {
      try {
        const statusRes = await window.electronAPI.desktopControlGetStatus();
        if (statusRes?.success && statusRes.data?.enabled && !statusRes.data.emergencyAborted) {
          await window.electronAPI.desktopControlEmergencyStop();
        }
      } catch {
        // Ignore bridge errors when stopping
      }
    }
    await agent.cancelTurn();
    setActivity('');
  }, [agent]);

  const clearHistory = useCallback(() => {
    try {
      localStorage.removeItem(HISTORY_KEY);
    } catch {
      // Storage unavailable.
    }
    setHistory([]);
    setLatest(null);
    setLatestDisplay(null);
    setActivity('');
    agent.resetSession();
    window.dispatchEvent(new Event(HISTORY_UPDATED));
  }, [agent]);

  const work = useCallback(
    async (destination: WorkTarget, directive: string, memoryContext?: string) => {
      const snapshot = getOrgStoreSnapshot();
      const department = snapshot.hierarchy.departments.find((item) => item.id === destination.departmentId);
      const project = snapshot.projects.find((item) => item.id === destination.projectId);
      const orgTeam =
        department && destination.orgTeamId
          ? flattenTeams(department.teams).find((team) => team.id === destination.orgTeamId)
          : undefined;
      const valid =
        destination.targetType === 'ceo'
          ? snapshot.hierarchy.rootCeo.ceoAgent.id === destination.agentId
          : destination.targetType === 'project_head'
            ? Boolean(project && project.departmentId === department?.id)
            : destination.targetType === 'team_lead'
              ? orgTeam?.teamLeadAgent.id === destination.agentId
              : department?.departmentCeoAgent.id === destination.agentId;
      if (!valid) throw new Error(t('conversation.chat.jarvis.targetNotFound', { name: destination.name }));
      setActivity(`${destination.name}: ${t('team.organization.processingDirective')}`);
      if (destination.teamId) {
        const chat = destination.chatId ? getOrganizationConversation(destination.chatId) : undefined;
        if (
          destination.teamId !== chat?.backendTeamId &&
          destination.teamId !== project?.backendTeamId &&
          destination.teamId !== department?.backendTeamId &&
          destination.teamId !== orgTeam?.backendTeamId
        ) {
          throw new Error(t('conversation.chat.jarvis.targetNotFound', { name: destination.name }));
        }
        const request = parseTeamAdmin(directive);
        if (request) {
          await showAdmin(t, [destination.teamId], request, true);
          return;
        }
        const ack = await ipcBridge.team.sendMessage.invoke({
          team_id: destination.teamId,
          input: memoryContext ? `${memoryContext}\n\n${directive}` : directive,
        });
        teamRuns.current.set(ack.run.team_run_id, destination.name);
        saveTeamRuns(teamRuns.current);
        if (destination.chatId) recordTeamChatPrompt(destination.chatId, directive);
        reply(`${destination.name}: ${ack.enqueue_status}`);
        return;
      }
      const idempotencyKey = `jarvis:${crypto.randomUUID()}`;
      const runId = `run-${idempotencyKey}`;
      const chat = destination.chatId ? getOrganizationConversation(destination.chatId) : undefined;
      if (chat && snapshot.workingConversationIds.includes(chat.id))
        throw new Error(t('team.organization.processingDirective'));
      if (chat) {
        const message: OrgConversationMessage = {
          id: `msg-${idempotencyKey}-u`,
          role: 'user',
          sender: t('conversation.chat.jarvis.mode'),
          content: directive,
          timestamp: Date.now(),
          mainRunKey: idempotencyKey,
        };
        addOrgConversation({
          ...chat,
          mode: 'organization',
          messages: [...chat.messages, message],
          timestamp: message.timestamp,
        });
        setConversationWorking(chat.id, true);
      }
      const unsubscribe = ipcBridge.org.onOrgEvent((event) => {
        if (!mounted.current || event.payload?.runId !== runId) return;
        if (event.type === 'org.runProgress' && typeof event.payload.message === 'string') {
          setActivity(`${destination.name}: ${event.payload.message}`);
        } else if (event.type === 'org.directiveActivity') {
          const phase = event.payload.phase;
          if (phase === 'tool') setActivity(`${destination.name}: ${t('team.organization.executing')}`);
          if (phase === 'responding') setActivity(`${destination.name}: ${t('team.organization.responding')}`);
          if (phase === 'approval') setActivity(`${destination.name}: ${t('messages.permissionRequest')}`);
          if (phase === 'delegating' && typeof event.payload.target === 'string') {
            setActivity(
              `${destination.name}: ${t('team.organization.directiveHandingOff', { target: event.payload.target })}`
            );
          }
        }
      });
      try {
        if (chat && !(await flushPendingConversations())) throw new Error(t('common.saveFailed'));
        if (!mounted.current) throw new Error(t('common.cancel'));
        const result = await ipcBridge.org.runDirective({
          fromNodeId: snapshot.hierarchy.rootCeo.ceoAgent.id,
          toNodeId: destination.agentId,
          targetId: destination.agentId,
          targetType: destination.targetType,
          sessionContext: memoryContext,
          departmentId: destination.departmentId,
          projectId: destination.projectId,
          backendConversationId: chat?.backendConversationId ?? destination.conversationId,
          assistantId: chat?.assistantId,
          assistantModel: chat?.assistantModel && {
            modelId: chat.assistantModel.modelId,
            providerId: chat.assistantModel.providerId,
          },
          assistantThoughtLevel: chat?.assistantThoughtLevel,
          historyFallback: chat ? buildHistoryFallback(chat.messages, destination.name) : undefined,
          directive,
          depth: 0,
          idempotencyKey,
        });
        if (!result.success) throw new Error(result.summary);
        if (result.conversationId) {
          destination.conversationId = result.conversationId;
          if (target.current === destination) saveTarget(destination);
        }
        const current = chat ? getOrganizationConversation(chat.id) : undefined;
        if (current && !current.messages.some((message) => message.id === `msg-${idempotencyKey}-a`)) {
          const message: OrgConversationMessage = {
            id: `msg-${idempotencyKey}-a`,
            role: 'assistant',
            sender: destination.name,
            content: result.summary,
            timestamp: Date.now(),
            tokenUsage: result.tokenUsage,
          };
          addOrgConversation({
            ...current,
            mode: 'organization',
            backendConversationId: result.conversationId ?? current.backendConversationId,
            messages: [...current.messages, message],
            timestamp: message.timestamp,
            summary: result.summary,
          });
        }
        if (mounted.current) setActivity(`${destination.name}: ${t('common.success')}`);
        reply(result.summary);
      } catch (error) {
        const current = chat ? getOrganizationConversation(chat.id) : undefined;
        if (current) {
          const message: OrgConversationMessage = {
            id: crypto.randomUUID(),
            role: 'system_error',
            sender: destination.name,
            content: error instanceof Error ? error.message : String(error),
            timestamp: Date.now(),
          };
          addOrgConversation({
            ...current,
            mode: 'organization',
            messages: [...current.messages, message],
            timestamp: message.timestamp,
          });
        }
        throw error;
      } finally {
        unsubscribe();
        if (chat) setConversationWorking(chat.id, false);
      }
    },
    [addOrgConversation, recordTeamChatPrompt, reply, setConversationWorking, t]
  );

  const submit = useCallback(
    async (prompt: string, memoryContext?: string) => {
      const text = prompt.trim();
      if (!text) return;

      let command = resolveJarvisCommand(text);

      // Handle immediate real-time control commands without waiting on pending turns.
      if (command?.kind === 'stop') {
        await stopAll();
        append({ id: crypto.randomUUID(), role: 'user', content: text });
        reply(t('conversation.chat.jarvis.stopped', { defaultValue: 'Stopped.' }));
        return;
      }
      if (command?.kind === 'approve') {
        const handled = await approvePending(command.always);
        append({ id: crypto.randomUUID(), role: 'user', content: text });
        reply(
          handled
            ? t('conversation.chat.jarvis.approved', { defaultValue: 'Approved.' })
            : t('conversation.chat.jarvis.noPendingApproval', { defaultValue: 'No pending approval.' })
        );
        return;
      }
      if (command?.kind === 'deny') {
        const handled = await denyPending();
        append({ id: crypto.randomUUID(), role: 'user', content: text });
        reply(
          handled
            ? t('conversation.chat.jarvis.denied', { defaultValue: 'Denied.' })
            : t('conversation.chat.jarvis.noPendingApproval', { defaultValue: 'No pending approval.' })
        );
        return;
      }

      append({ id: crypto.randomUUID(), role: 'user', content: text });
      setPending((previous) => previous + 1);
      try {
        if (!command) {
          const snapshot = getOrgStoreSnapshot();
          command =
            resolveNamedTarget(text, [
              ...snapshot.hierarchy.departments.map(({ id, name }) => ({
                id,
                name,
                type: 'department_head' as const,
              })),
              ...snapshot.projects.map(({ id, name }) => ({ id, name, type: 'project_head' as const })),
              ...snapshot.hierarchy.departments.flatMap((department) =>
                flattenTeams(department.teams ?? []).map(({ id, name }) => ({ id, name, type: 'team_lead' as const }))
              ),
            ]) ?? resolveRecentChatFallback(text);
        }

        if (!mounted.current) return;

        if (!command) {
          // 2027 Ecosystem voice/text quick intents (Pause/Resume automations + Quick Life Check-in)
          const lowerText = text.trim().toLowerCase();
          if (/^(pause|stop)\s+(all\s+)?automations?$/i.test(lowerText)) {
            const res = await ipcBridge.ecosystem.setPauseAll(true);
            reply(res.success ? 'All scheduled automations are now paused.' : 'Could not pause automations right now.');
            return;
          }
          if (/^resume\s+(all\s+)?automations?$/i.test(lowerText)) {
            const res = await ipcBridge.ecosystem.setPauseAll(false);
            reply(res.success ? 'All scheduled automations have resumed.' : 'Could not resume automations right now.');
            return;
          }
          const quickLifeMatch = /^log\s+(mood|workout|steps)\s+(\d+(?:\.\d+)?)(?:\s+(.+))?$/i.exec(text.trim());
          if (quickLifeMatch) {
            const metricKind = quickLifeMatch[1].toLowerCase();
            const numVal = Number(quickLifeMatch[2]);
            const extraNote = quickLifeMatch[3]?.trim();
            const checkinPayload: Record<string, unknown> = { source: 'jarvis_voice' };
            if (metricKind === 'mood') checkinPayload.moodScore = Math.max(1, Math.min(5, Math.round(numVal)));
            else if (metricKind === 'workout') checkinPayload.exerciseMinutes = Math.max(0, Math.round(numVal));
            else if (metricKind === 'steps') checkinPayload.steps = Math.max(0, Math.round(numVal));
            if (extraNote) checkinPayload.journalNote = extraNote;
            const res = await ipcBridge.ecosystem.recordDailyCheckin(checkinPayload);
            reply(
              res.success
                ? `Logged ${metricKind} ${Math.round(numVal)} into your daily health log.`
                : 'Could not save your life check-in right now.'
            );
            return;
          }

          if (mode === 'agent') {
            setActivity(t('conversation.chat.jarvis.state.thinking'));
            const responseText = await agent.runPrompt(text, {
              route: location.pathname,
              memoryContext,
            });
            if (!mounted.current) return;
            setActivity('');
            if (responseText) {
              // useJarvisVoice skips re-speaking when streaming TTS already spoke this reply.
              reply(responseText);
            }
            return;
          }

          // Organization mode fallback: route to active target or Root CEO.
          const root = getOrgStoreSnapshot().hierarchy.rootCeo.ceoAgent;
          let destination = target.current;
          if (!destination) {
            const opened = openChat({ type: 'ceo', id: 'root-ceo' });
            if (!opened.ok) throw new Error(opened.error);
            const snapshot = getOrgStoreSnapshot();
            const chat = snapshot.conversations.find(
              (item) => item.id === snapshot.selectedConversationId && item.targetAgentId === root.id
            );
            destination = {
              name: root.name,
              agentId: root.id,
              targetType: 'ceo',
              chatId: chat?.id,
              conversationId: chat?.backendConversationId,
            };
          }
          target.current = destination;
          saveTarget(destination);
          await work(destination, text, memoryContext);
          return;
        }

        switch (command.kind) {
          case 'clearSession':
            clearHistory();
            reply(t('conversation.chat.jarvis.sessionCleared', { defaultValue: 'Started a fresh Jarvis session.' }));
            break;
          case 'setMode':
            setMode(command.mode);
            reply(
              command.mode === 'agent'
                ? t('conversation.chat.jarvis.modeAgent', { defaultValue: 'Autonomous Agent mode active.' })
                : t('conversation.chat.jarvis.modeOrganization', { defaultValue: 'Organization mode active.' })
            );
            break;
          case 'desktopControl': {
            const api = window.electronAPI;
            if (!api?.desktopControlGetStatus) {
              reply(
                t('conversation.chat.jarvis.desktopControlUnavailable', {
                  defaultValue: 'Desktop Control is not available in this environment.',
                })
              );
              break;
            }
            if (command.action === 'enable') {
              const res = await api.desktopControlUpdateConfig?.({ enabled: true });
              reply(
                res?.success
                  ? t('conversation.chat.jarvis.desktopControlEnabled', {
                      defaultValue: 'Desktop Control is now enabled. Tell me what to click, type, or open.',
                    })
                  : t('conversation.chat.jarvis.desktopControlFailed', {
                      defaultValue: 'Could not update Desktop Control settings.',
                    })
              );
              break;
            }
            if (command.action === 'disable') {
              const res = await api.desktopControlUpdateConfig?.({ enabled: false });
              reply(
                res?.success
                  ? t('conversation.chat.jarvis.desktopControlDisabled', {
                      defaultValue: 'Desktop Control is now disabled.',
                    })
                  : t('conversation.chat.jarvis.desktopControlFailed', {
                      defaultValue: 'Could not update Desktop Control settings.',
                    })
              );
              break;
            }
            if (command.action === 'stop') {
              await api.desktopControlEmergencyStop?.();
              reply(
                t('conversation.chat.jarvis.desktopControlPaused', {
                  defaultValue: 'Desktop Control paused by Emergency Stop.',
                })
              );
              break;
            }
            if (command.action === 'resume') {
              await api.desktopControlResume?.();
              reply(
                t('conversation.chat.jarvis.desktopControlResumed', {
                  defaultValue: 'Desktop Control resumed.',
                })
              );
              break;
            }
            if (command.action === 'use') {
              const statusRes = await api.desktopControlGetStatus();
              const status = statusRes?.data;
              if (status && !status.supported) {
                reply(
                  t('conversation.chat.jarvis.desktopControlUnavailable', {
                    defaultValue: 'Desktop Control is not available in this environment.',
                  })
                );
                break;
              }
              if (status && !status.enabled && api.desktopControlUpdateConfig) {
                await api.desktopControlUpdateConfig({ enabled: true });
              }
              if (status?.emergencyAborted && api.desktopControlResume) {
                await api.desktopControlResume();
              }
              const taskText =
                command.directive?.trim() ||
                'Use my desktop: start by taking a screenshot and listing open windows so you can see what is on screen.';
              const desktopPrompt = enforceDesktopControlPrompt(taskText, { enabled: true, force: true });
              setActivity(t('conversation.chat.jarvis.state.thinking'));
              if (mode === 'agent') {
                const responseText = await agent.runPrompt(desktopPrompt, {
                  route: location.pathname,
                  memoryContext,
                });
                if (!mounted.current) return;
                setActivity('');
                if (responseText) {
                  reply(responseText);
                }
              } else {
                const root = getOrgStoreSnapshot().hierarchy.rootCeo.ceoAgent;
                let destination = target.current;
                if (!destination) {
                  const opened = openChat({ type: 'ceo', id: 'root-ceo' });
                  if (!opened.ok) throw new Error(opened.error);
                  const snapshot = getOrgStoreSnapshot();
                  const chat = snapshot.conversations.find(
                    (item) => item.id === snapshot.selectedConversationId && item.targetAgentId === root.id
                  );
                  destination = {
                    name: root.name,
                    agentId: root.id,
                    targetType: 'ceo',
                    chatId: chat?.id,
                    conversationId: chat?.backendConversationId,
                  };
                }
                target.current = destination;
                saveTarget(destination);
                await work(destination, desktopPrompt, memoryContext);
              }
              break;
            }
            const statusRes = await api.desktopControlGetStatus();
            if (!statusRes?.success || !statusRes.data) {
              reply(
                t('conversation.chat.jarvis.desktopControlFailed', {
                  defaultValue: 'Could not read Desktop Control status.',
                })
              );
              break;
            }
            const st = statusRes.data;
            reply(
              st.enabled
                ? st.emergencyAborted
                  ? t('conversation.chat.jarvis.desktopControlStatusPaused', {
                      defaultValue: 'Desktop Control is enabled but paused by Emergency Stop.',
                    })
                  : t('conversation.chat.jarvis.desktopControlStatusOn', {
                      defaultValue: 'Desktop Control is active and ready.',
                    })
                : t('conversation.chat.jarvis.desktopControlStatusOff', {
                    defaultValue: 'Desktop Control is currently disabled.',
                  })
            );
            break;
          }
          case 'pickWorkspace': {
            if (command.path) {
              agent.setWorkspacePath(command.path);
              reply(
                t('conversation.chat.jarvis.workspaceSet', {
                  path: command.path,
                  defaultValue: `Workspace set to ${command.path}.`,
                })
              );
            } else {
              const picked = await agent.pickWorkspace();
              reply(
                picked
                  ? t('conversation.chat.jarvis.workspaceSet', {
                      path: picked,
                      defaultValue: `Workspace set to ${picked}.`,
                    })
                  : t('common.cancel')
              );
            }
            break;
          }
          case 'clarifyTarget':
            reply(t('conversation.chat.jarvis.targetNotFound', { name: command.name }));
            break;
          case 'navigate':
            if (
              command.destination === 'workplace' ||
              command.destination === 'home' ||
              command.destination === 'chat'
            ) {
              setActiveScope('workplace');
            } else if (command.destination === 'organization') {
              setActiveScope('organization');
            }
            await navigate(destinations[command.destination]);
            reply(t('conversation.chat.jarvis.opened', { name: command.destination }));
            break;
          case 'openCeo': {
            setActiveScope('organization');
            const root = getOrgStoreSnapshot().hierarchy.rootCeo.ceoAgent;
            const opened = openChat({ type: 'ceo', id: 'root-ceo' });
            if (!opened.ok) throw new Error(opened.error);
            if (!mounted.current) return;
            const snapshot = getOrgStoreSnapshot();
            const chat = snapshot.conversations.find(
              (item) => item.id === snapshot.selectedConversationId && isRootCeoConversation(item, root.id)
            );
            const destination: WorkTarget = {
              name: root.name,
              agentId: root.id,
              targetType: 'ceo',
              chatId: chat?.id,
              conversationId: chat?.backendConversationId,
            };
            target.current = destination;
            saveTarget(destination);
            await navigate('/organization');
            reply(t('conversation.chat.jarvis.opened', { name: root.name }));
            if (command.directive) await work(destination, command.directive, memoryContext);
            break;
          }
          case 'openRecentChat': {
            const { scope, query: rawQuery, directive } = command;
            const snapshot = getOrgStoreSnapshot();
            const root = snapshot.hierarchy.rootCeo.ceoAgent;
            const teamMap = new Map(
              snapshot.hierarchy.departments.flatMap((department) =>
                flattenTeams(department.teams ?? []).map((team) => [team.id, { team, department }] as const)
              )
            );
            const candidates = snapshot.conversations
              .filter((item) => item.mode !== 'workplace' && (item.messages.length > 0 || Boolean(item.backendTeamId)))
              .filter((item) => {
                if (scope === 'ceo') return isRootCeoConversation(item, root.id);
                if (scope === 'project') return Boolean(item.projectId);
                if (scope === 'department') return Boolean(item.departmentId && !item.projectId && !item.teamId);
                if (scope === 'team') return Boolean(item.teamId && !item.projectId);
                return true;
              })
              .toSorted((a, b) => (b.updatedAt ?? b.timestamp) - (a.updatedAt ?? a.timestamp));

            const query = rawQuery?.trim();
            const chosen = query
              ? (() => {
                  const searchItems = candidates.map((item) => {
                    const project = item.projectId
                      ? snapshot.projects.find((proj) => proj.id === item.projectId)
                      : undefined;
                    const deptId = item.departmentId ?? project?.departmentId;
                    const dept = deptId ? snapshot.hierarchy.departments.find((d) => d.id === deptId) : undefined;
                    const teamEntry = item.teamId ? teamMap.get(item.teamId) : undefined;
                    const label = [item.title, item.targetAgentName, project?.name, dept?.name, teamEntry?.team.name]
                      .filter(Boolean)
                      .join(' ');
                    return { id: item.id, name: label, conversation: item };
                  });
                  return findMatchingEntities(searchItems, query)[0]?.conversation;
                })()
              : candidates[0];

            if (!chosen) {
              reply(
                t('conversation.chat.jarvis.targetNotFound', {
                  name: query ?? scope ?? 'recent chat',
                })
              );
              break;
            }

            const isCeo = isRootCeoConversation(chosen, root.id);
            const project = chosen.projectId
              ? snapshot.projects.find((proj) => proj.id === chosen.projectId)
              : undefined;
            const teamEntry = chosen.teamId ? teamMap.get(chosen.teamId) : undefined;
            const departmentId = chosen.departmentId ?? project?.departmentId ?? teamEntry?.department.id;
            const department = departmentId
              ? snapshot.hierarchy.departments.find((dept) => dept.id === departmentId)
              : undefined;

            setActiveScope('organization');
            setSelectedDepartment(departmentId ?? null);
            if (chosen.teamId) setSelectedTeam(chosen.teamId);
            if (chosen.projectId) setSelectedProject(chosen.projectId);
            setSelectedConversationId(chosen.id);
            setOrgViewMode('chat');

            let label = chosen.title || chosen.targetAgentName || root.name;
            let destination: WorkTarget | null = null;
            if (isCeo) {
              label = root.name;
              destination = {
                name: root.name,
                agentId: root.id,
                targetType: 'ceo',
                chatId: chosen.id,
                conversationId: chosen.backendConversationId,
              };
            } else if (project && department) {
              const headAgent = resolveProjectHead(project, snapshot.hierarchy);
              label = project.name;
              destination = {
                name: project.name,
                agentId: headAgent.id,
                targetType: 'project_head',
                departmentId: department.id,
                projectId: project.id,
                teamId: chosen.backendTeamId,
                chatId: chosen.id,
                conversationId: chosen.backendConversationId,
              };
            } else if (teamEntry) {
              label = teamEntry.team.name;
              destination = {
                name: teamEntry.team.name,
                agentId: teamEntry.team.teamLeadAgent.id,
                targetType: 'team_lead',
                departmentId: teamEntry.department.id,
                orgTeamId: teamEntry.team.id,
                teamId: chosen.backendTeamId,
                chatId: chosen.id,
                conversationId: chosen.backendConversationId,
              };
            } else if (department) {
              label = department.name;
              destination = {
                name: department.name,
                agentId: department.departmentCeoAgent.id,
                targetType: 'department_head',
                departmentId: department.id,
                teamId: chosen.backendTeamId,
                chatId: chosen.id,
                conversationId: chosen.backendConversationId,
              };
            }

            if (destination) {
              target.current = destination;
              saveTarget(destination);
            }
            await navigate('/organization');
            reply(t('conversation.chat.jarvis.opened', { name: label }));
            if (directive && destination) await work(destination, directive, memoryContext);
            break;
          }
          case 'organization': {
            setActiveScope('organization');
            const snapshot = getOrgStoreSnapshot();
            const items = command.target === 'project_head' ? snapshot.projects : snapshot.hierarchy.departments;
            const entity = findNamedEntity(
              items.map(({ id, name }) => ({ id, name })),
              command.name
            );
            if (!entity) {
              reply(t('conversation.chat.jarvis.targetNotFound', { name: command.name }));
              break;
            }
            const project =
              command.target === 'project_head' ? snapshot.projects.find((item) => item.id === entity.id) : undefined;
            const department = snapshot.hierarchy.departments.find(
              (item) => item.id === (project?.departmentId ?? entity.id)
            );
            if (!department) throw new Error(t('conversation.chat.jarvis.targetNotFound', { name: entity.name }));
            const headAgent = project ? resolveProjectHead(project, snapshot.hierarchy) : department.departmentCeoAgent;
            let teamId: string | undefined;
            if (project && hasProjectTeam(project, snapshot.hierarchy, snapshot.conversations)) {
              teamId = await openProjectTeamChat(project.id);
            } else if (!project && (department.backendTeamId || department.cliDefaults)) {
              teamId = await openDepartmentTeamChat(department.id);
            } else {
              const result = openChat({ type: command.target, id: entity.id });
              if (!result.ok) throw new Error(result.error);
            }
            if (!mounted.current) return;
            const conversation = getOrgStoreSnapshot().conversations.find(
              (item) =>
                item.id === getOrgStoreSnapshot().selectedConversationId &&
                (item.targetAgentId === headAgent.id || (teamId && item.backendTeamId === teamId))
            );
            const destination: WorkTarget = {
              name: entity.name,
              agentId: headAgent.id,
              targetType: command.target,
              departmentId: department.id,
              projectId: project?.id,
              teamId,
              chatId: conversation?.id,
              conversationId: conversation?.backendConversationId,
            };
            target.current = destination;
            saveTarget(destination);
            await navigate('/organization');
            reply(t('conversation.chat.jarvis.opened', { name: entity.name }));
            if (command.directive) await work(destination, command.directive, memoryContext);
            break;
          }
          case 'organizationTeam': {
            setActiveScope('organization');
            const snapshot = getOrgStoreSnapshot();
            const teams = snapshot.hierarchy.departments.flatMap((department) =>
              flattenTeams(department.teams).map((team) => ({ ...team, departmentId: department.id }))
            );
            const team = findNamedEntity(teams, command.name);
            if (!team) {
              reply(t('conversation.chat.jarvis.targetNotFound', { name: command.name }));
              break;
            }
            await openTeamChat(team.id);
            if (!mounted.current) return;
            const opened = getOrgStoreSnapshot();
            const chat = opened.conversations.find(
              (item) => item.id === opened.selectedConversationId && item.teamId === team.id
            );
            if (!chat?.backendTeamId) throw new Error(t('common.loadFailed'));
            const destination: WorkTarget = {
              name: team.name,
              agentId: team.teamLeadAgent.id,
              targetType: 'team_lead',
              orgTeamId: team.id,
              teamId: chat.backendTeamId,
              chatId: chat.id,
              departmentId: team.departmentId,
            };
            target.current = destination;
            saveTarget(destination);
            await navigate('/organization');
            reply(t('conversation.chat.jarvis.opened', { name: team.name }));
            if (command.directive) await work(destination, command.directive, memoryContext);
            break;
          }
          case 'listAutomation': {
            const jobs = getOrgStoreSnapshot().cronJobs;
            reply(
              jobs
                .map((job) => `${job.name}: ${t(job.enabled ? 'cron.status.active' : 'cron.status.paused')}`)
                .join('\n') || t('cron.status.unconfigured')
            );
            break;
          }
          case 'automationStatus': {
            const job = findNamedEntity(getOrgStoreSnapshot().cronJobs, command.name);
            if (!job?.backendJobId) {
              reply(t('conversation.chat.jarvis.targetNotFound', { name: command.name }));
              break;
            }
            const status = await ipcBridge.cron.getJob.invoke({ job_id: job.backendJobId });
            if (!status) throw new Error(t('common.loadFailed'));
            const formatTime = (time: number) => new Date(time).toLocaleString();
            const lines = [`${job.name}: ${t(status.enabled ? 'cron.status.active' : 'cron.status.paused')}`];
            if (status.state.next_run_at_ms)
              lines.push(`${t('cron.nextRun')}: ${formatTime(status.state.next_run_at_ms)}`);
            if (status.state.last_run_at_ms)
              lines.push(
                `${t('cron.lastRun')}: ${formatTime(status.state.last_run_at_ms)} (${status.state.last_status ?? t('common.status')})`
              );
            if (status.state.last_error) lines.push(t('cron.lastErrorWithDetail', { error: status.state.last_error }));
            reply(lines.join('\n'));
            break;
          }
          case 'setAutomation': {
            const job = findNamedEntity(getOrgStoreSnapshot().cronJobs, command.name);
            if (!job) {
              reply(t('conversation.chat.jarvis.targetNotFound', { name: command.name }));
              break;
            }
            if (!job.backendJobId) throw new Error(t('common.saveFailed'));
            await ipcBridge.cron.updateJob.invoke({ job_id: job.backendJobId, updates: { enabled: command.enabled } });
            const updated = await ipcBridge.cron.getJob.invoke({ job_id: job.backendJobId });
            if (!updated || updated.enabled !== command.enabled) throw new Error(t('common.saveFailed'));
            updateOrgCronJob(job.id, {
              enabled: command.enabled,
              nextRunAt: command.enabled ? updated.state.next_run_at_ms : undefined,
            });
            reply(`${updated.name}: ${t(updated.enabled ? 'cron.status.active' : 'cron.status.paused')}`);
            break;
          }
          case 'scheduleAutomation': {
            const snapshot = getOrgStoreSnapshot();
            const jobName = command.name;
            const department = findNamedEntity(snapshot.hierarchy.departments, command.department);
            if (!department) {
              reply(t('conversation.chat.jarvis.targetNotFound', { name: command.department }));
              break;
            }
            if (snapshot.cronJobs.some((job) => job.name.toLowerCase() === jobName.toLowerCase())) {
              reply(`${t('team.organization.possibleDuplicate')}: ${jobName}`);
              break;
            }
            if (!parseCronExpression(command.expression)) throw new Error(t('team.organization.cronExpression'));
            const job = await addOrgCronJob({
              id: crypto.randomUUID(),
              name: command.name,
              departmentId: department.id,
              cronExpression: command.expression,
              taskDirective: command.directive,
              enabled: true,
            });
            if (!job) throw new Error(t('common.saveFailed'));
            const saved = await ipcBridge.cron.getJob.invoke({ job_id: job.id });
            if (!saved?.enabled) throw new Error(t('common.saveFailed'));
            reply(`${command.name}: ${t('common.createSuccess')}`);
            break;
          }
          case 'rescheduleAutomation': {
            const job = findNamedEntity(getOrgStoreSnapshot().cronJobs, command.name);
            if (!job?.backendJobId) {
              reply(t('conversation.chat.jarvis.targetNotFound', { name: command.name }));
              break;
            }
            if (!parseCronExpression(command.expression)) throw new Error(t('team.organization.cronExpression'));
            const schedule = { kind: 'cron' as const, expr: command.expression, description: command.name };
            await ipcBridge.cron.updateJob.invoke({ job_id: job.backendJobId, updates: { schedule } });
            const saved = await ipcBridge.cron.getJob.invoke({ job_id: job.backendJobId });
            if (saved?.schedule.kind !== 'cron' || saved.schedule.expr !== command.expression)
              throw new Error(t('common.saveFailed'));
            updateOrgCronJob(job.id, { cronExpression: command.expression });
            reply(`${command.name}: ${t('common.saveSuccess')}`);
            break;
          }
          case 'listTasks': {
            const result = await ipcBridge.orgTasks.list();
            reply(
              [
                t('cron.taskCount', { count: result.total }),
                ...result.tasks.map((task) => `${task.title}: ${task.status}`),
              ].join('\n')
            );
            break;
          }
          case 'openTask': {
            const result = await ipcBridge.orgTasks.list({ search: command.name, limit: -1 });
            const match = findNamedEntity(
              result.tasks.map((task) => ({ id: task.id, name: task.title })),
              command.name
            );
            if (!match) {
              reply(t('conversation.chat.jarvis.targetNotFound', { name: command.name }));
              break;
            }
            if (!mounted.current) return;
            setActiveScope('organization');
            setCommandCenterTab('tasks');
            setOrgViewMode('command_center');
            await navigate(`/organization?${new URLSearchParams({ task: match.id })}`);
            reply(t('conversation.chat.jarvis.opened', { name: match.name }));
            break;
          }
          case 'listModels': {
            const providers = await ipcBridge.mode.listProviders.invoke();
            reply(
              providers.map((provider) => `${provider.name}: ${provider.models.join(', ')}`).join('\n') ||
                t('common.model')
            );
            break;
          }
          case 'listIntegrations': {
            const integrations = await ipcBridge.extensions.getLoadedExtensions.invoke();
            reply(
              integrations
                .map((item) => `${item.name}: ${t(item.enabled ? 'cron.status.active' : 'cron.status.paused')}`)
                .join('\n') || t('common.settings')
            );
            break;
          }
          case 'setProvider':
          case 'setProviderModel': {
            const name = command.kind === 'setProvider' ? command.name : command.provider;
            const provider = findNamedEntity(await ipcBridge.mode.listProviders.invoke(), name);
            if (!provider) {
              reply(t('conversation.chat.jarvis.targetNotFound', { name }));
              break;
            }
            if (command.kind === 'setProviderModel') {
              const model = findNamedEntity(
                provider.models.map((itemName) => ({ name: itemName, id: itemName })),
                command.model
              );
              if (!model) {
                reply(t('conversation.chat.jarvis.targetNotFound', { name: command.model }));
                break;
              }
              await ipcBridge.mode.updateProvider.invoke({
                id: provider.id,
                model_enabled: { ...provider.model_enabled, [model.id]: command.enabled },
              });
              const saved = (await ipcBridge.mode.listProviders.invoke()).find((item) => item.id === provider.id);
              if (!saved || (saved.model_enabled?.[model.id] ?? true) !== command.enabled)
                throw new Error(t('common.saveFailed'));
              reply(`${model.name}: ${t(command.enabled ? 'cron.status.active' : 'cron.status.paused')}`);
            } else {
              await ipcBridge.mode.updateProvider.invoke({ id: provider.id, enabled: command.enabled });
              const saved = (await ipcBridge.mode.listProviders.invoke()).find((item) => item.id === provider.id);
              if (!saved || (saved.enabled ?? true) !== command.enabled) throw new Error(t('common.saveFailed'));
              reply(`${provider.name}: ${t(command.enabled ? 'cron.status.active' : 'cron.status.paused')}`);
            }
            break;
          }
          case 'setIntegration': {
            const integrationName = command.name;
            const list = await ipcBridge.extensions.getLoadedExtensions.invoke();
            const matches = list.filter((item) => item.name.toLowerCase() === integrationName.toLowerCase());
            if (matches.length !== 1) {
              reply(t('conversation.chat.jarvis.targetNotFound', { name: integrationName }));
              break;
            }
            const name = matches[0].name;
            if (command.enabled) await ipcBridge.extensions.enableExtension.invoke({ name });
            else await ipcBridge.extensions.disableExtension.invoke({ name });
            const saved = (await ipcBridge.extensions.getLoadedExtensions.invoke()).find((item) => item.name === name);
            if (!saved || saved.enabled !== command.enabled) throw new Error(t('common.saveFailed'));
            reply(`${name}: ${t(command.enabled ? 'cron.status.active' : 'cron.status.paused')}`);
            break;
          }
          case 'setSetting': {
            const actions =
              command.setting === 'notifications'
                ? {
                    set: ipcBridge.systemSettings.setNotificationEnabled,
                    get: ipcBridge.systemSettings.getNotificationEnabled,
                  }
                : { set: ipcBridge.systemSettings.setKeepAwake, get: ipcBridge.systemSettings.getKeepAwake };
            await actions.set.invoke({ enabled: command.enabled });
            if ((await actions.get.invoke()) !== command.enabled) throw new Error(t('common.saveFailed'));
            reply(t('common.saveSuccess'));
            break;
          }
          case 'checkUpdates': {
            const result = await ipcBridge.autoUpdate.check.invoke({});
            if (!result.success) throw new Error(result.msg || t('common.failed'));
            reply(result.data?.updateInfo?.version ?? t('update.upToDateTitle'));
            break;
          }
          case 'personalDigest': {
            let digestRes = await ipcBridge.ecosystem.getDailyPersonalDigest();
            if (!digestRes.success || !digestRes.data) {
              digestRes = await ipcBridge.ecosystem.refreshDailyPersonalDigest();
            }
            if (digestRes.success && digestRes.data) {
              reply(stripSpokenBrackets(digestRes.data.spokenBriefingSummary));
              break;
            }
            reply('Your daily personal digest is not available yet.');
            break;
          }
          case 'goodMorningRoutine': {
            const ecoRes = await ipcBridge.ecosystem.refreshMorningBriefing({ kind: 'morning' });
            if (ecoRes.success) {
              setActiveScope('organization');
              await navigate('/today');
              reply(stripSpokenBrackets(ecoRes.data.spokenSummary || ecoRes.data.verdictHeadline));
              break;
            }
            const api = window.electronAPI?.lifeOsGetMorningBriefing;
            if (!api) {
              reply('Morning briefing bridge is not available in this environment.');
              break;
            }
            const res = await api();
            if (res.success === false) throw new Error(res.error);
            reply(stripSpokenBrackets(res.data.spokenSummary));
            break;
          }
          case 'goodNightRoutine': {
            const closeRes = await ipcBridge.ecosystem.closeTheDay({});
            if (closeRes.success) {
              const closed = closeRes.data as { nightBriefing?: { spokenSummary?: string } };
              reply(
                stripSpokenBrackets(
                  closed.nightBriefing?.spokenSummary ??
                    'Day closed. Your overnight autonomous queue is armed within your nightly budget cap.'
                )
              );
              break;
            }
            const api = window.electronAPI?.lifeOsGetGoodNightRoutine;
            if (!api) {
              reply('Good night routine bridge is not available in this environment.');
              break;
            }
            const res = await api();
            if (res.success === false) throw new Error(res.error);
            reply(stripSpokenBrackets(res.data.briefing.spokenSummary));
            break;
          }
          case 'logHabit': {
            const stateApi = window.electronAPI?.lifeOsGetState;
            const logApi = window.electronAPI?.lifeOsLogHabit;
            if (!stateApi || !logApi) {
              reply('LifeOS habit logging bridge is not available in this environment.');
              break;
            }
            const stateRes = await stateApi();
            if (stateRes.success === false) throw new Error(stateRes.error);
            const needle = command.habitName.toLowerCase();
            const match = stateRes.data.habits.find(
              (h) => h.habitId.toLowerCase() === needle || h.name.toLowerCase().includes(needle)
            );
            if (!match) {
              reply(`I couldn't find a habit matching "${command.habitName}".`);
              break;
            }
            const logRes = await logApi({ habitId: match.habitId, completed: command.completed });
            if (logRes.success === false) throw new Error(logRes.error);
            reply(
              `Logged "${match.name}" as ${command.completed ? 'completed' : 'missed'} and queued it for Google Drive sync.`
            );
            break;
          }
          case 'launchApp': {
            const api = window.electronAPI?.lifeOsLaunchApp;
            if (!api) {
              reply('LifeOS app launcher bridge is not available in this environment.');
              break;
            }
            const res = await api({
              appId: command.appName,
              action: command.action,
              mode: 'auto',
              source: 'jarvis',
            });
            if (res.success === false) throw new Error(res.error);
            reply(res.data.message);
            break;
          }
          case 'mentorOverview': {
            const api = window.electronAPI?.lifeOsGetMentorSnapshot;
            if (!api) {
              reply('LifeOS mentor overview bridge is not available in this environment.');
              break;
            }
            const res = await api();
            if (res.success === false) throw new Error(res.error);
            reply(res.data.highlights.join(' '));
            break;
          }
        }
      } catch (error) {
        reply(`${t('common.failed')}: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        setPending((previous) => Math.max(0, previous - 1));
      }
    },
    [
      addOrgCronJob,
      agent,
      append,
      approvePending,
      clearHistory,
      denyPending,
      location.pathname,
      mode,
      navigate,
      openChat,
      openDepartmentTeamChat,
      openProjectTeamChat,
      openTeamChat,
      reply,
      setActiveScope,
      setCommandCenterTab,
      setMode,
      setOrgViewMode,
      setSelectedConversationId,
      setSelectedDepartment,
      setSelectedProject,
      setSelectedTeam,
      stopAll,
      t,
      updateOrgCronJob,
      work,
    ]
  );

  return {
    history,
    latest,
    latestDisplay,
    pending,
    activity,
    submit,
    mode,
    setMode,
    workspace: agent.workspace,
    pickWorkspace: agent.pickWorkspace,
    availableAssistants: agent.availableAssistants,
    selectedAssistantId: agent.selectedAssistantId,
    selectedAssistant: agent.selectedAssistant,
    setSelectedAssistantId: agent.setSelectedAssistantId,
    availableModels: agent.availableModels,
    selectedModelKey: agent.selectedModelKey,
    setSelectedModelKey: agent.setSelectedModelKey,
    agentConversationId: agent.conversationId,
    streamingText: agent.streamingText,
    activeTools: agent.activeTools,
    isRunning: agent.isRunning || pending > 0,
    pendingApproval,
    approvePending,
    denyPending,
    stopAll,
    clearHistory,
  };
}
