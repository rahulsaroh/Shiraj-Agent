/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDepartmentShell } from '@/renderer/pages/organization/utils/orgCoherence';
import { resolveOrgChatTarget } from '@/renderer/pages/organization/utils/openOrgChat';
import { buildAgentSystemContext, runAgentTurn } from '@/renderer/pages/organization/utils/agentTurn';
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

  it('injects department workspace and departmentId into the main-process systemPrompt in runAgentTurn', async () => {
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

    const runSpy = vi.spyOn(ipcBridge.org, 'runDirective').mockResolvedValue({
      runId: 'run-dh-1',
      directiveId: 'key-dh-1',
      success: true,
      summary: 'Done',
      logs: [],
    } as never);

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

    expect(runSpy).toHaveBeenCalledTimes(1);
    expect(runSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        targetType: 'department_head',
        targetId: dept.departmentCeoAgent.id,
        departmentId: dept.id,
        directive: expect.stringContaining('Search all projects under this folder and add them'),
      })
    );
    const sentSystemPrompt = ((runSpy.mock.calls[0]?.[0] ?? {}) as { systemPrompt?: string }).systemPrompt ?? '';
    expect(sentSystemPrompt).toContain(`Department ID: "${dept.id}"`);
    expect(sentSystemPrompt).toContain('scan_folder({ path: "/company/master/data", depth: 3 })');
    expect(sentSystemPrompt).toContain('create_project');
  });
});
