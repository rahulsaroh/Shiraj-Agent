/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  OrgHierarchy,
  OrgProject,
  OrgConversation,
  OrgCronJob,
  OrgAgentMember,
  OrgDepartmentNode,
  OrgTeamNode,
} from '@/types/organization';

export const CANONICAL_SHARED_AGENTS: Record<string, { name: string; role: string }> = {
  'canonical-visual-designer': { name: 'Visual Designer', role: 'specialist' },
  'canonical-finance-mgr': { name: 'Finance Manager', role: 'specialist' },
  'canonical-physical-coach': { name: 'High Performance Physical Coach', role: 'specialist' },
  'canonical-auto-script-eng': { name: 'Automation Scripting Engineer', role: 'specialist' },
  'canonical-uiux-specialist': { name: 'UI/UX Specialist', role: 'specialist' },
};

export function createDefaultOrgHierarchy(): OrgHierarchy {
  const now = Date.now();

  const rootCeo: OrgHierarchy['rootCeo'] = {
    id: 'root-ceo',
    name: 'Global Executive HQ',
    parentId: null,
    workspacePath: null,
    ceoAgent: {
      id: 'agent-root-ceo',
      canonicalAgentId: 'canonical-root-ceo',
      name: 'Global Organization CEO',
      title: 'Chief Executive Officer',
      role: 'ceo',
      icon: 'crown',
      assistant_backend: 'aionrs',
      assignedTeamIds: [],
      lastActiveAt: now,
      status: 'idle',
      workspacePath: null,
      model: undefined,
    },
    chiefOfStaffAgent: {
      id: 'agent-cos-hr',
      canonicalAgentId: 'canonical-cos-hr',
      name: 'Chief HR & Operations Officer',
      title: 'Chief of Staff / VP People',
      role: 'chief_of_staff',
      icon: 'peoples',
      assistant_backend: 'aionrs',
      assignedTeamIds: [],
      lastActiveAt: now,
      status: 'idle',
    },
    lastActiveAt: now,
    status: 'idle',
  };

  return {
    rootCeo,
    departments: [],
    lastUpdated: now,
  };
}

export function createDefaultOrgProjects(): OrgProject[] {
  return [];
}

export function createDefaultOrgConversations(): OrgConversation[] {
  return [];
}

export function createDefaultOrgCronJobs(): OrgCronJob[] {
  return [];
}

export function createDefaultOrgMembers(): OrgAgentMember[] {
  const now = Date.now();
  return [
    {
      id: 'member-fullstack-coder',
      canonicalAgentId: 'canonical-fullstack-coder',
      name: 'Senior Fullstack Coder',
      role: 'specialist',
      title: 'Senior Software Engineer',
      assignedTeamIds: [],
      lastActiveAt: now,
      status: 'idle',
      skills: ['typescript', 'react', 'node', 'python', 'api'],
      systemPrompt:
        'You are a senior fullstack engineer skilled in building reliable web applications and microservices.',
    },
    {
      id: 'member-uiux-designer',
      canonicalAgentId: 'canonical-uiux-designer',
      name: 'UI/UX Designer',
      role: 'specialist',
      title: 'Product Designer',
      assignedTeamIds: [],
      lastActiveAt: now,
      status: 'idle',
      skills: ['ui', 'ux', 'css', 'design-systems', 'figma'],
      systemPrompt: 'You are a product designer focused on creating intuitive, accessible, and delightful interfaces.',
    },
    {
      id: 'member-tech-editor',
      canonicalAgentId: 'canonical-tech-editor',
      name: 'Technical Editor',
      role: 'specialist',
      title: 'Technical Writer & Content Editor',
      assignedTeamIds: [],
      lastActiveAt: now,
      status: 'idle',
      skills: ['copywriting', 'documentation', 'editing', 'content'],
      systemPrompt: 'You are a technical editor ensuring crisp, clear, and high-impact documentation and copy.',
    },
    {
      id: 'member-qa-engineer',
      canonicalAgentId: 'canonical-qa-engineer',
      name: 'QA & Test Engineer',
      role: 'specialist',
      title: 'Quality Assurance Specialist',
      assignedTeamIds: [],
      lastActiveAt: now,
      status: 'idle',
      skills: ['testing', 'vitest', 'playwright', 'automation', 'qa'],
      systemPrompt: 'You are a QA automation engineer verifying edge cases, integration tests, and regressions.',
    },
    {
      id: 'member-devops-specialist',
      canonicalAgentId: 'canonical-devops-specialist',
      name: 'DevOps Specialist',
      role: 'specialist',
      title: 'DevOps & Infrastructure Engineer',
      assignedTeamIds: [],
      lastActiveAt: now,
      status: 'idle',
      skills: ['docker', 'ci-cd', 'cloud', 'scripts', 'monitoring'],
      systemPrompt: 'You are a DevOps engineer specialized in CI/CD pipelines, containerization, and system stability.',
    },
  ];
}

export interface OrgTemplateRole {
  name: string;
  role: string;
  title: string;
  skills: string[];
}

export interface OrgTemplateDepartment {
  name: string;
  description: string;
  teamName: string;
  roles: OrgTemplateRole[];
}

export interface OrgTemplate {
  id: string;
  name: string;
  description: string;
  departments: OrgTemplateDepartment[];
}

export const ORG_TEMPLATES: OrgTemplate[] = [
  {
    id: 'youtube-channel-factory',
    name: 'YouTube Channel Factory',
    description: 'Strategy, production, and growth roles for running a YouTube channel end to end.',
    departments: [
      {
        name: 'Content Strategy',
        description: 'Channel positioning, topics, and scripts.',
        teamName: 'Content Team',
        roles: [
          {
            name: 'Channel Strategist',
            role: 'specialist',
            title: 'Channel Strategist',
            skills: ['seo', 'analytics', 'trend-research'],
          },
          {
            name: 'Script Writer',
            role: 'specialist',
            title: 'Script Writer',
            skills: ['scriptwriting', 'storytelling', 'research'],
          },
        ],
      },
      {
        name: 'Production',
        description: 'Editing, thumbnails, and publish-ready videos.',
        teamName: 'Production Team',
        roles: [
          {
            name: 'Video Editor',
            role: 'specialist',
            title: 'Video Editor',
            skills: ['video-editing', 'premiere', 'sound-design'],
          },
          {
            name: 'Thumbnail Designer',
            role: 'specialist',
            title: 'Thumbnail Designer',
            skills: ['thumbnail-design', 'photoshop', 'composition'],
          },
        ],
      },
      {
        name: 'Growth & Publishing',
        description: 'Scheduling, metadata, and audience growth.',
        teamName: 'Growth Team',
        roles: [
          {
            name: 'Publishing Specialist',
            role: 'specialist',
            title: 'Publishing Specialist',
            skills: ['scheduling', 'metadata', 'chapters'],
          },
          {
            name: 'Audience Analyst',
            role: 'specialist',
            title: 'Audience Analyst',
            skills: ['analytics', 'audience-research', 'reporting'],
          },
        ],
      },
    ],
  },
  {
    id: 'app-builder-studio',
    name: 'App Builder Studio',
    description: 'Engineering, design, and release roles for building and shipping apps.',
    departments: [
      {
        name: 'Engineering',
        description: 'Mobile and backend app development.',
        teamName: 'Core Team',
        roles: [
          {
            name: 'Flutter Developer',
            role: 'specialist',
            title: 'Flutter Developer',
            skills: ['flutter', 'dart', 'mobile'],
          },
          {
            name: 'Backend Engineer',
            role: 'specialist',
            title: 'Backend Engineer',
            skills: ['apis', 'databases', 'auth'],
          },
        ],
      },
      {
        name: 'Product Design',
        description: 'UX, UI, and brand design for apps.',
        teamName: 'Design Team',
        roles: [
          {
            name: 'UI/UX Designer',
            role: 'specialist',
            title: 'UI/UX Designer',
            skills: ['figma', 'design-systems', 'prototyping'],
          },
          { name: 'Brand Designer', role: 'specialist', title: 'Brand Designer', skills: ['branding', 'illustration'] },
        ],
      },
      {
        name: 'Quality & Release',
        description: 'Testing, CI, and store release.',
        teamName: 'Release Team',
        roles: [
          { name: 'QA Engineer', role: 'specialist', title: 'QA Engineer', skills: ['testing', 'playwright', 'ci'] },
          {
            name: 'DevOps Engineer',
            role: 'specialist',
            title: 'DevOps Engineer',
            skills: ['ci-cd', 'release', 'monitoring'],
          },
        ],
      },
    ],
  },
  {
    id: 'digital-product-studio',
    name: 'Digital Product Studio',
    description: 'Product, creation, and sales roles for digital products like ebooks and courses.',
    departments: [
      {
        name: 'Product',
        description: 'Product definition, research, and pricing.',
        teamName: 'Product Team',
        roles: [
          {
            name: 'Product Manager',
            role: 'specialist',
            title: 'Product Manager',
            skills: ['roadmap', 'user-research', 'pricing'],
          },
          {
            name: 'Market Researcher',
            role: 'specialist',
            title: 'Market Researcher',
            skills: ['research', 'competitors', 'surveys'],
          },
        ],
      },
      {
        name: 'Creation',
        description: 'Writing and producing the digital product.',
        teamName: 'Creation Team',
        roles: [
          {
            name: 'Ebook Author',
            role: 'specialist',
            title: 'Ebook Author',
            skills: ['writing', 'editing', 'publishing'],
          },
          {
            name: 'Course Designer',
            role: 'specialist',
            title: 'Course Designer',
            skills: ['curriculum', 'video', 'assessments'],
          },
        ],
      },
      {
        name: 'Sales & Funnels',
        description: 'Offers, funnels, and storefront sales.',
        teamName: 'Sales Team',
        roles: [
          {
            name: 'Funnel Marketer',
            role: 'specialist',
            title: 'Funnel Marketer',
            skills: ['copywriting', 'funnels', 'email'],
          },
          {
            name: 'Store Manager',
            role: 'specialist',
            title: 'Store Manager',
            skills: ['storefront', 'checkout', 'analytics'],
          },
        ],
      },
    ],
  },
  {
    id: 'social-media-desk',
    name: 'Social Media Desk',
    description: 'Content, visuals, and community roles for social media channels.',
    departments: [
      {
        name: 'Content',
        description: 'Posts, hooks, and content planning.',
        teamName: 'Content Team',
        roles: [
          {
            name: 'Social Writer',
            role: 'specialist',
            title: 'Social Writer',
            skills: ['copywriting', 'hooks', 'trends'],
          },
          {
            name: 'Content Planner',
            role: 'specialist',
            title: 'Content Planner',
            skills: ['calendars', 'planning', 'repurposing'],
          },
        ],
      },
      {
        name: 'Visuals',
        description: 'Graphics and short-form video.',
        teamName: 'Visual Team',
        roles: [
          {
            name: 'Graphic Designer',
            role: 'specialist',
            title: 'Graphic Designer',
            skills: ['graphic-design', 'brand', 'templates'],
          },
          {
            name: 'Short-Form Video Editor',
            role: 'specialist',
            title: 'Short-Form Video Editor',
            skills: ['short-video', 'captions', 'editing'],
          },
        ],
      },
      {
        name: 'Community',
        description: 'Engagement, moderation, and social analytics.',
        teamName: 'Community Team',
        roles: [
          {
            name: 'Community Manager',
            role: 'specialist',
            title: 'Community Manager',
            skills: ['community', 'moderation', 'engagement'],
          },
          {
            name: 'Social Analyst',
            role: 'specialist',
            title: 'Social Analyst',
            skills: ['analytics', 'reporting', 'insights'],
          },
        ],
      },
    ],
  },
  {
    id: 'personal-life-coaches',
    name: 'Personal Life Coaches',
    description: 'Health, mind, and career coaching roles for personal goals.',
    departments: [
      {
        name: 'Health & Fitness',
        description: 'Fitness, nutrition, sleep, and recovery coaching.',
        teamName: 'Health Team',
        roles: [
          {
            name: 'Physical Coach',
            role: 'specialist',
            title: 'Physical Coach',
            skills: ['fitness', 'nutrition', 'routines'],
          },
          { name: 'Sleep Coach', role: 'specialist', title: 'Sleep Coach', skills: ['sleep', 'recovery', 'habits'] },
        ],
      },
      {
        name: 'Mind & Focus',
        description: 'Mindset, focus, and stress coaching.',
        teamName: 'Mind Team',
        roles: [
          { name: 'Mindset Coach', role: 'specialist', title: 'Mindset Coach', skills: ['mindset', 'habits', 'focus'] },
          {
            name: 'Stress Coach',
            role: 'specialist',
            title: 'Stress Coach',
            skills: ['stress', 'mindfulness', 'recovery'],
          },
        ],
      },
      {
        name: 'Career & Life',
        description: 'Career growth and life organization coaching.',
        teamName: 'Life Team',
        roles: [
          {
            name: 'Career Coach',
            role: 'specialist',
            title: 'Career Coach',
            skills: ['career', 'productivity', 'goals'],
          },
          {
            name: 'Life Organizer',
            role: 'specialist',
            title: 'Life Organizer',
            skills: ['planning', 'organization', 'routines'],
          },
        ],
      },
    ],
  },
];

export interface OrgTemplateApplyResult {
  hierarchy: OrgHierarchy;
  members: OrgAgentMember[];
  createdDepartments: string[];
  skippedDepartments: string[];
  createdMembers: string[];
  skippedMembers: string[];
}

function templateSlug(value: string): string {
  return (
    value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'item'
  );
}

function joinTemplatePath(base: string, segment: string): string {
  const cleanBase = base.replace(/[/\\]+$/, '');
  const separator = cleanBase.includes('\\') || /^[a-zA-Z]:/.test(cleanBase) ? '\\' : '/';
  return `${cleanBase}${separator}${segment}`;
}

/**
 * Applies an organization template idempotently to a snapshot.
 *
 * Departments, teams, and members that already exist (matched by name,
 * case-insensitive) are reused as-is: their folders, skills, prompts, and
 * other user edits are never overwritten. Only missing items are created.
 * The input snapshot is not mutated.
 */
export function applyOrgTemplate(input: {
  hierarchy: OrgHierarchy;
  members?: OrgAgentMember[];
  templateId: string;
  masterRoot?: string | null;
  now?: number;
}): OrgTemplateApplyResult {
  const template = ORG_TEMPLATES.find((entry) => entry.id === input.templateId);
  if (!template) {
    throw new Error(`Unknown organization template "${input.templateId}".`);
  }

  const now = input.now ?? Date.now();
  const hierarchy: OrgHierarchy = JSON.parse(JSON.stringify(input.hierarchy)) as OrgHierarchy;
  const members: OrgAgentMember[] = JSON.parse(JSON.stringify(input.members ?? [])) as OrgAgentMember[];
  const createdDepartments: string[] = [];
  const skippedDepartments: string[] = [];
  const createdMembers: string[] = [];
  const skippedMembers: string[] = [];
  const masterRoot = (input.masterRoot ?? hierarchy.rootCeo.workspacePath ?? '').trim();

  for (const deptTemplate of template.departments) {
    const existingDept = hierarchy.departments.find(
      (dept) => dept.name.trim().toLowerCase() === deptTemplate.name.trim().toLowerCase()
    );
    let department: OrgDepartmentNode;
    if (existingDept) {
      department = existingDept;
      skippedDepartments.push(department.name);
    } else {
      const deptId = `dept-template-${templateSlug(template.id)}-${templateSlug(deptTemplate.name)}`;
      const deptPath = masterRoot
        ? joinTemplatePath(joinTemplatePath(masterRoot, 'departments'), templateSlug(deptTemplate.name))
        : undefined;
      department = {
        id: deptId,
        name: deptTemplate.name,
        description: deptTemplate.description,
        parentDepartmentId: 'root-ceo',
        workspacePath: deptPath,
        departmentCeoAgent: {
          id: `agent-${deptId}`,
          canonicalAgentId: `canonical-${deptId}`,
          name: `${deptTemplate.name} Head`,
          title: 'Department CEO',
          role: 'department_head',
          assignedTeamIds: [],
          lastActiveAt: now,
          status: 'idle',
          assistant_backend: 'aionrs',
          workspacePath: deptPath,
        },
        teams: [],
        linkedProjects: [],
        lastActiveAt: now,
        status: 'idle',
        createdAt: now,
        updatedAt: now,
      };
      hierarchy.departments.push(department);
      createdDepartments.push(department.name);
    }

    let team = department.teams.find(
      (entry) => entry.name.trim().toLowerCase() === deptTemplate.teamName.trim().toLowerCase()
    );
    if (!team) {
      const teamId = `team-template-${templateSlug(template.id)}-${templateSlug(deptTemplate.name)}-${templateSlug(deptTemplate.teamName)}`;
      const teamPath = department.workspacePath
        ? joinTemplatePath(department.workspacePath, templateSlug(deptTemplate.teamName))
        : undefined;
      team = {
        id: teamId,
        departmentId: department.id,
        name: deptTemplate.teamName,
        description: deptTemplate.description,
        workspacePath: teamPath,
        lastActiveAt: now,
        status: 'idle',
        teamLeadAgent: {
          id: `lead-${teamId}`,
          canonicalAgentId: `canonical-lead-${teamId}`,
          name: `${deptTemplate.teamName} Lead`,
          title: 'Team CEO / Manager',
          role: 'team_lead',
          assignedTeamIds: [teamId],
          lastActiveAt: now,
          status: 'idle',
          assistant_backend: 'aionrs',
          workspacePath: teamPath,
        },
        specialistMembers: [],
      } satisfies OrgTeamNode;
      department.teams.push(team);
    }

    for (const role of deptTemplate.roles) {
      const existingMember = members.find(
        (member) =>
          member.name.trim().toLowerCase() === role.name.trim().toLowerCase() &&
          member.role.trim().toLowerCase() === role.role.trim().toLowerCase()
      );
      let member: OrgAgentMember;
      if (existingMember) {
        member = existingMember;
        skippedMembers.push(member.name);
        if (!member.assignedTeamIds.includes(team.id)) {
          member.assignedTeamIds = [...member.assignedTeamIds, team.id];
        }
      } else {
        const memberId = `member-template-${templateSlug(template.id)}-${templateSlug(role.name)}`;
        member = {
          id: memberId,
          canonicalAgentId: `canonical-${memberId}`,
          name: role.name,
          role: role.role,
          title: role.title,
          skills: [...role.skills],
          systemPrompt: `You are ${role.name}, a ${role.title} in the ${department.name} department. Recommended skills: ${role.skills.join(', ')}.`,
          assignedTeamIds: [team.id],
          departmentId: department.id,
          lastActiveAt: now,
          status: 'idle',
        };
        members.push(member);
        createdMembers.push(member.name);
      }

      if (!team.specialistMembers.some((entry) => entry.id === member.id)) {
        team.specialistMembers.push({ ...member, assignedTeamIds: [team.id] });
      }
    }
  }

  hierarchy.lastUpdated = now;
  return { hierarchy, members, createdDepartments, skippedDepartments, createdMembers, skippedMembers };
}
