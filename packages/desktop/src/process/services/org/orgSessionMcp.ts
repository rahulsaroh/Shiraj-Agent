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
import { confinedRun } from './confined/pipeClient';
import { BUILTIN_ORG_MCP_NAME, BUILTIN_ORG_SCRIPT } from '../../resources/builtinMcp/constants';
import {
  assertOrgBridgePipeReachable,
  getConfiguredOrgBridgePipe,
  startOrgBridgeServer,
  type OrgRole,
} from '../../resources/builtinMcp/orgBridgeServer';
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
  /** Immutable worker identity; only bounded worker spawns set it. */
  workerProfile?: 'coordinator' | 'worker';
};

export async function buildOrgSessionMcpServer(params: BuildOrgSessionMcpParams = {}): Promise<OrgSessionMcpServer> {
  const active = confinedRun.getStore();
  if (active && (active.teamId !== params.teamId || active.runId !== params.runId))
    throw new Error('Mismatched team session');
  const scriptPath = active?.script ?? getBuiltinMcpScriptPath(BUILTIN_ORG_SCRIPT);
  if (!existsSync(scriptPath)) {
    throw new Error(`Organization tool server is missing: ${scriptPath}. Rebuild the built-in MCP servers.`);
  }
  const project = params.projectId
    ? (await orgStorageService.getProjects('organization')).find(
        (item) => item.id === params.projectId && (!params.deptId || item.departmentId === params.deptId)
      )
    : undefined;
  const projectFolder = project?.workspacePath || params.deptWorkspacePath;
  const { port, token } = active ? { port: undefined, token: active.token } : await startOrgBridgeServer();
  const bridgePipe = active?.orgPipe ?? getConfiguredOrgBridgePipe();
  if (bridgePipe && !active) {
    // Refuse to start the session rather than hand a confined child a channel
    // that is not there: it has no loopback fallback to degrade to.
    await assertOrgBridgePipeReachable(bridgePipe);
  }
  return {
    id: 'builtin-org',
    name: BUILTIN_ORG_MCP_NAME,
    transport: {
      type: 'stdio',
      command: active?.node ?? 'node',
      args: active ? ['--preserve-symlinks-main', '--env-file=' + scriptPath + '.env', scriptPath] : [scriptPath],
      env: {
        // The port is withheld whenever a pipe is configured, so the child cannot
        // dial loopback even by accident.
        ...(bridgePipe ? { AIONUI_ORG_BRIDGE_PIPE: bridgePipe } : { AIONUI_ORG_BRIDGE_PORT: String(port) }),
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
        ...(params.workerProfile ? { AIONUI_ORG_WORKER_PROFILE: params.workerProfile } : {}),
      },
    },
  };
}
