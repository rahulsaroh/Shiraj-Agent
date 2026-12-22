/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useState } from 'react';
import type { TTeam } from '@/common/types/team/teamTypes';
import { createTeamChatBackend } from '@/renderer/pages/organization/store/orgBackendTeam';

export type TeamLeaderProfile = {
  assistantId: string;
  backend?: string;
  model?: string;
  label: string;
};

const STORAGE_PREFIX = 'aionui:team-backup-leader:';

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
  const newTeamId = await createTeamChatBackend(team.id, undefined, {
    leaderAssistantId: nextLeader.assistantId,
    leaderBackend: nextLeader.backend,
    leaderModel: nextLeader.model,
  });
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

  const reloadBackupLeader = useCallback(
    (nextTeamId: string) => {
      setBackupLeaderState(readBackupLeader(nextTeamId));
    },
    []
  );

  return {
    backupLeader,
    setBackupLeader,
    reloadBackupLeader,
  };
}
