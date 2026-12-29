/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createOrgMcpServer } from '@/process/resources/builtinMcp/orgServer';
import {
  startOrgBridgeServer,
  stopOrgBridgeServer,
  setOrgToolExecutor,
} from '@/process/resources/builtinMcp/orgBridgeServer';
import { setMasterRootForTesting, resetMasterRoot } from '@/process/services/org/orgScope';

async function connectClientToOrgServer(role: string) {
  const server = createOrgMcpServer(role);
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return { server, client };
}

describe('orgServer MCP tool registration & create_team', () => {
  const originalEnv = { ...process.env };
  let tempDir: string;

  beforeEach(() => {
    process.env = { ...originalEnv };
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'org-server-test-'));
    setMasterRootForTesting(tempDir);
  });

  afterEach(async () => {
    process.env = originalEnv;
    setOrgToolExecutor(null);
    await stopOrgBridgeServer();
    resetMasterRoot();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('exposes create_team, attach_github_knowledge, import_github_skills, list_assistants, and create_assistant for department_head role', async () => {
    const { client, server } = await connectClientToOrgServer('department_head');
    try {
      const { tools } = await client.listTools();
      const names = new Set(tools.map((t) => t.name));
      expect(names.has('create_team')).toBe(true);
      expect(names.has('attach_github_knowledge')).toBe(true);
      expect(names.has('import_github_skills')).toBe(true);
      expect(names.has('list_assistants')).toBe(true);
      expect(names.has('create_assistant')).toBe(true);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('exposes create_team and direct file tools for ceo role', async () => {
    const teamLead = await connectClientToOrgServer('team_lead');
    const ceo = await connectClientToOrgServer('ceo');
    try {
      const [tlTools, ceoTools] = await Promise.all([teamLead.client.listTools(), ceo.client.listTools()]);
      expect(tlTools.tools.some((t) => t.name === 'create_team')).toBe(true);
      expect(ceoTools.tools.some((t) => t.name === 'create_team')).toBe(true);
      expect(ceoTools.tools.some((t) => t.name === 'list_dir')).toBe(true);
      expect(ceoTools.tools.some((t) => t.name === 'read_file')).toBe(true);
      expect(ceoTools.tools.some((t) => t.name === 'write_file')).toBe(true);
    } finally {
      await Promise.all([teamLead.client.close(), teamLead.server.close(), ceo.client.close(), ceo.server.close()]);
    }
  });

  it('keeps team-bound sessions file-only by omitting run_shell', async () => {
    process.env.AIONUI_ORG_TEAM_ID = 'team-1';
    const { client, server } = await connectClientToOrgServer('team_lead');
    try {
      const { tools } = await client.listTools();
      const names = new Set(tools.map((tool) => tool.name));
      expect(names.has('write_file')).toBe(true);
      expect(names.has('read_file')).toBe(true);
      expect(names.has('run_shell')).toBe(false);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('does not expose create_team for project_head role', async () => {
    const { client, server } = await connectClientToOrgServer('project_head');
    try {
      const { tools } = await client.listTools();
      expect(tools.some((t) => t.name === 'create_team')).toBe(false);
      expect(tools.some((t) => t.name === 'assign_parallel_tasks')).toBe(true);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('forwards create_team calls to the org bridge and returns the created team', async () => {
    const { port, token } = await startOrgBridgeServer();
    process.env.AIONUI_ORG_BRIDGE_PORT = String(port);
    process.env.AIONUI_ORG_BRIDGE_TOKEN = token;
    process.env.AIONUI_ORG_ROLE = 'department_head';
    process.env.AIONUI_ORG_DEPT_ID = 'dept-1';

    setOrgToolExecutor(async (tool, args, meta) => {
      return {
        tool,
        id: 'team-123',
        name: args.name,
        departmentId: args.departmentId,
        callerRole: meta.role,
      };
    });

    const { client, server } = await connectClientToOrgServer('department_head');
    try {
      const result = await client.callTool({
        name: 'create_team',
        arguments: { departmentId: 'dept-1', name: 'REA Reverse Engineering' },
      });

      expect(result.isError).toBeFalsy();
      const text = (result.content as Array<{ type: string; text: string }>)[0]?.text;
      expect(JSON.parse(text)).toMatchObject({
        id: 'team-123',
        name: 'REA Reverse Engineering',
        departmentId: 'dept-1',
        callerRole: 'department_head',
      });
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('returns an error response when bridge execution fails for create_team', async () => {
    const { port, token } = await startOrgBridgeServer();
    process.env.AIONUI_ORG_BRIDGE_PORT = String(port);
    process.env.AIONUI_ORG_BRIDGE_TOKEN = token;
    process.env.AIONUI_ORG_ROLE = 'department_head';

    setOrgToolExecutor(async () => {
      throw new Error('Parent department "missing-dept" not found.');
    });

    const { client, server } = await connectClientToOrgServer('department_head');
    try {
      const result = await client.callTool({
        name: 'create_team',
        arguments: { departmentId: 'missing-dept', name: 'REA Reverse Engineering' },
      });

      expect(result.isError).toBe(true);
      const text = (result.content as Array<{ type: string; text: string }>)[0]?.text;
      expect(text).toContain('Parent department "missing-dept" not found.');
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('recovers from stale AIONUI_ORG_BRIDGE_PORT/TOKEN env vars via discovery file for run_shell', async () => {
    process.env.AIONUI_ORG_BRIDGE_DISCOVERY_FILE = path.join(tempDir, 'org-bridge.json');
    const { port, token } = await startOrgBridgeServer();

    // Simulate a persisted conversation carrying an old port and token from a prior app session
    process.env.AIONUI_ORG_BRIDGE_PORT = '1';
    process.env.AIONUI_ORG_BRIDGE_TOKEN = 'stale-token-from-previous-session';
    process.env.AIONUI_ORG_ROLE = 'project_head';
    process.env.AIONUI_ORG_PROJECT_ID = 'proj-1';
    process.env.AIONUI_ORG_PROJECT_FOLDER = tempDir;
    process.env.AIONUI_ORG_APPROVAL_POLICY = 'full_auto';

    const { client, server } = await connectClientToOrgServer('project_head');
    try {
      const result = await client.callTool({
        name: 'run_shell',
        arguments: { command: 'node -e "console.log(\'bridge-recovered\')"' },
      });

      expect(result.isError).toBeFalsy();
      const text = (result.content as Array<{ type: string; text: string }>)[0]?.text;
      const parsed = JSON.parse(text);
      expect(parsed.stdout).toContain('bridge-recovered');
      expect(parsed.exitCode).toBe(0);
      expect(process.env.AIONUI_ORG_BRIDGE_PORT).toBe(String(port));
      expect(process.env.AIONUI_ORG_BRIDGE_TOKEN).toBe(token);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('exposes delete_project to ceo and department_head, and delete_department only to ceo', async () => {
    const [ceo, deptHead, teamLead, projHead] = await Promise.all([
      connectClientToOrgServer('ceo'),
      connectClientToOrgServer('department_head'),
      connectClientToOrgServer('team_lead'),
      connectClientToOrgServer('project_head'),
    ]);
    try {
      const [ceoTools, dhTools, tlTools, phTools] = await Promise.all([
        ceo.client.listTools(),
        deptHead.client.listTools(),
        teamLead.client.listTools(),
        projHead.client.listTools(),
      ]);
      const ceoNames = new Set(ceoTools.tools.map((t) => t.name));
      const dhNames = new Set(dhTools.tools.map((t) => t.name));
      const tlNames = new Set(tlTools.tools.map((t) => t.name));
      const phNames = new Set(phTools.tools.map((t) => t.name));

      expect(ceoNames.has('delete_project')).toBe(true);
      expect(ceoNames.has('delete_department')).toBe(true);

      expect(dhNames.has('delete_project')).toBe(true);
      expect(dhNames.has('delete_department')).toBe(false);

      expect(tlNames.has('delete_project')).toBe(false);
      expect(tlNames.has('delete_department')).toBe(false);

      expect(phNames.has('delete_project')).toBe(false);
      expect(phNames.has('delete_department')).toBe(false);
    } finally {
      await Promise.all([
        ceo.client.close(),
        ceo.server.close(),
        deptHead.client.close(),
        deptHead.server.close(),
        teamLead.client.close(),
        teamLead.server.close(),
        projHead.client.close(),
        projHead.server.close(),
      ]);
    }
  });
});
