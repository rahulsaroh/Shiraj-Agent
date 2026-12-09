/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

// Simulation-mode delegation routing tests. The renderer engine pulls a heavy
// import graph (store, knowledge components, i18n, ipcBridge); we mock those
// boundaries so the pure routing logic runs in the Node test environment.
import { describe, it, expect, vi, beforeEach } from 'vitest';

// --- Boundary mocks (must be hoisted above the engine import) ---------------
vi.mock('@/common', () => ({
  ipcBridge: {
    org: {
      getMasterRoot: vi.fn().mockResolvedValue(''),
      assertWithinScope: vi.fn().mockResolvedValue({ allowed: true, resolved: '' }),
      getSessionMcpServer: vi.fn().mockResolvedValue(null),
      saveData: vi.fn().mockResolvedValue(true),
      loadData: vi.fn().mockResolvedValue(null),
    },
    conversation: {
      create: vi.fn().mockResolvedValue({ id: 'conv-mock' }),
      sendMessage: vi.fn().mockResolvedValue(undefined),
      responseStream: { on: vi.fn() },
    },
    cron: {
      onJobExecuted: { on: vi.fn() },
      updateJob: { invoke: vi.fn().mockResolvedValue(undefined) },
      runNow: { invoke: vi.fn().mockResolvedValue(undefined) },
    },
  },
}));

vi.mock('@/common/adapter/ipcBridge', () => ({
  knowledgeRepo: {},
  memberHandbook: {
    create: vi.fn().mockResolvedValue(undefined),
    delete: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock('@/common/chat/chatLib', () => ({
  composeMessage: vi.fn(),
  transformMessage: vi.fn(),
}));

vi.mock('@/common/chat/slash/antigravityCommands', () => ({
  enforceTaskBreakdownPrompt: vi.fn((s: string) => s),
}));

vi.mock('@/renderer/components/knowledge', () => ({
  loadKnowledgeRepoMaps: vi.fn().mockResolvedValue({}),
  resolveEntityKnowledgeInstructions: vi.fn().mockReturnValue(''),
}));

vi.mock('i18next', () => ({
  default: {
    t: (key: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? key,
  },
}));

vi.mock('@/renderer/pages/organization/store/useOrgStore', () => ({
  getOrgStoreSnapshot: () => ({ autoApprovePermissions: 'off' }),
  setOrgNodeStatus: vi.fn(),
}));

vi.mock('@/renderer/pages/organization/store/orgTeamKnowledge', () => ({
  buildOrgTeamKnowledge: vi.fn().mockReturnValue(''),
}));

vi.mock('@/renderer/pages/organization/utils/rootCeoAgent', () => ({
  getCeoToolSystemPrompt: vi.fn().mockReturnValue('CEO prompt'),
}));

// --- Test subject -----------------------------------------------------------
import { OrgDelegationEngine } from '@/renderer/pages/organization/utils/orgDelegationEngine';
import type { OrgHierarchy, OrgDepartmentNode, OrgTeamNode, OrgAgentMember } from '@/types/organization';
import { MAX_DELEGATION_DEPTH } from '@/types/organization';

const now = 1_700_000_000_000;

function member(id: string, name: string, role: string): OrgAgentMember {
  return {
    id,
    canonicalAgentId: `canonical-${id}`,
    name,
    role,
    title: name,
    assignedTeamIds: [],
    lastActiveAt: now,
    status: 'idle',
  };
}

function team(id: string, name: string, departmentId: string): OrgTeamNode {
  return {
    id,
    departmentId,
    parentTeamId: null,
    name,
    teamLeadAgent: member(`lead-${id}`, `${name} Lead`, 'team_lead'),
    specialistMembers: [member(`spec-${id}`, `${name} Specialist`, 'specialist')],
    lastActiveAt: now,
    status: 'idle',
  };
}

function department(id: string, name: string, teams: OrgTeamNode[]): OrgDepartmentNode {
  return {
    id,
    name,
    parentDepartmentId: 'root-ceo',
    departmentCeoAgent: member(`head-${id}`, `${name} Head`, 'department_head'),
    teams,
    linkedProjects: [],
    lastActiveAt: now,
    status: 'idle',
  };
}

function hierarchy(): OrgHierarchy {
  const eng = department('dept-eng', 'Engineering', [team('team-app', 'App Development', 'dept-eng')]);
  const media = department('dept-media', 'Media', [team('team-video', 'Video Production', 'dept-media')]);
  return {
    rootCeo: {
      id: 'root-ceo',
      name: 'Root',
      parentId: null,
      ceoAgent: member('root-ceo-agent', 'Root CEO', 'ceo'),
      lastActiveAt: now,
      status: 'idle',
    },
    departments: [eng, media],
    lastUpdated: now,
  };
}

describe('OrgDelegationEngine (simulation routing)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('exports MAX_DELEGATION_DEPTH = 6', () => {
    expect(MAX_DELEGATION_DEPTH).toBe(6);
  });

  it('routes an explicit department target and involves its team', async () => {
    const engine = new OrgDelegationEngine(hierarchy(), undefined, undefined, undefined, { simulationMode: true });
    const result = await engine.executeDirective('Add a splash screen', 'dept-eng', 'team-app', undefined, false);

    expect(result.involvedDepartmentIds).toContain('dept-eng');
    expect(result.logs.length).toBeGreaterThan(0);
    // First hop is always User -> Root CEO.
    expect(result.logs[0].toRole).toBe('Root CEO');
  });

  it('refuses to delegate to a department in error status', async () => {
    const h = hierarchy();
    h.departments[0].status = 'error';
    const engine = new OrgDelegationEngine(h, undefined, undefined, undefined, { simulationMode: true });
    const result = await engine.executeDirective('Do work', 'dept-eng', undefined, undefined, false);

    expect(result.success).toBe(false);
    expect(result.finalSynthesis).toContain('error');
  });

  it('executes at Root CEO level for an unmatched directive in simulation', async () => {
    const engine = new OrgDelegationEngine(hierarchy(), undefined, undefined, undefined, { simulationMode: true });
    const result = await engine.executeDirective('Improve my business overall', undefined, undefined, undefined, false);

    expect(result.success).toBe(true);
    expect(result.logs.some((l) => l.toRole === 'Root CEO')).toBe(true);
  });
});
