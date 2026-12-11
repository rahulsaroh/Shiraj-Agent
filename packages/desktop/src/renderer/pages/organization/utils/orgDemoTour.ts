/**
 * @license
 * Copyright 2026 AionUi (aionUi.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Demo Mode preview: computes a narrated delegation walk over a throwaway
 * clone of the read-model hierarchy. Pure presentation logic — it never
 * executes, persists, or calls a model. (Extracted from the former renderer
 * delegation engine during the Phase R2 main-process migration.)
 */

import type { OrgHierarchy, OrgProject } from '@/types/organization';

export interface DemoDelegationStep {
  fromName: string;
  toName: string;
  message: string;
  workspacePath: string;
}

export interface DemoDelegationResult {
  mode: 'demo';
  directive: string;
  steps: DemoDelegationStep[];
  synthesis: string;
  workspacePath: string;
}

function cloneForDemo<T>(value: T): T {
  if (typeof structuredClone === 'function') return structuredClone(value);
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Demo Mode delegation preview.
 *
 * Runs entirely against a throwaway deep clone of the supplied organization:
 * it never reads or writes the live org store, never persists anything, and
 * never calls a real model or backend conversation. The input hierarchy and
 * projects are left untouched; only the clone's in-memory statuses change.
 */
export function runDemoDelegation(input: {
  hierarchy: OrgHierarchy;
  projects?: OrgProject[];
  directive: string;
  projectId?: string;
  targetDeptId?: string;
}): DemoDelegationResult {
  const hierarchy = cloneForDemo(input.hierarchy);
  const projects = cloneForDemo(input.projects ?? []);
  const directive = input.directive.trim();

  const boundProject = input.projectId ? projects.find((project) => project.id === input.projectId) : undefined;
  const loweredDirective = directive.toLowerCase();
  const department =
    hierarchy.departments.find((dept) => dept.id === input.targetDeptId) ||
    (boundProject ? hierarchy.departments.find((dept) => dept.id === boundProject.departmentId) : undefined) ||
    hierarchy.departments.find(
      (dept) =>
        dept.name
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .some((word) => word.length > 2 && loweredDirective.includes(word)) ||
        (dept.description || '')
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .some((word) => word.length > 3 && loweredDirective.includes(word))
    ) ||
    hierarchy.departments[0];

  const team = department?.teams[0];
  const specialist = team?.specialistMembers[0] || team?.teamLeadAgent;
  const workspacePath =
    boundProject?.workspacePath ||
    boundProject?.path ||
    team?.workspacePath ||
    department?.workspacePath ||
    hierarchy.rootCeo.workspacePath ||
    '';

  const ceoName = hierarchy.rootCeo.ceoAgent.name;
  const steps: DemoDelegationStep[] = [
    {
      fromName: 'You (Demo Mode)',
      toName: ceoName,
      message: `Demo directive received: "${directive}"`,
      workspacePath,
    },
  ];

  if (department) {
    hierarchy.rootCeo.ceoAgent.status = 'working';
    department.departmentCeoAgent.status = 'working';
    steps.push({
      fromName: ceoName,
      toName: department.departmentCeoAgent.name,
      message: `Demo Mode routes this to the ${department.name} department.`,
      workspacePath: department.workspacePath || workspacePath,
    });
  }

  if (department && team) {
    steps.push({
      fromName: department.departmentCeoAgent.name,
      toName: team.teamLeadAgent.name,
      message: `Demo Mode hands off to the ${team.name} team.`,
      workspacePath: team.workspacePath || workspacePath,
    });
  }

  if (department && team && specialist) {
    steps.push({
      fromName: team.teamLeadAgent.name,
      toName: specialist.name,
      message: `Demo Mode shows ${specialist.name} would run this inside "${workspacePath || 'the assigned workspace'}". No real agent was started.`,
      workspacePath,
    });
    steps.push({
      fromName: specialist.name,
      toName: ceoName,
      message: 'Demo Mode would report a summary back to the Root CEO.',
      workspacePath,
    });
  } else {
    steps.push({
      fromName: ceoName,
      toName: ceoName,
      message: department
        ? 'Demo Mode: no team member is assigned yet, so a real run would stop here and say so.'
        : 'Demo Mode: no department matches yet, so a real run would stay with the Root CEO.',
      workspacePath,
    });
  }

  hierarchy.rootCeo.ceoAgent.status = 'idle';
  if (department) department.departmentCeoAgent.status = 'idle';

  return {
    mode: 'demo',
    directive,
    steps,
    synthesis: `Demo Mode preview only — nothing was changed and no model was called. ${steps.length} demo step(s) prepared for "${directive}".`,
    workspacePath,
  };
}
