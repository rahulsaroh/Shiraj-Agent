import type { RunRecord, UsageLedgerEntry } from '@/common/costs';
import type { OrgConversation, OrgDepartmentNode, OrgProject } from '@/types/organization';
import type { TTeam } from '@/common/types/team/teamTypes';
import { flattenTeams } from '../organization/utils/orgCoherence';

export const dimensions = ['project', 'chat', 'team', 'department', 'model'] as const;
export type Dimension = (typeof dimensions)[number];
type Group = { id: string; name: string };
export type CostItem = { entry: UsageLedgerEntry } & Record<Dimension, Group>;
type Directory = {
  departments: OrgDepartmentNode[];
  projects: OrgProject[];
  conversations: OrgConversation[];
  teams: TTeam[];
};

/** Resolve historical IDs without moving usage that already has an owner. */
export function costItems(entries: UsageLedgerEntry[], runs: RunRecord[], directory: Directory): CostItem[] {
  const { departments, projects, conversations, teams } = directory;
  const orgTeams = departments.flatMap((dept) => flattenTeams(dept.teams));
  const runsById = new Map(runs.map((run) => [run.id, run]));
  const chats = new Map(conversations.map((chat) => [chat.id, chat]));
  const byBackend = new Map(conversations.filter((c) => c.backendTeamId).map((c) => [c.backendTeamId, c]));
  for (const chat of conversations) if (chat.backendConversationId) chats.set(chat.backendConversationId, chat);
  const nativeTeams = new Map(teams.map((team) => [team.id, team]));
  const members = new Map(
    teams.flatMap((team) =>
      (team.assistants ?? team.agents ?? []).map((agent) => [agent.conversation_id, team.id] as const)
    )
  );
  const teamIndex = new Map(orgTeams.map((team) => [team.id, team]));
  for (const team of orgTeams) if (team.backendTeamId) teamIndex.set(team.backendTeamId, team);
  const projectIndex = new Map(projects.map((project) => [project.id, project]));
  const projectTeams = new Map(
    projects.filter((project) => project.backendTeamId).map((project) => [project.backendTeamId, project])
  );
  const departmentIndex = new Map(departments.map((dept) => [dept.id, dept.name]));
  const group = (id?: string, name?: string) => ({ id: id ?? '', name: name || id || '' });
  return entries.map((entry) => {
    const run = runsById.get(entry.run_id);
    const nativeId = entry.team_id ?? run?.team_id ?? members.get(entry.run_id);
    const savedChat = entry.chat_id ?? run?.chat_id;
    const chat = chats.get(savedChat ?? entry.run_id) ?? (savedChat ? undefined : byBackend.get(nativeId));
    const teamKey = (nativeId && teamIndex.get(nativeId)?.id) || chat?.teamId || nativeId;
    const team = teamKey ? teamIndex.get(teamKey) : undefined;
    const projectId =
      entry.project_id ?? run?.project_id ?? chat?.projectId ?? projectTeams.get(nativeId)?.id ?? team?.linkedProjectId;
    const project = projectId ? projectIndex.get(projectId) : undefined;
    const departmentId =
      entry.department_id ?? run?.department_id ?? chat?.departmentId ?? project?.departmentId ?? team?.departmentId;
    const chatId =
      chat?.id ??
      entry.chat_id ??
      run?.chat_id ??
      (entry.turn_id || members.has(entry.run_id) ? entry.run_id : undefined);
    return {
      entry,
      project: group(projectId, project?.name),
      chat: group(chatId, chat?.title ?? entry.chat_title ?? run?.chat_title),
      team: group(teamKey, team?.name ?? nativeTeams.get(teamKey ?? '')?.name),
      department: group(departmentId, departmentIndex.get(departmentId ?? '')),
      model: group(entry.model),
    };
  });
}

/** Sum each paid or estimated turn once. Keep unpriced activity visible. */
export function summarize(items: CostItem[]) {
  let amount = 0;
  let unknown = 0;
  let input = 0;
  let output = 0;
  let cache = 0;
  let thought = 0;
  for (const { entry } of items) {
    if (entry.estimated_cost === null) unknown++;
    else amount += entry.estimated_cost;
    input += entry.input_tokens ?? 0;
    output += entry.output_tokens ?? 0;
    cache += (entry.cached_read_tokens ?? 0) + (entry.cached_write_tokens ?? 0);
    thought += entry.thought_tokens ?? 0;
  }
  return {
    amount,
    unknown,
    input,
    output,
    cache,
    thought,
    tokens: input + output + cache + thought,
    count: items.length,
  };
}

/** Group by stable identifier so two chats with the same name stay distinct. */
export function breakdown(items: CostItem[], dimension: Dimension) {
  const groups = new Map<string, CostItem[]>();
  for (const item of items) {
    const id = item[dimension].id;
    const group = groups.get(id);
    if (group) group.push(item);
    else groups.set(id, [item]);
  }
  return Array.from(groups.values(), (rows) => ({ ...rows[0][dimension], ...summarize(rows), rows })).toSorted(
    (a, b) => b.amount - a.amount || b.count - a.count
  );
}
