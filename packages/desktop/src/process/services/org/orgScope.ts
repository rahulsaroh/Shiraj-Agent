/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { OrgStorageService } from './orgStorageService';
import { assertWithinScope } from './pathGuard';

export type SetMasterRootResult = {
  success: boolean;
  error?: string;
  masterRoot?: string;
};

let inMemoryMasterRoot: string | null = null;

export type FolderGrant = { root: string; grantedAt: number; expiresAt?: number };
const inMemoryFolderGrants = new Map<string, FolderGrant>();

/** Default folder-grant lifetime when no explicit expiry is requested (7 days). */
export const DEFAULT_FOLDER_GRANT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Prune expired grants. Returns true when the in-memory set changed. */
function pruneExpiredGrants(now: number): boolean {
  let changed = false;
  for (const [root, grant] of inMemoryFolderGrants) {
    if (grant.expiresAt !== undefined && grant.expiresAt <= now) {
      inMemoryFolderGrants.delete(root);
      changed = true;
    }
  }
  return changed;
}

/** Parse persisted grants; legacy bare-string roots become permanent grants. */
function parseStoredGrants(raw: unknown): FolderGrant[] {
  if (!Array.isArray(raw)) return [];
  const grants: FolderGrant[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && item) {
      grants.push({ root: item, grantedAt: 0 });
    } else if (item && typeof item === 'object') {
      const record = item as Record<string, unknown>;
      if (typeof record.root === 'string' && record.root) {
        grants.push({
          root: record.root,
          grantedAt: typeof record.grantedAt === 'number' ? record.grantedAt : 0,
          ...(typeof record.expiresAt === 'number' ? { expiresAt: record.expiresAt } : {}),
        });
      }
    }
  }
  return grants;
}

function getStorage(): OrgStorageService {
  return OrgStorageService.getInstance();
}

function isStorageAvailable(): boolean {
  if (OrgStorageService.hasInstance()) {
    return true;
  }
  // In unit test runners outside Electron, avoid calling SQLite directly if platform services are uninitialized
  if (process.env.NODE_ENV === 'test' && !process.versions?.electron) {
    return false;
  }
  return true;
}

function normalizePathForCompare(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function getSystemDirectories(): string[] {
  const dirs: string[] = [];

  // Posix system directories (note: /var removed from top-level blocklist; /var/lib, /var/log, /var/run retained)
  dirs.push(
    '/etc',
    '/usr',
    '/bin',
    '/sbin',
    '/lib',
    '/lib64',
    '/var/lib',
    '/var/log',
    '/var/run',
    '/sys',
    '/proc',
    '/dev',
    '/boot',
    '/root'
  );

  // Windows system directories
  if (process.platform === 'win32') {
    const sysRoot = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
    const progFiles = process.env.ProgramFiles || 'C:\\Program Files';
    const progFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const progData = process.env.ProgramData || 'C:\\ProgramData';
    dirs.push(sysRoot, progFiles, progFilesX86, progData, 'C:\\Windows', 'C:\\Program Files');
  } else {
    // Also include standard Windows markers in case of cross-platform path checks
    dirs.push('C:\\Windows', 'C:\\Program Files');
  }

  return dirs;
}

/**
 * Checks whether a canonical directory is a filesystem root, drive root,
 * user home directory, home parent directory, home dot-directory, or system directory.
 */
export function isForbiddenSystemOrRootPath(canonicalPath: string): { forbidden: boolean; reason?: string } {
  const parsed = path.parse(canonicalPath);
  const normCanonical = normalizePathForCompare(canonicalPath);
  const normRoot = normalizePathForCompare(parsed.root);

  // 1. Filesystem root or Windows drive root (e.g. "/" or "C:\")
  if (normCanonical === normRoot || path.dirname(canonicalPath) === canonicalPath) {
    return {
      forbidden: true,
      reason: `Cannot set filesystem or drive root "${canonicalPath}" as master organization root`,
    };
  }

  // 2. Parent of user home directory (/home, /Users, C:\Users)
  const homeParentDirs = ['/home', '/Users', 'C:\\Users', 'c:\\users'];
  try {
    const parentOfHome = path.dirname(os.homedir());
    if (parentOfHome && parentOfHome !== path.parse(parentOfHome).root) {
      homeParentDirs.push(parentOfHome);
    }
  } catch {
    // Ignore
  }
  for (const hp of homeParentDirs) {
    let canonicalHp: string;
    try {
      canonicalHp = fs.realpathSync(hp);
    } catch {
      canonicalHp = path.resolve(hp);
    }
    const normHp = normalizePathForCompare(canonicalHp);
    if (normCanonical === normHp) {
      return {
        forbidden: true,
        reason: `Cannot set home parent directory "${canonicalPath}" as master organization root`,
      };
    }
  }

  // 3. User home directory itself and protected dot-directories directly under home
  const FORBIDDEN_HOME_DOT_DIRS = ['.ssh', '.aws', '.gnupg', '.config', '.kube', '.docker'];
  try {
    const homeDir = os.homedir();
    let canonicalHome: string;
    try {
      canonicalHome = fs.realpathSync(homeDir);
    } catch {
      canonicalHome = path.resolve(homeDir);
    }
    const normHome = normalizePathForCompare(canonicalHome);
    if (normCanonical === normHome) {
      return {
        forbidden: true,
        reason: `Cannot set user home directory "${canonicalPath}" as master organization root`,
      };
    }

    for (const dotDir of FORBIDDEN_HOME_DOT_DIRS) {
      const dotPath = path.join(canonicalHome, dotDir);
      let canonicalDot: string;
      try {
        canonicalDot = fs.realpathSync(dotPath);
      } catch {
        canonicalDot = path.resolve(dotPath);
      }
      const normDot = normalizePathForCompare(canonicalDot);
      if (normCanonical === normDot || normCanonical.startsWith(normDot + path.sep)) {
        return {
          forbidden: true,
          reason: `Cannot set protected home directory "${dotDir}" as master organization root`,
        };
      }
    }
  } catch {
    // If os.homedir fails, proceed with system directory checks
  }

  // Also catch protected dot directories under mock/test home paths (e.g. /home/user/.ssh)
  const normLower = canonicalPath.toLowerCase().replace(/\\/g, '/');
  for (const dotDir of FORBIDDEN_HOME_DOT_DIRS) {
    if (normLower.includes(`/${dotDir}/`) || normLower.endsWith(`/${dotDir}`)) {
      if (normLower.startsWith('/home/') || normLower.startsWith('/users/') || normLower.startsWith('c:/users/')) {
        return {
          forbidden: true,
          reason: `Cannot set protected home directory "${dotDir}" as master organization root`,
        };
      }
    }
  }

  // 4. System directories (e.g. /etc, /usr, /var/lib, C:\Windows) and any sub-path inside them
  // Canonicalize the input as well: on Linux /var/run is a symlink to /run,
  // so comparing the raw input against realpath'd system dirs misses it.
  let canonicalInput = canonicalPath;
  try {
    canonicalInput = fs.realpathSync(canonicalPath);
  } catch {}
  const normInput = normalizePathForCompare(canonicalInput);
  const sysDirs = getSystemDirectories();
  for (const sysDir of sysDirs) {
    let canonicalSys: string;
    try {
      canonicalSys = fs.realpathSync(sysDir);
    } catch {
      canonicalSys = path.resolve(sysDir);
    }
    const normSys = normalizePathForCompare(canonicalSys);
    if (normInput === normSys || normInput.startsWith(normSys + path.sep)) {
      return {
        forbidden: true,
        reason: `Cannot set system directory "${sysDir}" as master organization root`,
      };
    }
  }

  return { forbidden: false };
}

/**
 * Validates a candidate path for master root (existence, directory, not forbidden).
 */
export function validateCandidateMasterRoot(candidatePath: string): {
  valid: boolean;
  canonical?: string;
  reason?: string;
} {
  if (!candidatePath || typeof candidatePath !== 'string' || !candidatePath.trim()) {
    return { valid: false, reason: 'Master folder path cannot be empty' };
  }

  const resolved = path.resolve(candidatePath.trim());
  if (!fs.existsSync(resolved)) {
    return { valid: false, reason: `Path does not exist: "${candidatePath}"` };
  }

  let canonical: string;
  try {
    canonical = fs.realpathSync(resolved);
  } catch (err) {
    return {
      valid: false,
      reason: `Cannot resolve canonical path for "${candidatePath}": ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  let stat: fs.Stats;
  try {
    stat = fs.statSync(canonical);
  } catch (err) {
    return {
      valid: false,
      reason: `Cannot inspect path "${canonical}": ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (!stat.isDirectory()) {
    return { valid: false, reason: `Path is a file, not a directory: "${candidatePath}"` };
  }

  const forbiddenCheck = isForbiddenSystemOrRootPath(canonical);
  if (forbiddenCheck.forbidden) {
    return { valid: false, reason: forbiddenCheck.reason };
  }

  return { valid: true, canonical };
}

/**
 * Sets the organization master root after verifying it exists, is a directory,
 * and is not a filesystem root, home directory, or system directory.
 * Persists the validated path in org_state.
 */
export async function setMasterRoot(candidatePath: string): Promise<SetMasterRootResult> {
  const check = validateCandidateMasterRoot(candidatePath);
  if (!check.valid || !check.canonical) {
    return { success: false, error: check.reason };
  }

  const canonical = check.canonical;
  inMemoryMasterRoot = canonical;

  if (isStorageAvailable()) {
    try {
      await getStorage().saveData('master_root', canonical, true);
      await getStorage().saveData('master_root_configured', 'true', true);
    } catch {
      // If storage is not initialized, proceed in-memory
    }
  }

  return { success: true, masterRoot: canonical };
}

/**
 * Explicitly clears the master root and marks it as configured.
 */
export async function clearMasterRoot(): Promise<void> {
  inMemoryMasterRoot = null;
  if (isStorageAvailable()) {
    try {
      await getStorage().saveData('master_root', '', true);
      await getStorage().saveData('master_root_configured', 'true', true);
    } catch {
      // Ignore
    }
  }
}

/**
 * Retrieves the organization master root, re-validating the stored value on every load.
 * If invalid, returns null (fail closed) and preserves the configured path for retry.
 * The root_ceo fallback goes through the same validation and will not run if master_root
 * was explicitly set or cleared by the user.
 */
export async function getMasterRoot(): Promise<string | null> {
  // If cached in memory, revalidate it exists and is still valid on disk
  if (inMemoryMasterRoot) {
    const val = validateCandidateMasterRoot(inMemoryMasterRoot);
    if (!val.valid || !val.canonical) {
      console.warn(
        `[orgScope] Cached master root "${inMemoryMasterRoot}" is unavailable (${val.reason}); failing closed.`
      );
      return null;
    }
    inMemoryMasterRoot = val.canonical;
    return inMemoryMasterRoot;
  }

  if (!isStorageAvailable()) {
    return null;
  }

  try {
    const configuredFlag = await getStorage().loadData('master_root_configured', true);
    const saved = await getStorage().loadData('master_root', true);
    if (saved && typeof saved === 'string' && saved.trim()) {
      const val = validateCandidateMasterRoot(saved.trim());
      if (val.valid && val.canonical) {
        inMemoryMasterRoot = val.canonical;
        return inMemoryMasterRoot;
      }
      console.warn(`[orgScope] Stored master root "${saved}" is unavailable (${val.reason}); failing closed.`);
      return null;
    }

    // If master_root was explicitly configured or cleared by the user, do not run root_ceo fallback
    if (configuredFlag === 'true') {
      return null;
    }

    // Fallback: renderer writes master folder to hierarchy rootCeo
    // ('aionui:org-hierarchy'); 'root_ceo' is a stale legacy mirror. Prefer live hierarchy.
    const candidates: string[] = [];
    const hierarchyRaw = await getStorage().loadData('aionui:org-hierarchy');
    if (hierarchyRaw) {
      const wp = JSON.parse(hierarchyRaw)?.rootCeo?.workspacePath;
      if (typeof wp === 'string' && wp.trim()) candidates.push(wp.trim());
    }
    const rootCeoRaw = await getStorage().loadData('root_ceo');
    if (rootCeoRaw) {
      const wp = JSON.parse(rootCeoRaw)?.workspacePath;
      if (typeof wp === 'string' && wp.trim()) candidates.push(wp.trim());
    }
    for (const candidate of candidates) {
      const val = validateCandidateMasterRoot(candidate);
      if (val.valid && val.canonical) {
        inMemoryMasterRoot = val.canonical;
        await getStorage().saveData('master_root', val.canonical, true);
        await getStorage().saveData('master_root_configured', 'true', true);
        return inMemoryMasterRoot;
      } else {
        console.warn(`[orgScope] root_ceo workspacePath "${candidate}" is invalid (${val.reason}); ignoring.`);
      }
    }
  } catch {
    // If storage is unavailable or fails (e.g. unit test runner without DB), proceed with in-memory
  }

  return inMemoryMasterRoot;
}

/**
 * For testing purposes: set the in-memory master root without accessing SQLite.
 */
export function setMasterRootForTesting(root: string | null): void {
  inMemoryMasterRoot = root ? path.resolve(root) : null;
}

/**
 * For testing purposes: reset the in-memory master root.
 */
export function resetMasterRoot(): void {
  inMemoryMasterRoot = null;
  inMemoryFolderGrants.clear();
}

/**
 * Resolves the effective boundary for an organization file/shell operation.
 *
 * The master root is the default scope. Explicit workspace paths can narrow scope
 * to directories inside the master root or an individually authorized department,
 * team, or project folder.
 */
export async function resolveEffectiveScope(clientWorkspace?: string, grantRoot?: string | null): Promise<string> {
  const masterRoot = await getMasterRoot();

  // Explicit project folder-grant root (already validated by orgFolderGrantService at
  // the execution layer): treat like a department grant — canonical + forbidden checks.
  if (grantRoot && typeof grantRoot === 'string' && grantRoot.trim()) {
    const rootCheck = validateCandidateMasterRoot(grantRoot.trim());
    if (rootCheck.valid && rootCheck.canonical && !isForbiddenSystemOrRootPath(rootCheck.canonical).forbidden) {
      return rootCheck.canonical;
    }
  }

  if (clientWorkspace && typeof clientWorkspace === 'string' && clientWorkspace.trim()) {
    if (masterRoot) {
      const narrowingCheck = await assertWithinScope(clientWorkspace.trim(), masterRoot);
      if (narrowingCheck.allowed) {
        // Stricter narrowing requested by caller and verified to be within masterRoot
        return narrowingCheck.resolved;
      }
    }
    const candidate = path.resolve(clientWorkspace.trim());
    const grants = isForbiddenSystemOrRootPath(candidate).forbidden
      ? []
      : await loadDepartmentFolderGrants().catch((): FolderGrant[] => []);
    for (const grant of grants) {
      const root = grant.root;
      const check = validateCandidateMasterRoot(root);
      if (check.canonical !== root) continue;
      const scoped = await assertWithinScope(clientWorkspace.trim(), root);
      if (scoped.allowed) return scoped.resolved;
    }
    if (!masterRoot) {
      throw new Error('Access denied: No organization master root is configured (fail closed).');
    }
    throw new Error(
      `Access denied: client workspace "${clientWorkspace}" is not within organization master root "${masterRoot}" (fail closed).`
    );
  }

  if (!masterRoot) {
    throw new Error('Access denied: No organization master root is configured (fail closed).');
  }

  return masterRoot;
}

/** Load non-expired folder grants explicitly authorized through the desktop dialog or workspace grant. */
async function loadDepartmentFolderGrants(now: number = Date.now()): Promise<FolderGrant[]> {
  pruneExpiredGrants(now);
  const merged = new Map(inMemoryFolderGrants);
  if (isStorageAvailable()) {
    try {
      const stored = await getStorage().loadData('department_folder_grants', true);
      for (const grant of parseStoredGrants(stored ? JSON.parse(stored) : [])) {
        if (grant.expiresAt !== undefined && grant.expiresAt <= now) continue;
        if (!merged.has(grant.root)) merged.set(grant.root, grant);
      }
    } catch {
      // Ignore storage read errors in isolated environments
    }
  }
  return [...merged.values()];
}

/** Persist a folder grant (default 7-day expiry; `expiresAt: null` = permanent). */
export async function grantDepartmentFolder(
  root: string,
  options?: { expiresAt?: number | null }
): Promise<FolderGrant> {
  const now = Date.now();
  const grant: FolderGrant = {
    root,
    grantedAt: now,
    ...(options?.expiresAt === null ? {} : { expiresAt: options?.expiresAt ?? now + DEFAULT_FOLDER_GRANT_TTL_MS }),
  };
  if (grant.expiresAt !== undefined && grant.expiresAt <= now) {
    const error = new Error('Folder grant expiry must be in the future.');
    error.name = 'InvalidFolderGrantExpiryError';
    throw error;
  }
  inMemoryFolderGrants.set(root, grant);
  if (!isStorageAvailable()) return grant;
  const grants = await loadDepartmentFolderGrants(now);
  if (!(await getStorage().saveData('department_folder_grants', JSON.stringify(grants), true))) {
    inMemoryFolderGrants.delete(root);
    throw new Error('Could not save the department folder authorization.');
  }
  return grant;
}

/** Revoke a folder grant immediately (memory + storage). Returns whether one existed. */
export async function revokeDepartmentFolderGrant(root: string): Promise<boolean> {
  const existed = inMemoryFolderGrants.delete(root);
  let persisted = false;
  if (isStorageAvailable()) {
    try {
      const grants = await loadDepartmentFolderGrants();
      persisted = grants.some((grant) => grant.root === root);
      const remaining = grants.filter((grant) => grant.root !== root);
      if (persisted) {
        await getStorage().saveData('department_folder_grants', JSON.stringify(remaining), true);
      }
    } catch {
      // Fall through to the in-memory result.
    }
  }
  return existed || persisted;
}

/**
 * Validates and authorizes an external workspace folder for a project, team, or chat
 * so it can be used from anywhere outside the organization master root while still
 * blocking filesystem roots, user home directories, and system directories.
 */
export async function authorizeWorkspaceFolder(
  candidatePath: string
): Promise<{ valid: boolean; resolved?: string; error?: string }> {
  const check = validateCandidateMasterRoot(candidatePath);
  if (!check.valid || !check.canonical) {
    return { valid: false, error: check.reason };
  }

  const masterRoot = await getMasterRoot();
  if (masterRoot) {
    const insideMaster = await assertWithinScope(check.canonical, masterRoot);
    if (insideMaster.allowed) {
      return { valid: true, resolved: insideMaster.resolved };
    }
  }

  await grantDepartmentFolder(check.canonical);
  return { valid: true, resolved: check.canonical };
}
