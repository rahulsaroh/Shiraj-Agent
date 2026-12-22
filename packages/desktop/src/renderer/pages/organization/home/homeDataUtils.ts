/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { OrgConversation, OrgDepartmentNode, OrgProject } from '@/types/organization';
import type { CostItem } from '@renderer/pages/costs/costReport';
import { summarize } from '@renderer/pages/costs/costReport';
import type { OrgHomeDateRange, OrgHomePin, ProjectConnectionState } from './types';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Returns the inclusive start timestamp (ms) for a selected date range, or 0 for all time. */
export function getRangeStartMs(range: OrgHomeDateRange, now = Date.now()): number {
  switch (range) {
    case '7d':
      return now - 7 * DAY_MS;
    case '30d':
      return now - 30 * DAY_MS;
    case '90d':
      return now - 90 * DAY_MS;
    case 'all':
      return 0;
  }
}

/** Filter cost items to the requested date range. */
export function filterCostItemsByRange(items: CostItem[], range: OrgHomeDateRange, now = Date.now()): CostItem[] {
  const start = getRangeStartMs(range, now);
  if (start === 0) return items;
  return items.filter((item) => item.entry.created_at >= start);
}

/** Compute summarized cost for one department grouped by project and department-level chat. */
export function computeDepartmentCostBreakdown(
  items: CostItem[],
  departmentId: string,
  projects: OrgProject[],
  range: OrgHomeDateRange
) {
  const deptItems = filterCostItemsByRange(items, range).filter((item) => item.department.id === departmentId);
  const totals = summarize(deptItems);

  const byProject = new Map<string, CostItem[]>();
  const deptChats = new Map<string, CostItem[]>();

  for (const item of deptItems) {
    if (item.project.id) {
      const bucket = byProject.get(item.project.id) ?? [];
      bucket.push(item);
      byProject.set(item.project.id, bucket);
    } else if (item.chat.id) {
      const bucket = deptChats.get(item.chat.id) ?? [];
      bucket.push(item);
      deptChats.set(item.chat.id, bucket);
    }
  }

  const projectNameById = new Map(projects.map((p) => [p.id, p.name]));

  const rows = [
    ...Array.from(byProject.entries()).map(([id, groupItems]) =>
      Object.assign(
        { id, kind: `project` as const, name: projectNameById.get(id) ?? groupItems[0]?.project.name ?? id },
        summarize(groupItems)
      )
    ),
    ...Array.from(deptChats.entries()).map(([id, groupItems]) =>
      Object.assign({ id, kind: `chat` as const, name: groupItems[0]?.chat.name || id }, summarize(groupItems))
    ),
  ].toSorted((a, b) => b.amount - a.amount || b.count - a.count);

  return { totals, rows };
}

/** Returns recent chats scoped to a department or a specific project. */
export function getScopedChats(
  conversations: OrgConversation[],
  scope: { departmentId: string; projectId?: string },
  limit = 6
): OrgConversation[] {
  return conversations
    .filter((chat) => {
      if (scope.projectId) return chat.projectId === scope.projectId;
      return chat.departmentId === scope.departmentId;
    })
    .toSorted((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0))
    .slice(0, limit);
}

/**
 * Reconciles saved pins against the current organization directory so renamed,
 * moved, or deleted projects never leave broken routes or stale labels.
 */
export function reconcilePins(
  pins: OrgHomePin[],
  departments: OrgDepartmentNode[],
  projects: OrgProject[]
): OrgHomePin[] {
  const deptIds = new Set(departments.map((d) => d.id));
  const projectMap = new Map(projects.map((p) => [p.id, p]));
  const result: OrgHomePin[] = [];

  for (const pin of pins) {
    const project = projectMap.get(pin.projectId);
    if (!project) continue;
    const departmentId = deptIds.has(project.departmentId) ? project.departmentId : pin.departmentId;
    if (!deptIds.has(departmentId)) continue;
    const title = pin.kind === 'project' ? project.name : pin.title;
    const subtitle = pin.kind === 'panel' ? project.name : pin.subtitle;
    result.push({
      ...pin,
      departmentId,
      title,
      subtitle,
    });
  }

  return result;
}

/** Detects whether a project name corresponds to the Gym Mentor / Physical & Gym Coaching project. */
export function isGymMentorProject(project: Pick<OrgProject, 'id' | 'name'>): boolean {
  const hay = `${project.id} ${project.name}`.toLowerCase();
  return /\b(gym|fitness|workout|physical)\b/.test(hay);
}

/** Creates the default truthful connection descriptor for a project. */
export function buildDefaultConnection(project: OrgProject): ProjectConnectionState {
  if (isGymMentorProject(project)) {
    return {
      id: `conn-${project.id}-gym-mentor`,
      provider: 'local_fixture',
      label: 'Gym Mentor Data (Schema v2)',
      sourceName: 'Sanitized fixture (Gym Mentor Data)',
      status: 'connected',
      isFixture: true,
      staleAfterMs: 24 * 60 * 60 * 1000,
      externalApp: {
        appId: 'ai_gym_mentor',
        displayName: 'Gym Mentor',
        installed: false,
        launchActionLabel: 'Open Gym Mentor',
        platform: 'windows',
        setupHint: 'Windows build is not yet installed (Phase 3A).',
      },
    };
  }

  return {
    id: `conn-${project.id}-none`,
    provider: 'unconnected',
    label: 'No source connected',
    status: 'disconnected',
  };
}
