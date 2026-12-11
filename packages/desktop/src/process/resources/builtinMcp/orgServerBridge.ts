/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Authenticated HTTP forwarding from the builtin Organization MCP server to
 * the main-process bridge, with one discovery-based retry for stale
 * persisted bridge coordinates.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getDataPath } from '@process/utils';
import { execLocalOrgTool } from './orgServerLocalTools';
import { resolveDbPath } from './orgServerShared';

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

export async function callBridgeTool(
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
  const teamId = process.env.AIONUI_ORG_TEAM_ID;
  const runId = process.env.AIONUI_ORG_RUN_ID;
  const depth = process.env.AIONUI_ORG_DEPTH ? Number(process.env.AIONUI_ORG_DEPTH) : undefined;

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
    teamId,
    projectId,
    deptWorkspacePath,
    projectFolder,
    approvalPolicy,
    runId,
    depth,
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

export function formatToolResponse(response: { success: boolean; result?: unknown; error?: string }) {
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
