import { ipcBridge } from '@/common';
import type { OrgHierarchy, OrgTeamNode, OrgStorageBundle } from '@/types/organization';
import type { OrgTask } from '@/types/orgTasks';

export type Recipient = {
  label: string;
  toNodeId: string;
  targetId: string;
  targetType: 'ceo' | 'department_head' | 'team_lead';
  departmentId?: string;
  teamId?: string;
};

/** Route to the saved leaders, including leads of nested teams. */
export function recipients(hierarchy: OrgHierarchy): Recipient[] {
  const root = hierarchy.rootCeo;
  const result: Recipient[] = [];
  if (root?.ceoAgent?.id)
    result.push({
      label: root.ceoAgent.name || root.name,
      toNodeId: root.id,
      targetId: root.ceoAgent.id,
      targetType: 'ceo',
    });
  for (const dept of hierarchy.departments) {
    if (dept.departmentCeoAgent?.id)
      result.push({
        label: dept.name,
        toNodeId: dept.id,
        targetId: dept.departmentCeoAgent.id,
        departmentId: dept.id,
        targetType: 'department_head',
      });
    function visit(team: OrgTeamNode, parent: string) {
      const label = parent + ' / ' + team.name;
      if (team.teamLeadAgent?.id)
        result.push({
          label,
          toNodeId: team.id,
          targetId: team.teamLeadAgent.id,
          departmentId: dept.id,
          teamId: team.id,
          targetType: 'team_lead',
        });
      for (const child of team.subTeams ?? []) visit(child, label);
    }
    for (const team of dept.teams ?? []) visit(team, dept.name);
  }
  return result;
}

/** Read the saved roster without initializing a second writable Organization store. */
export async function loadRoster() {
  const bundle = (await ipcBridge.org.getFullBundle()) as OrgStorageBundle | null;
  return bundle?.hierarchy ? recipients(bundle.hierarchy) : [];
}

/** The command center returns bounded pages even when the filter has no limit. */
export async function runningTasks() {
  const rows: OrgTask[] = [];
  for (;;) {
    const page = await ipcBridge.orgTasks.list({
      statuses: ['in_progress'],
      sortBy: 'recent_activity',
      limit: 100,
      offset: rows.length,
    });
    rows.push(...page.tasks);
    if (!page.hasMore || !page.tasks.length || rows.length >= page.total) break;
  }
  return [...new Map(rows.filter((row) => row.status === 'in_progress').map((row) => [row.id, row])).values()];
}
