/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from 'react';
import { ecosystem as ecosystemIpc } from '@/common/adapter/ipcBridge';
import type {
  AutonomyPolicy,
  ConnectorStatusSummary,
  EcoCompanionDevice,
  EcoIpcResult,
  EcoOverviewSnapshot,
  EcoSheetSyncBinding,
  MorningBriefingSnapshot,
  MountainClimbHabitStatus,
  OrgJobQueueItem,
} from '@/common/ecosystem';

type AsyncResourceState<T> = {
  data: T | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
};

function useEcosystemQuery<T>(
  fetcher: () => Promise<EcoIpcResult<T>>,
  deps: readonly unknown[]
): AsyncResourceState<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetcher();
      if (res.success) {
        setData(res.data);
        setError(null);
      } else {
        setError('error' in res ? res.error : 'Unknown ecosystem error');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const handleFocus = () => {
      if (document.visibilityState === 'visible') {
        void refresh();
      }
    };
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleFocus);
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refresh();
      }
    }, 60_000);
    return () => {
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleFocus);
      window.clearInterval(intervalId);
    };
  }, [refresh]);

  return { data, loading, error, refresh };
}

/**
 * Fetches the top-level 2027 Ecosystem overview snapshot (counts, pauseAll, spend vs cap, connectors).
 */
export function useEcosystemOverview(dateKey?: string): AsyncResourceState<EcoOverviewSnapshot> {
  return useEcosystemQuery(() => ecosystemIpc.getOverview(dateKey), [dateKey]);
}

/**
 * Loads the offline-first Morning / Night Briefing payload and exposes Morning Energy + Close-the-Day actions.
 */
export function useMorningBriefing(options?: { dateKey?: string; kind?: 'morning' | 'night' }) {
  const dateKey = options?.dateKey;
  const kind = options?.kind ?? 'morning';
  const state = useEcosystemQuery<Record<string, unknown>>(
    () => ecosystemIpc.buildMorningBriefing({ dateKey, kind }),
    [dateKey, kind]
  );

  const setMorningEnergy = useCallback(
    async (energyPercent: number) => {
      const res = await ecosystemIpc.setMorningEnergy({ energyPercent, dateKey });
      if (res.success) await state.refresh();
      return res;
    },
    [dateKey, state]
  );

  const closeTheDay = useCallback(
    async (input?: { reflection?: string; nextOvernightNotes?: string }) => {
      const res = await ecosystemIpc.closeTheDay(input);
      if (res.success) await state.refresh();
      return res;
    },
    [state]
  );

  const refreshSnapshotOnly = useCallback(async (): Promise<EcoIpcResult<MorningBriefingSnapshot>> => {
    const res = await ecosystemIpc.refreshMorningBriefing({ dateKey, kind });
    if (res.success) await state.refresh();
    return res;
  }, [dateKey, kind, state]);

  return {
    ...state,
    setMorningEnergy,
    closeTheDay,
    refreshSnapshotOnly,
  };
}

/**
 * Loads Life & Health Dashboard (Readiness, Mountain Climb habits, 38w heatmap, abstinence, steps)
 * plus 1-tap habit logging and daily check-in mutations.
 */
export function useLifeHealthDashboard(referenceDateKey?: string) {
  const dashboard = useEcosystemQuery<Record<string, unknown>>(
    () => ecosystemIpc.getLifeHealthDashboard(referenceDateKey),
    [referenceDateKey]
  );
  const mountainHabits = useEcosystemQuery<MountainClimbHabitStatus[]>(
    () => ecosystemIpc.listMountainHabits(referenceDateKey),
    [referenceDateKey]
  );

  const logHabitCompletion = useCallback(
    async (input: { habitId: string; dateKey?: string; completed: boolean; value?: number | null }) => {
      const res = await ecosystemIpc.logHabitCompletion(input);
      if (res.success) {
        await Promise.all([dashboard.refresh(), mountainHabits.refresh()]);
      }
      return res;
    },
    [dashboard, mountainHabits]
  );

  const recordDailyCheckin = useCallback(
    async (input: Record<string, unknown>) => {
      const res = await ecosystemIpc.recordDailyCheckin(input);
      if (res.success) await dashboard.refresh();
      return res;
    },
    [dashboard]
  );

  const loadWeeklyMentorLetter = useCallback(
    () => ecosystemIpc.getWeeklyMentorLetter(referenceDateKey),
    [referenceDateKey]
  );

  const syncHealthFiles = useCallback(async () => {
    const res = await ecosystemIpc.syncLifeMetricsFiles();
    if (res.success) {
      await Promise.all([dashboard.refresh(), mountainHabits.refresh()]);
    }
    return res;
  }, [dashboard, mountainHabits]);

  return {
    dashboard,
    mountainHabits,
    logHabitCompletion,
    recordDailyCheckin,
    loadWeeklyMentorLetter,
    syncHealthFiles,
  };
}

/**
 * Loads multi-channel YouTube & Instagram growth rollup + graduated AutonomyPolicy control.
 */
export function useSocialGrowth(params?: {
  windowDays?: number;
  monthlyTargetVideos?: number;
  referenceDateKey?: string;
}) {
  const state = useEcosystemQuery<Record<string, unknown>>(
    () => ecosystemIpc.getSocialGrowthSummary(params),
    [params?.windowDays, params?.monthlyTargetVideos, params?.referenceDateKey]
  );

  const setChannelAutonomyPolicy = useCallback(
    async (channelId: string, policy: AutonomyPolicy, verifiedAccount?: boolean) => {
      const res = await ecosystemIpc.setChannelAutonomyPolicy({ channelId, policy, verifiedAccount });
      if (res.success) await state.refresh();
      return res;
    },
    [state]
  );

  const syncLifeMetricsFiles = useCallback(async () => {
    const res = await ecosystemIpc.syncLifeMetricsFiles();
    if (res.success) await state.refresh();
    return res;
  }, [state]);

  return { ...state, setChannelAutonomyPolicy, syncLifeMetricsFiles };
}

/**
 * Loads App & Website Launch-Readiness rubric summaries + checklist mutation + local Git repo inspector.
 */
export function useAppDevReadiness(productId?: string) {
  const state = useEcosystemQuery<Record<string, unknown>[]>(
    () => ecosystemIpc.getAppDevSummaries(productId),
    [productId]
  );

  const recordLaunchCheck = useCallback(
    async (input: Record<string, unknown>) => {
      const res = await ecosystemIpc.recordLaunchCheck(input);
      if (res.success) await state.refresh();
      return res;
    },
    [state]
  );

  const readLocalGitSummary = useCallback(
    (repoPath: string, limit?: number) => ecosystemIpc.readLocalGitRepoSummary({ repoPath, limit }),
    []
  );

  return { ...state, recordLaunchCheck, readLocalGitSummary };
}

/**
 * Loads Freelance Green-Zone CRM funnel + AI proposal drafting + human copy/submit workflow.
 */
export function useFreelancePipeline() {
  const state = useEcosystemQuery<Record<string, unknown>>(() => ecosystemIpc.getFreelancePipelineSummary(), []);

  const draftProposal = useCallback(
    async (input: Record<string, unknown>) => {
      const res = await ecosystemIpc.draftFreelanceProposal(input);
      if (res.success) await state.refresh();
      return res;
    },
    [state]
  );

  const markProposalCopied = useCallback(
    async (proposalId: string) => {
      const res = await ecosystemIpc.markProposalCopied(proposalId);
      if (res.success) await state.refresh();
      return res;
    },
    [state]
  );

  const markProposalSubmittedByHuman = useCallback(
    async (proposalId: string, confirmedByHuman: boolean) => {
      const res = await ecosystemIpc.markProposalSubmittedByHuman({ proposalId, confirmedByHuman });
      if (res.success) await state.refresh();
      return res;
    },
    [state]
  );

  return {
    ...state,
    draftProposal,
    markProposalCopied,
    markProposalSubmittedByHuman,
  };
}

/**
 * Loads 30-day Automation Impact ROI Waterfall & 3m/6m/12m Solid Profit vs. Hatched Cost series.
 */
export function useRoiAnalytics(params?: { windowDays?: number; months?: 3 | 6 | 12; referenceDateKey?: string }) {
  return useEcosystemQuery<Record<string, unknown>>(
    () => ecosystemIpc.getRoiAnalytics(params),
    [params?.windowDays, params?.months, params?.referenceDateKey]
  );
}

/**
 * Loads Google Sheets bindings, Companion Devices, Connector States, and durable Job Queue
 * with global Pause-All kill switch and Run-Now dispatch actions.
 */
export function useEcosystemConnectorsAndJobs() {
  const [sheetBindings, setSheetBindings] = useState<EcoSheetSyncBinding[]>([]);
  const [devices, setDevices] = useState<EcoCompanionDevice[]>([]);
  const [connectors, setConnectors] = useState<ConnectorStatusSummary[]>([]);
  const [jobs, setJobs] = useState<OrgJobQueueItem[]>([]);
  const [pauseAll, setPauseAllState] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [sheetsRes, devRes, connRes, jobsRes, pauseRes] = await Promise.all([
        ecosystemIpc.listSheetBindings(),
        ecosystemIpc.listCompanionDevices(false),
        ecosystemIpc.listConnectorStates(),
        ecosystemIpc.listJobQueue({ limit: 50 }),
        ecosystemIpc.getPauseAll(),
      ]);
      if (sheetsRes.success) setSheetBindings(sheetsRes.data);
      if (devRes.success) setDevices(devRes.data);
      if (connRes.success) setConnectors(connRes.data);
      if (jobsRes.success) setJobs(jobsRes.data);
      if (pauseRes.success) setPauseAllState(pauseRes.data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const togglePauseAll = useCallback(
    async (nextPaused: boolean) => {
      setPauseAllState(nextPaused);
      const res = await ecosystemIpc.setPauseAll(nextPaused);
      if (res.success) {
        setPauseAllState(res.data);
      } else {
        await refresh();
      }
      return res;
    },
    [refresh]
  );

  const runJobNow = useCallback(
    async (params: {
      jobId?: string;
      sourceId?: string;
      name: string;
      directive: string;
      departmentId?: string | null;
      projectId?: string | null;
      teamId?: string | null;
    }) => {
      const res = await ecosystemIpc.runJobNow(params);
      if (res.success) await refresh();
      return res;
    },
    [refresh]
  );

  return {
    sheetBindings,
    devices,
    connectors,
    jobs,
    pauseAll,
    loading,
    error,
    refresh,
    togglePauseAll,
    runJobNow,
  };
}

/**
 * Loads human-readable department & goal display names keyed by database ID (`dept-*`, `goal-*`).
 */
export function useEntityNameMaps(): AsyncResourceState<{
  departments: Record<string, string>;
  goals: Record<string, string>;
}> {
  return useEcosystemQuery(() => ecosystemIpc.getEntityNameMaps(), []);
}

/**
 * Loads organization tasks scoped to a planning horizon (`today | week | month | year_2027 | all`).
 */
export function useOrgTasksByHorizon(
  horizon: 'today' | 'week' | 'month' | 'year_2027' | 'all',
  limit = 200
): AsyncResourceState<Array<Record<string, unknown>>> {
  return useEcosystemQuery(() => ecosystemIpc.listOrgTasks({ horizon, limit }), [horizon, limit]);
}
