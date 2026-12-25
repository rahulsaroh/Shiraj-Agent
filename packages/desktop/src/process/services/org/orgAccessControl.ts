/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import path from 'node:path';
import type { OrgProject, OrgStorageBundle } from '@/types/organization';
import { OrgStorageService } from './orgStorageService';
import { assertWithinScope } from './pathGuard';

export type OrgHumanRole = 'viewer' | 'contributor' | 'lead' | 'owner' | 'companion';

export type OrgAccessAction =
  | 'read'
  | 'write'
  | 'shell'
  | 'create_project'
  | 'manage_access'
  | 'telemetry:write'
  | 'habits:read_write'
  | 'tasks:read_write'
  | 'briefing:read'
  | 'jarvis:prompt';

export const COMPANION_ALLOWED_ACTIONS: readonly OrgAccessAction[] = [
  'telemetry:write',
  'habits:read_write',
  'tasks:read_write',
  'briefing:read',
  'jarvis:prompt',
] as const;

export const COMPANION_PAIRING_TTL_MS = 5 * 60 * 1000; // 5-minute single-use QR pairing code

export type OrgAccessGrant = {
  id: string;
  name: string;
  role: OrgHumanRole;
  allowedDepartmentIds: string[];
  allowedProjectIds: string[];
  dailyTokenLimit?: number | null;
  createdAt: number;
  revokedAt?: number | null;
  lastSeenAt?: number | null;
};

export type OrgPairingCode = {
  codeHash: string;
  grantId: string;
  expiresAt: number;
  usedAt?: number | null;
};

export type OrgRemoteSession = {
  tokenHash: string;
  grantId: string;
  deviceName?: string;
  createdAt: number;
  lastSeenAt: number;
  revokedAt?: number | null;
};

export type OrgDailyUsage = {
  dateKey: string;
  grantId: string;
  tokensUsed: number;
  requestsCount: number;
};

export type CreateAccessGrantInput = {
  name: string;
  role: OrgHumanRole;
  allowedDepartmentIds?: string[];
  allowedProjectIds?: string[];
  dailyTokenLimit?: number | null;
};

export type UpdateAccessGrantPatch = Partial<CreateAccessGrantInput>;

export type BudgetCheckResult = {
  allowed: boolean;
  used: number;
  limit: number | null;
  remaining: number | null;
};

const GRANTS_KEY = 'remote_access_grants';
const PAIRING_KEY = 'remote_pairing_codes';
const SESSIONS_KEY = 'remote_session_tokens';
const USAGE_KEY = 'remote_usage_ledger';

const DEFAULT_PAIRING_TTL_MS = 15 * 60 * 1000;
const PAIRING_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const memoryStore = new Map<string, string>();

function isStorageAvailable(): boolean {
  if ((process.env.VITEST === 'true' || process.env.NODE_ENV === 'test') && !process.versions?.electron) {
    return false;
  }
  return OrgStorageService.hasInstance() || Boolean(process.versions?.electron);
}

async function readInternalJson<T>(key: string, fallback: T): Promise<T> {
  try {
    let raw: string | null = null;
    if (isStorageAvailable()) {
      raw = await OrgStorageService.getInstance().loadData(key, true);
    } else {
      raw = memoryStore.get(key) ?? null;
    }
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function writeInternalJson<T>(key: string, value: T): Promise<void> {
  const serialized = JSON.stringify(value);
  if (isStorageAvailable()) {
    await OrgStorageService.getInstance().saveData(key, serialized, true);
  } else {
    memoryStore.set(key, serialized);
  }
}

/** Clear in-memory fallback store (for isolated unit tests). */
export function clearOrgAccessControlMemoryStore(): void {
  memoryStore.clear();
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function normalizeIdList(ids: unknown): string[] {
  if (!Array.isArray(ids)) return [];
  const seen = new Set<string>();
  for (const item of ids) {
    if (typeof item === 'string') {
      const trimmed = item.trim();
      if (trimmed && trimmed.length <= 128) {
        seen.add(trimmed);
      }
    }
  }
  return Array.from(seen);
}

function getTodayDateKey(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

function generatePairingCodeString(length = 8): string {
  const bytes = randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += PAIRING_ALPHABET[bytes[i] % PAIRING_ALPHABET.length];
  }
  return `${out.slice(0, 4)}-${out.slice(4)}`;
}

/** List all configured human access grants (active and revoked). */
export async function listAccessGrants(): Promise<OrgAccessGrant[]> {
  return readInternalJson<OrgAccessGrant[]>(GRANTS_KEY, []);
}

/** Look up a single access grant by ID. */
export async function getAccessGrant(grantId: string): Promise<OrgAccessGrant | null> {
  const grants = await listAccessGrants();
  return grants.find((g) => g.id === grantId) ?? null;
}

/** Create a new scoped human access grant. */
export async function createAccessGrant(input: CreateAccessGrantInput): Promise<OrgAccessGrant> {
  const name = (input.name || '').trim();
  if (!name || name.length > 128) {
    throw new Error('Member name must be between 1 and 128 characters.');
  }
  if (!['viewer', 'contributor', 'lead', 'owner', 'companion'].includes(input.role)) {
    throw new Error(`Invalid role: ${String(input.role)}`);
  }
  const dailyTokenLimit =
    typeof input.dailyTokenLimit === 'number' && Number.isFinite(input.dailyTokenLimit) && input.dailyTokenLimit > 0
      ? Math.floor(input.dailyTokenLimit)
      : null;

  const grant: OrgAccessGrant = {
    id: `grant_${randomUUID()}`,
    name,
    role: input.role,
    allowedDepartmentIds: normalizeIdList(input.allowedDepartmentIds),
    allowedProjectIds: normalizeIdList(input.allowedProjectIds),
    dailyTokenLimit,
    createdAt: Date.now(),
    revokedAt: null,
    lastSeenAt: null,
  };

  const grants = await listAccessGrants();
  grants.push(grant);
  await writeInternalJson(GRANTS_KEY, grants);
  return grant;
}

/** Update an existing access grant's name, role, scope, or token limit. */
export async function updateAccessGrant(
  grantId: string,
  patch: UpdateAccessGrantPatch
): Promise<OrgAccessGrant | null> {
  const grants = await listAccessGrants();
  const idx = grants.findIndex((g) => g.id === grantId);
  if (idx === -1) return null;

  const current = grants[idx];
  const nextName = patch.name !== undefined ? patch.name.trim() : current.name;
  if (!nextName || nextName.length > 128) {
    throw new Error('Member name must be between 1 and 128 characters.');
  }
  if (patch.role !== undefined && !['viewer', 'contributor', 'lead', 'owner', 'companion'].includes(patch.role)) {
    throw new Error(`Invalid role: ${String(patch.role)}`);
  }

  const nextLimit =
    patch.dailyTokenLimit === undefined
      ? current.dailyTokenLimit
      : typeof patch.dailyTokenLimit === 'number' && Number.isFinite(patch.dailyTokenLimit) && patch.dailyTokenLimit > 0
        ? Math.floor(patch.dailyTokenLimit)
        : null;

  const updated: OrgAccessGrant = {
    ...current,
    name: nextName,
    role: patch.role ?? current.role,
    allowedDepartmentIds:
      patch.allowedDepartmentIds !== undefined
        ? normalizeIdList(patch.allowedDepartmentIds)
        : current.allowedDepartmentIds,
    allowedProjectIds:
      patch.allowedProjectIds !== undefined ? normalizeIdList(patch.allowedProjectIds) : current.allowedProjectIds,
    dailyTokenLimit: nextLimit,
  };

  grants[idx] = updated;
  await writeInternalJson(GRANTS_KEY, grants);
  return updated;
}

/** Revoke an access grant and invalidate all its active sessions. */
export async function revokeAccessGrant(grantId: string): Promise<boolean> {
  const grants = await listAccessGrants();
  const idx = grants.findIndex((g) => g.id === grantId);
  if (idx === -1) return false;

  grants[idx] = { ...grants[idx], revokedAt: Date.now() };
  await writeInternalJson(GRANTS_KEY, grants);
  await revokeSessionsForGrant(grantId);
  return true;
}

/** Generate a short-lived one-time pairing code for a member grant. */
export async function createPairingCode(
  grantId: string,
  ttlMs = DEFAULT_PAIRING_TTL_MS
): Promise<{ code: string; expiresAt: number }> {
  const grant = await getAccessGrant(grantId);
  if (!grant || grant.revokedAt) {
    throw new Error('Cannot create pairing code for missing or revoked grant.');
  }

  const now = Date.now();
  const code = generatePairingCodeString();
  const normalized = code.replace(/[^A-Z0-9]/gi, '').toUpperCase();
  const expiresAt = now + Math.max(30_000, ttlMs);

  const existing = await readInternalJson<OrgPairingCode[]>(PAIRING_KEY, []);
  const pruned = existing.filter((p) => !p.usedAt && p.expiresAt > now && p.grantId !== grantId);
  pruned.push({
    codeHash: sha256(normalized),
    grantId,
    expiresAt,
    usedAt: null,
  });

  await writeInternalJson(PAIRING_KEY, pruned);
  return { code, expiresAt };
}

/** Exchange a valid one-time pairing code for a long-lived session token. */
export async function redeemPairingCode(
  rawCode: string,
  deviceName?: string
): Promise<{ sessionToken: string; grant: OrgAccessGrant } | null> {
  const normalized = (rawCode || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
  if (!normalized) return null;

  const now = Date.now();
  const codeHash = sha256(normalized);
  const codes = await readInternalJson<OrgPairingCode[]>(PAIRING_KEY, []);
  const matchIdx = codes.findIndex((c) => c.codeHash === codeHash && !c.usedAt && c.expiresAt > now);
  if (matchIdx === -1) return null;

  const grant = await getAccessGrant(codes[matchIdx].grantId);
  if (!grant || grant.revokedAt) return null;

  codes[matchIdx] = { ...codes[matchIdx], usedAt: now };
  await writeInternalJson(PAIRING_KEY, codes);

  const sessionToken = randomBytes(32).toString('hex');
  const sessions = await readInternalJson<OrgRemoteSession[]>(SESSIONS_KEY, []);
  sessions.push({
    tokenHash: sha256(sessionToken),
    grantId: grant.id,
    deviceName: deviceName ? deviceName.trim().slice(0, 128) : undefined,
    createdAt: now,
    lastSeenAt: now,
    revokedAt: null,
  });
  await writeInternalJson(SESSIONS_KEY, sessions);

  return { sessionToken, grant };
}

/** Authenticate a bearer session token and return the active grant. */
export async function authenticateSessionToken(sessionToken: string): Promise<OrgAccessGrant | null> {
  const trimmed = (sessionToken || '').trim();
  if (!trimmed) return null;

  const tokenHash = sha256(trimmed);
  const sessions = await readInternalJson<OrgRemoteSession[]>(SESSIONS_KEY, []);
  const sessionIdx = sessions.findIndex((s) => s.tokenHash === tokenHash && !s.revokedAt);
  if (sessionIdx === -1) return null;

  const grants = await listAccessGrants();
  const grantIdx = grants.findIndex((g) => g.id === sessions[sessionIdx].grantId && !g.revokedAt);
  if (grantIdx === -1) return null;

  const now = Date.now();
  sessions[sessionIdx] = { ...sessions[sessionIdx], lastSeenAt: now };
  grants[grantIdx] = { ...grants[grantIdx], lastSeenAt: now };
  await writeInternalJson(SESSIONS_KEY, sessions);
  await writeInternalJson(GRANTS_KEY, grants);

  return grants[grantIdx];
}

/** Revoke all remote sessions belonging to a specific grant. */
export async function revokeSessionsForGrant(grantId: string): Promise<void> {
  const sessions = await readInternalJson<OrgRemoteSession[]>(SESSIONS_KEY, []);
  const now = Date.now();
  let changed = false;
  const updated = sessions.map((s) => {
    if (s.grantId === grantId && !s.revokedAt) {
      changed = true;
      return Object.assign(s, { revokedAt: now });
    }
    return s;
  });
  if (changed) {
    await writeInternalJson(SESSIONS_KEY, updated);
  }
}

/** Generate a 5-minute single-use QR pairing code for a companion device grant. */
export async function createCompanionPairingCode(
  grantId: string,
  ttlMs = COMPANION_PAIRING_TTL_MS
): Promise<{ code: string; expiresAt: number }> {
  return createPairingCode(grantId, Math.min(ttlMs, COMPANION_PAIRING_TTL_MS));
}

/** Check whether a role permits the requested action category. */
export function canGrantPerformAction(grant: OrgAccessGrant, action: OrgAccessAction): boolean {
  if (grant.revokedAt) return false;
  switch (grant.role) {
    case 'owner':
      return true;
    case 'lead':
      return action === 'read' || action === 'write' || action === 'shell' || action === 'create_project';
    case 'contributor':
      return action === 'read' || action === 'write';
    case 'viewer':
      return action === 'read';
    case 'companion':
      // Least-privilege mobile/watch companion: strictly telemetry, habits, tasks, briefing, jarvis.
      // Hard-blocked on fs read/write, shell, create_project, manage_access, and publish approvals.
      return COMPANION_ALLOWED_ACTIONS.includes(action);
    default:
      return false;
  }
}

/** Check whether a grant includes access to a specific project. */
export function canGrantAccessProject(
  grant: OrgAccessGrant,
  project: Pick<OrgProject, 'id' | 'departmentId'>
): boolean {
  if (grant.revokedAt) return false;
  if (grant.role === 'owner') return true;
  if (grant.allowedProjectIds.includes(project.id)) return true;
  if (project.departmentId && grant.allowedDepartmentIds.includes(project.departmentId)) return true;
  return false;
}

/** Check whether a grant should see a department (either direct grant or via a granted child project). */
export function canGrantAccessDepartment(
  grant: OrgAccessGrant,
  departmentId: string,
  projects: Array<Pick<OrgProject, 'id' | 'departmentId'>>
): boolean {
  if (grant.revokedAt) return false;
  if (grant.role === 'owner') return true;
  if (grant.allowedDepartmentIds.includes(departmentId)) return true;
  return projects.some((p) => p.departmentId === departmentId && grant.allowedProjectIds.includes(p.id));
}

/**
 * Resolve all filesystem roots that a grant is permitted to access,
 * strictly bounded within `masterRoot`.
 */
export async function resolveGrantAllowedRoots(
  grant: OrgAccessGrant,
  bundle: Pick<OrgStorageBundle, 'hierarchy' | 'projects'>,
  masterRoot: string
): Promise<string[]> {
  if (grant.revokedAt) return [];
  if (grant.role === 'owner') {
    return [path.resolve(masterRoot)];
  }

  const candidatePaths: string[] = [];

  for (const dept of bundle.hierarchy?.departments || []) {
    if (grant.allowedDepartmentIds.includes(dept.id) && dept.workspacePath) {
      candidatePaths.push(dept.workspacePath);
    }
  }

  for (const proj of bundle.projects || []) {
    if (!canGrantAccessProject(grant, proj)) continue;
    if (proj.workspacePath) {
      candidatePaths.push(proj.workspacePath);
    }
    if (Array.isArray(proj.workspacePaths)) {
      candidatePaths.push(...proj.workspacePaths);
    }
  }

  const verified = new Set<string>();
  for (const candidate of candidatePaths) {
    const check = await assertWithinScope(candidate, masterRoot);
    if (check.allowed) {
      verified.add(check.resolved);
    }
  }

  return Array.from(verified);
}

/**
 * Filter an OrgStorageBundle on the Host PC so remote clients only receive
 * departments, projects, teams, members, and conversations within their grant.
 */
export function filterBundleForGrant(bundle: OrgStorageBundle, grant: OrgAccessGrant): OrgStorageBundle {
  if (grant.role === 'owner') {
    return bundle;
  }

  const visibleProjects = (bundle.projects || []).filter((p) => canGrantAccessProject(grant, p));
  const visibleProjectIds = new Set(visibleProjects.map((p) => p.id));

  const visibleProjectTeamIds = new Set(visibleProjects.flatMap((p) => p.teamIds || []));

  const filterVisibleTeams = (teams: NonNullable<OrgStorageBundle['hierarchy']>['departments'][number]['teams']) => {
    const result: typeof teams = [];
    for (const team of teams || []) {
      const filteredSubs = filterVisibleTeams(team.subTeams || []);
      if (visibleProjectTeamIds.has(team.id) || filteredSubs.length > 0) {
        result.push({ ...team, subTeams: filteredSubs });
      }
    }
    return result;
  };
  const collectTeamIds = (
    teams: NonNullable<OrgStorageBundle['hierarchy']>['departments'][number]['teams']
  ): string[] => (teams || []).flatMap((t) => [t.id, ...collectTeamIds(t.subTeams || [])]);

  const visibleDepartments = (bundle.hierarchy?.departments || [])
    .filter((d) => canGrantAccessDepartment(grant, d.id, visibleProjects))
    .map((d) => {
      if (grant.allowedDepartmentIds.includes(d.id)) {
        return d;
      }
      return Object.assign(d, { teams: filterVisibleTeams(d.teams || []) });
    });
  const visibleDepartmentIds = new Set(visibleDepartments.map((d) => d.id));
  const visibleTeamIds = new Set(visibleDepartments.flatMap((d) => collectTeamIds(d.teams || [])));

  const visibleMembers = (bundle.members || []).filter(
    (m) =>
      (m.departmentId && visibleDepartmentIds.has(m.departmentId)) ||
      (Array.isArray(m.assignedTeamIds) && m.assignedTeamIds.some((tid) => visibleTeamIds.has(tid)))
  );

  const visibleConversations = (bundle.conversations || []).filter(
    (c) =>
      (c.projectId && visibleProjectIds.has(c.projectId)) ||
      (c.departmentId && visibleDepartmentIds.has(c.departmentId))
  );

  return {
    ...bundle,
    hierarchy: {
      ...bundle.hierarchy,
      departments: visibleDepartments,
    },
    projects: visibleProjects,
    members: visibleMembers,
    conversations: visibleConversations,
  };
}

/**
 * Normalize a client-supplied relative path (which may use Windows `\` or POSIX `/`)
 * and resolve it safely inside `projectRoot`. Rejects traversal (`..`) and absolute escapes.
 */
export async function resolveCrossOsSubpath(
  projectRoot: string,
  clientRelativePath: string
): Promise<{ allowed: boolean; resolved: string; reason?: string }> {
  const normalizedSeparators = (clientRelativePath || '').replace(/\\/g, '/').trim();
  const strippedLeading = normalizedSeparators.replace(/^\/+/, '');

  if (!strippedLeading || strippedLeading === '.') {
    return assertWithinScope(projectRoot, projectRoot);
  }

  // Reject Windows drive-letter prefixes (e.g. C:/...) sent to a Linux host
  if (/^[a-zA-Z]:/.test(strippedLeading)) {
    return {
      allowed: false,
      resolved: '',
      reason: 'Absolute drive paths are not allowed from remote clients; use relative paths.',
    };
  }

  const segments = strippedLeading.split('/').filter(Boolean);
  if (segments.some((seg) => seg === '..')) {
    return {
      allowed: false,
      resolved: '',
      reason: 'Path traversal ("..") is not allowed.',
    };
  }

  const candidate = path.resolve(projectRoot, ...segments);
  return assertWithinScope(candidate, projectRoot);
}

/** Record token usage for a member grant on the current UTC date. */
export async function recordGrantTokenUsage(grantId: string, tokens: number): Promise<OrgDailyUsage> {
  const safeTokens = Number.isFinite(tokens) && tokens > 0 ? Math.floor(tokens) : 0;
  const dateKey = getTodayDateKey();
  const ledger = await readInternalJson<OrgDailyUsage[]>(USAGE_KEY, []);

  const idx = ledger.findIndex((entry) => entry.dateKey === dateKey && entry.grantId === grantId);
  if (idx === -1) {
    const created: OrgDailyUsage = {
      dateKey,
      grantId,
      tokensUsed: safeTokens,
      requestsCount: 1,
    };
    ledger.push(created);
    await writeInternalJson(USAGE_KEY, ledger);
    return created;
  }

  const updated: OrgDailyUsage = {
    ...ledger[idx],
    tokensUsed: ledger[idx].tokensUsed + safeTokens,
    requestsCount: ledger[idx].requestsCount + 1,
  };
  ledger[idx] = updated;
  await writeInternalJson(USAGE_KEY, ledger);
  return updated;
}

/** Get a member grant's token usage for a given date (defaults to today UTC). */
export async function getGrantDailyUsage(grantId: string, dateKey = getTodayDateKey()): Promise<OrgDailyUsage> {
  const ledger = await readInternalJson<OrgDailyUsage[]>(USAGE_KEY, []);
  return (
    ledger.find((entry) => entry.dateKey === dateKey && entry.grantId === grantId) ?? {
      dateKey,
      grantId,
      tokensUsed: 0,
      requestsCount: 0,
    }
  );
}

/** List today's usage entries across all grants. */
export async function listDailyUsageSummary(dateKey = getTodayDateKey()): Promise<OrgDailyUsage[]> {
  const ledger = await readInternalJson<OrgDailyUsage[]>(USAGE_KEY, []);
  return ledger.filter((entry) => entry.dateKey === dateKey);
}

/** Check whether a member grant is within its daily LLM token budget. */
export async function checkGrantBudget(grant: OrgAccessGrant): Promise<BudgetCheckResult> {
  const usage = await getGrantDailyUsage(grant.id);
  const limit = grant.dailyTokenLimit ?? null;
  if (limit === null) {
    return { allowed: true, used: usage.tokensUsed, limit: null, remaining: null };
  }
  const remaining = Math.max(0, limit - usage.tokensUsed);
  return {
    allowed: usage.tokensUsed < limit,
    used: usage.tokensUsed,
    limit,
    remaining,
  };
}
