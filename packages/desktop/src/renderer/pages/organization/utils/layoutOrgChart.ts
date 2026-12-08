/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import dagre from 'dagre';
import { type Node, type Edge, Position } from '@xyflow/react';

const NODE_DIMENSIONS: Record<string, { width: number; height: number }> = {
  rootCeo: { width: 360, height: 210 },
  department: { width: 320, height: 170 },
  project: { width: 280, height: 120 },
  team: { width: 280, height: 130 },
  member: { width: 220, height: 100 },
  sharedMember: { width: 220, height: 80 },
  sharedMemberHeader: { width: 560, height: 36 },
};

export function layoutOrgChart(
  nodes: Node[],
  edges: Edge[],
  direction: 'TB' | 'LR' = 'TB'
): { nodes: Node[]; edges: Edge[] } {
  // Separate core hierarchy nodes (tiers 1-4) from shared-member bottom strip (tier 5)
  const coreNodes: Node[] = [];
  const sharedMemberNodes: Node[] = [];
  const headerNodes: Node[] = [];

  nodes.forEach((node) => {
    if (node.type === 'sharedMember') {
      sharedMemberNodes.push(node);
    } else if (node.type === 'sharedMemberHeader') {
      headerNodes.push(node);
    } else {
      coreNodes.push(node);
    }
  });

  const dagreGraph = new dagre.graphlib.Graph();
  dagreGraph.setDefaultEdgeLabel(() => ({}));

  dagreGraph.setGraph({
    rankdir: direction,
    nodesep: direction === 'TB' ? 60 : 70,
    ranksep: direction === 'TB' ? 90 : 80,
    align: 'DL',
  });

  const widthMap: Record<string, number> = {};
  const heightMap: Record<string, number> = {};

  coreNodes.forEach((node) => {
    const dim = NODE_DIMENSIONS[node.type || 'team'] || { width: 280, height: 140 };
    widthMap[node.id] = dim.width;
    heightMap[node.id] = dim.height;
    dagreGraph.setNode(node.id, { width: dim.width, height: dim.height });
  });

  // Only layout structural edges (ignore tether lines)
  edges.forEach((edge) => {
    if (edge.type !== 'tether') {
      const sourceNode = coreNodes.find((n) => n.id === edge.source);
      const targetNode = coreNodes.find((n) => n.id === edge.target);

      // If a department connects directly to a team without an intermediate project, ensure minlen = 2 so team stays in tier 4
      if (sourceNode?.type === 'department' && targetNode?.type === 'team') {
        dagreGraph.setEdge(edge.source, edge.target, { minlen: 2 });
      } else {
        dagreGraph.setEdge(edge.source, edge.target, { minlen: 1 });
      }
    }
  });

  dagre.layout(dagreGraph);

  let layoutedCoreNodes: Node[] = coreNodes.map((node) => {
    const nodeWithPosition = dagreGraph.node(node.id) || { x: 0, y: 0, width: 280, height: 140 };
    const width = nodeWithPosition.width || widthMap[node.id] || 280;
    const height = nodeWithPosition.height || heightMap[node.id] || 140;

    return {
      ...node,
      targetPosition: direction === 'LR' ? Position.Left : Position.Top,
      sourcePosition: direction === 'LR' ? Position.Right : Position.Bottom,
      position: {
        x: nodeWithPosition.x - width / 2,
        y: nodeWithPosition.y - height / 2,
      },
    };
  });

  // Keep departments across the top while laying out each department's
  // projects and members as vertical columns beneath it.
  const root = coreNodes.find((node) => node.type === 'rootCeo');
  const departments = coreNodes.filter((node) => node.type === 'department');
  if (direction === 'TB' && root && departments.length > 0) {
    const byId = new Map(coreNodes.map((node) => [node.id, node]));
    const children = new Map<string, string[]>();
    const reports = new Map<string, string[]>();
    const reportingTargets = new Set<string>();
    edges.forEach((edge) => {
      if (edge.type === 'tether' || !byId.has(edge.source) || !byId.has(edge.target)) return;
      children.set(edge.source, [...(children.get(edge.source) || []), edge.target]);
      if (edge.data?.reportingLine) {
        reports.set(edge.source, [...(reports.get(edge.source) || []), edge.target]);
        reportingTargets.add(edge.target);
      }
    });
    const positions = new Map<string, { x: number; y: number }>();
    const assigned = new Set<string>([root.id, ...departments.map((department) => department.id)]);
    const departmentY = NODE_DIMENSIONS.rootCeo.height + 90;
    const contentY = departmentY + NODE_DIMENSIONS.department.height + 90;
    let cursorX = 0;

    departments.forEach((department) => {
      const descendants: string[] = [];
      const pending = [...(children.get(department.id) || [])];
      while (pending.length > 0) {
        const id = pending.shift()!;
        if (assigned.has(id)) continue;
        assigned.add(id);
        descendants.push(id);
        pending.push(...(children.get(id) || []));
      }

      const projectIds = descendants.filter((id) => byId.get(id)?.type === 'project');
      const memberIds = descendants.filter((id) => byId.get(id)?.type === 'member');
      const teamIds = descendants.filter((id) => byId.get(id)?.type === 'team');
      const isMemberProjectLayout =
        descendants.every((id) => ['project', 'member', 'team'].includes(byId.get(id)?.type || '')) &&
        (teamIds.length === 0 ||
          edges.some((edge) => edge.hidden && edge.source === department.id && teamIds.includes(edge.target)));
      if (isMemberProjectLayout) {
        let branchWidth = 740;
        projectIds.forEach((id, index) => {
          positions.set(id, { x: cursorX, y: contentY + index * (NODE_DIMENSIONS.project.height + 50) });
        });
        let nextGroupY = contentY;
        const staffIds = [...teamIds, ...memberIds];
        const placeBranch = (rootId: string) => {
          const nextYByDepth = new Map<number, number>();
          let groupBottom = nextGroupY;
          const place = (id: string, depth: number, parentY: number) => {
            if (positions.has(id)) return;
            const x = 460 + depth * 340;
            const y = Math.max(parentY, nextYByDepth.get(depth) ?? nextGroupY);
            positions.set(id, { x: cursorX + x, y });
            const bottom = y + heightMap[id] + 50;
            nextYByDepth.set(depth, bottom);
            groupBottom = Math.max(groupBottom, bottom);
            branchWidth = Math.max(branchWidth, x + widthMap[id]);
            for (const child of reports.get(id) || []) place(child, depth + 1, y);
          };
          place(rootId, 0, nextGroupY);
          nextGroupY = groupBottom;
        };
        staffIds.filter((id) => !reportingTargets.has(id)).forEach(placeBranch);
        staffIds.filter((id) => !positions.has(id)).forEach(placeBranch);
        positions.set(department.id, {
          x: cursorX + (branchWidth - NODE_DIMENSIONS.department.width) / 2,
          y: departmentY,
        });
        cursorX += branchWidth + 120;
        return;
      }

      const graph = new dagre.graphlib.Graph();
      graph.setDefaultEdgeLabel(() => ({}));
      graph.setGraph({ rankdir: 'LR', nodesep: 70, ranksep: 80, align: 'UL' });
      descendants.forEach((id) => graph.setNode(id, { width: widthMap[id], height: heightMap[id] }));
      edges.forEach((edge) => {
        if (edge.type !== 'tether' && graph.hasNode(edge.source) && graph.hasNode(edge.target)) {
          graph.setEdge(edge.source, edge.target);
        }
      });
      if (descendants.length) dagre.layout(graph);
      const contentWidth = descendants.length ? graph.graph().width : 0;
      const branchWidth = Math.max(NODE_DIMENSIONS.department.width, contentWidth);
      positions.set(department.id, {
        x: cursorX + (branchWidth - NODE_DIMENSIONS.department.width) / 2,
        y: departmentY,
      });
      descendants.forEach((id) => {
        const placed = graph.node(id);
        positions.set(id, { x: cursorX + placed.x - placed.width / 2, y: contentY + placed.y - placed.height / 2 });
      });
      cursorX += branchWidth + 120;
    });

    const first = positions.get(departments[0].id)!;
    const last = positions.get(departments[departments.length - 1].id)!;
    positions.set(root.id, {
      x: (first.x + last.x + NODE_DIMENSIONS.department.width - NODE_DIMENSIONS.rootCeo.width) / 2,
      y: 0,
    });
    layoutedCoreNodes = layoutedCoreNodes.map((node) => ({
      ...node,
      position: positions.get(node.id) || node.position,
    }));
  }

  // Tier 5: Place the bottom strip manually below the lowest team rank
  const finalNodes: Node[] = [...layoutedCoreNodes];

  if (layoutedCoreNodes.length > 0 && (sharedMemberNodes.length > 0 || headerNodes.length > 0)) {
    let minX = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    layoutedCoreNodes.forEach((node) => {
      const w = widthMap[node.id] || 280;
      const h = heightMap[node.id] || 140;
      if (node.position.x < minX) minX = node.position.x;
      if (node.position.x + w > maxX) maxX = node.position.x + w;
      if (node.position.y + h > maxY) maxY = node.position.y + h;
    });

    const centerX = (minX + maxX) / 2;
    const headerWidth = NODE_DIMENSIONS.sharedMemberHeader.width;
    const headerY = maxY + 80;

    // Header node position
    headerNodes.forEach((hNode) => {
      finalNodes.push({
        ...hNode,
        position: {
          x: centerX - headerWidth / 2,
          y: headerY,
        },
      });
    });

    // Shared member nodes row
    if (sharedMemberNodes.length > 0) {
      const cardWidth = NODE_DIMENSIONS.sharedMember.width;
      const cardGap = 20;
      const totalWidth = sharedMemberNodes.length * cardWidth + (sharedMemberNodes.length - 1) * cardGap;
      const startX = centerX - totalWidth / 2;
      const cardsY = headerNodes.length > 0 ? headerY + 54 : maxY + 90;

      sharedMemberNodes.forEach((sNode, idx) => {
        finalNodes.push({
          ...sNode,
          sourcePosition: Position.Top,
          targetPosition: Position.Bottom,
          position: {
            x: startX + idx * (cardWidth + cardGap),
            y: cardsY,
          },
        });
      });
    }
  } else {
    // If no core nodes or empty hierarchy, append any remaining
    finalNodes.push(...headerNodes, ...sharedMemberNodes);
  }

  return { nodes: finalNodes, edges };
}
