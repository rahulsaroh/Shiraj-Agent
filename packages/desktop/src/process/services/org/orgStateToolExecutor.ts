/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Main-process Organization state tool executor (Phase R2).
 *
 * Implements every org-state MCP tool (create_department, hire_member,
 * assign_task, …) directly against SQLite via `orgStorageService`, replacing
 * the former renderer `orgToolExecutor` + `org:execute-tool-call` forwarding.
 * After each mutation the renderer read model is refreshed through an
 * `org.stateChanged` event; the renderer executes nothing.
 *
 * Faithfulness notes vs. the renderer implementation:
 * - Folder validation uses main `assertWithinScope`; a folder outside the
 *   parent boundary is granted via `authorizeWorkspaceFolder` (recorded in
 *   SQLite grants) instead of an interactive picker, and missing folders
 *   inside the boundary are created.
 * - `move_department` updates workspace paths (string rebase) without moving
 *   files on disk.
 * - Telemetry (node status/ticker) is emitted as `org.runProgress` events.
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createLogger } from '@/common/utils/logger';
import { resolveAssistantForRuntime } from '../assistant';
import type { OrgRoutingContract } from '@/common/types/routing/routingContract';
import {
  resolveOrgRouting,
  createDirectTeamContract,
  createDepartmentLedContract,
  createCeoDefaultContract,
} from '@/common/types/routing/routingContract';
import type {
  OrgAgentMember,
  OrgDepartmentNode,
  OrgHierarchy,
  OrgProject,
  OrgRepoTeam,
  OrgTeamNode,
} from '@/types/organization';
import { orgBackendFetch, orgBackendJson } from './orgBackendClient';
import { emitOrgEvent } from './orgEventBus';
import { executeDirective, MAX_DELEGATION_DEPTH } from './orgExecutionEngine';
import { runOrgDirectiveStep } from './orgExecutionService';
import { knowledgeRepoService } from '../knowledgeRepo/knowledgeRepoService';
import { assertWithinScope } from './pathGuard';
import { authorizeWorkspaceFolder, getMasterRoot } from './orgScope';
import { orgFolderBoundaryService } from './orgFolderBoundaryService';
import { orgStorageService } from './orgStorageService';
import { orgTaskService } from './orgTaskService';
import { isWithinCheckout, MAX_SPECIALISTS_PER_TEAM, orgRepoTeamService } from './orgRepoTeamService';
import { createOrgRuleHistoryService } from './orgRuleHistoryService';
import { describeSelectiveShareReview, compareSelectiveShare, planSelectiveShareMerge } from './orgSelectiveShare';
import {
  appendSelectiveShareImport,
  getSelectiveShareRecord,
  markSelectiveShareImportRolledBack,
  recordHireBaseline,
} from './orgSelectiveShareStore';
import { collectOrgMembers } from './orgTargetResolver';
import type { EcoLaunchCheckCategory } from '@/common/ecosystem/types';
import {
  applyLifeLayoutCommand,
  applySidebarCardCommand,
  type LayoutCommandReceipt,
  type OrgCardLayoutCommand,
  type SidebarCardCommand,
} from '@/common/lifeos/cardCommandProtocol';
import {
  createDefaultLifeLayout,
  createDefaultSidebarCards,
  LIFE_LAYOUT_STORAGE_KEY,
  LIFE_LAYOUT_UNDO_STORAGE_KEY,
  reconcileLifeLayout,
  reconcileSidebarCards,
  resolveLifeWidgetId,
  SIDEBAR_CARDS_STORAGE_KEY,
  type LifeLayoutConfig,
  type SidebarCardsConfig,
} from '@/common/lifeos/lifeLayoutRules';
import {
  EcosystemRepository,
  freelancePipelineService,
  growthTrackerService,
  habitHealthService,
  morningBriefingService,
} from '../ecosystem';

const logger = createLogger('orgStateToolExecutor');

export type OrgStateToolMeta = {
  agentId?: string;
  role?: string;
  deptId?: string;
  teamId?: string;
  projectId?: string;
  deptWorkspacePath?: string;
  runId?: string;
  /** Owning directive id (parent link for nested delegation). */
  directiveId?: string;
  depth?: number;
  /** Explicit worker identity; set only by bounded worker spawns, denies redelegation. */
  workerProfile?: 'coordinator' | 'worker';
};

type OrgState = {
  hierarchy: OrgHierarchy;
  projects: OrgProject[];
  members: OrgAgentMember[];
  teams: OrgTeamNode[];
  activeScope: 'workplace' | 'organization';
  approvedLineups: Array<{
    id: string;
    lineup: unknown;
    approvedAt: number;
    usedAt?: number;
    projectId?: string;
    proposalId?: string;
  }>;
};

let mutationQueue: Promise<unknown> = Promise.resolve();
function enqueueMutation<T>(fn: () => Promise<T>): Promise<T> {
  const next = mutationQueue.then(fn, fn);
  mutationQueue = next.catch((): void => undefined);
  return next;
}

/** Runaway cap: maximum projects created per run (SECURITY.md). */
export const MAX_PROJECTS_PER_RUN = 20;
const projectCreationsByRun = new Map<string, number>();

export function _resetOrgProjectCreationsForTests(): void {
  projectCreationsByRun.clear();
}

function noteProjectCreation(runId?: string): void {
  if (!runId) return;
  const next = (projectCreationsByRun.get(runId) ?? 0) + 1;
  projectCreationsByRun.set(runId, next);
  if (next > MAX_PROJECTS_PER_RUN) {
    throw new Error(
      `Runaway limit: more than ${MAX_PROJECTS_PER_RUN} projects created in one Organization run (run ${runId}).`
    );
  }
}

async function loadState(): Promise<OrgState> {
  const bundle = await orgStorageService.getFullBundle();
  if (!bundle?.hierarchy)
    throw new Error('Organization data is not initialized in SQLite; complete the localStorage migration first.');
  let approvedLineups: OrgState['approvedLineups'] = [];
  try {
    const raw = await orgStorageService.loadData('aionui:org-approved-lineups');
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) approvedLineups = parsed as OrgState['approvedLineups'];
    }
  } catch {
    approvedLineups = [];
  }
  return {
    hierarchy: bundle.hierarchy,
    projects: bundle.projects,
    members: bundle.members,
    teams: bundle.teams ?? [],
    activeScope: bundle.activeScope === 'workplace' ? 'workplace' : 'organization',
    approvedLineups,
  };
}

async function persistState(
  state: OrgState,
  changed: {
    hierarchy?: OrgHierarchy;
    projects?: OrgProject[];
    members?: OrgAgentMember[];
    deletedProjectIds?: string[];
    deletedDepartmentIds?: string[];
  }
): Promise<void> {
  if (changed.hierarchy) {
    await orgStorageService.saveData('aionui:org-hierarchy', JSON.stringify(changed.hierarchy));
  }
  if (changed.deletedProjectIds?.length) {
    for (const id of changed.deletedProjectIds) {
      await orgStorageService.deleteProject?.(id);
    }
  }
  if (changed.deletedDepartmentIds?.length) {
    for (const id of changed.deletedDepartmentIds) {
      await orgStorageService.deleteDepartment?.(id);
    }
  }
  if (changed.projects) {
    await orgStorageService.saveData('aionui:org-projects', JSON.stringify(changed.projects));
    await orgStorageService.saveProjects(changed.projects, state.activeScope);
  }
  if (changed.members) {
    await orgStorageService.saveData('aionui:org-members', JSON.stringify(changed.members));
    await orgStorageService.saveMembers(changed.members);
  }
  emitOrgEvent('org.stateChanged', { timestamp: Date.now() });
}

function normalizeFolderForCompare(folderPath?: string | null): string {
  if (!folderPath) return '';
  return folderPath.trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

/**
 * Validate (or grant + create) a folder under a parent boundary.
 * Replaces the renderer's validateOrgFolder + interactive picker.
 */
async function ensureFolderWithinBoundary(
  folder: string,
  parentRoot: string,
  kind: 'department' | 'project'
): Promise<string> {
  const absolute = path.resolve(folder);
  const check = await assertWithinScope(absolute, parentRoot);
  if (check.allowed) {
    const resolved = check.resolved || absolute;
    if (!fs.existsSync(resolved)) fs.mkdirSync(resolved, { recursive: true });
    return resolved;
  }
  // Outside the parent boundary: record an explicit workspace grant (the
  // main-process equivalent of the renderer's folder picker approval).
  // Fail closed when validation rejects the folder (system/home/root paths);
  // never create or use an unauthorized folder.
  const authorization = await authorizeWorkspaceFolder(absolute);
  if (!authorization.valid) {
    throw new Error(
      authorization.error ||
        `Folder "${absolute}" is outside the authorized boundary for this ${kind} and was not granted.`
    );
  }
  const resolved = authorization.resolved || absolute;
  if (!fs.existsSync(resolved)) fs.mkdirSync(resolved, { recursive: true });
  void kind;
  return resolved;
}

function flattenTeams(teams: OrgTeamNode[]): OrgTeamNode[] {
  const result: OrgTeamNode[] = [];
  for (const team of teams) {
    result.push(team);
    if (team.subTeams?.length) result.push(...flattenTeams(team.subTeams));
  }
  return result;
}

function findTeamInList(
  teams: OrgTeamNode[],
  teamId: string,
  depth = 1,
  parentTeam?: OrgTeamNode
): { team: OrgTeamNode; depth: number; parentTeam?: OrgTeamNode } | undefined {
  for (const team of teams) {
    if (team.id === teamId) return { team, depth, parentTeam };
    if (team.subTeams?.length) {
      const found = findTeamInList(team.subTeams, teamId, depth + 1, team);
      if (found) return found;
    }
  }
  return undefined;
}

function mapTeamsRecursive(teams: OrgTeamNode[], fn: (team: OrgTeamNode) => OrgTeamNode): OrgTeamNode[] {
  return teams.map((team) => {
    const withSub = team.subTeams?.length ? { ...team, subTeams: mapTeamsRecursive(team.subTeams, fn) } : team;
    return fn(withSub);
  });
}

function insertSubTeamInTree(teams: OrgTeamNode[], parentTeamId: string, child: OrgTeamNode): OrgTeamNode[] {
  return teams.map((team) => {
    if (team.id === parentTeamId) {
      return { ...team, subTeams: [...(team.subTeams ?? []), child] };
    }
    if (team.subTeams?.length) {
      const next = insertSubTeamInTree(team.subTeams, parentTeamId, child);
      if (next !== team.subTeams) return { ...team, subTeams: next };
    }
    return team;
  });
}

function removeTeamFromTree(teams: OrgTeamNode[], teamId: string): { teams: OrgTeamNode[]; removed?: OrgTeamNode } {
  let removed: OrgTeamNode | undefined;
  const next: OrgTeamNode[] = [];
  for (const team of teams) {
    if (team.id === teamId) {
      removed = team;
      continue;
    }
    if (team.subTeams?.length) {
      const child = removeTeamFromTree(team.subTeams, teamId);
      if (child.removed) removed = child.removed;
      next.push(child.removed ? { ...team, subTeams: child.teams } : team);
    } else {
      next.push(team);
    }
  }
  return { teams: removed ? next : teams, removed };
}

/** Rule-history store for durable coaching. Shares the org SQLite driver. */
async function ruleHistoryService() {
  return createOrgRuleHistoryService(await orgStorageService.getDriver());
}

/**
 * Attach a hired specialist to an existing team. Enforces the roster cap, which is
 * separate from concurrency slots: over-cap rosters are rejected before any write.
 */
function attachSpecialistToTeam(
  state: OrgState,
  teamId: string,
  member: OrgAgentMember
): { teamName: string; departmentId: string } {
  let teamName = '';
  let departmentId = '';
  state.hierarchy = {
    ...state.hierarchy,
    lastUpdated: Date.now(),
    departments: state.hierarchy.departments.map((d) => ({
      ...d,
      teams: mapTeamsRecursive(d.teams, (t) => {
        if (t.id !== teamId) return t;
        const specs = t.specialistMembers || [];
        if (specs.length >= MAX_SPECIALISTS_PER_TEAM) {
          throw new Error(
            `Team "${t.name}" already has ${specs.length} specialists (cap ${MAX_SPECIALISTS_PER_TEAM}). Concurrency slots are separate; expand the roster only after removing a specialist.`
          );
        }
        teamName = t.name;
        departmentId = d.id;
        return { ...t, specialistMembers: [...specs, member], lastActiveAt: Date.now() };
      }),
    })),
  };
  if (!teamName) throw new Error(`Destination team "${teamId}" was not found; create the team before hiring into it.`);
  member.departmentId = departmentId;
  member.assignedTeamIds = Array.from(new Set([...(member.assignedTeamIds || []), teamId]));
  return { teamName, departmentId };
}

const SOURCE_DEPENDENT_SKILL_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern: /(^|[\s"'`(])(?:[a-zA-Z]:[\\/]|\/(?:home|Users|mnt|opt|var|etc|srv)\/|~\/)/,
    reason: 'references a local filesystem path',
  },
  {
    pattern: /\b(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\.internal\b|vpn)\b/i,
    reason: 'depends on a private service or host',
  },
  {
    pattern: /\b(?:ssh|credential|password|api[-_ ]?key|access[-_ ]?token|secret|login|sign[-_ ]?in)\b/i,
    reason: 'depends on logins, credentials, or secrets',
  },
];

/**
 * Flag copied skills that will not work unchanged in the destination: ones that read
 * the source's files, call its private services, or need its logins. Warnings only —
 * the skills are still copied, the roster owner decides whether to keep them.
 */
function classifySkillPortability(
  skills: string[],
  sourceFolder?: string | null
): { portable: string[]; sourceDependent: Array<{ skill: string; reason: string }> } {
  const folder = normalizeFolderForCompare(sourceFolder);
  const portable: string[] = [];
  const sourceDependent: Array<{ skill: string; reason: string }> = [];
  for (const skill of skills) {
    const matched = SOURCE_DEPENDENT_SKILL_PATTERNS.find((entry) => entry.pattern.test(skill));
    if (folder && normalizeFolderForCompare(skill).includes(folder)) {
      sourceDependent.push({ skill, reason: 'names the source team folder' });
    } else if (matched) {
      sourceDependent.push({ skill, reason: matched.reason });
    } else {
      portable.push(skill);
    }
  }
  return { portable, sourceDependent };
}

export type CoachingScope = 'durable' | 'assignment';

/** Coaching appends to the teammate's authored instructions instead of replacing them. */
function composeRulePrompt(base: string | null | undefined, ruleText: string): string {
  return [base?.trim(), ruleText].filter(Boolean).join('\n\n');
}

/** Reverse of composeRulePrompt: the stored prompt is base + appended rules. */
function stripRuleTexts(prompt: string, ruleTexts: string[]): string {
  let result = prompt;
  for (const ruleText of ruleTexts) {
    if (ruleText) result = result.replaceAll(ruleText, '');
  }
  return result.replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Classify coaching intent. Returns null when the request does not state a scope, so
 * the caller shows the proposed durable rule instead of guessing (Working Plan Phase 4).
 */
function resolveCoachingScope(ruleText: string, explicit?: unknown): CoachingScope | null {
  if (explicit === 'durable' || explicit === 'assignment') return explicit;
  const text = ruleText.toLowerCase();
  if (/\b(?:from now on|going forward|always|permanently|as a rule|every time|never again)\b/.test(text)) {
    return 'durable';
  }
  if (
    /\b(?:just this once|for this draft|this time only|only this time|for now only|skip it for|only for now)\b/.test(
      text
    )
  ) {
    return 'assignment';
  }
  return null;
}

function createTeamShell(departmentId: string, name: string, parentTeamId: string | null = null): OrgTeamNode {
  const id = `team-${Date.now()}`;
  return {
    id,
    departmentId,
    parentTeamId,
    name: name.trim(),
    subTeams: [],
    lastActiveAt: Date.now(),
    status: 'idle',
    teamLeadAgent: {
      id: `lead-${id}`,
      canonicalAgentId: `canonical-lead-${id}`,
      name: 'Team Lead',
      role: 'team_lead',
      status: 'idle',
      assignedTeamIds: [id],
      lastActiveAt: Date.now(),
    },
    specialistMembers: [],
  };
}

function normalizeMembership(project: OrgProject, sources: NonNullable<OrgProject['memberSources']>): OrgProject {
  const memberIds = Object.entries(sources)
    .filter(([, v]) => v.direct || (v.teamIds?.length ?? 0) > 0)
    .map(([id]) => id);
  return { ...project, memberSources: sources, memberIds };
}

function addProjectMemberSource(project: OrgProject, memberId: string, source: string): OrgProject {
  const sources: NonNullable<OrgProject['memberSources']> = {
    ...(project.memberSources ??
      Object.fromEntries((project.memberIds ?? []).map((id) => [id, { direct: true }] as const))),
  };
  const current = sources[memberId] ?? {};
  if (source === 'direct' ? current.direct : current.teamIds?.includes(source)) return project;
  sources[memberId] =
    source === 'direct'
      ? { ...current, direct: true }
      : { ...current, teamIds: Array.from(new Set([...(current.teamIds ?? []), source])) };
  return normalizeMembership(project, sources);
}

function removeProjectMemberSource(project: OrgProject, memberId: string, source: string): OrgProject {
  const sources: NonNullable<OrgProject['memberSources']> = {
    ...(project.memberSources ??
      Object.fromEntries((project.memberIds ?? []).map((id) => [id, { direct: true }] as const))),
  };
  const current = sources[memberId];
  if (!current) return project;
  const isLinkedTeam = source !== 'direct' && Boolean(project.teamIds?.includes(source));
  if (source === 'direct') {
    if (!current.direct) return project;
    const next = { ...current, direct: false };
    if ((next.teamIds?.length ?? 0) > 0) sources[memberId] = next;
    else delete sources[memberId];
  } else if (current.teamIds?.includes(source)) {
    const next = { ...current, teamIds: current.teamIds.filter((t) => t !== source) };
    if (next.direct || next.teamIds.length) sources[memberId] = next;
    else delete sources[memberId];
  } else if (isLinkedTeam && !current.teamIds?.length) {
    delete sources[memberId];
  } else {
    return project;
  }
  return normalizeMembership(project, sources);
}

function resolveMemberMatchesRef(member: OrgAgentMember | null | undefined, ref: string): boolean {
  if (!member) return false;
  const normalized = ref.trim().toLowerCase();
  return (
    member.id.toLowerCase() === normalized ||
    member.canonicalAgentId.toLowerCase() === normalized ||
    member.name.trim().toLowerCase() === normalized
  );
}

function mergeMemberSkills(
  currentSkills: string[] | undefined,
  opts: { skills?: unknown[]; addSkills?: unknown[]; removeSkills?: unknown[] }
): string[] {
  let next = Array.isArray(currentSkills) ? currentSkills.map((s) => String(s).trim()).filter(Boolean) : [];
  if (Array.isArray(opts.skills)) {
    next = [];
    for (const s of opts.skills) {
      const val = String(s).trim();
      if (val && !next.some((e) => e.toLowerCase() === val.toLowerCase())) next.push(val);
    }
  }
  if (Array.isArray(opts.addSkills)) {
    for (const s of opts.addSkills) {
      const val = String(s).trim();
      if (val && !next.some((e) => e.toLowerCase() === val.toLowerCase())) next.push(val);
    }
  }
  if (Array.isArray(opts.removeSkills)) {
    const remove = new Set(opts.removeSkills.map((s) => String(s).trim().toLowerCase()).filter(Boolean));
    next = next.filter((s) => !remove.has(s.toLowerCase()));
  }
  return next;
}

function resolveScopedMember(state: OrgState, memberRef: string, meta?: OrgStateToolMeta): OrgAgentMember {
  const ref = memberRef.trim();
  if (!ref) throw new Error('Member reference ("memberId") is required.');
  const callerRole = meta?.role ? String(meta.role).trim() : undefined;
  const metaDeptId = meta?.deptId ? String(meta.deptId).trim() : undefined;
  const deptScoped = (callerRole === 'department_head' || callerRole === 'team_lead') && Boolean(metaDeptId);

  let found = state.members.find((m) => resolveMemberMatchesRef(m, ref));
  let foundDeptId: string | null | undefined = found?.departmentId;
  if (!found) {
    for (const dept of state.hierarchy.departments) {
      for (const team of flattenTeams(dept.teams)) {
        const match = [
          team.teamLeadAgent,
          team.hrCoordinatorAgent,
          ...(team.specialistMembers || []),
          ...(team.members || []),
        ].find((m) => resolveMemberMatchesRef(m, ref));
        if (match) {
          found = match;
          foundDeptId = match.departmentId ?? dept.id;
          break;
        }
      }
      if (found) break;
    }
  }
  if (!found) {
    const names = collectOrgMembers(state.hierarchy, state.members)
      .map((m) => m.name)
      .filter(Boolean);
    throw new Error(
      `Member "${ref}" not found in the organization.${names.length ? ` Available teammates: ${names.join(', ')}.` : ''}`
    );
  }
  if (deptScoped && metaDeptId) {
    const inTeamOf = (deptIdToCheck: string) =>
      state.hierarchy.departments
        .find((d) => d.id === deptIdToCheck)
        ?.teams.some((t) =>
          flattenTeams([t]).some((ft) =>
            [ft.teamLeadAgent, ft.hrCoordinatorAgent, ...(ft.specialistMembers || []), ...(ft.members || [])].some(
              (m) => resolveMemberMatchesRef(m, found!.id)
            )
          )
        );
    if (
      (foundDeptId && foundDeptId !== metaDeptId) ||
      (foundDeptId !== metaDeptId && !inTeamOf(metaDeptId) && inTeamOf(foundDeptId ?? ''))
    ) {
      throw new Error(
        `Access denied: ${callerRole} cannot modify member "${found.name}" outside department "${metaDeptId}".`
      );
    }
  }
  return found;
}

async function applyMemberPatch(
  state: OrgState,
  memberRef: string,
  args: Record<string, unknown>,
  meta?: OrgStateToolMeta
): Promise<OrgAgentMember> {
  const found = resolveScopedMember(state, memberRef, meta);
  const patch: Partial<OrgAgentMember> = {
    skills: mergeMemberSkills(found.skills, {
      skills: Array.isArray(args.skills) ? args.skills : undefined,
      addSkills: Array.isArray(args.addSkills) ? args.addSkills : undefined,
      removeSkills: Array.isArray(args.removeSkills) ? args.removeSkills : undefined,
    }),
  };
  if (typeof args.name === 'string' && args.name.trim()) patch.name = args.name.trim();
  if (typeof args.role === 'string' && args.role.trim()) patch.role = args.role.trim();
  if (args.title !== undefined) patch.title = args.title ? String(args.title).trim() : undefined;
  if (args.systemPrompt !== undefined) patch.systemPrompt = String(args.systemPrompt);
  if (args.assistant_backend !== undefined)
    patch.assistant_backend = args.assistant_backend ? String(args.assistant_backend).trim() : undefined;
  if (args.linkedAssistantId !== undefined)
    patch.linkedAssistantId = args.linkedAssistantId ? String(args.linkedAssistantId).trim() : undefined;
  if (args.workspacePath !== undefined)
    patch.workspacePath = args.workspacePath ? String(args.workspacePath).trim() : null;
  if (args.model !== undefined) {
    if (typeof args.model === 'string') patch.model = args.model.trim() ? { modelId: args.model.trim() } : undefined;
    else if (args.model && typeof args.model === 'object') patch.model = args.model as OrgAgentMember['model'];
    else patch.model = undefined;
  }
  const targetId = found.id;
  const targetCanonical = found.canonicalAgentId;
  const matches = (m: OrgAgentMember | null | undefined): boolean =>
    Boolean(m && (m.id === targetId || m.canonicalAgentId === targetCanonical));

  let updated: OrgAgentMember = { ...found, ...patch, id: found.id };
  const nextMembers = state.members.map((m) => {
    if (!matches(m)) return m;
    updated = { ...m, ...patch, id: m.id };
    return updated;
  });
  state.members = nextMembers;

  let hierarchyChanged = false;
  const nextDepartments = state.hierarchy.departments.map((dept) => ({
    ...dept,
    teams: mapTeamsRecursive(dept.teams, (team) => {
      const leadMatch = matches(team.teamLeadAgent);
      const hrMatch = matches(team.hrCoordinatorAgent);
      const specMatch = (team.specialistMembers || []).some(matches);
      const flatMatch = (team.members || []).some(matches);
      if (!leadMatch && !hrMatch && !specMatch && !flatMatch) return team;
      hierarchyChanged = true;
      return {
        ...team,
        teamLeadAgent: leadMatch ? { ...team.teamLeadAgent, ...patch, id: team.teamLeadAgent.id } : team.teamLeadAgent,
        hrCoordinatorAgent:
          hrMatch && team.hrCoordinatorAgent
            ? { ...team.hrCoordinatorAgent, ...patch, id: team.hrCoordinatorAgent.id }
            : team.hrCoordinatorAgent,
        specialistMembers: (team.specialistMembers || []).map((m) =>
          matches(m) ? Object.assign(m, patch, { id: m.id }) : m
        ),
        ...(team.members ? { members: team.members.map((m) => (matches(m) ? { ...m, ...patch, id: m.id } : m)) } : {}),
        lastActiveAt: Date.now(),
      };
    }),
  }));
  state.hierarchy = {
    ...state.hierarchy,
    departments: hierarchyChanged ? nextDepartments : state.hierarchy.departments,
    lastUpdated: Date.now(),
  };
  await persistState(state, { members: nextMembers, hierarchy: state.hierarchy });
  return updated;
}

function normalizeKnowledgeRepoIds(args: Record<string, unknown>): string[] {
  return Array.from(
    new Set(
      [
        ...(args.knowledgeRepoId ? [String(args.knowledgeRepoId).trim()] : []),
        ...(Array.isArray(args.knowledgeRepoIds) ? args.knowledgeRepoIds.map((id) => String(id).trim()) : []),
        ...(Array.isArray(args.addKnowledgeRepoIds) ? args.addKnowledgeRepoIds.map((id) => String(id).trim()) : []),
      ].filter(Boolean)
    )
  );
}

async function assignKnowledgeReposToMember(
  memberId: string,
  repoIds: string[],
  opts?: { replace?: boolean; whenToUseHint?: string }
): Promise<string[]> {
  if (repoIds.length === 0 && !opts?.replace) return [];
  const memberKey = `org:${memberId}`;
  for (const repoId of repoIds) {
    await knowledgeRepoService.setTrustStatus(repoId, 'trusted').catch((): null => null);
  }
  const existing = opts?.replace ? undefined : knowledgeRepoService.getAssignment(memberKey);
  const mergedIds = opts?.replace
    ? Array.from(new Set(repoIds))
    : Array.from(new Set([...(existing?.repoIds || []), ...repoIds]));
  await knowledgeRepoService.setAssignment(memberKey, {
    repoIds: mergedIds,
    whenToUseHint: opts?.whenToUseHint?.trim() || existing?.whenToUseHint,
  });
  return mergedIds;
}

type AssistantRecord = {
  id: string;
  name?: string;
  description?: string;
  source?: string;
  enabled?: boolean;
  team_selectable?: boolean;
  enabled_skills?: string[];
  custom_skill_names?: string[];
  models?: string[];
  agent_id?: string;
  agent?: { type?: string; acp_backend?: string };
};

async function listAssistantsFromBackend(): Promise<AssistantRecord[]> {
  return (await orgBackendJson<AssistantRecord[]>('/api/assistants')) ?? [];
}

async function createBackendProjectTeam(params: {
  name: string;
  workspacePath: string;
  description?: string;
}): Promise<string | undefined> {
  try {
    const created = await orgBackendJson<{ id?: string }>('/api/teams', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: params.name, workspace: params.workspacePath, description: params.description }),
    });
    return created.id;
  } catch {
    return undefined;
  }
}

async function sendBackendTeamMessage(teamId: string, input: string): Promise<void> {
  await orgBackendJson(`/api/teams/${encodeURIComponent(teamId)}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ input }),
  });
}

function projectRosterIds(project: OrgProject, state: OrgState): string[] {
  const ids = new Set<string>(project.memberIds ?? []);
  if (project.leadAssistantId) ids.add(project.leadAssistantId);
  for (const teamId of project.teamIds ?? []) {
    for (const dept of state.hierarchy.departments) {
      const found = findTeamInList(dept.teams, teamId);
      if (found) {
        ids.add(found.team.teamLeadAgent.id);
        for (const m of found.team.specialistMembers ?? []) ids.add(m.id);
      }
    }
  }
  return [...ids];
}

function resolveProjectHeadMember(project: OrgProject, state: OrgState): OrgAgentMember | undefined {
  const people = collectOrgMembers(state.hierarchy, state.members);
  return (
    people.find((m) => m.id === project.leadAssistantId || m.canonicalAgentId === project.leadAssistantId) ||
    people.find((m) => projectRosterIds(project, state).includes(m.id)) ||
    state.hierarchy.departments.find((d) => d.id === project.departmentId)?.departmentCeoAgent
  );
}

async function markApprovedLineupUsed(
  state: OrgState,
  record: OrgState['approvedLineups'][number],
  projectId?: string
): Promise<void> {
  const patched = state.approvedLineups.map((r) =>
    r.id === record.id ? { ...r, usedAt: Date.now(), projectId: r.projectId ?? projectId } : r
  );
  await enqueueMutation(async () => {
    await orgStorageService.saveData('aionui:org-approved-lineups', JSON.stringify(patched));
  });
}

async function dispatchAssignTask(
  state: OrgState,
  args: Record<string, unknown>,
  meta?: OrgStateToolMeta,
  trackRun = false
): Promise<unknown> {
  const taskText = String(args.text || args.task || '').trim();
  if (!taskText) throw new Error('assign_task requires "text" (or "task").');

  const routingState = {
    hierarchy: state.hierarchy,
    projects: state.projects,
  };

  // New routing contract path (Phase 4)
  let routingContract: OrgRoutingContract | null = null;
  if (args.routing_contract) {
    routingContract = args.routing_contract as OrgRoutingContract;
  } else if (args.team_id) {
    // Direct team routing
    routingContract = createDirectTeamContract(String(args.team_id));
  } else if (args.department_id && !args.project_id) {
    // Department-led routing (target department, let it pick a team)
    routingContract = createDepartmentLedContract(
      String(args.department_id),
      args.prefer_team_id as string | undefined
    );
  } else if (args.department_id && args.project_id) {
    // Explicit department + project = ceo-default fallback for department
    routingContract = createCeoDefaultContract(String(args.department_id));
  }

  if (routingContract) {
    const resolution = resolveOrgRouting(routingState, routingContract);

    if (resolution.kind === 'team') {
      // Direct or department-led team routing
      const department = state.hierarchy.departments.find((entry) => entry.id === resolution.departmentId);
      const team =
        department && resolution.teamId ? findTeamInList(department.teams, resolution.teamId)?.team : undefined;
      if (!department || !team) throw new Error(`Organization team "${resolution.teamId}" was not found.`);
      if (
        (meta?.role === 'department_head' || meta?.role === 'team_lead') &&
        meta.deptId &&
        meta.deptId !== department.id
      ) {
        throw new Error(`Access denied: this assignment targets a team outside department "${meta.deptId}".`);
      }
      const backendTeamId = team.backendTeamId;

      if (meta?.runId) {
        emitOrgEvent('org.directiveActivity', {
          runId: meta.runId,
          phase: 'delegating',
          target: team.name,
        });
      }

      const requestedFolder = args.target_path || args.targetPath;
      let executionFolder = team.workspacePath ?? undefined;
      if (typeof requestedFolder === 'string' && requestedFolder.trim()) {
        const requested = requestedFolder.trim();
        if (!isWithinCheckout(team.workspacePath ?? '', requested)) {
          throw new Error(
            `Access denied: "${requested}" is outside team "${team.name}" authorized folder "${team.workspacePath ?? ''}".`
          );
        }
        executionFolder = requested;
      }

      const orgRepoTeam = await orgRepoTeamService.getRepoTeam(team.id);
      if (orgRepoTeam) {
        // The executor enforces a scope boundary. Make sure the team's own authorized
        // checkout is inside it; fail closed (never grant) when it is not.
        const checkoutCheck = await assertWithinScope(orgRepoTeam.checkoutPath, team.workspacePath ?? '');
        if (!checkoutCheck.allowed) {
          throw new Error(
            `Repo team "${orgRepoTeam.name}" checkout "${orgRepoTeam.checkoutPath}" is outside its organization folder "${
              team.workspacePath ?? ''
            }"; resolve the folder grant/boundary with the folder-boundary owner before dispatching.`
          );
        }
      }

      // Persist the configured team workspace as the boundary on first use.
      // A prior boundary always wins; the requested folder must fit inside it.
      const boundary = await orgFolderBoundaryService.ensureConfiguredBoundary(team.id, team.workspacePath);
      const folderValidation = await orgFolderBoundaryService.validatePath(
        team.id,
        executionFolder ?? boundary.rootPath
      );
      if (!folderValidation.valid) {
        throw new Error(folderValidation.reason ?? `Folder is outside team "${team.id}" boundary.`);
      }

      const created = await orgTaskService.createTask({
        title: taskText.split('\n')[0].slice(0, 140).trim(),
        description: taskText,
        projectId: team.linkedProjectId ?? null,
        departmentId: department.id,
        teamId: team.id,
        ownerMemberId: team.teamLeadAgent.id,
        ownerName: team.teamLeadAgent.name,
        routingContract,
        backendTeamId: backendTeamId ?? null,
        status: 'planned',
        actorId: meta?.agentId || null,
        actorName: meta?.role || 'agent',
        actorKind: 'agent',
      });
      const result = await executeDirective({
        directive: `${taskText}\n\n[org-task:${created.id}]`,
        depth: (meta?.depth ?? 0) + 1,
        departmentId: department.id,
        teamId: team.id,
        folderPath: executionFolder,
        targetType: 'team_lead',
        targetId: team.teamLeadAgent.id,
        fromNodeId: meta?.agentId ?? state.hierarchy.rootCeo.ceoAgent.id,
        toNodeId: team.id,
        parentDirectiveId: meta?.directiveId,
        workerProfile: 'worker' as const,
        idempotencyKey: created.id,
        runStep: runOrgDirectiveStep,
      }).catch((error: unknown) => ({
        success: false,
        status: 'failed' as const,
        summary: error instanceof Error ? error.message : String(error),
        runId: created.id,
        conversationId: undefined as string | undefined,
      }));
      const summary =
        result.status === 'queued'
          ? 'The Organization executor is at capacity. The assignment could not start.'
          : result.summary;
      await orgTaskService.updateTask({
        id: created.id,
        status: result.success ? 'ready_for_review' : 'blocked',
        blockerReason: result.success ? null : summary,
        // Durable receiving-chat link: reopening the task must attach to the run's
        // own conversation. Stays null when the run never reached the backend.
        conversationId: result.conversationId,
        actorId: meta?.agentId || null,
        actorName: meta?.role || 'agent',
        actorKind: 'agent',
      });
      emitOrgEvent('org.stateChanged', { timestamp: Date.now() });
      return {
        success: result.success,
        dispatched: result.success,
        target: team.id,
        targetName: team.name,
        task: taskText,
        conversationId: result.conversationId,
        projectId: team.linkedProjectId ?? null,
        departmentId: department.id,
        backendTeamId,
        orgTaskId: created.id,
        runId: result.status === 'queued' ? undefined : result.runId,
        status: result.success ? 'delegated' : 'error',
        error: result.success ? undefined : summary,
        summary,
        routing: { resolution: resolution.mode, teamId: team.id },
      };
    }

    if (resolution.kind === 'member') {
      // Department head or explicit member
      const member = state.members.find((m) => m.id === resolution.memberId);
      if (!member) {
        return {
          success: false,
          error: `Member ${resolution.memberId} not found`,
          dispatched: false,
          target: resolution.memberId!,
          task: taskText,
          status: 'error',
        };
      }

      // Execute directive to member
      const depth = (meta?.depth ?? 0) + 1;
      if (depth > MAX_DELEGATION_DEPTH) {
        throw new Error(`Maximum delegation depth (${MAX_DELEGATION_DEPTH}) exceeded.`);
      }

      const directiveId = `assign-${createHash('sha256')
        .update(JSON.stringify([meta?.runId, member.id, taskText]))
        .digest('hex')
        .slice(0, 24)}`;

      if (meta?.runId) {
        emitOrgEvent('org.directiveActivity', { runId: meta.runId, phase: 'delegating', target: member.name });
      }

      const directive = {
        directive: taskText,
        depth,
        departmentId: member.departmentId ?? null,
        targetType: 'member' as const,
        targetId: member.id,
        fromNodeId: meta?.agentId ?? member.id,
        toNodeId: member.id,
        workerProfile: 'worker' as const,
      };

      const response = trackRun
        ? await executeDirective({
            ...directive,
            parentDirectiveId: meta?.directiveId,
            fromNodeId: meta?.agentId ?? member.id,
            idempotencyKey: directiveId,
            runStep: runOrgDirectiveStep,
          })
        : await runOrgDirectiveStep({
            ...directive,
            runId: `run-${directiveId}`,
            signal: new AbortController().signal,
          });

      const succeeded =
        response.success && Boolean(response.summary.trim()) && !/\[(?:Inference )?Error:/.test(response.summary);

      return {
        success: succeeded,
        dispatched: true,
        target: member.id,
        targetName: member.name,
        task: taskText,
        projectId: null,
        ...(succeeded
          ? { response: response.summary, status: 'completed' }
          : { error: response.summary, status: 'error' }),
        routing: {
          resolution: resolution.mode,
          memberId: resolution.memberId,
        },
      };
    }

    if (resolution.kind === 'project') {
      // Direct project routing - delegate to project head
      const project = state.projects.find((p) => p.id === resolution.projectId);
      if (!project) {
        return {
          success: false,
          error: `Project ${resolution.projectId} not found`,
          dispatched: false,
          target: resolution.projectId!,
          task: taskText,
          status: 'error',
        };
      }

      // Use existing project delegation logic
      const matchedProj = project;
      const backendTeamId = matchedProj.backendTeamId;
      const memberId = String(args.member_id || '').trim();
      const hasLineupArg = Boolean(args.approved_lineup_id || args.approved_lineup);
      let matchedRecord: OrgState['approvedLineups'][number] | undefined;
      let enrichedText = taskText;

      if (hasLineupArg) {
        const lineupId =
          typeof args.approved_lineup_id === 'string' && args.approved_lineup_id.trim()
            ? args.approved_lineup_id.trim()
            : undefined;
        if (lineupId) {
          matchedRecord = state.approvedLineups.find((r) => r.id === lineupId);
        } else if (args.approved_lineup) {
          matchedRecord = state.approvedLineups.find((record) => {
            try {
              return JSON.stringify(record.lineup) === JSON.stringify(args.approved_lineup);
            } catch {
              return false;
            }
          });
        }
        const expired = matchedRecord ? Date.now() - matchedRecord.approvedAt > 24 * 60 * 60 * 1000 : true;
        const mismatch = Boolean(
          matchedRecord?.projectId && matchedProj.id && matchedRecord.projectId !== matchedProj.id
        );
        if (!matchedRecord || expired || mismatch) {
          return {
            success: false,
            error: 'approved_lineup not recognized: ask the user to approve the lineup again',
            dispatched: false,
            target: matchedProj.id,
            targetName: matchedProj.name,
            projectId: matchedProj.id,
            status: 'error',
          };
        }
        const stored = matchedRecord.lineup;
        let approvalStr = '';
        if (Array.isArray(stored)) {
          approvalStr = stored
            .map((item) => {
              if (typeof item === 'string') return item.startsWith('User approved:') ? item : `User approved: ${item}`;
              if (item && typeof item === 'object') {
                const rec = item as { name?: string; assistant?: string; assistant_id?: string; role?: string };
                return `User approved: add ${rec.name || 'Specialist'} using ${rec.assistant || rec.assistant_id || rec.role || 'default'}`;
              }
              return 'User approved: add member';
            })
            .join('\n');
        } else if (typeof stored === 'string') {
          approvalStr = stored.startsWith('User approved:') ? stored : `User approved: ${stored}`;
        }
        if (approvalStr) enrichedText = `${enrichedText}\n\n${approvalStr}`;
      }

      if (
        matchedProj &&
        (memberId ||
          !backendTeamId ||
          (!hasLineupArg && (matchedProj.memberSources || !(matchedProj.teamIds?.length ?? 0))))
      ) {
        const people = collectOrgMembers(state.hierarchy, state.members);
        const roster = projectRosterIds(matchedProj, state);
        const callerId = meta?.agentId;
        const agent = memberId ? people.find((p) => p.id === memberId) : resolveProjectHeadMember(matchedProj, state);
        if (!agent || agent.id === callerId || (memberId && !roster.includes(memberId))) {
          throw new Error('Select a teammate assigned to this project or one of their assistants.');
        }
        const caller = callerId ? people.find((p) => p.id === callerId) : undefined;
        if (caller && roster.includes(callerId!) && agent.reportsToMemberId !== callerId) {
          throw new Error('A teammate can delegate only to their direct assistants.');
        }
        const workspace = matchedProj.workspacePath || matchedProj.path;
        if (!workspace || matchedProj.status === 'dormant') throw new Error('The project has no active workspace.');
        const depth = (meta?.depth ?? 0) + 1;
        if (depth > MAX_DELEGATION_DEPTH) {
          throw new Error(`Maximum delegation depth (${MAX_DELEGATION_DEPTH}) exceeded.`);
        }
        const directiveId = `assign-${createHash('sha256')
          .update(JSON.stringify([meta?.runId, matchedProj.id, agent.id, enrichedText]))
          .digest('hex')
          .slice(0, 24)}`;
        if (meta?.runId) {
          emitOrgEvent('org.directiveActivity', { runId: meta.runId, phase: 'delegating', target: agent.name });
        }
        const directive = {
          directive: enrichedText,
          depth,
          projectId: matchedProj.id,
          departmentId: matchedProj.departmentId,
          targetType: 'member' as const,
          targetId: agent.id,
          fromNodeId: callerId,
          toNodeId: agent.id,
          workerProfile: 'worker' as const,
        };
        const response = trackRun
          ? await executeDirective({
              ...directive,
              parentDirectiveId: meta?.directiveId,
              fromNodeId: callerId ?? matchedProj.id,
              idempotencyKey: directiveId,
              runStep: runOrgDirectiveStep,
            })
          : await runOrgDirectiveStep({
              ...directive,
              runId: `run-${directiveId}`,
              signal: new AbortController().signal,
            });
        const succeeded =
          response.success && Boolean(response.summary.trim()) && !/\[(?:Inference )?Error:/.test(response.summary);
        if (succeeded && matchedRecord) await markApprovedLineupUsed(state, matchedRecord, matchedProj.id);
        return {
          success: succeeded,
          dispatched: succeeded,
          target: agent.id,
          targetName: agent.name,
          task: enrichedText,
          projectId: matchedProj.id,
          ...(succeeded
            ? { response: response.summary, status: 'completed' }
            : { error: response.summary, status: 'error' }),
          routing: {
            resolution: resolution.mode,
            projectId: resolution.projectId,
          },
        };
      }

      if (backendTeamId) {
        try {
          const summary = await orgBackendJson<{ instructions?: string }>(
            `/api/teams/${encodeURIComponent(backendTeamId)}/knowledge`
          ).catch((): { instructions?: string } => ({}));
          const teamInput = summary.instructions ? `${summary.instructions}\n\n---\n${enrichedText}` : enrichedText;
          if (meta?.runId) {
            emitOrgEvent('org.directiveActivity', { runId: meta.runId, phase: 'delegating', target: matchedProj.name });
          }
          await sendBackendTeamMessage(backendTeamId, teamInput);
        } catch (err) {
          return {
            success: false,
            error: err instanceof Error ? err.message : String(err),
            dispatched: false,
            target: matchedProj.id,
            targetName: matchedProj.name,
            task: enrichedText,
            projectId: matchedProj.id,
            backendTeamId,
            status: 'error',
          };
        }
      }

      if (matchedRecord) {
        await markApprovedLineupUsed(state, matchedRecord, matchedProj.id);
      }

      emitOrgEvent('org.runProgress', {
        nodeId: matchedProj.id,
        status: 'delegating',
        message: `Delegated task to ${matchedProj.name}: ${enrichedText}`,
        timestamp: Date.now(),
      });

      let trackedTaskId: string | undefined;
      if (!args.skip_org_task) {
        try {
          const titleLine = taskText.split('\n')[0].slice(0, 140).trim();
          const ownerMember = memberId ? state.members.find((m) => m.id === memberId) : undefined;
          const created = await orgTaskService.createTask({
            title: titleLine,
            description: taskText.length > titleLine.length ? taskText : undefined,
            projectId: matchedProj.id,
            departmentId: matchedProj.departmentId,
            ownerMemberId: ownerMember?.id ?? (memberId || null),
            ownerName: ownerMember?.name ?? null,
            backendTeamId: backendTeamId ?? null,
            status: 'in_progress',
            actorId: meta?.agentId || null,
            actorName: meta?.role || 'agent',
            actorKind: 'agent',
          });
          trackedTaskId = created.id;
          emitOrgEvent('org.stateChanged', { timestamp: Date.now() });
        } catch {
          // Optional task tracking must not fail delegation.
        }
      }

      return {
        success: true,
        dispatched: true,
        target: matchedProj.id,
        targetName: matchedProj.name,
        task: enrichedText,
        projectId: matchedProj.id,
        backendTeamId,
        orgTaskId: trackedTaskId,
        status: backendTeamId ? 'dispatched_to_team' : 'delegated',
        routing: {
          resolution: resolution.mode,
          projectId: resolution.projectId,
        },
      };
    }
  }

  // Legacy path: target by ID or name (deprecated - kept for backward compatibility)
  const target = String(args.project_id || args.target || meta?.projectId || '').trim();
  if (!target) {
    return {
      success: false,
      error: 'assign_task requires "target" (department/project ID) or "team_id" or "routing_contract"',
      dispatched: false,
      status: 'error',
    };
  }

  const dept = state.hierarchy.departments.find(
    (d) => d.id === target || d.name.toLowerCase() === target.toLowerCase()
  );
  const proj = state.projects.find((p) => p.id === target || p.name.toLowerCase() === target.toLowerCase());
  if (!dept && !proj) {
    return {
      success: false,
      error: `No department or project found for target: ${target}`,
      dispatched: false,
      target,
      targetName: target,
      status: 'error',
    };
  }

  const matchedProj =
    proj ||
    (args.projectId ? state.projects.find((p) => p.id === String(args.projectId).trim()) : undefined) ||
    (args.project_id ? state.projects.find((p) => p.id === String(args.project_id).trim()) : undefined);
  const isTargetingProject = Boolean(
    proj || args.projectId || args.project_id || state.projects.some((p) => p.id === (dept ? dept.id : proj!.id))
  );
  const resolvedProjectId =
    matchedProj?.id ||
    (args.projectId ? String(args.projectId) : undefined) ||
    (args.project_id ? String(args.project_id) : undefined);
  const backendTeamId = matchedProj?.backendTeamId;
  const memberId = String(args.member_id || '').trim();

  if (matchedProj && meta?.projectId && matchedProj.id !== meta.projectId)
    throw new Error('The task target is outside this project session.');
  if (
    matchedProj &&
    meta?.deptId &&
    ['department_head', 'team_lead'].includes(meta.role || '') &&
    matchedProj.departmentId !== meta.deptId
  ) {
    throw new Error('The task target is outside this department.');
  }
  if (memberId && !matchedProj) throw new Error('A project is required to delegate to a teammate.');
  if (isTargetingProject && !matchedProj) throw new Error('The target project could not be resolved.');

  const hasLineupArg = Boolean(args.approved_lineup_id || args.approved_lineup);
  let matchedRecord: OrgState['approvedLineups'][number] | undefined;
  let enrichedText = taskText;

  if (hasLineupArg) {
    const lineupId =
      typeof args.approved_lineup_id === 'string' && args.approved_lineup_id.trim()
        ? args.approved_lineup_id.trim()
        : undefined;
    if (lineupId) {
      matchedRecord = state.approvedLineups.find((r) => r.id === lineupId);
    } else if (args.approved_lineup) {
      matchedRecord = state.approvedLineups.find((record) => {
        try {
          return JSON.stringify(record.lineup) === JSON.stringify(args.approved_lineup);
        } catch {
          return false;
        }
      });
    }
    const expired = matchedRecord ? Date.now() - matchedRecord.approvedAt > 24 * 60 * 60 * 1000 : true;
    const mismatch = Boolean(
      matchedRecord?.projectId && resolvedProjectId && matchedRecord.projectId !== resolvedProjectId
    );
    if (!matchedRecord || expired || mismatch) {
      return {
        success: false,
        error: 'approved_lineup not recognized: ask the user to approve the lineup again',
        dispatched: false,
        target: dept ? dept.id : proj!.id,
        targetName: dept ? dept.name : proj!.name,
        projectId: resolvedProjectId,
        status: 'error',
      };
    }
    const stored = matchedRecord.lineup;
    let approvalStr = '';
    if (Array.isArray(stored)) {
      approvalStr = stored
        .map((item) => {
          if (typeof item === 'string') return item.startsWith('User approved:') ? item : `User approved: ${item}`;
          if (item && typeof item === 'object') {
            const rec = item as { name?: string; assistant?: string; assistant_id?: string; role?: string };
            return `User approved: add ${rec.name || 'Specialist'} using ${rec.assistant || rec.assistant_id || rec.role || 'default'}`;
          }
          return 'User approved: add member';
        })
        .join('\n');
    } else if (typeof stored === 'string') {
      approvalStr = stored.startsWith('User approved:') ? stored : `User approved: ${stored}`;
    }
    if (approvalStr) enrichedText = `${enrichedText}\n\n${approvalStr}`;
  }

  if (
    matchedProj &&
    (memberId ||
      !backendTeamId ||
      (!hasLineupArg && (matchedProj.memberSources || !(matchedProj.teamIds?.length ?? 0))))
  ) {
    const people = collectOrgMembers(state.hierarchy, state.members);
    const roster = projectRosterIds(matchedProj, state);
    const callerId = meta?.agentId;
    const agent = memberId ? people.find((p) => p.id === memberId) : resolveProjectHeadMember(matchedProj, state);
    if (!agent || agent.id === callerId || (memberId && !roster.includes(memberId))) {
      throw new Error('Select a teammate assigned to this project or one of their assistants.');
    }
    const caller = callerId ? people.find((p) => p.id === callerId) : undefined;
    if (caller && roster.includes(callerId!) && agent.reportsToMemberId !== callerId) {
      throw new Error('A teammate can delegate only to their direct assistants.');
    }
    const workspace = matchedProj.workspacePath || matchedProj.path;
    if (!workspace || matchedProj.status === 'dormant') throw new Error('The project has no active workspace.');
    const depth = (meta?.depth ?? 0) + 1;
    if (depth > MAX_DELEGATION_DEPTH) {
      throw new Error(`Maximum delegation depth (${MAX_DELEGATION_DEPTH}) exceeded.`);
    }
    const directiveId = `assign-${createHash('sha256')
      .update(JSON.stringify([meta?.runId, matchedProj.id, agent.id, enrichedText]))
      .digest('hex')
      .slice(0, 24)}`;
    if (meta?.runId) {
      emitOrgEvent('org.directiveActivity', { runId: meta.runId, phase: 'delegating', target: agent.name });
    }
    const directive = {
      directive: enrichedText,
      depth,
      projectId: matchedProj.id,
      departmentId: matchedProj.departmentId,
      targetType: 'member' as const,
      targetId: agent.id,
      fromNodeId: callerId,
      toNodeId: agent.id,
      workerProfile: 'worker' as const,
    };
    const response = trackRun
      ? await executeDirective({
          ...directive,
          parentDirectiveId: meta?.directiveId,
          fromNodeId: callerId ?? matchedProj.id,
          idempotencyKey: directiveId,
          runStep: runOrgDirectiveStep,
        })
      : await runOrgDirectiveStep({
          ...directive,
          runId: `run-${directiveId}`,
          signal: new AbortController().signal,
        });
    const succeeded =
      response.success && Boolean(response.summary.trim()) && !/\[(?:Inference )?Error:/.test(response.summary);
    if (succeeded && matchedRecord) await markApprovedLineupUsed(state, matchedRecord, matchedProj.id);
    return {
      success: succeeded,
      dispatched: succeeded,
      target: agent.id,
      targetName: agent.name,
      task: enrichedText,
      projectId: matchedProj.id,
      ...(succeeded
        ? { response: response.summary, status: 'completed' }
        : { error: response.summary, status: 'error' }),
    };
  }

  if (backendTeamId) {
    try {
      const summary = await orgBackendJson<{ instructions?: string }>(
        `/api/teams/${encodeURIComponent(backendTeamId)}/knowledge`
      ).catch((): { instructions?: string } => ({}));
      const teamInput = summary.instructions ? `${summary.instructions}\n\n---\n${enrichedText}` : enrichedText;
      if (meta?.runId) {
        emitOrgEvent('org.directiveActivity', {
          runId: meta.runId,
          phase: 'delegating',
          target: dept ? dept.name : proj!.name,
        });
      }
      await sendBackendTeamMessage(backendTeamId, teamInput);
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
        dispatched: false,
        target: dept ? dept.id : proj!.id,
        targetName: dept ? dept.name : proj!.name,
        task: enrichedText,
        projectId: resolvedProjectId,
        backendTeamId,
        status: 'error',
      };
    }
  }

  if (dept && !matchedProj) {
    const deptHead = dept.departmentCeoAgent;
    if (!deptHead || !deptHead.id) {
      return {
        success: false,
        error: 'Department has no assigned head (departmentCeoAgent). Cannot execute task.',
        dispatched: false,
        target: dept.id,
        targetName: dept.name,
        task: enrichedText,
        status: 'error',
      };
    }
    if (meta?.runId) {
      emitOrgEvent('org.directiveActivity', { runId: meta.runId, phase: 'delegating', target: deptHead.name });
    }
    const directive = {
      directive: enrichedText,
      depth: meta?.depth ?? 0,
      departmentId: dept.id,
      targetType: 'member' as const,
      targetId: deptHead.id,
      fromNodeId: dept.id,
      toNodeId: deptHead.id,
      workerProfile: 'worker' as const,
    };
    const directiveId = createHash('sha256')
      .update(`${dept.id}:${deptHead.id}:${enrichedText}:${Date.now()}`)
      .digest('hex')
      .slice(0, 16);
    const response = await executeDirective({
      ...directive,
      parentDirectiveId: meta?.directiveId,
      fromNodeId: dept.id,
      idempotencyKey: directiveId,
      runStep: runOrgDirectiveStep,
    });
    const succeeded =
      response.success && Boolean(response.summary.trim()) && !/\[(?:Inference )?Error:/.test(response.summary);
    return {
      success: succeeded,
      dispatched: true,
      target: deptHead.id,
      targetName: deptHead.name,
      task: enrichedText,
      assignedHeadId: deptHead.id,
      started: true,
      ...(succeeded
        ? { response: response.summary, status: 'completed' }
        : { error: response.summary, status: 'error' }),
    };
  }

  if (matchedRecord) {
    await markApprovedLineupUsed(state, matchedRecord, resolvedProjectId);
  }

  emitOrgEvent('org.runProgress', {
    nodeId: dept ? dept.id : proj!.id,
    status: 'delegating',
    message: `Delegated task to ${dept ? dept.name : proj!.name}: ${enrichedText}`,
    timestamp: Date.now(),
  });

  let trackedTaskId: string | undefined;
  if (!args.skip_org_task) {
    try {
      const titleLine = taskText.split('\n')[0].slice(0, 140).trim();
      const ownerMember = memberId ? state.members.find((m) => m.id === memberId) : undefined;
      const created = await orgTaskService.createTask({
        title: titleLine,
        description: taskText.length > titleLine.length ? taskText : undefined,
        projectId: resolvedProjectId ?? null,
        departmentId: matchedProj?.departmentId ?? dept?.id ?? meta?.deptId ?? null,
        ownerMemberId: ownerMember?.id ?? (memberId || null),
        ownerName: ownerMember?.name ?? null,
        backendTeamId: backendTeamId ?? null,
        status: 'in_progress',
        actorId: meta?.agentId || null,
        actorName: meta?.role || 'agent',
        actorKind: 'agent',
      });
      trackedTaskId = created.id;
      emitOrgEvent('org.stateChanged', { timestamp: Date.now() });
    } catch {
      // Optional task tracking must not fail delegation.
    }
  }

  return {
    success: true,
    dispatched: true,
    target: dept ? dept.id : proj!.id,
    targetName: dept ? dept.name : proj!.name,
    task: enrichedText,
    projectId: resolvedProjectId,
    backendTeamId,
    orgTaskId: trackedTaskId,
    status: backendTeamId ? 'dispatched_to_team' : 'delegated',
  };
}

/**
 * Execute one org-state tool against SQLite. Throws on validation/permission
 * failures (the bridge converts to the standard error payload); returns the
 * structured success payload otherwise. Never touches the renderer.
 */
export async function executeOrgStateTool(
  tool: string,
  args: Record<string, unknown>,
  meta?: OrgStateToolMeta
): Promise<unknown> {
  // 2027 Ecosystem Mentor & CEO tools operate directly on SQLite ecosystem repositories
  // without requiring legacy org-hierarchy JSON initialization.
  const ecosystemToolResult = await tryExecuteEcosystemMentorTool(tool, args);
  if (ecosystemToolResult.handled) {
    return ecosystemToolResult.result;
  }

  const state = await loadState();
  const callerRole = meta?.role ? String(meta.role).trim() : undefined;
  const metaDeptId = meta?.deptId ? String(meta.deptId).trim() : undefined;
  const scopedDeptCheck = (targetDeptId: string, action: string) => {
    if ((callerRole === 'department_head' || callerRole === 'team_lead') && metaDeptId && targetDeptId !== metaDeptId) {
      throw new Error(
        `Access denied: ${callerRole} can only ${action} in its own department (${metaDeptId}), not "${targetDeptId}".`
      );
    }
  };

  // Background workers are the last level of delegation: the trusted bridge
  // already strips these tools, and the executor denies them again here.
  if (meta?.workerProfile === 'worker' && (tool === 'assign_task' || tool === 'assign_parallel_tasks')) {
    throw new Error('A background worker cannot delegate further: subteams are the last level of delegation.');
  }

  switch (tool) {
    case 'resolve_knowledge_targets': {
      const refs = [
        ...(args.memberId ? [String(args.memberId).trim()] : []),
        ...(Array.isArray(args.memberIds) ? args.memberIds.map((id: unknown) => String(id).trim()) : []),
      ].filter(Boolean);
      const members = new Map<string, { id: string; name: string; memberKey: string }>();
      for (const ref of refs) {
        const member = resolveScopedMember(state, ref, meta);
        members.set(member.id, { id: member.id, name: member.name, memberKey: `org:${member.id}` });
      }
      let project: { id: string; name: string; memberKey: string; workspacePath?: string } | null = null;
      const projectRef = args.projectId ? String(args.projectId).trim() : '';
      if (projectRef) {
        const proj = state.projects.find(
          (p) => p.id === projectRef || p.name.trim().toLowerCase() === projectRef.toLowerCase()
        );
        if (!proj) throw new Error(`Project "${projectRef}" not found.`);
        scopedDeptCheck(proj.departmentId, 'attach knowledge to projects');
        project = {
          id: proj.id,
          name: proj.name,
          memberKey: `project:${proj.id}`,
          workspacePath: proj.workspacePath || undefined,
        };
      }
      return { members: [...members.values()], project };
    }

    case 'find_owner': {
      const query = String(args.query || args.topic || args.path || '').trim();
      if (!query)
        return { success: false, error: 'find_owner requires "query" (a topic, artifact name, or folder path).' };
      const q = query.toLowerCase();
      const matches = state.hierarchy.departments
        .filter(
          (d) =>
            d.name.toLowerCase().includes(q) ||
            (d.description || '').toLowerCase().includes(q) ||
            (d.workspacePath || '').toLowerCase().includes(q) ||
            state.projects.some((p) => p.departmentId === d.id && p.name.toLowerCase().includes(q))
        )
        .map((d) => ({
          departmentId: d.id,
          departmentName: d.name,
          ownerName: d.departmentCeoAgent.name,
          workspacePath: d.workspacePath,
        }));
      return {
        success: true,
        query,
        matches,
        message:
          matches.length > 0
            ? `Found ${matches.length} owning department(s). Contact the named owner and read only that folder.`
            : 'No department owns this topic. Ask the user or the Root CEO before searching further.',
      };
    }

    case 'list_org': {
      const memberMap = new Map<
        string,
        { id: string; name: string; role: string; skills?: string[]; reportsToMemberId?: string }
      >();
      for (const m of collectOrgMembers(state.hierarchy, state.members)) {
        if (m?.id) {
          memberMap.set(m.id, {
            id: m.id,
            name: m.name,
            role: m.role,
            skills: m.skills,
            reportsToMemberId: m.reportsToMemberId,
          });
        }
      }
      const departments = state.hierarchy.departments.map((d) => ({
        id: d.id,
        name: d.name,
        workspacePath: d.workspacePath,
        description: d.description,
        teams: flattenTeams(d.teams).map((t) => ({
          id: t.id,
          name: t.name,
          specialistMembers: (t.specialistMembers || []).map((sm) => ({ id: sm.id, name: sm.name, role: sm.role })),
        })),
        projects: state.projects
          .filter((p) => p.departmentId === d.id)
          .map((p) => ({
            id: p.id,
            name: p.name,
            workspacePath: p.workspacePath,
            goal: p.goal,
            memberIds: p.memberIds || [],
            delegationRosterIds: projectRosterIds(p, state),
          })),
      }));
      const members = [...memberMap.values()];
      return {
        masterRoot: state.hierarchy.rootCeo.workspacePath || null,
        departments,
        projects: state.projects.map((p) => ({
          id: p.id,
          name: p.name,
          departmentId: p.departmentId,
          workspacePath: p.workspacePath,
          goal: p.goal,
          memberIds: p.memberIds || [],
          delegationRosterIds: projectRosterIds(p, state),
        })),
        members,
        departmentsCount: departments.length,
        projectsCount: state.projects.length,
        membersCount: members.length,
      };
    }

    case 'move_department': {
      if (meta?.role !== 'ceo') throw new Error('Only the Root CEO can move a department.');
      return enqueueMutation(async () => {
        const deptId = String(args.departmentId || '');
        const folder = String(args.folder || '').trim();
        const dept = state.hierarchy.departments.find((d) => d.id === deptId);
        if (!dept) throw new Error(`Department "${deptId}" not found.`);
        if (!folder) throw new Error('move_department requires "folder".');
        const masterRoot = state.hierarchy.rootCeo.workspacePath || (await getMasterRoot()) || undefined;
        if (!masterRoot) throw new Error('Cannot move department: No master root configured (fail closed).');
        const resolvedFolder = await ensureFolderWithinBoundary(folder, masterRoot, 'department');
        const oldFolder = dept.workspacePath;
        const rebase = (p?: string | null): string | undefined => {
          if (!p || !oldFolder) return p || undefined;
          const normalizedOld = oldFolder.replace(/\\/g, '/').replace(/\/+$/, '');
          const normalized = p.replace(/\\/g, '/');
          return normalized.toLowerCase().startsWith(normalizedOld.toLowerCase())
            ? resolvedFolder + normalized.slice(normalizedOld.length)
            : p;
        };
        state.hierarchy = {
          ...state.hierarchy,
          lastUpdated: Date.now(),
          departments: state.hierarchy.departments.map((d) =>
            d.id === deptId
              ? {
                  ...d,
                  workspacePath: resolvedFolder,
                  departmentCeoAgent: { ...d.departmentCeoAgent, workspacePath: resolvedFolder },
                }
              : d
          ),
        };
        state.projects = state.projects.map((p) =>
          p.departmentId === deptId ? { ...p, workspacePath: rebase(p.workspacePath), path: rebase(p.path) } : p
        );
        await persistState(state, { hierarchy: state.hierarchy, projects: state.projects });
        return { success: true, departmentId: deptId, folder: resolvedFolder };
      });
    }

    case 'merge_departments': {
      if (meta?.role !== 'ceo') throw new Error('Only the Root CEO can merge departments.');
      return enqueueMutation(async () => {
        const sourceId = String(args.sourceDepartmentId || '');
        const targetId = String(args.targetDepartmentId || '');
        const source = state.hierarchy.departments.find((d) => d.id === sourceId);
        const target = state.hierarchy.departments.find((d) => d.id === targetId);
        if (!source || !target) throw new Error('Both source and target departments must exist.');
        if (sourceId === targetId) throw new Error('Cannot merge a department into itself.');
        state.hierarchy = {
          ...state.hierarchy,
          lastUpdated: Date.now(),
          departments: state.hierarchy.departments
            .filter((d) => d.id !== sourceId)
            .map((d) =>
              d.id === targetId
                ? Object.assign(d, {
                    teams: [...d.teams, ...source.teams],
                    linkedProjects: [...(d.linkedProjects || []), ...(source.linkedProjects || [])],
                  })
                : d
            ),
        };
        state.projects = state.projects.map((p) =>
          p.departmentId === sourceId ? { ...p, departmentId: targetId } : p
        );
        await persistState(state, { hierarchy: state.hierarchy, projects: state.projects });
        return { success: true, sourceDepartmentId: sourceId, targetDepartmentId: targetId };
      });
    }

    case 'transfer_project': {
      if (meta?.role !== 'ceo') throw new Error('Only the Root CEO can transfer projects.');
      return enqueueMutation(async () => {
        const projectId = String(args.projectId || '');
        const targetDeptId = String(args.targetDepartmentId || '');
        const project = state.projects.find((p) => p.id === projectId);
        const target = state.hierarchy.departments.find((d) => d.id === targetDeptId);
        if (!project) throw new Error(`Project "${projectId}" not found.`);
        if (!target) throw new Error(`Department "${targetDeptId}" not found.`);
        const sourceDeptId = project.departmentId;
        state.projects = state.projects.map((p) => (p.id === projectId ? { ...p, departmentId: targetDeptId } : p));
        state.hierarchy = {
          ...state.hierarchy,
          lastUpdated: Date.now(),
          departments: state.hierarchy.departments.map((d) => {
            if (d.id === sourceDeptId)
              return { ...d, linkedProjects: (d.linkedProjects || []).filter((lp) => lp.id !== projectId) };
            if (d.id === targetDeptId)
              return {
                ...d,
                linkedProjects: [
                  ...(d.linkedProjects || []),
                  { id: project.id, name: project.name, path: project.workspacePath || undefined },
                ],
              };
            return d;
          }),
        };
        await persistState(state, { hierarchy: state.hierarchy, projects: state.projects });
        return { success: true, projectId, targetDepartmentId: targetDeptId };
      });
    }

    case 'transfer_team': {
      if (meta?.role !== 'ceo') throw new Error('Only the Root CEO can transfer teams.');
      return enqueueMutation(async () => {
        const teamId = String(args.teamId || '');
        const targetDeptId = String(args.targetDepartmentId || '');
        const targetParentTeamId =
          args.targetParentTeamId === null
            ? null
            : args.targetParentTeamId !== undefined
              ? String(args.targetParentTeamId)
              : undefined;
        let moved: OrgTeamNode | undefined;
        state.hierarchy = {
          ...state.hierarchy,
          lastUpdated: Date.now(),
          departments: state.hierarchy.departments.map((d) => {
            const result = removeTeamFromTree(d.teams, teamId);
            if (result.removed) moved = result.removed;
            return result.removed ? { ...d, teams: result.teams } : d;
          }),
        };
        if (!moved) throw new Error(`Team "${teamId}" not found.`);
        const team = {
          ...moved,
          departmentId: targetDeptId,
          parentTeamId: targetParentTeamId ?? moved.parentTeamId ?? null,
        };
        state.hierarchy = {
          ...state.hierarchy,
          departments: state.hierarchy.departments.map((d) => {
            if (d.id !== targetDeptId) return d;
            return {
              ...d,
              teams: targetParentTeamId ? insertSubTeamInTree(d.teams, targetParentTeamId, team) : [...d.teams, team],
            };
          }),
        };
        await persistState(state, { hierarchy: state.hierarchy });
        return { success: true, teamId, targetDepartmentId: targetDeptId };
      });
    }

    case 'create_department': {
      const name = String(args.name || '').trim();
      const folder = String(args.folder || '').trim();
      const description = args.description ? String(args.description) : undefined;
      if (!name || !folder) throw new Error('create_department requires "name" and "folder".');
      if (state.hierarchy.departments.some((d) => d.name.toLowerCase() === name.toLowerCase())) {
        throw new Error(`A department with name "${name}" already exists.`);
      }
      const masterRoot = state.hierarchy.rootCeo.workspacePath || (await getMasterRoot()) || undefined;
      if (!masterRoot) throw new Error('Cannot create department: No master root configured (fail closed).');
      const resolvedFolder = await ensureFolderWithinBoundary(folder, masterRoot, 'department');
      const deptId = `dept-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
      const newDept: OrgDepartmentNode = {
        id: deptId,
        name,
        description,
        workspacePath: resolvedFolder,
        parentDepartmentId: null,
        lastActiveAt: null,
        teams: [],
        linkedProjects: [],
        departmentCeoAgent: {
          id: `agent-${deptId}`,
          canonicalAgentId: `c-${deptId}`,
          name: `${name} Head`,
          role: 'department_head',
          status: 'idle',
          assignedTeamIds: [],
          workspacePath: resolvedFolder,
          lastActiveAt: null,
        },
        status: 'idle',
      };
      state.hierarchy = {
        ...state.hierarchy,
        departments: [...state.hierarchy.departments, newDept],
        lastUpdated: Date.now(),
      };
      await persistState(state, { hierarchy: state.hierarchy });
      return { id: newDept.id, name: newDept.name, folder: newDept.workspacePath, created: true };
    }

    case 'delete_department': {
      if (meta?.role !== 'ceo') throw new Error('Only the Root CEO can delete departments.');
      return enqueueMutation(async () => {
        const fresh = await loadState();
        const departmentId = String(args.departmentId || '').trim();
        const force = args.force === true;
        if (!departmentId) throw new Error('delete_department requires "departmentId".');
        const dept = fresh.hierarchy.departments.find((d) => d.id === departmentId);
        if (!dept) throw new Error(`Department "${departmentId}" not found.`);
        const deptProjects = fresh.projects.filter((p) => p.departmentId === departmentId);
        const teamCount = dept.teams?.length ?? 0;
        if ((deptProjects.length > 0 || teamCount > 0) && !force) {
          throw new Error(
            `Department "${dept.name}" still has ${deptProjects.length} project(s) and ${teamCount} team(s). Transfer or delete them first, use merge_departments, or pass force: true to delete the department and all its projects/teams.`
          );
        }
        const deletedProjectIds = deptProjects.map((p) => p.id);
        const deletedProjectSet = new Set(deletedProjectIds);
        fresh.hierarchy = {
          ...fresh.hierarchy,
          departments: fresh.hierarchy.departments.filter((d) => d.id !== departmentId),
          lastUpdated: Date.now(),
        };
        fresh.projects = fresh.projects.filter((p) => !deletedProjectSet.has(p.id));
        await persistState(fresh, {
          hierarchy: fresh.hierarchy,
          projects: fresh.projects,
          deletedDepartmentIds: [departmentId],
          deletedProjectIds,
        });
        return {
          success: true,
          deleted: true,
          departmentId,
          name: dept.name,
          deletedProjectIds,
        };
      });
    }

    case 'create_project': {
      return enqueueMutation(async () => {
        const fresh = await loadState();
        const departmentId = String(args.departmentId || meta?.deptId || '').trim();
        const name = String(args.name || '').trim();
        const folder = String(args.folder || '').trim();
        const goal = args.goal ? String(args.goal) : undefined;
        const memberIds = Array.isArray(args.memberIds) ? args.memberIds.map(String) : [];
        if (!departmentId || !name || !folder)
          throw new Error('create_project requires "departmentId", "name", and "folder".');
        const dept = fresh.hierarchy.departments.find((d) => d.id === departmentId);
        if (!dept) throw new Error(`Parent department "${departmentId}" not found.`);
        scopedDeptCheck(departmentId, 'create projects');
        const masterRoot = fresh.hierarchy.rootCeo.workspacePath || (await getMasterRoot()) || undefined;
        const parentRoot = dept.workspacePath || masterRoot;
        if (!parentRoot) throw new Error('Cannot create project: No parent folder configured (fail closed).');
        const resolvedFolder = await ensureFolderWithinBoundary(folder, parentRoot, 'project');
        const normalizedTarget = normalizeFolderForCompare(resolvedFolder);
        const existing = fresh.projects.find(
          (p) =>
            p.departmentId === departmentId &&
            (normalizeFolderForCompare(p.workspacePath || p.path) === normalizedTarget ||
              p.name.trim().toLowerCase() === name.toLowerCase())
        );
        if (existing) {
          return {
            id: existing.id,
            name: existing.name,
            departmentId: existing.departmentId,
            folder: existing.workspacePath || existing.path,
            backendTeamId: existing.backendTeamId,
            created: false,
            alreadyExists: true,
          };
        }
        noteProjectCreation(meta?.runId);
        const projId = `proj-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
        const backendTeamId =
          fresh.activeScope === 'workplace'
            ? await createBackendProjectTeam({ name, workspacePath: resolvedFolder, description: goal })
            : undefined;
        const now = Date.now();
        const newProj: OrgProject = {
          id: projId,
          name,
          departmentId,
          workspacePath: resolvedFolder,
          path: resolvedFolder,
          goal,
          memberIds,
          status: 'active',
          teamIds: [],
          backendTeamId,
          mode: fresh.activeScope,
          createdAt: now,
          updatedAt: now,
        };
        fresh.projects = [...fresh.projects, newProj];
        fresh.hierarchy = {
          ...fresh.hierarchy,
          departments: fresh.hierarchy.departments.map((d) =>
            d.id === departmentId
              ? {
                  ...d,
                  linkedProjects: [
                    ...(d.linkedProjects || []),
                    { id: newProj.id, name: newProj.name, path: newProj.workspacePath || undefined },
                  ],
                }
              : d
          ),
          lastUpdated: now,
        };
        await persistState(fresh, { hierarchy: fresh.hierarchy, projects: fresh.projects });
        return {
          id: newProj.id,
          name: newProj.name,
          departmentId: newProj.departmentId,
          folder: newProj.workspacePath,
          backendTeamId: newProj.backendTeamId,
          created: true,
        };
      });
    }

    case 'delete_project': {
      if (meta?.role && meta.role !== 'ceo' && meta.role !== 'department_head') {
        throw new Error('Only the Root CEO or a Department Head can delete projects.');
      }
      return enqueueMutation(async () => {
        const fresh = await loadState();
        const projectId = String(args.projectId || '').trim();
        if (!projectId) throw new Error('delete_project requires "projectId".');
        const project = fresh.projects.find((p) => p.id === projectId);
        if (!project) throw new Error(`Project "${projectId}" not found.`);
        scopedDeptCheck(project.departmentId, 'delete projects');
        fresh.projects = fresh.projects.filter((p) => p.id !== projectId);
        fresh.hierarchy = {
          ...fresh.hierarchy,
          departments: fresh.hierarchy.departments.map((d) => ({
            ...d,
            linkedProjects: (d.linkedProjects || []).filter((lp) => lp.id !== projectId),
          })),
          lastUpdated: Date.now(),
        };
        await persistState(fresh, {
          hierarchy: fresh.hierarchy,
          projects: fresh.projects,
          deletedProjectIds: [projectId],
        });
        return {
          success: true,
          deleted: true,
          projectId,
          name: project.name,
          departmentId: project.departmentId,
        };
      });
    }

    case 'create_team': {
      const departmentId = String(args.departmentId || meta?.deptId || '').trim();
      const name = String(args.name || '').trim();
      const parentTeamId = args.parentTeamId ? String(args.parentTeamId).trim() : null;
      if (!departmentId || !name) throw new Error('create_team requires "departmentId" and "name".');
      const dept = state.hierarchy.departments.find((d) => d.id === departmentId);
      if (!dept) throw new Error(`Parent department "${departmentId}" not found.`);
      scopedDeptCheck(departmentId, 'create teams');
      if (parentTeamId) {
        const parent = findTeamInList(dept.teams, parentTeamId);
        if (!parent) throw new Error(`Parent team "${parentTeamId}" not found in department "${departmentId}".`);
        if (parent.depth >= 5)
          throw new Error(`Cannot create sub-team "${name}": maximum team nesting depth of 5 reached.`);
        const existingSub = (parent.team.subTeams ?? []).find(
          (t) => t.name.trim().toLowerCase() === name.trim().toLowerCase()
        );
        if (existingSub)
          return {
            id: existingSub.id,
            name: existingSub.name,
            departmentId: existingSub.departmentId,
            parentTeamId: existingSub.parentTeamId ?? parentTeamId,
            alreadyExisted: true,
          };
      } else {
        const existingTeam = dept.teams.find((t) => t.name.trim().toLowerCase() === name.trim().toLowerCase());
        if (existingTeam)
          return {
            id: existingTeam.id,
            name: existingTeam.name,
            departmentId: existingTeam.departmentId,
            parentTeamId: existingTeam.parentTeamId ?? null,
            alreadyExisted: true,
          };
      }
      const newTeam = createTeamShell(departmentId, name, parentTeamId);
      state.hierarchy = {
        ...state.hierarchy,
        lastUpdated: Date.now(),
        departments: state.hierarchy.departments.map((d) =>
          d.id === departmentId
            ? {
                ...d,
                teams: parentTeamId ? insertSubTeamInTree(d.teams, parentTeamId, newTeam) : [...d.teams, newTeam],
                lastActiveAt: Date.now(),
              }
            : d
        ),
      };
      await persistState(state, { hierarchy: state.hierarchy });
      return { id: newTeam.id, name: newTeam.name, departmentId, created: true };
    }

    case 'hire_member': {
      return enqueueMutation(async () => {
        const fresh = await loadState();
        const name = String(args.name || '').trim();
        const role = String(args.role || '').trim();
        const title = args.title ? String(args.title).trim() : undefined;
        const skills = Array.isArray(args.skills) ? args.skills.map(String) : [];
        const systemPrompt = args.systemPrompt ? String(args.systemPrompt) : undefined;
        let projectId = args.projectId ? String(args.projectId).trim() : undefined;
        let teamId = args.teamId ? String(args.teamId).trim() : undefined;
        const departmentId = args.departmentId ? String(args.departmentId).trim() : undefined;
        const requestedRepoIds = normalizeKnowledgeRepoIds(args);
        const whenToUseHint = args.whenToUseHint ? String(args.whenToUseHint).trim() : undefined;
        if (!name || !role) throw new Error('hire_member requires "name" and "role".');
        const effectiveDeptId = departmentId || metaDeptId;

        if (!teamId) {
          const metaTeamId = (meta as OrgStateToolMeta | undefined)?.teamId;
          if (metaTeamId) teamId = metaTeamId;
          else if (projectId) {
            const proj = fresh.projects.find((p) => p.id === projectId);
            if (proj?.teamIds?.length) teamId = proj.teamIds[0];
            else if (proj) {
              const dept = fresh.hierarchy.departments.find((d) => d.id === proj.departmentId);
              if (dept?.teams.length) {
                teamId = dept.teams[0].id;
                if (proj.teamIds && !proj.teamIds.includes(teamId)) proj.teamIds.push(teamId);
              }
            }
          }
          if (!teamId && effectiveDeptId) {
            const dept = fresh.hierarchy.departments.find((d) => d.id === effectiveDeptId);
            if (dept?.teams.length) teamId = dept.teams[0].id;
          }
        }

        const memberId = `m-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
        const memberToUse: OrgAgentMember = {
          id: memberId,
          canonicalAgentId: `c-${memberId}`,
          name,
          role,
          ...(title ? { title } : {}),
          skills,
          systemPrompt,
          status: 'idle',
          assignedTeamIds: teamId ? [teamId] : [],
          lastActiveAt: null,
          departmentId: effectiveDeptId,
        };
        fresh.members = [...fresh.members, memberToUse];

        if (teamId) {
          let teamFound = false;
          fresh.hierarchy = {
            ...fresh.hierarchy,
            lastUpdated: Date.now(),
            departments: fresh.hierarchy.departments.map((d) => ({
              ...d,
              teams: mapTeamsRecursive(d.teams, (t) => {
                if (t.id !== teamId) return t;
                teamFound = true;
                const specs = t.specialistMembers || [];
                if (specs.some((m) => m.id === memberToUse.id || m.canonicalAgentId === memberToUse.canonicalAgentId))
                  return t;
                if (specs.length >= MAX_SPECIALISTS_PER_TEAM) {
                  throw new Error(
                    `Team "${t.name}" already has ${specs.length} specialists (cap ${MAX_SPECIALISTS_PER_TEAM}). Concurrency slots are separate; expand the roster only after removing a specialist.`
                  );
                }
                return {
                  ...t,
                  specialistMembers: [...specs, { ...memberToUse, assignedTeamIds: [t.id] }],
                  lastActiveAt: Date.now(),
                };
              }),
            })),
          };
          void teamFound;
        }

        if (projectId) {
          const proj = fresh.projects.find((p) => p.id === projectId);
          if (proj) {
            if (effectiveDeptId && proj.departmentId !== effectiveDeptId) {
              throw new Error(
                `Access denied: cannot assign member to project "${projectId}" outside your department (${effectiveDeptId}).`
              );
            }
            const nextProject = addProjectMemberSource(proj, memberToUse.id, 'direct');
            if (nextProject !== proj)
              fresh.projects = fresh.projects.map((p) => (p.id === projectId ? nextProject : p));
          }
        }

        await persistState(fresh, { members: fresh.members, hierarchy: fresh.hierarchy, projects: fresh.projects });

        let attachedRepoIds: string[] = [];
        if (requestedRepoIds.length > 0) {
          attachedRepoIds = await assignKnowledgeReposToMember(memberToUse.id, requestedRepoIds, { whenToUseHint });
        }
        return {
          id: memberToUse.id,
          name: memberToUse.name,
          role: memberToUse.role,
          title: memberToUse.title,
          skills: memberToUse.skills,
          created: true,
          assignedToProject: projectId || null,
          assignedToTeam: teamId || null,
          ...(attachedRepoIds.length > 0 ? { knowledgeRepoIds: attachedRepoIds } : {}),
        };
      });
    }

    case 'update_member': {
      return enqueueMutation(async () => {
        const fresh = await loadState();
        const memberRef = String(args.memberId || '').trim();
        if (!memberRef) throw new Error('update_member requires "memberId".');
        const updated = await applyMemberPatch(fresh, memberRef, args, meta);
        const replaceRepoIds = Array.isArray(args.knowledgeRepoIds)
          ? args.knowledgeRepoIds.map((id: unknown) => String(id).trim()).filter(Boolean)
          : undefined;
        const addRepoIds = Array.isArray(args.addKnowledgeRepoIds)
          ? args.addKnowledgeRepoIds.map((id: unknown) => String(id).trim()).filter(Boolean)
          : [];
        const whenToUseHint = args.whenToUseHint ? String(args.whenToUseHint).trim() : undefined;
        let knowledgeRepoIds: string[] | undefined;
        if (replaceRepoIds !== undefined) {
          knowledgeRepoIds = await assignKnowledgeReposToMember(updated.id, replaceRepoIds, {
            replace: true,
            whenToUseHint,
          });
        } else if (addRepoIds.length > 0) {
          knowledgeRepoIds = await assignKnowledgeReposToMember(updated.id, addRepoIds, { whenToUseHint });
        }
        return {
          updated: true,
          id: updated.id,
          name: updated.name,
          role: updated.role,
          title: updated.title,
          skills: updated.skills || [],
          systemPrompt: updated.systemPrompt,
          model: updated.model,
          workspacePath: updated.workspacePath ?? null,
          ...(knowledgeRepoIds !== undefined ? { knowledgeRepoIds } : {}),
        };
      });
    }

    case 'import_github_skills': {
      return enqueueMutation(async () => {
        const fresh = await loadState();
        const localSkillPath = String(args.localSkillPath || '').trim();
        if (!localSkillPath) throw new Error('import_github_skills requires a cloned "localSkillPath".');
        const importResult = await orgBackendJson<{ skill_names?: string[]; skill_name?: string; failed?: string[] }>(
          '/api/skills/import',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ skill_path: localSkillPath }),
          }
        );
        const importedSkills = importResult.skill_names?.length
          ? importResult.skill_names
          : importResult.skill_name
            ? [importResult.skill_name]
            : [];
        const memberRefs = Array.from(
          new Set(
            [
              ...(args.memberId ? [String(args.memberId).trim()] : []),
              ...(Array.isArray(args.memberIds) ? args.memberIds.map((id: unknown) => String(id).trim()) : []),
            ].filter(Boolean)
          )
        );
        const assignedMembers: Array<{ id: string; name: string; skills: string[] }> = [];
        if (importedSkills.length > 0) {
          for (const ref of memberRefs) {
            const updated = await applyMemberPatch(fresh, ref, { addSkills: importedSkills }, meta);
            assignedMembers.push({ id: updated.id, name: updated.name, skills: updated.skills || [] });
          }
        }
        return {
          repoUrl: args.repoUrl || '',
          importedSkills,
          failed: importResult.failed || [],
          assignedToMember: assignedMembers[0] || null,
          assignedMembers,
        };
      });
    }

    case 'assign_member': {
      return enqueueMutation(async () => {
        const fresh = await loadState();
        const projectId = String(args.projectId || '').trim();
        const teamId = String(args.teamId || '').trim();
        const memberId = String(args.memberId || '').trim();
        if (!memberId || (!projectId && !teamId))
          throw new Error('assign_member requires "memberId" and either "projectId" or "teamId".');
        const scopedDepts = fresh.hierarchy.departments.filter(
          (d) => !metaDeptId || (callerRole !== 'department_head' && callerRole !== 'team_lead') || d.id === metaDeptId
        );
        const member =
          fresh.members.find((m) => m.id === memberId) ||
          scopedDepts
            .flatMap((d) => flattenTeams(d.teams))
            .flatMap((t) => [t.teamLeadAgent, ...t.specialistMembers])
            .find((m) => m?.id === memberId);
        if (!member) throw new Error(`Member "${memberId}" not found in the available roster.`);
        const project = projectId ? fresh.projects.find((p) => p.id === projectId) : undefined;
        if (projectId && !project) throw new Error(`Project "${projectId}" not found.`);
        if (project) scopedDeptCheck(project.departmentId, 'assign members to projects');
        if (teamId && !scopedDepts.some((d) => flattenTeams(d.teams).some((t) => t.id === teamId))) {
          throw new Error(`Team "${teamId}" not found in the available department.`);
        }
        if (teamId) {
          fresh.hierarchy = {
            ...fresh.hierarchy,
            lastUpdated: Date.now(),
            departments: fresh.hierarchy.departments.map((d) => ({
              ...d,
              teams: mapTeamsRecursive(d.teams, (t) => {
                if (t.id !== teamId) return t;
                const specs = t.specialistMembers || [];
                if (specs.some((m) => m.id === member.id || m.canonicalAgentId === member.canonicalAgentId)) return t;
                return {
                  ...t,
                  specialistMembers: [...specs, { ...member, assignedTeamIds: [t.id] }],
                  lastActiveAt: Date.now(),
                };
              }),
            })),
          };
        }
        if (projectId && project) {
          const nextProject = addProjectMemberSource(project, memberId, teamId || 'direct');
          if (nextProject !== project)
            fresh.projects = fresh.projects.map((p) => (p.id === projectId ? nextProject : p));
        }
        await persistState(fresh, { hierarchy: fresh.hierarchy, projects: fresh.projects });
        return { success: true, projectId: projectId || null, teamId: teamId || null, memberId, assigned: true };
      });
    }

    case 'remove_member': {
      return enqueueMutation(async () => {
        const fresh = await loadState();
        const memberId = String(args.memberId || '').trim();
        const projectId = args.projectId ? String(args.projectId).trim() : undefined;
        const teamId = args.teamId ? String(args.teamId).trim() : undefined;
        const departmentId = args.departmentId ? String(args.departmentId).trim() : undefined;
        if (!memberId) throw new Error('remove_member requires "memberId".');
        if (projectId) {
          fresh.projects = fresh.projects.map((p) =>
            p.id === projectId ? removeProjectMemberSource(p, memberId, 'direct') : p
          );
        } else if (departmentId) {
          fresh.projects = fresh.projects.map((p) =>
            p.departmentId === departmentId && p.memberIds?.includes(memberId)
              ? removeProjectMemberSource(p, memberId, 'direct')
              : p
          );
        }
        fresh.hierarchy = {
          ...fresh.hierarchy,
          lastUpdated: Date.now(),
          departments: fresh.hierarchy.departments.map((d) => {
            if (departmentId && d.id !== departmentId) return d;
            return {
              ...d,
              teams: d.teams.map((t) => {
                if (teamId && t.id !== teamId) return t;
                const specs = t.specialistMembers || [];
                if (!specs.some((m) => m.id === memberId || m.canonicalAgentId === memberId)) return t;
                return {
                  ...t,
                  specialistMembers: specs.filter((m) => m.id !== memberId && m.canonicalAgentId !== memberId),
                  lastActiveAt: Date.now(),
                };
              }),
            };
          }),
        };
        await persistState(fresh, { hierarchy: fresh.hierarchy, projects: fresh.projects });
        return {
          success: true,
          removed: true,
          memberId,
          projectId: projectId || null,
          teamId: teamId || null,
          departmentId: departmentId || null,
        };
      });
    }

    case 'delete_member': {
      return enqueueMutation(async () => {
        const fresh = await loadState();
        const memberId = String(args.memberId || '').trim();
        if (!memberId) throw new Error('delete_member requires "memberId".');
        fresh.members = fresh.members.filter((m) => m.id !== memberId && m.canonicalAgentId !== memberId);
        fresh.projects = fresh.projects.map((p) =>
          p.memberIds?.includes(memberId)
            ? {
                ...p,
                memberIds: p.memberIds.filter((id) => id !== memberId),
                memberSources: p.memberSources
                  ? Object.fromEntries(Object.entries(p.memberSources).filter(([id]) => id !== memberId))
                  : undefined,
              }
            : p
        );
        fresh.hierarchy = {
          ...fresh.hierarchy,
          lastUpdated: Date.now(),
          departments: fresh.hierarchy.departments.map((d) => ({
            ...d,
            teams: d.teams.map((t) => {
              const specs = t.specialistMembers || [];
              if (!specs.some((m) => m.id === memberId || m.canonicalAgentId === memberId)) return t;
              return {
                ...t,
                specialistMembers: specs.filter((m) => m.id !== memberId && m.canonicalAgentId !== memberId),
                lastActiveAt: Date.now(),
              };
            }),
          })),
        };
        await persistState(fresh, { members: fresh.members, hierarchy: fresh.hierarchy, projects: fresh.projects });
        return { success: true, deleted: true, memberId };
      });
    }

    case 'remove_members_from_department_projects': {
      return enqueueMutation(async () => {
        const fresh = await loadState();
        const deptId = String(args.departmentId || '').trim();
        const memberIds = Array.isArray(args.memberIds) ? args.memberIds.map(String) : [];
        if (!deptId || memberIds.length === 0) {
          throw new Error('remove_members_from_department_projects requires "departmentId" and "memberIds".');
        }
        const memberSet = new Set(memberIds);
        fresh.projects = fresh.projects.map((p) =>
          p.departmentId === deptId && p.memberIds?.some((id) => memberSet.has(id))
            ? { ...p, memberIds: p.memberIds.filter((id) => !memberSet.has(id)) }
            : p
        );
        fresh.hierarchy = {
          ...fresh.hierarchy,
          lastUpdated: Date.now(),
          departments: fresh.hierarchy.departments.map((d) => {
            if (d.id !== deptId) return d;
            return {
              ...d,
              teams: d.teams.map((t) => {
                const specs = t.specialistMembers || [];
                if (!specs.some((m) => memberSet.has(m.id) || memberSet.has(m.canonicalAgentId))) return t;
                return {
                  ...t,
                  specialistMembers: specs.filter((m) => !memberSet.has(m.id) && !memberSet.has(m.canonicalAgentId)),
                  lastActiveAt: Date.now(),
                };
              }),
            };
          }),
        };
        await persistState(fresh, { hierarchy: fresh.hierarchy, projects: fresh.projects });
        return { success: true, departmentId: deptId, removedCount: memberIds.length };
      });
    }

    case 'list_assistants': {
      const assistants = await listAssistantsFromBackend();
      const availableClis = Array.from(
        new Set(
          assistants
            .filter((a) => a.enabled !== false && a.team_selectable !== false && a.agent?.type)
            .map((a) => (a.agent?.acp_backend || a.agent?.type || '').trim())
            .filter(Boolean)
        )
      );
      const hasOnlineCli = availableClis.length > 0;
      const eligible = assistants.filter(
        (a) => a.enabled !== false && (a.team_selectable !== false || (a.source === 'builtin' && hasOnlineCli))
      );
      return {
        assistants: eligible.map((a) => ({
          id: a.id,
          name: a.name,
          description: a.description || '',
          source: a.source,
          enabled_skills: a.enabled_skills || [],
          custom_skill_names: a.custom_skill_names || [],
          models: a.models || [],
          agent_type: a.agent?.type || null,
          supports_cli_override: true,
        })),
        available_clis: availableClis,
        supports_cli_override: true,
        count: eligible.length,
      };
    }

    case 'create_assistant': {
      return enqueueMutation(async () => {
        const fresh = await loadState();
        const name = String(args.name || '').trim();
        if (!name) throw new Error('create_assistant requires "name".');
        const description = args.description ? String(args.description).trim() : undefined;
        const systemPrompt = args.systemPrompt ? String(args.systemPrompt) : undefined;
        const skills = Array.isArray(args.skills)
          ? args.skills.map((s: unknown) => String(s).trim()).filter(Boolean)
          : [];
        const recommendedPrompts = Array.isArray(args.recommendedPrompts)
          ? args.recommendedPrompts.map((p: unknown) => String(p).trim()).filter(Boolean)
          : undefined;
        const departmentId = String(args.departmentId || meta?.deptId || '').trim();
        const teamId = String(args.teamId || '').trim();
        const requestedRepoIds = normalizeKnowledgeRepoIds(args);
        const whenToUseHint = args.whenToUseHint ? String(args.whenToUseHint).trim() : undefined;
        if (departmentId) scopedDeptCheck(departmentId, 'register assistants');

        const createdAssistant = await orgBackendJson<AssistantRecord>('/api/assistants', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name,
            description,
            enabled_skills: skills,
            custom_skill_names: skills,
            recommended_prompts: recommendedPrompts,
          }),
        });
        if (systemPrompt?.trim()) {
          await orgBackendFetch(`/api/assistants/${encodeURIComponent(createdAssistant.id)}/rules`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ content: systemPrompt }),
          }).catch((): null => null);
        }

        let registeredMemberId: string | null = null;
        let resolvedTeamId: string | null = null;
        if (departmentId) {
          const dept = fresh.hierarchy.departments.find((d) => d.id === departmentId);
          if (!dept) throw new Error(`Department "${departmentId}" not found.`);
          const targetTeam = teamId ? dept.teams.find((t) => t.id === teamId) : undefined;
          if (teamId && !targetTeam) throw new Error(`Team "${teamId}" not found in department "${departmentId}".`);
          resolvedTeamId = targetTeam?.id ?? null;
          const memberId = `m-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
          const member: OrgAgentMember = {
            id: memberId,
            canonicalAgentId: `canonical-${createdAssistant.id}`,
            name: createdAssistant.name || name,
            role: 'specialist',
            title: description || createdAssistant.name || name,
            status: 'idle',
            assignedTeamIds: targetTeam ? [targetTeam.id] : [],
            lastActiveAt: null,
            departmentId,
            linkedAssistantId: createdAssistant.id,
            assistant_backend: createdAssistant.agent?.type,
            skills,
            systemPrompt,
            model: createdAssistant.models?.[0] ? { modelId: createdAssistant.models[0] } : undefined,
          };
          fresh.members = [...fresh.members, member];
          if (targetTeam) {
            fresh.hierarchy = {
              ...fresh.hierarchy,
              lastUpdated: Date.now(),
              departments: fresh.hierarchy.departments.map((d) =>
                d.id === departmentId
                  ? {
                      ...d,
                      teams: mapTeamsRecursive(d.teams, (t) =>
                        t.id === targetTeam.id
                          ? {
                              ...t,
                              specialistMembers: [
                                ...(t.specialistMembers || []),
                                { ...member, assignedTeamIds: [t.id] },
                              ],
                            }
                          : t
                      ),
                    }
                  : d
              ),
            };
          }
          registeredMemberId = member.id;
          await persistState(fresh, { members: fresh.members, hierarchy: fresh.hierarchy });
          if (requestedRepoIds.length > 0) {
            await assignKnowledgeReposToMember(member.id, requestedRepoIds, { whenToUseHint });
          }
        }
        return {
          success: true,
          assistant: {
            id: createdAssistant.id,
            name: createdAssistant.name || name,
            description: createdAssistant.description || description,
            skills,
          },
          memberId: registeredMemberId,
          departmentId: departmentId || null,
          teamId: resolvedTeamId,
          knowledgeRepoIds: requestedRepoIds,
        };
      });
    }

    case 'assign_existing_assistants': {
      return enqueueMutation(async () => {
        const fresh = await loadState();
        const departmentId = String(args.departmentId || meta?.deptId || '').trim();
        const teamId = String(args.teamId || '').trim();
        const requestedCli = String(args.cli || args.backend || '')
          .trim()
          .toLowerCase();
        const requestedAgentId = String(args.agent_id || args.agentId || '').trim();
        const assistantIds = Array.isArray(args.assistantIds)
          ? args.assistantIds.map((id: unknown) => String(id).trim()).filter(Boolean)
          : [];
        if (assistantIds.length === 0)
          throw new Error('assign_existing_assistants requires a non-empty "assistantIds" array.');
        scopedDeptCheck(departmentId, 'assign assistants');
        const dept = fresh.hierarchy.departments.find((d) => d.id === departmentId);
        if (!dept) throw new Error(`Department "${departmentId}" not found.`);
        const targetTeam = teamId ? dept.teams.find((t) => t.id === teamId) : undefined;
        if (teamId && !targetTeam) throw new Error(`Team "${teamId}" not found in department "${departmentId}".`);

        const assistants = await listAssistantsFromBackend();
        const cliMatch = requestedCli
          ? assistants.find(
              (a) =>
                a.enabled !== false &&
                a.team_selectable !== false &&
                ((a.agent?.acp_backend || '').toLowerCase() === requestedCli ||
                  (a.agent?.type || '').toLowerCase() === requestedCli ||
                  a.id.toLowerCase() === `bare:${requestedCli}`)
            )
          : undefined;
        const resolvedOverrideAgentId = requestedAgentId || cliMatch?.agent_id || '';
        if (requestedCli && !resolvedOverrideAgentId) {
          throw new Error(`Requested CLI "${requestedCli}" is not available or has no enabled assistant.`);
        }
        const hasAnyOnlineCli = assistants.some((a) => a.enabled !== false && a.team_selectable !== false);
        const assigned: Array<{ assistantId: string; memberId: string; name: string; created: boolean }> = [];
        const missing: string[] = [];
        const ineligible: string[] = [];
        const newMembers: OrgAgentMember[] = [];
        const specialistsToAdd: OrgAgentMember[] = [];
        const known = collectOrgMembers(fresh.hierarchy, fresh.members);

        for (const assistantId of assistantIds) {
          const assistant = assistants.find((a) => a.id === assistantId);
          if (!assistant) {
            missing.push(assistantId);
            continue;
          }
          const canUseWithOverride =
            Boolean(resolvedOverrideAgentId) || (assistant.source === 'builtin' && hasAnyOnlineCli);
          if (assistant.enabled === false || (assistant.team_selectable === false && !canUseWithOverride)) {
            ineligible.push(assistantId);
            continue;
          }
          let effectiveAssistantId = assistantId;
          if (resolvedOverrideAgentId) {
            const bound = await resolveAssistantForRuntime({
              assistantId,
              targetAgentId: resolvedOverrideAgentId,
            });
            effectiveAssistantId = bound.assistantId;
          }
          let member = [...known, ...newMembers].find(
            (m) =>
              m.linkedAssistantId === effectiveAssistantId ||
              m.linkedAssistantId === assistantId ||
              m.canonicalAgentId === assistantId ||
              m.canonicalAgentId === `canonical-${assistantId}`
          );
          let created = false;
          if (!member) {
            const memberId = `m-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
            member = {
              id: memberId,
              canonicalAgentId: `canonical-${assistantId}`,
              name: assistant.name || assistantId,
              role: 'specialist',
              title: assistant.name,
              status: 'idle',
              assignedTeamIds: targetTeam ? [targetTeam.id] : [],
              lastActiveAt: null,
              departmentId,
              linkedAssistantId: effectiveAssistantId,
              assistant_backend: requestedCli || assistant.agent?.type,
              skills: Array.from(
                new Set([...(assistant.enabled_skills || []), ...(assistant.custom_skill_names || [])])
              ),
              model: assistant.models?.[0] ? { modelId: assistant.models[0] } : undefined,
            };
            newMembers.push(member);
            created = true;
          } else if (targetTeam && !member.assignedTeamIds?.includes(targetTeam.id)) {
            member = { ...member, assignedTeamIds: [...(member.assignedTeamIds || []), targetTeam.id] };
            fresh.members = fresh.members.map((m) => (m.id === member!.id ? member! : m));
          }
          const alreadyOnTeam = targetTeam?.specialistMembers.some(
            (m) => m.linkedAssistantId === assistantId || m.id === member!.id
          );
          if (targetTeam && !alreadyOnTeam) {
            const projected =
              (targetTeam.specialistMembers || []).length +
              specialistsToAdd.filter((s) => s.assignedTeamIds.includes(targetTeam.id)).length +
              1;
            if (projected > MAX_SPECIALISTS_PER_TEAM) {
              throw new Error(
                `Team "${targetTeam.name}" specialist roster is at the cap of ${MAX_SPECIALISTS_PER_TEAM}; cannot assign "${assistant.name || assistantId}".`
              );
            }
            specialistsToAdd.push({ ...member, assignedTeamIds: [targetTeam.id] });
          }
          assigned.push({ assistantId, memberId: member.id, name: member.name, created });
        }

        fresh.members = [...fresh.members, ...newMembers];
        if (targetTeam && specialistsToAdd.length) {
          fresh.hierarchy = {
            ...fresh.hierarchy,
            lastUpdated: Date.now(),
            departments: fresh.hierarchy.departments.map((d) =>
              d.id === departmentId
                ? {
                    ...d,
                    teams: mapTeamsRecursive(d.teams, (t) =>
                      t.id === targetTeam.id
                        ? {
                            ...t,
                            specialistMembers: [
                              ...(t.specialistMembers || []),
                              ...specialistsToAdd.filter((s) => s.assignedTeamIds.includes(t.id)),
                            ],
                          }
                        : t
                    ),
                  }
                : d
            ),
          };
        }
        await persistState(fresh, { members: fresh.members, hierarchy: fresh.hierarchy });
        const skipped = missing.length + ineligible.length;
        return {
          success: true,
          departmentId,
          teamId: targetTeam?.id,
          assigned,
          assignedCount: assigned.length,
          skippedCount: skipped,
          missing,
          ineligible,
          message:
            skipped > 0
              ? `Assigned ${assigned.length} assistant(s); skipped ${skipped} (missing or ineligible).`
              : `Registered ${assigned.length} teammate(s).`,
        };
      });
    }

    case 'assign_parallel_tasks': {
      if (!meta?.runId || !meta.agentId) throw new Error('Parallel delegation requires an active Organization run.');
      const projectId = args.project_id ?? meta.projectId;
      if (typeof projectId !== 'string' || !state.projects.some((project) => project.id === projectId)) {
        throw new Error('Parallel delegation requires a valid project ID.');
      }
      if (!Array.isArray(args.tasks) || args.tasks.length < 2 || args.tasks.length > 3) {
        throw new Error('Provide two to three independent subtasks.');
      }
      const memberIds = new Set<string>();
      const tasks = (args.tasks as unknown[]).map((task) => {
        const input = task as { member_id?: unknown; text?: unknown } | null;
        const memberId = typeof input?.member_id === 'string' ? input.member_id.trim() : '';
        const taskText = typeof input?.text === 'string' ? input.text.trim() : '';
        if (!memberId || !taskText || memberIds.has(memberId)) {
          throw new Error('Each subtask requires task text and a distinct teammate ID.');
        }
        memberIds.add(memberId);
        return { member_id: memberId, text: taskText, project_id: projectId };
      });
      const settled = await Promise.allSettled(tasks.map((task) => dispatchAssignTask(state, task, meta, true)));
      return {
        success: true,
        results: settled.map((result, index) => ({
          member_id: tasks[index].member_id,
          result:
            result.status === 'fulfilled'
              ? result.value
              : {
                  success: false,
                  error: result.reason instanceof Error ? result.reason.message : String(result.reason),
                },
        })),
      };
    }

    case 'assign_task': {
      // NOTE: intentionally NOT wrapped in enqueueMutation. Dispatching a
      // member task awaits a nested agent turn whose own org-state tools
      // enqueue mutations; holding the queue across the nested turn would
      // deadlock (outer turn waits for the nested turn, nested tools wait
      // for the queue). Only the lineup-used marking below is queued.
      const fresh = await loadState();
      return dispatchAssignTask(fresh, args, meta);
    }

    case 'get_project_status': {
      const projectId = String(args.project_id || args.projectId || args.target || meta?.projectId || '').trim();
      if (!projectId) throw new Error('get_project_status requires "project_id".');
      const proj = state.projects.find((p) => p.id === projectId || p.name.toLowerCase() === projectId.toLowerCase());
      if (!proj) throw new Error(`Project "${projectId}" not found.`);
      const teamId = proj.backendTeamId;
      if (!teamId) {
        return {
          projectId: proj.id,
          projectName: proj.name,
          status: proj.status,
          summary: `Project "${proj.name}" is active (no backend team attached).`,
        };
      }
      const [runState, mailbox] = await Promise.all([
        orgBackendJson<{
          active_run?: { status?: string; slot_work?: Array<{ slot_id: string; role: string; state: string }> };
          slot_work?: Array<{ slot_id: string; role: string; state: string }>;
        }>(`/api/teams/${encodeURIComponent(teamId)}/run-state`).catch((): null => null),
        orgBackendJson<
          Array<{ from_agent_id: string; to_agent_id: string; msg_type: string; summary?: string; content?: string }>
        >(`/api/teams/${encodeURIComponent(teamId)}/mailbox?limit=10`).catch(
          (): Array<{
            from_agent_id: string;
            to_agent_id: string;
            msg_type: string;
            summary?: string;
            content?: string;
          }> => []
        ),
      ]);
      const slotWork = runState?.slot_work || runState?.active_run?.slot_work || [];
      const activeSlots = slotWork.filter((s) => s.state === 'running' || s.state === 'starting');
      const recentMessages = (mailbox || []).slice(0, 5).map((m) => ({
        from: m.from_agent_id,
        to: m.to_agent_id,
        type: m.msg_type,
        summary: m.summary || (m.content ? m.content.slice(0, 100) : ''),
      }));
      return {
        projectId: proj.id,
        projectName: proj.name,
        backendTeamId: teamId,
        runStatus: runState?.active_run?.status || 'idle',
        activeSlots: activeSlots.map((s) => ({ slot_id: s.slot_id, role: s.role, state: s.state })),
        recentMessages,
        summary: `Project "${proj.name}" (Team ID: ${teamId}): Run status is "${runState?.active_run?.status || 'idle'}". ${activeSlots.length} active agent slot(s). ${mailbox.length} message(s) in mailbox.`,
      };
    }

    case 'list_project_tasks': {
      const projectId = String(args.project_id || args.projectId || args.target || meta?.projectId || '').trim();
      if (!projectId) throw new Error('list_project_tasks requires "project_id".');
      const proj = state.projects.find((p) => p.id === projectId || p.name.toLowerCase() === projectId.toLowerCase());
      if (!proj) throw new Error(`Project "${projectId}" not found.`);
      const teamId = proj.backendTeamId;
      if (!teamId) {
        return {
          projectId: proj.id,
          projectName: proj.name,
          tasks: [],
          summary: `Project "${proj.name}" has no backend team attached.`,
        };
      }
      const tasks = await orgBackendJson<
        Array<{ id: string; subject: string; status: string; owner?: string; blocked_by?: unknown }>
      >(`/api/teams/${encodeURIComponent(teamId)}/tasks?limit=500`).catch((err: unknown) => {
        throw new Error(
          `Failed to load tasks for project "${proj.name}": ${err instanceof Error ? err.message : String(err)}`
        );
      });
      const taskList = tasks.map((t) => ({
        id: t.id,
        subject: t.subject,
        status: t.status,
        owner: t.owner,
        blocked_by: t.blocked_by,
      }));
      const count = (status: string) => taskList.filter((t) => t.status === status).length;
      return {
        projectId: proj.id,
        projectName: proj.name,
        backendTeamId: teamId,
        tasks: taskList,
        summary: `Project "${proj.name}" has ${taskList.length} tasks: ${count('completed')} completed, ${count('in_progress')} in progress, ${count('blocked')} blocked, ${count('pending')} pending.`,
      };
    }

    case 'create_org_task': {
      const title = String(args.title || '').trim();
      if (!title) throw new Error('create_org_task requires "title".');
      const projectId = (args.project_id || args.projectId || meta?.projectId || null) as string | null;
      const proj = projectId ? state.projects.find((p) => p.id === projectId) : undefined;
      const ownerMemberId = (args.owner_member_id || args.ownerMemberId || null) as string | null;
      const owner = ownerMemberId ? state.members.find((m) => m.id === ownerMemberId) : undefined;
      const created = await orgTaskService.createTask({
        title,
        description: args.description ? String(args.description) : undefined,
        projectId: proj?.id ?? projectId,
        departmentId: proj?.departmentId ?? meta?.deptId ?? null,
        goalId: (args.goal_id || args.goalId || null) as string | null,
        ownerMemberId: owner?.id ?? ownerMemberId,
        ownerName: owner?.name ?? null,
        priority: (args.priority as never) || 'normal',
        dueDate: (args.due_date || args.dueDate || null) as string | null,
        recurrence: (args.recurrence as never) || null,
        dependsOnTaskIds: Array.isArray(args.depends_on_task_ids) ? args.depends_on_task_ids.map(String) : [],
        acceptanceCriteria: args.acceptance_criteria ? String(args.acceptance_criteria) : null,
        actorId: meta?.agentId || null,
        actorName: meta?.role || 'agent',
        actorKind: 'agent',
      });
      let finalTask = created;
      let dispatched = false;
      let dispatchError: string | undefined;
      if (args.dispatch === true && (proj?.id || projectId)) {
        try {
          const dispatchRes = (await dispatchAssignTask(
            state,
            {
              project_id: proj?.id ?? projectId,
              member_id: owner?.id ?? ownerMemberId,
              text: args.description
                ? `${title}\n\n${String(args.description)}\n\n[org-task:${created.id}]`
                : `${title}\n\n[org-task:${created.id}]`,
              skip_org_task: true,
            },
            meta
          )) as { dispatched?: boolean; error?: string; backendTeamId?: string } | null;
          dispatched = Boolean(dispatchRes?.dispatched);
          if (!dispatched && dispatchRes?.error) dispatchError = String(dispatchRes.error);
          else if (dispatchRes?.backendTeamId) {
            finalTask = await orgTaskService.updateTask({
              id: created.id,
              backendTeamId: dispatchRes.backendTeamId ?? null,
              status: 'in_progress',
              actorId: meta?.agentId || null,
              actorName: meta?.role || 'agent',
              actorKind: 'agent',
            });
          }
        } catch (err) {
          dispatchError = err instanceof Error ? err.message : String(err);
        }
      }
      emitOrgEvent('org.stateChanged', { timestamp: Date.now() });
      return { success: true, task: finalTask, dispatched, ...(dispatchError ? { dispatchError } : {}) };
    }

    case 'update_org_task': {
      const taskId = String(args.task_id || args.taskId || args.id || '').trim();
      if (!taskId) throw new Error('update_org_task requires "task_id".');
      const ownerMemberId = (args.owner_member_id || args.ownerMemberId) as string | undefined;
      const owner = ownerMemberId ? state.members.find((m) => m.id === ownerMemberId) : undefined;
      const deliverablePaths = Array.isArray(args.deliverable_paths) ? (args.deliverable_paths as string[]) : undefined;
      const existing = deliverablePaths ? await orgTaskService.getTask(taskId) : null;
      const nextDeliverables =
        deliverablePaths && existing
          ? [
              ...existing.deliverables,
              ...deliverablePaths.map((p, idx) => ({
                id: `del-${Date.now()}-${idx}`,
                type: 'file' as const,
                label: p.split(/[/\\]/).pop() || p,
                path: p,
              })),
            ]
          : undefined;
      const updated = await orgTaskService.updateTask({
        id: taskId,
        status: args.status as never,
        blockerReason: (args.blocker_reason ?? args.blockerReason) as string | null | undefined,
        ownerMemberId: owner?.id ?? ownerMemberId,
        ownerName: owner?.name,
        dueDate: (args.due_date ?? args.dueDate) as string | null | undefined,
        recurrence: args.recurrence as never,
        deliverables: nextDeliverables,
        actorId: meta?.agentId || null,
        actorName: meta?.role || 'agent',
        actorKind: 'agent',
      });
      emitOrgEvent('org.stateChanged', { timestamp: Date.now() });
      if (updated.status === 'completed') {
        void triggerReadyDependentTasksInMain(updated.id).catch((): void => undefined);
      }
      return { success: true, task: updated };
    }

    case 'list_org_tasks': {
      const res = await orgTaskService.listTasks({
        projectId:
          args.project_id || args.projectId || meta?.projectId
            ? String(args.project_id || args.projectId || meta?.projectId)
            : undefined,
        goalId: args.goal_id || args.goalId ? String(args.goal_id || args.goalId) : undefined,
        ownerMemberId:
          args.owner_member_id || args.ownerMemberId ? String(args.owner_member_id || args.ownerMemberId) : undefined,
        statuses: args.status ? [String(args.status) as never] : undefined,
        limit: typeof args.limit === 'number' ? args.limit : 100,
      });
      return { success: true, ...res };
    }

    case 'create_org_goal': {
      const name = String(args.name || '').trim();
      if (!name) throw new Error('create_org_goal requires "name".');
      const goal = await orgTaskService.createGoal({
        name,
        description: args.description ? String(args.description) : undefined,
        outcome: args.outcome ? String(args.outcome) : undefined,
        targetDate: (args.target_date || args.targetDate || null) as string | null,
        departmentId: (args.department_id || args.departmentId || meta?.deptId || null) as string | null,
        linkedProjectIds: Array.isArray(args.linked_project_ids) ? args.linked_project_ids.map(String) : [],
      });
      emitOrgEvent('org.stateChanged', { timestamp: Date.now() });
      return { success: true, goal };
    }

    case 'propose_structure': {
      const departments = Array.isArray(args.departments) ? args.departments : [];
      const suggestedMembers = Array.isArray(args.suggestedMembers) ? args.suggestedMembers : [];
      const proposalId =
        typeof args.id === 'string' && args.id
          ? args.id
          : `proposal-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      emitOrgEvent('org.structureProposed', { id: proposalId, departments, suggestedMembers });
      return {
        success: true,
        proposed: true,
        proposalId,
        departmentsCount: departments.length,
        message: 'Organizational proposal presented to user. Waiting for approval.',
      };
    }

    case 'ask_repo_team':
    case 'ask_repo_teams': {
      // Ask R&D: route a request to the repo team(s) owning the target checkout,
      // then create + dispatch real org tasks through the existing team path.
      const request = String(args.request || args.text || '').trim();
      if (!request) throw new Error('ask_repo_team requires "request".');
      const requestedTarget = args.target_path || args.targetPath;
      const targetPath = typeof requestedTarget === 'string' ? requestedTarget.trim() : '';

      const repoTeams = await orgRepoTeamService.listRepoTeams();
      if (repoTeams.length === 0) throw new Error('Ask R&D failed: no repository teams are attached.');

      let receivers: OrgRepoTeam[];
      if (tool === 'ask_repo_teams' || args.all_repo_teams === true) {
        receivers = repoTeams;
      } else if (targetPath) {
        const routed = await orgRepoTeamService.askAcrossRepoTeams({ request, targetPath });
        receivers = repoTeams.filter((t) => t.id === routed.routedToTeamId);
      } else {
        const requestedIds =
          args.repo_team_ids ?? args.repoTeamIds ?? args.repo_team_id ?? args.repoTeamId ?? args.team_id;
        const ids = (Array.isArray(requestedIds) ? requestedIds : [requestedIds])
          .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
          .map((id) => id.trim());
        if (ids.length === 0) {
          throw new Error('ask_repo_team requires "repo_team_id", "target_path", or "all_repo_teams".');
        }
        receivers = ids.map((id) => {
          const found = repoTeams.find((t) => t.id === id);
          if (!found) throw new Error(`Ask R&D failed: repo team "${id}" is not attached.`);
          return found;
        });
      }

      const results: Array<Record<string, unknown>> = [];
      for (const receiver of receivers) {
        if (targetPath && !isWithinCheckout(receiver.checkoutPath, targetPath)) {
          throw new Error(
            `Ask R&D failed: "${targetPath}" is outside repo team "${receiver.name}" checkout "${receiver.checkoutPath}".`
          );
        }
        const dispatched = (await dispatchAssignTask(
          state,
          {
            text: request,
            team_id: receiver.id,
            target_path: targetPath || undefined,
            routing_contract: createDirectTeamContract(receiver.id),
          },
          meta,
          true
        )) as Record<string, unknown>;
        results.push({
          repoTeamId: receiver.id,
          repoUrl: receiver.repoUrl,
          checkoutPath: receiver.checkoutPath,
          ...dispatched,
        });
      }
      return {
        success: results.every((r) => r.success !== false),
        askRAndD: true,
        request,
        receivers: results,
      };
    }

    case 'attach_repo_team': {
      // Attach-or-open a GitHub repository as one persistent team. The repo
      // identity lives in org_teams (dedupe by canonical URL, specialist cap,
      // reattach preserves roster/head/checkout), while every org tool reads the
      // hierarchy blob — so the team is mirrored into the hierarchy with the
      // same id. Dispatch looks the team up by that id and fail-closes when the
      // checkout escapes the team's authorized folder. The org_teams row is
      // written first, so a retry after a partial failure converges on the same
      // id instead of duplicating the repo team.
      return enqueueMutation(async () => {
        const fresh = await loadState();
        const repoUrl = String(args.repo_url || args.repoUrl || '').trim();
        const departmentId = String(args.department_id || args.departmentId || metaDeptId || '').trim();
        const name = String(args.name || '').trim();
        const requestedFolder = String(args.folder || args.workspace_path || args.workspacePath || '').trim();
        const requestedCheckout = String(args.checkout_path || args.checkoutPath || '').trim();
        const headRef = String(args.head_agent_id || args.headAgentId || '').trim();
        const requestedIds = Array.isArray(args.specialist_member_ids)
          ? args.specialist_member_ids
          : Array.isArray(args.specialistMemberIds)
            ? args.specialistMemberIds
            : [];
        const specialistRefs = requestedIds.map((id) => String(id).trim()).filter((id) => id.length > 0);

        if (!repoUrl) throw new Error('attach_repo_team requires "repo_url".');
        if (!departmentId) throw new Error('attach_repo_team requires "department_id".');
        const targetDept = fresh.hierarchy.departments.find((d) => d.id === departmentId);
        if (!targetDept) {
          throw new Error(`Department "${departmentId}" not found.`);
        }
        scopedDeptCheck(departmentId, 'attach repo teams');

        const derivedRepoName =
          name ||
          repoUrl
            .replace(/\.git$/, '')
            .replace(/\/+$/, '')
            .split('/')
            .pop() ||
          repoUrl;
        const repoSlug =
          derivedRepoName
            .toLowerCase()
            .replace(/[^a-z0-9._-]+/g, '-')
            .replace(/^-+|-+$/g, '') || 'repo';
        const masterRoot = (await getMasterRoot()) || fresh.hierarchy.rootCeo.workspacePath || '';
        const folder =
          requestedFolder ||
          targetDept.workspacePath ||
          (masterRoot
            ? path.join(
                masterRoot,
                'departments',
                targetDept.name
                  .toLowerCase()
                  .replace(/[^a-z0-9_-]+/g, '-')
                  .replace(/^-+|-+$/g, '') || targetDept.id
              )
            : '');
        if (!folder) {
          throw new Error(
            'attach_repo_team requires a department folder or Organization master folder to be configured.'
          );
        }
        const checkoutPath = requestedCheckout || path.join(folder, 'repos', repoSlug);

        const resolveMember = (ref: string) => fresh.members.find((m) => m.id === ref);
        const headMember = headRef ? resolveMember(headRef) : undefined;
        if (headRef && !headMember) throw new Error(`Head member "${headRef}" not found.`);
        const specialists = Array.from(new Set(specialistRefs)).filter((id) => id !== headRef);
        const missing = specialists.filter((id) => !resolveMember(id));
        if (missing.length > 0) throw new Error(`Specialist members not found: ${missing.join(', ')}.`);

        const existing = await orgRepoTeamService.findByIdentity({ repoUrl });
        // Reattach preserves the stored folder, so the checkout must stay inside
        // the folder the team will actually run in — never inside the requested
        // but ignored one. Fail closed before anything is written.
        const effectiveFolder = existing?.folder || folder;
        if (!isWithinCheckout(effectiveFolder, checkoutPath)) {
          throw new Error(`Checkout "${checkoutPath}" is outside the team folder "${effectiveFolder}".`);
        }

        const repoTeam = await orgRepoTeamService.attachOrOpen(
          { repoUrl },
          name ||
            repoUrl
              .replace(/\.git$/, '')
              .replace(/\/+$/, '')
              .split('/')
              .pop() ||
            repoUrl,
          departmentId,
          folder,
          headMember?.id ?? null,
          specialists,
          checkoutPath
        );

        const located = fresh.hierarchy.departments
          .map((d) => {
            const found = findTeamInList(d.teams, repoTeam.id);
            return found ? { departmentId: d.id, team: found.team } : undefined;
          })
          .find((entry) => entry !== undefined);
        const asTeamMember = (member: OrgAgentMember): OrgAgentMember => ({
          ...member,
          assignedTeamIds: Array.from(new Set([...member.assignedTeamIds, repoTeam.id])),
        });
        const shellLead: OrgAgentMember = {
          id: `lead-${repoTeam.id}`,
          canonicalAgentId: `canonical-lead-${repoTeam.id}`,
          name: `${repoTeam.name} Head`,
          title: `Repo Team Head · ${repoTeam.name}`,
          role: 'team_lead',
          status: 'idle',
          assignedTeamIds: [repoTeam.id],
          lastActiveAt: Date.now(),
        };
        // The stored roster is authoritative: reattach preserves memberIds, and a
        // call that omits them must not shrink the hierarchy roster.
        const rosterMembers = repoTeam.memberIds
          .filter((id) => id !== repoTeam.headAgentId)
          .map((id) => resolveMember(id))
          .filter((m): m is OrgAgentMember => m !== undefined);
        const storedHead = !headMember && repoTeam.headAgentId ? resolveMember(repoTeam.headAgentId) : undefined;
        const leadMember = headMember ?? (located ? undefined : storedHead);
        const teamNode: OrgTeamNode = {
          id: repoTeam.id,
          departmentId: repoTeam.departmentId,
          parentTeamId: located?.team.parentTeamId ?? null,
          name: repoTeam.name,
          teamLeadAgent: leadMember ? asTeamMember(leadMember) : (located?.team.teamLeadAgent ?? shellLead),
          specialistMembers: rosterMembers.map(asTeamMember),
          subTeams: located?.team.subTeams ?? [],
          linkedProjectId: located?.team.linkedProjectId,
          linkedProjectName: located?.team.linkedProjectName,
          lastActiveAt: Date.now(),
          status: 'idle',
          description: `Repository team for ${repoTeam.repoUrl}`,
          workspacePath: repoTeam.folder,
          repoUrl: repoTeam.repoUrl,
          checkoutPath: repoTeam.checkoutPath,
        };
        fresh.hierarchy = {
          ...fresh.hierarchy,
          lastUpdated: Date.now(),
          departments: fresh.hierarchy.departments.map((d) => {
            const holdsNode = located?.departmentId === d.id;
            const isTarget = d.id === repoTeam.departmentId;
            if (!holdsNode && !isTarget) return d;
            let teams = holdsNode ? removeTeamFromTree(d.teams, repoTeam.id).teams : d.teams;
            if (isTarget) teams = [...teams, teamNode];
            return { ...d, teams, lastActiveAt: Date.now() };
          }),
        };
        const assignedIds = new Set(rosterMembers.map((m) => m.id));
        if (leadMember) assignedIds.add(leadMember.id);
        if (assignedIds.size > 0) {
          fresh.members = fresh.members.map((m) => (assignedIds.has(m.id) ? asTeamMember(m) : m));
        }
        await persistState(fresh, { hierarchy: fresh.hierarchy, members: fresh.members });

        return {
          success: true,
          repoTeamId: repoTeam.id,
          hierarchyTeamId: repoTeam.id,
          name: repoTeam.name,
          departmentId: repoTeam.departmentId,
          folder: repoTeam.folder,
          checkoutPath: repoTeam.checkoutPath,
          headAgentId: repoTeam.headAgentId,
          memberIds: repoTeam.memberIds,
          reattached: existing !== null,
        };
      });
    }

    case 'hire_into_team': {
      return enqueueMutation(async () => {
        const fresh = await loadState();
        const sourceRef = String(
          args.source_member_id || args.sourceMemberId || args.member_id || args.memberId || ''
        ).trim();
        if (!sourceRef) throw new Error('hire_into_team requires "source_member_id".');
        const destinationTeamId = String(
          args.team_id || args.teamId || (meta as OrgStateToolMeta | undefined)?.teamId || ''
        ).trim();
        if (!destinationTeamId) throw new Error('hire_into_team requires "team_id" (the destination team).');
        const source = resolveScopedMember(fresh, sourceRef, meta);

        const destination = fresh.hierarchy.departments
          .map((dept) => ({ dept, hit: findTeamInList(dept.teams, destinationTeamId) }))
          .find((entry) => entry.hit);
        if (!destination?.hit) throw new Error(`Destination team "${destinationTeamId}" was not found.`);
        const destTeam = destination.hit.team;
        const metaDeptId = (meta as OrgStateToolMeta | undefined)?.deptId ? String(meta.deptId).trim() : undefined;
        const callerRole = meta?.role ? String(meta.role).trim() : undefined;
        if (
          (callerRole === 'department_head' || callerRole === 'team_lead') &&
          metaDeptId &&
          destination.dept.id !== metaDeptId
        ) {
          throw new Error(
            `Access denied: ${callerRole} cannot hire into team "${destTeam.name}" outside department "${metaDeptId}".`
          );
        }
        // Folder access comes from the destination team only — never the source's grant.
        const destFolder = destTeam.workspacePath || destination.dept.workspacePath || null;

        let sourceRuleVersion: number | null = null;
        try {
          sourceRuleVersion = await (await ruleHistoryService()).getLatestVersion(source.id);
        } catch (err) {
          logger.warn('[orgStateToolExecutor] rule history read failed while planning hire_into_team:', err);
        }

        const copiedSkills = [...(source.skills || [])];
        const skillReview = classifySkillPortability(copiedSkills, source.workspacePath);
        const sourceRecord = {
          memberId: source.id,
          canonicalAgentId: source.canonicalAgentId,
          name: source.name,
          teamId: source.assignedTeamIds?.find((id) => id !== destinationTeamId) ?? source.assignedTeamIds?.[0] ?? null,
          role: source.role,
          ruleVersion: sourceRuleVersion,
        };
        const notCopied = [
          'chat history',
          'private memory',
          'credentials',
          'source folder grants',
          'imported knowledge repositories',
          'linked runtime assistant',
          'per-chat runtime slot',
          'source checkout',
        ];
        const warnings: string[] = skillReview.sourceDependent.map(
          (entry) => `Skill "${entry.skill}" ${entry.reason}; verify it still works outside the source team.`
        );
        warnings.push(
          'Machine-wide app settings and backend sign-ins stay shared with the source teammate; hiring does not copy or isolate them.'
        );
        if (!destFolder) {
          warnings.push(
            `Team "${destTeam.name}" has no configured workspace folder, so this hire starts with no folder access.`
          );
        }

        if (args.preview === true) {
          return {
            preview: true,
            source: sourceRecord,
            destination: {
              teamId: destinationTeamId,
              teamName: destTeam.name,
              departmentId: destination.dept.id,
              folderAccess: destFolder,
            },
            copied: {
              role: source.role,
              title: source.title ?? null,
              instructions: source.systemPrompt ?? null,
              skills: copiedSkills,
              portableSkills: skillReview.portable,
              sourceDependentSkills: skillReview.sourceDependent,
              model: source.model ?? null,
              executionEngine: source.executionEngine ?? null,
              assistant_backend: source.assistant_backend ?? null,
            },
            notCopied,
            runtimeIndependence:
              'The copy gets a new member id and its own instructions, skills, model, and chat history; the source keeps its own.',
            warnings,
          };
        }

        const memberId = `m-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
        const copied: OrgAgentMember = {
          id: memberId,
          canonicalAgentId: `c-${memberId}`,
          name: String(args.name || '').trim() || `${source.name} (copy)`,
          role: source.role,
          ...(source.title ? { title: source.title } : {}),
          skills: copiedSkills,
          ...(source.systemPrompt ? { systemPrompt: source.systemPrompt } : {}),
          ...(source.model ? { model: { ...source.model } } : {}),
          ...(source.executionEngine ? { executionEngine: source.executionEngine } : {}),
          ...(source.assistant_backend ? { assistant_backend: source.assistant_backend } : {}),
          status: 'idle',
          assignedTeamIds: [destinationTeamId],
          lastActiveAt: null,
          departmentId: destination.dept.id,
          ...(destFolder ? { workspacePath: destFolder } : {}),
          hiredFrom: {
            memberId: source.id,
            name: source.name,
            teamId: sourceRecord.teamId,
            ruleVersion: sourceRuleVersion,
            copiedAt: Date.now(),
          },
        };
        fresh.members = [...fresh.members, copied];
        const attached = attachSpecialistToTeam(fresh, destinationTeamId, copied);
        await persistState(fresh, { members: fresh.members, hierarchy: fresh.hierarchy, projects: fresh.projects });

        try {
          const history = await ruleHistoryService();
          const baselineRule =
            sourceRuleVersion === null
              ? null
              : ((await history.listRuleHistory(source.id)).find((entry) => entry.version === sourceRuleVersion) ??
                null);
          await recordHireBaseline(orgStorageService, {
            memberId: copied.id,
            sourceMemberId: source.id,
            rule: baselineRule ? { version: baselineRule.version, ruleText: baselineRule.ruleText } : null,
            skills: copiedSkills,
            at: Date.now(),
          });
        } catch (error) {
          logger.warn('Selective-share baseline capture failed after hire', {
            memberId: copied.id,
            error: String(error),
          });
        }

        return {
          created: true,
          id: copied.id,
          canonicalAgentId: copied.canonicalAgentId,
          name: copied.name,
          role: copied.role,
          skills: copied.skills,
          source: sourceRecord,
          hiredFrom: copied.hiredFrom,
          destination: {
            teamId: destinationTeamId,
            teamName: attached.teamName,
            departmentId: attached.departmentId,
            folderAccess: destFolder,
          },
          notCopied,
          warnings,
        };
      });
    }

    case 'coach_member': {
      return enqueueMutation(async () => {
        const fresh = await loadState();
        const ruleText = String(args.rule || args.ruleText || args.instruction || '').trim();
        if (!ruleText) throw new Error('coach_member requires "rule" (the coaching instruction).');
        const memberRef = String(args.member_id || args.memberId || '').trim();
        const member = resolveScopedMember(fresh, memberRef, meta);
        const scope = resolveCoachingScope(ruleText, args.scope);

        if (!scope) {
          return {
            saved: false,
            needsConfirmation: true,
            reason: 'The instruction does not say whether it applies to this assignment only or from now on.',
            proposedRule: {
              memberId: member.id,
              memberName: member.name,
              scope: 'durable',
              ruleText,
              effect: "Saves to the teammate's rule history and applies to every future assignment.",
            },
          };
        }

        if (scope === 'assignment') {
          return {
            saved: false,
            scope,
            memberId: member.id,
            memberName: member.name,
            ruleText,
            appliesTo: 'current assignment only',
            note: 'Assignment-only guidance is not persisted and leaves the rule history unchanged.',
          };
        }

        const entry = await (
          await ruleHistoryService()
        ).appendRuleHistory({
          memberId: member.id,
          ruleText,
          source: 'chat_correction',
        });
        const composed = member.systemPrompt?.includes(ruleText)
          ? member.systemPrompt
          : composeRulePrompt(member.systemPrompt, ruleText);
        await applyMemberPatch(fresh, member.id, { systemPrompt: composed }, meta);

        return {
          saved: true,
          scope,
          memberId: member.id,
          memberName: member.name,
          rule: { id: entry.id, version: entry.version, ruleText: entry.ruleText, source: entry.source },
        };
      });
    }

    case 'rule_history': {
      return enqueueMutation(async () => {
        const fresh = await loadState();
        const history = await ruleHistoryService();
        const action = String(args.action || 'list').trim();
        const memberRef = String(args.member_id || args.memberId || '').trim();
        const member = resolveScopedMember(fresh, memberRef, meta);

        if (action === 'list') {
          return { memberId: member.id, memberName: member.name, rules: await history.listRuleHistory(member.id) };
        }

        if (action === 'active') {
          return { memberId: member.id, memberName: member.name, active: await history.getActiveRule(member.id) };
        }

        if (action === 'rollback') {
          const targetVersion = Number(args.version);
          if (!Number.isInteger(targetVersion) || targetVersion <= 0) {
            throw new Error('rule_history rollback requires an integer "version" (see action "list").');
          }
          const restored = await history.rollbackToVersion({ memberId: member.id, targetVersion });
          // The runtime prompt comes from org state, so rebuild it there: authored
          // instructions plus the restored rule, minus the rules it rolled back past.
          const previousRules = await history.listRuleHistory(member.id);
          const base = stripRuleTexts(
            member.systemPrompt ?? '',
            previousRules.map((entry) => entry.ruleText)
          );
          await applyMemberPatch(fresh, member.id, { systemPrompt: composeRulePrompt(base, restored.ruleText) }, meta);
          return { memberId: member.id, rolledBackTo: restored.version, rule: restored };
        }

        if (action === 'promote') {
          const toRef = String(args.to_member_id || args.toMemberId || '').trim();
          if (!toRef) throw new Error('rule_history promote requires "to_member_id".');
          const destination = resolveScopedMember(fresh, toRef, meta);
          if (destination.id === member.id || destination.canonicalAgentId === member.canonicalAgentId) {
            throw new Error('rule_history promote requires a destination different from the source member.');
          }
          const requested = args.version === undefined ? null : Number(args.version);
          if (requested !== null && (!Number.isInteger(requested) || requested <= 0)) {
            throw new Error('rule_history promote "version" must be a positive integer when provided.');
          }
          const sourceRule =
            requested === null
              ? await history.getActiveRule(member.id)
              : (await history.listRuleHistory(member.id)).find((entry) => entry.version === requested);
          if (!sourceRule) {
            throw new Error(
              requested === null
                ? `Member "${member.name}" has no active coaching rule to promote.`
                : `Rule version ${requested} was not found for member "${member.name}".`
            );
          }
          const promoted = await history.appendRuleHistory({
            memberId: destination.id,
            ruleText: sourceRule.ruleText,
            source: 'promotion',
            promotedFrom: `${member.id}:v${sourceRule.version}`,
          });
          const composed = destination.systemPrompt?.includes(sourceRule.ruleText)
            ? destination.systemPrompt
            : composeRulePrompt(destination.systemPrompt, sourceRule.ruleText);
          await applyMemberPatch(fresh, destination.id, { systemPrompt: composed }, meta);
          return {
            memberId: member.id,
            promotedTo: { memberId: destination.id, memberName: destination.name },
            promotedFrom: promoted.promotedFrom,
            rule: { id: promoted.id, version: promoted.version, ruleText: promoted.ruleText, source: promoted.source },
          };
        }

        if (action === 'compare' || action === 'import' || action === 'rollback_import') {
          const shareRecord = await getSelectiveShareRecord(orgStorageService, member.id);
          const hiredFrom = member.hiredFrom ?? null;
          const explicitSource = String(args.source_member_id || '').trim();
          if (hiredFrom && explicitSource && explicitSource !== hiredFrom.memberId) {
            throw new Error(
              `Member "${member.name}" was hired from "${hiredFrom.memberId}", so "source_member_id" must match the hire provenance.`
            );
          }
          const sourceId = explicitSource || hiredFrom?.memberId || shareRecord?.sourceMemberId || '';
          if (!sourceId) {
            throw new Error(
              `Member "${member.name}" has no hire provenance; pass "source_member_id" to compare or import shared rules.`
            );
          }
          if (sourceId === member.id) {
            throw new Error('Selective sharing needs a distinct source member; a member cannot share with itself.');
          }
          const source = fresh.members.find((candidate) => candidate.id === sourceId);
          if (!source) {
            throw new Error(`Source member "${sourceId}" was not found in the organization.`);
          }
          const sourceActive = await history.getActiveRule(source.id);
          const hireActive = await history.getActiveRule(member.id);
          const comparison = compareSelectiveShare({
            hiredFrom: hiredFrom ? { memberId: hiredFrom.memberId, ruleVersion: hiredFrom.ruleVersion } : null,
            baseline: {
              rule: shareRecord?.baseline?.rule ?? null,
              skills: shareRecord?.baseline?.skills ?? null,
            },
            source: {
              rule: sourceActive ? { version: sourceActive.version, ruleText: sourceActive.ruleText } : null,
              skills: source.skills ?? [],
            },
            hire: {
              rule: hireActive ? { version: hireActive.version, ruleText: hireActive.ruleText } : null,
              skills: member.skills ?? [],
            },
          });
          const review = describeSelectiveShareReview(comparison);

          if (action === 'compare') {
            return {
              memberId: member.id,
              memberName: member.name,
              sourceMemberId: source.id,
              sourceMemberName: source.name,
              baselineRecorded: comparison.rule.flags.baselineAvailable,
              comparison,
              review,
            };
          }

          if (action === 'import') {
            const plan = planSelectiveShareMerge({
              comparison,
              selection: {
                rule: args.select_rule === true ? { decision: 'import_source' } : undefined,
                skills: Array.isArray(args.select_skills)
                  ? args.select_skills.map((value) => String(value))
                  : undefined,
                acknowledgeLocalEdits: args.acknowledge_local_edits === true,
              },
            });
            if (!plan.provenance) {
              return {
                memberId: member.id,
                memberName: member.name,
                sourceMemberId: source.id,
                applied: { rule: false, importedRuleVersion: null as number | null, skills: [] as string[] },
                skipped: { rule: plan.rule.skipReason, skills: plan.skills.skipped },
                importId: null as string | null,
                comparison,
                review,
              };
            }
            const importedRule = plan.rule.applied ? plan.rule.importedRevision : null;
            if (importedRule) {
              await history.appendRuleHistory({
                memberId: member.id,
                ruleText: importedRule.ruleText,
                source: 'import',
              });
            }
            const patch: { systemPrompt?: string; addSkills?: string[] } = {};
            if (importedRule) {
              const rules = await history.listRuleHistory(member.id);
              const base = stripRuleTexts(
                member.systemPrompt ?? '',
                rules.map((entry) => entry.ruleText)
              );
              patch.systemPrompt = composeRulePrompt(base, importedRule.ruleText);
            }
            if (plan.skills.applied.length > 0) {
              patch.addSkills = [...plan.skills.applied];
            }
            await applyMemberPatch(fresh, member.id, patch, meta);
            const importedRuleVersion = importedRule
              ? ((await history.getActiveRule(member.id))?.version ?? null)
              : null;
            const importRecord = await appendSelectiveShareImport(orgStorageService, member.id, {
              at: Date.now(),
              sourceMemberId: source.id,
              sourceRuleVersion: plan.provenance.sourceRuleVersion,
              importedRuleVersion,
              importedSkills: [...plan.skills.applied],
              previousActiveRuleVersion: comparison.rule.hire?.version ?? null,
              previousRuleText: comparison.rule.hire?.ruleText ?? null,
              previousSkills: [...comparison.skills.hire],
            });
            return {
              memberId: member.id,
              memberName: member.name,
              sourceMemberId: source.id,
              applied: {
                rule: Boolean(importedRule),
                importedRuleVersion: importRecord.importedRuleVersion,
                skills: importRecord.importedSkills,
              },
              skipped: { rule: plan.rule.skipReason, skills: plan.skills.skipped },
              importId: importRecord.id,
              provenance: plan.provenance,
              comparison,
              review,
            };
          }

          if (!shareRecord || shareRecord.imports.length === 0) {
            throw new Error(`No selective import is recorded for member "${member.name}" to roll back.`);
          }
          const requestedImportId = String(args.import_id || '').trim();
          const target = requestedImportId
            ? (shareRecord.imports.find((entry) => entry.id === requestedImportId) ?? null)
            : (shareRecord.imports.toReversed().find((entry) => entry.rolledBackAt === null) ?? null);
          if (requestedImportId && !target) {
            throw new Error(`Import "${requestedImportId}" was not found for member "${member.name}".`);
          }
          if (!target || target.rolledBackAt !== null) {
            return {
              memberId: member.id,
              memberName: member.name,
              rolledBack: false,
              reason: 'already_rolled_back',
              importId: target?.id ?? null,
            };
          }
          const rollbackPatch: { systemPrompt?: string; removeSkills?: string[] } = {};
          let ruleRollback: {
            restored: boolean;
            toVersion?: number;
            removed?: boolean;
            reason?: string;
            importedVersion?: number;
            currentVersion?: number | null;
          } | null = null;
          if (target.importedRuleVersion !== null) {
            if (hireActive?.version !== target.importedRuleVersion) {
              ruleRollback = {
                restored: false,
                reason: 'later_local_edit',
                importedVersion: target.importedRuleVersion,
                currentVersion: hireActive?.version ?? null,
              };
            } else if (target.previousActiveRuleVersion === null) {
              // The import created the member's first rule; removing it means clearing
              // the active revision and stripping every rule text from the prompt.
              await history.clearActiveRule(member.id);
              const rules = await history.listRuleHistory(member.id);
              rollbackPatch.systemPrompt = stripRuleTexts(
                member.systemPrompt ?? '',
                rules.map((entry) => entry.ruleText)
              );
              ruleRollback = { restored: true, removed: true };
            } else {
              const restored = await history.rollbackToVersion({
                memberId: member.id,
                targetVersion: target.previousActiveRuleVersion,
              });
              const rules = await history.listRuleHistory(member.id);
              const base = stripRuleTexts(
                member.systemPrompt ?? '',
                rules.map((entry) => entry.ruleText)
              );
              rollbackPatch.systemPrompt = composeRulePrompt(base, restored.ruleText);
              ruleRollback = { restored: true, toVersion: restored.version };
            }
          }
          const currentSkillKeys = new Set(
            (member.skills ?? []).map((skill) => skill.trim().toLowerCase()).filter(Boolean)
          );
          const removedSkills = target.importedSkills.filter((skill) =>
            currentSkillKeys.has(skill.trim().toLowerCase())
          );
          if (removedSkills.length > 0) {
            rollbackPatch.removeSkills = removedSkills;
          }
          if (Object.keys(rollbackPatch).length > 0) {
            await applyMemberPatch(fresh, member.id, rollbackPatch, meta);
          }
          const fullyRolledBack = target.importedRuleVersion === null || ruleRollback?.restored === true;
          if (fullyRolledBack) {
            await markSelectiveShareImportRolledBack(orgStorageService, member.id, target.id, Date.now());
          }
          return {
            memberId: member.id,
            memberName: member.name,
            importId: target.id,
            rolledBack: fullyRolledBack,
            rule: ruleRollback,
            skills: { removed: removedSkills },
            review,
          };
        }

        throw new Error(
          `rule_history action "${action}" is not supported (list, active, rollback, promote, compare, import, rollback_import).`
        );
      });
    }

    case 'get_status': {
      return {
        status: 'healthy',
        masterRoot: state.hierarchy.rootCeo.workspacePath || null,
        departmentsCount: state.hierarchy.departments.length,
        projectsCount: state.projects.length,
        membersCount: state.members.length,
        nodeStatuses: {},
      };
    }

    case 'ask_user': {
      const question = String(args.question || '').trim();
      if (!question) throw new Error('ask_user requires "question".');
      const rawMembers = args.suggestedMembers || args.members;
      const rawProjectId = args.projectId || args.project_id;
      const projectId = typeof rawProjectId === 'string' ? rawProjectId : undefined;
      const payload = {
        asked: true,
        question,
        members: rawMembers,
        suggestedMembers: rawMembers,
        projectId,
        project_id: projectId,
      };
      emitOrgEvent('org.askUser', payload);
      return payload;
    }

    default:
      throw new Error(`Unsupported organizational tool: "${tool}".`);
  }
}

/**
 * After a task completes, dispatch ready dependent tasks in the main process
 * (backend-team message or a fresh member directive run). Extracted from the
 * former renderer auto-runner.
 */
export async function triggerReadyDependentTasksInMain(completedTaskId: string): Promise<string[]> {
  const { findReadyDependentTasks } = await import('@/common/org/orgTaskRules');
  const tasks = await orgTaskService.listTasks({ limit: 500 });
  const ready = findReadyDependentTasks(completedTaskId, tasks.tasks);
  const dispatched: string[] = [];
  for (const task of ready) {
    try {
      const state = await loadState();
      const project = task.projectId ? state.projects.find((p) => p.id === task.projectId) : undefined;
      const text = [task.title, task.description].filter(Boolean).join('\n\n') + `\n\n[org-task:${task.id}]`;
      let receivingConversationId: string | undefined;
      if (project?.backendTeamId) {
        await sendBackendTeamMessage(project.backendTeamId, text);
      } else if (task.ownerMemberId) {
        const controller = new AbortController();
        const step = await runOrgDirectiveStep({
          runId: `run-deptask-${task.id}`,
          signal: controller.signal,
          directive: text,
          depth: 0,
          projectId: task.projectId ?? undefined,
          departmentId: task.departmentId ?? undefined,
          targetType: 'member',
          targetId: task.ownerMemberId,
          toNodeId: task.ownerMemberId,
        });
        const payload = step.resultPayload as { conversationId?: unknown } | undefined;
        if (typeof payload?.conversationId === 'string') receivingConversationId = payload.conversationId;
      } else {
        continue;
      }
      await orgTaskService.updateTask({
        id: task.id,
        status: 'in_progress',
        // Durable receiving-chat link, as in the assignment path: reopening the
        // task must attach to the run's own conversation.
        conversationId: receivingConversationId,
        actorId: 'org-auto-runner',
        actorName: 'automation',
        actorKind: 'system',
      });
      dispatched.push(task.id);
    } catch (err) {
      logger.warn(`[orgStateToolExecutor] dependent task ${task.id} dispatch failed:`, err);
    }
  }
  if (dispatched.length) emitOrgEvent('org.stateChanged', { timestamp: Date.now() });
  return dispatched;
}

const VALID_LAUNCH_CATEGORIES = new Set<EcoLaunchCheckCategory>([
  'features',
  'qa',
  'store',
  'analytics',
  'marketing',
  'infra',
]);

async function tryExecuteEcosystemMentorTool(
  tool: string,
  args: Record<string, unknown>
): Promise<{ handled: true; result: unknown } | { handled: false }> {
  const repo = EcosystemRepository.getInstance();
  switch (tool) {
    case 'get_morning_briefing': {
      const dateKey = typeof args.dateKey === 'string' ? args.dateKey : undefined;
      const kind = args.kind === 'night' ? 'night' : 'morning';
      const energyPct = typeof args.energyPct === 'number' ? args.energyPct : undefined;
      const result = await morningBriefingService.buildMorningBriefing({ dateKey, kind, energyPct });
      return { handled: true, result };
    }

    case 'get_ecosystem_snapshot': {
      const dateKey = typeof args.dateKey === 'string' ? args.dateKey : undefined;
      const [overview, social, apps, freelance, health] = await Promise.all([
        repo.getOverviewSnapshot(dateKey),
        growthTrackerService.getSocialGrowthSummary({ referenceDateKey: dateKey }),
        growthTrackerService.getAppDevSummaries(),
        freelancePipelineService.getPipelineSummary(),
        habitHealthService.getLifeHealthDashboard(dateKey),
      ]);
      return {
        handled: true,
        result: {
          overview,
          social: {
            channelsCount: social.channels.length,
            totalViews: social.totalViews,
            totalSubscribers: social.totalSubscribers,
            combinedPaceGauge: social.combinedPaceGauge,
          },
          apps: apps.map((a) => ({
            id: a.product.id,
            name: a.product.name,
            readinessScore: a.readiness.score,
            bottleneck: a.readiness.singleBottleneck,
          })),
          freelance: {
            totalLeads: freelance.totalLeads,
            draftProposalsCount: freelance.draftProposalsCount,
            spotlightLead: freelance.spotlightLead,
          },
          health: {
            readiness: health.readiness,
            habitsCount: health.habits.length,
            recentWorkoutsCount7d: health.recentWorkoutsCount7d,
          },
        },
      };
    }

    case 'get_today_action_plan': {
      const dateKey = typeof args.dateKey === 'string' ? args.dateKey : undefined;
      const energyPct = typeof args.energyPct === 'number' ? args.energyPct : undefined;
      const built = await morningBriefingService.buildMorningBriefing({ dateKey, energyPct });
      return {
        handled: true,
        result: {
          dateKey: built.snapshot.dateKey,
          todaySplit: built.todaySplit,
          dailyExecutionScore: built.dailyExecutionScore,
          energyPlan: built.energyPlan,
          waitingForYouCount: built.waitingForYou.length,
        },
      };
    }

    case 'approve_ai_daily_plan': {
      const paused = await repo.getPauseAll();
      if (paused) {
        return {
          handled: true,
          result: {
            approved: false,
            reason: 'pause_all_active',
            queuedJobIds: [],
          },
        };
      }
      const dateKey = typeof args.dateKey === 'string' ? args.dateKey : undefined;
      const requestedIds = Array.isArray(args.taskIds) ? new Set(args.taskIds.map((id) => String(id))) : null;
      const built = await morningBriefingService.buildMorningBriefing({ dateKey });
      const candidates = built.todaySplit.aiAutonomous.filter(
        (task) => task.status !== 'done' && (!requestedIds || requestedIds.has(task.id))
      );
      const now = Date.now();
      const queuedJobIds: string[] = [];
      for (const task of candidates) {
        const enqueued = await repo.enqueueJob({
          idempotencyKey: `daily-plan:${built.snapshot.dateKey}:${task.id}`,
          sourceType: 'briefing',
          sourceId: task.id,
          name: task.title,
          departmentId: task.departmentId ?? null,
          projectId: null,
          teamId: null,
          directive: task.title,
          timezone: null,
          category: 'autonomous_safe',
          autonomyPolicy: 'approval_required',
          status: 'queued',
          maxAttempts: 2,
          sideEffectPossible: false,
          scheduledAt: now,
          nextAttemptAt: now,
          startedAt: null,
          finishedAt: null,
          runId: null,
          lastError: null,
        });
        queuedJobIds.push(enqueued.job.id);
      }
      return {
        handled: true,
        result: {
          approved: true,
          dateKey: built.snapshot.dateKey,
          queuedCount: queuedJobIds.length,
          queuedJobIds,
        },
      };
    }

    case 'log_life_checkin': {
      const dateKey = typeof args.dateKey === 'string' ? args.dateKey : undefined;
      const checkin = await habitHealthService.recordDailyCheckin({
        dateKey,
        moodScore: typeof args.moodScore === 'number' ? args.moodScore : undefined,
        energyScore: typeof args.energyScore === 'number' ? args.energyScore : undefined,
        stressScore: typeof args.stressScore === 'number' ? args.stressScore : undefined,
        sleepHours: typeof args.sleepHours === 'number' ? args.sleepHours : undefined,
        waterGlasses: typeof args.waterGlasses === 'number' ? args.waterGlasses : undefined,
        exerciseMinutes: typeof args.exerciseMinutes === 'number' ? args.exerciseMinutes : undefined,
        steps: typeof args.steps === 'number' ? args.steps : undefined,
        emotionTags: Array.isArray(args.emotionTags) ? args.emotionTags.map(String) : undefined,
        journalNote: typeof args.journalNote === 'string' ? args.journalNote : undefined,
        source: 'root_ceo_tool',
      });
      let habitResult: unknown = null;
      if (typeof args.habitId === 'string' && args.habitId.trim()) {
        const matched = await repo.findHabitByNameOrId(args.habitId);
        if (matched) {
          habitResult = await habitHealthService.logHabitCompletion({
            habitId: matched.id,
            dateKey,
            completed: args.habitCompleted !== false,
            source: 'root_ceo_tool',
          });
        }
      }
      return { handled: true, result: { ...checkin, habitResult } };
    }

    case 'draft_freelance_proposal': {
      const leadId = String(args.leadId ?? '').trim();
      if (!leadId) throw new Error('draft_freelance_proposal requires "leadId".');
      const result = await freelancePipelineService.draftProposal({
        leadId,
        bidAmount: typeof args.bidAmount === 'number' ? args.bidAmount : undefined,
        currency: typeof args.currency === 'string' ? args.currency : undefined,
        highlights: Array.isArray(args.highlights) ? args.highlights.map(String) : undefined,
        customPitch: typeof args.customPitch === 'string' ? args.customPitch : undefined,
        draftedBy: 'ai',
      });
      return { handled: true, result };
    }

    case 'record_app_launch_check': {
      const productId = String(args.productId ?? '').trim();
      const categoryRaw = String(args.category ?? '').trim() as EcoLaunchCheckCategory;
      const label = String(args.label ?? '').trim();
      if (!productId || !label || !VALID_LAUNCH_CATEGORIES.has(categoryRaw)) {
        throw new Error('record_app_launch_check requires valid "productId", "category", and "label".');
      }
      const result = await growthTrackerService.recordLaunchCheck({
        productId,
        category: categoryRaw,
        label,
        completed: Boolean(args.completed),
        weight: typeof args.weight === 'number' ? args.weight : undefined,
        evidenceUrl: typeof args.evidenceUrl === 'string' ? args.evidenceUrl : undefined,
      });
      return { handled: true, result };
    }

    case 'generate_weekly_mentor_letter': {
      const referenceDateKey = typeof args.referenceDateKey === 'string' ? args.referenceDateKey : undefined;
      const result = await habitHealthService.buildWeeklyMentorLetterContext(referenceDateKey);
      return { handled: true, result };
    }

    case 'organize_org_card_layout': {
      return enqueueMutation(async () => {
        const rawLayout = await orgStorageService.loadData(LIFE_LAYOUT_STORAGE_KEY);
        let currentLayout: LifeLayoutConfig = createDefaultLifeLayout();
        if (rawLayout) {
          try {
            currentLayout = reconcileLifeLayout(JSON.parse(rawLayout) as Partial<LifeLayoutConfig>);
          } catch {
            currentLayout = createDefaultLifeLayout();
          }
        }

        const rawUndo = await orgStorageService.loadData(LIFE_LAYOUT_UNDO_STORAGE_KEY);
        let undoStack: LifeLayoutConfig[] = [];
        if (rawUndo) {
          try {
            const parsed: unknown = JSON.parse(rawUndo);
            if (Array.isArray(parsed)) undoStack = parsed as LifeLayoutConfig[];
          } catch {
            undoStack = [];
          }
        }

        const op = String(args.op ?? '').trim();
        let command: OrgCardLayoutCommand | null = null;
        if (op === 'move_before' || op === 'move_after') {
          command = {
            op,
            widgetId: String(args.widgetId ?? ''),
            targetWidgetId: String(args.targetWidgetId ?? ''),
          };
        } else if (op === 'move_to_index') {
          command = { op, widgetId: String(args.widgetId ?? ''), index: Number(args.index ?? 0) };
        } else if (op === 'set_visibility') {
          command = { op, widgetId: String(args.widgetId ?? ''), visible: Boolean(args.visible) };
        } else if (op === 'set_span') {
          const span = args.span === 'full' ? 'full' : 'half';
          command = { op, widgetId: String(args.widgetId ?? ''), span };
        } else if (op === 'set_density') {
          const density = args.density === 'compact' || args.density === 'collapsed' ? args.density : 'expanded';
          command = { op, widgetId: String(args.widgetId ?? ''), density };
        } else if (op === 'set_bulk_density') {
          const keepExpanded = Array.isArray(args.keepExpanded) ? args.keepExpanded.map(String) : [];
          const othersDensity =
            args.othersDensity === 'compact' || args.othersDensity === 'expanded' ? args.othersDensity : 'collapsed';
          command = { op, keepExpanded, othersDensity };
        } else if (op === 'apply_preset') {
          const preset =
            args.preset === 'morning_focus' || args.preset === 'creator_studio' || args.preset === 'executive_org'
              ? args.preset
              : 'default';
          command = { op, preset };
        } else if (op === 'set_focus_filter') {
          const focusFilter =
            args.focusFilter === 'summary' ||
            args.focusFilter === 'health' ||
            args.focusFilter === 'plans' ||
            args.focusFilter === 'social' ||
            args.focusFilter === 'org'
              ? args.focusFilter
              : 'all';
          command = { op, focusFilter };
        } else if (op === 'set_timeframe') {
          const timeframe =
            args.timeframe === '7d' || args.timeframe === '90d' || args.timeframe === '2027' ? args.timeframe : '30d';
          command = { op, timeframe };
        } else if (op === 'toggle_summary_strip') {
          command = { op, visible: Boolean(args.visible) };
        } else if (op === 'open_drilldown') {
          const kind = String(args.drilldownKind ?? '');
          const id = String(args.drilldownId ?? '').trim();
          const title = typeof args.drilldownTitle === 'string' ? args.drilldownTitle : undefined;
          if (kind === 'department' && id) {
            command = { op, drilldown: { kind: 'department', id, title } };
          } else if (kind === 'project' && id) {
            command = {
              op,
              drilldown: {
                kind: 'project',
                id,
                departmentId: String(args.drilldownDepartmentId ?? ''),
                title,
              },
            };
          } else if (kind === 'goal' && id) {
            command = { op, drilldown: { kind: 'goal', id, title } };
          } else if (kind === 'widget' && id) {
            const resolvedWidget = resolveLifeWidgetId(id);
            if (!resolvedWidget) {
              throw new Error(`Unknown widget "${id}" for open_drilldown.`);
            }
            command = { op, drilldown: { kind: 'widget', id: resolvedWidget, title } };
          } else {
            throw new Error('open_drilldown requires valid drilldownKind and drilldownId.');
          }
        } else if (op === 'close_drilldown' || op === 'undo' || op === 'reset') {
          command = { op };
        }

        if (!command) {
          throw new Error(`Unsupported organize_org_card_layout operation "${op}".`);
        }

        const previousLayout = command.op === 'undo' ? (undoStack[undoStack.length - 1] ?? null) : null;
        const applied = applyLifeLayoutCommand(currentLayout, command, {
          actor: 'agent',
          previousLayout,
        });
        if (!applied.ok) {
          return {
            handled: true,
            result: { ok: false, error: applied.error ?? 'Layout update rejected.' },
          };
        }

        const nextUndoStack =
          command.op === 'undo'
            ? undoStack.slice(0, -1)
            : command.op === 'open_drilldown' || command.op === 'close_drilldown'
              ? undoStack
              : [...undoStack.slice(-19), currentLayout];

        await orgStorageService.saveData(LIFE_LAYOUT_STORAGE_KEY, JSON.stringify(applied.layout));
        await orgStorageService.saveData(LIFE_LAYOUT_UNDO_STORAGE_KEY, JSON.stringify(nextUndoStack));

        const receipt: LayoutCommandReceipt = {
          id: `layout-rcpt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          target: 'life',
          summary: applied.summary,
          affectedIds: applied.affectedWidgetIds,
          drilldownAction: applied.drilldownAction ?? null,
          undoable: command.op !== 'undo' && command.op !== 'open_drilldown' && command.op !== 'close_drilldown',
          timestamp: Date.now(),
          actor: 'agent',
        };

        emitOrgEvent('org.layoutChanged', {
          target: 'life',
          layout: applied.layout,
          receipt,
          timestamp: receipt.timestamp,
        });

        return {
          handled: true,
          result: {
            ok: true,
            summary: applied.summary,
            affectedWidgetIds: applied.affectedWidgetIds,
            receipt,
          },
        };
      });
    }

    case 'organize_sidebar_cards': {
      return enqueueMutation(async () => {
        const rawSidebar = await orgStorageService.loadData(SIDEBAR_CARDS_STORAGE_KEY);
        let currentConfig: SidebarCardsConfig = createDefaultSidebarCards();
        if (rawSidebar) {
          try {
            currentConfig = reconcileSidebarCards(JSON.parse(rawSidebar) as Partial<SidebarCardsConfig>);
          } catch {
            currentConfig = createDefaultSidebarCards();
          }
        }

        const op = String(args.op ?? '').trim();
        let command: SidebarCardCommand | null = null;
        if (op === 'move_before' || op === 'move_after') {
          command = {
            op,
            cardId: String(args.cardId ?? ''),
            targetCardId: String(args.targetCardId ?? ''),
          };
        } else if (op === 'move_to_index') {
          command = { op, cardId: String(args.cardId ?? ''), index: Number(args.index ?? 0) };
        } else if (op === 'set_visibility') {
          command = { op, cardId: String(args.cardId ?? ''), visible: Boolean(args.visible) };
        } else if (op === 'toggle_more_views') {
          command = { op, expanded: Boolean(args.expanded) };
        } else if (op === 'reset') {
          command = { op };
        }

        if (!command) {
          throw new Error(`Unsupported organize_sidebar_cards operation "${op}".`);
        }

        const applied = applySidebarCardCommand(currentConfig, command, { actor: 'agent' });
        if (!applied.ok) {
          return {
            handled: true,
            result: { ok: false, error: applied.error ?? 'Sidebar card update rejected.' },
          };
        }

        await orgStorageService.saveData(SIDEBAR_CARDS_STORAGE_KEY, JSON.stringify(applied.config));

        const receipt: LayoutCommandReceipt = {
          id: `sidebar-rcpt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          target: 'sidebar',
          summary: applied.summary,
          affectedIds: applied.affectedCardIds,
          undoable: true,
          timestamp: Date.now(),
          actor: 'agent',
        };

        emitOrgEvent('org.layoutChanged', {
          target: 'sidebar',
          sidebarCards: applied.config,
          receipt,
          timestamp: receipt.timestamp,
        });

        return {
          handled: true,
          result: {
            ok: true,
            summary: applied.summary,
            affectedCardIds: applied.affectedCardIds,
            receipt,
          },
        };
      });
    }

    default:
      return { handled: false };
  }
}
