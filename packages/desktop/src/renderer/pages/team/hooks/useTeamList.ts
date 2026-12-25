// src/renderer/pages/team/hooks/useTeamList.ts
import { ipcBridge } from '@/common';
import { useAuth } from '@renderer/hooks/context/AuthContext';
import type { TTeam } from '@/common/types/team/teamTypes';
import { useCallback, useEffect } from 'react';
import useSWR from 'swr';
import { getConversationOrNull } from '@/renderer/pages/conversation/utils/conversationCache';
import { removeTeamWithCronCleanup } from '../utils/removeTeamAssistantWithCronCleanup';
import { pruneOrphanTeamStorage, normalizeTeamsHierarchy, deleteTeamCascade } from '../utils/teamStorage';
import { getOrganizationBackendTeamIds, useOrgStore } from '../../organization/store/useOrgStore';

export function useTeamList(scopeOverride?: 'workplace' | 'organization') {
  const { activeScope } = useOrgStore();
  const effectiveScope = scopeOverride ?? activeScope;
  let user: { id?: string } | undefined;
  try {
    const auth = useAuth();
    user = auth.user;
  } catch {
    // In standalone/isolated test environments without AuthProvider
    user = undefined;
  }
  const user_id = user?.id ?? 'system_default_user';

  const { data, mutate, isLoading } = useSWR<TTeam[]>(
    `teams/${user_id}`,
    () => ipcBridge.team.list.invoke({ user_id }),
    {
      revalidateOnFocus: false,
    }
  );
  const organizationTeamIds = getOrganizationBackendTeamIds();
  const teams = normalizeTeamsHierarchy(data ?? []).filter((team) => {
    const organizationTeam = team.mode === 'organization' || organizationTeamIds.has(team.id);
    return effectiveScope === 'organization' ? organizationTeam : !organizationTeam;
  });

  // Refresh list when backend creates/removes a team (e.g. via MCP)
  useEffect(() => {
    const unsubListChanged = ipcBridge.team.listChanged?.on?.(() => {
      void mutate();
    });
    const unsubCreated = ipcBridge.team.created?.on?.(() => {
      void mutate();
    });
    const unsubRemoved = ipcBridge.team.removed?.on?.(() => {
      void mutate();
    });
    const unsubRenamed = ipcBridge.team.renamed?.on?.(() => {
      void mutate();
    });
    return () => {
      unsubListChanged?.();
      unsubCreated?.();
      unsubRemoved?.();
      unsubRenamed?.();
    };
  }, [mutate]);

  // Drop per-team localStorage for teams no longer present. Covers both the
  // frontend removeTeam path below and backend/MCP deletion (WS team.removed,
  // which only mutates the list), and cleans up historically-leaked keys.
  // Gate on a loaded list: SWR's pre-fetch `data` is `undefined`, and treating
  // that as "no teams" would wipe every team's prefs on each cold start.
  useEffect(() => {
    if (data === undefined) return;
    pruneOrphanTeamStorage(data.map((t) => t.id));
  }, [data]);

  const removeTeam = useCallback(
    async (id: string) => {
      const team = teams.find((item) => item.id === id);
      if (team) {
        await removeTeamWithCronCleanup({
          team,
          getConversation: getConversationOrNull,
          removeCronJob: (job_id) => ipcBridge.cron.removeJob.invoke({ job_id }),
          removeTeam: (params) => ipcBridge.team.remove.invoke(params),
        });
      } else {
        await ipcBridge.team.remove.invoke({ id });
      }
      localStorage.removeItem(`team-active-slot-${id}`);
      await mutate();
    },
    [teams, mutate]
  );

  const removeTeamCascade = useCallback(
    async (id: string) => {
      const deleteSingle = async (teamId: string) => {
        const team = teams.find((item) => item.id === teamId);
        if (team) {
          await removeTeamWithCronCleanup({
            team,
            getConversation: getConversationOrNull,
            removeCronJob: (job_id) => ipcBridge.cron.removeJob.invoke({ job_id }),
            removeTeam: (params) => ipcBridge.team.remove.invoke(params),
          });
        } else {
          await ipcBridge.team.remove.invoke({ id: teamId });
        }
        localStorage.removeItem(`team-active-slot-${teamId}`);
      };

      await deleteTeamCascade(teams, id, deleteSingle);
      await mutate();
    },
    [teams, mutate]
  );

  return { teams, isLoading, mutate, removeTeam, removeTeamCascade };
}
