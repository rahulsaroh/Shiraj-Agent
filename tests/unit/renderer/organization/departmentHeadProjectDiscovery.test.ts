/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDepartmentShell } from '@/renderer/pages/organization/utils/orgCoherence';
import { resolveOrgChatTarget } from '@/renderer/pages/organization/utils/openOrgChat';
import { buildAgentSystemContext, runAgentTurn } from '@/renderer/pages/organization/utils/agentTurn';
import { OrgDelegationEngine } from '@/renderer/pages/organization/utils/orgDelegationEngine';
import { ipcBridge } from '@/common';
import type { OrgHierarchy } from '@/types/organization';

const t = (_key: string, opts?: Record<string, unknown>) => (opts?.defaultValue as string) || _key;

describe('Department Head default setup and project discovery flow', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('creates a default department head with project-discovery instructions and resolves chat in department folder', () => {
    const dept = createDepartmentShell('Mobile Apps');
    dept.workspacePath = '/company/master/mobile-apps';
    dept.departmentCeoAgent.workspacePath = '/company/master/mobile-apps';

    expect(dept.departmentCeoAgent.role).toBe('department_head');
    expect(dept.departmentCeoAgent.canonicalAgentId).toBe('');
    expect(dept.departmentCeoAgent.name).toBe('Mobile Apps Head');
    expect(dept.departmentCeoAgent.systemPrompt).toContain('scan_folder');
    expect(dept.departmentCeoAgent.systemPrompt).toContain('create_project');
    expect(dept.departmentCeoAgent.systemPrompt).toContain(dept.id);

    const hierarchy: OrgHierarchy = {
      rootCeo: {
        id: 'root-ceo',
        name: 'Global HQ',
        parentId: null,
        status: 'idle',
        lastActiveAt: 1,
        workspacePath: '/company/master',
        ceoAgent: {
          id: 'agent-root-ceo',
          canonicalAgentId: 'canonical-root-ceo',
          name: 'CEO',
          role: 'ceo',
          assignedTeamIds: [],
          status: 'idle',
          lastActiveAt: 1,
        },
      },
      departments: [dept],
      lastUpdated: 1,
    };

    const resolved = resolveOrgChatTarget(
      { type: 'department_head', id: dept.id },
      hierarchy,
      [],
      [],
      'organization',
      t
    );

    expect('error' in resolved).toBe(false);
    if ('error' in resolved) throw new Error(resolved.error);
    expect(resolved.agent.id).toBe(dept.departmentCeoAgent.id);
    expect(resolved.workspacePath).toBe('/company/master/mobile-apps');
    expect(resolved.conversation.departmentId).toBe(dept.id);
    expect(resolved.conversation.targetRole).toBe('department_head');

    const ctx = buildAgentSystemContext({
      agent: resolved.agent,
      workspacePath: resolved.workspacePath,
      departmentName: dept.name,
      departmentId: dept.id,
      roleLabel: resolved.agent.title,
    });
    expect(ctx).toContain('scan_folder({ path: "/company/master/mobile-apps", depth: 3 })');
    expect(ctx).toContain(`departmentId: "${dept.id}"`);
    expect(ctx).toContain('create_project');
  });

  it('attaches department_head aionui-org MCP server on primary run and on stale-session retry', async () => {
    const dept = createDepartmentShell('Mobile Apps');
    dept.workspacePath = '/company/master/mobile-apps';
    dept.departmentCeoAgent.workspacePath = '/company/master/mobile-apps';

    const hierarchy: OrgHierarchy = {
      rootCeo: {
        id: 'root-ceo',
        name: 'Global HQ',
        parentId: null,
        status: 'idle',
        lastActiveAt: 1,
        workspacePath: '/company/master',
        ceoAgent: {
          id: 'agent-root-ceo',
          canonicalAgentId: 'canonical-root-ceo',
          name: 'CEO',
          role: 'ceo',
          assignedTeamIds: [],
          status: 'idle',
          lastActiveAt: 1,
        },
      },
      departments: [dept],
      lastUpdated: 1,
    };

    vi.spyOn(ipcBridge.org, 'assertWithinScope').mockImplementation(async (targetPath: string) => ({
      allowed: true,
      resolved: targetPath,
    }));
    vi.spyOn(ipcBridge.assistants.list, 'invoke').mockResolvedValue([
      { id: 'bare:632f31d2', name: 'Aion', enabled: true, agent: { type: 'aionrs' } } as any,
    ]);
    vi.spyOn(ipcBridge.mode.listProviders, 'invoke').mockResolvedValue([
      { id: 'p1', enabled: true, models: ['gemini-2.5-pro'] } as any,
    ]);

    const mcpSpy = vi.spyOn(ipcBridge.org, 'getSessionMcpServer').mockResolvedValue({
      id: 'builtin-org',
      name: 'aionui-org',
      transport: { type: 'stdio', command: 'node', args: ['org.js'], env: {} },
    } as any);

    const createConvSpy = vi.spyOn(ipcBridge.conversation.create, 'invoke').mockResolvedValue({
      id: 'fresh-backend-conv',
    } as any);

    const sendMsgSpy = vi
      .spyOn(ipcBridge.conversation.sendMessage, 'invoke')
      .mockRejectedValueOnce(new Error('Stale session'))
      .mockResolvedValueOnce({} as any);

    const streamListeners: Array<(msg: any) => void> = [];
    vi.spyOn(ipcBridge.conversation.responseStream, 'on').mockImplementation((cb: (msg: any) => void) => {
      streamListeners.push(cb);
      return () => {};
    });

    const engine = new OrgDelegationEngine(hierarchy, undefined, undefined, undefined, { simulationMode: false });
    const promise = engine.executeDirectMessage(
      dept.departmentCeoAgent,
      'Search for all projects under this department folder and add them automatically',
      dept.workspacePath,
      true,
      undefined,
      'stale-backend-conv'
    );

    await vi.waitFor(() => {
      expect(sendMsgSpy).toHaveBeenCalledTimes(2);
    });

    for (const listener of streamListeners) {
      listener({
        conversation_id: 'fresh-backend-conv',
        type: 'content',
        data: 'Added 2 projects.',
      });
      listener({
        conversation_id: 'fresh-backend-conv',
        type: 'finish',
        status: 'finish',
      });
    }

    const result = await promise;
    expect(result).toContain('Added 2 projects.');
    expect(mcpSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        role: 'department_head',
        deptId: dept.id,
        deptWorkspacePath: '/company/master/mobile-apps',
      })
    );
    expect(createConvSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        extra: expect.objectContaining({
          selected_session_mcp_servers: [expect.objectContaining({ id: 'builtin-org' })],
        }),
      })
    );
  });

  it('treats a legacy generated head ID as a placeholder, not a missing linked assistant', async () => {
    const dept = createDepartmentShell('Apps');
    dept.departmentCeoAgent.canonicalAgentId = `canonical-head-${dept.id}`;
    dept.departmentCeoAgent.model = { providerId: 'p1', modelId: 'test-model' };
    const hierarchy: OrgHierarchy = {
      rootCeo: {
        id: 'root-ceo',
        name: 'HQ',
        parentId: null,
        status: 'idle',
        lastActiveAt: 1,
        ceoAgent: { id: 'ceo', name: 'CEO', role: 'ceo', assignedTeamIds: [], status: 'idle', lastActiveAt: 1 },
      },
      departments: [dept],
      lastUpdated: 1,
    };
    vi.spyOn(ipcBridge.assistants.list, 'invoke').mockResolvedValue([]);
    vi.spyOn(ipcBridge.mode.listProviders, 'invoke').mockResolvedValue([
      { id: 'p1', enabled: true, models: ['test-model'] } as any,
    ]);
    vi.spyOn(ipcBridge.org, 'getSessionMcpServer').mockResolvedValue(null as any);
    vi.spyOn(ipcBridge.org, 'onLiveStep').mockReturnValue(() => {});
    vi.spyOn(ipcBridge.conversation.create, 'invoke').mockResolvedValue({ id: 'conv-legacy' } as any);
    vi.spyOn(ipcBridge.conversation.sendMessage, 'invoke').mockResolvedValue({} as any);
    vi.spyOn(ipcBridge.database.getConversationMessages, 'invoke').mockResolvedValue({ items: [], total: 0 } as any);
    let handler: ((message: any) => void) | undefined;
    vi.spyOn(ipcBridge.conversation.responseStream, 'on').mockImplementation((cb) => {
      handler = cb;
      return () => {};
    });
    const engine = new OrgDelegationEngine(hierarchy, undefined, undefined, undefined, { simulationMode: false });
    const result = engine.runOrgAgentStep({
      agent: dept.departmentCeoAgent,
      userDirective: 'hello',
      workspacePath: '',
      onStreamUpdate: vi.fn(),
    });
    await vi.waitFor(() => expect(handler).toBeDefined());
    handler!({ conversation_id: 'conv-legacy', type: 'finish' });
    expect(await result).not.toContain('Linked assistant');
  });

  it('injects department workspace and departmentId into systemPrompt in runAgentTurn', async () => {
    const dept = createDepartmentShell('Data');
    dept.workspacePath = '/company/master/data';
    dept.departmentCeoAgent.workspacePath = '/company/master/data';
    dept.departmentCeoAgent.systemPrompt = undefined;

    const hierarchy: OrgHierarchy = {
      rootCeo: {
        id: 'root-ceo',
        name: 'Global HQ',
        parentId: null,
        status: 'idle',
        lastActiveAt: 1,
        workspacePath: '/company/master',
        ceoAgent: {
          id: 'agent-root-ceo',
          canonicalAgentId: 'canonical-root-ceo',
          name: 'CEO',
          role: 'ceo',
          assignedTeamIds: [],
          status: 'idle',
          lastActiveAt: 1,
        },
      },
      departments: [dept],
      lastUpdated: 1,
    };

    const execSpy = vi.spyOn(OrgDelegationEngine.prototype, 'executeDirectMessage').mockResolvedValue('Done');

    const { events } = runAgentTurn({
      hierarchy,
      projects: [],
      threadId: 'thread-dept-1',
      target: { type: 'department_head', id: dept.id },
      userText: 'Search all projects under this folder and add them',
      agent: dept.departmentCeoAgent,
      workspacePath: '/company/master/data',
      systemContext: '',
      conversation: null,
    });

    for await (const _ev of events) {
      // drain
    }

    expect(execSpy).toHaveBeenCalledWith(
      dept.departmentCeoAgent,
      expect.stringContaining('Search all projects under this folder and add them'),
      '/company/master/data',
      true,
      expect.stringContaining(`Department ID: "${dept.id}"`),
      undefined,
      undefined,
      undefined
    );
    expect(execSpy.mock.calls[0]?.[4]).toContain('scan_folder({ path: "/company/master/data", depth: 3 })');
    expect(execSpy.mock.calls[0]?.[4]).toContain('create_project');
  });
});
