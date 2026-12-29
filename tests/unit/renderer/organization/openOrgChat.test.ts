/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { beforeEach, describe, expect, it } from 'vitest';
import type { OrgConversation, OrgHierarchy, OrgProject } from '@/types/organization';
import { isRootCeoConversation, resolveOrgChatTarget } from '@/renderer/pages/organization/utils/openOrgChat';
import { reconcileConversationsWithProjects } from '@/renderer/pages/organization/utils/orgMigration';
import { removeProjectMemberSource } from '@/renderer/pages/organization/utils/orgCoherence';

const t = (key: string, opts?: Record<string, unknown>) => (opts?.defaultValue as string) || key;

const makeHierarchy = (): OrgHierarchy => ({
  rootCeo: {
    id: 'root-ceo',
    name: 'Root',
    parentId: null,
    status: 'idle',
    lastActiveAt: 1,
    workspacePath: '/root',
    ceoAgent: {
      id: 'agent-root-ceo',
      canonicalAgentId: 'canonical-root-ceo',
      name: 'CEO',
      title: 'CEO',
      role: 'ceo',
      assignedTeamIds: [],
      status: 'idle',
      lastActiveAt: 1,
      workspacePath: '/root',
    },
  },
  departments: [
    {
      id: 'dept-1',
      name: 'Engineering',
      parentDepartmentId: 'root-ceo',
      workspacePath: '/dept-eng',
      status: 'idle',
      lastActiveAt: 1,
      linkedProjects: [],
      departmentCeoAgent: {
        id: 'agent-dept-head',
        canonicalAgentId: 'canon-dept-head',
        name: 'Dept Head',
        title: 'Department Head',
        role: 'department_head',
        assignedTeamIds: [],
        status: 'idle',
        lastActiveAt: 1,
      },
      pmAgent: {
        id: 'agent-pm',
        canonicalAgentId: 'canon-pm',
        name: 'PM',
        title: 'PM',
        role: 'project_manager',
        assignedTeamIds: [],
        status: 'idle',
        lastActiveAt: 1,
      },
      teams: [
        {
          id: 'team-1',
          departmentId: 'dept-1',
          name: 'Core Team',
          status: 'idle',
          lastActiveAt: 1,
          workspacePath: '/team-core',
          teamLeadAgent: {
            id: 'agent-lead',
            canonicalAgentId: 'canon-lead',
            name: 'Lead',
            title: 'Team Lead',
            role: 'team_lead',
            assignedTeamIds: ['team-1'],
            status: 'idle',
            lastActiveAt: 1,
          },
          specialistMembers: [
            {
              id: 'agent-member',
              canonicalAgentId: 'canon-member',
              name: 'Member',
              title: 'Dev',
              role: 'specialist',
              assignedTeamIds: ['team-1'],
              status: 'idle',
              lastActiveAt: 1,
            },
          ],
        },
      ],
    },
  ],
  lastUpdated: 1,
});

const makeProject = (overrides: Partial<OrgProject> = {}): OrgProject => ({
  id: 'proj-1',
  name: 'Project One',
  departmentId: 'dept-1',
  teamIds: ['team-1'],
  status: 'active',
  workspacePath: '/proj-one',
  path: '/proj-one',
  ...overrides,
});

describe('resolveOrgChatTarget', () => {
  let hierarchy: OrgHierarchy;
  let projects: OrgProject[];
  let conversations: OrgConversation[];

  beforeEach(() => {
    hierarchy = makeHierarchy();
    projects = [makeProject()];
    conversations = [];
  });

  it('creates then reuses CEO thread and keeps different target threads separate', () => {
    const r1 = resolveOrgChatTarget(
      { type: 'ceo', id: 'root-ceo' },
      hierarchy,
      projects,
      conversations,
      'organization',
      t
    );
    expect('error' in r1).toBe(false);
    if ('error' in r1) throw new Error(r1.error);
    expect(r1.conversation.type).toBe('ceo_directive');
    expect(r1.workspacePath).toBe('/root');

    conversations = [r1.conversation];
    const r2 = resolveOrgChatTarget(
      { type: 'ceo', id: 'root-ceo' },
      hierarchy,
      projects,
      conversations,
      'organization',
      t
    );
    expect('error' in r2).toBe(false);
    if ('error' in r2) throw new Error(r2.error);
    expect(r2.conversation.id).toBe(r1.conversation.id);

    const dept = resolveOrgChatTarget(
      { type: 'department_head', id: 'dept-1' },
      hierarchy,
      projects,
      conversations,
      'organization',
      t
    );
    expect('error' in dept).toBe(false);
    if ('error' in dept) throw new Error(dept.error);
    expect(dept.conversation.id).not.toBe(r1.conversation.id);
  });

  it('creates then reuses department head thread and uses department workspace', () => {
    const r1 = resolveOrgChatTarget(
      { type: 'department_head', id: 'dept-1' },
      hierarchy,
      projects,
      conversations,
      'organization',
      t
    );
    expect('error' in r1).toBe(false);
    if ('error' in r1) throw new Error(r1.error);
    expect(r1.conversation.departmentId).toBe('dept-1');
    expect(r1.conversation.projectId).toBeUndefined();
    expect(r1.workspacePath).toBe('/dept-eng');

    conversations = [r1.conversation];
    const r2 = resolveOrgChatTarget(
      { type: 'department_head', id: 'dept-1' },
      hierarchy,
      projects,
      conversations,
      'organization',
      t
    );
    expect('error' in r2).toBe(false);
    if ('error' in r2) throw new Error(r2.error);
    expect(r2.conversation.id).toBe(r1.conversation.id);
  });

  it.each([
    { type: 'ceo', id: 'root-ceo' },
    { type: 'department_head', id: 'dept-1' },
    { type: 'project_head', id: 'proj-1' },
    { type: 'member', id: 'agent-member' },
  ] as const)('copies only the runtime into a fresh $type chat', (target) => {
    const first = resolveOrgChatTarget(target, hierarchy, projects, [], 'organization', t);
    if ('error' in first) throw new Error(first.error);
    const runtime = {
      assistantId: 'codex',
      assistantModel: { modelId: 'codex-model' },
      assistantThoughtLevel: 'medium',
    };
    const previous = {
      ...first.conversation,
      ...runtime,
      backendConversationId: 'old-session',
      messages: [{ id: 'old', role: 'user' as const, sender: 'User', content: 'old', timestamp: 1 }],
    };
    const next = resolveOrgChatTarget(
      { ...target, createNew: true },
      hierarchy,
      projects,
      [previous, { ...previous, mode: 'workplace', timestamp: previous.timestamp + 1, assistantId: 'other' }],
      'organization',
      t
    );
    if ('error' in next) throw new Error(next.error);
    expect(next.conversation).toMatchObject({ ...runtime, messages: [] });
    expect(next.conversation.backendConversationId).toBeUndefined();
  });

  it('applies permanentCli from Root CEO and members even with no prior conversation or stale thread', () => {
    hierarchy.rootCeo.ceoAgent.permanentCli = {
      assistantId: 'antigravity',
      backend: 'antigravity',
      model: 'gemini-neon',
      modelName: 'Gemini Neon',
      thoughtLevel: 'high',
    };
    hierarchy.departments[0].teams[0].specialistMembers[0].permanentCli = {
      assistantId: 'claude-cli',
      backend: 'claude',
      model: 'claude-opus',
      modelName: 'Claude Opus',
      thoughtLevel: 'medium',
    };

    // Fresh Root CEO chat with no prior conversations (e.g. after restart pruning empty threads)
    const freshCeo = resolveOrgChatTarget(
      { type: 'ceo', id: 'root-ceo', createNew: true },
      hierarchy,
      projects,
      [],
      'organization',
      t
    );
    if ('error' in freshCeo) throw new Error(freshCeo.error);
    expect(freshCeo.conversation.assistantId).toBe('antigravity');
    expect(freshCeo.conversation.assistantModel).toEqual({ modelId: 'gemini-neon', modelName: 'Gemini Neon' });
    expect(freshCeo.conversation.assistantThoughtLevel).toBe('high');

    // Fresh Root CEO chat when the latest conversation was on an older/default CLI
    const staleCeoConv: OrgConversation = {
      id: 'conv-ceo-old',
      title: 'Old chat',
      type: 'ceo_directive',
      sourceNodeId: 'root-ceo',
      targetNodeId: 'root-ceo',
      targetAgentId: hierarchy.rootCeo.ceoAgent.id,
      timestamp: 100,
      messages: [],
      mode: 'organization',
    };
    const nextCeo = resolveOrgChatTarget(
      { type: 'ceo', id: 'root-ceo', createNew: true },
      hierarchy,
      projects,
      [staleCeoConv],
      'organization',
      t
    );
    if ('error' in nextCeo) throw new Error(nextCeo.error);
    expect(nextCeo.conversation.assistantId).toBe('antigravity');
    expect(nextCeo.conversation.assistantModel).toEqual({ modelId: 'gemini-neon', modelName: 'Gemini Neon' });
    expect(nextCeo.conversation.assistantThoughtLevel).toBe('high');

    // Fresh Member direct chat inherits permanentCli
    const freshMember = resolveOrgChatTarget(
      { type: 'member', id: 'agent-member', createNew: true },
      hierarchy,
      projects,
      [],
      'organization',
      t
    );
    if ('error' in freshMember) throw new Error(freshMember.error);
    expect(freshMember.conversation.assistantId).toBe('claude-cli');
    expect(freshMember.conversation.assistantModel).toEqual({ modelId: 'claude-opus', modelName: 'Claude Opus' });
    expect(freshMember.conversation.assistantThoughtLevel).toBe('medium');
  });

  it('creates then reuses project head thread and uses project workspace', () => {
    const r1 = resolveOrgChatTarget(
      { type: 'project_head', id: 'proj-1' },
      hierarchy,
      projects,
      conversations,
      'organization',
      t
    );
    expect('error' in r1).toBe(false);
    if ('error' in r1) throw new Error(r1.error);
    expect(r1.conversation.projectId).toBe('proj-1');
    expect(r1.workspacePath).toBe('/proj-one');

    conversations = [r1.conversation];
    const r2 = resolveOrgChatTarget(
      { type: 'project_head', id: 'proj-1' },
      hierarchy,
      projects,
      conversations,
      'organization',
      t
    );
    expect('error' in r2).toBe(false);
    if ('error' in r2) throw new Error(r2.error);
    expect(r2.conversation.id).toBe(r1.conversation.id);
  });

  it('opens a project-head chat without choosing an existing team', () => {
    projects = [makeProject({ id: 'proj-no-team', teamIds: [] })];
    const r1 = resolveOrgChatTarget(
      { type: 'project_head', id: 'proj-no-team' },
      hierarchy,
      projects,
      conversations,
      'organization',
      t
    );
    expect('error' in r1).toBe(false);
    if ('error' in r1) throw new Error(r1.error);
    expect(r1.mutatedHierarchy).toBeUndefined();
    expect(r1.updatedProject).toBeUndefined();
    expect(r1.conversation.teamId).toBeUndefined();
    expect(r1.agent.role).toBe('project_head');

    // Subsequent calls should reuse the same conversation
    const r2 = resolveOrgChatTarget(
      { type: 'project_head', id: 'proj-no-team' },
      hierarchy,
      projects,
      [r1.conversation],
      'organization',
      t
    );
    expect('error' in r2).toBe(false);
    if ('error' in r2) throw new Error(r2.error);
    expect(r2.conversation.id).toBe(r1.conversation.id);
  });

  it('opens a project-head chat without creating a team', () => {
    // Create a hierarchy with no teams
    const emptyDeptHierarchy = {
      ...hierarchy,
      departments: [
        {
          ...hierarchy.departments[0],
          teams: [],
        },
      ],
    };
    const projectsNoTeam = [makeProject({ id: 'proj-no-team', teamIds: [], departmentId: 'dept-1' })];
    const r1 = resolveOrgChatTarget(
      { type: 'project_head', id: 'proj-no-team' },
      emptyDeptHierarchy,
      projectsNoTeam,
      conversations,
      'organization',
      t
    );
    expect('error' in r1).toBe(false);
    if ('error' in r1) throw new Error(r1.error);
    expect(r1.mutatedHierarchy).toBeUndefined();
    expect(r1.updatedProject).toBeUndefined();
    expect(r1.conversation.teamId).toBeUndefined();
    expect(r1.agent.id).toBe('project-head-proj-no-team');
  });

  it('uses the configured project CLI in a new chat even if the last chat used a different CLI', () => {
    const project = makeProject({ id: 'proj-cli', teamIds: [], leadAssistantId: 'codex-cli' });
    const previous = resolveOrgChatTarget(
      { type: 'project_head', id: project.id },
      hierarchy,
      [project],
      [],
      'organization',
      t
    );
    if ('error' in previous) throw new Error(previous.error);
    const result = resolveOrgChatTarget(
      { type: 'project_head', id: project.id, createNew: true },
      hierarchy,
      [project],
      [{ ...previous.conversation, assistantId: 'kilo-cli', assistantModel: { modelId: 'kilo-model' } }],
      'organization',
      t
    );
    if ('error' in result) throw new Error(result.error);
    expect(result.conversation.assistantId).toBe('codex-cli');
    expect(result.conversation.assistantModel).toBeUndefined();
  });

  it('creates then reuses member thread; uses project folder when opened from project', () => {
    const r1 = resolveOrgChatTarget(
      { type: 'member', id: 'agent-member', projectId: 'proj-1' },
      hierarchy,
      projects,
      conversations,
      'organization',
      t
    );
    expect('error' in r1).toBe(false);
    if ('error' in r1) throw new Error(r1.error);
    expect(r1.conversation.targetAgentId).toBe('agent-member');
    expect(r1.conversation.projectId).toBe('proj-1');
    expect(r1.workspacePath).toBe('/proj-one');

    conversations = [r1.conversation];
    const r2 = resolveOrgChatTarget(
      { type: 'member', id: 'agent-member', projectId: 'proj-1' },
      hierarchy,
      projects,
      conversations,
      'organization',
      t
    );
    expect('error' in r2).toBe(false);
    if ('error' in r2) throw new Error(r2.error);
    expect(r2.conversation.id).toBe(r1.conversation.id);
  });

  it('resolves member from allMembers even when removed from team specialistMembers', () => {
    // Team has empty specialistMembers (e.g. user deleted them from team)
    const hierarchyWithoutSpec: OrgHierarchy = {
      ...hierarchy,
      departments: [
        {
          ...hierarchy.departments[0],
          teams: [
            {
              ...hierarchy.departments[0].teams[0],
              specialistMembers: [],
            },
          ],
        },
      ],
    };

    const deletedFromTeamMember = {
      id: 'agent-member',
      canonicalAgentId: 'canon-member',
      name: 'Member',
      title: 'Dev',
      role: 'specialist',
      assignedTeamIds: [],
      status: 'idle' as const,
      lastActiveAt: 1,
    };

    const res = resolveOrgChatTarget(
      { type: 'member', id: 'agent-member', projectId: 'proj-1' },
      hierarchyWithoutSpec,
      projects,
      [],
      'organization',
      t,
      [deletedFromTeamMember]
    );

    expect('error' in res).toBe(false);
    if ('error' in res) throw new Error(res.error);
    expect(res.conversation.targetAgentId).toBe('agent-member');
    expect(res.conversation.projectId).toBe('proj-1');
    expect(res.workspacePath).toBe('/proj-one');
  });

  it('removes member from project when member was linked via teamId even with legacy memberSources', () => {
    const proj: OrgProject = {
      id: 'proj-wtn',
      name: 'Weekly Tech News',
      departmentId: 'dept-1',
      teamIds: ['team-1'],
      memberIds: ['m-1', 'm-2'],
      status: 'active',
    };

    // When team-1 removes m-1
    const updated = removeProjectMemberSource(proj, 'm-1', 'team-1');
    expect(updated.memberIds).toEqual(['m-2']);
    expect(updated.memberSources?.['m-1']).toBeUndefined();
  });

  it('identifies and recovers misclassified Root CEO conversations', () => {
    const misclassifiedByNode: OrgConversation = {
      id: 'conv-ceo-legacy-1',
      title: 'Directive: Build roadmap',
      type: 'agent_direct',
      sourceNodeId: 'root-ceo',
      targetNodeId: 'root-ceo',
      targetAgentId: 'agent-root-ceo',
      timestamp: 5000,
      summary: 'Build roadmap',
      messages: [
        {
          id: 'm1',
          sender: 'User',
          role: 'user',
          content: 'Build Q3 roadmap',
          timestamp: 5000,
        },
      ],
      mode: 'organization',
    };
    const memberDirect: OrgConversation = {
      id: 'conv-direct-member',
      title: 'Chat with Member',
      type: 'agent_direct',
      sourceNodeId: 'root-ceo',
      targetNodeId: 'agent-member',
      targetAgentId: 'agent-member',
      timestamp: 4000,
      summary: '',
      messages: [],
      mode: 'organization',
    };

    expect(isRootCeoConversation(misclassifiedByNode, 'agent-root-ceo')).toBe(true);
    expect(isRootCeoConversation(memberDirect, 'agent-root-ceo')).toBe(false);

    const resolved = resolveOrgChatTarget(
      { type: 'ceo', id: 'agent-root-ceo' },
      hierarchy,
      projects,
      [memberDirect, misclassifiedByNode],
      'organization',
      t
    );
    expect('error' in resolved).toBe(false);
    if ('error' in resolved) throw new Error(resolved.error);
    expect(resolved.conversation.id).toBe('conv-ceo-legacy-1');
    expect(resolved.conversation.messages).toHaveLength(1);

    const reconciled = reconcileConversationsWithProjects(hierarchy, projects, [misclassifiedByNode, memberDirect]);
    expect(reconciled.conversations[0].type).toBe('ceo_directive');
    expect(reconciled.conversations[0].targetNodeId).toBe('root-ceo');
    expect(reconciled.conversations[1].type).toBe('agent_direct');
  });
});
