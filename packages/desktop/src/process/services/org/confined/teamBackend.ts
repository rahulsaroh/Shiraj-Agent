import { dirname, join, resolve } from 'node:path';
import { resolveBinaryPath } from '@process/backend/binaryResolver';
import { getGatewayService } from '@process/services/gateway';
import { getBuiltinMcpScriptPath } from '@process/utils/initStorage';
import { BUILTIN_ORG_SCRIPT } from '@process/resources/builtinMcp/constants';
import { handleOrgToolRequest } from '@process/resources/builtinMcp/orgBridgeServer';
import { backendEnforcesFolderBoundary, orgFolderBoundaryService } from '../orgFolderBoundaryService';
import type { ToolScope } from './runBridge';
import { assertVerification, CONFINED_BACKEND_ID } from './verification';
import { withRunBackend } from './launchRun';

/** Resolve the authoritative root again immediately before the native launch. */
export async function withTeamBackend<T>(
  scope: ToolScope & { teamId: string; runId: string },
  workspace: string,
  work: () => Promise<T>
): Promise<T> {
  const { teamId, runId } = scope;
  const authorized = await orgFolderBoundaryService.getBoundary(teamId);
  if (!authorized) throw new Error('Missing persisted team folder');
  if (!backendEnforcesFolderBoundary(CONFINED_BACKEND_ID)) {
    assertVerification(teamId, runId, authorized.rootPath);
  }
  const gateway = getGatewayService();
  const modelPort = await gateway.start();
  const store = gateway.getStore();
  const models = new Set<string>();
  for (const combo of store.getCombos()) {
    models.add(combo.name);
    models.add(combo.id);
  }
  for (const account of store.getAccounts().filter((item) => item.enabled)) {
    for (const model of account.models) {
      models.add(model);
      models.add(account.name + ':' + model);
    }
  }
  const exe = process.env.AIONUI_CONFINED_BACKEND_BIN?.trim() || resolveBinaryPath();
  const boundary = await orgFolderBoundaryService.getBoundary(teamId);
  if (!boundary?.allowSubfolders || !(await orgFolderBoundaryService.validatePath(teamId, workspace)).valid)
    throw new Error('A persisted recursive team boundary is required');
  const team = boundary.rootPath;
  return withRunBackend(
    {
      exe,
      resources: process.env.AIONUI_BUNDLED_MANAGED_RESOURCES || join(dirname(exe), 'managed-resources'),
      script:
        import.meta.env.MODE === 'test'
          ? resolve('out/main/builtin-mcp-org.js')
          : getBuiltinMcpScriptPath(BUILTIN_ORG_SCRIPT),
      models: [...models],
      modelPort,
      team,
      teamId,
      runId,
      scope: { ...scope, projectFolder: workspace, deptWorkspacePath: workspace },
      execute: async (request) => {
        const current = await orgFolderBoundaryService.getBoundary(teamId);
        if (!current?.allowSubfolders || current.rootPath !== team) throw new Error('Team boundary changed');
        return handleOrgToolRequest(request);
      },
    },
    async () => {
      const live = await orgFolderBoundaryService.getBoundary(teamId);
      if (!live?.allowSubfolders || live.rootPath !== team) throw new Error('Team boundary changed during launch');
      if (!backendEnforcesFolderBoundary(CONFINED_BACKEND_ID)) {
        assertVerification(teamId, runId, team);
      }
      return work();
    }
  );
}
