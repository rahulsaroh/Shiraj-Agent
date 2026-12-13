/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Phase W3: deterministic dense fixtures for visual QA.
 *
 * `mulberry32`-seeded generators (pure functions, unit-tested) that build the
 * exact `OrgHierarchy` / `OrgProject` / `OrgConversation` shapes consumed by
 * `useOrgStore`, plus the REST seed plan for the backend-backed workplace
 * sidebar (150+ conversations). Injection in the e2e goes through the same
 * seams the app itself uses — `electronAPI.orgSaveData` (org) and the
 * aioncore REST API (workplace conversations) — so fixtures exercise real
 * persistence + rendering paths rather than stubbing stores.
 *
 * Targets (W3 exit criteria): >= 100 departments/teams/projects, 1,393+
 * members, duplicate names, 60+-char names, emoji + non-Latin names, mixed
 * statuses; 150+ conversations across many projects with long titles,
 * pinned items, archived items, unread markers; chat content covering very
 * long messages, code blocks, tables, deep markdown nesting, tool-call
 * blocks, every error-card kind, and interrupted/resumed runs.
 */
import type { OrgAgentMember, OrgConversation, OrgHierarchy, OrgProject } from '@/types/organization';

/** Deterministic PRNG (mulberry32) — same seed → same fixture on every run. */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Seeded pick from a non-empty list. */
function pick<T>(rand: () => number, items: readonly T[]): T {
  return items[Math.floor(rand() * items.length)] ?? items[0]!;
}

const STATUSES = [
  'idle',
  'working',
  'department_standby',
  'queued_next',
  'recently_finished',
  'dormant',
  'error',
] as const;

/** Non-Latin + emoji names exercise truncation, bidi and glyph rendering. */
const NAME_POOL = [
  '田中健太',
  '李小龍',
  '김민준',
  'Fatima Al-Noor ✨',
  'José María García',
  'Анна Соколова',
  '🚀 Priya Nair',
  'محمد رضایی',
  'Łukasz Żółwik',
  'Søren Kierkegaard-Larsen',
  'Aarav Sharma',
  'Zoë Laurent',
  'Renée Dubois',
  'Marco Rossi',
  'Yuki Tanaka-Hayashi',
  'Omar Farouk',
  'Ingrid Johansson',
  'Mateusz Kowalski',
  'Deepak',
  'Smith',
] as const;

const ROLES = ['specialist', 'team_lead', 'hr_coordinator', 'project_manager', 'department_head'] as const;
const TITLES = [
  'Senior Engineer',
  'Staff Product Designer',
  'Data Platform Lead',
  'Growth Marketing Manager',
  'Release Engineer',
  'Support Operations Specialist',
  'ML Infrastructure Engineer',
  'CustomerSuccess Manager',
] as const;

/** 60+-char names: the truncation / wrapping stress case. */
const LONG_NAME = 'Internationalization & Localization Evangelism Working Group Lead';

function baseMember(
  id: string,
  name: string,
  role: string,
  status: (typeof STATUSES)[number],
  now: number
): OrgAgentMember {
  return {
    id,
    canonicalAgentId: `canonical-${id}`,
    name,
    role,
    title: pick(mulberry32(id.length * 7919 + name.length), TITLES),
    icon: 'user',
    assistant_backend: 'aionrs',
    assignedTeamIds: [],
    lastActiveAt: now,
    status,
    skills: ['typescript', 'testing', 'design'],
    systemPrompt: `You are ${name}, a fixture member for visual stress testing.`,
  };
}

export interface DenseOrgFixture {
  hierarchy: OrgHierarchy;
  projects: OrgProject[];
  conversations: OrgConversation[];
  /** Distinct members across departments/teams/projects (the "1,393+ members" count). */
  memberCount: number;
  departmentCount: number;
  teamCount: number;
  projectCount: number;
  /** Conversation seeded with the full content-stress transcript (chat fixture). */
  chatConversationId: string;
  /** Conversation whose last message is an interrupted run (resume affordance). */
  interruptedConversationId: string;
}

const FIXTURE_NOW = 1_700_000_000_000; // fixed clock → byte-stable fixtures

/**
 * Build the dense org fixture.
 *
 * Shape: 34 departments × (2 sub-teams × (lead + 19 specialists)) — department
 * head + PM + 40 specialists per department ≈ 42 members × 34 = 1,428 members,
 * 68 teams, 34 projects. Well above the W3 minimums (≥100 dept/team/project
 * entities combined, 1,393+ members) while keeping the canvas layout tractable.
 * Duplicate names ("Smith" × many) and the 60+-char long name are injected
 * deliberately: every 7th member is a duplicate, member 13 in each department
 * carries the long name.
 */
export function buildDenseOrgFixture(seed = 20261213): DenseOrgFixture {
  const rand = mulberry32(seed);
  const now = FIXTURE_NOW;
  const memberIds = new Set<string>();

  const makeMember = (id: string, name: string, role: string): OrgAgentMember => {
    memberIds.add(id);
    return baseMember(id, name, role, pick(rand, STATUSES), now);
  };
  const memberName = (seq: number): string => {
    if (seq % 13 === 0) return LONG_NAME;
    return seq % 7 === 0 ? 'Smith' : pick(rand, NAME_POOL);
  };

  const projects: OrgProject[] = [];
  const departments = Array.from({ length: 34 }, (_, d) => {
    const deptId = `stress-dept-${d}`;
    const deptName = d % 9 === 0 ? `Duplicate Department ${d % 3}` : pick(rand, NAME_POOL) || `Department ${d}`;
    const teams = Array.from({ length: 2 }, (_, t) => {
      const teamId = `stress-team-${d}-${t}`;
      const lead = makeMember(`stress-lead-${d}-${t}`, memberName(d * 2 + t), 'team_lead');
      const specialists = Array.from({ length: 19 }, (_, s) =>
        makeMember(`stress-spec-${d}-${t}-${s}`, memberName(d * 40 + t * 19 + s), 'specialist')
      );
      return {
        id: teamId,
        departmentId: deptId,
        name: t === 0 ? deptName : `${deptName} 🚀`,
        teamLeadAgent: lead,
        specialistMembers: specialists,
        members: [lead, ...specialists],
        lastActiveAt: now,
        status: pick(rand, STATUSES),
        description: `Stress team ${t} in department ${d} — long description to exercise card text wrapping in the org canvas and sider.`,
      };
    });

    const projectId = `stress-project-${d}`;
    projects.push({
      id: projectId,
      name: `${deptName} Project`,
      departmentId: deptId,
      teamIds: teams.map((team) => team.id),
      memberIds: teams.flatMap((team) => team.members?.map((m) => m.id) ?? []),
      goal: 'Visual stress fixture project',
      status: d % 5 === 0 ? 'dormant' : d % 7 === 0 ? 'done' : 'active',
      mode: 'organization',
    });

    return {
      id: deptId,
      name: deptName,
      parentDepartmentId: null,
      departmentCeoAgent: makeMember(`stress-head-${d}`, memberName(d * 3 + 1), 'department_head'),
      pmAgent: makeMember(`stress-pm-${d}`, memberName(d * 3 + 2), 'project_manager'),
      teams,
      linkedProjects: [{ id: projectId, name: projects[projects.length - 1]!.name }],
      lastActiveAt: now,
      status: pick(rand, STATUSES),
      description: `Stress department ${d}`,
    };
  });

  const ceo = makeMember('stress-ceo', 'Global Organization CEO', 'ceo');
  const chiefOfStaff = makeMember('stress-cos', 'Chief of Staff', 'chief_of_staff');
  const hierarchy: OrgHierarchy = {
    rootCeo: {
      id: 'root-ceo',
      name: 'Global Executive HQ',
      parentId: null,
      ceoAgent: ceo,
      chiefOfStaffAgent: chiefOfStaff,
      lastActiveAt: now,
      status: 'idle',
    },
    departments,
    lastUpdated: now,
  };

  const chatConversation = buildChatContentConversation(now);
  const interruptedConversation = buildInterruptedConversation(now, departments[0]!.id, departments[0]!.teams[0]!.id);
  const conversations: OrgConversation[] = [
    chatConversation,
    interruptedConversation,
    ...Array.from({ length: 6 }, (_, i) => ({
      id: `stress-conv-${i}`,
      title: i % 3 === 0 ? LONG_NAME : `Stress conversation ${i}`,
      projectId: projects[i % projects.length]!.id,
      departmentId: departments[i % departments.length]!.id,
      teamId: departments[i % departments.length]!.teams[0]!.id,
      type: 'team_execution' as const,
      sourceNodeId: 'root-ceo',
      targetNodeId: departments[i % departments.length]!.id,
      timestamp: now - i * 1000,
      messages: [
        {
          id: `stress-conv-${i}-u1`,
          sender: 'You',
          role: 'user',
          content: `Stress prompt ${i}`,
          timestamp: now - i * 1000,
        },
        {
          id: `stress-conv-${i}-a1`,
          sender: 'Root CEO',
          role: 'assistant',
          content: `Reply ${i} — rendered from the dense fixture.`,
          timestamp: now - i * 1000 + 1,
        },
      ],
      mode: 'organization' as const,
      createdAt: now - i * 1000,
      updatedAt: now - i * 1000 + 1,
    })),
  ];

  return {
    hierarchy,
    projects,
    conversations,
    memberCount: memberIds.size,
    departmentCount: departments.length,
    teamCount: departments.reduce((sum, d) => sum + d.teams.length, 0),
    projectCount: projects.length,
    chatConversationId: chatConversation.id,
    interruptedConversationId: interruptedConversation.id,
  };
}

/**
 * Chat content stress transcript: very long message, code block, table,
 * deeply nested markdown, tool-call blocks (via `toolMessages`), and every
 * error-card kind the org chat renders (`Error:` prefix, halted prefix).
 * Rendered through `OrgMessageContent` (ReactMarkdown + remark-gfm).
 */
export function buildChatContentConversation(now: number): OrgConversation {
  const longParagraph = Array.from(
    { length: 40 },
    (_, i) =>
      `Paragraph ${i + 1} of the stress transcript. This sentence is intentionally long so the message bubble wraps across many lines and exercises scroll anchoring, text wrapping inside code-adjacent prose, and the message-appear animation on a tall item.`
  ).join('\n\n');

  const messages = [
    {
      id: 'stress-chat-u1',
      sender: 'You',
      role: 'user',
      content: 'Please render every content stress case in this transcript.',
      timestamp: now,
    },
    {
      id: 'stress-chat-a1',
      sender: 'Root CEO',
      role: 'assistant',
      content: [
        '# Stress heading 1',
        '## Stress heading 2',
        '### Stress heading 3 with a very long title that should wrap inside the message column without overflowing the chat pane at the minimum window.',
        '',
        '#### Heading 4',
        '',
        '- Level 1 bullet',
        '  - Level 2 bullet',
        '    - Level 3 bullet',
        '      - Level 4 bullet with enough text to wrap onto the next line inside the nested list item',
        '',
        '1. Numbered one',
        '2. Numbered two with `inline code` and a [link](https://example.com)',
        '',
        '> Blockquote line one',
        '> Blockquote line two with **bold**, *italic*, ~~strikethrough~~ and ==highlight== syntax.',
        '',
        '```ts',
        'export function denseFixture(seed: number): OrgHierarchy {',
        '  const rand = mulberry32(seed);',
        '  return build(rand);',
        '}',
        '```',
        '',
        '| Column A | Column B | Column C |',
        '| --- | --- | --- |',
        '| alpha | beta | gamma |',
        '| Long department name that keeps going and going | 1,393 members | ✓ |',
        '',
        longParagraph,
      ].join('\n'),
      timestamp: now + 1,
      toolMessages: [
        {
          id: 'stress-tool-1',
          msg_id: 'stress-chat-a1',
          conversation_id: 'stress-chat-conv',
          type: 'tool_group',
          created_at: now + 1,
          content: [
            {
              call_id: 'stress-tool-call-1',
              name: 'read_file',
              description: 'Read organization types',
              status: 'Success',
              render_output_as_markdown: false,
              result_display: { file_name: 'organization.ts' },
            },
          ],
        },
        {
          id: 'stress-tool-2',
          msg_id: 'stress-chat-a1',
          conversation_id: 'stress-chat-conv',
          type: 'tool_call',
          created_at: now + 1,
          content: {
            call_id: 'stress-tool-call-2',
            name: 'write_file',
            status: 'error',
            error: 'Fixture tool error — exercises the error state of the tool-call block',
            args: { path: 'src/fixture.ts' },
            input: { path: 'src/fixture.ts' },
          },
        },
      ],
    },
    {
      id: 'stress-chat-a2',
      sender: 'Root CEO',
      role: 'assistant',
      content: 'Error: backend request failed with HTTP 500 (fixture error card)',
      timestamp: now + 2,
    },
    {
      id: 'stress-chat-a3',
      sender: 'Root CEO',
      role: 'assistant',
      content: 'Halted: fixture interrupted mid-stream',
      timestamp: now + 3,
    },
  ];

  return {
    id: 'stress-chat-conv',
    title: 'Dense content stress transcript',
    projectId: 'stress-project-0',
    departmentId: 'stress-dept-0',
    teamId: 'stress-team-0-0',
    type: 'ceo_directive',
    sourceNodeId: 'root-ceo',
    targetNodeId: 'stress-dept-0',
    timestamp: now,
    messages,
    mode: 'organization',
    createdAt: now,
    updatedAt: now + 3,
  };
}

/** Interrupted-run fixture: last message is a halted error → resume affordance shows. */
function buildInterruptedConversation(now: number, departmentId: string, teamId: string): OrgConversation {
  return {
    id: 'stress-interrupted-conv',
    title: 'Interrupted run (resume affordance)',
    projectId: 'stress-project-0',
    departmentId,
    teamId,
    type: 'team_execution',
    sourceNodeId: 'root-ceo',
    targetNodeId: departmentId,
    timestamp: now,
    messages: [
      { id: 'stress-int-u1', sender: 'You', role: 'user', content: 'Run the long task', timestamp: now },
      { id: 'stress-int-a1', sender: 'Root CEO', role: 'assistant', content: 'Working on it…', timestamp: now + 1 },
      {
        id: 'stress-int-a2',
        sender: 'Root CEO',
        role: 'assistant',
        content: 'Halted: connection lost mid-stream',
        timestamp: now + 2,
      },
    ],
    mode: 'organization',
    createdAt: now,
    updatedAt: now + 2,
  };
}

export interface WorkplaceSeedPlan {
  /** REST create bodies for `/api/conversations` (backend-backed sidebar). */
  createBodies: Array<{ type: string; name: string; extra: Record<string, unknown> }>;
  /** Long-titled subset indices to pin via the sidebar pin API. */
  pinIndices: number[];
  /** Subset indices to archive after creation. */
  archiveIndices: number[];
  /** Subset expected to render with unread markers. */
  unreadIndices: number[];
  count: number;
}

/**
 * Dense workplace fixture plan: 150+ conversations across 12 pseudo-projects
 * (long titles, duplicates, non-Latin). Pinned/archived/unread are applied
 * after creation through the sidebar item APIs (`/pin`, `/unpin` are not
 * exposed for conversations today — pin state is read from `extra.pinned`;
 * see `sidebarMapper.ts`. The plan therefore seeds `extra.pinned` at create
 * time and archives via `POST /api/sidebar/conversation/:id/archive`).
 */
export function buildDenseWorkplacePlan(count = 156, seed = 20261213): WorkplaceSeedPlan {
  const rand = mulberry32(seed + 1);
  const createBodies = Array.from({ length: count }, (_, i) => {
    const name =
      i % 17 === 0
        ? LONG_NAME
        : i % 11 === 0
          ? `${pick(rand, NAME_POOL)} — duplicate title`
          : `Stress conversation ${i + 1} — ${pick(rand, NAME_POOL)}`;
    return {
      type: 'acp',
      name,
      extra: {
        pinned: i < 10,
        pinned_at: i < 10 ? FIXTURE_NOW - i : undefined,
        project: `stress-workplace-project-${i % 12}`,
      },
    };
  });
  return {
    createBodies,
    pinIndices: Array.from({ length: 10 }, (_, i) => i),
    archiveIndices: Array.from({ length: 12 }, (_, i) => count - 1 - i),
    unreadIndices: Array.from({ length: 20 }, (_, i) => i * 7),
    count,
  };
}

export const FIXTURE_COUNTS = {
  departments: 34,
  teamsPerDepartment: 2,
  specialistsPerTeam: 19,
  workplaceConversations: 156,
  workplaceProjects: 12,
} as const;

/** Minimum supported window (main-process constants in `windowBounds.ts`). */
export const MIN_WINDOW = { width: 400, height: 600 } as const;
export const NARROW_WINDOW = { width: 960, height: 600 } as const;
