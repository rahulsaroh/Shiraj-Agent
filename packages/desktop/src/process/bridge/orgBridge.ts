/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcMain, dialog, BrowserWindow, shell } from 'electron';
import { cp, lstat, mkdir, mkdtemp, readdir, realpath, rename, rmdir } from 'node:fs/promises';
import path from 'node:path';
import i18n, { i18nReady } from '../services/i18n';
import type { OrgDepartmentFolderRequest, OrgDepartmentFolderResult } from '@/common/types/platform/electron';
import { createReadStream, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { assertWithinScope, type ScopeCheckResult } from '../services/org/pathGuard';
import { orgStorageService } from '../services/org/orgStorageService';
import { registerOrgTaskBridge } from './orgTaskBridge';
import { registerOrgTelegramBridge } from './orgTelegramBridge';
import { registerOrgStorageBridge } from './orgStorageBridge';
import { orgFolderGrantService } from '../services/org/orgFolderGrantService';
import { registerOrgExecutionBridge } from './orgExecutionBridge';
import { discoverProjectsInFolder, type DiscoveredProject } from '../services/org/projectDiscovery';
import { OrgFolderTools, checkRiskyCommand } from '../services/org/folderTools';
import { issueCommandApprovalToken, issueFileApprovalToken } from '../services/org/orgApproval';
import { createCheckpoint, undoCheckpoint } from '../services/org/orgCheckpoint';
import {
  getRunningCommand,
  listRunningCommands,
  killCommand,
  mapAutoApproveToPolicy,
} from '../services/org/orgRunningCommands';
import { getOrgDirectoryFilePath, readOrgDirectory, writeOrgDirectory } from '../services/org/orgDirectory';
import { analyzeDepartmentFolder, type CEOFolderAnalysisResult } from '../services/org/ceoFolderAnalysis';
import {
  createAccessGrant,
  createPairingCode,
  listAccessGrants,
  listDailyUsageSummary,
  revokeAccessGrant,
  updateAccessGrant,
  type CreateAccessGrantInput,
  type UpdateAccessGrantPatch,
} from '../services/org/orgAccessControl';
import {
  authorizeWorkspaceFolder,
  grantDepartmentFolder,
  isForbiddenSystemOrRootPath,
  revokeDepartmentFolderGrant,
  validateCandidateMasterRoot,
  setMasterRoot,
  getMasterRoot,
  resolveEffectiveScope,
  type SetMasterRootResult,
} from '../services/org/orgScope';
import { startOrgBridgeServer, handleOrgToolRequest, type OrgRole } from '../resources/builtinMcp/orgBridgeServer';
import { BUILTIN_ORG_MCP_NAME, BUILTIN_ORG_SCRIPT } from '../resources/builtinMcp/constants';
import { getBuiltinMcpScriptPath } from '../utils/initStorage';

async function statIfPresent(file: string) {
  try {
    return await lstat(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

async function hashFile(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

/** Return whether a source entry needs copying. Shared directories are traversed without following links. */
async function shouldCopyDepartmentEntry(source: string, destination: string, root: string): Promise<boolean> {
  const existing = await statIfPresent(destination);
  if (!existing) return true;
  const incoming = await lstat(source);
  if (incoming.isDirectory() && existing.isDirectory()) return true;
  if (
    incoming.isFile() &&
    existing.isFile() &&
    incoming.size === existing.size &&
    (await hashFile(source)) === (await hashFile(destination))
  ) {
    return false;
  }
  throw new Error(
    `The destination already has a different entry at "${path.relative(root, destination)}". No source files were removed.`
  );
}

async function checkDepartmentFolderConflicts(source: string, destination: string, root = destination): Promise<void> {
  if (!(await statIfPresent(destination))) return;
  await shouldCopyDepartmentEntry(source, destination, root);
  if (!(await lstat(source)).isDirectory()) return;
  for (const entry of await readdir(source)) {
    await checkDepartmentFolderConflicts(path.join(source, entry), path.join(destination, entry), root);
  }
}

type DepartmentMoveReceipt = {
  source: string;
  requested: string;
  destination: string;
  phase: 'copying' | 'copied' | 'finished';
  recoveryFolder?: string;
  assignmentOnly?: boolean;
};

let departmentFolderBusy = false;

export async function changeDepartmentFolder(params: OrgDepartmentFolderRequest): Promise<OrgDepartmentFolderResult> {
  if (departmentFolderBusy) return { success: false, error: 'Another department folder change is in progress.' };
  departmentFolderBusy = true;
  try {
    const requested = params.folder.trim();
    if (!path.isAbsolute(requested)) throw new Error('An absolute department folder path is required.');
    const moveKey =
      params.moveId && /^[a-zA-Z0-9-]{1,100}$/.test(params.moveId) ? `department_move:${params.moveId}` : undefined;
    const savedMove = moveKey ? await orgStorageService.loadData(moveKey, true) : null;
    let receipt: DepartmentMoveReceipt | undefined = savedMove ? JSON.parse(savedMove) : undefined;
    if (receipt && (receipt.requested !== requested || receipt.source !== params.source)) {
      throw new Error('The saved move belongs to a different source or destination.');
    }
    async function checkpoint(next: DepartmentMoveReceipt): Promise<void> {
      if (moveKey && !(await orgStorageService.saveData(moveKey, JSON.stringify(next), true))) {
        throw new Error('Could not save the department move checkpoint.');
      }
      receipt = next;
    }
    if (receipt && (receipt.phase === 'finished' || receipt.phase === 'copied')) {
      const check = validateCandidateMasterRoot(receipt.destination);
      if (check.canonical !== receipt.destination) throw new Error('The saved move destination is unavailable.');
      if (receipt.phase === 'finished' || !(await statIfPresent(receipt.source))) {
        return {
          success: true,
          folder: receipt.destination,
          moved: !receipt.assignmentOnly,
          recoveryFolder: receipt.recoveryFolder,
        };
      }
    }
    const existing = validateCandidateMasterRoot(requested);
    if (!params.source && !existing.canonical) throw new Error(existing.reason);
    const destination =
      existing.canonical || path.join(await realpath(path.dirname(requested)), path.basename(requested));
    if (isForbiddenSystemOrRootPath(destination).forbidden) throw new Error('Choose a dedicated department folder.');
    const source = params.source ? validateCandidateMasterRoot(params.source).canonical : undefined;
    if (params.source && !source) throw new Error('The current department folder is unavailable.');
    if (receipt && destination !== receipt.destination) throw new Error('The saved move destination changed.');
    const masterRoot = await getMasterRoot();
    if (!masterRoot) throw new Error('Set the Organization master folder first.');

    if (!source) {
      const insideMaster = await assertWithinScope(destination, masterRoot);
      if (insideMaster.allowed) return { success: true, folder: destination, moved: false };
      try {
        await resolveEffectiveScope(destination);
        return { success: true, folder: destination, moved: false };
      } catch {
        // Unrecognized external folder. Ask the user before granting access.
      }
    } else {
      await resolveEffectiveScope(source);
    }

    await i18nReady;
    const buttons = [i18n.t('common.cancel'), i18n.t('team.organization.departmentFolderAssign')];
    if (source) buttons.push(i18n.t('team.organization.departmentFolderMove'));
    const options: Electron.MessageBoxOptions = {
      type: 'question',
      message: i18n.t(
        source ? 'team.organization.departmentFolderMoveTitle' : 'team.organization.departmentFolderAssignTitle'
      ),
      detail: source ? `${source}\n→ ${destination}` : destination,
      buttons,
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    };
    const window = BrowserWindow.getFocusedWindow();
    const { response } = receipt
      ? { response: 2 }
      : window
        ? await dialog.showMessageBox(window, options)
        : await dialog.showMessageBox(options);
    if (response === 0) return { success: false, cancelled: true };
    if (response === 1) {
      const check = validateCandidateMasterRoot(requested);
      if (check.canonical !== destination) throw new Error(check.reason || 'The selected folder changed.');
      await grantDepartmentFolder(destination);
      if (params.source) {
        await checkpoint({ source: params.source, requested, destination, phase: 'finished', assignmentOnly: true });
      }
      return { success: true, folder: destination, moved: false };
    }

    if (!source || response !== 2) return { success: false, cancelled: true };
    const target = await statIfPresent(destination);
    if (target && (!target.isDirectory() || existing.canonical !== destination)) {
      throw new Error('The move destination must be a regular directory.');
    }
    if (
      (await assertWithinScope(masterRoot, source)).allowed ||
      (await assertWithinScope(destination, source)).allowed
    ) {
      throw new Error('The source cannot contain the organization master folder or the destination.');
    }
    for (const otherFolder of params.sharedFolders || []) {
      if ((await assertWithinScope(otherFolder, source)).allowed) {
        throw new Error('The source contains a folder assigned to another department.');
      }
    }
    if (validateCandidateMasterRoot(params.source!).canonical !== source) throw new Error('The source folder changed.');
    if ((await realpath(path.dirname(destination))) !== path.dirname(destination)) {
      throw new Error('The destination parent changed.');
    }
    const move = { source: params.source!, requested, destination };
    if (!receipt) await checkpoint({ ...move, phase: 'copying' });
    if (target) await checkDepartmentFolderConflicts(source, destination);
    await grantDepartmentFolder(destination);
    // Reserve a new destination. Existing directories are merged without overwriting files.
    if (!target) {
      await mkdir(destination);
      try {
        // Journaled moves need a durable checkpoint before the source can disappear.
        if (!moveKey) {
          await rename(source, destination);
          return { success: true, folder: destination, moved: true };
        }
      } catch (error) {
        if (!['EXDEV', 'EEXIST', 'EPERM', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code || '')) {
          await rmdir(destination).catch(() => {});
          throw error;
        }
      }
    }
    try {
      await cp(source, destination, {
        recursive: true,
        errorOnExist: true,
        force: false,
        preserveTimestamps: true,
        verbatimSymlinks: true,
        filter: (from, to) => shouldCopyDepartmentEntry(from, to, destination),
      });
    } catch (error) {
      if (!target && !moveKey) await shell.trashItem(destination).catch(() => {});
      throw error;
    }
    await checkpoint({ ...move, phase: 'copied' });
    try {
      await shell.trashItem(source);
    } catch (error) {
      // Network drives may not support the system trash. Keep a recoverable copy on the source volume.
      if (validateCandidateMasterRoot(source).canonical !== source) throw error;
      const recoveryFolder = await mkdtemp(path.join(path.dirname(source), '.aionui-move-backup-'));
      try {
        await rename(source, path.join(recoveryFolder, path.basename(source)));
        await checkpoint({ ...move, phase: 'finished', recoveryFolder });
        return { success: true, folder: destination, moved: true, recoveryFolder };
      } catch {
        await rmdir(recoveryFolder).catch(() => {});
        throw new Error(`Files were copied to "${destination}", but the source could not be removed: ${String(error)}`);
      }
    }
    await checkpoint({ ...move, phase: 'finished' });
    return { success: true, folder: destination, moved: true };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  } finally {
    departmentFolderBusy = false;
  }
}

export function registerOrgBridge(): void {
  ipcMain.handle('org:departmentFolder', (_event, params: OrgDepartmentFolderRequest) =>
    changeDepartmentFolder(params)
  );

  ipcMain.handle(
    'org:revokeFolderGrant',
    async (_event, params: string | { folderPath: string }): Promise<boolean | { revoked: boolean }> => {
      if (typeof params === 'string') {
        if (!params) throw new Error('Folder grant id is required');
        return orgFolderGrantService.revoke(params);
      }
      try {
        if (
          !params ||
          typeof params.folderPath !== 'string' ||
          !params.folderPath.trim() ||
          params.folderPath.length > 4096
        ) {
          return { revoked: false };
        }
        const check = validateCandidateMasterRoot(params.folderPath);
        const target = check.canonical ?? params.folderPath;
        const revoked = await revokeDepartmentFolderGrant(target);
        return { revoked };
      } catch {
        return { revoked: false };
      }
    }
  );
  registerOrgTaskBridge();
  registerOrgTelegramBridge();
  ipcMain.handle(
    'org:grantWorkspaceFolder',
    async (_event, params: { folderPath: string }): Promise<{ valid: boolean; resolved?: string; error?: string }> => {
      try {
        if (
          !params ||
          typeof params.folderPath !== 'string' ||
          !params.folderPath.trim() ||
          params.folderPath.length > 4096
        ) {
          return { valid: false, error: 'Invalid or missing folderPath parameter' };
        }
        return await authorizeWorkspaceFolder(params.folderPath);
      } catch (err) {
        return {
          valid: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }
  );

  ipcMain.handle(
    'org:assertWithinScope',
    async (
      _event,
      params: { targetPath: string; allowedRoot?: string; isReadOnly?: boolean }
    ): Promise<ScopeCheckResult> => {
      try {
        if (
          !params ||
          typeof params.targetPath !== 'string' ||
          !params.targetPath.trim() ||
          params.targetPath.length > 4096
        ) {
          return { allowed: false, reason: 'Invalid or missing targetPath parameter', resolved: '' };
        }
        if (
          params.allowedRoot !== undefined &&
          (typeof params.allowedRoot !== 'string' || params.allowedRoot.length > 4096)
        ) {
          return { allowed: false, reason: 'Invalid allowedRoot parameter', resolved: params.targetPath };
        }
        // Enforce main-process master root. The allowedRoot parameter is kept for backward
        // compatibility but cannot widen scope; if valid, it may only narrow it.
        const effectiveRoot = await resolveEffectiveScope(params.allowedRoot);
        return await assertWithinScope(params.targetPath, effectiveRoot, { isReadOnly: params.isReadOnly });
      } catch (err) {
        return {
          allowed: false,
          reason: err instanceof Error ? err.message : String(err),
          resolved: params?.targetPath || '',
        };
      }
    }
  );

  ipcMain.handle(
    'org:pickMasterRoot',
    async (
      _event,
      params?: { defaultPath?: string }
    ): Promise<{ success: boolean; masterRoot?: string; error?: string; cancelled?: boolean }> => {
      try {
        const defaultPath =
          params?.defaultPath && typeof params.defaultPath === 'string' && params.defaultPath.trim()
            ? params.defaultPath.trim()
            : undefined;
        const dialogOptions: Electron.OpenDialogOptions = {
          ...(defaultPath ? { defaultPath } : {}),
          properties: ['openDirectory', 'createDirectory'],
        };
        const focusedWindow = BrowserWindow.getFocusedWindow();
        const result = focusedWindow
          ? await dialog.showOpenDialog(focusedWindow, dialogOptions)
          : await dialog.showOpenDialog(dialogOptions);

        if (result.canceled || !result.filePaths || result.filePaths.length === 0 || !result.filePaths[0]) {
          return { success: false, cancelled: true };
        }

        const chosenPath = result.filePaths[0];
        const validation = await setMasterRoot(chosenPath);
        return validation;
      } catch (err) {
        return {
          success: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }
  );

  ipcMain.handle('org:setMasterRoot', async (_event, params: { masterRoot: string }): Promise<SetMasterRootResult> => {
    try {
      if (process.env.NODE_ENV !== 'test') {
        return {
          success: false,
          error: 'Direct setMasterRoot is only permitted in test environments. Use org:pickMasterRoot in production.',
        };
      }
      if (
        !params ||
        typeof params.masterRoot !== 'string' ||
        !params.masterRoot.trim() ||
        params.masterRoot.length > 4096
      ) {
        return {
          success: false,
          error: 'Invalid or missing masterRoot parameter (must be non-empty string <= 4096 chars)',
        };
      }
      return await setMasterRoot(params.masterRoot);
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });

  ipcMain.handle('org:getMasterRoot', async (): Promise<string | null> => {
    try {
      return await getMasterRoot();
    } catch {
      return null;
    }
  });

  ipcMain.handle(
    'org:discoverProjects',
    async (_event, params: { folderPath: string; allowedRoot?: string }): Promise<DiscoveredProject[]> => {
      try {
        if (
          !params ||
          typeof params.folderPath !== 'string' ||
          !params.folderPath.trim() ||
          params.folderPath.length > 4096
        ) {
          return [];
        }
        return await discoverProjectsInFolder(params.folderPath, params.allowedRoot);
      } catch (err) {
        console.error('[OrgBridge] discoverProjects failed:', err);
        return [];
      }
    }
  );

  // Delegate storage + execution to sub-bridges.
  registerOrgStorageBridge();
  registerOrgExecutionBridge();
  ipcMain.handle(
    'org:scanFolder',
    async (
      _event,
      params: { targetDir: string; allowedWorkspace: string; options?: { depth?: number; maxEntries?: number } }
    ) => {
      if (
        !params ||
        typeof params.targetDir !== 'string' ||
        typeof params.allowedWorkspace !== 'string' ||
        params.targetDir.length > 4096 ||
        params.allowedWorkspace.length > 4096
      ) {
        throw new Error('Invalid arguments for org:scanFolder');
      }
      return OrgFolderTools.scanFolder(params.targetDir, params.allowedWorkspace, params.options);
    }
  );

  ipcMain.handle(
    'org:readFile',
    async (
      _event,
      params: {
        targetFilePath: string;
        allowedWorkspace: string;
        maxBytes?: number;
        options?: { approvalToken?: string };
      }
    ) => {
      if (
        !params ||
        typeof params.targetFilePath !== 'string' ||
        typeof params.allowedWorkspace !== 'string' ||
        params.targetFilePath.length > 4096 ||
        params.allowedWorkspace.length > 4096
      ) {
        throw new Error('Invalid arguments for org:readFile');
      }
      try {
        return await OrgFolderTools.readFile(
          params.targetFilePath,
          params.allowedWorkspace,
          params.maxBytes,
          params.options
        );
      } catch (err: unknown) {
        const approvalErr = err as { needsApproval?: boolean; reason?: string };
        if (approvalErr?.needsApproval) {
          return {
            content: '',
            size: 0,
            truncated: false,
            needsApproval: true,
            targetFilePath: params.targetFilePath,
            reason: approvalErr.reason,
          };
        }
        throw err;
      }
    }
  );

  ipcMain.handle(
    'org:writeFile',
    async (_event, params: { targetFilePath: string; content: string; allowedWorkspace: string }) => {
      if (
        !params ||
        typeof params.targetFilePath !== 'string' ||
        typeof params.content !== 'string' ||
        typeof params.allowedWorkspace !== 'string' ||
        params.targetFilePath.length > 4096 ||
        params.allowedWorkspace.length > 4096
      ) {
        return false;
      }
      return OrgFolderTools.writeFile(params.targetFilePath, params.content, params.allowedWorkspace);
    }
  );

  ipcMain.handle('org:listDir', async (_event, params: { targetDir: string; allowedWorkspace: string }) => {
    if (
      !params ||
      typeof params.targetDir !== 'string' ||
      typeof params.allowedWorkspace !== 'string' ||
      params.targetDir.length > 4096 ||
      params.allowedWorkspace.length > 4096
    ) {
      return [];
    }
    return OrgFolderTools.listDir(params.targetDir, params.allowedWorkspace);
  });

  ipcMain.handle(
    'org:runShell',
    async (
      _event,
      params: {
        command: string;
        cwd: string;
        allowedWorkspace: string;
        options?: { timeoutMs?: number; requiresApproval?: boolean; approvalToken?: string };
      }
    ) => {
      if (
        !params ||
        typeof params.command !== 'string' ||
        typeof params.cwd !== 'string' ||
        typeof params.allowedWorkspace !== 'string' ||
        params.command.length > 65536 ||
        params.cwd.length > 4096 ||
        params.allowedWorkspace.length > 4096
      ) {
        return {
          exitCode: 1,
          stdout: '',
          stderr: 'Invalid arguments for org:runShell',
          timedOut: false,
        };
      }
      try {
        return await OrgFolderTools.runShell(params.command, params.cwd, params.allowedWorkspace, params.options);
      } catch (err: unknown) {
        const approvalErr = err as { needsApproval?: boolean; message?: string; reason?: string };
        if (approvalErr?.needsApproval) {
          return {
            exitCode: 1,
            stdout: '',
            stderr: approvalErr.message || (err instanceof Error ? err.message : String(err)),
            timedOut: false,
            needsApproval: true,
            command: params.command,
            reason: approvalErr.reason,
          };
        }
        throw err;
      }
    }
  );

  ipcMain.handle('org:approveCommand', async (_event, params: { command: string; cwd: string }) => {
    if (
      !params ||
      typeof params.command !== 'string' ||
      typeof params.cwd !== 'string' ||
      params.command.length > 65536 ||
      params.cwd.length > 4096
    ) {
      throw new Error('Invalid arguments for org:approveCommand');
    }
    const effectiveRoot = await resolveEffectiveScope(params.cwd).catch((): null => null);
    if (!effectiveRoot) {
      throw new Error(`Cannot approve command outside authorized scope: ${params.cwd}`);
    }
    const check = await assertWithinScope(params.cwd, effectiveRoot);
    if (!check.allowed) {
      throw new Error(`Cannot approve command outside authorized scope: ${params.cwd}`);
    }
    const token = issueCommandApprovalToken(params.command, params.cwd);
    return { token, command: params.command, cwd: params.cwd, expiresInMs: 60000 };
  });

  ipcMain.handle('org:approveFileRead', async (_event, params: { targetFilePath: string }) => {
    if (
      !params ||
      typeof params.targetFilePath !== 'string' ||
      !params.targetFilePath.trim() ||
      params.targetFilePath.length > 4096
    ) {
      throw new Error('Invalid arguments for org:approveFileRead');
    }
    const effectiveRoot = await resolveEffectiveScope(params.targetFilePath)
      .catch(() => resolveEffectiveScope(path.dirname(params.targetFilePath)))
      .catch((): null => null);
    if (!effectiveRoot) {
      throw new Error(`Cannot approve file read outside authorized scope: ${params.targetFilePath}`);
    }
    const check = await assertWithinScope(params.targetFilePath, effectiveRoot, { isReadOnly: true });
    if (!check.allowed) {
      throw new Error(`Cannot approve file read outside authorized scope: ${params.targetFilePath}`);
    }
    const token = issueFileApprovalToken(params.targetFilePath);
    return { token, targetFilePath: params.targetFilePath, expiresInMs: 60000 };
  });

  ipcMain.handle('org:checkRiskyCommand', async (_event, params: { command: string }) => {
    if (!params || typeof params.command !== 'string') {
      return { isRisky: false };
    }
    return checkRiskyCommand(params.command);
  });

  ipcMain.handle(
    'org:getSessionMcpServer',
    async (
      _event,
      params?: {
        role?: OrgRole;
        deptId?: string;
        teamId?: string;
        projectId?: string;
        deptWorkspacePath?: string;
        approvalPolicy?: string;
        agentId?: string;
      }
    ) => {
      try {
        const scriptPath = getBuiltinMcpScriptPath(BUILTIN_ORG_SCRIPT);
        if (!existsSync(scriptPath)) {
          throw new Error(`Organization tool server is missing: ${scriptPath}. Rebuild the built-in MCP servers.`);
        }
        const project = params?.projectId
          ? (await orgStorageService.getProjects('organization')).find(
              (item) => item.id === params.projectId && (!params.deptId || item.departmentId === params.deptId)
            )
          : undefined;
        const projectFolder = project?.workspacePath || params?.deptWorkspacePath;
        const { port, token } = await startOrgBridgeServer();
        return {
          id: 'builtin-org',
          name: BUILTIN_ORG_MCP_NAME,
          transport: {
            type: 'stdio',
            command: 'node',
            args: [scriptPath],
            env: {
              AIONUI_ORG_BRIDGE_PORT: String(port),
              AIONUI_ORG_BRIDGE_TOKEN: token,
              AIONUI_ORG_ROLE: params?.role || 'ceo',
              ...(params?.agentId ? { AIONUI_ORG_AGENT_ID: params.agentId } : {}),
              ...(params?.deptId ? { AIONUI_ORG_DEPT_ID: params.deptId } : {}),
              ...(params?.teamId ? { AIONUI_ORG_TEAM_ID: params.teamId } : {}),
              ...(params?.projectId ? { AIONUI_ORG_PROJECT_ID: params.projectId } : {}),
              ...(params?.deptWorkspacePath ? { AIONUI_ORG_DEPT_WORKSPACE: params.deptWorkspacePath } : {}),
              ...(projectFolder ? { AIONUI_ORG_PROJECT_FOLDER: projectFolder } : {}),
              ...(params?.approvalPolicy ? { AIONUI_ORG_APPROVAL_POLICY: params.approvalPolicy } : {}),
            },
          },
        };
      } catch (err) {
        console.error('[OrgBridge] getSessionMcpServer failed:', err);
        throw err;
      }
    }
  );

  ipcMain.handle(
    'org:executeTool',
    async (
      _event,
      params: {
        tool: string;
        args: Record<string, unknown>;
        role?: OrgRole;
        deptId?: string;
        projectId?: string;
        deptWorkspacePath?: string;
      }
    ) => {
      try {
        return await handleOrgToolRequest(params);
      } catch (err) {
        return {
          success: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }
  );

  ipcMain.handle('org:createCheckpoint', async (_event, params: { projectId: string; projectFolder: string }) => {
    if (!params || typeof params.projectId !== 'string' || typeof params.projectFolder !== 'string') {
      throw new Error('Invalid arguments for org:createCheckpoint');
    }
    return createCheckpoint(params.projectFolder, params.projectId);
  });

  ipcMain.handle('org:undoCheckpoint', async (_event, params: { projectId: string; projectFolder: string }) => {
    if (!params || typeof params.projectId !== 'string' || typeof params.projectFolder !== 'string') {
      throw new Error('Invalid arguments for org:undoCheckpoint');
    }
    return undoCheckpoint(params.projectFolder, params.projectId);
  });

  ipcMain.handle('org:clearCheckpoints', async (_event, params: { projectId: string; projectFolder: string }) => {
    if (!params || typeof params.projectId !== 'string' || typeof params.projectFolder !== 'string') {
      throw new Error('Invalid arguments for org:clearCheckpoints');
    }
    const { clearCheckpoints } = await import('../services/org/orgCheckpoint');
    return clearCheckpoints(params.projectFolder, params.projectId);
  });

  ipcMain.handle('org:killCommand', async (_event, params: { commandId: string }) => {
    if (!params || typeof params.commandId !== 'string') {
      throw new Error('Invalid arguments for org:killCommand');
    }
    return killCommand(params.commandId);
  });

  ipcMain.handle('org:listRunningCommands', async (_event, params?: { projectId?: string }) => {
    return listRunningCommands(params?.projectId);
  });

  ipcMain.handle('org:getRunningCommand', async (_event, params: { commandId: string }) => {
    if (!params || typeof params.commandId !== 'string') {
      throw new Error('Invalid arguments for org:getRunningCommand');
    }
    return getRunningCommand(params.commandId);
  });

  ipcMain.handle(
    'org:mapAutoApprove',
    async (_event, params: { level: 'none' | 'read_only' | 'auto_edit' | 'full_auto' }) => {
      if (!params || typeof params.level !== 'string') {
        throw new Error('Invalid arguments for org:mapAutoApprove');
      }
      return mapAutoApproveToPolicy(params.level);
    }
  );

  ipcMain.handle('org:getDirectoryPath', async (): Promise<string> => {
    return getOrgDirectoryFilePath();
  });

  ipcMain.handle('org:readDirectory', async (): Promise<{ content: string; path: string } | null> => {
    return readOrgDirectory();
  });

  ipcMain.handle(
    'org:writeDirectory',
    async (_event, params: { content: string }): Promise<{ success: boolean; path?: string; error?: string }> => {
      if (!params || typeof params.content !== 'string') {
        return { success: false, error: 'org:writeDirectory requires a "content" string.' };
      }
      return writeOrgDirectory(params.content);
    }
  );

  // Remote Team Access management (Host PC only)
  ipcMain.handle('org:remote:listGrants', async () => listAccessGrants());

  ipcMain.handle('org:remote:createGrant', async (_event, params: CreateAccessGrantInput) => {
    if (!params || typeof params.name !== 'string') {
      throw new Error('Invalid arguments for org:remote:createGrant');
    }
    return createAccessGrant(params);
  });

  ipcMain.handle(
    'org:remote:updateGrant',
    async (_event, params: { grantId: string; patch: UpdateAccessGrantPatch }) => {
      if (!params || typeof params.grantId !== 'string' || !params.patch) {
        throw new Error('Invalid arguments for org:remote:updateGrant');
      }
      return updateAccessGrant(params.grantId, params.patch);
    }
  );

  ipcMain.handle('org:remote:revokeGrant', async (_event, params: { grantId: string }) => {
    if (!params || typeof params.grantId !== 'string') {
      throw new Error('Invalid arguments for org:remote:revokeGrant');
    }
    return revokeAccessGrant(params.grantId);
  });

  ipcMain.handle('org:remote:createPairingCode', async (_event, params: { grantId: string }) => {
    if (!params || typeof params.grantId !== 'string') {
      throw new Error('Invalid arguments for org:remote:createPairingCode');
    }
    return createPairingCode(params.grantId);
  });

  ipcMain.handle('org:remote:listDailyUsage', async () => listDailyUsageSummary());

  // CEO Folder Analysis (Main-process owned)
  ipcMain.handle(
    'org:analyzeDepartmentFolder',
    async (
      _event,
      params: { departmentId: string; options?: { depth?: number; maxEntries?: number } }
    ): Promise<CEOFolderAnalysisResult> => {
      if (!params || typeof params.departmentId !== 'string') {
        return {
          success: false,
          departmentId: '',
          departmentName: '',
          folderPath: '',
          proposals: [],
          error: 'Invalid departmentId',
        };
      }

      // We need to fetch the department from storage
      const { orgStorageService } = await import('../services/org/orgStorageService');
      const rawDepartments = await orgStorageService.getDepartments();
      const department = rawDepartments.find((d) => d.id === params.departmentId);

      if (!department) {
        return {
          success: false,
          departmentId: params.departmentId,
          departmentName: '',
          folderPath: '',
          proposals: [],
          error: 'Department not found',
        };
      }

      // Convert to the format expected by analyzeDepartmentFolder
      const deptForAnalysis = {
        id: department.id,
        name: department.name,
        workspacePath: department.workspacePath,
        headAgentId: department.headAgentId,
        parentDepartmentId: department.parentDepartmentId,
        description: department.description,
        icon: department.icon,
        color: department.color,
        orderIndex: department.orderIndex,
        status: department.status,
      };

      const result = await analyzeDepartmentFolder(deptForAnalysis, params.options);
      return result;
    }
  );

  // Team Permanence + Project Migration (Phase 6/8)
  ipcMain.handle('org:teamMigration:preview', async (_event, params: { projectId: string; teamId: string }) => {
    if (!params || typeof params.projectId !== 'string' || typeof params.teamId !== 'string') {
      throw new Error('Invalid arguments for org:teamMigration:preview');
    }
    const { OrgMigrationOrchestrator } = await import('../services/org/orgTeamPermanenceService');
    const orchestrator = new OrgMigrationOrchestrator();
    return orchestrator.previewMigration(params.projectId, params.teamId);
  });

  ipcMain.handle(
    'org:teamMigration:migrate',
    async (
      _event,
      params: {
        projectId: string;
        teamId: string;
        options?: {
          preserveFolder?: boolean;
          preserveChats?: boolean;
          preserveTasks?: boolean;
          preserveBackendLinks?: boolean;
          folderReview?: { useProjectFolder?: boolean; acceptExistingTeamRoot?: boolean };
        };
      }
    ) => {
      if (!params || typeof params.projectId !== 'string' || typeof params.teamId !== 'string') {
        throw new Error('Invalid arguments for org:teamMigration:migrate');
      }
      const { OrgMigrationOrchestrator } = await import('../services/org/orgTeamPermanenceService');
      const orchestrator = new OrgMigrationOrchestrator();
      return orchestrator.migrateProjectToTeam(params.projectId, params.teamId, params.options ?? {});
    }
  );

  ipcMain.handle('org:teamMigration:verify', async (_event, params: { migrationId: string }) => {
    if (!params || typeof params.migrationId !== 'string') {
      throw new Error('Invalid arguments for org:teamMigration:verify');
    }
    const { OrgMigrationOrchestrator } = await import('../services/org/orgTeamPermanenceService');
    const orchestrator = new OrgMigrationOrchestrator();
    return orchestrator.verifyMigration(params.migrationId);
  });

  ipcMain.handle('org:teamMigration:list', async () => {
    const { OrgMigrationOrchestrator } = await import('../services/org/orgTeamPermanenceService');
    const orchestrator = new OrgMigrationOrchestrator();
    return orchestrator.getAllMigrationStatuses();
  });

  // Delegate execution + storage + event broadcast to sub-bridges.
  registerOrgExecutionBridge();
}
