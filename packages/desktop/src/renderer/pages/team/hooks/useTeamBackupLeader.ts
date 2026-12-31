/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useState, useSyncExternalStore } from 'react';
import type { TTeam } from '@/common/types/team/teamTypes';
import { createTeamChatBackend } from '@/renderer/pages/organization/store/orgBackendTeam';

export type TeamLeaderProfile = {
  assistantId: string;
  agentId?: string;
  isGeneratedCli?: boolean;
  backend?: string;
  model?: string;
  providerId?: string;
  label: string;
};

export type TeamCliSwitchState = {
  teamId: string;
  slotId?: string;
  target: 'leader' | 'teammate';
  targetLabel: string;
  status: 'switching' | 'failed';
  startedAt: number;
  error?: string;
};

const STORAGE_PREFIX = 'aionui:team-backup-leader:';
const LEADER_SWITCH_TIMEOUT_MS = 60_000;

const cliSwitchStates = new Map<string, TeamCliSwitchState>();
const cliSwitchListeners = new Set<() => void>();

function cliSwitchKey(teamId: string, slotId?: string): string {
  return slotId ? `${teamId}::${slotId}` : `${teamId}::leader`;
}

function emitCliSwitchChange(): void {
  for (const listener of cliSwitchListeners) {
    listener();
  }
}

function subscribeCliSwitch(listener: () => void): () => void {
  cliSwitchListeners.add(listener);
  return () => {
    cliSwitchListeners.delete(listener);
  };
}

/** Records that a leader or teammate CLI switch has started for a team slot. */
export function startTeamCliSwitch(params: {
  teamId: string;
  slotId?: string;
  target: 'leader' | 'teammate';
  targetLabel: string;
}): void {
  cliSwitchStates.set(cliSwitchKey(params.teamId, params.slotId), {
    teamId: params.teamId,
    slotId: params.slotId,
    target: params.target,
    targetLabel: params.targetLabel,
    status: 'switching',
    startedAt: Date.now(),
  });
  emitCliSwitchChange();
}

/** Marks a pending leader or teammate CLI switch as failed with an error message. */
export function failTeamCliSwitch(params: { teamId: string; slotId?: string; error: string }): void {
  const key = cliSwitchKey(params.teamId, params.slotId);
  const existing = cliSwitchStates.get(key);
  cliSwitchStates.set(key, {
    teamId: params.teamId,
    slotId: params.slotId,
    target: existing?.target ?? (params.slotId ? 'teammate' : 'leader'),
    targetLabel: existing?.targetLabel ?? '',
    status: 'failed',
    startedAt: existing?.startedAt ?? Date.now(),
    error: params.error,
  });
  emitCliSwitchChange();
}

/** Clears a pending or failed leader/teammate CLI switch entry. */
export function clearTeamCliSwitch(teamId: string, slotId?: string): void {
  const key = cliSwitchKey(teamId, slotId);
  if (cliSwitchStates.delete(key)) {
    emitCliSwitchChange();
  }
}

/** Returns the active CLI switch status for a given team leader or teammate slot. */
export function getTeamCliSwitchState(teamId?: string, slotId?: string): TeamCliSwitchState | undefined {
  if (!teamId) return undefined;
  return cliSwitchStates.get(cliSwitchKey(teamId, slotId));
}

/** Subscribes to non-blocking CLI switch status for a team leader or teammate slot. */
export function useTeamCliSwitchState(teamId?: string, slotId?: string): TeamCliSwitchState | undefined {
  return useSyncExternalStore(
    subscribeCliSwitch,
    () => getTeamCliSwitchState(teamId, slotId),
    (): TeamCliSwitchState | undefined => undefined
  );
}

/** Resets all tracked CLI switch entries (used in unit tests). */
export function resetTeamCliSwitchStates(): void {
  cliSwitchStates.clear();
  emitCliSwitchChange();
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

const QUOTA_EXHAUSTED_PATTERN =
  /(?:quota[ _-]?(?:exceeded|exhausted|limit|reached)|rate[ _-]?limit(?:ed)?|resource[ _-]?exhausted|insufficient[ _-]?(?:credits|quota)|usage[ _-]?limit|\b429\b|too many requests)/i;

/** Returns true when an error message indicates model/CLI quota exhaustion. */
export function isQuotaExhaustedError(message: string | undefined | null): boolean {
  if (!message) return false;
  return QUOTA_EXHAUSTED_PATTERN.test(message);
}

export function readBackupLeader(teamId: string): TeamLeaderProfile | null {
  if (typeof localStorage === 'undefined' || !teamId) return null;
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${teamId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<TeamLeaderProfile>;
    if (typeof parsed.assistantId !== 'string' || !parsed.assistantId.trim()) return null;
    return {
      assistantId: parsed.assistantId,
      backend: typeof parsed.backend === 'string' ? parsed.backend : undefined,
      model: typeof parsed.model === 'string' ? parsed.model : undefined,
      label: typeof parsed.label === 'string' && parsed.label.trim() ? parsed.label : parsed.assistantId,
    };
  } catch {
    return null;
  }
}

export function saveBackupLeader(teamId: string, profile: TeamLeaderProfile | null): void {
  if (typeof localStorage === 'undefined' || !teamId) return;
  try {
    const key = `${STORAGE_PREFIX}${teamId}`;
    if (!profile) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, JSON.stringify(profile));
    }
  } catch {
    // Non-fatal storage error.
  }
}

/**
 * Clones a team with a new leader CLI/model while keeping every existing teammate,
 * and carries the configured backup leader (or swaps it out during failover).
 */
export async function cloneTeamWithNewLeader(
  team: TTeam,
  nextLeader: TeamLeaderProfile,
  nextBackup: TeamLeaderProfile | null
): Promise<string> {
  const newTeamId = await withTimeout(
    createTeamChatBackend(team.id, undefined, {
      leaderAssistantId: nextLeader.assistantId,
      leaderBackend: nextLeader.backend,
      leaderModel: nextLeader.model,
    }),
    LEADER_SWITCH_TIMEOUT_MS,
    `Switching team leader to ${nextLeader.label} timed out. Please try again.`
  );
  saveBackupLeader(newTeamId, nextBackup);
  return newTeamId;
}

/**
 * Manages a team's backup leader (for quota failover) and manual leader switching.
 */
export function useTeamBackupLeader(teamId: string) {
  const [backupLeader, setBackupLeaderState] = useState<TeamLeaderProfile | null>(() => readBackupLeader(teamId));

  const setBackupLeader = useCallback(
    (profile: TeamLeaderProfile | null) => {
      saveBackupLeader(teamId, profile);
      setBackupLeaderState(profile);
    },
    [teamId]
  );

  const reloadBackupLeader = useCallback((nextTeamId: string) => {
    setBackupLeaderState(readBackupLeader(nextTeamId));
  }, []);

  return {
    backupLeader,
    setBackupLeader,
    reloadBackupLeader,
  };
}
