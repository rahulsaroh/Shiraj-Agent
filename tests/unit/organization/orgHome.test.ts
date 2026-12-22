/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import type { OrgConversation, OrgDepartmentNode, OrgProject } from '@/types/organization';
import type { CostItem } from '@renderer/pages/costs/costReport';
import {
  SANITIZED_GYM_MENTOR_FIXTURE,
  buildWorkoutSourceEvents,
  mergeSourceEvents,
  summarizeGymMentorRows,
} from '@renderer/pages/organization/home/gymMentorFixture';
import {
  buildDefaultConnection,
  computeDepartmentCostBreakdown,
  getScopedChats,
  isGymMentorProject,
  reconcilePins,
} from '@renderer/pages/organization/home/homeDataUtils';
import type { OrgHomePin } from '@renderer/pages/organization/home/types';

function makeProject(overrides: Partial<OrgProject> & { id: string; name: string; departmentId: string }): OrgProject {
  return {
    description: '',
    status: 'idle',
    teamIds: [],
    memberIds: [],
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  } as OrgProject;
}

function makeDepartment(id: string, name: string): OrgDepartmentNode {
  return {
    id,
    name,
    status: 'idle',
    teams: [],
    departmentCeoAgent: {
      id: `ceo-${id}`,
      name: `${name} Head`,
      role: 'Department Head',
    },
  } as unknown as OrgDepartmentNode;
}

describe('Organization Home — Gym Mentor fixture & deduplication', () => {
  it('summarizes Schema v2 workout rows and converts lbs to kg', () => {
    const summary = summarizeGymMentorRows(SANITIZED_GYM_MENTOR_FIXTURE);
    expect(summary.totalSessions).toBe(4);
    expect(summary.totalPrs).toBe(3);
    expect(summary.unit).toBe('kg');
    expect(summary.latestSession?.workoutName).toBe('Upper Strength');
    expect(summary.trend).toHaveLength(4);
  });

  it('deduplicates repeated setSyncId rows so re-import never double-counts volume', () => {
    const baseline = summarizeGymMentorRows(SANITIZED_GYM_MENTOR_FIXTURE);
    const doubled = summarizeGymMentorRows([...SANITIZED_GYM_MENTOR_FIXTURE, ...SANITIZED_GYM_MENTOR_FIXTURE]);
    expect(doubled.totalVolumeKg).toBe(baseline.totalVolumeKg);
    expect(doubled.totalSessions).toBe(baseline.totalSessions);
  });

  it('produces zero duplicate events when merging unchanged refreshed sessions', () => {
    const summary = summarizeGymMentorRows(SANITIZED_GYM_MENTOR_FIXTURE);
    const events = buildWorkoutSourceEvents(summary.sessions, 'proj-gym', 'dept-personal', 'conn-gym');
    const first = mergeSourceEvents([], events);
    const second = mergeSourceEvents(first, events);
    expect(first).toHaveLength(4);
    expect(second).toHaveLength(4);
    expect(second.map((e) => e.dedupeKey)).toEqual(first.map((e) => e.dedupeKey));
  });
});

describe('Organization Home — pin reconciliation, scoped chats, and costs', () => {
  const departments = [makeDepartment('dept-personal', 'Personal Mentor'), makeDepartment('dept-dev', 'App Dev')];
  const projects = [
    makeProject({ id: 'proj-gym', name: 'Physical & Gym Coaching', departmentId: 'dept-personal' }),
    makeProject({ id: 'proj-habits', name: 'Habits & Daily OS', departmentId: 'dept-personal' }),
  ];

  it('renames, relocates, and prunes pins safely when projects change', () => {
    const pins: OrgHomePin[] = [
      {
        id: 'project:proj-gym',
        kind: 'project',
        departmentId: 'dept-old',
        projectId: 'proj-gym',
        title: 'Old Gym Name',
        createdAt: 1,
      },
      {
        id: 'panel:proj-habits:cost',
        kind: 'panel',
        departmentId: 'dept-personal',
        projectId: 'proj-habits',
        panelKey: 'cost',
        title: 'Cost Panel',
        createdAt: 2,
      },
      {
        id: 'project:deleted',
        kind: 'project',
        departmentId: 'dept-personal',
        projectId: 'deleted',
        title: 'Gone',
        createdAt: 3,
      },
    ];

    const reconciled = reconcilePins(pins, departments, projects);
    expect(reconciled).toHaveLength(2);
    expect(reconciled[0].departmentId).toBe('dept-personal');
    expect(reconciled[0].title).toBe('Physical & Gym Coaching');
    expect(reconciled[1].subtitle).toBe('Habits & Daily OS');
  });

  it('scopes recent chats to department or project', () => {
    const chats = [
      { id: 'c1', title: 'Gym chat', departmentId: 'dept-personal', projectId: 'proj-gym', timestamp: 100 },
      { id: 'c2', title: 'Habits chat', departmentId: 'dept-personal', projectId: 'proj-habits', timestamp: 200 },
      { id: 'c3', title: 'Dev chat', departmentId: 'dept-dev', projectId: 'proj-other', timestamp: 300 },
    ] as OrgConversation[];

    expect(getScopedChats(chats, { departmentId: 'dept-personal' }).map((c) => c.id)).toEqual(['c2', 'c1']);
    expect(getScopedChats(chats, { departmentId: 'dept-personal', projectId: 'proj-gym' }).map((c) => c.id)).toEqual([
      'c1',
    ]);
  });

  it('groups tracked department cost by project and department chat with unknown count', () => {
    const now = Date.now();
    const items = [
      {
        entry: { created_at: now - 1000, estimated_cost: 0.25, input_tokens: 100, output_tokens: 50 },
        department: { id: 'dept-personal', name: 'Personal Mentor' },
        project: { id: 'proj-gym', name: 'Physical & Gym Coaching' },
        chat: { id: 'c1', name: 'Gym chat' },
        team: { id: '', name: '' },
        model: { id: 'gpt', name: 'gpt' },
      },
      {
        entry: { created_at: now - 2000, estimated_cost: null, input_tokens: 50, output_tokens: 20 },
        department: { id: 'dept-personal', name: 'Personal Mentor' },
        project: { id: '', name: '' },
        chat: { id: 'c-dept', name: 'Department head chat' },
        team: { id: '', name: '' },
        model: { id: 'gpt', name: 'gpt' },
      },
    ] as unknown as CostItem[];

    const result = computeDepartmentCostBreakdown(items, 'dept-personal', projects, '7d');
    expect(result.totals.amount).toBeCloseTo(0.25);
    expect(result.totals.unknown).toBe(1);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0].kind).toBe('project');
    expect(result.rows[1].kind).toBe('chat');
  });

  it('detects Gym Mentor project and reports Windows build setup state honestly', () => {
    const gym = projects[0];
    const habits = projects[1];
    expect(isGymMentorProject(gym)).toBe(true);
    expect(isGymMentorProject(habits)).toBe(false);

    const gymConn = buildDefaultConnection(gym);
    expect(gymConn.isFixture).toBe(true);
    expect(gymConn.externalApp?.installed).toBe(false);
    expect(gymConn.externalApp?.displayName).toBe('Gym Mentor');

    const habitsConn = buildDefaultConnection(habits);
    expect(habitsConn.status).toBe('disconnected');
  });
});
