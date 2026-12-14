/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect } from 'vitest';
import { layoutOrgChart } from '@/renderer/pages/organization/utils/layoutOrgChart';
import { generateSharedMemberTethers, type SharedMemberPoolItem } from '@/renderer/pages/organization/utils/orgTethers';
import type { Node, Edge } from '@xyflow/react';

describe('layoutOrgChart', () => {
  it('places each reporting level in its own column to the right', () => {
    const nodes = [
      ['ceo', 'rootCeo'],
      ['dept', 'department'],
      ['team', 'team'],
      ['lead', 'member'],
      ['planner', 'member'],
      ['explorer', 'member'],
      ['junior', 'member'],
      ['other', 'department'],
    ].map(([id, type]) => ({ id, type, data: {}, position: { x: 0, y: 0 } }));
    const edges = [
      { id: 'department', source: 'ceo', target: 'dept' },
      { id: 'other', source: 'ceo', target: 'other' },
      { id: 'team', source: 'dept', target: 'team', hidden: true },
      ...[
        ['team', 'lead'],
        ['lead', 'planner'],
        ['lead', 'explorer'],
        ['planner', 'junior'],
      ].map(([source, target]) => ({ id: `${source}-${target}`, source, target, data: { reportingLine: true } })),
    ];
    const result = layoutOrgChart(nodes, edges, 'TB');
    const pos = (id: string) => result.nodes.find((node) => node.id === id)!.position;
    expect(pos('planner').x).toBeGreaterThan(pos('lead').x + 220);
    expect(pos('explorer').x).toBe(pos('planner').x);
    expect(pos('explorer').y).toBeGreaterThan(pos('planner').y + 100);
    expect(pos('junior').x).toBeGreaterThan(pos('planner').x + 220);
    expect(pos('other').x).toBeGreaterThan(pos('junior').x + 220);
  });

  it('keeps team controls and members in the same column beside projects', () => {
    const nodes: Node[] = [
      ['ceo', 'rootCeo'],
      ['dept', 'department'],
      ['project', 'project'],
      ['team', 'team'],
      ['member', 'member'],
    ].map(([id, type]) => ({ id, type, data: {}, position: { x: 0, y: 0 } }));
    const edges: Edge[] = [
      { id: 'root', source: 'ceo', target: 'dept' },
      { id: 'project', source: 'dept', target: 'project' },
      { id: 'team', source: 'dept', target: 'team', hidden: true },
      { id: 'member', source: 'dept', target: 'member', hidden: true },
      { id: 'assignment', source: 'project', target: 'member' },
    ];
    const result = layoutOrgChart(nodes, edges, 'TB');
    const pos = (id: string) => result.nodes.find((node) => node.id === id)!.position;
    expect(pos('team').x).toBe(pos('member').x);
    expect(pos('member').y).toBeGreaterThan(pos('team').y + 130);
    expect(pos('project').x).toBeLessThan(pos('team').x);
  });

  it('keeps unassigned and multiply assigned members in one column alongside projects', () => {
    const nodes: Node[] = [
      ['ceo', 'rootCeo'],
      ['department', 'department'],
      ['project-a', 'project'],
      ['project-b', 'project'],
      ['member-a', 'member'],
      ['member-b', 'member'],
    ].map(([id, type]) => ({ id, type, data: {}, position: { x: 0, y: 0 } }));
    const edges: Edge[] = [
      ['ceo', 'department'],
      ['department', 'project-a'],
      ['department', 'project-b'],
      ['department', 'member-a'],
      ['department', 'member-b'],
      ['project-a', 'member-a'],
      ['project-b', 'member-a'],
    ].map(([source, target]) => ({ id: `${source}-${target}`, source, target }));
    const result = layoutOrgChart(nodes, edges, 'TB');
    const pos = (id: string) => result.nodes.find((node) => node.id === id)!.position;
    expect(pos('project-a').x).toBe(pos('project-b').x);
    expect(pos('member-a').x).toBe(pos('member-b').x);
    expect(pos('member-a').x).toBeGreaterThan(pos('project-a').x + 280);
    expect(pos('member-b').y - pos('member-a').y).toBeGreaterThanOrEqual(100);
    expect(result.edges.filter((edge) => edge.target === 'member-a' && edge.source.startsWith('project'))).toHaveLength(
      2
    );
  });

  it('places departments across the page and stacks their projects and teams below', () => {
    const rawNodes: Node[] = [
      ['ceo', 'rootCeo'],
      ['dept-1', 'department'],
      ['dept-2', 'department'],
      ['project-1', 'project'],
      ['project-2', 'project'],
      ['team-1', 'team'],
      ['team-2', 'team'],
      ['project-3', 'project'],
    ].map(([id, type]) => ({ id, type, data: {}, position: { x: 0, y: 0 } }));
    const rawEdges: Edge[] = [
      ['ceo', 'dept-1'],
      ['ceo', 'dept-2'],
      ['dept-1', 'project-1'],
      ['dept-1', 'project-2'],
      ['project-1', 'team-1'],
      ['project-1', 'team-2'],
      ['dept-2', 'project-3'],
    ].map(([source, target]) => ({ id: `${source}-${target}`, source, target }));
    const result = layoutOrgChart(rawNodes, rawEdges, 'TB');
    const pos = (id: string) => result.nodes.find((node) => node.id === id)!.position;

    expect(pos('ceo').y).toBeLessThan(pos('dept-1').y);
    expect(pos('dept-1').y).toBe(pos('dept-2').y);
    expect(pos('dept-1').x).toBeLessThan(pos('dept-2').x);
    expect(pos('project-1').y).toBeGreaterThan(pos('dept-1').y);
    expect(pos('project-1').x).toBe(pos('project-2').x);
    expect(Math.abs(pos('project-1').y - pos('project-2').y)).toBeGreaterThanOrEqual(120);
    expect(pos('team-1').x).toBeGreaterThan(pos('project-1').x);
    expect(Math.abs(pos('team-1').y - pos('team-2').y)).toBeGreaterThanOrEqual(130);
    expect(pos('project-3').x).toBeGreaterThan(pos('team-1').x + 280);
  });

  it('positions nodes in a hierarchical Top-to-Bottom tree', () => {
    const rawNodes: Node[] = [
      { id: 'hq', data: { label: 'HQ' }, position: { x: 0, y: 0 } },
      { id: 'eng', data: { label: 'Engineering' }, position: { x: 0, y: 0 } },
      { id: 'product', data: { label: 'Product' }, position: { x: 0, y: 0 } },
    ];
    const rawEdges: Edge[] = [
      { id: 'hq->eng', source: 'hq', target: 'eng' },
      { id: 'hq->product', source: 'hq', target: 'product' },
    ];

    const result = layoutOrgChart(rawNodes, rawEdges, 'TB');

    expect(result.nodes.length).toBe(3);
    expect(result.edges.length).toBe(2);

    const hqNode = result.nodes.find((n) => n.id === 'hq')!;
    const engNode = result.nodes.find((n) => n.id === 'eng')!;
    const prodNode = result.nodes.find((n) => n.id === 'product')!;

    // In TB mode, HQ (parent) should be placed above children (smaller Y)
    expect(hqNode.position.y).toBeLessThan(engNode.position.y);
    expect(hqNode.position.y).toBeLessThan(prodNode.position.y);
  });

  it('positions nodes in a Left-to-Right tree', () => {
    const rawNodes: Node[] = [
      { id: 'hq', data: { label: 'HQ' }, position: { x: 0, y: 0 } },
      { id: 'eng', data: { label: 'Engineering' }, position: { x: 0, y: 0 } },
    ];
    const rawEdges: Edge[] = [{ id: 'hq->eng', source: 'hq', target: 'eng' }];

    const result = layoutOrgChart(rawNodes, rawEdges, 'LR');

    expect(result.nodes.length).toBe(2);
    const hqNode = result.nodes.find((n) => n.id === 'hq')!;
    const engNode = result.nodes.find((n) => n.id === 'eng')!;

    // In LR mode, HQ (parent) should be placed to the left of child (smaller X)
    expect(hqNode.position.x).toBeLessThan(engNode.position.x);
  });

  it('stacks projects and their teams vertically in the left-to-right layout', () => {
    const rawNodes: Node[] = ['dept', 'project-1', 'project-2', 'team-1', 'team-2'].map((id) => ({
      id,
      type: id === 'dept' ? 'department' : id.startsWith('project') ? 'project' : 'team',
      data: {},
      position: { x: 0, y: 0 },
    }));
    const rawEdges: Edge[] = [
      { id: 'd-p1', source: 'dept', target: 'project-1' },
      { id: 'd-p2', source: 'dept', target: 'project-2' },
      { id: 'p1-t1', source: 'project-1', target: 'team-1' },
      { id: 'p1-t2', source: 'project-1', target: 'team-2' },
    ];

    const result = layoutOrgChart(rawNodes, rawEdges, 'LR');
    const node = (id: string) => result.nodes.find((item) => item.id === id)!;

    expect(node('project-1').position.x).toBe(node('project-2').position.x);
    expect(Math.abs(node('project-1').position.y - node('project-2').position.y)).toBeGreaterThanOrEqual(120);
    expect(node('team-1').position.x).toBeGreaterThan(node('project-1').position.x);
    expect(Math.abs(node('team-1').position.y - node('team-2').position.y)).toBeGreaterThanOrEqual(130);
  });

  it('positions project nodes underneath a department', () => {
    const rawNodes: Node[] = [
      { id: 'dept-1', type: 'department', data: { label: 'App Development' }, position: { x: 0, y: 0 } },
      { id: 'project-1', type: 'project', data: { label: 'General' }, position: { x: 0, y: 0 } },
      { id: 'project-2', type: 'project', data: { label: 'AI GYM MENTOR' }, position: { x: 0, y: 0 } },
    ];
    const rawEdges: Edge[] = [
      { id: 'dept->proj1', source: 'dept-1', target: 'project-1' },
      { id: 'dept->proj2', source: 'dept-1', target: 'project-2' },
    ];

    const result = layoutOrgChart(rawNodes, rawEdges, 'TB');

    expect(result.nodes.length).toBe(3);
    const deptNode = result.nodes.find((n) => n.id === 'dept-1')!;
    const proj1 = result.nodes.find((n) => n.id === 'project-1')!;
    const proj2 = result.nodes.find((n) => n.id === 'project-2')!;

    expect(deptNode.position.y).toBeLessThan(proj1.position.y);
    expect(deptNode.position.y).toBeLessThan(proj2.position.y);
    // Project boxes are placed side-by-side under the department
    expect(proj1.position.x).not.toBe(proj2.position.x);
  });

  it('places the shared member strip below the department hierarchy', () => {
    const rawNodes: Node[] = [
      { id: 'ceo', type: 'rootCeo', data: { label: 'CEO' }, position: { x: 0, y: 0 } },
      { id: 'dept-1', type: 'department', data: { label: 'Engineering' }, position: { x: 0, y: 0 } },
      { id: 'proj-1', type: 'project', data: { label: 'Core Platform' }, position: { x: 0, y: 0 } },
      { id: 'team-1', type: 'team', data: { label: 'Backend Team' }, position: { x: 0, y: 0 } },
      { id: 'shared-header', type: 'sharedMemberHeader', data: {}, position: { x: 0, y: 0 } },
      { id: 'shared-designer', type: 'sharedMember', data: { label: 'Designer' }, position: { x: 0, y: 0 } },
      { id: 'shared-qa', type: 'sharedMember', data: { label: 'QA Engineer' }, position: { x: 0, y: 0 } },
    ];

    const rawEdges: Edge[] = [
      { id: 'ceo->dept', source: 'ceo', target: 'dept-1', type: 'delegation' },
      { id: 'dept->proj', source: 'dept-1', target: 'proj-1', type: 'delegation' },
      { id: 'proj->team', source: 'proj-1', target: 'team-1', type: 'delegation' },
      { id: 'tether-1', source: 'shared-designer', target: 'team-1', type: 'tether' },
      { id: 'tether-2', source: 'shared-qa', target: 'team-1', type: 'tether' },
    ];

    const result = layoutOrgChart(rawNodes, rawEdges, 'TB');

    expect(result.nodes.length).toBe(7);

    const ceoNode = result.nodes.find((n) => n.id === 'ceo')!;
    const deptNode = result.nodes.find((n) => n.id === 'dept-1')!;
    const projNode = result.nodes.find((n) => n.id === 'proj-1')!;
    const teamNode = result.nodes.find((n) => n.id === 'team-1')!;
    const headerNode = result.nodes.find((n) => n.id === 'shared-header')!;
    const designerNode = result.nodes.find((n) => n.id === 'shared-designer')!;
    const qaNode = result.nodes.find((n) => n.id === 'shared-qa')!;

    // The project and team sit alongside each other below the department.
    expect(ceoNode.position.y).toBeLessThan(deptNode.position.y);
    expect(deptNode.position.y).toBeLessThan(projNode.position.y);
    expect(projNode.position.x).toBeLessThan(teamNode.position.x);
    expect(teamNode.position.y).toBeLessThan(headerNode.position.y);
    expect(headerNode.position.y).toBeLessThan(designerNode.position.y);

    // Shared members are placed side-by-side in the bottom strip
    expect(designerNode.position.y).toBe(qaNode.position.y);
    expect(designerNode.position.x).not.toBe(qaNode.position.x);
  });

  it('generates consistent colored tether edges for shared members across teams', () => {
    const sharedPool: SharedMemberPoolItem[] = [
      {
        canonicalId: 'canonical-designer',
        member: { id: 'm-1', name: 'Designer' },
        count: 3,
        departments: ['Engineering', 'Marketing'],
        teamIds: ['team-alpha', 'team-beta', 'team-gamma'],
      },
      {
        canonicalId: 'canonical-architect',
        member: { id: 'm-2', name: 'Architect' },
        count: 2,
        departments: ['Engineering', 'Infrastructure'],
        teamIds: ['team-alpha', 'team-delta'],
      },
    ];

    const existingNodeIds = new Set(['team-alpha', 'team-beta', 'team-gamma', 'team-delta']);

    const tethers = generateSharedMemberTethers(sharedPool, existingNodeIds);

    // 3 teams for designer + 2 teams for architect = 5 tethers total
    expect(tethers.length).toBe(5);

    // Designer tethers
    const designerTethers = tethers.filter((e) => (e.data as any)?.canonicalId === 'canonical-designer');
    expect(designerTethers.length).toBe(3);
    const designerColor = (designerTethers[0].data as any)?.memberColor;
    expect(designerColor).toBeDefined();

    // All tethers for this member must share the exact same color
    designerTethers.forEach((edge) => {
      expect((edge.data as any)?.memberColor).toBe(designerColor);
      expect(edge.source).toBe('shared-canonical-designer');
      expect(edge.targetHandle).toBe('bottom-target');
      expect(edge.zIndex).toBe(-1);
    });

    // Targets must match the teams
    const targetTeams = designerTethers.map((e) => e.target);
    expect(targetTeams).toEqual(['team-alpha', 'team-beta', 'team-gamma']);

    // Architect tethers
    const architectTethers = tethers.filter((e) => (e.data as any)?.canonicalId === 'canonical-architect');
    expect(architectTethers.length).toBe(2);
    const architectColor = (architectTethers[0].data as any)?.memberColor;
    architectTethers.forEach((edge) => {
      expect((edge.data as any)?.memberColor).toBe(architectColor);
      expect(edge.source).toBe('shared-canonical-architect');
    });
  });

  it('wraps many departments into rows so the minimap overview stays readable', () => {
    const nodes: Node[] = [{ id: 'ceo', type: 'rootCeo', data: {}, position: { x: 0, y: 0 } }];
    const edges: Edge[] = [];
    for (let d = 0; d < 34; d++) {
      const deptId = `dept-${d}`;
      nodes.push({ id: deptId, type: 'department', data: {}, position: { x: 0, y: 0 } });
      edges.push({ id: `e-ceo-${deptId}`, source: 'ceo', target: deptId });
      for (let t = 0; t < 2; t++) {
        const teamId = `team-${d}-${t}`;
        nodes.push({ id: teamId, type: 'team', data: {}, position: { x: 0, y: 0 } });
        edges.push({ id: `e-${deptId}-${teamId}`, source: deptId, target: teamId });
      }
    }

    const { nodes: laid } = layoutOrgChart(nodes, edges, 'TB');
    const bounds = laid.reduce(
      (acc, node) => {
        acc.minX = Math.min(acc.minX, node.position.x);
        acc.maxX = Math.max(acc.maxX, node.position.x + 320);
        acc.minY = Math.min(acc.minY, node.position.y);
        acc.maxY = Math.max(acc.maxY, node.position.y + 170);
        return acc;
      },
      { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity }
    );
    const width = bounds.maxX - bounds.minX;
    const height = bounds.maxY - bounds.minY;

    // A single endless row (~29,000 px wide) collapses the minimap into an
    // unreadable band; the layout must stay within a bounded, near-square
    // footprint.
    expect(width).toBeLessThan(8000);
    expect(width / height).toBeLessThan(6);

    const departmentRows = new Set(
      laid.filter((node) => node.type === 'department').map((node) => Math.round(node.position.y))
    );
    expect(departmentRows.size).toBeGreaterThan(1);
  });
});
