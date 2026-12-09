/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';

/**
 * Normalizes and joins path segments respecting Windows and POSIX separators.
 */
export function joinOrgPath(base: string, ...segments: string[]): string {
  if (!base) return segments.join('/');
  const isWindows = base.includes('\\') || /^[a-zA-Z]:/.test(base);
  const sep = isWindows ? '\\' : '/';

  const cleanBase = base.replace(/[/\\]+$/, '');
  const cleanSegments = segments.map((s) => s.replace(/^[/\\]+|[/\\]+$/g, '')).filter(Boolean);

  if (cleanSegments.length === 0) return cleanBase;
  return `${cleanBase}${sep}${cleanSegments.join(sep)}`;
}

/**
 * Sanitizes a name to be a safe filesystem directory name.
 */
export function sanitizeFolderName(name: string): string {
  return (
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'item'
  );
}

/**
 * Computes default department workspace directory under the organization master root.
 */
export function getDefaultDeptPath(masterRoot: string, deptName: string): string {
  if (!masterRoot) return '';
  return joinOrgPath(masterRoot, 'departments', sanitizeFolderName(deptName));
}

/**
 * Computes default team workspace directory under the department or organization root.
 */
export function getDefaultTeamPath(masterRoot: string, deptName: string, teamName: string): string {
  if (!masterRoot) return '';
  return joinOrgPath(masterRoot, 'departments', sanitizeFolderName(deptName), sanitizeFolderName(teamName));
}

/**
 * Computes default project directory under the organization master root.
 */
export function getDefaultProjectPath(masterRoot: string, projectName: string): string {
  if (!masterRoot) return '';
  return joinOrgPath(masterRoot, 'projects', sanitizeFolderName(projectName));
}

/**
 * Validates that targetPath is inside or equals masterRoot.
 */
export async function validateWithinMaster(
  targetPath: string,
  masterRoot?: string | null
): Promise<{ valid: boolean; error?: string }> {
  if (!masterRoot) {
    return {
      valid: false,
      error: 'Organization master folder is not set. Please set the master folder first.',
    };
  }

  if (!targetPath || !targetPath.trim()) {
    return { valid: true };
  }

  try {
    const res = await ipcBridge.org.assertWithinScope(targetPath.trim(), masterRoot.trim());
    if (!res.allowed) {
      return {
        valid: false,
        error: res.reason || `Folder "${targetPath}" is outside the organization master root "${masterRoot}".`,
      };
    }
    return { valid: true };
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Validates a folder path against its expected parent boundary using the
 * main-process assertWithinScope guard. Fails closed.
 * Normalizes and returns the canonical realpath on success to prevent '..' or symlink escapes.
 */
export async function validateOrgFolder(
  folderPath: string,
  expectedParentRoot: string,
  entityType = 'folder'
): Promise<{ valid: boolean; error?: string; resolvedPath?: string }> {
  if (!expectedParentRoot || !expectedParentRoot.trim()) {
    return {
      valid: false,
      error: `Cannot validate ${entityType}: parent boundary is not configured (fail closed).`,
    };
  }

  if (!folderPath || !folderPath.trim()) {
    return {
      valid: false,
      error: `${entityType} folder path cannot be empty.`,
    };
  }

  try {
    let res = await ipcBridge.org.assertWithinScope(folderPath.trim(), expectedParentRoot.trim());
    if (!res.allowed && entityType === 'department') {
      res = await ipcBridge.org.assertWithinScope(folderPath.trim(), folderPath.trim());
    }
    if (!res.allowed) {
      return {
        valid: false,
        error: `Folder "${folderPath}" is outside the organization root "${expectedParentRoot}"`,
      };
    }
    return {
      valid: true,
      resolvedPath: res.resolved || folderPath.trim(),
    };
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Authorizes an arbitrary non-forbidden workspace folder (project, team, or chat)
 * via the main process, even if it is outside the organization master root.
 */
export async function authorizeOrgWorkspaceFolder(
  folderPath: string
): Promise<{ valid: boolean; error?: string; resolvedPath?: string }> {
  const trimmed = folderPath?.trim() || '';
  if (!trimmed) {
    return { valid: true };
  }
  try {
    const res = await ipcBridge.org.grantWorkspaceFolder(trimmed);
    if (!res.valid) {
      return {
        valid: false,
        error: res.error || `Cannot use folder "${trimmed}" as a workspace.`,
      };
    }
    return {
      valid: true,
      resolvedPath: res.resolved || trimmed,
    };
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Opens the desktop authorization dialog for a new folder or a department relocation. */
export function requestDepartmentFolder(folder: string, source?: string, sharedFolders?: string[], moveId?: string) {
  return ipcBridge.org.departmentFolder({ folder, source, sharedFolders, moveId });
}

/** Returns a relocated path when it belongs to the source directory. */
export function rebaseDepartmentPath(value: string, source: string, destination: string): string {
  const windows = /^[a-z]:|^\\/i.test(source);
  const normalize = (path: string) => path.replace(/\\/g, '/').replace(/\/+$/, '');
  const path = normalize(value);
  const root = normalize(source);
  const candidate = windows ? path.toLowerCase() : path;
  const prefix = windows ? root.toLowerCase() : root;
  if (candidate === prefix) return destination;
  if (!candidate.startsWith(prefix + '/')) return value;
  return joinOrgPath(destination, ...path.slice(root.length + 1).split('/'));
}
