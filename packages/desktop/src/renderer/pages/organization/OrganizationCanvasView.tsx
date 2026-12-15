/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  getNodesBounds,
  getViewportForBounds,
  useNodesState,
  useEdgesState,
  type Node,
  type Edge,
  type NodeTypes,
  type EdgeTypes,
  ReactFlowProvider,
  useReactFlow,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Input, Message, Modal } from '@arco-design/web-react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import RootCeoNode from './components/RootCeoNode';
import DepartmentNode from './components/DepartmentNode';
import TeamNode from './components/TeamNode';
import DelegationEdge from './components/DelegationEdge';
import { OrgNetworkToolbar } from './components/OrgNetworkToolbar';
import { OrgNetworkCanvas, type OrgNetworkCanvasEdge, type OrgNetworkFlowNode } from './components/OrgNetworkCanvas';
import { useOrgTelemetryStore } from './store/useOrgTelemetryStore';
import {
  buildNetworkGraph,
  computeOrgNetworkActivity,
  filterNetworkGraph,
  networkConversationWork,
  type NetworkKindFilter,
} from './utils/orgNetworkGraph';
import SharedMemberTetherEdge from './components/SharedMemberTetherEdge';
import OrgCanvasToolbar from './components/OrgCanvasToolbar';
import OrgInspectorDrawer, { type OrgNodeType } from './components/OrgInspectorDrawer';
import OrgSeedModal from './components/OrgSeedModal';
import OrgProjectModal from './components/OrgProjectModal';
import OrgDepartmentModal from './components/OrgDepartmentModal';
import OrgEntityEditModal from './components/OrgEntityEditModal';
import { OrgMasterFolderModal } from './components/OrgMasterFolderModal';
import ProjectNode from './components/ProjectNode';
import SharedMemberNode from './components/SharedMemberNode';
import SharedMemberHeaderNode from './components/SharedMemberHeaderNode';
import OrgCanvasTitleBlock from './components/OrgCanvasTitleBlock';
import OrgCanvasLegend, { OrgCanvasEmptyState } from './components/OrgCanvasLegend';
import OrgCanvasStatusSummary from './components/OrgCanvasStatusSummary';
import { layoutOrgChart } from './utils/layoutOrgChart';
import { createDepartmentShell, flattenTeams } from './utils/orgCoherence';
import { requestDepartmentFolder } from './utils/orgPathUtils';
import { WorkspaceFolderSelect } from '@renderer/components/workspace';
import './orgGlow.css';
import { computeOrgStatusPropagation } from './utils/orgStatusPropagation';
import { computeLifecycleStatus } from './utils/orgTheme';
import { belongsToProjectRoster, listOrganizationTeammates, listProjectTeamMembers } from './utils/orgRoster';
import { buildOrgDirectory, computeOrgDirectorySignature, renderOrgDirectoryMarkdown } from './utils/orgDirectory';
import { useOrgStore } from './store/useOrgStore';
import { ipcBridge } from '@/common';
import type { OrgProject, RootCEO, OrgAgentMember } from '@/types/organization';

const NETWORK_PALETTE = [
  'var(--org-department)',
  'var(--org-team)',
  'var(--warning)',
  'var(--org-project)',
  'var(--danger)',
  'var(--org-root-ceo)',
  'var(--org-shared)',
  'var(--color-text-2)',
];
const NETWORK_NODE_SIZE = 28;
const EMPTY_NETWORK_NODES: OrgNetworkFlowNode[] = [];
const EMPTY_NETWORK_EDGES: OrgNetworkCanvasEdge[] = [];
const NO_FLOW_NODES: Node[] = [];
const NO_FLOW_EDGES: Edge[] = [];

const nodeTypes: NodeTypes = {
  rootCeo: RootCeoNode,
  department: DepartmentNode,
  team: TeamNode,
  project: ProjectNode,
  sharedMember: SharedMemberNode,
  member: SharedMemberNode,
  sharedMemberHeader: SharedMemberHeaderNode,
};

const edgeTypes: EdgeTypes = {
  delegation: DelegationEdge,
  tether: SharedMemberTetherEdge,
};

let lastCanvasViewport = { x: 80, y: 80, zoom: 1 };
const CANVAS_MODE_STORAGE_KEY = 'aionui:org-canvas-mode';

const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false;

const motionDuration = (ms: number): number => (prefersReducedMotion() ? 0 : ms);

const toKeyboardNodeType = (nodeType: string | undefined): OrgNodeType | null => {
  switch (nodeType) {
    case 'rootCeo':
      return 'ceo';
    case 'department':
    case 'team':
    case 'project':
    case 'member':
      return nodeType;
    case 'sharedMember':
      return 'member';
    default:
      return null;
  }
};

const CanvasInner: React.FC = () => {
  const { t } = useTranslation();
  const {
    hierarchy,
    hoveredCanonicalAgentId,
    setHoveredCanonicalAgentId,
    selectedCanonicalAgentId,
    setSelectedCanonicalAgentId,
    selectedDepartmentId,
    selectedTeamId,
    selectedProjectId,
    focusedNodeId,
    setSelectedDepartment,
    setSelectedTeam,
    setSelectedProject,
    clearOrgSelection,
    addDepartment,
    updateDepartment,
    updateTeamNode,
    projects,
    members,
    nodeStatuses,
    conversations,
    workingConversationIds,
    activeFilter,
    orgViewMode,
    setOrgViewMode,
    setSelectedConversationId,
    openChat,
  } = useOrgStore();

  const navigate = useNavigate();
  const { fitView, setCenter, getNode, setViewport } = useReactFlow();
  const canvasContainerRef = React.useRef<HTMLDivElement>(null);
  const treeViewportToRestore = React.useRef(false);
  const lastNetworkFit = React.useRef('');
  const lastDirectorySignatureRef = React.useRef('');

  const [direction, setDirection] = useState<'TB' | 'LR'>('TB');
  const [canvasMode, setCanvasMode] = useState<'tree' | 'network'>(() => {
    try {
      return localStorage.getItem(CANVAS_MODE_STORAGE_KEY) === 'network' ? 'network' : 'tree';
    } catch {
      return 'tree';
    }
  });
  const [networkKind, setNetworkKind] = useState<NetworkKindFilter>('all');
  const [networkQuery, setNetworkQuery] = useState('');
  const [showNetworkReporting, setShowNetworkReporting] = useState(false);
  const [networkReset, setNetworkReset] = useState(0);
  const [networkCollapsed, setNetworkCollapsed] = useState<Set<string>>(new Set());
  const [collapsedBranchIds, setCollapsedBranchIds] = useState<Set<string>>(new Set());
  const [collapsedTeamMemberIds, setCollapsedTeamMemberIds] = useState<Set<string>>(new Set());
  const [collapsedCardIds, setCollapsedCardIds] = useState<Set<string>>(new Set());
  const [isRootCollapsed, setIsRootCollapsed] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedNodeType, setSelectedNodeType] = useState<OrgNodeType | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [isInspectorOpen, setIsInspectorOpen] = useState(false);
  const [isSeedModalOpen, setIsSeedModalOpen] = useState(false);
  const [isMasterModalOpen, setIsMasterModalOpen] = useState(false);
  const [projectModal, setProjectModal] = useState<{
    visible: boolean;
    project: OrgProject | null;
    departmentId?: string;
    teamId?: string;
  }>({ visible: false, project: null });
  const [editingDepartmentId, setEditingDepartmentId] = useState<string | null>(null);
  const [editEntity, setEditEntity] = useState<{
    type: 'department' | 'team' | 'member' | 'project' | 'ceo';
    data:
      | OrgAgentMember
      | import('@/types/organization').OrgTeamNode
      | import('@/types/organization').OrgDepartmentNode
      | RootCEO
      | OrgProject;
    context: { departmentId?: string; teamId?: string };
  } | null>(null);

  const [createDeptModalVisible, setCreateDeptModalVisible] = useState(false);
  const [newDeptName, setNewDeptName] = useState('');
  const [newDeptFolder, setNewDeptFolder] = useState('');
  const [newDeptFolderError, setNewDeptFolderError] = useState<string | null>(null);

  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);

  const { sharedCountsMap, agentLocationMap, sharedPoolMembers } = useMemo(() => {
    const counts: Record<string, number> = {};
    const locations: Record<string, string[]> = {};
    const deptsMap: Record<string, Set<string>> = {};
    const memberObjMap: Record<string, OrgAgentMember> = {};

    hierarchy.departments.forEach((dept) => {
      flattenTeams(dept.teams).forEach((team) => {
        team.specialistMembers.forEach((spec) => {
          const identity = spec.backendSlotId || spec.id;
          counts[identity] = (counts[identity] || 0) + 1;
          if (!locations[identity]) locations[identity] = [];
          if (!locations[identity].includes(team.id)) locations[identity].push(team.id);
          if (!deptsMap[identity]) deptsMap[identity] = new Set();
          deptsMap[identity].add(dept.name);
          memberObjMap[identity] = spec;
        });
      });
    });

    const pool = Object.entries(counts)
      .filter(([id, cnt]) => cnt > 1 || (deptsMap[id] && deptsMap[id].size > 1))
      .map(([id, cnt]) => ({
        canonicalId: id,
        member: memberObjMap[id],
        count: cnt,
        departments: Array.from(deptsMap[id] || []),
        teamIds: locations[id] || [],
      }));

    return { sharedCountsMap: counts, agentLocationMap: locations, sharedPoolMembers: pool };
  }, [hierarchy]);

  // Compute live upward propagation of working and error states
  const linkedWorkingContexts = useMemo(() => {
    const runningChats = new Set(workingConversationIds);
    return conversations.flatMap((conv) =>
      runningChats.has(conv.id) && (conv.linkedDepartmentId || conv.linkedProjectId)
        ? [{ departmentId: conv.linkedDepartmentId, projectId: conv.linkedProjectId }]
        : []
    );
  }, [conversations, workingConversationIds]);

  const propagation = useMemo(
    () => computeOrgStatusPropagation(hierarchy, projects, nodeStatuses, linkedWorkingContexts),
    [hierarchy, projects, nodeStatuses, linkedWorkingContexts]
  );

  // Status summary counts for the top bar
  const statusCounts = useMemo(() => {
    const allNodeIds = new Set(nodes.map((node) => node.id).filter((id) => id !== hierarchy.rootCeo.id));
    let working = 0;
    let blocked = 0;
    let idle = 0;
    allNodeIds.forEach((id) => {
      const status = nodeStatuses[id] || 'idle';
      if (propagation.workingNodeIds.has(id) || status === 'working') working += 1;
      else if (status === 'error') blocked += 1;
      else idle += 1;
    });
    return { working, idle, blocked };
  }, [nodes, hierarchy.rootCeo.id, nodeStatuses, propagation]);

  // Persist the Organization Directory whenever ownership/structure changes.
  // Transient status updates do not change the signature, so they do not trigger writes.
  useEffect(() => {
    const directory = buildOrgDirectory({ hierarchy, projects, members });
    const signature = computeOrgDirectorySignature(directory);
    if (signature === lastDirectorySignatureRef.current) return;

    const timer = setTimeout(() => {
      lastDirectorySignatureRef.current = signature;
      const markdown = renderOrgDirectoryMarkdown(directory);
      ipcBridge.org
        .writeDirectory({ content: markdown })
        .then((result) => {
          if (!result?.success) {
            console.warn('[OrganizationCanvasView] Failed to write org directory:', result?.error);
          }
        })
        .catch((err) => {
          console.warn('[OrganizationCanvasView] Failed to write org directory:', err);
        });
    }, 1500);

    return () => clearTimeout(timer);
  }, [hierarchy, projects, members]);

  const handleToggleCollapse = useCallback((deptId: string) => {
    setCollapsedBranchIds((prev) => {
      const next = new Set(prev);
      if (next.has(deptId)) next.delete(deptId);
      else next.add(deptId);
      return next;
    });
  }, []);

  const handleToggleTeamMembers = useCallback((teamId: string) => {
    setCollapsedTeamMemberIds((previous) => {
      const next = new Set(previous);
      if (next.has(teamId)) next.delete(teamId);
      else next.add(teamId);
      return next;
    });
  }, []);

  const handleToggleCard = useCallback((id: string) => {
    setCollapsedCardIds((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleToggleExpandAll = useCallback(() => {
    if (
      isRootCollapsed ||
      collapsedBranchIds.size > 0 ||
      collapsedTeamMemberIds.size > 0 ||
      collapsedCardIds.size > 0
    ) {
      setIsRootCollapsed(false);
      setCollapsedBranchIds(new Set());
      setCollapsedTeamMemberIds(new Set());
      setCollapsedCardIds(new Set());
    } else {
      setCollapsedBranchIds(new Set(hierarchy.departments.map((d) => d.id)));
      setCollapsedTeamMemberIds(
        new Set(
          hierarchy.departments.flatMap((department) =>
            flattenTeams(department.teams)
              .filter((team) => team.specialistMembers.length > 0)
              .map((team) => team.id)
          )
        )
      );
    }
  }, [
    isRootCollapsed,
    collapsedBranchIds.size,
    collapsedTeamMemberIds.size,
    collapsedCardIds.size,
    hierarchy.departments,
  ]);

  const handleSelectNode = useCallback(
    (nodeId: string, nodeType: OrgNodeType) => {
      setSelectedNodeId(nodeId);
      setSelectedNodeType(nodeType);
      if (nodeType === 'department') {
        setSelectedDepartment(nodeId);
        setSelectedTeam(null);
        setSelectedProject(null);
      } else if (nodeType === 'team') {
        const team = hierarchy.departments.flatMap((d) => flattenTeams(d.teams)).find((t) => t.id === nodeId);
        setSelectedTeam(nodeId);
        if (team) setSelectedDepartment(team.departmentId);
        setSelectedProject(null);
      } else if (nodeType === 'project') {
        const proj = projects.find((p) => p.id === nodeId);
        setSelectedProject(nodeId);
        if (proj) {
          setSelectedDepartment(proj.departmentId);
          if (proj.teamIds?.[0]) setSelectedTeam(proj.teamIds[0]);
        }
      }
      setIsInspectorOpen(true);
    },
    [hierarchy.departments, projects, setSelectedDepartment, setSelectedTeam, setSelectedProject]
  );

  const handleDispatchToCeo = useCallback(
    (_rootCeo: RootCEO) => {
      setSelectedDepartment(null);
      setSelectedTeam(null);
      setSelectedProject(null);
      setSelectedConversationId(null);
      if (orgViewMode !== 'split') {
        setOrgViewMode('chat');
      }
    },
    [orgViewMode, setSelectedDepartment, setSelectedTeam, setSelectedProject, setSelectedConversationId, setOrgViewMode]
  );

  const openProjectModal = useCallback((departmentId?: string, teamId?: string, project: OrgProject | null = null) => {
    setProjectModal({ visible: true, project, departmentId, teamId });
  }, []);

  const handleSetFolder = useCallback(
    (nodeId: string, nodeType: OrgNodeType) => {
      if (nodeType === 'ceo' || nodeId === 'root-ceo') {
        setIsMasterModalOpen(true);
      } else if (nodeType === 'department') {
        const dept = hierarchy.departments.find((d) => d.id === nodeId);
        setEditEntity({ type: 'department', data: dept ?? null, context: { departmentId: nodeId } });
      } else if (nodeType === 'team') {
        const team = hierarchy.departments.flatMap((d) => flattenTeams(d.teams)).find((t) => t.id === nodeId);
        setEditEntity({
          type: 'team',
          data: team ?? null,
          context: { departmentId: team?.departmentId, teamId: nodeId },
        });
      } else if (nodeType === 'project') {
        const proj = projects.find((p) => p.id === nodeId);
        if (proj) {
          setEditEntity({
            type: 'project',
            data: proj,
            context: { departmentId: proj.departmentId, teamId: proj.teamIds?.[0] },
          });
        }
      }
      setIsInspectorOpen(false);
    },
    [hierarchy.departments, projects]
  );

  const handleEditSave = () => {
    setEditEntity(null);
  };

  useEffect(() => {
    const rawNodes: Node[] = [];
    const rawEdges: Edge[] = [];

    rawNodes.push({
      id: hierarchy.rootCeo.id,
      type: 'rootCeo',
      data: {
        rootCeo: hierarchy.rootCeo,
        isCollapsed: isRootCollapsed,
        onToggleCollapse: () => setIsRootCollapsed((current) => !current),
        orientation: direction,
        isDescendantWorking: propagation.workingNodeIds.has(hierarchy.rootCeo.id),
        onDispatchToCeo: handleDispatchToCeo,
        onSelectNode: (id: string, type: 'ceo') => handleSelectNode(id, type),
        onSelectMember: (memberId: string) => handleSelectNode(memberId, 'member'),
        onSetFolder: (id: string) => handleSetFolder(id, 'ceo'),
        onEditCeo: () => setEditEntity({ type: 'ceo', data: hierarchy.rootCeo, context: {} }),
      },
      position: { x: 0, y: 0 },
      className:
        focusedNodeId === hierarchy.rootCeo.id
          ? 'ring-2 ring-primary ring-offset-2 ring-offset-[var(--color-bg-1)]'
          : undefined,
    });

    hierarchy.departments.forEach((dept, deptIdx) => {
      if (isRootCollapsed) return;
      const isDeptCollapsed = collapsedBranchIds.has(dept.id);
      rawNodes.push({
        id: dept.id,
        type: 'department',
        data: {
          department: dept,
          deptIndex: deptIdx,
          isCollapsed: isDeptCollapsed,
          hasDescendants:
            dept.teams.length > 0 ||
            members.some((member) => member.departmentId === dept.id) ||
            projects.some((project) => project.departmentId === dept.id),
          orientation: direction,
          isDescendantWorking: propagation.workingNodeIds.has(dept.id),
          onToggleCollapse: handleToggleCollapse,
          onAddSubTeam: (deptId: string) =>
            setEditEntity({ type: 'member', data: null, context: { departmentId: deptId } }),
          onAddProject: (deptId: string) => openProjectModal(deptId),
          onEditDepartment: (deptId: string) => setEditingDepartmentId(deptId),
          onChatDepartmentHead: (deptId: string) => {
            openChat({ type: 'department_head', id: deptId });
          },
          onRunTask: (d: { id: string }) => handleSelectNode(d.id, 'department'),
          onSelectNode: (id: string, type: 'department') => handleSelectNode(id, type),
          onSelectProject: (projId: string) => handleSelectNode(projId, 'project'),
          onSelectMember: (memberId: string) => handleSelectNode(memberId, 'member'),
          onSetFolder: (nodeId: string) => handleSetFolder(nodeId, 'department'),
          onEditMember: (memberId: string) => {
            const deptTeams = flattenTeams(dept.teams);
            const member = deptTeams.flatMap((t) => t.specialistMembers).find((m) => m.id === memberId);
            const team = deptTeams.find((t) => t.specialistMembers.some((m) => m.id === memberId));
            setEditEntity({
              type: 'member',
              data: member ?? null,
              context: { departmentId: dept.id, teamId: team?.id },
            });
            setIsInspectorOpen(false);
          },
        },
        position: { x: 0, y: 0 },
        className: focusedNodeId === dept.id ? 'ring-2 ring-info ring-offset-2 ring-offset-slate-950' : undefined,
      });

      rawEdges.push({
        id: `edge-${hierarchy.rootCeo.id}->${dept.id}`,
        source: hierarchy.rootCeo.id,
        target: dept.id,
        type: 'delegation',
        data: { deptIndex: deptIdx, deptColor: dept.color },
      });

      if (!isDeptCollapsed) {
        const deptProjects = projects.filter((p) => p.departmentId === dept.id);

        // Tier 3: Project node(s) under department
        deptProjects.forEach((proj) => {
          rawNodes.push({
            id: `project-${proj.id}`,
            type: 'project',
            data: {
              project: proj,
              department: dept,
              orientation: 'LR',
              isCollapsed: collapsedCardIds.has(`project-${proj.id}`),
              onToggleCollapse: () => handleToggleCard(`project-${proj.id}`),
              isDescendantWorking: propagation.workingNodeIds.has(`project-${proj.id}`),
              onSelectNode: (id: string, _type: 'project') => {
                const cleanId = id.replace(/^project-/, '');
                handleSelectNode(cleanId, 'project');
              },
              onEditProject: () => openProjectModal(dept.id, undefined, proj),
              onSetFolder: () => handleSetFolder(proj.id, 'project'),
            },
            position: { x: 0, y: 0 },
            className:
              focusedNodeId === `project-${proj.id}`
                ? 'ring-2 ring-info ring-offset-2 ring-offset-slate-950'
                : undefined,
          });

          rawEdges.push({
            id: `edge-${dept.id}->project-${proj.id}`,
            source: dept.id,
            target: `project-${proj.id}`,
            type: 'delegation',
            data: { deptIndex: deptIdx, deptColor: dept.color },
          });
        });
      }
    });

    // Render each actual teammate once, with a separate connection to each assigned project.
    const memberNodeIds = new Set<string>();
    const connectionIds = new Set<string>();
    hierarchy.departments.forEach((department) => {
      if (isRootCollapsed || collapsedBranchIds.has(department.id)) return;
      const departmentProjects = projects.filter((project) => project.departmentId === department.id);
      const memberNodeIdFor = (member: OrgAgentMember) =>
        `member-${department.id}-${member.backendSlotId || member.id}`;
      const allPeople = listOrganizationTeammates(hierarchy.departments, members);
      const activeRoster = departmentProjects.flatMap((project) =>
        listProjectTeamMembers(project, department, allPeople)
      );
      const roster = allPeople.filter(
        (person) => person.departmentId === department.id || belongsToProjectRoster(person.id, activeRoster, allPeople)
      );
      roster.forEach((member) => {
        const memberNodeId = memberNodeIdFor(member);
        if (!memberNodeIds.has(memberNodeId)) {
          memberNodeIds.add(memberNodeId);
          rawNodes.push({
            id: memberNodeId,
            type: 'member',
            position: { x: 0, y: 0 },
            data: {
              member,
              orientation: 'LR',
              isCollapsed: collapsedCardIds.has(memberNodeId),
              onToggleCollapse: () => handleToggleCard(memberNodeId),
              departmentsServed: [],
              sharedCount: 1,
              onSelectMember: (memberId: string) => handleSelectNode(memberId, 'member'),
              onHoverMember: (canonicalId: string | null) => setHoveredCanonicalAgentId(canonicalId),
            },
          });
          rawEdges.push({
            id: `edge-${department.id}->${memberNodeId}`,
            source: department.id,
            target: memberNodeId,
            hidden: true,
          });
        }
        departmentProjects.forEach((project) => {
          const assigned = listProjectTeamMembers(project, department, allPeople).some(
            (person) => person.id === member.id
          );
          if (!assigned) return;
          const parent = `project-${project.id}`;
          const edgeId = `edge-${parent}->${memberNodeId}`;
          if (connectionIds.has(edgeId)) return;
          connectionIds.add(edgeId);
          rawEdges.push({
            id: edgeId,
            source: parent,
            target: memberNodeId,
            type: 'delegation',
            data: { deptColor: department.color },
          });
        });
      });
      const rosterById = new Map(roster.map((member) => [member.id, member]));
      for (const member of rosterById.values()) {
        const parent = rosterById.get(member.reportsToMemberId ?? '');
        if (!parent || parent.id === member.id) continue;
        const source = memberNodeIdFor(parent);
        const target = memberNodeIdFor(member);
        rawEdges.push({
          id: `reporting-${source}->${target}`,
          source,
          target,
          type: 'delegation',
          data: { deptColor: department.color, reportingLine: true },
        });
      }
    });

    const uniqueNodes = new Map(rawNodes.filter((node) => node.type !== 'team').map((node) => [node.id, node]));
    const layouted = layoutOrgChart(
      [...uniqueNodes.values()],
      rawEdges.filter((edge) => uniqueNodes.has(edge.source) && uniqueNodes.has(edge.target)),
      direction
    );
    setNodes(layouted.nodes);
    setEdges(layouted.edges);
  }, [
    hierarchy,
    members,
    collapsedBranchIds,
    collapsedTeamMemberIds,
    collapsedCardIds,
    isRootCollapsed,
    handleToggleCard,
    direction,
    hoveredCanonicalAgentId,
    setHoveredCanonicalAgentId,
    selectedCanonicalAgentId,
    sharedCountsMap,
    agentLocationMap,
    sharedPoolMembers,
    propagation,
    handleToggleCollapse,
    handleSelectNode,
    handleDispatchToCeo,
    handleSetFolder,
    openProjectModal,
    projects,
    setNodes,
    setEdges,
    openChat,
    setOrgViewMode,
    t,
  ]);

  // Active shared agent (hovered or selected)
  const activeSharedAgentId = hoveredCanonicalAgentId || selectedCanonicalAgentId;

  // Build the set of edge IDs along the path from hoveredNodeId to root-ceo
  const highlightedEdgeIdSet = useMemo(() => {
    if (!hoveredNodeId) return new Set<string>();
    const edgeSet = new Set<string>();
    let currentId: string | null = hoveredNodeId;
    const parentMap = new Map<string, { edgeId: string; parentId: string }>();

    edges.forEach((edge) => {
      if (edge.type === 'delegation') {
        parentMap.set(edge.target, { edgeId: edge.id, parentId: edge.source });
      }
    });

    while (currentId && parentMap.has(currentId)) {
      const parent = parentMap.get(currentId)!;
      edgeSet.add(parent.edgeId);
      currentId = parent.parentId;
    }

    return edgeSet;
  }, [hoveredNodeId, edges]);

  // Derived edges with path highlighting, working glow, and tether focus
  const displayEdges = useMemo(() => {
    return edges.map((edge) => {
      if (edge.type === 'delegation') {
        const isPathHighlighted = highlightedEdgeIdSet.has(edge.id);
        const targetMember = nodes.find((node) => node.id === edge.target && node.type === 'member')?.data.member as
          | OrgAgentMember
          | undefined;
        const isWorkingPath =
          propagation.workingEdgeIds.has(edge.id) ||
          Boolean(targetMember && nodeStatuses[targetMember.id] === 'working');
        const isDimmed = Boolean(hoveredNodeId) && !isPathHighlighted && !isWorkingPath;
        return {
          ...edge,
          zIndex: isPathHighlighted ? 10 : isWorkingPath ? 6 : 1,
          data: {
            ...edge.data,
            isPathHighlighted,
            isDimmed,
            isWorkingPath,
            exceedsAnimationLimit: propagation.exceedsAnimationLimit,
          },
        };
      }

      if (edge.type === 'tether') {
        const edgeCanonicalId = (edge.data as { canonicalId?: string } | undefined)?.canonicalId;
        const isHighlighted = Boolean(activeSharedAgentId && edgeCanonicalId === activeSharedAgentId);
        const isWorkingTether = propagation.workingEdgeIds.has(edge.id);
        const isDimmed = Boolean(activeSharedAgentId && edgeCanonicalId !== activeSharedAgentId) && !isWorkingTether;
        return {
          ...edge,
          zIndex: isHighlighted ? 8 : isWorkingTether ? 5 : -1,
          data: {
            ...edge.data,
            isHighlighted,
            isDimmed,
            isWorking: isWorkingTether,
          },
        };
      }

      return edge;
    });
  }, [edges, nodes, nodeStatuses, highlightedEdgeIdSet, hoveredNodeId, activeSharedAgentId, propagation]);

  // Compute matching nodes based on activeFilter (All / Active / Dormant / Shared)
  const matchingNodeIdSet = useMemo(() => {
    if (activeFilter === 'all') return null;

    const matched = new Set<string>();
    nodes
      .filter((node) => node.type === 'member')
      .forEach((node) => {
        const member = node.data.member as OrgAgentMember;
        const status = nodeStatuses[member.id] || member.status;
        const appearsInTeams = hierarchy.departments
          .flatMap((department) => flattenTeams(department.teams))
          .filter((team) =>
            [
              team.teamLeadAgent,
              ...(team.hrCoordinatorAgent ? [team.hrCoordinatorAgent] : []),
              ...team.specialistMembers,
            ].some((candidate) => (candidate.backendSlotId || candidate.id) === (member.backendSlotId || member.id))
          );
        if (
          (activeFilter === 'active' && status === 'working') ||
          (activeFilter === 'dormant' && computeLifecycleStatus(member.lastActiveAt, status) === 'dormant') ||
          (activeFilter === 'shared' && appearsInTeams.length > 1)
        )
          matched.add(node.id);
      });

    if (activeFilter === 'active') {
      // Active = any node directly working or with a working descendant
      propagation.workingNodeIds.forEach((id) => matched.add(id));
    } else if (activeFilter === 'dormant') {
      // Dormant = nodes with dormant lifecycle status
      hierarchy.departments.forEach((dept) => {
        if (computeLifecycleStatus(dept.lastActiveAt, nodeStatuses[dept.id] || dept.status) === 'dormant') {
          matched.add(dept.id);
        }
        flattenTeams(dept.teams).forEach((team) => {
          if (computeLifecycleStatus(team.lastActiveAt, nodeStatuses[team.id] || team.status) === 'dormant') {
            matched.add(team.id);
          }
        });
      });
    } else if (activeFilter === 'shared') {
      // Shared = shared-pool members, their strip cards, header, and teams containing shared members
      matched.add('shared-member-header');
      sharedPoolMembers.forEach((item) => {
        matched.add(`shared-${item.canonicalId}`);
        const appearances = agentLocationMap[item.canonicalId] || [];
        appearances.forEach((teamId) => matched.add(teamId));
      });
    }

    return matched;
  }, [activeFilter, nodes, propagation.workingNodeIds, hierarchy, nodeStatuses, sharedPoolMembers, agentLocationMap]);

  // Display nodes with filter dimming applied: non-matching nodes are dimmed while structure remains visible
  const displayNodes = useMemo(() => {
    return nodes.map((node) => {
      const isDimmed = matchingNodeIdSet ? !matchingNodeIdSet.has(node.id) : false;
      return {
        ...node,
        data: {
          ...(node.data as Record<string, unknown>),
          isDimmed,
        },
        style: {
          ...node.style,
          opacity: isDimmed ? 0.22 : 1,
          transition: prefersReducedMotion() ? 'none' : 'opacity 0.3s ease, filter 0.3s ease',
          filter: isDimmed ? 'grayscale(0.7)' : undefined,
          pointerEvents: isDimmed ? 'none' : 'auto',
        } as React.CSSProperties,
      };
    });
  }, [nodes, matchingNodeIdSet]);

  // Keyboard: arrows cycle node selection, Enter opens the inspector, Escape clears.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedNodeId(null);
        setSelectedNodeType(null);
        setHoveredNodeId(null);
        setHoveredCanonicalAgentId(null);
        setSelectedCanonicalAgentId(null);
        clearOrgSelection();
        setIsInspectorOpen(false);
        return;
      }
      const target = e.target as HTMLElement | null;
      if (target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      if (canvasMode === 'network') return;
      const selectable = displayNodes.filter((node) => toKeyboardNodeType(node.type) !== null);
      if (selectable.length === 0) return;
      if (e.key === 'Enter') {
        if (selectedNodeId) {
          e.preventDefault();
          setIsInspectorOpen(true);
        }
        return;
      }
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowDown' && e.key !== 'ArrowLeft' && e.key !== 'ArrowUp') {
        return;
      }
      e.preventDefault();
      const forward = e.key === 'ArrowRight' || e.key === 'ArrowDown';
      const currentIndex = selectable.findIndex((node) => node.id === selectedNodeId);
      const nextIndex =
        currentIndex === -1 ? 0 : (currentIndex + (forward ? 1 : -1) + selectable.length) % selectable.length;
      const nextNode = selectable[nextIndex];
      if (!nextNode) return;
      setSelectedNodeId(nextNode.id);
      setSelectedNodeType(toKeyboardNodeType(nextNode.type));
      setCenter(nextNode.position.x, nextNode.position.y, { duration: motionDuration(300) });
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    canvasMode,
    clearOrgSelection,
    displayNodes,
    selectedNodeId,
    setCenter,
    setHoveredCanonicalAgentId,
    setSelectedCanonicalAgentId,
  ]);

  // Center canvas on the focused node when sidebar-driven selection changes
  useEffect(() => {
    if (!focusedNodeId) return;
    const node = getNode(focusedNodeId);
    if (node) {
      setCenter(node.position.x, node.position.y, { duration: motionDuration(260) });
    }
  }, [focusedNodeId, getNode, setCenter]);

  const handleConfirmCreateDept = async () => {
    if (!newDeptName.trim()) return;
    let trimmedFolder = newDeptFolder.trim();
    if (trimmedFolder) {
      const check = await requestDepartmentFolder(trimmedFolder);
      if (check.success === false) {
        if (check.cancelled) return;
        const err = check.error || t('team.organization.pathOutsideRoot');
        setNewDeptFolderError(err);
        Message.error(err);
        return;
      }
      trimmedFolder = check.folder;
    }
    const shell = createDepartmentShell(newDeptName, hierarchy.rootCeo.ceoAgent.model);
    const deptToCreate = trimmedFolder
      ? {
          ...shell,
          workspacePath: trimmedFolder,
          departmentCeoAgent: {
            ...shell.departmentCeoAgent,
            workspacePath: trimmedFolder,
          },
        }
      : shell;
    await addDepartment(deptToCreate);
    setNewDeptName('');
    setNewDeptFolder('');
    setNewDeptFolderError(null);
    setCreateDeptModalVisible(false);
    Message.success(t('team.organization.departmentSaved', { defaultValue: 'Department saved' }));
  };

  useEffect(() => {
    if (orgViewMode !== 'split' && orgViewMode !== 'canvas') return;
    if (canvasMode !== 'tree') return;
    const rafId = requestAnimationFrame(() => {
      if (treeViewportToRestore.current) {
        treeViewportToRestore.current = false;
        void setViewport(lastCanvasViewport);
      } else {
        void fitView({ padding: 0.25, duration: motionDuration(250) });
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [canvasMode, orgViewMode, fitView, setViewport]);

  const networkGraph = useMemo(
    () => (canvasMode === 'network' ? buildNetworkGraph(hierarchy, projects, members) : null),
    [canvasMode, hierarchy, projects, members]
  );
  const filteredNetwork = useMemo(
    () => (networkGraph ? filterNetworkGraph(networkGraph, networkKind, networkQuery, true, networkCollapsed) : null),
    [networkGraph, networkKind, networkQuery, networkCollapsed]
  );
  const networkNodes = useMemo<OrgNetworkFlowNode[]>(() => {
    if (!networkGraph || !filteredNetwork) return EMPTY_NETWORK_NODES;
    const colors = new Map(
      hierarchy.departments.map(({ id }, index) => [
        `department:${id}`,
        NETWORK_PALETTE[index % NETWORK_PALETTE.length],
      ])
    );
    const parents = new Set(networkGraph.nodes.map(({ parent }) => parent));
    return filteredNetwork.nodes.map(({ id, entityId, kind, label, departmentId, position }) => {
      const data: OrgNetworkFlowNode['data'] = {
        label,
        entityId,
        kind,
        departmentColor:
          kind === 'ceo' ? 'var(--org-root-ceo)' : (colors.get(departmentId ?? '') ?? 'var(--org-default)'),
        diameter: kind === 'ceo' ? 42 : kind === 'department' ? 28 : kind === 'team' ? 18 : 12,
        onExpand: parents.has(id)
          ? () =>
              setNetworkCollapsed((current) => {
                const next = new Set(current);
                if (next.has(id)) next.delete(id);
                else next.add(id);
                return next;
              })
          : undefined,
      };
      return {
        id,
        type: 'network',
        position,
        origin: [0.5, 0.5],
        initialWidth: NETWORK_NODE_SIZE,
        initialHeight: NETWORK_NODE_SIZE,
        ariaLabel: `${label} · ${t(`common.orgStates.networkKinds.${kind}`)}`,
        data,
      };
    });
  }, [filteredNetwork, hierarchy.departments, networkGraph, t]);
  const { networkWork, activeHandoffs } = useOrgTelemetryStore();
  const networkActivity = useMemo(() => {
    if (!networkGraph) return undefined;
    const running = new Set(workingConversationIds);
    return computeOrgNetworkActivity(networkGraph, [
      ...Object.values(networkWork),
      ...conversations.filter(({ id }) => running.has(id)).map(networkConversationWork),
      ...Object.values(activeHandoffs)
        .filter(({ status }) => status === 'in_flight' || status === 'error')
        .map(({ targetSubTeamId, status }) => ({
          entityId: targetSubTeamId,
          status: status === 'error' ? ('error' as const) : ('working' as const),
        })),
    ]);
  }, [networkGraph, networkWork, activeHandoffs, conversations, workingConversationIds]);
  const networkStatusCounts = useMemo(() => {
    if (!networkGraph || !networkActivity) return statusCounts;
    let working = 0;
    let blocked = 0;
    let queued = 0;
    for (const mark of networkActivity.marks.values()) {
      if (mark === 'running') working++;
      if (mark === 'blocked') blocked++;
      if (mark === 'queued') queued++;
    }
    return { working, blocked, idle: networkGraph.nodes.length - working - blocked - queued };
  }, [networkActivity, networkGraph, statusCounts]);
  const networkColorByNode = useMemo(
    () => new Map(networkNodes.map(({ id, data }) => [id, data.departmentColor])),
    [networkNodes]
  );
  const networkEdges = useMemo<OrgNetworkCanvasEdge[]>(() => {
    if (!filteredNetwork) return EMPTY_NETWORK_EDGES;
    const placement = new Map(filteredNetwork.nodes.map(({ id, groupId }) => [id, groupId]));
    const membershipCounts = new Map<string, number>();
    for (const { source, kind } of filteredNetwork.edges) {
      if (kind === 'membership') membershipCounts.set(source, (membershipCounts.get(source) ?? 0) + 1);
    }
    return filteredNetwork.edges
      .filter(({ kind }) => showNetworkReporting || kind !== 'reporting')
      .map(({ id, source, target, kind }) => {
        let opacity = kind === 'hierarchy' ? 0.26 : 0.55;
        if (kind === 'membership') {
          const placementsMatch = (placement.get(source) ?? source) === placement.get(target);
          const busy = (membershipCounts.get(source) ?? 0) > 60;
          opacity = placementsMatch ? (busy ? 0.28 : 0.48) : busy ? 0.06 : 0.16;
        }
        return {
          id,
          source,
          target,
          color: kind === 'reporting' ? 'var(--warning)' : (networkColorByNode.get(target) ?? 'var(--org-default)'),
          opacity,
          dashed: kind === 'reporting',
        };
      });
  }, [filteredNetwork, networkColorByNode, showNetworkReporting]);
  const activeNetworkId = networkNodes.find(
    ({ data }) => data.entityId === selectedNodeId && data.kind === selectedNodeType
  )?.id;
  const selectNetworkNode = useCallback(
    ({ data }: OrgNetworkFlowNode) => handleSelectNode(data.entityId, data.kind),
    [handleSelectNode]
  );
  const networkFitSignature = useMemo(
    () => JSON.stringify(networkNodes.map(({ id, position }) => [id, position.x, position.y])),
    [networkNodes]
  );
  const fitNetworkViewport = useCallback(
    (duration = 0) => {
      const surface = canvasContainerRef.current?.querySelector('.react-flow');
      if (!networkNodes.length || !surface?.clientWidth || !surface.clientHeight) return;
      let bounds = getNodesBounds(networkNodes);
      if (networkKind === 'all' && !networkQuery.trim() && !networkCollapsed.size) {
        const halfWidth = Math.max(-bounds.x, bounds.x + bounds.width);
        const halfHeight = Math.max(-bounds.y, bounds.y + bounds.height);
        bounds = { x: -halfWidth, y: -halfHeight, width: halfWidth * 2, height: halfHeight * 2 };
      }
      const viewport = getViewportForBounds(bounds, surface.clientWidth, surface.clientHeight, 0.05, 1.05, 0.15);
      void setViewport(viewport, { duration });
    },
    [networkCollapsed, networkKind, networkNodes, networkQuery, setViewport]
  );
  useEffect(() => {
    const key = `${orgViewMode}:${networkReset}:${networkFitSignature}`;
    if (!networkNodes.length || (orgViewMode !== 'split' && orgViewMode !== 'canvas')) {
      lastNetworkFit.current = '';
      return;
    }
    if (lastNetworkFit.current === key) return;
    const frame = requestAnimationFrame(() => {
      lastNetworkFit.current = key;
      fitNetworkViewport();
    });
    return () => cancelAnimationFrame(frame);
  }, [networkNodes, networkFitSignature, networkReset, orgViewMode, fitNetworkViewport]);

  const editingDepartment = editingDepartmentId
    ? (hierarchy.departments.find((department) => department.id === editingDepartmentId) ?? null)
    : null;

  return (
    <div
      ref={canvasContainerRef}
      data-network-mode={canvasMode === 'network' ? '' : undefined}
      role='region'
      aria-label={t('common.orgStates.canvasLabel')}
      data-org-canvas-active={orgViewMode === 'split' || orgViewMode === 'canvas' ? '' : undefined}
      className='org-canvas-container relative flex size-full min-w-0 flex-col overflow-hidden'
      style={{
        background:
          canvasMode === 'network'
            ? 'var(--color-bg-1)'
            : 'radial-gradient(ellipse at 50% 15%, var(--color-fill-2) 0%, var(--color-bg-2) 60%, var(--color-bg-1) 100%)',
      }}
    >
      <div className='flex max-h-[30%] shrink-0 flex-wrap items-start justify-between gap-8px overflow-y-auto p-8px'>
        <OrgCanvasTitleBlock />
        <OrgCanvasLegend />
        <OrgCanvasStatusSummary counts={canvasMode === 'network' ? networkStatusCounts : statusCounts} />
      </div>

      <div className='flex shrink-0 justify-center px-8px pb-8px'>
        <OrgNetworkToolbar
          mode={canvasMode}
          kind={networkKind}
          query={networkQuery}
          showReporting={showNetworkReporting}
          collapsed={networkCollapsed.size > 0}
          onModeChange={(mode) => {
            if (mode === 'tree' && canvasMode === 'network') treeViewportToRestore.current = true;
            if (mode === 'network' && canvasMode === 'tree') lastNetworkFit.current = '';
            setCanvasMode(mode);
            try {
              localStorage.setItem(CANVAS_MODE_STORAGE_KEY, mode);
            } catch {
              // Keep the view switch usable when local storage is unavailable.
            }
            setSelectedNodeId(null);
            setSelectedNodeType(null);
          }}
          onKindChange={setNetworkKind}
          onQueryChange={setNetworkQuery}
          onShowReportingChange={setShowNetworkReporting}
          onReset={() => {
            setNetworkReset((value) => value + 1);
            setNetworkKind('all');
            setNetworkQuery('');
            setShowNetworkReporting(false);
            setNetworkCollapsed(new Set());
            setSelectedNodeId(null);
            setSelectedNodeType(null);
          }}
        />
      </div>

      <OrgCanvasEmptyState
        // The root CEO is always present, so the canvas is only "empty" when
        // the organization has no departments to lay out beneath it.
        hasContent={hierarchy.departments.length > 0}
        onSeed={() => setIsSeedModalOpen(true)}
        onTalkToRootCeo={() => handleDispatchToCeo(hierarchy.rootCeo)}
      />

      {canvasMode === 'network' && networkNodes.length === 0 && (
        <div role='status' className='pb-8px text-center text-t-secondary'>
          {t('common.orgStates.networkEmpty')}
        </div>
      )}
      <ReactFlow
        className='min-h-0 min-w-0 flex-1'
        nodes={canvasMode === 'network' ? NO_FLOW_NODES : displayNodes}
        edges={canvasMode === 'network' ? NO_FLOW_EDGES : displayEdges}
        nodesFocusable
        onNodesChange={canvasMode === 'tree' ? onNodesChange : undefined}
        onEdgesChange={canvasMode === 'tree' ? onEdgesChange : undefined}
        onNodeMouseEnter={(_event, node) => {
          if (canvasMode === 'tree') setHoveredNodeId(node.id);
        }}
        onNodeMouseLeave={() => {
          setHoveredNodeId(null);
        }}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        minZoom={canvasMode === 'network' ? 0.05 : 0.2}
        maxZoom={canvasMode === 'network' ? 2.5 : 1.6}
        zoomOnDoubleClick={canvasMode === 'tree'}
        defaultViewport={lastCanvasViewport}
        onMoveEnd={(_event, viewport) => {
          if (canvasMode === 'tree') lastCanvasViewport = viewport;
        }}
        proOptions={{ hideAttribution: true }}
      >
        {canvasMode === 'tree' && <Background color='var(--canvas-bg)' gap={24} size={1} />}
        {canvasMode === 'network' && (
          <OrgNetworkCanvas
            nodes={networkNodes}
            edges={networkEdges}
            activity={networkActivity}
            activeNodeId={activeNetworkId}
            label={t('common.orgStates.canvasLabel')}
            onSelect={selectNetworkNode}
          />
        )}
        <Controls
          orientation='horizontal'
          onFitView={canvasMode === 'network' ? () => fitNetworkViewport(motionDuration(180)) : undefined}
          className='overflow-hidden rounded-lg shadow-lg [--xy-controls-button-background-color:var(--color-bg-2)] [--xy-controls-button-background-color-hover:var(--color-fill-2)] [--xy-controls-button-color:var(--color-text-1)] [--xy-controls-button-color-hover:var(--color-text-1)] [--xy-controls-button-border-color:var(--color-border-2)]'
        />
        {canvasMode === 'tree' && (
          <MiniMap
            pannable
            zoomable
            nodeStrokeWidth={1}
            nodeStrokeColor='var(--color-text-2)'
            nodeBorderRadius={4}
            style={{ width: 224, height: 160, backgroundColor: 'var(--color-bg-2)' }}
            nodeColor={(n) => {
              if (n.type === 'rootCeo') return 'var(--org-root-ceo)';
              if (n.type === 'department') return 'var(--org-department)';
              if (n.type === 'project') return 'var(--org-project)';
              if (n.type === 'team') return 'var(--org-team)';
              if (n.type === 'sharedMember') return 'var(--org-shared)';
              return 'var(--color-text-2)';
            }}
            maskColor='color-mix(in srgb, var(--color-bg-2) 25%, transparent)'
            maskStrokeColor='var(--color-text-3)'
            maskStrokeWidth={2}
            className='org-canvas-minimap !bg-2 border border-b-base rounded-lg shadow-lg'
          />
        )}
      </ReactFlow>

      <OrgCanvasToolbar
        direction={direction}
        onToggleDirection={() => setDirection((d) => (d === 'TB' ? 'LR' : 'TB'))}
        onFitView={() =>
          canvasMode === 'network'
            ? fitNetworkViewport(motionDuration(180))
            : void fitView({ padding: 0.25, duration: motionDuration(260) })
        }
        onToggleExpandAll={handleToggleExpandAll}
        isAllExpanded={
          !isRootCollapsed &&
          collapsedBranchIds.size === 0 &&
          collapsedTeamMemberIds.size === 0 &&
          collapsedCardIds.size === 0
        }
        onNewRootDepartment={() => setCreateDeptModalVisible(true)}
        onNewProject={() => openProjectModal(hierarchy.departments[0]?.id)}
        onOpenSeedModal={() => setIsSeedModalOpen(true)}
      />

      <OrgInspectorDrawer
        selectedNodeId={selectedNodeId}
        selectedNodeType={selectedNodeType}
        visible={isInspectorOpen}
        onClose={() => setIsInspectorOpen(false)}
        onOpenConversation={(convId) => {
          setIsInspectorOpen(false);
          void navigate(`/conversation/${convId}`);
        }}
        onEditDepartment={(deptId) => setEditingDepartmentId(deptId)}
        onEditProject={(project) => openProjectModal(project.departmentId, project.teamIds?.[0], project)}
        onSetFolder={(nodeId, nodeType) => handleSetFolder(nodeId, nodeType)}
        getPopupContainer={() => canvasContainerRef.current || document.body}
      />

      <OrgSeedModal visible={isSeedModalOpen} onClose={() => setIsSeedModalOpen(false)} />
      <OrgProjectModal
        visible={projectModal.visible}
        project={projectModal.project}
        defaultDepartmentId={projectModal.departmentId}
        defaultTeamId={projectModal.teamId}
        onClose={() => setProjectModal({ visible: false, project: null })}
      />
      <OrgDepartmentModal
        visible={Boolean(editingDepartmentId)}
        department={editingDepartment}
        onClose={() => setEditingDepartmentId(null)}
      />
      <OrgEntityEditModal
        visible={Boolean(editEntity)}
        entity={editEntity?.type ?? 'department'}
        data={editEntity?.data ?? null}
        context={editEntity?.context ?? {}}
        onClose={() => setEditEntity(null)}
        onSave={handleEditSave}
      />
      <OrgMasterFolderModal visible={isMasterModalOpen} onClose={() => setIsMasterModalOpen(false)} />

      <Modal
        title={t('team.organization.addDepartment', { defaultValue: 'Add Department' })}
        visible={createDeptModalVisible}
        onOk={() => void handleConfirmCreateDept()}
        onCancel={() => {
          setCreateDeptModalVisible(false);
          setNewDeptFolder('');
          setNewDeptFolderError(null);
        }}
        okText={t('team.organization.save', { defaultValue: 'Save' })}
        okButtonProps={{ disabled: !newDeptName.trim() }}
      >
        <div className='flex flex-col gap-10px'>
          <div className='flex flex-col gap-4px'>
            <span className='text-xs text-t-secondary'>
              {t('team.organization.departmentName', { defaultValue: 'Department name' })}
            </span>
            <Input
              value={newDeptName}
              onChange={setNewDeptName}
              onPressEnter={() => void handleConfirmCreateDept()}
              autoFocus
            />
          </div>
          <div className='flex flex-col gap-4px'>
            <span className='text-xs text-t-secondary'>
              {t('team.organization.folder', { defaultValue: 'Folder / codebase path' })}
            </span>
            <WorkspaceFolderSelect
              value={newDeptFolder}
              onChange={(nextPath) => {
                setNewDeptFolder(nextPath);
                setNewDeptFolderError(null);
              }}
              onClear={() => {
                setNewDeptFolder('');
                setNewDeptFolderError(null);
              }}
              placeholder={t('team.organization.assignFolder', { defaultValue: 'Assign folder' })}
              recentLabel={t('team.create.recentLabel', { defaultValue: 'Recent' })}
              chooseDifferentLabel={t('team.create.chooseDifferentFolder', {
                defaultValue: 'Choose a different folder',
              })}
            />
            {newDeptFolderError ? (
              <span className='text-xs text-danger'>{newDeptFolderError}</span>
            ) : (
              <span className='text-xs text-t-tertiary'>
                {t('team.organization.folderHint', {
                  defaultValue: 'Assign a folder so agents can work in this codebase.',
                })}
              </span>
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
};

export const OrganizationCanvasView: React.FC = () => {
  return (
    <ReactFlowProvider>
      <CanvasInner />
    </ReactFlowProvider>
  );
};

export default OrganizationCanvasView;
