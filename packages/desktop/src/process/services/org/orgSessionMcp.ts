/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Builds the per-session Organization MCP server definition attached to
 * AionCore conversations. Extracted from the `org:getSessionMcpServer` IPC
 * handler so both the renderer (legacy conversation creation) and the
 * main-process execution service use one implementation.
 */

import { existsSync } from 'fs';
import { BUILTIN_ORG_MCP_NAME, BUILTIN_ORG_SCRIPT } from '../../resources/builtinMcp/constants';
import { startOrgBridgeServer, type OrgRole } from '../../resources/builtinMcp/orgBridgeServer';
import { getBuiltinMcpScriptPath } from '../../utils/initStorage';
import { orgStorageService } from './orgStorageService';

export type OrgSessionMcpServer = {
  id: string;
  name: string;
  transport: {
    type: 'stdio';
    command: string;
    args: string[];
    env: Record<string, string>;
  };
};

export type BuildOrgSessionMcpParams = {
  role?: OrgRole;
  agentId?: string;
  deptId?: string;
  teamId?: string;
  projectId?: string;
  deptWorkspacePath?: string;
  approvalPolicy?: string;
  /** Durable main-process run id; bridge-side runaway counters key off it. */
  runId?: string;
  /** Delegation depth of the owning run (nested assign_task increments it). */
  depth?: number;
};

export async function buildOrgSessionMcpServer(
  params: BuildOrgSessionMcpParams = {}
): Promise<OrgSessionMcpServer> {
  const scriptPath = getBuiltinMcpScriptPath(BUILTIN_ORG_SCRIPT);
  if (!existsSync(scriptPath)) {
    throw new Error(`Organization tool server is missing: ${scriptPath}. Rebuild the built-in MCP servers.`);
  }
  const project = params.projectId
    ? (await orgStorageService.getProjects('organization')).find(
        (item) => item.id === params.projectId && (!params.deptId || item.departmentId === params.deptId)
      )
    : undefined;
  const projectFolder = project?.workspacePath || params.deptWorkspacePath;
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
        AIONUI_ORG_ROLE: params.role || 'ceo',
        ...(params.agentId ? { AIONUI_ORG_AGENT_ID: params.agentId } : {}),
        ...(params.deptId ? { AIONUI_ORG_DEPT_ID: params.deptId } : {}),
        ...(params.teamId ? { AIONUI_ORG_TEAM_ID: params.teamId } : {}),
        ...(params.projectId ? { AIONUI_ORG_PROJECT_ID: params.projectId } : {}),
        ...(params.deptWorkspacePath ? { AIONUI_ORG_DEPT_WORKSPACE: params.deptWorkspacePath } : {}),
        ...(projectFolder ? { AIONUI_ORG_PROJECT_FOLDER: projectFolder } : {}),
        ...(params.approvalPolicy ? { AIONUI_ORG_APPROVAL_POLICY: params.approvalPolicy } : {}),
        ...(params.runId ? { AIONUI_ORG_RUN_ID: params.runId } : {}),
        ...(params.depth !== undefined ? { AIONUI_ORG_DEPTH: String(params.depth) } : {}),
      },
    },
  };
}
