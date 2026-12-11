/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * R4.7: organization canvas layout performance with 200+ nodes, plus
 * graceful handling of degenerate inputs (single CEO node, unknown types).
 */

import { describe, expect, it } from 'vitest';
import type { Edge, Node } from '@xyflow/react';
import { layoutOrgChart } from '@/renderer/pages/organization/utils/layoutOrgChart';

function buildLargeGraph(nodeCountTarget = 200): { nodes: Node[]; edges: Edge[] } {
  const nodes: Node[] = [{ id: 'root-ceo', type: 'rootCeo', position: { x: 0, y: 0 }, data: {} }];
  const edges: Edge[] = [];
  const departments = 10;
  const teamsPerDepartment = 3;
  const membersPerTeam = 5;
  for (let d = 0; d < departments; d += 1) {
    const deptId = `dept-${d}`;
    nodes.push({ id: deptId, type: 'department', position: { x: 0, y: 0 }, data: {} });
    edges.push({ id: `e-root-${deptId}`, source: 'root-ceo', target: deptId });
    nodes.push({ id: `proj-${d}`, type: 'project', position: { x: 0, y: 0 }, data: {} });
    edges.push({ id: `e-proj-${d}`, source: deptId, target: `proj-${d}` });
    for (let team = 0; team < teamsPerDepartment; team += 1) {
      const teamId = `team-${d}-${team}`;
      nodes.push({ id: teamId, type: 'team', position: { x: 0, y: 0 }, data: {} });
      edges.push({ id: `e-${deptId}-${teamId}`, source: deptId, target: teamId });
      for (let member = 0; member < membersPerTeam; member += 1) {
        const memberId = `member-${d}-${team}-${member}`;
        nodes.push({ id: memberId, type: 'member', position: { x: 0, y: 0 }, data: {} });
        edges.push({ id: `e-${teamId}-${memberId}`, source: teamId, target: memberId });
      }
    }
  }
  while (nodes.length < nodeCountTarget) {
    const fillerId = `member-filler-${nodes.length}`;
    nodes.push({ id: fillerId, type: 'member', position: { x: 0, y: 0 }, data: {} });
    edges.push({ id: `e-filler-${nodes.length}`, source: 'team-0-0', target: fillerId });
  }
  return { nodes, edges };
}

describe('organization canvas layout performance (200+ nodes)', () => {
  it('lays out at least 200 nodes quickly with finite positions', () => {
    const { nodes, edges } = buildLargeGraph(200);
    expect(nodes.length).toBeGreaterThanOrEqual(200);

    const startedAt = performance.now();
    const result = layoutOrgChart(nodes, edges, 'TB');
    const elapsedMs = performance.now() - startedAt;

    expect(result.nodes).toHaveLength(nodes.length);
    expect(elapsedMs).toBeLessThan(2000);
    for (const node of result.nodes) {
      expect(Number.isFinite(node.position.x)).toBe(true);
      expect(Number.isFinite(node.position.y)).toBe(true);
    }
  });

  it('also lays out the large graph in LR direction', () => {
    const { nodes, edges } = buildLargeGraph(200);
    const result = layoutOrgChart(nodes, edges, 'LR');
    expect(result.nodes).toHaveLength(nodes.length);
    expect(result.nodes.every((node) => Number.isFinite(node.position.x))).toBe(true);
  });

  it('handles a lone CEO node without departments', () => {
    const result = layoutOrgChart([{ id: 'root-ceo', type: 'rootCeo', position: { x: 0, y: 0 }, data: {} }], [], 'TB');
    expect(result.nodes).toHaveLength(1);
    expect(Number.isFinite(result.nodes[0]?.position.x)).toBe(true);
    expect(Number.isFinite(result.nodes[0]?.position.y)).toBe(true);
  });

  it('falls back to default dimensions for unknown node types instead of throwing', () => {
    const nodes: Node[] = [
      { id: 'root-ceo', type: 'rootCeo', position: { x: 0, y: 0 }, data: {} },
      { id: 'mystery', type: 'somethingUnknown', position: { x: 0, y: 0 }, data: {} },
    ];
    const edges: Edge[] = [{ id: 'e-1', source: 'root-ceo', target: 'mystery' }];
    const result = layoutOrgChart(nodes, edges, 'TB');
    expect(result.nodes).toHaveLength(2);
  });
});
