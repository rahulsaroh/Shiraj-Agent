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

  const byId = new Map(coreNodes.map((node) => [node.id, node]));
  const widthMap: Record<string, number> = {};
  const heightMap: Record<string, number> = {};

  coreNodes.forEach((node) => {
    const dim = NODE_DIMENSIONS[node.type || 'team'] || { width: 280, height: 140 };
    widthMap[node.id] = dim.width;
    heightMap[node.id] = dim.height;
  });
  const positions = new Map<string, { x: number; y: number }>();

  // Keep departments across the top while laying out each department's
  // projects and members as vertical columns beneath it.
  const root = coreNodes.find((node) => node.type === 'rootCeo');
  const departments = coreNodes.filter((node) => node.type === 'department');
  if (direction === 'TB' && root && departments.length > 0) {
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
    const assigned = new Set<string>([root.id, ...departments.map((department) => department.id)]);

    // Geometry shared by every department branch.
    const ROW_GAP = 140;
    const BRANCH_GAP = 120;
    const STAFF_ORIGIN_X = 460;
    const STAFF_COLUMN_GAP = 48;
    const STAFF_ROW_GAP = 46;
    // A department with dozens of teammates used to become one very tall
    // column, which stretched the canvas to tens of thousands of pixels and
    // collapsed the minimap into an unreadable band. Past this many leaf
    // teammates the branch packs them into a grid instead.
    const LEAF_GRID_THRESHOLD = 12;
    const MAX_LEAF_COLUMNS = 8;
    // Small organizations stay on a single row so the tree keeps its shape.
    const SINGLE_ROW_DEPARTMENT_LIMIT = 8;
    // The minimap panel is 224x160. Keeping the canvas close to that ratio
    // lets the overview fill the panel instead of being letterboxed into a
    // narrow band.
    const MINIMAP_WIDTH = 224;
    const MINIMAP_HEIGHT = 160;

    // Phase 1 - lay out every department branch in its own local space.
    const branches: {
      departmentId: string;
      local: Map<string, { x: number; y: number }>;
      width: number;
      height: number;
    }[] = [];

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

      // Build the branch in local coordinates first, so the row can be
      // wrapped before the branch is committed to the canvas.
      const localPositions = new Map<string, { x: number; y: number }>();
      let branchWidth = 0;
      let branchBottom = 0;

      if (isMemberProjectLayout) {
        branchWidth = 740;
        projectIds.forEach((id, index) => {
          const y = index * (NODE_DIMENSIONS.project.height + 50);
          localPositions.set(id, { x: 0, y });
          branchBottom = Math.max(branchBottom, y + NODE_DIMENSIONS.project.height);
        });
        let nextGroupY = 0;
        const staffIds = [...teamIds, ...memberIds];
        const staffSet = new Set(staffIds);
        const hasReportees = (id: string) =>
          (reports.get(id) || []).some((child) => staffSet.has(child));
        const placeBranch = (rootId: string) => {
          const nextYByDepth = new Map<number, number>();
          let groupBottom = nextGroupY;
          const place = (id: string, depth: number, parentY: number) => {
            if (localPositions.has(id)) return;
            const x = 460 + depth * 340;
            const y = Math.max(parentY, nextYByDepth.get(depth) ?? nextGroupY);
            localPositions.set(id, { x, y });
            const bottom = y + heightMap[id] + 50;
            nextYByDepth.set(depth, bottom);
            groupBottom = Math.max(groupBottom, bottom);
            branchWidth = Math.max(branchWidth, x + widthMap[id]);
            for (const child of reports.get(id) || []) place(child, depth + 1, y);
          };
          place(rootId, 0, nextGroupY);
          nextGroupY = groupBottom;
        };
        // Teammates that report to someone keep one column per reporting depth.
        staffIds.filter((id) => !reportingTargets.has(id) && hasReportees(id)).forEach(placeBranch);
        // Anything still unplaced (a reporting cycle) gets a spot too.
        staffIds.filter((id) => !localPositions.has(id)).forEach(placeBranch);

        // Teammates without a reporting line pack into a grid, so a busy
        // department stays short instead of becoming one very tall column.
        const leafRoots = staffIds.filter(
          (id) => !reportingTargets.has(id) && !hasReportees(id) && !localPositions.has(id)
        );
        const gridTop = nextGroupY;
        let leafBottom = gridTop;
        if (leafRoots.length > 0) {
          const columns =
            leafRoots.length > LEAF_GRID_THRESHOLD
              ? Math.min(MAX_LEAF_COLUMNS, Math.ceil(Math.sqrt(leafRoots.length)))
              : 1;
          const cellWidth = Math.max(...leafRoots.map((id) => widthMap[id])) + STAFF_COLUMN_GAP;
          const cellHeight = Math.max(...leafRoots.map((id) => heightMap[id])) + STAFF_ROW_GAP;
          leafRoots.forEach((id, index) => {
            const column = index % columns;
            const row = Math.floor(index / columns);
            const x = STAFF_ORIGIN_X + column * cellWidth;
            const y = gridTop + row * cellHeight;
            localPositions.set(id, { x, y });
            leafBottom = Math.max(leafBottom, y + heightMap[id]);
          });
          branchWidth = Math.max(branchWidth, STAFF_ORIGIN_X + columns * cellWidth);
        }

        branchBottom = Math.max(branchBottom, leafBottom);
      } else {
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
        branchWidth = Math.max(NODE_DIMENSIONS.department.width, contentWidth);
        descendants.forEach((id) => {
          const placed = graph.node(id);
          localPositions.set(id, { x: placed.x - placed.width / 2, y: placed.y - placed.height / 2 });
        });
        branchBottom = descendants.length ? graph.graph().height : 0;
      }

      branches.push({
        departmentId: department.id,
        local: localPositions,
        width: branchWidth,
        height: branchBottom,
      });
    });

    // Phase 2 - arrange the branches into rows. One branch per row makes the
    // canvas very tall, too many per row makes it very wide, so pick the
    // count whose footprint fits the minimap panel best.
    const measureRows = (perRow: number): { width: number; height: number } => {
      let width = 0;
      let height = 0;
      for (let start = 0; start < branches.length; start += perRow) {
        const row = branches.slice(start, start + perRow);
        const rowWidth = row.reduce((sum, branch) => sum + branch.width, 0) + BRANCH_GAP * (row.length - 1);
        width = Math.max(width, rowWidth);
        height += Math.max(...row.map((branch) => branch.height)) + ROW_GAP;
      }
      return { width, height: Math.max(0, height - ROW_GAP) };
    };

    let perRow = branches.length;
    if (branches.length > SINGLE_ROW_DEPARTMENT_LIMIT) {
      let bestScale = Infinity;
      for (let candidate = 1; candidate <= branches.length; candidate++) {
        const { width, height } = measureRows(candidate);
        const scale = Math.max(width / MINIMAP_WIDTH, height / MINIMAP_HEIGHT);
        if (scale < bestScale) {
          bestScale = scale;
          perRow = candidate;
        }
      }
    }

    let cursorX = 0;
    let rowDepartmentY = NODE_DIMENSIONS.rootCeo.height + 90;
    let rowContentY = rowDepartmentY + NODE_DIMENSIONS.department.height + 90;
    let rowBottom = rowDepartmentY + NODE_DIMENSIONS.department.height;
    const currentRowXs: number[] = [];
    let firstRowXs: number[] | null = null;

    branches.forEach((branch, index) => {
      if (index > 0 && index % perRow === 0) {
        if (firstRowXs === null) firstRowXs = currentRowXs.slice();
        currentRowXs.length = 0;
        cursorX = 0;
        rowDepartmentY = rowBottom + ROW_GAP;
        rowContentY = rowDepartmentY + NODE_DIMENSIONS.department.height + 90;
        rowBottom = rowDepartmentY + NODE_DIMENSIONS.department.height;
      }

      // Anchor the department card over its projects and first staff column
      // rather than the full width of a wide branch.
      const anchorWidth = Math.min(branch.width, STAFF_ORIGIN_X + 340);
      const departmentX = cursorX + Math.max(0, (anchorWidth - NODE_DIMENSIONS.department.width) / 2);
      positions.set(branch.departmentId, { x: departmentX, y: rowDepartmentY });
      branch.local.forEach((pos, id) => {
        positions.set(id, { x: cursorX + pos.x, y: rowContentY + pos.y });
      });
      currentRowXs.push(departmentX);
      rowBottom = Math.max(rowBottom, rowContentY + branch.height);
      cursorX += branch.width + BRANCH_GAP;
    });

    const rootXs = firstRowXs ?? currentRowXs;
    const rootX = rootXs.length
      ? (Math.min(...rootXs) +
          Math.max(...rootXs) +
          NODE_DIMENSIONS.department.width -
          NODE_DIMENSIONS.rootCeo.width) /
        2
      : 0;
    positions.set(root.id, {
      x: rootX,
      y: 0,
    });
  }

  // The department layout already positions connected nodes. Use the global
  // graph for horizontal layouts and org nodes outside those department branches.
  if (coreNodes.some((node) => !positions.has(node.id))) {
    const graph = new dagre.graphlib.Graph();
    graph.setDefaultEdgeLabel(() => ({}));
    graph.setGraph({
      rankdir: direction,
      nodesep: direction === 'TB' ? 60 : 70,
      ranksep: direction === 'TB' ? 90 : 80,
      align: 'DL',
    });
    for (const node of coreNodes) {
      graph.setNode(node.id, { width: widthMap[node.id], height: heightMap[node.id] });
    }
    for (const edge of edges) {
      if (edge.type === 'tether') continue;
      const skipsProject = byId.get(edge.source)?.type === 'department' && byId.get(edge.target)?.type === 'team';
      graph.setEdge(edge.source, edge.target, { minlen: skipsProject ? 2 : 1 });
    }
    dagre.layout(graph);
    for (const node of coreNodes) {
      if (positions.has(node.id)) continue;
      const placed = graph.node(node.id);
      positions.set(node.id, {
        x: placed.x - widthMap[node.id] / 2,
        y: placed.y - heightMap[node.id] / 2,
      });
    }
  }
  const layoutedCoreNodes = coreNodes.map((node) => ({
    ...node,
    targetPosition: direction === 'LR' ? Position.Left : Position.Top,
    sourcePosition: direction === 'LR' ? Position.Right : Position.Bottom,
    position: positions.get(node.id) ?? node.position,
  }));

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
