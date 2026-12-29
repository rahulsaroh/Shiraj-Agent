/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { setOrgStoreSnapshot } from '@/renderer/pages/organization/store/useOrgStore';
import {
  createProjectBackendTeam,
  createTeamChatBackend,
  assignmentSlotForMember,
  syncAssignmentRoster,
  syncDepartmentRoster,
  pickLeadAssistant,
} from '@/renderer/pages/organization/store/orgBackendTeam';
import type { TTeam } from '@/common/types/team/teamTypes';
import { normalizeOrgProject } from '@/renderer/pages/organization/utils/orgCoherence';
import { migrateOrgStorageV2 } from '@/renderer/pages/organization/utils/orgMigration';
import { ipcBridge } from '@/common';
import type { OrgProject, OrgHierarchy, OrgTeamNode, OrgAgentMember } from '@/types/organization';

describe('Organization Backend Teams Integration (Real AionCore Team Engine)', () => {
  it('starts a fresh runtime using the source folder and roster without resetting the old chat', async () => {
    const source = {
      id: 'original',
      name: 'Team',
      user_id: 'user',
      workspace: '/workspace',
      workspace_mode: 'shared',
      assistants: [{ role: 'leader', assistant_id: 'master-cli', assistant_name: 'Master', model: 'model-1' }],
    } as TTeam;
    vi.spyOn(ipcBridge.team.get, 'invoke').mockResolvedValueOnce(source);
    const create = vi.spyOn(ipcBridge.team.create, 'invoke').mockResolvedValueOnce({ ...source, id: 'fresh' });
    const reset = vi.spyOn(ipcBridge.team.resetAgentContext, 'invoke');
    expect(await createTeamChatBackend('original')).toBe('fresh');
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ workspace: '/workspace', mode: 'organization', agents: source.assistants })
    );
    expect(reset).not.toHaveBeenCalled();
  });

  it('resolves a backend-compatible default model instead of carrying over the old leader model when switching leader CLI', async () => {
    const source = {
      id: 'original',
      name: 'Gym Mentor',
      user_id: 'user',
      workspace: '/workspace',
      workspace_mode: 'shared',
      assistants: [
        {
          slot_id: 'slot-lead',
          role: 'leader',
          assistant_id: 'bare:claude',
          assistant_backend: 'claude',
          assistant_name: 'Gym Mentor',
          model: 'Haiku',
        },
      ],
    } as TTeam;
    vi.spyOn(ipcBridge.team.get, 'invoke').mockResolvedValueOnce(source);
    vi.spyOn(ipcBridge.assistants.list, 'invoke').mockResolvedValueOnce([
      {
        id: 'bare:aion',
        name: 'Aion CLI',
        enabled: true,
        team_selectable: true,
        agent: { type: 'aionrs', source: 'internal' },
      } as never,
    ]);
    vi.spyOn(ipcBridge.assistants.get, 'invoke').mockResolvedValueOnce({
      defaults: { model: { mode: 'fixed', value: 'Haiku' } },
      preferences: {},
      engine: { agent_id: 'aion', agent: { id: 'aion', type: 'aionrs', source: 'internal' } },
    } as never);
    vi.spyOn(ipcBridge.mode.listProviders, 'invoke').mockResolvedValueOnce([
      { id: 'p1', name: 'Gateway', enabled: true, models: ['kilo-auto/free'] } as never,
    ]);
    const create = vi.spyOn(ipcBridge.team.create, 'invoke').mockResolvedValueOnce({
      ...source,
      id: 'switched-team',
      assistants: [],
    });

    expect(
      await createTeamChatBackend('original', undefined, {
        leaderAssistantId: 'bare:aion',
        leaderBackend: 'aionrs',
      })
    ).toBe('switched-team');

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        agents: [
          expect.objectContaining({
            role: 'leader',
            assistant_id: 'bare:aion',
            assistant_name: 'Gym Mentor',
            model: 'kilo-auto/free',
          }),
        ],
      })
    );
  });

  it('matches an imported employee to their assignment slot without using a shared profile as identity', () => {
    const employee = {
      id: 'audio',
      name: 'Audio Director',
      canonicalAgentId: 'canonical-profile',
      backendSlotId: 'old-audio-slot',
    } as OrgAgentMember;
    const team = { teamLeadAgent: { id: 'lead' } } as OrgTeamNode;
    const assignment = {
      id: 'new-assignment',
      assistants: [
        { slot_id: 'new-motion-slot', assistant_name: 'Motion Designer', assistant_id: 'profile', role: 'teammate' },
        { slot_id: 'new-audio-slot', assistant_name: 'Audio Director', assistant_id: 'profile', role: 'teammate' },
      ],
    } as TTeam;
    expect(assignmentSlotForMember(assignment, team, employee)?.slot_id).toBe('new-audio-slot');
    expect(assignmentSlotForMember(assignment, team, { ...employee, name: 'Unknown employee' })).toBeUndefined();
  });

  it('rejects new chat creation if the source leader is unavailable', async () => {
    vi.spyOn(ipcBridge.team.get, 'invoke').mockResolvedValueOnce({
      id: 'original',
      assistants: [],
    } as unknown as TTeam);
    await expect(createTeamChatBackend('original')).rejects.toThrow('no available leader');
  });

  it('adds a catalog teammate without an existing runtime slot to the team assignment', async () => {
    const employee = {
      id: 'employee-catalog',
      name: 'Reviewer',
      linkedAssistantId: 'catalog-reviewer',
    } as OrgAgentMember;
    const team = { teamLeadAgent: { id: 'lead' }, specialistMembers: [employee] } as OrgTeamNode;
    const assignment = { id: 'catalog-assignment', assistants: [] } as unknown as TTeam;
    const add = vi.spyOn(ipcBridge.team.addAgent, 'invoke').mockResolvedValueOnce({
      slot_id: 'reviewer-slot',
      assistant_id: 'catalog-reviewer',
      assistant_name: 'Reviewer',
      role: 'teammate',
    } as TTeam['assistants'][number]);

    const result = await syncAssignmentRoster(assignment, team);
    expect(add).toHaveBeenCalledWith(
      expect.objectContaining({
        team_id: assignment.id,
        assistant: expect.objectContaining({ assistant_id: 'catalog-reviewer' }),
      })
    );
    expect(assignmentSlotForMember(result, team, employee)?.slot_id).toBe('reviewer-slot');
  });

  it('reports a failed teammate provisioning instead of claiming the roster is ready', async () => {
    const employee = { id: 'employee-failure', name: 'Reviewer', linkedAssistantId: 'missing' } as OrgAgentMember;
    const team = { teamLeadAgent: { id: 'lead' }, specialistMembers: [employee] } as OrgTeamNode;
    const assignment = { id: 'failed-assignment', assistants: [] } as unknown as TTeam;
    vi.spyOn(ipcBridge.team.addAgent, 'invoke').mockRejectedValueOnce(new Error('Assistant unavailable'));
    await expect(syncAssignmentRoster(assignment, team)).rejects.toThrow('Assistant unavailable');
  });
  beforeEach(() => {
    vi.clearAllMocks();
    // Reset global state to clean testing baseline
    setOrgStoreSnapshot({
      hierarchy: {
        rootCeo: {
          id: 'root-ceo',
          name: 'Global HQ',
          parentId: null,
          workspacePath: '/company/master',
          ceoAgent: {
            id: 'agent-ceo',
            canonicalAgentId: 'c-ceo',
            name: 'CEO',
            role: 'ceo',
            assignedTeamIds: [],
            lastActiveAt: 1000,
            status: 'idle',
          },
          status: 'idle',
          lastActiveAt: 1000,
        },
        departments: [
          {
            id: 'dept-eng',
            name: 'Engineering',
            parentDepartmentId: 'root-ceo',
            workspacePath: '/company/master/engineering',
            status: 'idle',
            lastActiveAt: 1000,
            departmentCeoAgent: {
              id: 'agent-head-eng',
              canonicalAgentId: 'c-head-eng',
              name: 'Eng Head',
              role: 'department_head',
              assignedTeamIds: [],
              lastActiveAt: 1000,
              status: 'idle',
            },
            teams: [],
            linkedProjects: [],
          },
        ],
        lastUpdated: 1000,
      },
      projects: [],
      members: [],
    });

    vi.spyOn(ipcBridge.org, 'getMasterRoot').mockResolvedValue('/company/master');
    vi.spyOn(ipcBridge.org, 'assertWithinScope').mockImplementation(
      async (targetPath: string, allowedRoot?: string) => {
        const root = allowedRoot || '/company/master';
        const allowed = targetPath.startsWith(root);
        return {
          allowed,
          reason: allowed ? undefined : 'outside root',
          resolved: targetPath,
        };
      }
    );
  });

  describe('1. create_project -> team.create mapping', () => {
    it('fails visibly if team.create returns an error or rejects', async () => {
      vi.spyOn(ipcBridge.assistants.list, 'invoke').mockResolvedValue([
        {
          id: 'ast-1',
          name: 'Lead',
          enabled: true,
          team_selectable: true,
        } as any,
      ]);

      vi.spyOn(ipcBridge.team.create, 'invoke').mockResolvedValue({
        __bridgeError: true,
        message: 'Disk permission denied on backend',
      } as any);

      await expect(
        createProjectBackendTeam({
          name: 'bad_proj',
          workspacePath: '/company/master/engineering/bad_proj',
          masterRoot: '/company/master',
        })
      ).rejects.toThrow(/Disk permission denied on backend/);
    });

    it('throws "AionCore backend is not reachable" on network error in pickLeadAssistant', async () => {
      vi.spyOn(ipcBridge.assistants.list, 'invoke').mockRejectedValue(
        new Error('connect ECONNREFUSED 127.0.0.1:13400')
      );

      await expect(pickLeadAssistant()).rejects.toThrow('AionCore backend is not reachable');
    });

    it('throws "AionCore backend is not reachable" on network error in createProjectBackendTeam', async () => {
      vi.spyOn(ipcBridge.assistants.list, 'invoke').mockResolvedValue([
        {
          id: 'ast-1',
          name: 'Lead',
          enabled: true,
          team_selectable: true,
        } as any,
      ]);

      vi.spyOn(ipcBridge.team.create, 'invoke').mockRejectedValue(new Error('connect ECONNREFUSED 127.0.0.1:13400'));

      await expect(
        createProjectBackendTeam({
          name: 'offline_proj',
          workspacePath: '/company/master/engineering/offline_proj',
          masterRoot: '/company/master',
        })
      ).rejects.toThrow('AionCore backend is not reachable');
    });

    it('passes logged-in userId to team.create', async () => {
      vi.spyOn(ipcBridge.assistants.list, 'invoke').mockResolvedValue([
        {
          id: 'ast-1',
          name: 'Lead',
          enabled: true,
          team_selectable: true,
        } as any,
      ]);

      const createSpy = vi.spyOn(ipcBridge.team.create, 'invoke').mockResolvedValue({
        id: 'team-backend-user-123',
      } as any);

      await createProjectBackendTeam({
        name: 'user_proj',
        workspacePath: '/company/master/engineering/user_proj',
        masterRoot: '/company/master',
        userId: 'user-custom-42',
      });

      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          user_id: 'user-custom-42',
        })
      );
    });
  });

  describe('4. Data model and Migration preserving backendTeamId', () => {
    it('normalizeOrgProject preserves backendTeamId', () => {
      const proj: OrgProject = {
        id: 'proj-1',
        name: 'Alpha',
        departmentId: 'dept-eng',
        teamIds: ['team-1'],
        status: 'active',
        backendTeamId: 'backend-team-99',
      };

      const normalized = normalizeOrgProject(proj);
      expect(normalized.backendTeamId).toBe('backend-team-99');
    });

    it('migrateOrgStorageV2 preserves backendTeamId across migration runs', () => {
      const hierarchy: OrgHierarchy = {
        rootCeo: {
          id: 'root-ceo',
          name: 'CEO',
          parentId: null,
          ceoAgent: {} as any,
          status: 'idle',
          lastActiveAt: null,
        },
        departments: [],
        lastUpdated: 1000,
      };

      const projects: OrgProject[] = [
        {
          id: 'proj-migrated',
          name: 'Migrated Project',
          departmentId: 'dept-1',
          teamIds: [],
          status: 'active',
          backendTeamId: 'team-existing-123',
        },
      ];

      const result = migrateOrgStorageV2(hierarchy, projects, [], 1);
      expect(result.projects[0].backendTeamId).toBe('team-existing-123');
    });
  });

  describe('5. Department Parallel Team Mode roster sync', () => {
    it('provisions department specialists inheriting the department head model without unknown fields', async () => {
      vi.spyOn(ipcBridge.mode.listProviders, 'invoke').mockResolvedValueOnce([
        {
          id: 'p1',
          platform: 'openai',
          name: 'Test Gateway',
          base_url: 'http://127.0.0.1',
          api_key: '',
          models: ['Kilo'],
        },
      ]);
      vi.spyOn(ipcBridge.assistants.list, 'invoke').mockResolvedValueOnce([
        { id: 'bare:aionrs', name: 'Aion CLI', enabled: true, team_selectable: true } as never,
      ]);
      const addSpy = vi.spyOn(ipcBridge.team.addAgent, 'invoke').mockResolvedValueOnce({
        slot_id: 'qa-slot',
        conversation_id: 'conv-qa',
        assistant_id: 'bare:aionrs',
        assistant_name: 'QA Test Engineer',
        role: 'teammate',
        model: 'Kilo',
      } as TTeam['assistants'][number]);

      const assignment = {
        id: 'dept-team-1',
        assistants: [
          {
            slot_id: 'lead-slot',
            conversation_id: 'conv-lead',
            assistant_id: 'bare:aionrs',
            assistant_name: 'Testing Head',
            role: 'leader',
            model: 'Kilo',
          },
        ],
      } as unknown as TTeam;

      const dept = {
        id: 'dept-testing',
        name: 'Testing',
        parentDepartmentId: 'root-ceo',
        departmentCeoAgent: {
          id: 'head-testing',
          canonicalAgentId: '',
          name: 'Testing Head',
          role: 'department_head',
          assignedTeamIds: [],
          lastActiveAt: null,
          status: 'idle',
          model: { modelId: 'Kilo', providerId: 'p1', modelName: 'Kilo' },
        },
        teams: [
          {
            id: 'team-qa',
            departmentId: 'dept-testing',
            parentTeamId: null,
            name: 'QA & Testing Team',
            subTeams: [],
            lastActiveAt: null,
            status: 'idle',
            teamLeadAgent: {
              id: 'lead-qa',
              canonicalAgentId: 'c-lead-qa',
              name: 'Team Lead',
              role: 'team_lead',
              assignedTeamIds: ['team-qa'],
              lastActiveAt: null,
              status: 'idle',
            },
            specialistMembers: [
              {
                id: 'm-qa-1',
                canonicalAgentId: 'c-qa-1',
                name: 'QA Test Engineer',
                role: 'Test Engineer',
                title: 'QA & Test Automation Specialist',
                assignedTeamIds: ['team-qa'],
                lastActiveAt: null,
                status: 'idle',
              },
            ],
          },
        ],
        linkedProjects: [],
        lastActiveAt: null,
        status: 'idle',
      };

      const synced = await syncDepartmentRoster(assignment, dept);
      expect(addSpy).toHaveBeenCalledTimes(1);
      expect(addSpy).toHaveBeenCalledWith({
        team_id: 'dept-team-1',
        assistant: {
          role: 'teammate',
          assistant_id: 'bare:aionrs',
          assistant_name: 'QA Test Engineer',
          model: 'Kilo',
        },
      });
      expect(synced.assistants.map((a) => a.assistant_name)).toEqual(['Testing Head', 'QA Test Engineer']);
    });
  });
});
