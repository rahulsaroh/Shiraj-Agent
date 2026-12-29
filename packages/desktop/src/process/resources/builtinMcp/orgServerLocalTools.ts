/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Local SQLite fallback for the builtin Organization MCP server, used only
 * when the main-process bridge is unavailable.
 */

import {
  logDiagnostic,
  resolveDbPath,
  type OrgHierarchyRecord,
  type OrgLocalDb,
  type OrgMemberRecord,
  type OrgProjectRecord,
  type OrgTeamRecord,
} from './orgServerShared';

let orgDb: OrgLocalDb | null = null;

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

export function execLocalOrgTool(
  tool: string,
  args: Record<string, unknown>,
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

        const hierarchy = (
          hierarchyRow ? JSON.parse(hierarchyRow.value) : { rootCeo: {}, departments: [] }
        ) as OrgHierarchyRecord;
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
                  const hasMem = (t.specialistMembers || []).some((m) => m.id === mid || m.canonicalAgentId === mid);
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

      case 'delete_project': {
        if (role !== 'ceo' && role !== 'department_head') {
          return { success: false, error: 'Only the Root CEO or a Department Head can delete projects.' };
        }
        const pid = String(args.projectId || '').trim();
        if (!pid) {
          return { success: false, error: 'delete_project requires "projectId".' };
        }

        const existingRow = db.prepare('SELECT id, name, department_id FROM org_projects WHERE id = ?').get(pid) as
          | { id: string; name: string; department_id: string }
          | undefined;
        if (!existingRow) {
          return { success: false, error: `Project "${pid}" not found.` };
        }
        if (role === 'department_head' && deptId && existingRow.department_id !== deptId) {
          return {
            success: false,
            error: `Access denied: department_head can only delete projects in its own department (${deptId}).`,
          };
        }

        try {
          db.prepare('DELETE FROM org_projects WHERE id = ?').run(pid);
        } catch {}

        const stateRow = db.prepare('SELECT value FROM org_state WHERE key = ?').get('aionui:org-projects') as
          | { value: string }
          | undefined;
        if (stateRow) {
          const allProjects = JSON.parse(stateRow.value) as OrgProjectRecord[];
          const nextProjects = allProjects.filter((p) => p.id !== pid);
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
            hier.departments = hier.departments.map((d) => ({
              ...d,
              linkedProjects: (d.linkedProjects || []).filter((lp) => lp.id !== pid),
            }));
            hier.lastUpdated = Date.now();
            db.prepare('UPDATE org_state SET value = ?, updated_at = ? WHERE key = ?').run(
              JSON.stringify(hier),
              Date.now(),
              'aionui:org-hierarchy'
            );
          }
        }

        return {
          success: true,
          result: {
            deleted: true,
            projectId: pid,
            name: existingRow.name,
            departmentId: existingRow.department_id,
          },
        };
      }

      case 'delete_department': {
        if (role !== 'ceo') {
          return { success: false, error: 'Only the Root CEO can delete departments.' };
        }
        const did = String(args.departmentId || '').trim();
        const force = args.force === true;
        if (!did) {
          return { success: false, error: 'delete_department requires "departmentId".' };
        }

        const hierRow = db.prepare('SELECT value FROM org_state WHERE key = ?').get('aionui:org-hierarchy') as
          | { value: string }
          | undefined;
        if (!hierRow) {
          return { success: false, error: `Department "${did}" not found.` };
        }
        const hier = JSON.parse(hierRow.value) as OrgHierarchyRecord;
        const targetDept = (hier.departments || []).find((d) => d.id === did);
        if (!targetDept) {
          return { success: false, error: `Department "${did}" not found.` };
        }

        const deptProjs = db.prepare('SELECT id FROM org_projects WHERE department_id = ?').all(did) as Array<{
          id: string;
        }>;
        const teamCount = targetDept.teams?.length ?? 0;
        if ((deptProjs.length > 0 || teamCount > 0) && !force) {
          return {
            success: false,
            error: `Department "${targetDept.name}" still has ${deptProjs.length} project(s) and ${teamCount} team(s). Transfer or delete them first, use merge_departments, or pass force: true.`,
          };
        }

        const deletedProjectIds = deptProjs.map((p) => p.id);
        const deletedSet = new Set(deletedProjectIds);
        try {
          db.prepare('DELETE FROM org_projects WHERE department_id = ?').run(did);
          db.prepare('DELETE FROM org_departments WHERE id = ?').run(did);
        } catch {}

        const stateRow = db.prepare('SELECT value FROM org_state WHERE key = ?').get('aionui:org-projects') as
          | { value: string }
          | undefined;
        if (stateRow) {
          const allProjects = JSON.parse(stateRow.value) as OrgProjectRecord[];
          const nextProjects = allProjects.filter((p) => p.departmentId !== did && !deletedSet.has(p.id));
          db.prepare('UPDATE org_state SET value = ?, updated_at = ? WHERE key = ?').run(
            JSON.stringify(nextProjects),
            Date.now(),
            'aionui:org-projects'
          );
        }

        hier.departments = (hier.departments || []).filter((d) => d.id !== did);
        hier.lastUpdated = Date.now();
        db.prepare('UPDATE org_state SET value = ?, updated_at = ? WHERE key = ?').run(
          JSON.stringify(hier),
          Date.now(),
          'aionui:org-hierarchy'
        );

        return {
          success: true,
          result: { deleted: true, departmentId: did, name: targetDept.name, deletedProjectIds },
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
