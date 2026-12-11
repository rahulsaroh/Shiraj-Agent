/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * R3 coverage: idempotent organization templates, Demo Mode isolation,
 * reset summary accuracy, and Settings-provider model fallback + badges.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IProvider } from '@/common/config/storage';
import {
  ORG_TEMPLATES,
  applyOrgTemplate,
  createDefaultOrgHierarchy,
} from '@/renderer/pages/organization/utils/defaultOrgSeed';
import { runDemoDelegation } from '@/renderer/pages/organization/utils/orgDemoTour';
import {
  getConfiguredOrgModels,
  getModelCapabilityBadges,
  resolveAvailableOrgModel,
} from '@/renderer/pages/organization/utils/modelConfig';
import type { OrgHierarchy } from '@/types/organization';

vi.mock('@/common', () => ({
  ipcBridge: {
    org: {
      saveData: vi.fn(async () => undefined),
      loadData: vi.fn(async () => null),
      getMembers: vi.fn(async () => []),
      saveMembers: vi.fn(async () => undefined),
      getProjects: vi.fn(async () => []),
      saveProjects: vi.fn(async () => true),
      getMasterRoot: vi.fn(async () => '/org-master'),
      assertWithinScope: vi.fn(async (target: string) => ({ allowed: true, resolved: target })),
      grantWorkspaceFolder: vi.fn(async (target: string) => ({ valid: true, resolvedPath: target })),
    },
    assistants: {
      list: { invoke: vi.fn(async () => []) },
      get: { invoke: vi.fn(async () => null) },
    },
    team: {
      create: { invoke: vi.fn(async () => ({ id: 'backend-team-1' })) },
      update: { invoke: vi.fn(async () => true) },
      get: { invoke: vi.fn(async () => null) },
    },
    conversation: {
      create: { invoke: vi.fn(async () => ({ id: 'conv-real-model' })) },
      update: { invoke: vi.fn(async () => true) },
    },
    mode: {
      listProviders: { invoke: vi.fn(async () => []) },
    },
  },
}));

vi.mock('@/renderer/services/i18n', () => ({
  default: {
    t: (key: string, opts?: Record<string, unknown>) => (opts?.defaultValue as string) || key,
  },
}));

function makeHierarchy(): OrgHierarchy {
  const hierarchy = createDefaultOrgHierarchy();
  hierarchy.rootCeo.workspacePath = '/org-master';
  hierarchy.departments = [];
  return hierarchy;
}

function makeProvider(overrides: Partial<IProvider>): IProvider {
  return {
    id: 'provider-1',
    platform: 'openai',
    name: 'Provider One',
    base_url: 'https://example.invalid/v1',
    api_key: 'test-key',
    models: ['gpt-4o'],
    ...overrides,
  } as IProvider;
}

describe('R3 organization templates are idempotent', () => {
  it('defines the five required templates', () => {
    expect(ORG_TEMPLATES.map((template) => template.name)).toEqual([
      'YouTube Channel Factory',
      'App Builder Studio',
      'Digital Product Studio',
      'Social Media Desk',
      'Personal Life Coaches',
    ]);
    for (const template of ORG_TEMPLATES) {
      expect(template.departments.length).toBeGreaterThanOrEqual(2);
      for (const dept of template.departments) {
        expect(dept.roles.length).toBeGreaterThanOrEqual(2);
        for (const role of dept.roles) {
          expect(role.skills.length).toBeGreaterThan(0);
        }
      }
    }
  });

  it.each(ORG_TEMPLATES.map((template) => [template.id, template] as const))(
    'applying %s twice creates everything once and never overwrites edits',
    (_id, template) => {
      const first = applyOrgTemplate({
        hierarchy: makeHierarchy(),
        members: [],
        templateId: template.id,
        masterRoot: '/org-master',
      });
      const expectedRoles = template.departments.reduce((sum, dept) => sum + dept.roles.length, 0);

      expect(first.createdDepartments).toHaveLength(template.departments.length);
      expect(first.createdMembers).toHaveLength(expectedRoles);
      expect(first.hierarchy.departments).toHaveLength(template.departments.length);
      expect(first.members).toHaveLength(expectedRoles);
      for (const member of first.members) {
        expect(member.departmentId).toBeTruthy();
        expect(member.skills.length).toBeGreaterThan(0);
      }

      // Simulate a user edit between applies: custom skills must survive.
      first.members[0].skills = ['user-custom-skill'];
      const second = applyOrgTemplate({
        hierarchy: first.hierarchy,
        members: first.members,
        templateId: template.id,
        masterRoot: '/org-master',
      });

      expect(second.createdDepartments).toHaveLength(0);
      expect(second.createdMembers).toHaveLength(0);
      expect(second.skippedDepartments).toHaveLength(template.departments.length);
      expect(second.skippedMembers).toHaveLength(expectedRoles);
      expect(second.hierarchy.departments).toHaveLength(template.departments.length);
      expect(second.members).toHaveLength(expectedRoles);
      expect(second.members.find((member) => member.id === first.members[0].id)?.skills).toEqual(['user-custom-skill']);

      const deptNames = second.hierarchy.departments.map((dept) => dept.name.toLowerCase());
      expect(new Set(deptNames).size).toBe(deptNames.length);
      const memberNames = second.members.map((member) => `${member.name}|${member.role}`.toLowerCase());
      expect(new Set(memberNames).size).toBe(memberNames.length);
    }
  );

  it('rejects unknown template ids instead of silently doing nothing', () => {
    expect(() => applyOrgTemplate({ hierarchy: makeHierarchy(), members: [], templateId: 'nope' })).toThrow(
      /Unknown organization template/
    );
  });

  it('store wrapper applies a template twice without duplicating departments or members', async () => {
    const { applyOrgTemplateInStore, setOrgStoreSnapshot, getOrgStoreSnapshot } =
      await import('@/renderer/pages/organization/store/useOrgStore');
    setOrgStoreSnapshot({ hierarchy: makeHierarchy(), projects: [], members: [], conversations: [] } as never);

    const first = applyOrgTemplateInStore('app-builder-studio');
    expect(first.createdDepartments.length).toBeGreaterThan(0);
    const afterFirst = getOrgStoreSnapshot();
    const countsAfterFirst = {
      departments: afterFirst.hierarchy.departments.length,
      members: afterFirst.members.length,
    };

    const second = applyOrgTemplateInStore('app-builder-studio');
    expect(second.createdDepartments).toHaveLength(0);
    expect(second.createdMembers).toHaveLength(0);

    const afterSecond = getOrgStoreSnapshot();
    expect(afterSecond.hierarchy.departments.length).toBe(countsAfterFirst.departments);
    expect(afterSecond.members.length).toBe(countsAfterFirst.members);
  });
});

describe('R3 Demo Mode cannot change real data or call real models', () => {
  beforeEach(async () => {
    const { ipcBridge } = await import('@/common');
    vi.mocked(ipcBridge.conversation.create.invoke).mockClear();
  });

  it('runs a delegation preview on a throwaway clone and leaves the input untouched', async () => {
    const hierarchy = makeHierarchy();
    const applied = applyOrgTemplate({
      hierarchy,
      members: [],
      templateId: 'app-builder-studio',
      masterRoot: '/org-master',
    });
    const before = JSON.stringify({ hierarchy: applied.hierarchy, members: applied.members });

    const result = runDemoDelegation({
      hierarchy: applied.hierarchy,
      projects: [],
      directive: 'Add a splash screen to the engineering app',
    });

    expect(result.mode).toBe('demo');
    expect(result.steps.length).toBeGreaterThanOrEqual(3);
    expect(result.steps[0].toName).toBe(applied.hierarchy.rootCeo.ceoAgent.name);
    expect(result.synthesis).toMatch(/nothing was changed and no model was called/i);
    expect(JSON.stringify({ hierarchy: applied.hierarchy, members: applied.members })).toBe(before);

    const { ipcBridge } = await import('@/common');
    expect(ipcBridge.conversation.create.invoke).not.toHaveBeenCalled();
  });
});

describe('R3 reset summary identifies what will be deleted', () => {
  beforeEach(async () => {
    const { setOrgStoreSnapshot } = await import('@/renderer/pages/organization/store/useOrgStore');
    const hierarchy = makeHierarchy();
    hierarchy.departments = [
      {
        id: 'dept-a',
        name: 'Alpha Department',
        parentDepartmentId: 'root-ceo',
        workspacePath: '/org-master/alpha',
        status: 'idle',
        lastActiveAt: 1,
        linkedProjects: [],
        departmentCeoAgent: {
          id: 'agent-a',
          canonicalAgentId: 'canonical-a',
          name: 'Alpha Head',
          role: 'department_head',
          assignedTeamIds: [],
          status: 'idle',
          lastActiveAt: 1,
        },
        teams: [],
      },
    ];
    setOrgStoreSnapshot({
      hierarchy,
      activeScope: 'organization',
      projects: [
        {
          id: 'proj-1',
          name: 'Alpha Project',
          departmentId: 'dept-a',
          teamIds: [],
          status: 'active',
          mode: 'organization',
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      conversations: [
        { id: 'conv-1', title: 'Chat One', createdAt: 1, updatedAt: 1, messages: [] },
        { id: 'conv-2', title: 'Chat Two', createdAt: 1, updatedAt: 1, messages: [] },
      ],
      cronJobs: [
        { id: 'job-1', name: 'Nightly Job', cronExpression: '0 0 * * *', taskDirective: 'report', enabled: true },
      ],
      members: [],
    } as never);
  });

  it('reports department/project names and chat/job counts from live state', async () => {
    const { getOrganizationResetSummary } = await import('@/renderer/pages/organization/store/useOrgStore');
    const summary = getOrganizationResetSummary();
    expect(summary.departments).toEqual(['Alpha Department']);
    expect(summary.departmentCount).toBe(1);
    expect(summary.projects).toEqual(['Alpha Project']);
    expect(summary.conversations).toBe(2);
    expect(summary.cronJobs).toBe(1);
  });
});

describe('R3 model pickers use Settings providers with automatic fallback', () => {
  const providerA = makeProvider({ id: 'prov-a', name: 'Provider A', models: ['gpt-4o', 'o1-mini'] });
  const providerB = makeProvider({
    id: 'prov-b',
    name: 'Provider B',
    models: ['gpt-4o', 'hidden-model'],
    model_enabled: { 'hidden-model': false },
  });
  const disabledProvider = makeProvider({ id: 'prov-off', name: 'Disabled', models: ['gone-model'], enabled: false });

  it('lists only enabled Settings models', () => {
    const configured = getConfiguredOrgModels([providerA, providerB, disabledProvider]);
    expect(configured.map((model) => `${model.providerId}:${model.modelId}`)).toEqual([
      'prov-a:gpt-4o',
      'prov-a:o1-mini',
      'prov-b:gpt-4o',
    ]);
  });

  it('keeps an available current model unchanged', () => {
    const resolved = resolveAvailableOrgModel({ providerId: 'prov-b', modelId: 'gpt-4o' }, [providerA, providerB]);
    expect(resolved).toEqual(expect.objectContaining({ providerId: 'prov-b', modelId: 'gpt-4o' }));
  });

  it('falls back to the same model id under another provider when the assigned provider is gone', () => {
    const resolved = resolveAvailableOrgModel({ providerId: 'prov-removed', modelId: 'gpt-4o' }, [
      providerA,
      providerB,
    ]);
    expect(resolved?.providerId).toBe('prov-a');
    expect(resolved?.modelId).toBe('gpt-4o');
  });

  it('falls back to the first configured model when the assigned model is unavailable', () => {
    const resolved = resolveAvailableOrgModel({ providerId: 'prov-a', modelId: 'deleted-model-9000' }, [
      providerB,
      providerA,
    ]);
    expect(resolved).toEqual(expect.objectContaining({ providerId: 'prov-b', modelId: 'gpt-4o' }));
  });

  it('returns undefined only when Settings has no usable model', () => {
    expect(resolveAvailableOrgModel({ modelId: 'anything' }, [disabledProvider])).toBeUndefined();
    expect(resolveAvailableOrgModel(undefined, [])).toBeUndefined();
  });

  it('derives capability badges from the configured model', () => {
    expect(getModelCapabilityBadges(providerA, 'gpt-4o')).toEqual(expect.arrayContaining(['vision', 'tools']));
    expect(getModelCapabilityBadges(providerA, 'o1-mini')).toContain('reasoning');
    expect(getModelCapabilityBadges(providerA, 'dall-e-3')).toContain('image');
    expect(getModelCapabilityBadges(providerA, 'some-plain-text-model-xyz')).toEqual([]);
  });
});
