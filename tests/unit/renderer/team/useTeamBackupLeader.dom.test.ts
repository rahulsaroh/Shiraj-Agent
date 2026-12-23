/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const createTeamChatBackendMock = vi.fn().mockResolvedValue('team-cloned-2');

vi.mock('@/renderer/pages/organization/store/orgBackendTeam', () => ({
  createTeamChatBackend: (...args: unknown[]) => createTeamChatBackendMock(...args),
}));

import {
  clearTeamCliSwitch,
  cloneTeamWithNewLeader,
  failTeamCliSwitch,
  getTeamCliSwitchState,
  isQuotaExhaustedError,
  readBackupLeader,
  resetTeamCliSwitchStates,
  saveBackupLeader,
  startTeamCliSwitch,
  type TeamLeaderProfile,
} from '@/renderer/pages/team/hooks/useTeamBackupLeader';
import type { TTeam } from '@/common/types/team/teamTypes';

const makeTeam = (id = 'team-1'): TTeam => ({
  id,
  user_id: 'u1',
  name: 'Gym Mentor',
  workspace: '/tmp/gym',
  workspace_mode: 'shared',
  leader_assistant_id: 'bare:antigravity',
  assistants: [],
  created_at: 1,
  updated_at: 1,
  mode: 'organization',
});

describe('isQuotaExhaustedError', () => {
  it('matches quota, rate limit, credit, and 429 errors', () => {
    expect(isQuotaExhaustedError('Quota exceeded for model gemini-4')).toBe(true);
    expect(isQuotaExhaustedError('HTTP 429 Too Many Requests')).toBe(true);
    expect(isQuotaExhaustedError('resource_exhausted: try again later')).toBe(true);
    expect(isQuotaExhaustedError('Insufficient credits')).toBe(true);
    expect(isQuotaExhaustedError('Usage limit reached')).toBe(true);
  });

  it('does not match unrelated runtime errors', () => {
    expect(isQuotaExhaustedError('File not found')).toBe(false);
    expect(isQuotaExhaustedError('')).toBe(false);
    expect(isQuotaExhaustedError(null)).toBe(false);
  });
});

describe('backup leader storage & cloning', () => {
  const backup: TeamLeaderProfile = {
    assistantId: 'bare:codex',
    backend: 'codex',
    model: 'o3',
    label: 'Codex (o3)',
  };

  beforeEach(() => {
    localStorage.clear();
    createTeamChatBackendMock.mockClear();
  });

  it('persists and clears backup leader per team', () => {
    expect(readBackupLeader('team-1')).toBeNull();
    saveBackupLeader('team-1', backup);
    expect(readBackupLeader('team-1')).toEqual(backup);
    expect(readBackupLeader('team-2')).toBeNull();
    saveBackupLeader('team-1', null);
    expect(readBackupLeader('team-1')).toBeNull();
  });

  it('clones the team with the new leader and propagates backup leader config', async () => {
    const newId = await cloneTeamWithNewLeader(makeTeam('team-1'), backup, null);
    expect(newId).toBe('team-cloned-2');
    expect(createTeamChatBackendMock).toHaveBeenCalledWith('team-1', undefined, {
      leaderAssistantId: 'bare:codex',
      leaderBackend: 'codex',
      leaderModel: 'o3',
    });
    expect(readBackupLeader('team-cloned-2')).toBeNull();
  });

  it('tracks leader and teammate CLI switch state independently per team and slot', () => {
    resetTeamCliSwitchStates();
    startTeamCliSwitch({ teamId: 'team-1', target: 'leader', targetLabel: 'Aion CLI' });
    startTeamCliSwitch({ teamId: 'team-1', slotId: 'slot-2', target: 'teammate', targetLabel: 'Codex CLI' });

    expect(getTeamCliSwitchState('team-1')).toMatchObject({
      target: 'leader',
      targetLabel: 'Aion CLI',
      status: 'switching',
    });
    expect(getTeamCliSwitchState('team-1', 'slot-2')).toMatchObject({
      target: 'teammate',
      targetLabel: 'Codex CLI',
      status: 'switching',
    });
    expect(getTeamCliSwitchState('team-2')).toBeUndefined();

    failTeamCliSwitch({ teamId: 'team-1', error: 'Timed out' });
    expect(getTeamCliSwitchState('team-1')).toMatchObject({
      target: 'leader',
      targetLabel: 'Aion CLI',
      status: 'failed',
      error: 'Timed out',
    });

    clearTeamCliSwitch('team-1');
    expect(getTeamCliSwitchState('team-1')).toBeUndefined();
    expect(getTeamCliSwitchState('team-1', 'slot-2')?.status).toBe('switching');

    clearTeamCliSwitch('team-1', 'slot-2');
    expect(getTeamCliSwitchState('team-1', 'slot-2')).toBeUndefined();
  });
});
