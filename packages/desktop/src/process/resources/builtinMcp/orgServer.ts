#!/usr/bin/env node
/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Built-in MCP server for Organization Management ("aionui-org").
 * Runs as a standalone stdio process spawned by the MCP client (e.g. ACP agent session).
 * Forwards tool execution to the main process bridge via authenticated HTTP.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { BUILTIN_ORG_MCP_NAME } from './constants';
import { getDataPath } from '@process/utils';

const logDiagnostic = (message: string): void => {
  process.stderr.write(`[builtin-mcp-org] ${message}\n`);
};

type OrgMemberRecord = {
  id: string;
  canonicalAgentId?: string;
  name: string;
  role: string;
  skills?: string[];
  systemPrompt?: string;
  assignedTeamIds?: string[];
  lastActiveAt?: number;
  status?: string;
};

type OrgTeamRecord = {
  id: string;
  name: string;
  parentTeamId?: string | null;
  specialistMembers?: OrgMemberRecord[];
  subTeams?: OrgTeamRecord[];
};

type OrgProjectRecord = {
  id: string;
  name: string;
  departmentId: string;
  workspacePath?: string;
  goal?: string;
  memberIds?: string[];
  updatedAt?: number;
};

type OrgDeptRecord = {
  id: string;
  name: string;
  workspacePath?: string;
  description?: string;
  teams?: OrgTeamRecord[];
};

type OrgHierarchyRecord = {
  rootCeo?: { workspacePath?: string };
  departments?: OrgDeptRecord[];
};

type OrgLocalDb = {
  prepare(sql: string): {
    get(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
    run(...params: unknown[]): unknown;
  };
  exec(sql: string): void;
};

let orgDb: OrgLocalDb | null = null;

function resolveDbPath(): string {
  const candidates: string[] = [process.env.AIONUI_DB_PATH].filter(Boolean) as string[];

  try {
    const p = path.join(getDataPath(), 'aionui.db');
    candidates.push(p);
  } catch {
    // ignore
  }

  const homedir = os.homedir();
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(homedir, 'AppData', 'Roaming');
    candidates.push(path.join(appData, 'Shiraj Agent', 'shiraj agent', 'aionui.db'));
    candidates.push(path.join(appData, 'shiraj agent', 'shiraj agent', 'aionui.db'));
    candidates.push(path.join(appData, 'AionUi', 'aionui', 'aionui.db'));
    candidates.push(path.join(appData, 'AionUi-Dev', 'aionui', 'aionui.db'));
  } else if (process.platform === 'darwin') {
    candidates.push(path.join(homedir, 'Library', 'Application Support', 'Shiraj Agent', 'shiraj agent', 'aionui.db'));
    candidates.push(path.join(homedir, 'Library', 'Application Support', 'shiraj agent', 'shiraj agent', 'aionui.db'));
    candidates.push(path.join(homedir, 'Library', 'Application Support', 'AionUi', 'aionui', 'aionui.db'));
    candidates.push(path.join(homedir, 'Library', 'Application Support', 'AionUi-Dev', 'aionui', 'aionui.db'));
  } else {
    const configHome = process.env.XDG_CONFIG_HOME || path.join(homedir, '.config');
    candidates.push(path.join(configHome, 'Shiraj Agent', 'shiraj agent', 'aionui.db'));
    candidates.push(path.join(configHome, 'shiraj agent', 'shiraj agent', 'aionui.db'));
    candidates.push(path.join(configHome, 'AionUi', 'aionui', 'aionui.db'));
    candidates.push(path.join(configHome, 'AionUi-Dev', 'aionui', 'aionui.db'));
  }

  candidates.push(path.join(process.cwd(), 'aionui.db'));

  for (const c of candidates) {
    if (fs.existsSync(c)) {
      return c;
    }
  }

  try {
    return path.join(getDataPath(), 'aionui.db');
  } catch {
    return candidates[0] || 'aionui.db';
  }
}

function readOrgBridgeDiscovery(): { port: string; token: string } | null {
  const candidates: string[] = [];
  if (process.env.AIONUI_ORG_BRIDGE_DISCOVERY_FILE) {
    candidates.push(process.env.AIONUI_ORG_BRIDGE_DISCOVERY_FILE);
  }
  try {
    candidates.push(path.join(getDataPath(), 'org-bridge.json'));
  } catch {
    // ignore
  }
  try {
    candidates.push(path.join(path.dirname(resolveDbPath()), 'org-bridge.json'));
  } catch {
    // ignore
  }
  candidates.push(path.join(os.tmpdir(), 'aionui-org-bridge.json'));

  for (const filePath of candidates) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as { port?: number | string; token?: string };
      if (parsed && parsed.port && typeof parsed.token === 'string' && parsed.token.length > 0) {
        return { port: String(parsed.port), token: parsed.token };
      }
    } catch {
      // ignore malformed or unreadable discovery file
    }
  }
  return null;
}

function openOrgDb(): OrgLocalDb {
  if (orgDb) return orgDb;
  const dbPath = resolveDbPath();

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { DatabaseSync } = require('node:sqlite');
    if (DatabaseSync) {
      const syncDb = new DatabaseSync(dbPath, { open: true });
      orgDb = syncDb;
      return syncDb;
    }
  } catch {
    // fall through to better-sqlite3
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const BetterSqlite3 = require('better-sqlite3');
    const bDb = new BetterSqlite3(dbPath);
    bDb.pragma('busy_timeout = 5000');
    try {
      bDb.pragma('journal_mode = WAL');
    } catch {}
    orgDb = bDb;
    return bDb;
  } catch (err) {
    logDiagnostic(`Database open failed for ${dbPath}: ${err instanceof Error ? err.message : String(err)}`);
    throw err;
  }
}

function execLocalOrgTool(
  tool: string,
  args: Record<string, any>,
  role: string,
  deptId?: string,
  projectId?: string
): { success: boolean; result?: unknown; error?: string } | null {
  try {
    const db = openOrgDb();

    switch (tool) {
      case 'list_org': {
        const hierarchyRow = db.prepare('SELECT value FROM org_state WHERE key = ?').get('aionui:org-hierarchy') as
          | { value: string }
          | undefined;
        const projectsRow = db.prepare('SELECT value FROM org_state WHERE key = ?').get('aionui:org-projects') as
          | { value: string }
          | undefined;
        const membersRow = db.prepare('SELECT value FROM org_state WHERE key = ?').get('aionui:org-members') as
          | { value: string }
          | undefined;

        const hierarchy = (hierarchyRow ? JSON.parse(hierarchyRow.value) : { rootCeo: {}, departments: [] }) as OrgHierarchyRecord;
        const allProjects = (projectsRow ? JSON.parse(projectsRow.value) : []) as OrgProjectRecord[];
        const allMembers = (membersRow ? JSON.parse(membersRow.value) : []) as OrgMemberRecord[];

        let depts = hierarchy.departments || [];
        let projs = allProjects;
        if ((role === 'department_head' || role === 'team_lead') && deptId) {
          depts = depts.filter((d) => d.id === deptId);
          projs = projs.filter((p) => p.departmentId === deptId);
        }

        const deptIds = new Set(depts.map((d) => d.id));

        const memberMap = new Map<string, { id: string; name: string; role: string; skills?: string[] }>();
        for (const m of allMembers) {
          if (m && m.id) {
            memberMap.set(m.id, { id: m.id, name: m.name, role: m.role, skills: m.skills });
          }
        }
        const collectMembersFromTeams = (teams: OrgTeamRecord[]) => {
          for (const t of teams || []) {
            for (const sm of t.specialistMembers || []) {
              if (sm && sm.id && !memberMap.has(sm.id)) {
                memberMap.set(sm.id, { id: sm.id, name: sm.name, role: sm.role, skills: sm.skills });
              }
            }
            if (Array.isArray(t.subTeams) && t.subTeams.length > 0) {
              collectMembersFromTeams(t.subTeams);
            }
          }
        };
        type SerializedTeam = {
          id: string;
          name: string;
          parentTeamId: string | null;
          specialistMembers: Array<{ id: string; name: string; role: string }>;
          subTeams?: SerializedTeam[];
        };
        const serializeTeams = (teams: OrgTeamRecord[]): SerializedTeam[] =>
          (teams || []).map((t) => ({
            id: t.id,
            name: t.name,
            parentTeamId: t.parentTeamId ?? null,
            specialistMembers: (t.specialistMembers || []).map((sm) => ({
              id: sm.id,
              name: sm.name,
              role: sm.role,
            })),
            ...(Array.isArray(t.subTeams) && t.subTeams.length > 0 ? { subTeams: serializeTeams(t.subTeams) } : {}),
          }));

        for (const d of depts) {
          collectMembersFromTeams(d.teams || []);
        }

        return {
          success: true,
          result: {
            masterRoot: hierarchy.rootCeo?.workspacePath || null,
            departments: depts.map((d) => ({
              id: d.id,
              name: d.name,
              workspacePath: d.workspacePath,
              description: d.description,
              teams: serializeTeams(d.teams || []),
              projects: projs
                .filter((p) => p.departmentId === d.id)
                .map((p) => ({
                  id: p.id,
                  name: p.name,
                  workspacePath: p.workspacePath,
                  goal: p.goal,
                  memberIds: p.memberIds || [],
                })),
            })),
            projects: projs.map((p) => ({
              id: p.id,
              name: p.name,
              departmentId: p.departmentId,
              workspacePath: p.workspacePath,
              goal: p.goal,
              memberIds: p.memberIds || [],
            })),
            members: Array.from(memberMap.values()),
            departmentsCount: depts.length,
            projectsCount: projs.length,
            membersCount: memberMap.size,
            _scopeFiltered: deptIds.size > 0 ? Array.from(deptIds) : undefined,
          },
        };
      }

      case 'assign_member': {
        const pid = String(args.projectId || '').trim();
        const tid = String(args.teamId || '').trim();
        const mid = String(args.memberId || '').trim();
        if (!mid || (!pid && !tid)) {
          return { success: false, error: 'assign_member requires "memberId" and either "projectId" or "teamId".' };
        }

        if (!pid && tid) {
          // Team-only assignment is handled authoritatively by the renderer store.
          return null;
        }

        if ((role === 'department_head' || role === 'team_lead') && deptId) {
          try {
            const proj = db.prepare('SELECT department_id FROM org_projects WHERE id = ?').get(pid) as
              | { department_id: string }
              | undefined;
            if (proj && proj.department_id !== deptId) {
              return {
                success: false,
                error: `Access denied: ${role} can only assign members to projects in its own department (${deptId}), not "${pid}".`,
              };
            }
          } catch {}
        }

        try {
          const proj = db.prepare('SELECT member_ids FROM org_projects WHERE id = ?').get(pid) as
            | { member_ids: string }
            | undefined;
          if (proj) {
            const currentIds: string[] = proj.member_ids ? JSON.parse(proj.member_ids) : [];
            if (!currentIds.includes(mid)) {
              const nextIds = [...currentIds, mid];
              db.prepare('UPDATE org_projects SET member_ids = ?, updated_at = ? WHERE id = ?').run(
                JSON.stringify(nextIds),
                Date.now(),
                pid
              );
            }
          }
        } catch {}

        const stateRow = db.prepare('SELECT value FROM org_state WHERE key = ?').get('aionui:org-projects') as
          | { value: string }
          | undefined;
        if (stateRow) {
          const allProjects = JSON.parse(stateRow.value) as OrgProjectRecord[];
          let changed = false;
          const nextProjects = allProjects.map((p) => {
            if (p.id === pid) {
              const currentIds: string[] = p.memberIds || [];
              if (!currentIds.includes(mid)) {
                changed = true;
                return { ...p, memberIds: [...currentIds, mid] };
              }
            }
            return p;
          });
          if (changed) {
            db.prepare('UPDATE org_state SET value = ?, updated_at = ? WHERE key = ?').run(
              JSON.stringify(nextProjects),
              Date.now(),
              'aionui:org-projects'
            );
          }
        }

        return { success: true, result: { projectId: pid, memberId: mid, assigned: true } };
      }

      case 'remove_member': {
        const mid = String(args.memberId || '').trim();
        const pid = args.projectId ? String(args.projectId).trim() : undefined;
        const tid = args.teamId ? String(args.teamId).trim() : undefined;
        const did = args.departmentId ? String(args.departmentId).trim() : undefined;
        if (!mid) {
          return { success: false, error: 'remove_member requires "memberId".' };
        }

        let removed = false;

        if (pid) {
          try {
            const proj = db.prepare('SELECT member_ids FROM org_projects WHERE id = ?').get(pid) as
              | { member_ids: string }
              | undefined;
            if (proj && proj.member_ids) {
              const currentIds: string[] = JSON.parse(proj.member_ids);
              if (currentIds.includes(mid)) {
                const next = currentIds.filter((id) => id !== mid);
                db.prepare('UPDATE org_projects SET member_ids = ?, updated_at = ? WHERE id = ?').run(
                  JSON.stringify(next),
                  Date.now(),
                  pid
                );
                removed = true;
              }
            }
          } catch {}
        }

        const stateRow = db.prepare('SELECT value FROM org_state WHERE key = ?').get('aionui:org-projects') as
          | { value: string }
          | undefined;
        if (stateRow) {
          const allProjects = JSON.parse(stateRow.value) as OrgProjectRecord[];
          let changed = false;
          const nextProjects = allProjects.map((p) => {
            const shouldCheck = pid ? p.id === pid : did ? p.departmentId === did : true;
            if (shouldCheck && p.memberIds && p.memberIds.includes(mid)) {
              changed = true;
              removed = true;
              return { ...p, memberIds: p.memberIds.filter((id: string) => id !== mid) };
            }
            return p;
          });
          if (changed) {
            db.prepare('UPDATE org_state SET value = ?, updated_at = ? WHERE key = ?').run(
              JSON.stringify(nextProjects),
              Date.now(),
              'aionui:org-projects'
            );
          }
        }

        const hierRow = db.prepare('SELECT value FROM org_state WHERE key = ?').get('aionui:org-hierarchy') as
          | { value: string }
          | undefined;
        if (hierRow) {
          const hier = JSON.parse(hierRow.value) as OrgHierarchyRecord;
          let changed = false;
          if (hier.departments) {
            const removeMemberFromTeams = (teams: OrgTeamRecord[]): OrgTeamRecord[] =>
              (teams || []).map((t) => {
                let nextTeam = t;
                if (!tid || t.id === tid) {
                  const hasMem = (t.specialistMembers || []).some(
                    (m) => m.id === mid || m.canonicalAgentId === mid
                  );
                  if (hasMem) {
                    changed = true;
                    removed = true;
                    nextTeam = {
                      ...t,
                      specialistMembers: (t.specialistMembers || []).filter(
                        (m) => m.id !== mid && m.canonicalAgentId !== mid
                      ),
                    };
                  }
                }
                if (Array.isArray(nextTeam.subTeams) && nextTeam.subTeams.length > 0) {
                  nextTeam = { ...nextTeam, subTeams: removeMemberFromTeams(nextTeam.subTeams) };
                }
                return nextTeam;
              });
            hier.departments = hier.departments.map((d) => {
              if (did && d.id !== did) return d;
              return {
                ...d,
                teams: removeMemberFromTeams(d.teams || []),
              };
            });
          }
          if (changed) {
            db.prepare('UPDATE org_state SET value = ?, updated_at = ? WHERE key = ?').run(
              JSON.stringify(hier),
              Date.now(),
              'aionui:org-hierarchy'
            );
          }
        }

        return {
          success: true,
          result: { memberId: mid, removed, projectId: pid || null, teamId: tid || null, departmentId: did || null },
        };
      }

      case 'delete_member': {
        const mid = String(args.memberId || '').trim();
        if (!mid) {
          return { success: false, error: 'delete_member requires "memberId".' };
        }

        try {
          db.prepare('DELETE FROM org_members WHERE id = ?').run(mid);
        } catch {}

        const membersRow = db.prepare('SELECT value FROM org_state WHERE key = ?').get('aionui:org-members') as
          | { value: string }
          | undefined;
        if (membersRow) {
          const allMembers = JSON.parse(membersRow.value) as OrgMemberRecord[];
          const nextMembers = allMembers.filter((m) => m.id !== mid && m.canonicalAgentId !== mid);
          db.prepare('UPDATE org_state SET value = ?, updated_at = ? WHERE key = ?').run(
            JSON.stringify(nextMembers),
            Date.now(),
            'aionui:org-members'
          );
        }

        try {
          const projs = db.prepare('SELECT id, member_ids FROM org_projects').all() as Array<{
            id: string;
            member_ids: string;
          }>;
          for (const p of projs) {
            if (p.member_ids) {
              const currentIds: string[] = JSON.parse(p.member_ids);
              if (currentIds.includes(mid)) {
                const next = currentIds.filter((id) => id !== mid);
                db.prepare('UPDATE org_projects SET member_ids = ?, updated_at = ? WHERE id = ?').run(
                  JSON.stringify(next),
                  Date.now(),
                  p.id
                );
              }
            }
          }
        } catch {}

        const stateRow = db.prepare('SELECT value FROM org_state WHERE key = ?').get('aionui:org-projects') as
          | { value: string }
          | undefined;
        if (stateRow) {
          const allProjects = JSON.parse(stateRow.value) as OrgProjectRecord[];
          const nextProjects = allProjects.map((p) => {
            if (p.memberIds && p.memberIds.includes(mid)) {
              return { ...p, memberIds: p.memberIds.filter((id: string) => id !== mid) };
            }
            return p;
          });
          db.prepare('UPDATE org_state SET value = ?, updated_at = ? WHERE key = ?').run(
            JSON.stringify(nextProjects),
            Date.now(),
            'aionui:org-projects'
          );
        }

        const hierRow = db.prepare('SELECT value FROM org_state WHERE key = ?').get('aionui:org-hierarchy') as
          | { value: string }
          | undefined;
        if (hierRow) {
          const hier = JSON.parse(hierRow.value) as OrgHierarchyRecord;
          if (hier.departments) {
            const deleteMemberFromTeams = (teams: OrgTeamRecord[]): OrgTeamRecord[] =>
              (teams || []).map((t) => ({
                ...t,
                specialistMembers: (t.specialistMembers || []).filter(
                  (m) => m.id !== mid && m.canonicalAgentId !== mid
                ),
                ...(Array.isArray(t.subTeams) && t.subTeams.length > 0
                  ? { subTeams: deleteMemberFromTeams(t.subTeams) }
                  : {}),
              }));
            hier.departments = hier.departments.map((d) => ({
              ...d,
              teams: deleteMemberFromTeams(d.teams || []),
            }));
            db.prepare('UPDATE org_state SET value = ?, updated_at = ? WHERE key = ?').run(
              JSON.stringify(hier),
              Date.now(),
              'aionui:org-hierarchy'
            );
          }
        }

        return {
          success: true,
          result: { memberId: mid, deleted: true },
        };
      }

      case 'remove_members_from_department_projects': {
        const did = String(args.departmentId || '').trim();
        const mids: string[] = Array.isArray(args.memberIds) ? args.memberIds : [];
        if (!did || mids.length === 0) {
          return {
            success: false,
            error: 'remove_members_from_department_projects requires "departmentId" and "memberIds".',
          };
        }

        if ((role === 'department_head' || role === 'team_lead') && deptId && did !== deptId) {
          return {
            success: false,
            error: `Access denied: ${role} can only modify projects in its own department (${deptId}), not "${did}".`,
          };
        }

        const midSet = new Set(mids);
        let changed = false;

        try {
          const projects = db
            .prepare('SELECT id, member_ids FROM org_projects WHERE department_id = ?')
            .all(did) as Array<{
            id: string;
            member_ids: string;
          }>;
          for (const proj of projects) {
            const currentIds: string[] = proj.member_ids ? JSON.parse(proj.member_ids) : [];
            const nextIds = currentIds.filter((id) => !midSet.has(id));
            if (nextIds.length !== currentIds.length) {
              db.prepare('UPDATE org_projects SET member_ids = ?, updated_at = ? WHERE id = ?').run(
                JSON.stringify(nextIds),
                Date.now(),
                proj.id
              );
              changed = true;
            }
          }
        } catch {}

        const stateRow = db.prepare('SELECT value FROM org_state WHERE key = ?').get('aionui:org-projects') as
          | { value: string }
          | undefined;
        if (stateRow) {
          const allProjects = JSON.parse(stateRow.value) as OrgProjectRecord[];
          let stateChanged = false;
          const nextProjects = allProjects.map((p) => {
            if (p.departmentId !== did) return p;
            const currentIds: string[] = p.memberIds || [];
            const nextIds = currentIds.filter((id) => !midSet.has(id));
            if (nextIds.length !== currentIds.length) {
              stateChanged = true;
              return { ...p, memberIds: nextIds, updatedAt: Date.now() };
            }
            return p;
          });
          if (stateChanged) {
            db.prepare('UPDATE org_state SET value = ?, updated_at = ? WHERE key = ?').run(
              JSON.stringify(nextProjects),
              Date.now(),
              'aionui:org-projects'
            );
          }
        }

        const hierRow = db.prepare('SELECT value FROM org_state WHERE key = ?').get('aionui:org-hierarchy') as
          | { value: string }
          | undefined;
        if (hierRow) {
          const hier = JSON.parse(hierRow.value) as OrgHierarchyRecord;
          if (hier.departments) {
            const removeMembersFromTeams = (teams: OrgTeamRecord[]): OrgTeamRecord[] =>
              (teams || []).map((t) => ({
                ...t,
                specialistMembers: (t.specialistMembers || []).filter(
                  (m) => !midSet.has(m.id) && !midSet.has(m.canonicalAgentId ?? '')
                ),
                ...(Array.isArray(t.subTeams) && t.subTeams.length > 0
                  ? { subTeams: removeMembersFromTeams(t.subTeams) }
                  : {}),
              }));
            hier.departments = hier.departments.map((d) => {
              if (d.id !== did) return d;
              return {
                ...d,
                teams: removeMembersFromTeams(d.teams || []),
              };
            });
            db.prepare('UPDATE org_state SET value = ?, updated_at = ? WHERE key = ?').run(
              JSON.stringify(hier),
              Date.now(),
              'aionui:org-hierarchy'
            );
          }
        }

        return { success: true, result: { departmentId: did, memberIds: mids, removed: changed } };
      }

      case 'assign_task': {
        const target = String(args.project_id || args.target || '').trim();
        const task = String(args.text || args.task || '').trim();
        if (!target || !task) {
          return { success: false, error: 'assign_task requires "project_id" (or "target") and "text" (or "task").' };
        }
        return {
          success: true,
          result: {
            delegated: true,
            target,
            task,
            assignedAt: Date.now(),
            status: 'queued',
            note: `Task delegated to ${target}: ${task}`,
          },
        };
      }

      case 'get_project_status': {
        const target = String(args.project_id || args.projectId || args.target || '').trim();
        return {
          success: true,
          result: {
            projectId: target,
            status: 'active',
            tasksCount: 0,
            activeTurns: 0,
          },
        };
      }

      case 'list_project_tasks': {
        const target = String(args.project_id || args.projectId || args.target || '').trim();
        return {
          success: true,
          result: {
            projectId: target,
            tasks: [],
          },
        };
      }

      case 'hire_member': {
        const name = String(args.name || '').trim();
        const roleVal = String(args.role || '').trim();
        if (!name || !roleVal) {
          return { success: false, error: 'hire_member requires "name" and "role".' };
        }
        const memId = `member-${Date.now()}`;
        const now = Date.now();
        try {
          db.prepare(
            `INSERT INTO org_members (id, name, role, system_prompt, model, skills, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET name = excluded.name, role = excluded.role, updated_at = excluded.updated_at`
          ).run(memId, name, roleVal, args.systemPrompt || null, null, JSON.stringify(args.skills || []), now, now);
        } catch {}

        const membersRow = db.prepare('SELECT value FROM org_state WHERE key = ?').get('aionui:org-members') as
          | { value: string }
          | undefined;
        const allMembers = (membersRow ? JSON.parse(membersRow.value) : []) as OrgMemberRecord[];
        const newMember: OrgMemberRecord = {
          id: memId,
          canonicalAgentId: memId,
          name,
          role: roleVal,
          skills: Array.isArray(args.skills) ? args.skills.map(String) : [],
          systemPrompt: typeof args.systemPrompt === 'string' ? args.systemPrompt : '',
          assignedTeamIds: [],
          lastActiveAt: now,
          status: 'idle',
        };
        allMembers.push(newMember);
        db.prepare('UPDATE org_state SET value = ?, updated_at = ? WHERE key = ?').run(
          JSON.stringify(allMembers),
          now,
          'aionui:org-members'
        );

        if (args.projectId) {
          try {
            const proj = db.prepare('SELECT member_ids FROM org_projects WHERE id = ?').get(args.projectId) as
              | { member_ids: string }
              | undefined;
            if (proj) {
              const currentIds: string[] = proj.member_ids ? JSON.parse(proj.member_ids) : [];
              if (!currentIds.includes(memId)) {
                const nextIds = [...currentIds, memId];
                db.prepare('UPDATE org_projects SET member_ids = ?, updated_at = ? WHERE id = ?').run(
                  JSON.stringify(nextIds),
                  now,
                  args.projectId
                );
              }
            }
          } catch {}
        }

        return {
          success: true,
          result: { id: memId, name, role: roleVal, created: true, assignedToProject: args.projectId || null },
        };
      }

      case 'update_member': {
        const memberId = String(args.memberId || '').trim();
        if (!memberId) {
          return { success: false, error: 'update_member requires "memberId".' };
        }
        const now = Date.now();
        const membersRow = db.prepare('SELECT value FROM org_state WHERE key = ?').get('aionui:org-members') as
          | { value: string }
          | undefined;
        const allMembers = (membersRow ? JSON.parse(membersRow.value) : []) as OrgMemberRecord[];
        const targetIndex = allMembers.findIndex((m) => m.id === memberId || m.canonicalAgentId === memberId);
        if (targetIndex === -1) {
          return { success: false, error: `Member "${memberId}" not found.` };
        }
        const current = allMembers[targetIndex];
        let nextSkills: string[] = Array.isArray(current.skills) ? [...current.skills] : [];
        if (Array.isArray(args.skills)) {
          nextSkills = args.skills.map((s: unknown) => String(s).trim()).filter(Boolean);
        }
        if (Array.isArray(args.addSkills)) {
          for (const s of args.addSkills) {
            const val = String(s).trim();
            if (val && !nextSkills.includes(val)) nextSkills.push(val);
          }
        }
        if (Array.isArray(args.removeSkills)) {
          const toRemove = new Set(args.removeSkills.map((s: unknown) => String(s).trim().toLowerCase()));
          nextSkills = nextSkills.filter((s) => !toRemove.has(s.toLowerCase()));
        }
        const updated = {
          ...current,
          ...(args.name ? { name: String(args.name).trim() } : {}),
          ...(args.role ? { role: String(args.role).trim() } : {}),
          ...(args.title !== undefined ? { title: String(args.title).trim() || undefined } : {}),
          ...(args.systemPrompt !== undefined ? { systemPrompt: String(args.systemPrompt) } : {}),
          skills: nextSkills,
        };
        allMembers[targetIndex] = updated;
        db.prepare('UPDATE org_state SET value = ?, updated_at = ? WHERE key = ?').run(
          JSON.stringify(allMembers),
          now,
          'aionui:org-members'
        );
        return { success: true, result: updated };
      }

      case 'get_status': {
        let deptsCount = 0;
        let projsCount = 0;
        let membersCount = 0;
        try {
          const depts = db.prepare('SELECT COUNT(*) as c FROM org_departments').get() as { c: number };
          const projs = db.prepare('SELECT COUNT(*) as c FROM org_projects').get() as { c: number };
          const members = db.prepare('SELECT COUNT(*) as c FROM org_members').get() as { c: number };
          deptsCount = depts.c;
          projsCount = projs.c;
          membersCount = members.c;
        } catch {
          const hierarchyRow = db.prepare('SELECT value FROM org_state WHERE key = ?').get('aionui:org-hierarchy') as
            | { value: string }
            | undefined;
          const projectsRow = db.prepare('SELECT value FROM org_state WHERE key = ?').get('aionui:org-projects') as
            | { value: string }
            | undefined;
          const hierarchy = hierarchyRow ? JSON.parse(hierarchyRow.value) : { departments: [] };
          const allProjects = (projectsRow ? JSON.parse(projectsRow.value) : []) as OrgProjectRecord[];
          deptsCount = (hierarchy.departments || []).length;
          projsCount = allProjects.length;
        }
        return {
          success: true,
          result: {
            departments: deptsCount,
            projects: projsCount,
            members: membersCount,
            masterRoot: null,
            formattedSummary: `Organization operating with ${deptsCount} departments, ${projsCount} projects, ${membersCount} members.`,
          },
        };
      }

      default:
        return null;
    }
  } catch (err) {
    logDiagnostic(`Local execution error in ${tool}: ${err instanceof Error ? err.message : String(err)}`);
    return {
      success: false,
      error: `Local org tool "${tool}" failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

async function postToOrgBridge(
  port: string,
  token: string,
  payload: Record<string, unknown>
): Promise<{ status: number; json?: { success: boolean; result?: unknown; error?: string }; errorText?: string }> {
  const res = await fetch(`http://127.0.0.1:${port}/api/org-tool`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    return { status: res.status, errorText: await res.text() };
  }

  const json = (await res.json()) as { success: boolean; result?: unknown; error?: string };
  return { status: res.status, json };
}

async function callBridgeTool(
  tool: string,
  args: Record<string, unknown>
): Promise<{ success: boolean; result?: unknown; error?: string }> {
  let port = process.env.AIONUI_ORG_BRIDGE_PORT;
  let token = process.env.AIONUI_ORG_BRIDGE_TOKEN;
  const role = process.env.AIONUI_ORG_ROLE || 'ceo';
  const agentId = process.env.AIONUI_ORG_AGENT_ID;
  const deptId = process.env.AIONUI_ORG_DEPT_ID;
  const projectId = process.env.AIONUI_ORG_PROJECT_ID;
  const deptWorkspacePath = process.env.AIONUI_ORG_DEPT_WORKSPACE;
  const projectFolder = process.env.AIONUI_ORG_PROJECT_FOLDER || deptWorkspacePath;
  const approvalPolicy = process.env.AIONUI_ORG_APPROVAL_POLICY;

  if (!port || !token) {
    const discovered = readOrgBridgeDiscovery();
    if (discovered) {
      port = discovered.port;
      token = discovered.token;
    }
  }

  if (!port || !token) {
    const local = execLocalOrgTool(tool, args, role, deptId, projectId);
    if (local) return local;
    return {
      success: false,
      error: 'Organization bridge is unavailable (missing AIONUI_ORG_BRIDGE_PORT or TOKEN).',
    };
  }

  const payload = {
    tool,
    args,
    role,
    agentId,
    deptId,
    projectId,
    deptWorkspacePath,
    projectFolder,
    approvalPolicy,
  };

  let primaryError: unknown = null;
  try {
    const first = await postToOrgBridge(port, token, payload);
    if (first.json) return first.json;
    if (first.status !== 403) {
      return {
        success: false,
        error: `Bridge HTTP ${first.status}: ${first.errorText ?? ''}`,
      };
    }
  } catch (err) {
    primaryError = err;
  }

  // Persisted conversations may carry a stale port/token from a prior app session.
  // Re-read the live bridge discovery file and retry once if it points elsewhere.
  const live = readOrgBridgeDiscovery();
  if (live && (live.port !== port || live.token !== token)) {
    try {
      const retry = await postToOrgBridge(live.port, live.token, payload);
      if (retry.json) {
        process.env.AIONUI_ORG_BRIDGE_PORT = live.port;
        process.env.AIONUI_ORG_BRIDGE_TOKEN = live.token;
        return retry.json;
      }
      return {
        success: false,
        error: `Bridge HTTP ${retry.status}: ${retry.errorText ?? ''}`,
      };
    } catch (retryErr) {
      return {
        success: false,
        error: `Bridge communication failed: ${retryErr instanceof Error ? retryErr.message : String(retryErr)}`,
      };
    }
  }

  if (primaryError) {
    return {
      success: false,
      error: `Bridge communication failed: ${primaryError instanceof Error ? primaryError.message : String(primaryError)}`,
    };
  }

  return {
    success: false,
    error: 'Bridge HTTP 403: Forbidden: invalid authorization token',
  };
}

function formatToolResponse(response: { success: boolean; result?: unknown; error?: string }) {
  if (!response.success) {
    return {
      content: [
        {
          type: 'text' as const,
          text: `Error: ${response.error || 'Unknown error occurred during tool execution.'}`,
        },
      ],
      isError: true,
    };
  }

  const outputText =
    typeof response.result === 'string'
      ? response.result
      : JSON.stringify(response.result ?? { success: true }, null, 2);

  return {
    content: [
      {
        type: 'text' as const,
        text: outputText,
      },
    ],
  };
}

/**
 * Create and configure the aionui-org MCP server for the given organization role.
 */
export function createOrgMcpServer(role: string = process.env.AIONUI_ORG_ROLE || 'ceo'): McpServer {
  const server = new McpServer({
    name: BUILTIN_ORG_MCP_NAME,
    version: '1.0.0',
  });

  // Tools available to CEO, Department Head, and Team Lead
  if (role === 'ceo' || role === 'department_head' || role === 'team_lead') {
    server.tool(
      'scan_folder',
      'Scans a folder and returns a compact directory tree with domain/project-type hints (Flutter, YouTube, Digital Products, Web, Python). Refuses paths outside master root.',
      {
        path: z
          .string()
          .optional()
          .describe('Absolute path to folder to scan. If omitted, scans the root organization workspace.'),
        depth: z.number().int().min(1).max(3).optional().describe('Maximum traversal depth (1-3, default: 2).'),
        maxEntries: z
          .number()
          .int()
          .min(10)
          .max(500)
          .optional()
          .describe('Maximum directory entries to inspect (default: 100, max: 500).'),
      },
      async (args) => {
        const res = await callBridgeTool('scan_folder', args);
        return formatToolResponse(res);
      }
    );

    server.tool(
      'create_project',
      'Creates a new project under a department, bound to an app or product folder.',
      {
        departmentId: z.string().describe('ID of the parent department'),
        name: z.string().describe('Name of the project (e.g. Flutter Mobile App, Video Production)'),
        folder: z.string().describe('Absolute directory path on disk for this project'),
        goal: z.string().optional().describe('Primary objective or charter for the project'),
        memberIds: z.array(z.string()).optional().describe('IDs of shared members to assign to this project'),
      },
      async (args) => {
        const res = await callBridgeTool('create_project', args);
        return formatToolResponse(res);
      }
    );

    server.tool(
      'create_team',
      'Creates a new named team under a department (or nested sub-team under parentTeamId, up to 5 levels deep). Reuses an existing team if one with the same name already exists at that level.',
      {
        departmentId: z.string().describe('ID of the parent department'),
        name: z.string().describe('Name of the team (e.g. "REA Reverse Engineering", "Flutter Core")'),
        parentTeamId: z
          .string()
          .optional()
          .describe('Optional parent team ID to create a nested sub-team (max depth 5)'),
      },
      async (args) => {
        const res = await callBridgeTool('create_team', args);
        return formatToolResponse(res);
      }
    );

    server.tool(
      'hire_member',
      'Recruits a new specialist into the shared member pool and optionally assigns them to a project or team. Duplicate members (same name + role) are detected and reused instead of creating duplicates.',
      {
        name: z.string().describe('Name of the new member (e.g. "Backend Engineer", "UX Designer")'),
        role: z.string().describe('Role or specialty of the member'),
        title: z.string().optional().describe('Optional job title'),
        projectId: z.string().optional().describe('Optional project ID to immediately assign the new member to'),
        teamId: z.string().optional().describe('Optional team ID to immediately assign the new member to'),
        departmentId: z
          .string()
          .optional()
          .describe('Optional department ID to scope the hire (required for team_lead, optional for department_head)'),
        skills: z.array(z.string()).optional().describe('Technical or creative skills'),
        systemPrompt: z.string().optional().describe('Custom system instructions for this member'),
        knowledgeRepoId: z
          .string()
          .optional()
          .describe('Optional Knowledge Repository ID to attach to this teammate and mark trusted'),
        knowledgeRepoIds: z
          .array(z.string())
          .optional()
          .describe('Optional Knowledge Repository IDs to attach to this teammate and mark trusted'),
        whenToUseHint: z.string().optional().describe('Optional hint describing when to use attached knowledge'),
      },
      async (args) => {
        const res = await callBridgeTool('hire_member', args);
        return formatToolResponse(res);
      }
    );

    server.tool(
      'update_member',
      'Updates an existing teammate configuration (name, role, title, skills, addSkills, removeSkills, systemPrompt/rules, model, workspacePath, or knowledge repositories) across the shared member pool and assigned teams.',
      {
        memberId: z.string().describe('ID or exact name of the member to update'),
        name: z.string().optional().describe('Updated display name'),
        role: z.string().optional().describe('Updated role or specialty'),
        title: z.string().optional().describe('Updated job title'),
        skills: z.array(z.string()).optional().describe('Replace full skills list with these skill names'),
        addSkills: z.array(z.string()).optional().describe('Add these skill names to the existing skills list'),
        removeSkills: z.array(z.string()).optional().describe('Remove these skill names from the existing skills list'),
        systemPrompt: z.string().optional().describe('Updated custom system prompt, rules, or instructions'),
        model: z.string().optional().describe('Updated model ID (e.g. "gpt-4o", "claude-3-7-sonnet")'),
        assistant_backend: z.string().optional().describe('Updated assistant backend / MCP identifier'),
        linkedAssistantId: z.string().optional().describe('Updated linked global assistant ID'),
        workspacePath: z.string().nullable().optional().describe('Updated workspace directory path'),
        knowledgeRepoIds: z
          .array(z.string())
          .optional()
          .describe('Replace attached Knowledge Repository IDs for this member'),
        addKnowledgeRepoIds: z
          .array(z.string())
          .optional()
          .describe('Add Knowledge Repository IDs to this member and mark them trusted'),
        whenToUseHint: z.string().optional().describe('Optional hint describing when to use attached knowledge'),
      },
      async (args) => {
        const res = await callBridgeTool('update_member', args);
        return formatToolResponse(res);
      }
    );

    server.tool(
      'attach_github_knowledge',
      'Downloads/clones a GitHub repository (or subpath) into AionUi Knowledge Repositories, scans its rules (AGENTS.md, CLAUDE.md, README.md, etc.) and SKILL.md skills, marks it trusted, and optionally attaches it to one or more teammates or a project. Call without memberId to download, trust, and inspect the repo before building a team around it.',
      {
        repoUrl: z
          .string()
          .optional()
          .describe(
            'GitHub repository URL or "owner/repo" (e.g. "https://github.com/org/repo" or "https://github.com/org/repo/tree/main/skills/my-skill")'
          ),
        repoId: z
          .string()
          .optional()
          .describe(
            'Existing Knowledge Repository ID (from an earlier attach_github_knowledge call) to attach without re-cloning'
          ),
        branch: z.string().optional().describe('Optional branch or tag name'),
        subpath: z.string().optional().describe('Optional subdirectory inside the repository'),
        name: z.string().optional().describe('Optional display name for the Knowledge Repository'),
        memberId: z
          .string()
          .optional()
          .describe('Optional teammate ID or exact name to attach this knowledge repository to'),
        memberIds: z
          .array(z.string())
          .optional()
          .describe('Optional list of teammate IDs or exact names to attach this knowledge repository to'),
        projectId: z
          .string()
          .optional()
          .describe('Optional project ID or exact name to attach this knowledge repository to'),
        whenToUseHint: z
          .string()
          .optional()
          .describe('Optional guidance on when the teammate should apply this repository'),
        importSkills: z
          .boolean()
          .optional()
          .describe(
            'If true, also import discovered SKILL.md skills into AionUi Skills Hub and add them to target member skills'
          ),
      },
      async (args) => {
        const res = await callBridgeTool('attach_github_knowledge', args);
        return formatToolResponse(res);
      }
    );

    server.tool(
      'import_github_skills',
      'Clones a GitHub repository (or subpath) and imports its SKILL.md skills into AionUi Skills Hub so they can be assigned to teammates. Optionally assigns the imported skills directly to one or more members. Use attach_github_knowledge when attaching a GitHub repo as a Knowledge Repository.',
      {
        repoUrl: z
          .string()
          .describe(
            'GitHub repository URL or "owner/repo" (e.g. "https://github.com/org/skills-repo" or "https://github.com/org/repo/tree/main/skills/my-skill")'
          ),
        branch: z.string().optional().describe('Optional branch or tag name'),
        subpath: z
          .string()
          .optional()
          .describe('Optional subdirectory inside the repository containing SKILL.md or skill folders'),
        memberId: z
          .string()
          .optional()
          .describe('Optional member ID (or exact name) to automatically attach the imported skills to'),
        memberIds: z
          .array(z.string())
          .optional()
          .describe('Optional list of member IDs (or exact names) to automatically attach the imported skills to'),
      },
      async (args) => {
        const res = await callBridgeTool('import_github_skills', args);
        return formatToolResponse(res);
      }
    );

    server.tool(
      'list_assistants',
      'Lists enabled, team-selectable assistants from the global AionUi assistant catalog so you can inspect existing assistants before assigning them or creating new ones.',
      {},
      async () => {
        const res = await callBridgeTool('list_assistants', {});
        return formatToolResponse(res);
      }
    );

    server.tool(
      'create_assistant',
      'Creates a new persistent assistant in the global AionUi catalog with custom rules/instructions and skills, and optionally registers it as a teammate on a department team with attached Knowledge Repositories.',
      {
        name: z.string().describe('Display name for the new assistant'),
        description: z.string().optional().describe('Short summary of the assistant specialty'),
        systemPrompt: z.string().optional().describe('Persistent rules/instructions written for this assistant'),
        skills: z.array(z.string()).optional().describe('Skill names to enable on this assistant'),
        recommendedPrompts: z.array(z.string()).optional().describe('Optional starter prompts for this assistant'),
        departmentId: z
          .string()
          .optional()
          .describe('Optional department ID to immediately register this assistant as a teammate'),
        teamId: z.string().optional().describe('Optional team ID within the department to assign the new teammate to'),
        knowledgeRepoId: z
          .string()
          .optional()
          .describe('Optional Knowledge Repository ID to attach to the registered teammate'),
        knowledgeRepoIds: z
          .array(z.string())
          .optional()
          .describe('Optional Knowledge Repository IDs to attach to the registered teammate'),
        whenToUseHint: z
          .string()
          .optional()
          .describe('Optional guidance on when the teammate should use attached knowledge'),
      },
      async (args) => {
        const res = await callBridgeTool('create_assistant', args);
        return formatToolResponse(res);
      }
    );

    server.tool(
      'assign_member',
      'Assigns an existing member from the shared pool to a project or team.',
      {
        memberId: z.string().describe('ID of member from shared pool'),
        projectId: z.string().optional().describe('Target project ID'),
        teamId: z.string().optional().describe('Target team ID'),
      },
      async (args) => {
        const res = await callBridgeTool('assign_member', args);
        return formatToolResponse(res);
      }
    );

    server.tool(
      'assign_existing_assistants',
      'Assigns one or more existing enabled, team-selectable assistants from the global catalog to a department team as teammates. Each teammate is durably linked to the real assistant so delegated work uses that assistant with its own instructions, model, and skills. Re-adding an already assigned assistant is a no-op. Provide "departmentId" and "assistantIds"; leave teamId empty to register people in the shared roster.',
      {
        departmentId: z.string().describe('Department ID that owns the target team'),
        assistantIds: z.array(z.string()).describe('IDs of existing catalog assistants to assign'),
        teamId: z.string().optional().describe('Optional existing team ID within the department'),
      },
      async (args) => {
        const res = await callBridgeTool('assign_existing_assistants', args);
        return formatToolResponse(res);
      }
    );

    server.tool(
      'remove_member',
      'Removes or unassigns a member from a project or team, or from all projects in a department.',
      {
        memberId: z.string().describe('ID of member to remove'),
        projectId: z.string().optional().describe('Target project ID to remove member from'),
        teamId: z.string().optional().describe('Target team ID to remove member from'),
        departmentId: z.string().optional().describe('Department ID to remove member from all its projects'),
      },
      async (args) => {
        const res = await callBridgeTool('remove_member', args);
        return formatToolResponse(res);
      }
    );

    server.tool(
      'delete_member',
      'Permanently deletes a specialist member from the organization, deleting them from the shared member pool and unassigning them from all projects and teams.',
      {
        memberId: z.string().describe('ID of the member to delete permanently'),
      },
      async (args) => {
        const res = await callBridgeTool('delete_member', args);
        return formatToolResponse(res);
      }
    );

    server.tool(
      'remove_members_from_department_projects',
      'Removes specified members from all projects under a department.',
      {
        departmentId: z.string().describe('ID of the department whose projects should be modified'),
        memberIds: z.array(z.string()).describe('IDs of members to remove from all projects in the department'),
      },
      async (args) => {
        const res = await callBridgeTool('remove_members_from_department_projects', args);
        return formatToolResponse(res);
      }
    );
  }

  // Tools exclusive to Root CEO
  if (role === 'ceo') {
    server.tool(
      'create_department',
      'Creates a department bound to a local directory. External directories require the user to authorize access in the desktop dialog.',
      {
        name: z.string().describe('Name of the department (e.g. App Builder, YouTube Automation, Digital Products)'),
        folder: z.string().describe('Absolute directory path on disk bound to this department'),
        description: z.string().optional().describe('Charter and responsibilities of the department'),
      },
      async (args) => {
        const res = await callBridgeTool('create_department', args);
        return formatToolResponse(res);
      }
    );

    server.tool(
      'move_department',
      'Moves a department and updates linked workspaces, or changes its assignment only, according to the desktop choice. When the user says resume or retry a department move, call with resume: true to continue the saved operation. Never execute a move with shell tools.',
      {
        departmentId: z.string().optional().describe('Existing department ID from list_org. Optional when resuming.'),
        folder: z.string().optional().describe('Absolute destination folder. Omit when resuming.'),
        resume: z.boolean().optional().describe('Continue a saved department move without resubmitting the paths.'),
      },
      async (args) => formatToolResponse(await callBridgeTool('move_department', args))
    );

    server.tool(
      'merge_departments',
      'Merges sourceDepartmentId into targetDepartmentId without losing teams, projects, members, or chat history, and optionally relocates the consolidated department to targetFolder.',
      {
        sourceDepartmentId: z.string().describe('Department ID to merge from and remove after consolidation'),
        targetDepartmentId: z.string().describe('Department ID to keep and consolidate everything into'),
        targetFolder: z
          .string()
          .optional()
          .describe('Optional absolute destination folder for the consolidated department'),
      },
      async (args) => formatToolResponse(await callBridgeTool('merge_departments', args))
    );

    server.tool(
      'transfer_project',
      'Transfers an existing project (and its linked conversations and scheduled jobs) to another department.',
      {
        projectId: z.string().describe('Existing project ID from list_org'),
        targetDepartmentId: z.string().describe('Destination department ID from list_org'),
      },
      async (args) => formatToolResponse(await callBridgeTool('transfer_project', args))
    );

    server.tool(
      'transfer_team',
      'Transfers an existing team (and its sub-teams, members, conversations, and scheduled jobs) to another department or parent team.',
      {
        teamId: z.string().describe('Existing team ID from list_org'),
        targetDepartmentId: z.string().describe('Destination department ID from list_org'),
        targetParentTeamId: z
          .string()
          .nullable()
          .optional()
          .describe('Optional destination parent team ID (null for department root)'),
      },
      async (args) => formatToolResponse(await callBridgeTool('transfer_team', args))
    );

    server.tool(
      'propose_structure',
      'Proposes organizational structure (departments, projects, suggested members) to the user for review. Renders an interactive proposal card with Approve/Edit/Reject. Creates NOTHING until the user approves.',
      {
        departments: z
          .array(
            z.object({
              name: z.string().describe('Department name'),
              folder: z.string().describe('Department folder path'),
              description: z.string().optional().describe('Department description'),
              projects: z
                .array(
                  z.object({
                    name: z.string().describe('Project name'),
                    folder: z.string().describe('Project folder path'),
                    description: z.string().optional().describe('Project description'),
                  })
                )
                .optional(),
            })
          )
          .describe('Proposed departments and their sub-projects'),
        suggestedMembers: z
          .array(
            z.object({
              name: z.string().describe('Specialist name'),
              role: z.string().describe('Role / specialty'),
            })
          )
          .optional()
          .describe('Suggested members to hire for this structure'),
      },
      async (args) => {
        const res = await callBridgeTool('propose_structure', args);
        return formatToolResponse(res);
      }
    );
  }

  // File tools for project heads and team leads.
  if (role === 'project_head' || role === 'team_lead') {
    server.tool(
      'list_dir',
      'Lists the immediate files and subdirectories of a folder inside the project workspace. Free (read-only).',
      {
        path: z
          .string()
          .optional()
          .describe('Absolute path to a folder inside the project workspace. Defaults to the project root.'),
      },
      async (args) => {
        const res = await callBridgeTool('list_dir', args);
        return formatToolResponse(res);
      }
    );

    server.tool(
      'read_file',
      'Reads a UTF-8 text file inside the project workspace. Free (read-only). Sensitive files (e.g. .env, keys) require user approval.',
      {
        path: z.string().describe('Absolute path to the file inside the project workspace.'),
      },
      async (args) => {
        const res = await callBridgeTool('read_file', args);
        return formatToolResponse(res);
      }
    );

    server.tool(
      'write_file',
      'Creates or overwrites a UTF-8 text file inside the project workspace. Whether this needs approval depends on the project approval policy.',
      {
        path: z.string().describe('Absolute path to the file inside the project workspace.'),
        content: z.string().describe('Full new UTF-8 content of the file.'),
      },
      async (args) => {
        const res = await callBridgeTool('write_file', args);
        return formatToolResponse(res);
      }
    );
  }

  server.tool(
    'run_shell',
    'Runs a shell command in the assigned workspace. Call this tool to execute commands requested by the user. The app requests approval when required by policy. Returns exitCode, stdout, stderr.',
    {
      command: z.string().describe('Shell command to execute.'),
      cwd: z.string().optional().describe('Working directory. Defaults to the assigned workspace root.'),
      timeoutMs: z.number().int().min(1000).max(300000).optional().describe('Timeout in ms (1s-5min, default 60s).'),
    },
    async (args) => {
      const res = await callBridgeTool('run_shell', args);
      return formatToolResponse(res);
    }
  );

  // Tools available to all roles (CEO, Dept Head, Project Head)
  server.tool(
    'get_org_directory',
    'Returns the full Organization Directory document: which department owns which folders, its projects/teams/members, and who to contact. Read this before scanning folders or asking for data.',
    {},
    async () => {
      const res = await callBridgeTool('get_org_directory', {});
      return formatToolResponse(res);
    }
  );

  server.tool(
    'find_owner',
    'Finds which department owns a topic, artifact name, project name, or folder path using the Organization Directory. Returns the owning department, its folders/projects, and the person to contact. Use this before scanning folders.',
    {
      query: z.string().describe('Topic, artifact name, project name, or absolute folder path'),
    },
    async (args) => {
      const res = await callBridgeTool('find_owner', args);
      return formatToolResponse(res);
    }
  );

  server.tool(
    'list_org',
    'Lists the full current organization state including departments, projects, and active shared members.',
    {},
    async () => {
      const res = await callBridgeTool('list_org', {});
      return formatToolResponse(res);
    }
  );

  server.tool(
    'assign_task',
    'Delegates an execution task to a specific project lead or department. If new team members should be recruited, pass approved_lineup_id after getting explicit user approval first.',
    {
      project_id: z.string().optional().describe('ID or name of target project'),
      target: z.string().optional().describe('Target project ID or department (alias for project_id)'),
      member_id: z.string().optional().describe('Existing teammate ID to delegate to in the project'),
      text: z.string().optional().describe('Clear, actionable technical directive for execution'),
      task: z.string().optional().describe('Clear, actionable directive for execution (alias for text)'),
      approved_lineup_id: z
        .string()
        .optional()
        .describe(
          'ID of the user-approved lineup (from proposal approval or ask_user reply). Pass this id exactly as received.'
        ),
      approved_lineup: z
        .union([
          z.string(),
          z.array(
            z.union([
              z.string(),
              z.object({
                name: z.string(),
                assistant: z.string(),
              }),
            ])
          ),
        ])
        .optional()
        .describe(
          'Deprecated fallback: User-approved lineup for member recruitment. Prefer passing approved_lineup_id.'
        ),
    },
    async (args) => {
      const res = await callBridgeTool('assign_task', args);
      return formatToolResponse(res);
    }
  );

  server.tool(
    'get_project_status',
    'Retrieves the current execution run state, active agent turns, and mailbox messages for a project team.',
    {
      project_id: z.string().describe('Target project ID'),
    },
    async (args) => {
      const res = await callBridgeTool('get_project_status', args);
      return formatToolResponse(res);
    }
  );

  server.tool(
    'list_project_tasks',
    'Lists the current tasks and their execution status (completed, in_progress, blocked) for a project team.',
    {
      project_id: z.string().describe('Target project ID'),
    },
    async (args) => {
      const res = await callBridgeTool('list_project_tasks', args);
      return formatToolResponse(res);
    }
  );

  server.tool(
    'create_org_task',
    'Creates a tracked Organization task in the Command Center with owner, project, goal, priority, due date, and dependencies.',
    {
      title: z.string().describe('Short actionable task title'),
      description: z.string().optional().describe('Detailed task description'),
      project_id: z.string().optional().describe('Project ID'),
      goal_id: z.string().optional().describe('Optional Goal ID'),
      owner_member_id: z.string().optional().describe('Permanent employee member ID'),
      priority: z.enum(['low', 'normal', 'high', 'urgent']).optional().describe('Task priority'),
      due_date: z.string().optional().describe('Optional deadline (YYYY-MM-DD or ISO datetime)'),
      recurrence: z
        .object({
          type: z.enum(['none', 'daily', 'weekly', 'monthly', 'fixed_days']),
          interval: z.number().optional(),
          daysOfWeek: z.array(z.number()).optional(),
          dayOfMonth: z.number().optional(),
          endDate: z.string().optional(),
        })
        .optional()
        .describe('Optional recurrence schedule (daily, weekly, monthly, or fixed_days)'),
      depends_on_task_ids: z.array(z.string()).optional().describe('Prerequisite task IDs'),
      acceptance_criteria: z.string().optional().describe('Acceptance criteria for review'),
      dispatch: z.boolean().optional().describe('If true, also dispatches this task to the teammate/project chat'),
    },
    async (args) => {
      const res = await callBridgeTool('create_org_task', args);
      return formatToolResponse(res);
    }
  );

  server.tool(
    'update_org_task',
    'Updates an Organization task status, deliverables, blocker reason, owner, or due date.',
    {
      task_id: z.string().describe('Task ID to update'),
      status: z
        .enum(['planned', 'in_progress', 'ready_for_review', 'completed', 'blocked', 'cancelled'])
        .optional()
        .describe('New task status'),
      blocker_reason: z.string().optional().describe('Reason if blocked'),
      owner_member_id: z.string().optional().describe('Reassign to permanent employee member ID'),
      due_date: z.string().optional().describe('New deadline (YYYY-MM-DD or ISO datetime)'),
      recurrence: z
        .object({
          type: z.enum(['none', 'daily', 'weekly', 'monthly', 'fixed_days']),
          interval: z.number().optional(),
          daysOfWeek: z.array(z.number()).optional(),
          dayOfMonth: z.number().optional(),
          endDate: z.string().optional(),
        })
        .optional()
        .describe('Updated recurrence schedule'),
      deliverable_paths: z.array(z.string()).optional().describe('Workspace file paths produced as deliverables'),
    },
    async (args) => {
      const res = await callBridgeTool('update_org_task', args);
      return formatToolResponse(res);
    }
  );

  server.tool(
    'list_org_tasks',
    'Lists tracked Organization tasks filtered by project, goal, status, or owner.',
    {
      project_id: z.string().optional(),
      goal_id: z.string().optional(),
      owner_member_id: z.string().optional(),
      status: z.enum(['planned', 'in_progress', 'ready_for_review', 'completed', 'blocked', 'cancelled']).optional(),
      limit: z.number().optional(),
    },
    async (args) => {
      const res = await callBridgeTool('list_org_tasks', args);
      return formatToolResponse(res);
    }
  );

  server.tool(
    'create_org_goal',
    'Creates an Organization goal with optional target date, department, and linked projects.',
    {
      name: z.string().describe('Goal name'),
      description: z.string().optional(),
      outcome: z.string().optional().describe('Desired outcome'),
      target_date: z.string().optional().describe('Target date (YYYY-MM-DD)'),
      department_id: z.string().optional(),
      linked_project_ids: z.array(z.string()).optional(),
    },
    async (args) => {
      const res = await callBridgeTool('create_org_goal', args);
      return formatToolResponse(res);
    }
  );

  server.tool(
    'get_status',
    'Retrieves current organization status, active projects, and telemetry from across the company.',
    {},
    async () => {
      const res = await callBridgeTool('get_status', {});
      return formatToolResponse(res);
    }
  );

  server.tool(
    'ask_user',
    'Asks the user a clarifying question when an executive directive or folder structure is ambiguous.',
    {
      question: z.string().describe('Question to present to the user'),
    },
    async (args) => {
      const res = await callBridgeTool('ask_user', args);
      return formatToolResponse(res);
    }
  );

  return server;
}

async function main() {
  const role = process.env.AIONUI_ORG_ROLE || 'ceo';
  logDiagnostic(`Starting aionui-org MCP server for role="${role}"...`);

  const server = createOrgMcpServer(role);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  logDiagnostic('Connected to stdio transport successfully.');
}

if (!process.env.VITEST) {
  main().catch((err) => {
    logDiagnostic(`Fatal error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
