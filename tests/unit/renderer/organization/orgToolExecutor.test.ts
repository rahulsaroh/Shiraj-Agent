/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  executeOrgToolInStore,
  onStructureProposed,
  handleUserAnswerAsk,
} from '@/renderer/pages/organization/store/orgToolExecutor';
import {
  getOrgStoreSnapshot,
  setOrgStoreSnapshot,
  recordApprovedLineupInStore,
} from '@/renderer/pages/organization/store/useOrgStore';
import { org } from '@/common/adapter/ipcBridge';
import { ipcBridge } from '@/common';
import { knowledgeRepo } from '@/common/adapter/ipcBridge';
import { buildOrgTeamKnowledge } from '@/renderer/pages/organization/store/orgTeamKnowledge';
import { createDepartmentShell, createTeamShell } from '@/renderer/pages/organization/utils/orgCoherence';

describe('executeOrgToolInStore (Step 1 & Step 2)', () => {
  beforeEach(() => {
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
        departments: [],
        lastUpdated: 1000,
      },
      projects: [],
      members: [],
    });

    vi.spyOn(ipcBridge.assistants.list, 'invoke').mockResolvedValue([
      {
        id: 'ast-default',
        name: 'Lead Assistant',
        enabled: true,
        team_selectable: true,
        agent: { type: 'claude', source: 'builtin' },
      } as any,
    ]);
    vi.spyOn(ipcBridge.team.create, 'invoke').mockImplementation(async (payload: any) => ({
      id: `team-${payload.name || 'test'}`,
      name: payload.name,
      workspace: payload.workspace,
    }));
    vi.spyOn(ipcBridge.team.sendMessage, 'invoke').mockResolvedValue({
      enqueue_status: 'accepted',
      message_id: 'msg-accepted',
    } as any);

    vi.spyOn(org, 'getMasterRoot').mockResolvedValue('/company/master');
    vi.spyOn(org, 'assertWithinScope').mockImplementation(async (targetPath: string, allowedRoot?: string) => {
      const root = allowedRoot || '/company/master';
      const inMaster = root === '/company/master' || root.startsWith('/company/master/');
      const allowed = inMaster && (targetPath === root || targetPath.startsWith(root + '/'));
      return {
        allowed,
        reason: allowed ? undefined : 'outside root',
        resolved: targetPath,
      };
    });
  });

  it('executes list_org and returns structure summary', async () => {
    const res = await executeOrgToolInStore('list_org', {});
    expect(res.departmentsCount).toBe(0);
    expect(res.projectsCount).toBe(0);
    expect(res.membersCount).toBe(0);
    expect(res.masterRoot).toBe('/company/master');
  });

  it('includes the attached Audio Director repo when dispatching to the project team', async () => {
    const department = createDepartmentShell('Youtube');
    const team = createTeamShell(department.id, 'Weekly news');
    team.backendTeamId = 'backend-audio';
    const audio = {
      ...team.teamLeadAgent,
      id: 'audio',
      name: 'Audio Director',
      backendSlotId: 'audio-slot',
      role: 'specialist',
    };
    team.specialistMembers = [audio];
    department.teams = [team];
    const state = getOrgStoreSnapshot();
    setOrgStoreSnapshot({ hierarchy: { ...state.hierarchy, departments: [department] } });
    vi.spyOn(knowledgeRepo, 'getAssignment').mockImplementation(async (key) =>
      key === 'org:audio' ? { repoIds: ['voice-repo'] } : undefined
    );
    vi.spyOn(knowledgeRepo, 'buildInstructions').mockResolvedValue({
      instructions: 'VoiceStudio local path: C:/knowledge/voice',
      estimatedTokens: 10,
      budgetExceeded: false,
      budgetLimitTokens: 8000,
      conflicts: [],
    });
    const context = await buildOrgTeamKnowledge('backend-audio');
    expect(context).toContain('Audio Director (slot audio-slot)');
    expect(context).toContain('C:/knowledge/voice');
    expect(context).toContain('When delegating, include');
  });

  it('does not add Organization knowledge to an unrelated backend team', async () => {
    expect(await buildOrgTeamKnowledge('unrelated-team')).toBe('');
  });

  it('executes create_department and persists new department', async () => {
    const res = await executeOrgToolInStore('create_department', {
      name: 'App Builder',
      folder: '/company/master/app_builder',
      description: 'Mobile and Web apps',
    });

    expect(res.created).toBe(true);
    expect(res.name).toBe('App Builder');
    expect(res.folder).toBe('/company/master/app_builder');

    const state = getOrgStoreSnapshot();
    expect(state.hierarchy.departments.length).toBe(1);
    expect(state.hierarchy.departments[0].name).toBe('App Builder');
  });

  it('refuses create_department outside master root', async () => {
    const res = await executeOrgToolInStore('create_department', {
      name: 'Rogue Dept',
      folder: '/outside/rogue',
    });
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/Invalid department folder/);
  });

  it('refuses duplicate department names', async () => {
    await executeOrgToolInStore('create_department', {
      name: 'Engineering',
      folder: '/company/master/engineering',
    });

    const res = await executeOrgToolInStore('create_department', {
      name: 'Engineering',
      folder: '/company/master/engineering_2',
    });
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/already exists/);
  });

  it('executes create_project under department and updates linkedProjects', async () => {
    const dept = await executeOrgToolInStore('create_department', {
      name: 'Engineering',
      folder: '/company/master/engineering',
    });

    const res = await executeOrgToolInStore('create_project', {
      departmentId: dept.id,
      name: 'flutter_app1',
      folder: '/company/master/engineering/flutter_app1',
      goal: 'Build Flutter mobile app',
    });

    expect(res.created).toBe(true);
    expect(res.name).toBe('flutter_app1');
    expect(res.departmentId).toBe(dept.id);

    const state = getOrgStoreSnapshot();
    expect(state.projects.length).toBe(1);
    expect(state.projects[0].name).toBe('flutter_app1');
    expect(state.hierarchy.departments[0].linkedProjects?.some((p) => p.id === res.id)).toBe(true);
  });

  it('refuses create_project outside department folder', async () => {
    const dept = await executeOrgToolInStore('create_department', {
      name: 'Engineering',
      folder: '/company/master/engineering',
    });

    const res = await executeOrgToolInStore('create_project', {
      departmentId: dept.id,
      name: 'escape_project',
      folder: '/company/master/other_folder/escape',
    });
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/Invalid project folder/);
  });

  it('executes hire_member and adds member to global pool', async () => {
    const res = await executeOrgToolInStore('hire_member', {
      name: 'Sam FlutterDev',
      role: 'flutter-specialist',
      skills: ['dart', 'flutter', 'state-management'],
      systemPrompt: 'You build cross-platform mobile apps.',
    });

    expect(res.created).toBe(true);
    expect(res.name).toBe('Sam FlutterDev');
    expect(res.role).toBe('flutter-specialist');

    const state = getOrgStoreSnapshot();
    expect(state.members.length).toBe(1);
    expect(state.members[0].name).toBe('Sam FlutterDev');
  });

  it('executes assign_member to attach member to project', async () => {
    const dept = await executeOrgToolInStore('create_department', {
      name: 'Engineering',
      folder: '/company/master/engineering',
    });
    const proj = await executeOrgToolInStore('create_project', {
      departmentId: dept.id,
      name: 'flutter_app1',
      folder: '/company/master/engineering/flutter_app1',
    });
    const member = await executeOrgToolInStore('hire_member', {
      name: 'Alex',
      role: 'developer',
    });

    const res = await executeOrgToolInStore('assign_member', {
      projectId: proj.id,
      memberId: member.id,
    });

    expect(res.assigned).toBe(true);
    const state = getOrgStoreSnapshot();
    const updatedProj = state.projects.find((p) => p.id === proj.id);
    expect(updatedProj?.memberIds).toContain(member.id);
  });

  it('assigns an existing department specialist directly to a project', async () => {
    const created = await executeOrgToolInStore('create_department', {
      name: 'Engineering',
      folder: '/company/master/engineering',
    });
    const project = await executeOrgToolInStore('create_project', {
      departmentId: created.id,
      name: 'Browser',
      folder: '/company/master/engineering/browser',
    });
    const state = getOrgStoreSnapshot();
    const department = state.hierarchy.departments.find((d) => d.id === created.id)!;
    const team = createTeamShell(department.id, 'Specialists');
    const specialist = {
      ...team.teamLeadAgent,
      id: 'flutter-specialist',
      name: 'Flutter reviewer',
      role: 'specialist',
    };
    team.specialistMembers = [specialist];
    setOrgStoreSnapshot({ hierarchy: { ...state.hierarchy, departments: [{ ...department, teams: [team] }] } });
    const result = await executeOrgToolInStore(
      'assign_member',
      { projectId: project.id, memberId: specialist.id },
      {
        role: 'department_head',
        deptId: department.id,
      }
    );
    expect(result.assigned).toBe(true);
    const updated = getOrgStoreSnapshot();
    expect(updated.projects.find((p) => p.id === project.id)?.memberIds).toContain(specialist.id);
    expect(updated.projects.find((p) => p.id === project.id)?.teamIds).toEqual([]);
  });

  it('does not change a team when the requested project is invalid', async () => {
    const department = createDepartmentShell('Engineering');
    const team = createTeamShell(department.id, 'Specialists');
    const specialist = { ...team.teamLeadAgent, id: 'specialist', role: 'specialist' };
    const state = getOrgStoreSnapshot();
    setOrgStoreSnapshot({
      hierarchy: { ...state.hierarchy, departments: [{ ...department, teams: [team] }] },
      members: [specialist],
    });
    const result = await executeOrgToolInStore(
      'assign_member',
      { projectId: 'missing-project', teamId: team.id, memberId: specialist.id },
      { role: 'department_head', deptId: department.id }
    );
    expect(result.success).toBe(false);
    expect(getOrgStoreSnapshot().hierarchy.departments[0].teams[0].specialistMembers).toEqual([]);
  });

  it('executes assign_task and updates node telemetry status to working', async () => {
    const dept = await executeOrgToolInStore('create_department', {
      name: 'Engineering',
      folder: '/company/master/engineering',
    });

    const res = await executeOrgToolInStore('assign_task', {
      target: dept.id,
      task: 'Implement splash screen',
    });

    expect(res.status).toBe('delegated');
    expect(res.target).toBe(dept.id);
    expect(res.task).toBe('Implement splash screen');
  });

  it('delegates to an assigned teammate and their assistant without creating a backend team', async () => {
    const { OrgDelegationEngine } = await import('@/renderer/pages/organization/utils/orgDelegationEngine');
    const execute = vi
      .spyOn(OrgDelegationEngine.prototype, 'executeDirectMessage')
      .mockResolvedValue('Review complete');
    const department = createDepartmentShell('Engineering');
    const lead = { ...department.departmentCeoAgent, id: 'reviewer', role: 'specialist', name: 'Reviewer' };
    const assistant = { ...lead, id: 'helper', name: 'Helper', reportsToMemberId: lead.id };
    const state = getOrgStoreSnapshot();
    setOrgStoreSnapshot({
      hierarchy: { ...state.hierarchy, departments: [department] },
      members: [lead, assistant],
      projects: [
        {
          id: 'browser',
          name: 'Browser',
          departmentId: department.id,
          teamIds: [],
          memberIds: [lead.id],
          workspacePath: '/company/master/browser',
        },
      ],
    });
    try {
      const result = await executeOrgToolInStore(
        'assign_task',
        { project_id: 'browser', member_id: assistant.id, text: 'Review' },
        {
          projectId: 'browser',
          agentId: lead.id,
          role: 'project_head',
        }
      );
      expect(result.response).toBe('Review complete');
      expect(execute).toHaveBeenCalledWith(
        assistant,
        'Review',
        '/company/master/browser',
        true,
        undefined,
        undefined,
        'browser'
      );
      const refused = await executeOrgToolInStore(
        'assign_task',
        { project_id: 'browser', member_id: lead.id, text: 'Review' },
        {
          projectId: 'browser',
          agentId: assistant.id,
          role: 'project_head',
        }
      );
      expect(refused.success).toBe(false);
    } finally {
      execute.mockRestore();
    }
  });

  it('executes propose_structure and emits proposal event', async () => {
    let capturedProposal: any = null;
    const unsub = onStructureProposed((proposal) => {
      capturedProposal = proposal;
    });

    const res = await executeOrgToolInStore('propose_structure', {
      departments: [
        {
          name: 'App Builder',
          folder: '/company/master/apps',
          projects: [{ name: 'flutter_app1', folder: '/company/master/apps/flutter_app1' }],
        },
      ],
      suggestedMembers: [{ name: 'Dev 1', role: 'coder' }],
    });

    expect(res.proposed).toBe(true);
    expect(capturedProposal).toBeDefined();
    expect(capturedProposal.departments.length).toBe(1);
    expect(capturedProposal.departments[0].name).toBe('App Builder');
    unsub();
  });

  describe('assign_task recruiting and approved_lineup validation', () => {
    it('appends approval lines when valid approved_lineup_id is passed', async () => {
      const dept = await executeOrgToolInStore('create_department', {
        name: 'Engineering',
        folder: '/company/master/engineering',
      });
      const proj = await executeOrgToolInStore('create_project', {
        departmentId: dept.id,
        name: 'Project Alpha',
        folder: '/company/master/engineering/alpha',
      });

      const lineupId = recordApprovedLineupInStore([
        { name: 'Dev 1', assistant: 'claude-code' },
        { name: 'Tester', assistant: 'qa-bot' },
      ]);

      const res = await executeOrgToolInStore('assign_task', {
        project_id: proj.id,
        task: 'Build the feature',
        approved_lineup_id: lineupId,
      });

      expect(res.success).toBe(true);
      expect(res.task).toContain('Build the feature');
      expect(res.task).toContain('User approved: add Dev 1 using claude-code');
      expect(res.task).toContain('User approved: add Tester using qa-bot');

      // Verify project binding and usedAt
      const state = getOrgStoreSnapshot();
      const record = state.approvedLineups?.find((r) => r.id === lineupId);
      expect(record?.projectId).toBe(proj.id);
      expect(record?.usedAt).toBeDefined();
    });

    it('returns error and does not dispatch when lineup id is unknown or invented by model', async () => {
      const dept = await executeOrgToolInStore('create_department', {
        name: 'Engineering',
        folder: '/company/master/engineering',
      });
      const proj = await executeOrgToolInStore('create_project', {
        departmentId: dept.id,
        name: 'Project Beta',
        folder: '/company/master/engineering/beta',
      });

      const res = await executeOrgToolInStore('assign_task', {
        project_id: proj.id,
        task: 'Build the feature',
        approved_lineup_id: 'invented-id-by-model',
      });

      expect(res.success).toBe(false);
      expect(res.error).toBe('approved_lineup not recognized: ask the user to approve the lineup again');
      expect(res.dispatched).toBe(false);
    });

    it('returns error when approved lineup is expired (>24h)', async () => {
      const dept = await executeOrgToolInStore('create_department', {
        name: 'Engineering',
        folder: '/company/master/engineering',
      });
      const proj = await executeOrgToolInStore('create_project', {
        departmentId: dept.id,
        name: 'Project Gamma',
        folder: '/company/master/engineering/gamma',
      });

      const lineupId = recordApprovedLineupInStore([{ name: 'Dev 2', assistant: 'claude' }]);
      // Modify record to be 25 hours old
      const state = getOrgStoreSnapshot();
      setOrgStoreSnapshot({
        ...state,
        approvedLineups: (state.approvedLineups || []).map((r) =>
          r.id === lineupId ? { ...r, approvedAt: Date.now() - 25 * 60 * 60 * 1000 } : r
        ),
      });

      const res = await executeOrgToolInStore('assign_task', {
        project_id: proj.id,
        task: 'Build the feature',
        approved_lineup_id: lineupId,
      });

      expect(res.success).toBe(false);
      expect(res.error).toBe('approved_lineup not recognized: ask the user to approve the lineup again');
      expect(res.dispatched).toBe(false);
    });

    it('returns error when lineup was bound to another project (project mismatch)', async () => {
      const dept = await executeOrgToolInStore('create_department', {
        name: 'Engineering',
        folder: '/company/master/engineering',
      });
      const proj1 = await executeOrgToolInStore('create_project', {
        departmentId: dept.id,
        name: 'Project 1',
        folder: '/company/master/engineering/p1',
      });
      const proj2 = await executeOrgToolInStore('create_project', {
        departmentId: dept.id,
        name: 'Project 2',
        folder: '/company/master/engineering/p2',
      });

      const lineupId = recordApprovedLineupInStore([{ name: 'Dev 1', assistant: 'claude' }], undefined, proj1.id);

      // Attempt using it on proj2
      const res = await executeOrgToolInStore('assign_task', {
        project_id: proj2.id,
        task: 'Build for p2',
        approved_lineup_id: lineupId,
      });

      expect(res.success).toBe(false);
      expect(res.error).toBe('approved_lineup not recognized: ask the user to approve the lineup again');
      expect(res.dispatched).toBe(false);
    });

    it('matches by id regardless of key order differences or object shapes', async () => {
      const dept = await executeOrgToolInStore('create_department', {
        name: 'Engineering',
        folder: '/company/master/engineering',
      });
      const proj = await executeOrgToolInStore('create_project', {
        departmentId: dept.id,
        name: 'Project Delta',
        folder: '/company/master/engineering/delta',
      });

      // Record with keys: assistant, name
      const lineupId = recordApprovedLineupInStore([{ assistant: 'claude-code', name: 'Dev 1' }]);

      // Call assign_task using ID
      const res = await executeOrgToolInStore('assign_task', {
        project_id: proj.id,
        task: 'Do work',
        approved_lineup_id: lineupId,
      });

      expect(res.success).toBe(true);
      expect(res.task).toContain('User approved: add Dev 1 using claude-code');
    });

    it('ask_user approval path produces a usable lineup id and works with assign_task', async () => {
      const dept = await executeOrgToolInStore('create_department', {
        name: 'Engineering',
        folder: '/company/master/engineering',
      });
      const proj = await executeOrgToolInStore('create_project', {
        departmentId: dept.id,
        name: 'Project Epsilon',
        folder: '/company/master/engineering/epsilon',
      });

      // CEO asked user about recruiting
      const askResult = await executeOrgToolInStore('ask_user', {
        question: 'Should I recruit Alice as coder for Project Epsilon?',
        suggestedMembers: [{ name: 'Alice', assistant: 'coder-bot' }],
        project_id: proj.id,
      });

      expect(askResult.asked).toBe(true);

      // User says yes
      const { answer, approvedLineupId } = handleUserAnswerAsk(askResult, 'Yes, please add her');
      expect(approvedLineupId).toBeDefined();
      expect(answer).toContain(`approved_lineup_id=${approvedLineupId}`);

      // CEO uses the approvedLineupId in assign_task
      const res = await executeOrgToolInStore('assign_task', {
        project_id: proj.id,
        task: 'Welcome Alice and start work',
        approved_lineup_id: approvedLineupId,
      });

      expect(res.success).toBe(true);
      expect(res.task).toContain('User approved: add Alice using coder-bot');
    });

    it('tightened approval detection handles affirmative answers and caveat words correctly', () => {
      const askPayload = {
        question: 'Should I recruit these agents?',
        suggestedMembers: [{ name: 'Designer', assistant: 'designer-bot' }],
      };

      // "yes" approves
      const resYes = handleUserAnswerAsk(askPayload, 'yes');
      expect(resYes.approvedLineupId).toBeDefined();
      expect(resYes.answer).toContain('yes approved_lineup_id=');

      // "yes, but skip the designer" does not approve
      const resYesBut = handleUserAnswerAsk(askPayload, 'yes, but skip the designer');
      expect(resYesBut.approvedLineupId).toBeUndefined();
      expect(resYesBut.answer).toBe('yes, but skip the designer');

      // "addition" does not approve
      const resAddition = handleUserAnswerAsk(askPayload, 'addition');
      expect(resAddition.approvedLineupId).toBeUndefined();
      expect(resAddition.answer).toBe('addition');

      // "ok" approves
      const resOk = handleUserAnswerAsk(askPayload, 'ok');
      expect(resOk.approvedLineupId).toBeDefined();
      expect(resOk.answer).toContain('ok approved_lineup_id=');

      // Additional caveat checks: except, not, don't, without, skip, instead, only
      expect(handleUserAnswerAsk(askPayload, 'ok, except for the designer').approvedLineupId).toBeUndefined();
      expect(handleUserAnswerAsk(askPayload, 'sure, not the first one').approvedLineupId).toBeUndefined();
      expect(handleUserAnswerAsk(askPayload, "yeah, don't add the designer").approvedLineupId).toBeUndefined();
      expect(handleUserAnswerAsk(askPayload, 'proceed without the designer').approvedLineupId).toBeUndefined();
      expect(handleUserAnswerAsk(askPayload, 'go ahead, instead pick someone else').approvedLineupId).toBeUndefined();
      expect(handleUserAnswerAsk(askPayload, 'approve only the tester').approvedLineupId).toBeUndefined();
    });
  });

  describe('assign_existing_assistants', () => {
    beforeEach(() => {
      setOrgStoreSnapshot({
        hierarchy: {
          rootCeo: {
            id: 'root-ceo',
            name: 'Global HQ',
            parentId: null,
            workspacePath: '/company/master',
            ceoAgent: {
              id: 'ceo-1',
              canonicalAgentId: 'canonical-ceo-1',
              name: 'CEO',
              role: 'ceo',
              title: 'Chief Executive Officer',
              assignedTeamIds: [],
              lastActiveAt: Date.now(),
              status: 'idle',
              assistant_backend: 'aionrs',
            },
            chiefOfStaffAgent: undefined,
            lastActiveAt: Date.now(),
            status: 'idle',
            createdAt: Date.now(),
            updatedAt: Date.now(),
          },
          departments: [
            {
              id: 'dept-eng',
              name: 'Engineering',
              parentDepartmentId: 'root-ceo',
              departmentCeoAgent: {
                id: 'dept-head-eng',
                canonicalAgentId: 'canonical-dept-head-eng',
                name: 'Eng Head',
                title: 'Department CEO',
                role: 'department_head',
                assignedTeamIds: [],
                lastActiveAt: Date.now(),
                status: 'idle',
                assistant_backend: 'aionrs',
              },
              teams: [],
              linkedProjects: [],
              lastActiveAt: Date.now(),
              status: 'idle',
              createdAt: Date.now(),
              updatedAt: Date.now(),
            },
          ],
          lastUpdated: Date.now(),
        },
        members: [],
        projects: [],
        approvedLineups: [],
      });
    });

    it('assigns multiple existing assistants to a new team in the department', async () => {
      const { ipcBridge } = await import('@/common');
      vi.spyOn(ipcBridge.assistants.list, 'invoke').mockResolvedValue([
        {
          id: 'ecc-coder-1',
          name: 'Coder One (ECC)',
          enabled: true,
          team_selectable: true,
          models: ['claude-3-7-sonnet'],
          enabled_skills: ['code-review', 'refactoring'],
          custom_skill_names: [],
          agent: { type: 'aionrs' },
        },
        {
          id: 'ecc-tester-2',
          name: 'Tester Two (ECC)',
          enabled: true,
          team_selectable: true,
          models: ['claude-3-7-sonnet'],
          enabled_skills: ['testing'],
          custom_skill_names: [],
          agent: { type: 'aionrs' },
        },
        {
          id: 'ecc-disabled',
          name: 'Disabled (ECC)',
          enabled: false,
          team_selectable: true,
          models: ['claude-3-7-sonnet'],
          enabled_skills: [],
          custom_skill_names: [],
          agent: { type: 'aionrs' },
        },
      ]);

      const res = await executeOrgToolInStore('assign_existing_assistants', {
        departmentId: 'dept-eng',
        assistantIds: ['ecc-coder-1', 'ecc-tester-2', 'ecc-disabled', 'non-existent-id'],
      });

      expect(res.success).toBe(true);
      expect(res.assignedCount).toBe(2);
      expect(res.skippedCount).toBe(2);
      expect(res.missing).toContain('non-existent-id');
      expect(res.ineligible).toContain('ecc-disabled');
      expect(res.assigned.map((a) => a.assistantId).toSorted()).toEqual(['ecc-coder-1', 'ecc-tester-2']);
    });

    it('idempotent: re-adding same assistants is a no-op and does not duplicate members', async () => {
      const { ipcBridge } = await import('@/common');
      vi.spyOn(ipcBridge.assistants.list, 'invoke').mockResolvedValue([
        {
          id: 'ecc-coder-1',
          name: 'Coder One (ECC)',
          enabled: true,
          team_selectable: true,
          models: ['claude-3-7-sonnet'],
          enabled_skills: ['code-review'],
          custom_skill_names: [],
          agent: { type: 'aionrs' },
        },
      ]);

      // First assignment
      await executeOrgToolInStore('assign_existing_assistants', {
        departmentId: 'dept-eng',
        assistantIds: ['ecc-coder-1'],
      });

      // Second assignment - should be idempotent
      const res2 = await executeOrgToolInStore('assign_existing_assistants', {
        departmentId: 'dept-eng',
        assistantIds: ['ecc-coder-1'],
      });

      expect(res2.success).toBe(true);
      expect(res2.assignedCount).toBe(1);
      // Should reuse existing member, not create duplicate
      const { getOrgStoreSnapshot } = await import('@/renderer/pages/organization/store/useOrgStore');
      const snap = getOrgStoreSnapshot();
      const eccMembers = snap.members?.filter((m) => m.linkedAssistantId === 'ecc-coder-1') || [];
      expect(eccMembers.length).toBe(1);
    });

    it('respects department_head scope: cannot assign in another department', async () => {
      const { ipcBridge } = await import('@/common');
      const { getOrgStoreSnapshot } = await import('@/renderer/pages/organization/store/useOrgStore');
      vi.spyOn(ipcBridge.assistants.list, 'invoke').mockResolvedValue([
        {
          id: 'ecc-coder-1',
          name: 'Coder One (ECC)',
          enabled: true,
          team_selectable: true,
          models: ['claude-3-7-sonnet'],
          enabled_skills: [],
          custom_skill_names: [],
          agent: { type: 'aionrs' },
        },
      ]);

      // Create another department
      const deptMarketing = await executeOrgToolInStore('create_department', {
        name: 'Marketing',
        folder: '/company/master/marketing',
      });
      expect(deptMarketing.id).toBeDefined();

      // Get the actual department ID
      const snap = getOrgStoreSnapshot();
      const marketingDept = snap.hierarchy.departments.find((d) => d.name === 'Marketing');
      expect(marketingDept).toBeDefined();
      const marketingDeptId = marketingDept!.id;

      // Mock meta with department_head role in Engineering trying to assign in Marketing
      vi.spyOn(ipcBridge.org, 'sendToolResponse').mockImplementation(() => {});

      const res = await executeOrgToolInStore(
        'assign_existing_assistants',
        {
          departmentId: marketingDeptId,
          assistantIds: ['ecc-coder-1'],
        },
        { role: 'department_head', deptId: 'dept-eng' }
      );

      expect(res.success).toBe(false);
      expect(res.error).toContain('Access denied');
    });
  });

  describe('department_head concurrent create_project and deduplication', () => {
    it('preserves all projects when department_head calls create_project concurrently in parallel', async () => {
      const dept = await executeOrgToolInStore('create_department', {
        name: 'Apps',
        folder: '/company/master/apps',
      });

      const folders = ['alpha', 'beta', 'gamma', 'delta'];
      const results = await Promise.all(
        folders.map((name) =>
          executeOrgToolInStore(
            'create_project',
            {
              departmentId: dept.id,
              name,
              folder: `/company/master/apps/${name}`,
              goal: `Manage ${name}`,
            },
            { role: 'department_head', deptId: dept.id, deptWorkspacePath: '/company/master/apps' }
          )
        )
      );

      expect(results.every((r) => r.created === true)).toBe(true);

      const snapshot = getOrgStoreSnapshot();
      expect(snapshot.projects).toHaveLength(4);
      expect(snapshot.projects.map((p) => p.name)).toEqual(folders);
      const updatedDept = snapshot.hierarchy.departments.find((d) => d.id === dept.id);
      expect(updatedDept?.linkedProjects).toHaveLength(4);
    });

    it('deduplicates create_project when the same folder or project name already exists in the department', async () => {
      const dept = await executeOrgToolInStore('create_department', {
        name: 'Apps',
        folder: '/company/master/apps',
      });

      const first = await executeOrgToolInStore(
        'create_project',
        {
          departmentId: dept.id,
          name: 'Mobile App',
          folder: '/company/master/apps/mobile-app',
        },
        { role: 'department_head', deptId: dept.id }
      );
      expect(first.created).toBe(true);

      const second = await executeOrgToolInStore(
        'create_project',
        {
          departmentId: dept.id,
          name: 'Mobile App',
          folder: '/company/master/apps/mobile-app/',
        },
        { role: 'department_head', deptId: dept.id }
      );
      expect(second.created).toBe(false);
      expect(second.alreadyExists).toBe(true);
      expect(second.id).toBe(first.id);

      const snapshot = getOrgStoreSnapshot();
      expect(snapshot.projects).toHaveLength(1);
    });
  });

  describe('GitHub knowledge targets, hire_member/update_member knowledge, and assistant creation', () => {
    it('resolve_knowledge_targets resolves member by name within department and rejects missing or cross-dept members', async () => {
      const deptA = await executeOrgToolInStore('create_department', {
        name: 'Dept A',
        folder: '/company/master/dept-a',
      });
      const deptB = await executeOrgToolInStore('create_department', {
        name: 'Dept B',
        folder: '/company/master/dept-b',
      });

      const hiredA = await executeOrgToolInStore(
        'hire_member',
        { name: 'Alice', role: 'engineer', departmentId: deptA.id },
        { role: 'department_head', deptId: deptA.id }
      );
      const hiredB = await executeOrgToolInStore(
        'hire_member',
        { name: 'Bob', role: 'designer', departmentId: deptB.id },
        { role: 'department_head', deptId: deptB.id }
      );

      const resolved = await executeOrgToolInStore(
        'resolve_knowledge_targets',
        { memberId: 'alice' },
        { role: 'department_head', deptId: deptA.id }
      );
      expect(resolved.members).toEqual([{ id: hiredA.id, name: 'Alice', memberKey: `org:${hiredA.id}` }]);

      const crossDept = await executeOrgToolInStore(
        'resolve_knowledge_targets',
        { memberId: hiredB.id },
        { role: 'department_head', deptId: deptA.id }
      );
      expect(crossDept.success).toBe(false);
      expect(crossDept.error).toContain('Access denied');

      const missing = await executeOrgToolInStore(
        'resolve_knowledge_targets',
        { memberId: 'UnknownPerson' },
        { role: 'department_head', deptId: deptA.id }
      );
      expect(missing.success).toBe(false);
      expect(missing.error).toContain('not found');
    });

    it('hire_member and update_member trust and attach knowledgeRepoIds to org:<memberId>', async () => {
      const { ipcBridge } = await import('@/common');
      const setTrustSpy = vi.spyOn(ipcBridge.knowledgeRepo, 'setTrust').mockResolvedValue({} as any);
      const getAssignSpy = vi.spyOn(ipcBridge.knowledgeRepo, 'getAssignment').mockResolvedValue(undefined as any);
      const setAssignSpy = vi.spyOn(ipcBridge.knowledgeRepo, 'setAssignment').mockResolvedValue(undefined as any);

      const dept = await executeOrgToolInStore('create_department', {
        name: 'Media',
        folder: '/company/master/media',
      });
      const team = await executeOrgToolInStore(
        'create_team',
        { departmentId: dept.id, name: 'Repo Team' },
        { role: 'department_head', deptId: dept.id }
      );

      const hired = await executeOrgToolInStore(
        'hire_member',
        {
          name: 'Video Specialist',
          role: 'specialist',
          departmentId: dept.id,
          teamId: team.id,
          skills: ['ffmpeg'],
          knowledgeRepoIds: ['k_repo_1'],
        },
        { role: 'department_head', deptId: dept.id }
      );
      expect(hired.knowledgeRepoIds).toEqual(['k_repo_1']);
      expect(setTrustSpy).toHaveBeenCalledWith({ id: 'k_repo_1', trustStatus: 'trusted' });
      expect(setAssignSpy).toHaveBeenCalledWith({
        memberKey: `org:${hired.id}`,
        assignment: { repoIds: ['k_repo_1'], whenToUseHint: undefined },
      });

      getAssignSpy.mockResolvedValueOnce({ repoIds: ['k_repo_1'] });
      const updated = await executeOrgToolInStore(
        'update_member',
        { memberId: hired.id, addKnowledgeRepoIds: ['k_repo_2'] },
        { role: 'department_head', deptId: dept.id }
      );
      expect(updated.knowledgeRepoIds).toEqual(['k_repo_1', 'k_repo_2']);
    });

    it('create_assistant creates catalog assistant, writes rules, registers team member, and attaches knowledge', async () => {
      const { ipcBridge } = await import('@/common');
      vi.spyOn(ipcBridge.assistants.create, 'invoke').mockResolvedValue({
        id: 'ast-new-1',
        name: 'Repo Architect',
        description: 'Builds apps using repo playbook',
        enabled_skills: ['arch-skill'],
        custom_skill_names: ['arch-skill'],
        models: ['gemini-2.5-pro'],
        agent: { type: 'aionrs' },
      } as any);
      const writeRuleSpy = vi.spyOn(ipcBridge.fs.writeAssistantRule, 'invoke').mockResolvedValue(true);
      vi.spyOn(ipcBridge.knowledgeRepo, 'setTrust').mockResolvedValue({} as any);
      vi.spyOn(ipcBridge.knowledgeRepo, 'getAssignment').mockResolvedValue(undefined as any);
      const setAssignSpy = vi.spyOn(ipcBridge.knowledgeRepo, 'setAssignment').mockResolvedValue(undefined as any);

      const dept = await executeOrgToolInStore('create_department', {
        name: 'Engineering',
        folder: '/company/master/eng',
      });
      const team = await executeOrgToolInStore(
        'create_team',
        { departmentId: dept.id, name: 'GitHub Repo Squad' },
        { role: 'department_head', deptId: dept.id }
      );

      const res = await executeOrgToolInStore(
        'create_assistant',
        {
          name: 'Repo Architect',
          description: 'Builds apps using repo playbook',
          systemPrompt: 'Follow AGENTS.md strictly.',
          skills: ['arch-skill'],
          departmentId: dept.id,
          teamId: team.id,
          knowledgeRepoIds: ['k_repo_99'],
        },
        { role: 'department_head', deptId: dept.id }
      );

      expect(res.success).toBe(true);
      expect(res.assistant.id).toBe('ast-new-1');
      expect(res.memberId).toBeTruthy();
      expect(writeRuleSpy).toHaveBeenCalledWith({
        assistant_id: 'ast-new-1',
        content: 'Follow AGENTS.md strictly.',
      });
      expect(setAssignSpy).toHaveBeenCalledWith({
        memberKey: `org:${res.memberId}`,
        assignment: { repoIds: ['k_repo_99'], whenToUseHint: undefined },
      });
    });
  });
});
