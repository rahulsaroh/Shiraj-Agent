/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { OrgAgentMember, OrgConversation, OrgHierarchy, OrgNodeStatus } from '@/types/organization';
import { computeLifecycleStatus } from './orgTheme';
import type { OrgChatTarget } from './agentTurn';

/** Which kind of direct reports the active chat exposes. */
export type DirectReportRosterKind = 'department_heads' | 'team_heads';

export type DirectReportEntry = {
  /** Id of the department (CEO roster) or team (department-head roster). */
  nodeId: string;
  /** Display name of the department or team the report owns. */
  nodeName: string;
  /** The direct-report agent: a department head or a team lead. */
  agent: OrgAgentMember;
  /** Static hierarchy status of the department or team the report owns. */
  status: OrgNodeStatus;
  /** Last activity timestamp, used to derive the runtime lifecycle status. */
  lastActiveAt: number | null;
  /** Chat target that opens (or focuses) this report's conversation. */
  target: OrgChatTarget;
};

export type DirectReportRoster = {
  kind: DirectReportRosterKind;
  entries: DirectReportEntry[];
};

/**
 * Derives the direct-report roster for the currently open chat.
 *
 * Root CEO → department heads; department head → team leads. Every other
 * target has no direct-report roster. This is pure derivation: displaying the
 * roster never starts an agent session.
 */
export function buildDirectReportRoster(
  hierarchy: OrgHierarchy,
  activeTarget: OrgChatTarget | null | undefined
): DirectReportRoster | null {
  if (!activeTarget) return null;
  if (activeTarget.type === 'ceo') {
    const entries: DirectReportEntry[] = [];
    for (const dept of hierarchy.departments) {
      const agent = dept.departmentCeoAgent || dept.pmAgent;
      if (!agent) continue;
      entries.push({
        nodeId: dept.id,
        nodeName: dept.name,
        agent,
        status: dept.status,
        lastActiveAt: dept.lastActiveAt,
        target: { type: 'department_head', id: dept.id },
      });
    }
    return { kind: 'department_heads', entries };
  }
  if (activeTarget.type === 'department_head') {
    const dept = hierarchy.departments.find((d) => d.id === activeTarget.id);
    if (!dept) return null;
    const entries: DirectReportEntry[] = [];
    const seenAgentIds = new Set<string>();
    const visitTeam = (team: (typeof dept.teams)[number]) => {
      const lead = team.teamLeadAgent;
      if (lead && !seenAgentIds.has(lead.id)) {
        seenAgentIds.add(lead.id);
        entries.push({
          nodeId: team.id,
          nodeName: team.name,
          agent: lead,
          status: team.status,
          lastActiveAt: team.lastActiveAt,
          target: { type: 'member', id: lead.id },
        });
      }
      for (const specialist of team.specialistMembers ?? []) {
        if (!specialist || seenAgentIds.has(specialist.id)) continue;
        seenAgentIds.add(specialist.id);
        entries.push({
          nodeId: specialist.id,
          nodeName: team.name,
          agent: specialist,
          status: specialist.status,
          lastActiveAt: specialist.lastActiveAt,
          target: { type: 'member', id: specialist.id },
        });
      }
      for (const subTeam of team.subTeams ?? []) {
        visitTeam(subTeam);
      }
    };
    for (const team of dept.teams) {
      visitTeam(team);
    }
    return { kind: 'team_heads', entries };
  }
  return null;
}

/**
 * Resolves the runtime status of a roster entry, mirroring DepartmentNode/TeamNode:
 * live node statuses win over the static hierarchy status, then the lifecycle
 * helper decays idle nodes by last activity.
 */
export function resolveDirectReportStatus(
  entry: DirectReportEntry,
  nodeStatuses: Record<string, OrgNodeStatus>
): OrgNodeStatus {
  const currentStatus = nodeStatuses[entry.nodeId] || entry.status;
  return computeLifecycleStatus(entry.lastActiveAt, currentStatus);
}

/**
 * Finds the most recently touched direct chat with the given agent, so a roster
 * chip can show whether that report is already open in a pane. Read-only.
 */
export function findDirectReportConversationId(conversations: OrgConversation[], agentId: string): string | null {
  let latest: OrgConversation | null = null;
  let latestAt = -1;
  for (const conversation of conversations) {
    if (conversation.targetAgentId !== agentId) continue;
    if (conversation.type !== 'agent_direct') continue;
    if (conversation.projectId) continue;
    const at = conversation.updatedAt ?? conversation.timestamp;
    if (at >= latestAt) {
      latest = conversation;
      latestAt = at;
    }
  }
  return latest ? latest.id : null;
}
