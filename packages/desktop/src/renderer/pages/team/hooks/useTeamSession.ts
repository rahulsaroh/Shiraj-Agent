// src/renderer/pages/team/hooks/useTeamSession.ts
import { listenForQuality, reconcileTeamRuntimes } from '../admin/runtimeHealth';
import { ipcBridge } from '@/common';
import { memberHandbook } from '@/common/adapter/ipcBridge';
import { normalizeTeamStatus } from '@/common/adapter/teamMapper';
import type { TeamAssistantInput } from '@/common/adapter/teamMapper';
import type {
  ITeamAgentRemovedEvent,
  ITeamAgentRenamedEvent,
  ITeamAgentRuntimeStatusEvent,
  ITeamAgentSpawnedEvent,
  ITeamAgentStatusEvent,
  ITeamSessionChangedEvent,
  ITeamSessionStatusChangedEvent,
  ITeamTaskChangedEvent,
  TeamAssistant,
  TeammateStatus,
  TTeam,
} from '@/common/types/team/teamTypes';
import { useCallback, useEffect, useRef, useState } from 'react';
import useSWR from 'swr';
import { revalidateAcpConfigOptions } from '@/renderer/hooks/agent/useAcpConfigOptions';
import { getConversationOrNull } from '@/renderer/pages/conversation/utils/conversationCache';
import { removeTeamAssistantWithCronCleanup } from '../utils/removeTeamAssistantWithCronCleanup';
import {
  applyTeamRuntimeStatusToMembershipMutationState,
  applyTeamSessionStatusToMembershipMutationState,
  createTeamMembershipMutationState,
  isTeamMembershipMutationBusy,
} from './teamMembershipMutationBusy';
import type { TeamWarmupPhase } from './useTeamWarmup';

type AgentStatusInfo = {
  slot_id: string;
  status: TeammateStatus;
  last_message?: string;
};

export function useTeamSession(team: TTeam, warmupPhase?: TeamWarmupPhase) {
  const { mutate: mutateTeam } = useSWR(team.id ? `team/${team.id}` : null, () =>
    ipcBridge.team.get.invoke({ id: team.id })
  );

  const teamRef = useRef(team);
  teamRef.current = team;

  useEffect(() => {
    const teamProxy = new Proxy(teamRef.current, {
      get(_target, prop, receiver) {
        return Reflect.get(teamRef.current, prop, receiver);
      },
    });
    return listenForQuality(ipcBridge, teamProxy, (conversationId) => {
      void mutateTeam();
      if (conversationId) {
        void Promise.resolve(revalidateAcpConfigOptions(conversationId)).catch(() => {});
      }
    });
  }, [team.id, mutateTeam]);

  const [statusMap, setStatusMap] = useState<Map<string, AgentStatusInfo>>(() => {
    return new Map(team.assistants.map((a) => [a.slot_id, { slot_id: a.slot_id, status: a.status }]));
  });
  const [membershipMutationState, setMembershipMutationState] = useState(createTeamMembershipMutationState);
  const membershipMutationBusy = isTeamMembershipMutationBusy(membershipMutationState);

  const assistantConversationIdsKey = team.assistants
    .map((assistant) => assistant.conversation_id)
    .filter((id): id is string => Boolean(id))
    .join('|');

  useEffect(() => {
    if (warmupPhase === 'ready' || warmupPhase === 'error') {
      setMembershipMutationState((prev) =>
        isTeamMembershipMutationBusy(prev) ? createTeamMembershipMutationState() : prev
      );
    }
    if (warmupPhase === 'ready' && assistantConversationIdsKey) {
      for (const conversationId of assistantConversationIdsKey.split('|')) {
        void Promise.resolve(revalidateAcpConfigOptions(conversationId)).catch(() => {});
      }
      void reconcileTeamRuntimes(ipcBridge, team.id, {
        attachDormant: true,
        onReconciled: (conversationId) => {
          void mutateTeam();
          void Promise.resolve(revalidateAcpConfigOptions(conversationId)).catch(() => {});
        },
      }).catch(() => {});
    }
  }, [team.id, assistantConversationIdsKey, warmupPhase, mutateTeam]);

  useEffect(() => {
    const unsubStatus = ipcBridge.team.agentStatusChanged.on((event: ITeamAgentStatusEvent) => {
      if (event.team_id !== team.id) return;
      setStatusMap((prev) => {
        const next = new Map(prev);
        next.set(event.slot_id, {
          slot_id: event.slot_id,
          status: normalizeTeamStatus(event.status),
          last_message: event.last_message,
        });
        return next;
      });
    });

    const unsubSpawned = ipcBridge.team.agentSpawned.on((event: ITeamAgentSpawnedEvent) => {
      if (event.team_id !== team.id) return;
      void mutateTeam();
    });

    const unsubRemoved = ipcBridge.team.agentRemoved.on((event: ITeamAgentRemovedEvent) => {
      if (event.team_id !== team.id) return;
      void mutateTeam();
    });

    const unsubRenamed = ipcBridge.team.agentRenamed.on((event: ITeamAgentRenamedEvent) => {
      if (event.team_id !== team.id) return;
      void mutateTeam();
    });

    const unsubRuntimeStatus = ipcBridge.team.agentRuntimeStatusChanged.on((event: ITeamAgentRuntimeStatusEvent) => {
      if (event.team_id !== team.id) return;
      setMembershipMutationState((prev) =>
        applyTeamRuntimeStatusToMembershipMutationState(prev, event.slot_id, event.status)
      );
      // Dormant is the only runtime state with no other status source, so
      // surface it on the badge directly. pending/ready/failed stay driven by
      // agentStatusChanged plus the send-box runtime gate as before.
      if (event.status === 'dormant') {
        setStatusMap((prev) => {
          const next = new Map(prev);
          next.set(event.slot_id, { slot_id: event.slot_id, status: normalizeTeamStatus('dormant') });
          return next;
        });
        return;
      }
      if (event.status !== 'ready') return;
      void revalidateAcpConfigOptions(event.conversation_id);
    });

    const unsubSessionStatus = ipcBridge.team.sessionStatusChanged.on((event: ITeamSessionStatusChangedEvent) => {
      if (event.team_id !== team.id) return;
      setMembershipMutationState((prev) => applyTeamSessionStatusToMembershipMutationState(prev, event.status));
    });

    const unsubTaskChanged = ipcBridge.team.taskChanged.on((event: ITeamTaskChangedEvent) => {
      if (event.team_id !== team.id) return;
      void mutateTeam();
    });

    const unsubSessionChanged = ipcBridge.team.sessionChanged.on((event: ITeamSessionChangedEvent) => {
      if (event.team_id !== team.id) return;
      void mutateTeam();
    });

    return () => {
      unsubStatus();
      unsubSpawned();
      unsubRemoved();
      unsubRenamed();
      unsubRuntimeStatus();
      unsubSessionStatus();
      unsubTaskChanged();
      unsubSessionChanged();
    };
  }, [team.id, mutateTeam]);

  const addAssistant = useCallback(
    async (assistant: TeamAssistantInput): Promise<TeamAssistant> => {
      const created = await ipcBridge.team.addAgent.invoke({ team_id: team.id, assistant });
      try {
        await memberHandbook.create({
          memberKey: `team:${team.id}:${created.slot_id}`,
          memberName: created.assistant_name,
          role: created.role,
          model: created.model,
        });
      } catch (hbErr) {
        console.warn('[useTeamSession] Failed to create handbook for added teammate:', hbErr);
      }
      await mutateTeam();
      return created;
    },
    [team.id, mutateTeam]
  );

  const renameAssistant = useCallback(
    async (slot_id: string, new_name: string) => {
      await ipcBridge.team.renameAgent.invoke({ team_id: team.id, slot_id, new_name });
      try {
        await memberHandbook.rename({
          memberKey: `team:${team.id}:${slot_id}`,
          newMemberName: new_name,
        });
      } catch (hbErr) {
        console.warn('[useTeamSession] Failed to rename handbook for teammate:', hbErr);
      }
      await mutateTeam();
    },
    [team.id, mutateTeam]
  );

  const removeAssistant = useCallback(
    async (slot_id: string) => {
      await removeTeamAssistantWithCronCleanup({
        team,
        slot_id,
        getConversation: getConversationOrNull,
        removeCronJob: (job_id) => ipcBridge.cron.removeJob.invoke({ job_id }),
        removeAgent: (params) => ipcBridge.team.removeAgent.invoke(params),
      });
      try {
        await memberHandbook.delete({ memberKey: `team:${team.id}:${slot_id}`, archive: true });
      } catch (hbErr) {
        console.warn('[useTeamSession] Failed to archive handbook for removed teammate:', hbErr);
      }
      await mutateTeam();
    },
    [team, mutateTeam]
  );

  return { statusMap, membershipMutationBusy, addAssistant, renameAssistant, removeAssistant, mutateTeam };
}
