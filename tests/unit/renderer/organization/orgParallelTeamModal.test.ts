/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it, vi } from 'vitest';
import { buildAgentRuntimeModelInfo, buildAgentRuntimeModeState } from '@/renderer/utils/model/agentRuntimeCatalog';
import { applyLaunchModels } from '@/renderer/pages/team/hooks/teamConfigOptions';
import {
  applyOrgTeamCliChanges,
  applyOrgTeamModels,
  createProjectBackendTeam,
  syncProjectRoster,
} from '@/renderer/pages/organization/store/orgBackendTeam';
import { ipcBridge } from '@/common';
import type { TTeam } from '@/common/types/team/teamTypes';
import type { OrgProject } from '@/types/organization';

vi.mock('@/renderer/pages/organization/utils/orgPathUtils', () => ({
  authorizeOrgWorkspaceFolder: vi.fn().mockResolvedValue({
    valid: true,
    resolvedPath: 'C:\\Projects\\Gym Mentor',
  }),
}));

describe('Antigravity CLI runtime catalog & parallel team overrides', () => {
  it('reads models and permission modes from agent.handshake when top-level fields are absent', () => {
    const runtime = {
      handshake: {
        config_options: [
          {
            id: 'model',
            category: 'model',
            type: 'select',
            current_value: 'gemini-neon-low',
            options: [
              { value: 'gemini-neon-low', label: 'Gemini Neon (Low)' },
              { value: 'gemini-neon-high', label: 'Gemini Neon (High)' },
            ],
          },
          {
            id: 'mode',
            category: 'mode',
            type: 'select',
            current_value: 'bypassPermissions',
            options: [
              { value: 'default', label: 'Default' },
              { value: 'bypassPermissions', label: 'Bypass Permissions' },
            ],
          },
        ],
      },
    };

    const modelInfo = buildAgentRuntimeModelInfo(runtime);
    expect(modelInfo?.current_model_id).toBe('gemini-neon-low');
    expect(modelInfo?.available_models).toEqual([
      { id: 'gemini-neon-low', label: 'Gemini Neon (Low)', description: undefined },
      { id: 'gemini-neon-high', label: 'Gemini Neon (High)', description: undefined },
    ]);

    const modeState = buildAgentRuntimeModeState(runtime);
    expect(modeState.currentMode).toBe('bypassPermissions');
    expect(modeState.options.map((m) => m.value)).toEqual(['default', 'bypassPermissions']);
  });

  it('switches only matching live CLIs, keeping each model attached to its own conversation', async () => {
    const slots = ['Gym Mentor', 'Architect', 'Writer'].map((name, i) => ({
      role: i ? 'teammate' : 'leader',
      assistant_name: name,
      assistant_id: 'agy',
      assistant_backend: 'antigravity',
      conversation_id: 'conv-' + i,
      slot_id: 'slot-' + i,
      model: 'medium',
    }));
    const options = (model: string) => [
      { id: 'model-name', category: 'model', option_type: 'select' as const, current_value: model, options: [] },
    ];
    const read = vi
      .spyOn(ipcBridge.team.getConfigOptions, 'invoke')
      .mockResolvedValue({ config_options: options('medium') });
    const change = vi
      .spyOn(ipcBridge.team.setConfigOption, 'invoke')
      .mockResolvedValue({ confirmation: 'observed', config_options: options('high') });
    const team = { id: 'active', assistants: slots } as unknown as TTeam;
    const settings = {
      leaderAssistantId: 'agy',
      leaderModel: 'medium',
      byMemberName: {
        architect: { assistantId: 'agy', model: 'high' },
        writer: { assistantId: 'other', model: 'different-cli' },
      },
    };
    const persist = vi.spyOn(ipcBridge.team.updateAgentModel, 'invoke').mockResolvedValue(undefined);
    await applyOrgTeamModels(team, settings);
    expect(persist).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenCalledTimes(2);
    expect(change).toHaveBeenCalledExactlyOnceWith({
      team_id: 'active',
      conversation_id: 'conv-1',
      option_id: 'model-name',
      value: 'high',
    });
    change.mockResolvedValueOnce({ confirmation: 'observed', config_options: options('medium') });
    await expect(applyOrgTeamModels(team, settings)).rejects.toThrow('team_model_switch_failed');
    persist.mockRestore();
    read.mockRestore();
    change.mockRestore();
  });

  it('stores a dormant teammate model without starting the CLI', async () => {
    const team = {
      id: 'active',
      assistants: [
        {
          role: 'teammate',
          assistant_name: 'Architect',
          assistant_backend: 'antigravity',
          slot_id: 'arch',
          conversation_id: 'conv',
          model: 'medium',
        },
      ],
    } as unknown as TTeam;
    const read = vi.spyOn(ipcBridge.team.getConfigOptions, 'invoke').mockRejectedValueOnce({
      name: 'BackendHttpError',
      code: 'TEAM_RUNTIME_NOT_READY',
      status: 409,
    });
    const update = vi.spyOn(ipcBridge.team.updateAgentModel, 'invoke').mockResolvedValue(undefined);
    const start = vi.spyOn(ipcBridge.team.ensureSession, 'invoke');
    try {
      await applyOrgTeamModels(team, { byMemberName: { architect: { backend: 'antigravity', model: 'high' } } });
      expect(update).toHaveBeenCalledExactlyOnceWith({ team_id: 'active', slot_id: 'arch', model_id: 'high' });
      expect(start).not.toHaveBeenCalled();
    } finally {
      start.mockRestore();
      update.mockRestore();
      read.mockRestore();
    }
  });

  it.each([false, true])('only adds assigned people with saved CLI and model (assigned %s)', async (assigned) => {
    const list = vi
      .spyOn(ipcBridge.assistants.list, 'invoke')
      .mockResolvedValue([{ id: 'bare:codex', name: 'Codex', agent: { type: 'acp', acp_backend: 'codex' } } as never]);
    const add = vi.spyOn(ipcBridge.team.addAgent, 'invoke').mockResolvedValue({
      slot_id: 'new-slot',
      assistant_name: 'Reviewer',
      role: 'teammate',
    } as never);
    const member = {
      id: 'reviewer',
      canonicalAgentId: 'person',
      name: 'Reviewer',
      role: 'reviewer',
      assignedTeamIds: [],
      lastActiveAt: null,
      status: 'idle' as const,
    };
    try {
      await syncProjectRoster(
        { id: 'fresh', assistants: [{ role: 'leader', assistant_name: 'Project' }] } as TTeam,
        {
          id: 'project',
          name: 'Project',
          status: 'active',
          departmentId: 'dept',
          teamIds: [],
          memberIds: assigned ? ['reviewer'] : [],
        },
        undefined,
        [member, { ...member, id: 'temp', canonicalAgentId: 'temporary', name: 'Temporary' }],
        {
          byMemberId: {
            person: { assistantId: 'bare:codex', backend: 'codex', model: 'selected' },
            temp: { assistantId: 'bare:codex', backend: 'codex', model: 'old' },
          },
        }
      );
      expect(add).toHaveBeenCalledTimes(assigned ? 1 : 0);
      if (assigned)
        expect(add).toHaveBeenCalledWith({
          team_id: 'fresh',
          assistant: { role: 'teammate', assistant_id: 'bare:codex', assistant_name: 'Reviewer', model: 'selected' },
        });
    } finally {
      add.mockRestore();
      list.mockRestore();
    }
  });

  it('passes explicit model and sessionMode overrides when creating and syncing an Antigravity team', async () => {
    vi.spyOn(ipcBridge.acpConversation.getManagedAgents, 'invoke').mockResolvedValueOnce([
      {
        id: 'antigravity',
        backend: 'antigravity',
        available_models: { available_models: [{ id: 'gemini-neon-low', label: 'Gemini Neon (Low)' }] },
      } as never,
    ]);
    vi.spyOn(ipcBridge.assistants.list, 'invoke').mockResolvedValue([
      {
        id: 'bare:antigravity',
        name: 'Antigravity',
        enabled: true,
        team_selectable: true,
        source: 'generated',
        agent: { type: 'acp', acp_backend: 'antigravity' },
      } as never,
    ]);
    const createSpy = vi.spyOn(ipcBridge.team.create, 'invoke').mockResolvedValue({
      id: 'team-agy-1',
    } as never);
    const setModeSpy = vi.spyOn(ipcBridge.team.setSessionMode, 'invoke').mockResolvedValue(undefined as never);
    const addAgentSpy = vi.spyOn(ipcBridge.team.addAgent, 'invoke').mockResolvedValue({
      slot_id: 'slot-2',
      role: 'teammate',
      assistant_id: 'bare:antigravity',
      assistant_name: 'Architect',
      model: 'gemini-neon-low',
      status: 'idle',
      conversation_id: 'conv-2',
    } as never);

    const teamId = await createProjectBackendTeam({
      name: 'Gym Mentor',
      workspacePath: 'C:\\Projects\\Gym Mentor',
      preferredAssistantId: 'bare:antigravity',
      preferredBackend: 'antigravity',
      explicitModel: 'gemini-neon-low',
      sessionMode: 'bypassPermissions',
      userId: 'user-1',
    });

    expect(teamId).toBe('team-agy-1');
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        agents: [
          expect.objectContaining({
            assistant_id: 'bare:antigravity',
            model: 'gemini-neon-low',
          }),
        ],
      })
    );
    expect(setModeSpy).toHaveBeenCalledWith({
      team_id: 'team-agy-1',
      session_mode: 'bypassPermissions',
    });

    const assignment: TTeam = {
      id: 'team-agy-1',
      name: 'Gym Mentor',
      user_id: 'user-1',
      workspace: 'C:\\Projects\\Gym Mentor',
      workspace_mode: 'shared',
      assistants: [
        {
          slot_id: 'slot-1',
          role: 'leader',
          assistant_id: 'bare:antigravity',
          assistant_name: 'Gym Mentor',
          model: 'gemini-neon-low',
          status: 'idle',
          conversation_id: 'conv-1',
        } as never,
      ],
    } as TTeam;

    const project = {
      id: 'proj-1',
      name: 'Gym Mentor',
      departmentId: 'dept-1',
      memberIds: ['m-arch'],
      teamIds: [],
    } as unknown as OrgProject;

    await syncProjectRoster(
      assignment,
      project,
      undefined,
      [
        {
          id: 'm-arch',
          canonicalAgentId: 'c-arch',
          name: 'Architect',
          role: 'architect',
          assignedTeamIds: [],
          lastActiveAt: null,
          status: 'idle',
        },
      ],
      {
        byMemberId: {
          'm-arch': {
            assistantId: 'bare:antigravity',
            backend: 'antigravity',
            model: 'gemini-neon-low',
            sessionMode: 'bypassPermissions',
          },
        },
      }
    );

    const option = { id: 'model', category: 'model', option_type: 'select' as const, options: [] };
    const read = vi
      .spyOn(ipcBridge.team.getConfigOptions, 'invoke')
      .mockResolvedValue({ config_options: [{ ...option, current_value: 'default' }] });
    const change = vi.spyOn(ipcBridge.team.setConfigOption, 'invoke').mockResolvedValue({
      confirmation: 'observed',
      config_options: [{ ...option, current_value: 'gemini-neon-low' }],
    });
    const persist = vi.spyOn(ipcBridge.team.updateAgentModel, 'invoke').mockResolvedValue(undefined);
    await applyLaunchModels(teamId);
    await applyLaunchModels(teamId);
    expect(persist).toHaveBeenCalled();
    persist.mockRestore();
    expect(change).toHaveBeenCalledExactlyOnceWith({
      team_id: teamId,
      conversation_id: 'conv-2',
      option_id: 'model',
      value: 'gemini-neon-low',
    });
    read.mockRestore();
    change.mockRestore();

    expect(addAgentSpy).toHaveBeenCalledWith({
      team_id: 'team-agy-1',
      assistant: {
        role: 'teammate',
        assistant_id: 'bare:antigravity',
        assistant_name: 'Architect',
        model: 'gemini-neon-low',
      },
    });
  });

  it('switches leader and teammate CLIs in place via changeMemberClis without creating a new team', async () => {
    const team = {
      id: 'team-current',
      assistants: [
        {
          slot_id: 'slot-lead',
          role: 'leader',
          assistant_name: 'Gym Mentor',
          assistant_id: 'bare:claude',
          assistant_backend: 'claude',
          conversation_id: 'conv-lead',
          model: 'claude-sonnet-4-5',
        },
        {
          slot_id: 'slot-arch',
          role: 'teammate',
          assistant_name: 'Architect',
          assistant_id: 'bare:claude',
          assistant_backend: 'claude',
          conversation_id: 'conv-arch',
          model: 'claude-sonnet-4-5',
        },
      ],
    } as unknown as TTeam;

    const changeSpy = vi.spyOn(ipcBridge.team.changeMemberClis, 'invoke').mockResolvedValue(undefined);
    const ensureSpy = vi.spyOn(ipcBridge.team.ensureSession, 'invoke').mockResolvedValue(undefined);
    const createTeamSpy = vi.spyOn(ipcBridge.team.create, 'invoke');
    createTeamSpy.mockClear();
    const convGetSpy = vi.spyOn(ipcBridge.conversation.get, 'invoke').mockResolvedValue(null as never);
    try {
      const changed = await applyOrgTeamCliChanges(team, {
        leaderAssistantId: 'bare:codex',
        leaderBackend: 'codex',
        leaderModel: 'gpt-5-codex',
        byMemberId: {
          'slot-arch': {
            assistantId: 'bare:antigravity',
            backend: 'antigravity',
            model: 'gemini-neon-high',
          },
        },
      });
      expect(changed).toBe(true);
      expect(createTeamSpy).not.toHaveBeenCalled();
      expect(changeSpy).toHaveBeenCalledExactlyOnceWith({
        id: 'team-current',
        changes: [
          {
            slotId: 'slot-lead',
            from: 'claude',
            cli: 'codex',
            model: 'gpt-5-codex',
            assistantId: 'bare:codex',
            providerId: undefined,
          },
          {
            slotId: 'slot-arch',
            from: 'claude',
            cli: 'antigravity',
            model: 'gemini-neon-high',
            assistantId: 'bare:antigravity',
            providerId: undefined,
          },
        ],
      });
      expect(ensureSpy).toHaveBeenCalledExactlyOnceWith({ team_id: 'team-current' });
    } finally {
      changeSpy.mockRestore();
      ensureSpy.mockRestore();
      createTeamSpy.mockRestore();
      convGetSpy.mockRestore();
    }
  });
});
