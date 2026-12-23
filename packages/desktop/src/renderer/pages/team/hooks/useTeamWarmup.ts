/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { ipcBridge } from '@/common';
import { Message } from '@arco-design/web-react';
import i18next from 'i18next';
import { applyLaunchModels, hasLaunchModels } from './teamConfigOptions';
import type {
  ITeamAgentRuntimeStatusEvent,
  ITeamSessionStatusChangedEvent,
  TeamAgentRuntimeStatus,
} from '@/common/types/team/teamTypes';

/**
 * Team-level readiness gate.
 *
 * Bootstrap is atomic, while an already-published session reconciles dynamic
 * members in place. In both cases the team status stream is authoritative for
 * ready/failed transitions; the ensure promise is the fallback when an event
 * was missed. Member runtime events provide per-slot diagnostic detail only.
 */
export type TeamWarmupPhase = 'warming' | 'ready' | 'error';

/** Runtime state and optional failure reason for one member. */
export type TeamWarmupMemberState = {
  status: TeamAgentRuntimeStatus;
  error?: string;
};

export type TeamWarmupState = {
  phase: TeamWarmupPhase;
  /** Runtime state by slot id. A missing entry means warmup has not started for that member. */
  runtimeStatus: Map<string, TeamWarmupMemberState>;
  retry: () => void;
};

const warmedUpTeamIds = new Set<string>();

export const resetWarmedUpTeamsForTest = (): void => {
  warmedUpTeamIds.clear();
};

export function useTeamWarmup(team_id: string): TeamWarmupState {
  const isAlreadyWarmed = Boolean(team_id && warmedUpTeamIds.has(team_id));
  const [phase, setPhase] = useState<TeamWarmupPhase>(isAlreadyWarmed ? 'ready' : team_id ? 'warming' : 'ready');
  const [runtimeStatus, setRuntimeStatus] = useState<Map<string, TeamWarmupMemberState>>(() => new Map());
  const sessionRevision = useRef(0);
  const [ensureAttempt, setEnsureAttempt] = useState(0);

  useEffect(() => {
    if (!team_id) {
      setPhase('ready');
      setRuntimeStatus(new Map());
      return;
    }

    let cancelled = false;
    if (!warmedUpTeamIds.has(team_id)) {
      setPhase('warming');
      setRuntimeStatus(new Map<string, TeamWarmupMemberState>());
    }

    const unsubRuntime = ipcBridge.team.agentRuntimeStatusChanged.on((event: ITeamAgentRuntimeStatusEvent) => {
      if (event.team_id !== team_id || cancelled) return;
      setRuntimeStatus((prev) => {
        const next = new Map(prev);
        next.set(event.slot_id, { status: event.status, error: event.error });
        return next;
      });
    });

    const unsubSessionStatus = ipcBridge.team.sessionStatusChanged.on((event: ITeamSessionStatusChangedEvent) => {
      if (event.team_id !== team_id || cancelled) return;
      if (event.status === 'failed' || (event.status === 'ready' && !hasLaunchModels(team_id))) {
        sessionRevision.current++;
      }
      if (event.status === 'starting') {
        setPhase('warming');
      } else if (event.status === 'ready') {
        if (hasLaunchModels(team_id)) return;
        warmedUpTeamIds.add(team_id);
        setPhase('ready');
      } else if (event.status === 'failed') {
        warmedUpTeamIds.delete(team_id);
        setPhase('error');
      } else if (event.status === 'stopped') {
        // Idle-reclaim stop: keep the current warmup phase. The stopped state is
        // surfaced by the send box as a recoverable prompt, not as a page-level
        // warming/error overlay, and lazy recovery fires on the next send.
      }
    });

    return () => {
      cancelled = true;
      unsubRuntime();
      unsubSessionStatus();
    };
  }, [team_id]);

  useEffect(() => {
    if (!team_id) return;

    let cancelled = false;
    if (!warmedUpTeamIds.has(team_id)) {
      setPhase('warming');
    }
    const revision = sessionRevision.current;
    ipcBridge.team.ensureSession
      .invoke({ team_id })
      .then(async () => {
        if (cancelled || revision !== sessionRevision.current) return;
        await applyLaunchModels(team_id).catch((error: unknown) => {
          console.warn('[useTeamWarmup] Model switch failed', error);
          Message.error(i18next.t('agent.model.switchFailed'));
        });
        if (cancelled || revision !== sessionRevision.current) return;
        warmedUpTeamIds.add(team_id);
        setPhase('ready');
      })
      .catch(() => {
        if (cancelled || revision !== sessionRevision.current) return;
        warmedUpTeamIds.delete(team_id);
        setPhase('error');
      });

    return () => {
      cancelled = true;
    };
  }, [team_id, ensureAttempt]);

  const retry = useCallback(() => {
    if (!team_id) return;
    warmedUpTeamIds.delete(team_id);
    setPhase('warming');
    setEnsureAttempt((attempt) => attempt + 1);
  }, [team_id]);

  return { phase, runtimeStatus, retry };
}
